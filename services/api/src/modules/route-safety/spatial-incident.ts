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
export type DiscoverySpatialFact = {
	sourceUrl: string;
	discoveryScope?: string;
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

/** An area-level search lead is not a mapped incident. Only display the confirmed
 * area itself, never a guessed point or the extent of a hazard. */
export async function resolveDiscoverySearchArea(
	db: Pick<DataSource, "query">,
	line: GeoLineString,
	scope: string | undefined,
	candidates: {
		sourceUrl: string;
		geographicStatus?: string;
		searchScopes?: string[];
		physicalSearchSignal?: boolean;
		accessSearchSignal?: boolean;
	}[],
	bbox?: number[]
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
	try {
		const area = await resolveSpatialReference(db, name, { kind: "AREA", name }, admin);
		let geometry = area?.geometry;
		let referenceUrl = area?.referenceUrl;
		if (!geometry && bbox?.length === 4 && bbox.every(Number.isFinite)) {
			const [w, s, e, n] = bbox;
			if (
				w >= 102 &&
				e <= 110 &&
				s >= 8 &&
				n <= 24 &&
				w < e &&
				s < n &&
				e - w <= 0.5 &&
				n - s <= 0.5
			) {
				geometry = {
					type: "Polygon",
					coordinates: [
						[
							[w, s],
							[e, s],
							[e, n],
							[w, n],
							[w, s],
						],
					],
				};
				referenceUrl = "https://www.maptiler.com/";
			}
		}
		if (!geometry) return;
		const [match] = await db.query(
			"SELECT ST_Intersects(ST_GeomFromGeoJSON($1::text)::geography,ST_GeomFromGeoJSON($2::text)::geography) AS intersects",
			[JSON.stringify(line), JSON.stringify(geometry)]
		);
		if (match?.intersects !== true) return;
		return {
			id: `search-area:${primary}`,
			precision: "APPROXIMATE_AREA",
			applicability: "UNRESOLVED_SCOPE",
			category: "INFORMATION",
			effect: "UNVERIFIED",
			geometry,
			sourceUrl: lead.sourceUrl,
			referenceUrl,
			reason: `Khu vực được nguồn tìm kiếm nhắc đến: ${name}. Chưa xác định vị trí sự cố; đây không phải vùng nguy hiểm đã xác nhận.`,
		};
	} catch {
		return undefined;
	}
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
	readOsm?: () => Promise<Element[]>
): Promise<SpatialIncident[]> {
	const results: SpatialIncident[] = [];
	let osm: Promise<Element[]> | undefined;
	for (const fact of facts.slice(0, 12)) {
		if (!https(fact.sourceUrl)) continue;
		const [scopeName, ...admin] = (fact.discoveryScope ?? scope ?? "").split("|");
		const categories: SpatialIncident["category"][] = [];
		if (fact.physicalCondition || fact.incidentType) categories.push("PHYSICAL");
		if (fact.accessRestriction) categories.push("PEDESTRIAN");
		if (fact.commercialRestriction) categories.push("COMMERCIAL");
		for (const category of categories) {
			const r: SpatialIncident = {
				id: `${fact.sourceUrl}:${category}`,
				precision: "UNRESOLVED",
				applicability: "UNRESOLVED_SCOPE",
				category,
				effect: "UNVERIFIED",
				sourceUrl: fact.sourceUrl,
				reason:
					category === "PHYSICAL"
						? "Nguồn báo sự cố vật lý"
						: category === "COMMERCIAL"
							? "Nguồn báo hạn chế thương mại"
							: "Nguồn báo tình trạng tiếp cận",
			};
			try {
				if (scopeName && fact.administrativeArea) {
					const km = fact.location ? parseChainage(fact.location) : undefined;
					// No whole-road promotion: a road name alone does not establish affected extent.
					const ref: SpatialReference | undefined =
						category === "COMMERCIAL"
							? fact.restrictionScope
								? { kind: "AREA", name: fact.restrictionScope }
								: undefined
							: km !== undefined && fact.affectedRoadOrTrail
								? { kind: "CHAINAGE", name: fact.affectedRoadOrTrail, fromMeters: km }
								: fact.location && fact.spatialPrecision === "named_place"
									? { kind: "LANDMARK", name: fact.location }
									: undefined;
					let place =
						ref && (await resolveSpatialReference(db, scopeName, ref, fact.administrativeArea));
					if (
						!place &&
						category !== "COMMERCIAL" &&
						fact.location &&
						fact.affectedRoadOrTrail &&
						fact.location !== fact.affectedRoadOrTrail &&
						km === undefined
					) {
						place = await resolveSpatialReference(
							db,
							scopeName,
							{ kind: "ROAD_SECTION", name: fact.location, roadRef: fact.affectedRoadOrTrail },
							fact.administrativeArea
						);
					}
					if (
						!place &&
						category !== "COMMERCIAL" &&
						readOsm &&
						confirmedBbox &&
						admin.includes(fact.administrativeArea) &&
						(!fact.discoveryScope || fact.discoveryScope === scope) &&
						(km !== undefined || fact.spatialPrecision === "named_place")
					) {
						osm ??= readOsm().catch(() => []);
						place = resolveOsmIncidentReference(await osm, confirmedBbox, fact);
					}
					// A known administrative/protected boundary is a search area, NOT incident extent.
					if (!place) {
						const area = await resolveSpatialReference(
							db,
							scopeName,
							{ kind: "AREA", name: scopeName },
							fact.administrativeArea
						);
						if (area) place = { ...area, precision: "APPROXIMATE_AREA" };
						else if (
							(!fact.discoveryScope || fact.discoveryScope === scope) &&
							admin.includes(fact.administrativeArea) &&
							confirmedBbox?.length === 4 &&
							confirmedBbox.every(Number.isFinite)
						) {
							const [w, s, e, n] = confirmedBbox;
							// This is the provider's bounding box, not a derived hazard perimeter.
							if (
								w >= 102 &&
								e <= 110 &&
								s >= 8 &&
								n <= 24 &&
								w < e &&
								s < n &&
								e - w <= 0.5 &&
								n - s <= 0.5
							)
								place = {
									geometry: {
										type: "Polygon",
										coordinates: [
											[
												[w, s],
												[e, s],
												[e, n],
												[w, n],
												[w, s],
											],
										],
									},
									precision: "APPROXIMATE_AREA",
									referenceUrl: "https://www.maptiler.com/",
								};
						}
					}
					if (
						place &&
						category !== "COMMERCIAL" &&
						place.precision === "APPROXIMATE_AREA" &&
						fact.location
					) {
						const point = parseExplicitCoordinates(fact.location);
						if (point) {
							const [covered] = await db.query(
								"SELECT ST_CoveredBy(ST_GeomFromGeoJSON($1::text),ST_GeomFromGeoJSON($2::text)) AS covered",
								[JSON.stringify(point), JSON.stringify(place.geometry)]
							);
							if (covered?.covered)
								place = { ...place, geometry: point, precision: "VERIFIED_POINT" };
						}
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
