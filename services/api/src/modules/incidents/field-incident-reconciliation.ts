import type { DataSource } from "typeorm";
import {
	SAFETY_DEFAULT_INCIDENT_AGE_MINUTES,
	SEVERITY_ORDER,
	configuredNumber,
	routeSafetyProximity,
} from "../route-safety/route-safety.policy";
import type { SafetyGeometry, SafetySeverity } from "../route-safety/route-safety.types";
import { isSafetyGeometry } from "../route-safety/safety-input";
import { type SpatialEvidence, parseChainage } from "../route-safety/spatial-incident";
import { VERIFIED_DANGER_ZONES_CTE } from "../route-safety/verified-danger-zones.sql";
import type { GeoLineString } from "../trekking-routes/entities/trekking-route.entity";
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

/** Persistent CTMS field reports are independent of external discovery. For an unverified
 * report only the authorized owning Host receives an aggregate advisory, never the location
 * of the reporter. Admin-published danger zones retain their own geometry and authority. */
export interface PersistentFieldIncident {
	id: string;
	category: "PHYSICAL" | "INFORMATION";
	hazardType: string;
	severity: SafetySeverity;
	verificationStatus: "FIELD_OBSERVATION" | "ADMIN_VERIFIED";
	lifecycleStatus: "ACTIVE" | "STALE" | "UNKNOWN";
	observedAt: string | null;
	reviewedAt?: string;
	applicability: "POTENTIAL_APPLICABILITY" | "CONFIRMED_INTERSECTION" | "UNRESOLVED_SCOPE";
	geometry?: SafetyGeometry;
	geometryRole?: "ADMIN_VERIFIED_ZONE";
	radiusMeters?: number;
	source: "CTMS";
	sourceReference?: string;
	fieldObservationCount?: number;
	gpsAccuracyMeters?: number;
	photoAvailable?: boolean;
	reason: string;
}

export type PersistentFieldContext = {
	/** A trusted, authenticated Host identity. Never read this from caller-supplied request data. */
	hostId?: string;
	routeId?: string;
	tripId?: string;
	review?: boolean;
	proximityMeters?: number;
};

const FIELD_ZONE_CTE = `${VERIFIED_DANGER_ZONES_CTE}, published_field_zones AS (
	SELECT DISTINCT ON (v.id) v.*, p.observed_at AS field_observed_at, p.id AS proposal_id,
	 p.incident_id AS field_incident_id
	FROM verified_zones v JOIN danger_zone_proposals p
	 ON p.danger_zone_id=v.id AND p.route_id=v.route_id AND p.reviewed_at=v.approved_at
	 AND p.status='APPROVED' AND p.source IN ('INCIDENT','PORTER')
	ORDER BY v.id,p.id
)`;

const physicalFieldCategories = new Set([
	"route_obstruction",
	"slippery_or_landslide",
	"damaged_barrier",
	"weather_hazard",
	"wildlife",
]);
const fieldCategoryGroup = (hazardType: string): PersistentFieldIncident["category"] =>
	physicalFieldCategories.has(hazardType.toLowerCase()) ? "PHYSICAL" : "INFORMATION";
const iso = (value: Date | string | null): string | null => {
	if (!value) return null;
	const time = new Date(value).getTime();
	return Number.isFinite(time) ? new Date(time).toISOString() : null;
};
const fieldSeverity = (value: string): SafetySeverity => {
	const upper = value.toUpperCase();
	if (upper === "CRITICAL") return "VERY_HIGH";
	return Object.hasOwn(SEVERITY_ORDER, upper) ? (upper as SafetySeverity) : "UNKNOWN";
};

/** Query actual route geography rather than the current search area or external extraction.
 * The configured proximity is used for relevance only, never to create a hazard buffer.
 * No field report is promoted to an official access decision by this function. */
export async function readPersistentFieldIncidents(
	db: Pick<DataSource, "query">,
	geometry: GeoLineString,
	context: PersistentFieldContext = {}
): Promise<PersistentFieldIncident[]> {
	if (geometry.type !== "LineString" || !isSafetyGeometry(geometry)) return [];
	const proximity = routeSafetyProximity(
		context.proximityMeters === undefined
			? process.env.ROUTE_SAFETY_PROXIMITY_METERS
			: String(context.proximityMeters)
	);
	const rows = (await db.query(
		`WITH ${FIELD_ZONE_CTE}, route AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($1),4326)::geography AS geom)
		SELECT v.id::text AS id, lower(COALESCE(v.approved_hazard_type,'other')) AS "hazardType",
		 v.severity::text AS severity, v.field_observed_at AS "observedAt", v.approved_at AS "reviewedAt",
		 ST_AsGeoJSON(v.geom::geometry)::jsonb AS geometry, v.radius_m AS "radiusMeters",
		 ST_DWithin(v.geom,r.geom,COALESCE(v.radius_m,0)) AS intersects
		FROM published_field_zones v CROSS JOIN route r
		WHERE ST_DWithin(v.geom,r.geom,$2+COALESCE(v.radius_m,0))
		ORDER BY intersects DESC,v.approved_at DESC,v.id LIMIT 500`,
		[JSON.stringify(geometry), proximity]
	)) as Array<{
		id: string;
		hazardType: string;
		severity: string;
		observedAt: Date | string | null;
		reviewedAt: Date | string;
		geometry: unknown;
		radiusMeters: number | string | null;
		intersects: boolean;
	}>;
	const published: PersistentFieldIncident[] = rows.flatMap((row) => {
		if (!isSafetyGeometry(row.geometry)) return [];
		const radius = row.radiusMeters === null ? undefined : Number(row.radiusMeters);
		return [
			{
				id: `field-zone:${row.id}`,
				category: fieldCategoryGroup(row.hazardType),
				hazardType: row.hazardType,
				severity: fieldSeverity(row.severity),
				source: "CTMS",
				sourceReference: row.id,
				verificationStatus: "ADMIN_VERIFIED",
				lifecycleStatus: "ACTIVE",
				observedAt: iso(row.observedAt),
				reviewedAt: iso(row.reviewedAt) ?? undefined,
				applicability: row.intersects ? "CONFIRMED_INTERSECTION" : "POTENTIAL_APPLICABILITY",
				geometry: row.geometry,
				geometryRole: "ADMIN_VERIFIED_ZONE",
				radiusMeters:
					radius !== undefined && Number.isFinite(radius) && radius > 0 ? radius : undefined,
				reason:
					"Vùng nguy hiểm từ báo cáo hiện trường đã được Admin công bố; không phải xác nhận đường bị cấm hoặc sự cố còn diễn ra.",
			},
		];
	});
	// Public map/participant snapshots see published zones only. Admin review historically
	// excludes raw Trip reports; keep that distinction. Only the owning Host sees the rest.
	if (!context.hostId || context.review) return published;
	const reports = (await db.query(
		`WITH ${FIELD_ZONE_CTE}, route AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($1),4326)::geography AS geom),
		observations AS (
		 SELECT i.category::text AS "hazardType",i.severity::text AS severity,i.occurred_at AS "observedAt",
		 i.status::text AS status,i.location_accuracy_meters AS "accuracyMeters",
		 i.media_uploaded_at IS NOT NULL AS "photoAvailable",
		 (i.location IS NOT NULL AND i.location_status='fresh' AND ST_DWithin(i.location,r.geom,$2)) AS nearby
		 FROM trip_incidents i JOIN trips t ON t.id=i.trip_id CROSS JOIN route r
		 WHERE t.host_id=$3 AND ($5::uuid IS NULL OR t.id=$5)
		 AND i.category::text IN ('route_obstruction','slippery_or_landslide','damaged_barrier','weather_hazard','wildlife')
		 AND (t.route_id=$4 OR (i.location IS NOT NULL AND i.location_status='fresh' AND ST_DWithin(i.location,r.geom,$2)))
		 AND NOT EXISTS(SELECT 1 FROM published_field_zones v WHERE v.field_incident_id=i.id)
		 UNION ALL
		 SELECT lower(p.hazard_type::text),p.severity::text,p.observed_at,'open',p.location_accuracy_meters,
		 EXISTS(SELECT 1 FROM danger_zone_proposal_photos photo WHERE photo.proposal_id=p.id),
		 ST_DWithin(p.geom,r.geom,$2)
		 FROM danger_zone_proposals p JOIN trips t ON t.id=p.trip_id AND t.route_id=p.route_id CROSS JOIN route r
		 WHERE t.host_id=$3 AND ($5::uuid IS NULL OR t.id=$5)
		 AND p.source='PORTER' AND p.incident_id IS NULL AND p.status<>'REJECTED'
		 AND p.hazard_type::text IN ('ROUTE_OBSTRUCTION','SLIPPERY_OR_LANDSLIDE','DAMAGED_BARRIER','WILDLIFE')
		 AND (t.route_id=$4 OR ST_DWithin(p.geom,r.geom,$2))
		 AND NOT EXISTS(SELECT 1 FROM published_field_zones v WHERE v.proposal_id=p.id)
		) SELECT * FROM observations ORDER BY "observedAt" DESC LIMIT 500`,
		[
			JSON.stringify(geometry),
			proximity,
			context.hostId,
			context.routeId ?? null,
			context.tripId ?? null,
		]
	)) as Array<{
		hazardType: string;
		severity: string;
		observedAt: Date | string | null;
		status: string;
		accuracyMeters: number | string | null;
		photoAvailable: boolean;
		nearby: boolean | null;
	}>;
	const now = Date.now();
	const age =
		configuredNumber(
			process.env.ROUTE_SAFETY_INCIDENT_AGE_MINUTES,
			SAFETY_DEFAULT_INCIDENT_AGE_MINUTES,
			1,
			525600
		) * 60_000;
	const groups = new Map<string, PersistentFieldIncident>();
	for (const row of reports) {
		const observedAt = iso(row.observedAt);
		const elapsed = observedAt ? now - Date.parse(observedAt) : Number.NaN;
		// Resolving a report is a handling decision, not proof of road reopening.
		const lifecycleStatus =
			!Number.isFinite(elapsed) || elapsed < 0 || ["resolved", "closed"].includes(row.status)
				? "UNKNOWN"
				: elapsed >= age
					? "STALE"
					: "ACTIVE";
		const applicability = row.nearby ? "POTENTIAL_APPLICABILITY" : "UNRESOLVED_SCOPE";
		const id = `field-advisory:${row.hazardType}:${lifecycleStatus}:${applicability}`;
		const severity = fieldSeverity(row.severity);
		const accuracy = row.accuracyMeters === null ? undefined : Number(row.accuracyMeters);
		const validAccuracy =
			accuracy !== undefined && Number.isFinite(accuracy) && accuracy >= 0 ? accuracy : undefined;
		const previous = groups.get(id);
		if (previous) {
			previous.fieldObservationCount = (previous.fieldObservationCount ?? 0) + 1;
			if (SEVERITY_ORDER[severity] > SEVERITY_ORDER[previous.severity])
				previous.severity = severity;
			if (validAccuracy !== undefined)
				previous.gpsAccuracyMeters = Math.max(previous.gpsAccuracyMeters ?? 0, validAccuracy);
			previous.photoAvailable ||= row.photoAvailable;
		} else
			groups.set(id, {
				id,
				category: fieldCategoryGroup(row.hazardType),
				hazardType: row.hazardType,
				severity,
				verificationStatus: "FIELD_OBSERVATION",
				lifecycleStatus,
				source: "CTMS",
				observedAt,
				applicability,
				fieldObservationCount: 1,
				gpsAccuracyMeters: validAccuracy,
				photoAvailable: row.photoAvailable,
				reason:
					"Báo cáo hiện trường chưa xác minh vị trí sự cố; GPS là vị trí người báo cáo, không phải tọa độ sự cố.",
			});
	}
	return [...published, ...groups.values()];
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
