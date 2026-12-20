import type { DataSource } from "typeorm";
import { SAFETY_DEFAULT_INCIDENT_AGE_MINUTES } from "../route-safety/route-safety.policy";
import { type SpatialEvidence, parseChainage } from "../route-safety/spatial-incident";
import { VERIFIED_DANGER_ZONES_CTE } from "../route-safety/verified-danger-zones.sql";
import { IncidentCategory, IncidentLocationStatus, IncidentStatus } from "./incidents.enums";

export interface FieldExternalIncident {
	sourceUrl: string;
	incidentId?: string;
	eventDate?: string | null;
	location?: string | null;
	affectedRoadOrTrail?: string | null;
	administrativeArea?: string | null;
	incidentType?: string | null;
	physicalCondition?: string | null;
	spatialEvidence?: SpatialEvidence;
}

/** Only internal report metadata. The private description is used locally for identity matching. */
export interface FieldObservationRecord {
	evidenceId: string;
	category: string;
	description: string;
	observedAt: Date | string;
	locationStatus: string;
	accuracyMeters: number | string | null;
	photoAvailable: boolean;
	status: string;
	verifiedZoneReference: string | null;
}

/** Deliberately no raw coordinates, reporter identifiers, descriptions, photo URLs or report IDs.
 * This is corroboration for review, not a merge, a closure decision or an incident location.
 * An approved zone remains a separate ADMIN_VERIFIED feature in the existing map pipeline.
 */
export interface FieldReconciliation {
	sourceUrl: string;
	sourceUrls: string[];
	incidentId?: string;
	matchedCount: number;
	verifiedZoneCount: number;
	verifiedZoneReferences: string[];
	freshCount: number;
	freshGpsCount: number;
	/** Reported device-fix accuracy, not an estimated incident uncertainty radius. */
	gpsAccuracyRangeMeters: [number, number] | null;
	photoCount: number;
	reportedRecoveryCount: number;
	lifecycle: "REPORTED" | "CONFLICTING" | "UNKNOWN";
	verificationStatus: "FIELD_OBSERVATION" | "ADMIN_ZONE_REFERENCE";
	relationship: "CANDIDATE_IDENTITY_MATCH";
}

const normalized = (value: string) =>
	value.normalize("NFC").toLocaleLowerCase("vi").trim().replace(/\s+/gu, " ");
function hasPhrase(text: string, value: string): boolean {
	const escaped = normalized(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "u").test(text);
}

const localDay = (value: Date | string) => {
	const time = new Date(value).getTime();
	// Vietnam has one time zone (UTC+7); a delayed upload must use the observed time.
	return Number.isFinite(time) ? new Date(time + 7 * 3_600_000).toISOString().slice(0, 10) : null;
};

function fieldCategory(fact: FieldExternalIncident): string | undefined {
	const text = normalized(`${fact.incidentType ?? ""} ${fact.physicalCondition ?? ""}`);
	if (["sạt lở", "sụt lún", "landslide", "mudslide"].some((v) => hasPhrase(text, v)))
		return IncidentCategory.SLIPPERY_OR_LANDSLIDE;
	if (
		["tắc đường", "đường bị chắn", "chướng ngại", "road obstruction", "blocked road"].some((v) =>
			hasPhrase(text, v)
		)
	)
		return IncidentCategory.ROUTE_OBSTRUCTION;
	return undefined;
}

function chainages(text: string): number[] {
	const found = new Set<number>();
	for (const m of text.matchAll(
		/(?<![\p{L}\p{N}])km\s*\d{1,5}(?:\s*\+\s*\d{1,3})?(?![\p{L}\p{N}+])/giu
	)) {
		const value = parseChainage(m[0]);
		if (value !== undefined) found.add(value);
	}
	return [...found];
}

function factIdentity(fact: FieldExternalIncident) {
	const { location, administrativeArea, affectedRoadOrTrail, eventDate } = fact;
	const category = fieldCategory(fact);
	if (!location || !administrativeArea || !affectedRoadOrTrail || !eventDate || !category)
		return undefined;
	if (
		!/^\d{4}-\d{2}-\d{2}$/.test(eventDate) ||
		localDay(`${eventDate}T00:00:00+07:00`) !== eventDate
	)
		return undefined;
	// A destination or road name by itself does not locate a distinct incident.
	if (
		normalized(location) === normalized(affectedRoadOrTrail) ||
		normalized(location) === normalized(administrativeArea)
	)
		return undefined;
	const fromMeters = parseChainage(location);
	return {
		key: JSON.stringify([
			eventDate,
			category,
			normalized(administrativeArea),
			normalized(affectedRoadOrTrail),
			fromMeters ?? normalized(location),
		]),
		category,
		admin: administrativeArea,
		road: affectedRoadOrTrail,
		location,
		eventDate,
		fromMeters,
	};
}

function matches(fact: NonNullable<ReturnType<typeof factIdentity>>, row: FieldObservationRecord) {
	if (normalized(row.category) !== fact.category || localDay(row.observedAt) !== fact.eventDate)
		return false;
	const description = normalized(row.description);
	if (!hasPhrase(description, fact.admin) || !hasPhrase(description, fact.road)) return false;
	const markers = chainages(description);
	if (fact.fromMeters !== undefined) return markers.length === 1 && markers[0] === fact.fromMeters;
	// A name plus an additional marker could refer to a different site; abstain.
	return markers.length === 0 && hasPhrase(description, fact.location);
}

export function reconcileRouteFieldObservations(
	facts: FieldExternalIncident[],
	observations: FieldObservationRecord[],
	now = Date.now(),
	ageMinutes = SAFETY_DEFAULT_INCIDENT_AGE_MINUTES
): FieldReconciliation[] {
	const groups = new Map<
		string,
		{ identity: NonNullable<ReturnType<typeof factIdentity>>; facts: FieldExternalIncident[] }
	>();
	for (const fact of facts) {
		const identity = factIdentity(fact);
		if (!identity) continue;
		const group = groups.get(identity.key);
		if (group) group.facts.push(fact);
		else groups.set(identity.key, { identity, facts: [fact] });
	}
	const linked = new Map<string, FieldObservationRecord[]>();
	const seen = new Set<string>();
	for (const row of observations) {
		if (seen.has(row.evidenceId)) continue;
		seen.add(row.evidenceId);
		const possible = [...groups.values()].filter((group) => matches(group.identity, row));
		// One matching group is required, not simply the closest report.
		if (possible.length !== 1) continue;
		const group = possible[0];
		const rows = linked.get(group.identity.key) ?? [];
		rows.push(row);
		linked.set(group.identity.key, rows);
	}

	const summaries: FieldReconciliation[] = [];
	for (const [key, rows] of linked) {
		const group = groups.get(key);
		if (!group) continue;
		const sourceUrls = [...new Set(group.facts.map(({ sourceUrl }) => sourceUrl))].sort();
		const ids = [
			...new Set(group.facts.flatMap(({ incidentId }) => (incidentId ? [incidentId] : []))),
		];
		const conflict =
			ids.length > 1 || group.facts.some((fact) => fact.spatialEvidence?.status === "CONFLICT");
		const zones = [
			...new Set(
				rows.flatMap(({ verifiedZoneReference }) =>
					verifiedZoneReference ? [verifiedZoneReference] : []
				)
			),
		].sort();
		const fresh = rows.filter(({ observedAt }) => {
			const age = now - new Date(observedAt).getTime();
			return age >= 0 && age <= ageMinutes * 60_000;
		});
		// A report's handling workflow being closed is not evidence of reopening. Even an
		// explicit reporter assertion is not an authoritative access decision. Conflicting
		// statements stay separate for review; never pick the latest by upload order.
		const claimsRecovery = (r: FieldObservationRecord) =>
			["đã khắc phục sạt lở", "đã thông đường", "đã mở lại đường", "road reopened"].some((phrase) =>
				hasPhrase(normalized(r.description), phrase)
			);
		const claimsOngoing = (r: FieldObservationRecord) =>
			["vẫn bị sạt lở", "vẫn sạt lở", "đường vẫn bị chắn", "road remains blocked"].some((phrase) =>
				hasPhrase(normalized(r.description), phrase)
			);
		const recovery = rows.filter(claimsRecovery);
		const observationConflict = recovery.length > 0 && rows.some(claimsOngoing);
		// GPS fix freshness only certifies the observation/device position, not the event position.
		const freshGps = fresh.filter(
			(r) =>
				r.locationStatus === IncidentLocationStatus.FRESH &&
				r.accuracyMeters !== null &&
				Number.isFinite(Number(r.accuracyMeters)) &&
				Number(r.accuracyMeters) >= 0
		);
		const accuracies = freshGps.map((r) => Number(r.accuracyMeters));
		summaries.push({
			sourceUrl: sourceUrls[0],
			sourceUrls,
			incidentId: ids.length === 1 ? ids[0] : undefined,
			matchedCount: rows.length,
			verifiedZoneCount: zones.length,
			verifiedZoneReferences: zones,
			freshCount: fresh.length,
			freshGpsCount: freshGps.length,
			gpsAccuracyRangeMeters: accuracies.length
				? [Math.min(...accuracies), Math.max(...accuracies)]
				: null,
			photoCount: rows.filter((r) => r.photoAvailable).length,
			reportedRecoveryCount: recovery.length,
			lifecycle:
				conflict || observationConflict
					? "CONFLICTING"
					: fresh.some(
								(r) =>
									!claimsRecovery(r) &&
									(r.status === IncidentStatus.OPEN || r.status === IncidentStatus.INVESTIGATING)
							)
						? "REPORTED"
						: "UNKNOWN",
			verificationStatus: zones.length ? "ADMIN_ZONE_REFERENCE" : "FIELD_OBSERVATION",
			relationship: "CANDIDATE_IDENTITY_MATCH",
		});
	}
	return summaries;
}

/** Scope to an authorized saved route only. No reporter locations or image URLs leave SQL.
 * Include existing Porter hazard proposals, excluding auto-generated duplicates of TripIncident.
 * Match current Admin-approved snapshots before associating a public zone reference.
 */
export async function readRouteFieldReconciliation(
	db: Pick<DataSource, "query">,
	routeId: string,
	facts: FieldExternalIncident[],
	hostId?: string
): Promise<FieldReconciliation[]> {
	if (!routeId || !facts.some(factIdentity)) return [];
	const rows = (await db.query(
		`WITH ${VERIFIED_DANGER_ZONES_CTE}, observations AS (
		SELECT 'incident:' || i.id::text AS "evidenceId", i.category::text AS category, i.description,
			i.occurred_at AS "observedAt", i.location_status::text AS "locationStatus",
			i.location_accuracy_meters AS "accuracyMeters", i.media_uploaded_at IS NOT NULL AS "photoAvailable",
			i.status::text AS status, v.id::text AS "verifiedZoneReference"
		FROM trip_incidents i JOIN trips t ON t.id=i.trip_id
		JOIN trekking_routes r ON r.id=t.route_id
		LEFT JOIN danger_zone_proposals p ON p.incident_id=i.id AND p.status='APPROVED'
		LEFT JOIN verified_zones v ON v.id=p.danger_zone_id AND v.route_id=r.id AND v.approved_at=p.reviewed_at
		WHERE r.id=$1 AND t.host_id=r.host_id AND ($2::uuid IS NULL OR r.host_id=$2)
		  AND i.category::text IN ('route_obstruction','slippery_or_landslide')
		UNION ALL
		SELECT 'proposal:' || p.id::text, lower(p.hazard_type::text), p.description, p.observed_at, 'fresh',
			p.location_accuracy_meters,
			EXISTS (SELECT 1 FROM danger_zone_proposal_photos photo WHERE photo.proposal_id=p.id),
			'open', v.id::text
		FROM danger_zone_proposals p JOIN trips t ON t.id=p.trip_id
		JOIN trekking_routes r ON r.id=t.route_id AND r.id=p.route_id
		LEFT JOIN verified_zones v ON v.id=p.danger_zone_id AND v.route_id=r.id AND v.approved_at=p.reviewed_at
		WHERE p.source='PORTER' AND p.incident_id IS NULL AND p.status<>'REJECTED'
		  AND r.id=$1 AND t.host_id=r.host_id AND ($2::uuid IS NULL OR r.host_id=$2)
		  AND p.hazard_type::text IN ('ROUTE_OBSTRUCTION','SLIPPERY_OR_LANDSLIDE')
		) SELECT * FROM observations ORDER BY "observedAt" DESC, "evidenceId" LIMIT 500`,
		[routeId, hostId ?? null]
	)) as FieldObservationRecord[];
	const configured = Number(
		process.env.ROUTE_SAFETY_INCIDENT_AGE_MINUTES ?? SAFETY_DEFAULT_INCIDENT_AGE_MINUTES
	);
	const ageMinutes =
		Number.isFinite(configured) && configured >= 1 && configured <= 525600
			? configured
			: SAFETY_DEFAULT_INCIDENT_AGE_MINUTES;
	return reconcileRouteFieldObservations(facts, rows, Date.now(), ageMinutes);
}
