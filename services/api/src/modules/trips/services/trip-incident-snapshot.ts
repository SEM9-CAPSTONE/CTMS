import type { DataSource } from "typeorm";
import {
	type PersistentFieldIncident,
	readPersistentFieldIncidents,
} from "../../incidents/field-incident-reconciliation";
import {
	type DiscoverySpatialFact,
	type SpatialIncident,
	officialSpatialIncidents,
	resolveDiscoverySpatial,
} from "../../route-safety/spatial-incident";
import type { PorterOperationalRoute } from "../dto/porter-trip-operations-response.dto";

export type TripIncidentSnapshot = {
	asOf: string | null;
	status: "CURRENT" | "STALE" | "UNAVAILABLE";
	/** Published CTMS field zones use a separate persisted source and freshness contract. */
	fieldIncidents?: PersistentFieldIncident[];
	fieldAsOf?: string | null;
	fieldStatus?: "CURRENT" | "UNAVAILABLE";
	incidents: Pick<
		SpatialIncident,
		| "category"
		| "applicability"
		| "precision"
		| "reason"
		| "sourceUrl"
		| "geometry"
		| "eventDate"
		| "incidentId"
		| "lifecycleStatus"
		| "verificationStatus"
	>[];
};

const unavailable = (): TripIncidentSnapshot => ({
	asOf: null,
	status: "UNAVAILABLE",
	incidents: [],
});

function safeSourceUrl(value: unknown): value is string {
	if (typeof value !== "string" || value.length > 2048) return false;
	try {
		const url = new URL(value);
		return url.protocol === "https:" && !url.username && !url.password && !url.search;
	} catch {
		return false;
	}
}

/** Only call after the existing booking/assignment authorization. A cached area
 * lead is not route-specific spatial proof. Do not return private field evidence,
 * stored provider payloads, or a fabricated marker to trip participants. */
export async function readTripIncidentSnapshot(
	db: DataSource,
	route: PorterOperationalRoute | null
): Promise<TripIncidentSnapshot | undefined> {
	if (!route) return undefined;
	// No Host identity is passed for participant views: never disclose private reports.
	// A missing external binding, a disabled feature flag or provider failure does not
	// suppress persisted Admin-published field zones.
	const fieldIncidents = await readPersistentFieldIncidents(db, route.geometry).catch(
		() => undefined
	);
	const fieldSnapshot = {
		fieldIncidents,
		fieldAsOf: fieldIncidents === undefined ? null : new Date().toISOString(),
		fieldStatus: fieldIncidents === undefined ? ("UNAVAILABLE" as const) : ("CURRENT" as const),
	};
	const unavailableWithField = (): TripIncidentSnapshot => ({ ...unavailable(), ...fieldSnapshot });
	if (process.env.ROUTE_INCIDENT_DISCOVERY_ENABLED !== "true") return unavailableWithField();
	try {
		const [row] = await db.query(
			`SELECT s.checked_at AS "checkedAt", s.next_check AS "nextCheck", s.report->>'status' AS status,
			 s.report->'investigation'->>'status' AS investigation,
			 s.scope, s.report->'candidates' AS candidates, s.report->'validatedExtractions' AS facts
			 FROM trekking_routes r LEFT JOIN route_incident_bindings b ON r.id=b.route_id
			 LEFT JOIN route_incident_scopes s ON s.scope=b.scope
			 WHERE r.id=$1 AND ST_AsGeoJSON(r.route_geom)::jsonb=$2::jsonb`,
			[route.id, JSON.stringify(route.geometry)]
		);
		if (!row) return unavailableWithField();
		const checked = row.checkedAt ? new Date(row.checkedAt).getTime() : Number.NaN;
		const next = row.nextCheck ? new Date(row.nextCheck).getTime() : Number.NaN;
		const now = Date.now();
		const snapshot: TripIncidentSnapshot = {
			...fieldSnapshot,
			asOf: Number.isFinite(checked) ? new Date(checked).toISOString() : null,
			status: !Number.isFinite(checked)
				? "UNAVAILABLE"
				: checked <= now &&
						next > now &&
						!["QUEUED", "RUNNING", "FAILED"].includes(row.investigation) &&
						["AVAILABLE", "NO_RELEVANT_DATA", "NO_RAW_RESULTS", "FILTERED_RESULTS"].includes(
							row.status
						)
					? "CURRENT"
					: "STALE",
			incidents: [],
		};
		const seen = new Set<string>();
		// Reuse the existing official access decisions, independent of discovery coverage.
		// Do not copy blockedGeometry or create a new access decision here.
		try {
			for (const incident of (await officialSpatialIncidents(db, route.geometry)).slice(0, 12)) {
				if (!safeSourceUrl(incident.sourceUrl)) continue;
				seen.add(`${incident.category}:${incident.sourceUrl}`);
				snapshot.incidents.push({
					category: incident.category,
					applicability: incident.applicability,
					precision: incident.precision,
					sourceUrl: incident.sourceUrl,
					geometry: incident.geometry,
					reason: incident.reason,
					verificationStatus:
						incident.applicability === "CONFIRMED_INTERSECTION" && incident.effect !== "HOLD"
							? "OFFICIAL_DECISION"
							: "OFFICIAL_REVIEW",
				});
			}
		} catch {
			// Keep independent cached leads when the official decision read fails.
			snapshot.status = snapshot.asOf ? "STALE" : "UNAVAILABLE";
		}
		// Only cached, authorized facts. No reverse geocoding or provider lookup on an operational map read.
		const facts: DiscoverySpatialFact[] = Array.isArray(row.facts)
			? row.facts
					.filter((fact: DiscoverySpatialFact) => fact && safeSourceUrl(fact.sourceUrl))
					.slice(0, 12)
			: [];
		if (facts.length && typeof row.scope === "string") {
			const resolved = await resolveDiscoverySpatial(db, route.geometry, row.scope, facts);
			for (const incident of resolved) {
				if (incident.applicability === "NO_INTERSECTION" || !safeSourceUrl(incident.sourceUrl))
					continue;
				seen.add(`${incident.category}:${incident.sourceUrl}`);
				snapshot.incidents.push({
					incidentId: incident.incidentId,
					category: incident.category,
					precision: incident.precision,
					applicability: incident.applicability,
					sourceUrl: incident.sourceUrl,
					geometry: incident.geometry,
					eventDate: incident.eventDate,
					lifecycleStatus: incident.lifecycleStatus,
					verificationStatus: "EVIDENCE_VALIDATED",
					reason:
						"Thông tin theo nguồn đã đối chiếu; chưa xác nhận hiện trạng hoặc quyền tiếp cận trên tuyến.",
				});
			}
		}
		for (const candidate of Array.isArray(row.candidates) ? row.candidates : []) {
			if (!candidate || !safeSourceUrl(candidate.sourceUrl)) continue;
			const categories: TripIncidentSnapshot["incidents"][number]["category"][] = [];
			if (candidate.physicalSearchSignal === true) categories.push("PHYSICAL");
			if (candidate.accessSearchSignal === true) categories.push("PEDESTRIAN");
			if (candidate.commercialCandidate === true) categories.push("COMMERCIAL");
			if (candidate.reopeningSearchSignal === true || !categories.length)
				categories.push("INFORMATION");
			for (const category of categories) {
				const key = `${category}:${candidate.sourceUrl}`;
				if (seen.has(key)) continue;
				seen.add(key);
				snapshot.incidents.push({
					category,
					sourceUrl: candidate.sourceUrl,
					precision: "UNRESOLVED",
					applicability: "UNRESOLVED_SCOPE",
					reason:
						"Nguồn tham khảo trong khu vực; chưa xác minh hiện trạng và phạm vi áp dụng trên tuyến.",
				});
			}
			if (snapshot.incidents.length >= 30) break;
		}
		snapshot.incidents = snapshot.incidents.slice(0, 30);
		return snapshot;
	} catch {
		return unavailableWithField();
	}
}
