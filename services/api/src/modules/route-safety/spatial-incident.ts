import type { DataSource } from "typeorm";
import type { GeoLineString } from "../trekking-routes/entities/trekking-route.entity";
import type { Element } from "../trekking-routes/trail-network";
import type { SafetyGeometry } from "./route-safety.types";
import { isSafetyGeometry } from "./safety-input";

export type SpatialPrecision =
	| "VERIFIED_POINT"
	| "VERIFIED_SEGMENT"
	| "VERIFIED_AREA"
	| "APPROXIMATE_AREA"
	| "UNRESOLVED";
export type SpatialReference = {
	kind: "LANDMARK" | "ROAD_SECTION" | "AREA" | "CHAINAGE";
	name: string;
	roadRef?: string;
	fromMeters?: number;
	toMeters?: number;
};
export type SpatialIncident = {
	id: string;
	incidentId?: string;
	evidenceId?: string;
	lifecycleStatus?: IncidentLifecycle;
	precision: SpatialPrecision;
	applicability:
		| "CONFIRMED_INTERSECTION"
		| "POTENTIAL_APPLICABILITY"
		| "UNRESOLVED_SCOPE"
		| "NO_INTERSECTION";
	category: "PHYSICAL" | "PEDESTRIAN" | "COMMERCIAL" | "INFORMATION";
	effect: string;
	geometry?: SafetyGeometry;
	blockedGeometry?: SafetyGeometry;
	sourceUrl: string;
	referenceUrl?: string;
	reason: string;
	eventDate?: string | null;
	temporalStatus?: string;
	verificationStatus?: string;
	reportedStatus?: string | null;
};
type CatalogEntry = {
	scopeName: string;
	administrativeArea?: string;
	administrativeAliases?: string[];
	aliases?: string[];
	kind: SpatialReference["kind"];
	name: string;
	roadRef?: string;
	geometry: SafetyGeometry;
	sourceUrl: string;
	permissionRef: string;
	// A surveyed/calibrated interval on the original, directed road alignment.
	chainage?: { startMeters: number; endMeters: number; linearCalibration: true };
};
export const geometryPrecision = (geometry?: SafetyGeometry | null): SpatialPrecision =>
	!geometry
		? "UNRESOLVED"
		: ["Point", "MultiPoint"].includes(geometry.type)
			? "VERIFIED_POINT"
			: ["LineString", "MultiLineString"].includes(geometry.type)
				? "VERIFIED_SEGMENT"
				: "VERIFIED_AREA";
const https = (v: unknown): v is string => {
	try {
		return (
			typeof v === "string" &&
			new URL(v).protocol === "https:" &&
			!new URL(v).username &&
			!new URL(v).password
		);
	} catch {
		return false;
	}
};
const validName = (v: unknown): v is string =>
	typeof v === "string" && !!v.trim() && v.length <= 300;
export function isSpatialReference(v: unknown): v is SpatialReference {
	if (!v || typeof v !== "object") return false;
	const r = v as SpatialReference;
	return (
		validName(r.name) &&
		["LANDMARK", "ROAD_SECTION", "AREA", "CHAINAGE"].includes(r.kind) &&
		(r.roadRef === undefined || validName(r.roadRef)) &&
		(r.kind === "CHAINAGE"
			? typeof r.fromMeters === "number" &&
				Number.isFinite(r.fromMeters) &&
				r.fromMeters >= 0 &&
				(r.toMeters === undefined || (Number.isFinite(r.toMeters) && r.toMeters > r.fromMeters))
			: r.fromMeters === undefined && r.toMeters === undefined)
	);
}
function catalog(): CatalogEntry[] {
	try {
		const raw = process.env.ROUTE_SPATIAL_REFERENCE_CATALOG;
		if (!raw || raw.length > 2_000_000) return [];
		const parsed = JSON.parse(raw);
		return Array.isArray(parsed) && parsed.length <= 500 ? parsed : [];
	} catch {
		return [];
	}
}
/** A containing authorized area is search context only, never proof of route applicability. */
export async function containingDiscoveryArea(
	db: Pick<DataSource, "query">,
	center: number[],
	administration: string,
	entries = catalog()
): Promise<string | undefined> {
	if (center.length !== 2 || !center.every(Number.isFinite)) return undefined;
	const areas = entries.filter(
		(e) =>
			e?.kind === "AREA" &&
			validName(e.name) &&
			!e.name.includes("|") &&
			(e.administrativeArea === administration ||
				(Array.isArray(e.administrativeAliases) &&
					e.administrativeAliases.includes(administration))) &&
			validName(e.permissionRef) &&
			https(e.sourceUrl) &&
			isSafetyGeometry(e.geometry) &&
			["Polygon", "MultiPolygon"].includes(e.geometry.type)
	);
	if (!areas.length) return undefined;
	try {
		const rows: { name: string }[] = await db.query(
			`SELECT DISTINCT entry->>'name' AS name FROM jsonb_array_elements($1::jsonb) entry
			 WHERE ST_IsValid(ST_GeomFromGeoJSON((entry->'geometry')::text)) AND
			 ST_Covers(ST_GeomFromGeoJSON((entry->'geometry')::text), ST_SetSRID(ST_MakePoint($2,$3),4326))`,
			[JSON.stringify(areas.map(({ name, geometry }) => ({ name, geometry }))), ...center]
		);
		return rows.length === 1 ? rows[0].name : undefined;
	} catch {
		return undefined;
	}
}
/** Only explicitly authorized, uniquely identified reference data; never a trekking line measure. */
export async function resolveSpatialReference(
	db: Pick<DataSource, "query">,
	scopeName: string,
	reference: SpatialReference,
	administrativeArea?: string,
	entries = catalog()
) {
	if (!isSpatialReference(reference)) return undefined;
	const matches = entries.filter(
		(e) =>
			e &&
			e.scopeName === scopeName &&
			(administrativeArea === undefined ||
				e.administrativeArea === administrativeArea ||
				(Array.isArray(e.administrativeAliases) &&
					e.administrativeAliases.includes(administrativeArea))) &&
			e.kind === reference.kind &&
			(e.name === reference.name ||
				e.roadRef === reference.name ||
				(Array.isArray(e.aliases) && e.aliases.includes(reference.name))) &&
			(reference.roadRef === undefined || e.roadRef === reference.roadRef) &&
			validName(e.permissionRef) &&
			https(e.sourceUrl) &&
			isSafetyGeometry(e.geometry)
	);
	if (matches.length !== 1) return undefined;
	const entry = matches[0];
	let geometry: SafetyGeometry = entry.geometry;
	if (reference.kind === "CHAINAGE") {
		const c = entry.chainage;
		const from = reference.fromMeters;
		if (
			from === undefined ||
			!c ||
			c.linearCalibration !== true ||
			entry.geometry.type !== "LineString" ||
			!Number.isFinite(c.startMeters) ||
			!Number.isFinite(c.endMeters) ||
			c.startMeters < 0 ||
			c.endMeters <= c.startMeters ||
			from < c.startMeters ||
			(reference.toMeters ?? from) > c.endMeters
		)
			return undefined;
		const fraction = (m: number) => (m - c.startMeters) / (c.endMeters - c.startMeters);
		const [row] = await db.query(
			`WITH x AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($1::text),4326) g)
             SELECT ST_AsGeoJSON(ST_LineSubstring(g::geography,$2::float8,$3::float8)::geometry, 15)::json AS geometry
             FROM x WHERE ST_IsValid(g) AND ST_IsSimple(g) AND ST_Length(g::geography)>0`,
			[JSON.stringify(entry.geometry), fraction(from), fraction(reference.toMeters ?? from)]
		);
		if (
			!isSafetyGeometry(row?.geometry) ||
			row.geometry.type !== (reference.toMeters === undefined ? "Point" : "LineString")
		)
			return undefined;
		geometry = row.geometry;
	} else if (
		(reference.kind === "LANDMARK" && geometry.type !== "Point") ||
		(reference.kind === "ROAD_SECTION" &&
			!["LineString", "MultiLineString"].includes(geometry.type)) ||
		(reference.kind === "AREA" && !["Polygon", "MultiPolygon"].includes(geometry.type))
	)
		return undefined;
	return { geometry, precision: geometryPrecision(geometry), referenceUrl: entry.sourceUrl };
}

export function parseChainage(value: string): number | undefined {
	const m = /^(?:km)\s*(\d{1,5})(?:\s*\+\s*(\d{1,3}))?$/iu.exec(value.trim());
	if (!m) return undefined;
	const meters = Number(m[1]) * 1000 + Number(m[2] ?? 0);
	return Number.isSafeInteger(meters) ? meters : undefined;
}
/** Only explicit labelled coordinate pairs; do not guess order or decimal separators. */
export function parseExplicitCoordinates(value: string): SafetyGeometry | undefined {
	const latFirst =
		/^(?:tọa độ\s*:\s*)?(?:vĩ độ|latitude|lat)\s*[:=]\s*(-?\d{1,2}\.\d+)\s*[,;]\s*(?:kinh độ|longitude|lon|lng)\s*[:=]\s*(-?\d{1,3}\.\d+)$/iu.exec(
			value.trim()
		);
	const lonFirst =
		/^(?:tọa độ\s*:\s*)?(?:kinh độ|longitude|lon|lng)\s*[:=]\s*(-?\d{1,3}\.\d+)\s*[,;]\s*(?:vĩ độ|latitude|lat)\s*[:=]\s*(-?\d{1,2}\.\d+)$/iu.exec(
			value.trim()
		);
	const coordinates: [number, number] | undefined = latFirst
		? [Number(latFirst[2]), Number(latFirst[1])]
		: lonFirst
			? [Number(lonFirst[1]), Number(lonFirst[2])]
			: undefined;
	if (!coordinates) return undefined;
	if (coordinates[0] < 102 || coordinates[0] > 110 || coordinates[1] < 8 || coordinates[1] > 24)
		return undefined;
	return { type: "Point", coordinates };
}
type EvidenceClaim<T> = { value: T; evidenceReferences: string[] };
export type SpatialEvidence = {
	version: 1;
	status: "CONFLICT" | "EVIDENCE_VALIDATED" | "INSUFFICIENT";
	fields: {
		coordinates?: EvidenceClaim<{ longitude: number; latitude: number; crs: string }>;
		roadReference?: EvidenceClaim<string>;
		chainage?: EvidenceClaim<{ fromMeters: number; toMeters?: number }>;
		landmark?: EvidenceClaim<string>;
		roadSection?: EvidenceClaim<string>;
		sectionEndpoints?: EvidenceClaim<{ start: string; end: string }>;
		approximateArea?: EvidenceClaim<string>;
	};
};
function evidenceValue<T>(claim?: EvidenceClaim<T>): T | undefined {
	return claim &&
		Array.isArray(claim.evidenceReferences) &&
		claim.evidenceReferences.length > 0 &&
		claim.evidenceReferences.length <= 4 &&
		claim.evidenceReferences.every(
			(id) => typeof id === "string" && /^E[a-f0-9]{12}-[1-9]\d*$/.test(id)
		)
		? claim.value
		: undefined;
}
export type DiscoverySpatialFact = {
	sourceUrl: string;
	incidentId?: string;
	evidenceId?: string;
	statusObservedDate?: string | null;
	effectiveUntil?: string | null;
	discoveryScope?: string;
	eventDate?: string | null;
	temporalStatus?: string;
	currentStatus?: string | null;
	spatialEvidence?: SpatialEvidence;
	location?: string | null;
	administrativeArea?: string | null;
	affectedRoadOrTrail?: string | null;
	restrictionScope?: string | null;
	incidentType?: string | null;
	physicalCondition?: string | null;
	accessRestriction?: string | null;
	commercialRestriction?: string | null;
	spatialPrecision?: string | null;
};

export type IncidentLifecycle =
	| "NEWLY_REPORTED"
	| "ONGOING"
	| "HISTORICAL"
	| "RECOVERED"
	| "EXPIRED"
	| "CONFLICTING"
	| "UNKNOWN";
/** Expired evidence isn't proof of recovery. A reopening is a source report, not an authoritative decision. */
export function incidentLifecycle(
	fact: DiscoverySpatialFact,
	asOf = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10)
): IncidentLifecycle {
	if (fact.spatialEvidence?.status === "CONFLICT") return "CONFLICTING";
	if (fact.temporalStatus === "RETAINED_REPORT_REVIEW") return "UNKNOWN";
	if (fact.temporalStatus?.includes("HISTORICAL")) return "HISTORICAL";
	if (fact.effectiveUntil && fact.effectiveUntil < asOf) return "EXPIRED";
	if (
		fact.temporalStatus === "FUTURE_DATE_REVIEW" ||
		fact.temporalStatus === "FUTURE_EFFECTIVE" ||
		fact.temporalStatus === "PLAN_NOT_IMPLEMENTATION"
	)
		return "UNKNOWN";
	if (
		fact.statusObservedDate &&
		Date.parse(asOf) - Date.parse(fact.statusObservedDate) > 30 * 86400000
	)
		return "HISTORICAL";
	if (
		fact.currentStatus === "RESOLVED" &&
		fact.statusObservedDate &&
		fact.statusObservedDate <= asOf
	)
		return "RECOVERED";
	if (
		fact.currentStatus === "PERSISTING" &&
		fact.statusObservedDate &&
		fact.statusObservedDate <= asOf
	)
		return "ONGOING";
	if (fact.eventDate === asOf) return "NEWLY_REPORTED";
	return "UNKNOWN";
}

/** An area-level search lead is not a mapped incident. Only display the confirmed
 * area itself, never a guessed point or the extent of a hazard. */
export async function resolveDiscoverySearchArea(
	_db: Pick<DataSource, "query">,
	_line: GeoLineString,
	scope: string | undefined,
	candidates: {
		sourceUrl: string;
		geographicStatus?: string;
		searchScopes?: string[];
		physicalSearchSignal?: boolean;
		accessSearchSignal?: boolean;
	}[],
	_bbox?: number[]
): Promise<SpatialIncident | undefined> {
	const [name, admin] = (scope ?? "").split("|");
	if (!name || !admin) return;
	const primary = `${name}|${admin}`;
	// Merged metadata cannot establish which scope supplied the stronger match.
	// Do not promote parent/corridor hits or missing administrative evidence.
	const lead = candidates.find(
		(c) =>
			https(c.sourceUrl) &&
			c.geographicStatus === "LOCATION_CANDIDATE_REVIEW" &&
			(c.physicalSearchSignal || c.accessSearchSignal) &&
			!!c.searchScopes?.length &&
			c.searchScopes.every((s) => s === primary)
	);
	if (!lead) return;
	// Search coverage is not incident geometry. Keep the lead textual.
	return {
		id: `search-area:${primary}`,
		precision: "UNRESOLVED",
		applicability: "UNRESOLVED_SCOPE",
		category: "INFORMATION",
		effect: "UNVERIFIED",
		sourceUrl: lead.sourceUrl,
		reason: `Chưa xác định vị trí sự cố tại ${name}.`,
	};
}
/** Exact names or explicit milestone tags on an identified road; never snap by distance. */
export function resolveOsmIncidentReference(
	elements: Element[],
	bbox: number[],
	fact: DiscoverySpatialFact
) {
	const location = fact.location;
	if (bbox.length !== 4 || !bbox.every(Number.isFinite) || !location) return undefined;
	const [w, s, e, n] = bbox;
	if (w < 102 || e > 110 || s < 8 || n > 24 || w >= e || s >= n || e - w > 0.5 || n - s > 0.5)
		return undefined;
	const km = parseChainage(location);
	const roadNodes = new Set<number>();
	if (km !== undefined && fact.affectedRoadOrTrail) {
		for (const way of elements) {
			const tags = way.tags ?? {};
			if (
				way.type === "way" &&
				[tags.name, tags.official_name, tags.ref, tags.alt_name].includes(fact.affectedRoadOrTrail)
			)
				for (const id of way.nodes ?? []) roadNodes.add(id);
		}
	}
	const matches = elements.filter((node) => {
		const t = node.tags ?? {};
		return (
			node.type === "node" &&
			Number.isSafeInteger(node.id) &&
			node.id > 0 &&
			typeof node.lon === "number" &&
			typeof node.lat === "number" &&
			node.lon >= w &&
			node.lon <= e &&
			node.lat >= s &&
			node.lat <= n &&
			(km !== undefined
				? t.highway === "milestone" &&
					roadNodes.has(node.id) &&
					[t.name, t.ref].some((v) => typeof v === "string" && parseChainage(v) === km)
				: fact.spatialPrecision === "named_place" &&
					[t.name, t.official_name, t.alt_name, t["name:vi"]].includes(location) &&
					!!(t.tourism || t.natural || t.waterway || t.highway === "trailhead"))
		);
	});
	if (matches.length !== 1) return undefined;
	const node = matches[0];
	if (typeof node.lon !== "number" || typeof node.lat !== "number") return undefined;
	return {
		geometry: { type: "Point", coordinates: [node.lon, node.lat] } as SafetyGeometry,
		precision: "VERIFIED_POINT" as SpatialPrecision,
		referenceUrl: `https://www.openstreetmap.org/node/${node.id}`,
	};
}

/** Source facts remain advisory even if their location can be mapped. */
export async function resolveDiscoverySpatial(
	db: Pick<DataSource, "query">,
	line: GeoLineString,
	scope: string | undefined,
	facts: DiscoverySpatialFact[],
	confirmedBbox?: number[],
	readOsm?: () => Promise<Element[]>,
	verifyCoordinateContext?: (point: [number, number], administration: string) => Promise<boolean>
): Promise<SpatialIncident[]> {
	const results: SpatialIncident[] = [];
	let osm: Promise<Element[]> | undefined;
	const coordinateChecks = new Map<string, Promise<boolean>>();
	const identity = (f: DiscoverySpatialFact) =>
		f.eventDate && f.affectedRoadOrTrail && f.location && f.administrativeArea
			? JSON.stringify([f.eventDate, f.administrativeArea, f.affectedRoadOrTrail, f.location])
			: undefined;
	const pointsByIdentity = new Map<string, Set<string>>();
	for (const fact of facts) {
		const key = identity(fact);
		const point = evidenceValue(fact.spatialEvidence?.fields?.coordinates);
		if (!key || !point) continue;
		const points = pointsByIdentity.get(key) ?? new Set<string>();
		points.add(JSON.stringify([point.longitude, point.latitude, point.crs]));
		pointsByIdentity.set(key, points);
	}
	for (const fact of facts.slice(0, 12)) {
		if (!https(fact.sourceUrl)) continue;
		const [scopeName, ...admin] = (fact.discoveryScope ?? scope ?? "").split("|");
		const categories: SpatialIncident["category"][] = [];
		if (fact.physicalCondition || fact.incidentType) categories.push("PHYSICAL");
		if (fact.accessRestriction) categories.push("PEDESTRIAN");
		if (fact.commercialRestriction) categories.push("COMMERCIAL");
		for (const category of categories) {
			const r: SpatialIncident = {
				id: `${fact.evidenceId ?? fact.sourceUrl}:${category}`,
				incidentId: fact.incidentId,
				evidenceId: fact.evidenceId,
				lifecycleStatus: incidentLifecycle(fact),
				precision: "UNRESOLVED",
				applicability: "UNRESOLVED_SCOPE",
				category,
				effect: "UNVERIFIED",
				sourceUrl: fact.sourceUrl,
				eventDate: fact.eventDate,
				temporalStatus: fact.temporalStatus,
				verificationStatus: "EVIDENCE_VALIDATED",
				reportedStatus: fact.currentStatus,
				reason:
					category === "PHYSICAL"
						? "Nguồn báo sự cố vật lý"
						: category === "COMMERCIAL"
							? "Nguồn báo hạn chế thương mại"
							: "Nguồn báo tình trạng tiếp cận",
			};
			try {
				const identityKey = identity(fact);
				const conflicting =
					fact.spatialEvidence?.status === "CONFLICT" ||
					(identityKey !== undefined && (pointsByIdentity.get(identityKey)?.size ?? 0) > 1);
				if (conflicting) r.lifecycleStatus = "CONFLICTING";
				if (scopeName && fact.administrativeArea && !conflicting) {
					const evidence =
						fact.spatialEvidence?.version === 1 ? fact.spatialEvidence.fields : undefined;
					const road = evidenceValue(evidence?.roadReference);
					const chainage = evidenceValue(evidence?.chainage);
					const landmark = evidenceValue(evidence?.landmark);
					const section = evidenceValue(evidence?.roadSection);
					const approx = evidenceValue(evidence?.approximateArea);
					const coords = evidenceValue(evidence?.coordinates);
					const refs: SpatialReference[] = [];
					if (category === "COMMERCIAL") {
						if (fact.restrictionScope) refs.push({ kind: "AREA", name: fact.restrictionScope });
					} else {
						if (road && chainage) refs.push({ kind: "CHAINAGE", name: road, ...chainage });
						if (road && section) refs.push({ kind: "ROAD_SECTION", name: section, roadRef: road });
						if (landmark && !approx) refs.push({ kind: "LANDMARK", name: landmark });
					}
					let place: Awaited<ReturnType<typeof resolveSpatialReference>>;
					for (const ref of refs) {
						place = await resolveSpatialReference(db, scopeName, ref, fact.administrativeArea);
						if (place) break;
					}
					const sameScope =
						(!fact.discoveryScope || fact.discoveryScope === scope) &&
						admin.includes(fact.administrativeArea);
					if (
						!place &&
						category !== "COMMERCIAL" &&
						readOsm &&
						confirmedBbox &&
						sameScope &&
						((road && chainage && chainage.toMeters === undefined) || (landmark && !approx))
					) {
						osm ??= readOsm().catch(() => []);
						const location =
							chainage && road
								? `Km${Math.floor(chainage.fromMeters / 1000)}+${chainage.fromMeters % 1000}`
								: landmark;
						place = resolveOsmIncidentReference(await osm, confirmedBbox, {
							...fact,
							location,
							affectedRoadOrTrail: road,
							spatialPrecision: landmark ? "named_place" : fact.spatialPrecision,
						});
					}
					if (category !== "COMMERCIAL" && coords) {
						// Independently check the declared CRS, numeric bounds and confirmed
						// geographic context. The bounding box is NEVER returned as hazard geometry.
						const { longitude: x, latitude: y, crs } = coords;
						const valid =
							crs === "EPSG:4326" &&
							Number.isFinite(x) &&
							Number.isFinite(y) &&
							x >= 102 &&
							x <= 110 &&
							y >= 8 &&
							y <= 24;
						const point: SafetyGeometry = { type: "Point", coordinates: [x, y] };
						const area = valid
							? await resolveSpatialReference(
									db,
									scopeName,
									{ kind: "AREA", name: scopeName },
									fact.administrativeArea
								)
							: undefined;
						let covered = false;
						if (area) {
							const [row] = await db.query(
								"SELECT ST_CoveredBy(ST_GeomFromGeoJSON($1::text),ST_GeomFromGeoJSON($2::text)) AS covered",
								[JSON.stringify(point), JSON.stringify(area.geometry)]
							);
							covered = row?.covered === true;
						} else if (
							valid &&
							sameScope &&
							confirmedBbox?.length === 4 &&
							confirmedBbox.every(Number.isFinite)
						) {
							const [w, s, e, n] = confirmedBbox;
							covered =
								w < e &&
								s < n &&
								e - w <= 0.5 &&
								n - s <= 0.5 &&
								x >= w &&
								x <= e &&
								y >= s &&
								y <= n;
							const checkKey = JSON.stringify([x, y, fact.administrativeArea]);
							if (
								covered &&
								verifyCoordinateContext &&
								!coordinateChecks.has(checkKey) &&
								coordinateChecks.size < 3
							)
								coordinateChecks.set(
									checkKey,
									verifyCoordinateContext([x, y], fact.administrativeArea).catch(() => false)
								);
							covered = covered && (await coordinateChecks.get(checkKey)) === true;
						}
						if (covered && place) {
							const [row] = await db.query(
								"SELECT ST_Intersects(ST_GeomFromGeoJSON($1::text),ST_GeomFromGeoJSON($2::text)) AS intersects",
								[JSON.stringify(point), JSON.stringify(place.geometry)]
							);
							covered = row?.intersects === true;
						}
						place = covered
							? { geometry: point, precision: "VERIFIED_POINT", referenceUrl: fact.sourceUrl }
							: undefined;
					} else if (!place && category !== "COMMERCIAL" && approx) {
						const area = await resolveSpatialReference(
							db,
							scopeName,
							{ kind: "AREA", name: approx },
							fact.administrativeArea
						);
						if (area) place = { ...area, precision: "APPROXIMATE_AREA" };
					}
					if (place) {
						const [match] = await db.query(
							"SELECT ST_Intersects(ST_GeomFromGeoJSON($1::text)::geography,ST_GeomFromGeoJSON($2::text)::geography) AS intersects, ST_DWithin(ST_GeomFromGeoJSON($1::text)::geography,ST_GeomFromGeoJSON($2::text)::geography,100) AS nearby",
							[JSON.stringify(line), JSON.stringify(place.geometry)]
						);
						if (typeof match?.intersects !== "boolean") throw Error("SPATIAL_UNAVAILABLE");
						Object.assign(r, place, {
							applicability:
								match?.intersects || match?.nearby
									? "POTENTIAL_APPLICABILITY"
									: place.precision === "APPROXIMATE_AREA"
										? "UNRESOLVED_SCOPE"
										: "NO_INTERSECTION",
						});
					}
				}
			} catch {
				/* spatial provider failure is unresolved */
			}
			if (category === "PHYSICAL")
				r.reason =
					[fact.incidentType, fact.physicalCondition, fact.location].filter(Boolean).join(" · ") ||
					r.reason;
			if (category === "COMMERCIAL" && fact.commercialRestriction)
				r.reason =
					fact.commercialRestriction === "PROHIBITED"
						? "Nguồn báo cấm tổ chức chuyến"
						: fact.commercialRestriction === "CONDITIONAL"
							? "Nguồn báo điều kiện tổ chức chuyến"
							: r.reason;
			if (category === "PEDESTRIAN" && fact.accessRestriction)
				r.reason =
					fact.accessRestriction === "CLOSED"
						? "Nguồn báo đóng đường"
						: fact.accessRestriction === "OPEN"
							? "Nguồn báo mở lại"
							: r.reason;
			results.push(r);
		}
	}
	return results;
}

/** Read existing authoritative access gates, including commercial gates independently.
 * Red geometry is the actual intersecting route edges, not a fabricated hazard footprint.
 */
export async function officialSpatialIncidents(
	db: Pick<DataSource, "query">,
	line: GeoLineString
): Promise<SpatialIncident[]> {
	return db.query(
		`WITH p AS (SELECT ST_GeomFromGeoJSON($1::text)::geography AS path),
    a AS (SELECT x.*,false AS commercial FROM p CROSS JOIN LATERAL ctms_route_access(path,now(),now()+interval '1 microsecond') x
        UNION ALL SELECT x.*,true FROM p CROSS JOIN LATERAL ctms_trip_commercial_access(path,now(),now()+interval '1 microsecond') x
        UNION ALL SELECT d.revision,'UNVERIFIED'::text,d.reason_vi::text,(d.payload::jsonb->>'claim'='COMMERCIAL_PROHIBITION') FROM p CROSS JOIN route_access_decisions d
        WHERE d.action<>'REOPEN' AND d.scope IS NOT NULL AND d.valid_from<=now() AND (d.valid_until IS NULL OR d.valid_until>now())
        AND ST_DWithin(d.scope,p.path,100) AND NOT ST_Intersects(d.scope,p.path)
        AND NOT EXISTS(SELECT 1 FROM route_access_decisions r WHERE r.supersedes=d.revision AND r.valid_from<=now()))
    SELECT d.revision::text AS id, pr.precision,
        CASE WHEN a.effect='UNVERIFIED' THEN 'POTENTIAL_APPLICABILITY' WHEN pr.precision IN ('VERIFIED_POINT','VERIFIED_SEGMENT','VERIFIED_AREA') THEN 'CONFIRMED_INTERSECTION'
        WHEN pr.precision='APPROXIMATE_AREA' THEN 'POTENTIAL_APPLICABILITY' ELSE 'UNRESOLVED_SCOPE' END AS applicability,
        CASE WHEN a.commercial THEN 'COMMERCIAL' WHEN d.payload::jsonb->>'claim'='OBSTRUCTION' THEN 'PHYSICAL'
        WHEN d.payload::jsonb->>'claim' IN ('CLOSURE','PERMIT','GUIDE') THEN 'PEDESTRIAN' ELSE 'INFORMATION' END AS category,
        a.effect,a.reason,d.evidence_url AS "sourceUrl",d.spatial_reference_url AS "referenceUrl",
        CASE WHEN pr.precision<>'UNRESOLVED' THEN ST_AsGeoJSON(d.scope::geometry,15)::json END AS geometry,
        CASE WHEN a.effect='BLOCKED' AND NOT a.commercial AND pr.precision IN ('VERIFIED_POINT','VERIFIED_SEGMENT','VERIFIED_AREA')
        THEN (SELECT ST_AsGeoJSON(ST_Collect(s.geom),15)::json FROM ST_DumpSegments(p.path::geometry) s WHERE ST_Intersects(s.geom::geography,d.scope)) END AS "blockedGeometry"
    FROM a JOIN route_access_decisions d USING(revision) CROSS JOIN p
    CROSS JOIN LATERAL (SELECT COALESCE(d.spatial_precision,
       CASE WHEN d.payload::jsonb->>'precision'='EXACT' AND d.scope IS NOT NULL THEN
          CASE ST_Dimension(d.scope::geometry) WHEN 0 THEN 'VERIFIED_POINT' WHEN 1 THEN 'VERIFIED_SEGMENT' ELSE 'VERIFIED_AREA' END
       WHEN d.payload::jsonb->>'precision'='AREA' AND d.payload::jsonb->>'claim'<>'OBSTRUCTION' THEN 'VERIFIED_AREA'
       WHEN d.scope IS NOT NULL THEN 'APPROXIMATE_AREA' ELSE 'UNRESOLVED' END) AS precision) pr LIMIT 100`,
		[JSON.stringify(line)]
	);
}
