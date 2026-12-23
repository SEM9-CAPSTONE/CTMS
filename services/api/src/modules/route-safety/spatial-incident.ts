import { createHash } from "node:crypto";
import type { Redis } from "ioredis";
import type { DataSource } from "typeorm";
import type { GeoLineString } from "../trekking-routes/entities/trekking-route.entity";
import { type Element, TrailReadError, discoveryFailure } from "../trekking-routes/trail-network";
import { roadReferenceKey, roadReferenceMatches } from "./road-reference-name";
import {
	type RoadCalibrationAnchor,
	type RouteChainageContext,
	type SearchCalibrationToken,
	resolveCalibratedRouteChainage,
} from "./route-chainage";
import type { SafetyGeometry } from "./route-safety.types";
import { isSafetyGeometry } from "./safety-input";

export type SpatialPrecision =
	| "VERIFIED_POINT"
	| "ESTIMATED_POINT"
	| "VERIFIED_SEGMENT"
	| "APPROXIMATE_SEGMENT"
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
	/** Real mapped reference coverage, not an inferred hazard footprint/radius. */
	uncertaintyGeometry?: SafetyGeometry;
	geometryRole?: "INCIDENT_LOCATION" | "REFERENCE_COVERAGE" | "GEOGRAPHIC_ADVISORY";
	accuracyKind?:
		| "EXPLICIT_COORDINATE"
		| "AUTHORIZED_REFERENCE"
		| "MAPPED_MILESTONE"
		| "BRACKETED_CHAINAGE"
		| "ORIGIN_CHAINAGE"
		| "ROUTE_CALIBRATED_CHAINAGE"
		| "SEARCH_CALIBRATED_CHAINAGE"
		| "NAMED_ROAD_SECTION"
		| "NAMED_AREA";
	blockedGeometry?: SafetyGeometry;
	sourceUrl: string;
	referenceUrl?: string;
	referenceUrls?: string[];
	reason: string;
	eventDate?: string | null;
	firstRecordedDate?: string | null;
	title?: string | null;
	locationLabel?: string | null;
	temporalStatus?: string;
	verificationStatus?: string;
	reportedStatus?: string | null;
};
type SpatialResolution = Pick<
	SpatialIncident,
	| "geometry"
	| "precision"
	| "referenceUrl"
	| "referenceUrls"
	| "geometryRole"
	| "accuracyKind"
	| "uncertaintyGeometry"
> & { geometry: SafetyGeometry };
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
): Promise<SpatialResolution | undefined> {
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
	return {
		geometry,
		precision: geometryPrecision(geometry),
		referenceUrl: entry.sourceUrl,
		geometryRole: "INCIDENT_LOCATION",
		accuracyKind: "AUTHORIZED_REFERENCE",
	};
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
		chainageOrigin?: EvidenceClaim<{
			name: string;
			road: string;
			sourceUrl: string;
			meters: 0;
			sourcePermissionId?: string;
		}>;
		roadCalibrationAnchors?: EvidenceClaim<RoadCalibrationAnchor>[];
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

const referenceName = (value: string) =>
	value.normalize("NFC").trim().toLocaleLowerCase("vi").replace(/\s+/g, " ");
function tagMatches(
	tags: Record<string, string>,
	name: string,
	keys = ["name", "official_name", "name:vi", "name:en", "alt_name", "ref"]
) {
	return keys.some(
		(key) =>
			typeof tags[key] === "string" &&
			tags[key].split(";").some((value) => referenceName(value) === referenceName(name))
	);
}
function validReferenceBounds(bbox: number[]) {
	if (bbox.length !== 4 || !bbox.every(Number.isFinite)) return false;
	const [w, s, e, n] = bbox;
	return (
		w >= 102 && e <= 110 && s >= 8 && n <= 24 && w < e && s < n && e - w <= 0.5 && n - s <= 0.5
	);
}
function referenceNode(node: Element, bbox: number[]): [number, number] | undefined {
	const [w, s, e, n] = bbox;
	if (
		node.type !== "node" ||
		!Number.isSafeInteger(node.id) ||
		node.id <= 0 ||
		typeof node.lon !== "number" ||
		typeof node.lat !== "number" ||
		!Number.isFinite(node.lon) ||
		!Number.isFinite(node.lat) ||
		node.lon < w ||
		node.lon > e ||
		node.lat < s ||
		node.lat > n
	)
		return undefined;
	return [node.lon, node.lat];
}

/** Only milestone tags on the named original road, not route start or distances in a headline. */
function milestoneMeters(tags: Record<string, string>): number | undefined {
	if (tags.highway !== "milestone") return undefined;
	const values = new Set<number>();
	for (const value of [tags.name, tags.ref]) {
		if (typeof value !== "string") continue;
		const km = parseChainage(value);
		if (km !== undefined) values.add(km);
	}
	// OSM highway=milestone distance represents road chainage in kilometres. Reject other units or precision beyond metres.
	const distance =
		typeof tags.distance === "string"
			? /^(\d{1,5})(?:\.(\d{1,3}))?(?:\s*km)?$/iu.exec(tags.distance.trim())
			: null;
	const unit = tags["distance:unit"];
	if (distance && (!unit || (typeof unit === "string" && unit.toLowerCase() === "km")))
		values.add(Number(distance[1]) * 1000 + Number((distance[2] ?? "").padEnd(3, "0")));
	return values.size === 1 ? [...values][0] : undefined;
}
export type DiscoverySpatialFact = {
	sourceUrl: string;
	extractionMethod?: "DETERMINISTIC" | "GEMINI";
	sourceContentMode?: "AUTHORIZED_MANIFEST" | "AUTHORIZED_TAVILY_EXTRACT";
	sourcePermissionId?: string;
	incidentId?: string;
	evidenceId?: string;
	statusObservedDate?: string | null;
	effectiveUntil?: string | null;
	discoveryScope?: string;
	eventDate?: string | null;
	recordedOccurrenceDate?: string | null;
	initialReportDate?: string | null;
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
		geometryRole: "GEOGRAPHIC_ADVISORY",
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
): SpatialResolution | undefined {
	const location = fact.location;
	if (!validReferenceBounds(bbox) || !location) return undefined;
	const km = parseChainage(location);
	const roadNodes = new Set<number>();
	if (km !== undefined && fact.affectedRoadOrTrail) {
		const road = fact.affectedRoadOrTrail;
		const exact = elements.filter((way) => way.type === "way" && tagMatches(way.tags ?? {}, road));
		const relaxed = elements.filter(
			(way) => way.type === "way" && !!way.tags?.highway && roadReferenceMatches(way.tags, road)
		);
		// Normalized aliases may describe different roads. Only relax the match if
		// the available road network is connected, not merely geographically close.
		const exactIds = new Set(exact.map((way) => way.id));
		const hasAliases = relaxed.some((way) => !exactIds.has(way.id));
		const graph = hasAliases ? osmRoadGraph(elements, bbox, road) : undefined;
		const ways = graph && connectedRoadGraph(graph) ? relaxed : exact;
		for (const way of ways) {
			const tags = way.tags ?? {};
			if (way.type === "way" && tags.area !== "yes")
				for (const id of way.nodes ?? []) roadNodes.add(id);
		}
	}
	const matches = elements.filter((node) => {
		const t = node.tags ?? {};
		return (
			!!referenceNode(node, bbox) &&
			(km !== undefined
				? roadNodes.has(node.id) && milestoneMeters(t) === km
				: fact.spatialPrecision === "named_place" &&
					tagMatches(t, location, ["name", "official_name", "alt_name", "name:vi", "name:en"]) &&
					!!(t.tourism || t.natural || t.waterway || t.highway === "trailhead"))
		);
	});
	if (matches.length !== 1) return undefined;
	const node = matches[0];
	if (typeof node.lon !== "number" || typeof node.lat !== "number") return undefined;
	return {
		geometry: { type: "Point", coordinates: [node.lon, node.lat] },
		precision: "VERIFIED_POINT",
		referenceUrl: `https://www.openstreetmap.org/node/${node.id}`,
		geometryRole: "INCIDENT_LOCATION",
		accuracyKind: km === undefined ? "AUTHORIZED_REFERENCE" : "MAPPED_MILESTONE",
	};
}

/** Construct the available named road from complete OSM node edges; no snapping or straight-line links. */
function osmRoadGraph(elements: Element[], bbox: number[], road: string) {
	if (!validReferenceBounds(bbox) || elements.length > 75000) return undefined;
	const nodes = new Map<number, { point: [number, number]; tags: Record<string, string> }>();
	const adjacent = new Map<number, Set<number>>();
	const incompleteNodes = new Set<number>();
	for (const node of elements) {
		const point = referenceNode(node, bbox);
		if (point) nodes.set(node.id, { point, tags: node.tags ?? {} });
	}
	const edge = (a: number, b: number) => {
		let neighbors = adjacent.get(a);
		if (!neighbors) {
			neighbors = new Set();
			adjacent.set(a, neighbors);
		}
		neighbors.add(b);
	};
	for (const way of elements) {
		const tags = way.tags ?? {};
		if (
			way.type !== "way" ||
			!tags.highway ||
			!roadReferenceMatches(tags, road) ||
			tags.area === "yes"
		)
			continue;
		const ids = way.nodes ?? [];
		for (let i = 1; i < ids.length; i++) {
			const a = ids[i - 1];
			const b = ids[i];
			if (a === b) continue;
			if (!nodes.has(a) || !nodes.has(b)) {
				if (nodes.has(a)) incompleteNodes.add(a);
				if (nodes.has(b)) incompleteNodes.add(b);
				continue;
			}
			edge(a, b);
			edge(b, a);
		}
	}
	return { nodes, adjacent, incompleteNodes };
}

type RoadGraph = NonNullable<ReturnType<typeof osmRoadGraph>>;

function connectedRoadGraph(graph: RoadGraph): boolean {
	const first = graph.adjacent.keys().next().value;
	if (first === undefined) return false;
	const seen = new Set([first]);
	const queue = [first];
	for (let i = 0; i < queue.length; i++) {
		for (const next of graph.adjacent.get(queue[i]) ?? []) {
			if (!seen.has(next)) {
				seen.add(next);
				queue.push(next);
			}
		}
		if (queue.length > 10000) return false;
	}
	return seen.size === graph.adjacent.size;
}

/** A unique connected simple path is required. A loop or disconnected/missing nodes is ambiguous. */
function uniqueRoadPath(graph: RoadGraph, start: number, end: number): number[] | undefined {
	if (start === end || !graph.adjacent.has(start) || !graph.adjacent.has(end)) return undefined;
	const queue = [start];
	const parents = new Map<number, number | null>([[start, null]]);
	let edges = 0;
	for (let i = 0; i < queue.length; i++) {
		const node = queue[i];
		const neighbors = graph.adjacent.get(node) ?? new Set<number>();
		edges += neighbors.size;
		for (const next of neighbors)
			if (!parents.has(next)) {
				parents.set(next, node);
				queue.push(next);
			}
		if (queue.length > 10000) return undefined;
	}
	if (!parents.has(end) || edges !== 2 * (queue.length - 1)) return undefined;
	const path: number[] = [];
	let cursor: number | null = end;
	while (cursor !== null) {
		path.push(cursor);
		cursor = parents.get(cursor) ?? null;
	}
	return path.reverse();
}

const pointReference = (id: number) => `https://www.openstreetmap.org/node/${id}`;

/** Chainage anchors are real, unique mapped milestones on the named road. Interpolation is only
 * an estimate, and the complete bracketing road path is kept as uncertainty coverage. */
async function resolveOsmRoadReference(
	db: Pick<DataSource, "query">,
	elements: Element[],
	bbox: number[],
	road: string,
	chainage?: { fromMeters: number; toMeters?: number },
	section?: { start: string; end: string },
	origin?: { name: string; road: string; sourceUrl: string; meters: 0 }
): Promise<SpatialResolution | undefined> {
	const graph = osmRoadGraph(elements, bbox, road);
	if (!graph) return undefined;
	const hasAliases = elements.some(
		(way) =>
			way.type === "way" &&
			!!way.tags?.highway &&
			roadReferenceMatches(way.tags, road) &&
			!tagMatches(way.tags, road)
	);
	if (hasAliases && !connectedRoadGraph(graph)) return undefined;
	const geometryAlong = (ids: number[]): SafetyGeometry | undefined => {
		const coordinates = ids.flatMap((id) => {
			const node = graph.nodes.get(id);
			return node ? [node.point] : [];
		});
		if (coordinates.length !== ids.length || coordinates.length < 2) return undefined;
		return { type: "LineString", coordinates };
	};
	const validMappedLine = async (geometry: SafetyGeometry): Promise<boolean> => {
		const [row] = await db.query(
			`WITH x AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($1::text),4326) AS g)
			 SELECT ST_IsValid(g) AND ST_IsSimple(g) AND ST_Length(g::geography)>0 AS valid FROM x`,
			[JSON.stringify(geometry)]
		);
		return row?.valid === true;
	};
	if (chainage) {
		const from = chainage.fromMeters;
		const to = chainage.toMeters ?? from;
		if (
			!Number.isSafeInteger(from) ||
			!Number.isSafeInteger(to) ||
			from < 0 ||
			to < from ||
			(chainage.toMeters !== undefined && to === from)
		)
			return undefined;
		const anchors = new Map<number, number[]>();
		for (const [id, node] of graph.nodes) {
			if (!graph.adjacent.has(id)) continue;
			const meters = milestoneMeters(node.tags);
			if (meters === undefined) continue;
			const current = anchors.get(meters) ?? [];
			current.push(id);
			anchors.set(meters, current);
		}
		// A documented Km0 is an independent reference, never the Host's route start.
		let confirmedOriginUrl: string | undefined;
		let confirmedOriginNodeUrl: string | undefined;
		if (
			origin &&
			validName(origin.name) &&
			validName(origin.road) &&
			origin.meters === 0 &&
			https(origin.sourceUrl) &&
			roadReferenceKey(origin.road) === roadReferenceKey(road)
		) {
			const named = [...graph.nodes.entries()].filter(([, node]) =>
				tagMatches(node.tags, origin.name, [
					"name",
					"official_name",
					"name:vi",
					"name:en",
					"alt_name",
				])
			);
			// A separate mapped gate POI may share the exact road-node coordinates.
			// Require equality and uniqueness; never snap a nearby landmark to the road.
			const matches =
				named.length === 1
					? [...graph.nodes.entries()].filter(
							([id, node]) =>
								graph.adjacent.has(id) &&
								node.point[0] === named[0][1].point[0] &&
								node.point[1] === named[0][1].point[1]
						)
					: [];
			if (matches.length === 1) {
				const id = matches[0][0];
				const zeros = anchors.get(0);
				if (zeros && (zeros.length !== 1 || zeros[0] !== id)) return undefined;
				const observed = milestoneMeters(matches[0][1].tags);
				if (observed !== undefined && observed !== 0) return undefined;
				anchors.set(0, [id]);
				confirmedOriginUrl = origin.sourceUrl;
				confirmedOriginNodeUrl = pointReference(named[0][0]);
			}
		}
		const sorted = [...anchors.keys()].sort((a, b) => a - b);
		const low = sorted.filter((m) => m <= from).at(-1);
		const high = sorted.find((m) => m >= to);
		// With only Km0, compute distance along a single continuous named road.
		// No extrapolation past available geometry or past another calibration mark.
		// Without two anchors there is no defensible numeric uncertainty radius.
		if (high === undefined && low === 0 && sorted.length === 1) {
			const zeros = anchors.get(0);
			if (zeros?.length !== 1 || graph.adjacent.get(zeros[0])?.size !== 1) return undefined;
			const ends = [...graph.adjacent.entries()].filter(
				([id, neighbors]) => id !== zeros[0] && neighbors.size === 1
			);
			if (ends.length !== 1 || [...graph.adjacent.values()].some((n) => n.size > 2))
				return undefined;
			const path = uniqueRoadPath(graph, zeros[0], ends[0][0]);
			if (!path || path.length !== graph.adjacent.size) return undefined;
			// A clipped/missing edge at the origin or interior could hide another direction.
			// A clipped terminal is permitted only when the requested distance is fully covered.
			if (path.slice(0, -1).some((id) => graph.incompleteNodes.has(id))) return undefined;
			const coverage = geometryAlong(path);
			if (!coverage) return undefined;
			const [row] = await db.query(
				`WITH x AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($1::text),4326) g),
				length AS (SELECT g, ST_Length(g::geography) AS meters FROM x
				 WHERE ST_IsValid(g) AND ST_IsSimple(g))
				SELECT ST_AsGeoJSON(ST_LineSubstring(g::geography,
				 $2::float8 / NULLIF(meters,0), $3::float8 / NULLIF(meters,0))::geometry,15)::json AS geometry
				FROM length WHERE meters>0 AND meters >= $3::float8`,
				[JSON.stringify(coverage), from, to]
			);
			const geometry = row?.geometry;
			if (!isSafetyGeometry(geometry) || geometry.type !== (from === to ? "Point" : "LineString"))
				return undefined;
			const urls = [
				...new Set([
					pointReference(zeros[0]),
					...(confirmedOriginNodeUrl ? [confirmedOriginNodeUrl] : []),
					...(confirmedOriginUrl ? [confirmedOriginUrl] : []),
				]),
			];
			return {
				geometry,
				precision: from === to ? "ESTIMATED_POINT" : "APPROXIMATE_SEGMENT",
				geometryRole: "REFERENCE_COVERAGE",
				accuracyKind: "ORIGIN_CHAINAGE",
				referenceUrl: urls[0],
				referenceUrls: urls,
			};
		}
		if (low === undefined || high === undefined || low === high) return undefined;
		const left = anchors.get(low);
		const right = anchors.get(high);
		if (left?.length !== 1 || right?.length !== 1) return undefined;
		const path = uniqueRoadPath(graph, left[0], right[0]);
		if (!path) return undefined;
		// Reject conflicting intermediate markers instead of calibrating a branch or reset in chainage.
		let previous = low - 1;
		for (const id of path) {
			const marker = milestoneMeters(graph.nodes.get(id)?.tags ?? {});
			if (marker === undefined) continue;
			if (marker <= previous || marker < low || marker > high || anchors.get(marker)?.length !== 1)
				return undefined;
			previous = marker;
		}
		const coverage = geometryAlong(path);
		if (!coverage) return undefined;
		const urls = [
			pointReference(left[0]),
			pointReference(right[0]),
			...(confirmedOriginNodeUrl && low === 0 && confirmedOriginNodeUrl !== pointReference(left[0])
				? [confirmedOriginNodeUrl]
				: []),
			...(confirmedOriginUrl && low === 0 ? [confirmedOriginUrl] : []),
		];
		// A reported interval that spans intermediate calibration marks is covered by the outer
		// verified road interval. Do not interpolate it with one global chainage ratio.
		if (
			path.some((id) => {
				const m = milestoneMeters(graph.nodes.get(id)?.tags ?? {});
				return m !== undefined && m !== low && m !== high;
			}) &&
			(from !== low || to !== high)
		) {
			return to > from && (await validMappedLine(coverage))
				? {
						geometry: coverage,
						precision: "APPROXIMATE_SEGMENT",
						geometryRole: "REFERENCE_COVERAGE",
						accuracyKind: "BRACKETED_CHAINAGE",
						referenceUrl: urls[0],
						referenceUrls: urls,
					}
				: undefined;
		}
		const [row] = await db.query(
			`WITH x AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($1::text),4326) g)
			SELECT ST_AsGeoJSON(ST_LineSubstring(g::geography,$2::float8,$3::float8)::geometry,15)::json AS geometry
			FROM x WHERE ST_IsValid(g) AND ST_IsSimple(g) AND ST_Length(g::geography)>0`,
			[JSON.stringify(coverage), (from - low) / (high - low), (to - low) / (high - low)]
		);
		const geometry = row?.geometry;
		if (!isSafetyGeometry(geometry) || geometry.type !== (from === to ? "Point" : "LineString"))
			return undefined;
		const exact = from === low && to === high;
		return {
			geometry,
			precision:
				from === to ? "ESTIMATED_POINT" : exact ? "VERIFIED_SEGMENT" : "APPROXIMATE_SEGMENT",
			geometryRole: exact ? "INCIDENT_LOCATION" : "REFERENCE_COVERAGE",
			accuracyKind: "BRACKETED_CHAINAGE",
			...(!exact ? { uncertaintyGeometry: coverage } : {}),
			referenceUrl: urls[0],
			referenceUrls: urls,
		};
	}
	if (section && validName(section.start) && validName(section.end)) {
		const find = (name: string) =>
			[...graph.nodes.entries()].filter(
				([id, node]) =>
					graph.adjacent.has(id) &&
					tagMatches(node.tags, name, ["name", "name:vi", "name:en", "official_name", "alt_name"])
			);
		const start = find(section.start);
		const end = find(section.end);
		if (start.length !== 1 || end.length !== 1) return undefined;
		const path = uniqueRoadPath(graph, start[0][0], end[0][0]);
		const geometry = path && geometryAlong(path);
		if (!geometry || !(await validMappedLine(geometry))) return undefined;
		const urls = [pointReference(start[0][0]), pointReference(end[0][0])];
		return {
			geometry,
			precision: "VERIFIED_SEGMENT",
			geometryRole: "INCIDENT_LOCATION",
			accuracyKind: "NAMED_ROAD_SECTION",
			referenceUrl: urls[0],
			referenceUrls: urls,
		};
	}
}

/** Approximate named place coverage only when OSM supplies its actual complete area boundary. */
async function resolveOsmNamedArea(
	db: Pick<DataSource, "query">,
	elements: Element[],
	bbox: number[],
	name: string
): Promise<SpatialResolution | undefined> {
	if (!validName(name) || !validReferenceBounds(bbox) || elements.length > 75000) return undefined;
	const matches = elements.filter((way) => {
		const t = way.tags ?? {};
		return (
			way.type === "way" &&
			Number.isSafeInteger(way.id) &&
			way.id > 0 &&
			t.area !== "no" &&
			tagMatches(t, name, ["name", "name:vi", "name:en", "official_name", "alt_name"]) &&
			!!(
				t.boundary ||
				t.leisure === "park" ||
				t.leisure === "nature_reserve" ||
				t.landuse === "forest" ||
				t.natural === "wood"
			)
		);
	});
	if (matches.length !== 1) return undefined;
	const area = matches[0];
	const ids = area.nodes ?? [];
	if (ids.length < 4 || ids.length > 10000 || ids[0] !== ids.at(-1)) return undefined;
	const coordinates = new Map<number, [number, number]>();
	for (const node of elements) {
		const point = referenceNode(node, bbox);
		if (point) coordinates.set(node.id, point);
	}
	const ring = ids.flatMap((id) => {
		const point = coordinates.get(id);
		return point ? [point] : [];
	});
	if (ring.length !== ids.length) return undefined;
	const geometry: SafetyGeometry = { type: "Polygon", coordinates: [ring] };
	if (!isSafetyGeometry(geometry)) return undefined;
	const [row] = await db.query(
		`WITH x AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($1::text),4326) AS g)
		 SELECT ST_IsValid(g) AND ST_Area(g::geography)>0 AS valid FROM x`,
		[JSON.stringify(geometry)]
	);
	return row?.valid === true
		? {
				geometry,
				precision: "APPROXIMATE_AREA",
				geometryRole: "REFERENCE_COVERAGE",
				accuracyKind: "NAMED_AREA",
				referenceUrl: `https://www.openstreetmap.org/way/${area.id}`,
			}
		: undefined;
}

export type SearchReferenceDiagnostic = {
	road: string;
	meters: number;
	sourceDomains: number;
	status:
		| "RESOLVED"
		| "CACHED_REFERENCE"
		| "ROAD_REFERENCE_ONLY"
		| "OSM_UNAVAILABLE"
		| "INVALID_BOUNDS"
		| "LOOKUP_BUDGET"
		| "ROAD_NOT_MAPPED"
		| "CHAINAGE_UNCALIBRATED"
		| "AMBIGUOUS_ROAD"
		| "OUTSIDE_CORRIDOR"
		| "RESOLUTION_ERROR";
	mappedWays?: number;
	mappedMilestones?: number;
	providerFailure?: string;
	providerPrimaryFailure?: string;
	providerFallbackFailure?: string;
	accuracyKind?: SpatialIncident["accuracyKind"];
};

const CHAINAGE_CACHE_TTL_SECONDS = 7 * 24 * 60 * 60;
type ChainageCache = Pick<Redis, "get" | "set" | "del">;

async function readCachedChainage(store: ChainageCache, key: string) {
	try {
		const raw = await store.get(key);
		if (!raw) return;
		const cached = JSON.parse(raw) as { place: SpatialResolution; estimatedOrigin?: string };
		if (
			isSafetyGeometry(cached.place?.geometry) &&
			cached.place.geometry.type === "Point" &&
			(!cached.place.uncertaintyGeometry || isSafetyGeometry(cached.place.uncertaintyGeometry)) &&
			https(cached.place.referenceUrl) &&
			(!cached.place.referenceUrls || cached.place.referenceUrls.every(https))
		)
			return cached;
	} catch {
		// A missing or unreadable cache cannot establish a location.
	}
}

/** Independently map search lookup keys, never incident facts or closures. */
function approachEvidence(road: string, scope: string, tokens: SearchCalibrationToken[]) {
	const name = /^đường (?:dẫn )?lên đỉnh (.+)$/iu.exec(road)?.[1];
	if (!name || tokens.length > 60) return;
	const claims = tokens.filter(
		(t) =>
			t.scope === scope && roadReferenceKey(t.road) === roadReferenceKey(road) && https(t.sourceUrl)
	);
	if (claims.some((t) => t.basis !== "APPROACH_JUNCTION" && t.meters === 0)) return;
	const origins = new Map<string, Set<string>>();
	for (const t of claims) {
		if (t.basis !== "APPROACH_JUNCTION" || t.meters !== 0) continue;
		const key = roadReferenceKey(t.name.replace(/\./g, ""));
		if (!/^(ql|dt)\d{1,4}[a-z]?$/.test(key)) continue;
		const hosts = origins.get(key) ?? new Set<string>();
		hosts.add(new URL(t.sourceUrl).hostname.replace(/^www\./, ""));
		origins.set(key, hosts);
	}
	const supported = [...origins].filter(([, hosts]) => hosts.size >= 2);
	if (supported.length !== 1) return;
	const highway = supported[0][0];
	return {
		name,
		highway,
		urls: claims
			.filter(
				(t) =>
					t.basis === "APPROACH_JUNCTION" && roadReferenceKey(t.name.replace(/\./g, "")) === highway
			)
			.map((t) => t.sourceUrl),
	};
}

// Only measure from a corroborated junction down a complete named approach.
// The continuation must share the exact OSM node and follow the selected
// provider itinerary continuously through the marker, even on a reverse trip.
async function approachPoint(
	db: Pick<DataSource, "query">,
	elements: Element[],
	line: GeoLineString,
	evidence: NonNullable<ReturnType<typeof approachEvidence>>,
	meters: number
): Promise<SpatialResolution | undefined> {
	if (elements.length > 75000 || !isSafetyGeometry(line)) return;
	const ways = elements.filter(
		(w) => w.type === "way" && w.tags?.highway && w.tags.area !== "yes" && w.nodes?.length
	);
	const named = ways.filter((w) => roadReferenceMatches(w.tags ?? {}, evidence.name));
	if (named.length !== 1) return;
	const approach = [...(named[0].nodes ?? [])];
	const highways = ways.filter((w) =>
		w.tags?.ref
			?.split(";")
			.some((ref) => roadReferenceKey(ref.replace(/\./g, "")) === evidence.highway)
	);
	const highwayNodes = new Set(highways.flatMap((w) => w.nodes ?? []));
	const junctions = approach.filter((id) => highwayNodes.has(id));
	if (junctions.length !== 1) return;
	if (approach.at(-1) === junctions[0]) approach.reverse();
	if (approach[0] !== junctions[0] || approach.length < 2) return;
	const join = approach.at(-1);
	const next = ways.filter(
		(w) =>
			w !== named[0] &&
			(w.nodes?.[0] === join || w.nodes?.at(-1) === join) &&
			/^(service|unclassified|tertiary|secondary|primary|residential)$/.test(w.tags?.highway ?? "")
	);
	if (
		next.length !== 1 ||
		(next[0].tags?.name && !roadReferenceMatches(next[0].tags, evidence.name))
	)
		return;
	const continuation = [...(next[0].nodes ?? [])];
	if (continuation[0] !== join) continuation.reverse();
	const nodes = new Map(elements.filter((n) => n.type === "node").map((n) => [n.id, n]));
	const points: [number, number][] = [];
	for (const id of [...approach, ...continuation.slice(1)]) {
		const n = nodes.get(id);
		const p = n && referenceNode(n, [102, 8, 110, 24]);
		if (!p || milestoneMeters(n?.tags ?? {}) !== undefined) return;
		points.push(p);
	}
	const offset = approach.length - 1;
	const close = (p: number[], q: number[]) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.00002;
	const route = line.coordinates;
	const gate = route.findIndex((p) => close(p, points[offset]));
	if (gate < 0 || route.some((p, i) => i !== gate && close(p, points[offset]))) return;
	const directions = [1, -1].filter(
		(d) => route[gate + d] && close(route[gate + d], points[offset + 1])
	);
	if (directions.length !== 1) return;
	let end = offset;
	for (
		let i = gate + directions[0];
		route[i] && points[end + 1] && close(route[i], points[end + 1]);
		i += directions[0]
	)
		end++;
	if (end <= offset + 1) return;
	const segment = (start: number, finish: number) =>
		JSON.stringify({ type: "LineString", coordinates: points.slice(start, finish + 1) });
	const [row] = await db.query(
		`WITH x AS (SELECT ST_GeomFromGeoJSON($1::text) g, ST_Length(ST_GeomFromGeoJSON($2::text)::geography) AS approach),
		 edges AS (SELECT s.path, s.geom, ST_Length(s.geom::geography) AS len
		   FROM x CROSS JOIN LATERAL ST_DumpSegments(g) s
		   WHERE ST_IsSimple(g) AND ST_IsValid(g) AND approach>0 AND $3::float8 >= approach),
		 measured AS (SELECT *, sum(len) OVER (ORDER BY path) AS finish FROM edges)
		 SELECT ST_AsGeoJSON(ST_LineInterpolatePoint(geom, greatest(0,1-(finish-$3::float8)/len)),15)::json AS geometry
		 FROM measured WHERE len>0 AND finish >= $3::float8 ORDER BY path LIMIT 1`,
		[segment(0, end), segment(0, offset), meters]
	);
	if (!isSafetyGeometry(row?.geometry) || row.geometry.type !== "Point") return;
	return {
		geometry: row.geometry,
		precision: "ESTIMATED_POINT",
		geometryRole: "REFERENCE_COVERAGE",
		accuracyKind: "SEARCH_CALIBRATED_CHAINAGE",
		referenceUrl: evidence.urls[0],
		referenceUrls: [
			...evidence.urls,
			pointReference(junctions[0]),
			...[named[0], next[0]].map((w) => `https://www.openstreetmap.org/way/${w.id}`),
		],
	};
}

export async function resolveDiscoverySearchReferences(
	db: Pick<DataSource, "query">,
	line: GeoLineString,
	scope: string | undefined,
	candidates: {
		sourceUrl: string;
		physicalSearchSignal?: boolean;
		searchRoadTokens?: { scope: string; road: string; meters: number; incidentType?: string }[];
		incidentSearchTerms?: string[];
		mentionedChainageMeters?: number[];
	}[],
	bbox?: number[],
	readOsm?: (
		roads: string[],
		approaches?: string[]
	) => Promise<Element[] & { referenceFromSnapshot?: boolean }>,
	diagnostics?: SearchReferenceDiagnostic[],
	calibrationRoutes: RouteChainageContext[] = [],
	calibrationTokens: SearchCalibrationToken[] = [],
	chainageCache?: ChainageCache
): Promise<SpatialIncident[]> {
	const [name, admin] = (scope ?? "").split("|");
	if (!name || !admin) return [];
	const primary = `${name}|${admin}`;
	const groups = new Map<
		string,
		{ road: string; meters: number; urls: Map<string, string>; types: Set<string> }
	>();
	// Keep room for both the bounded lookup rows and the visible legacy candidates.
	for (const candidate of candidates.slice(0, 120)) {
		if (!candidate.physicalSearchSignal || !https(candidate.sourceUrl)) continue;
		const domain = new URL(candidate.sourceUrl).hostname.replace(/^www\./, "");
		for (const token of candidate.searchRoadTokens ?? []) {
			if (
				token?.scope !== primary ||
				!validName(token.road) ||
				!Number.isSafeInteger(token.meters) ||
				token.meters < 0 ||
				token.meters > 999999
			)
				continue;
			const key = JSON.stringify([roadReferenceKey(token.road), token.meters]);
			const group = groups.get(key) ?? {
				road: token.road,
				meters: token.meters,
				urls: new Map<string, string>(),
				types: new Set<string>(),
			};
			const types = new Set(["sạt lở", "sập cầu", "đứt đường", "sập đường", "lũ quét"]);
			const type =
				token.incidentType ??
				(candidate.mentionedChainageMeters?.length === 1 &&
				candidate.mentionedChainageMeters[0] === token.meters &&
				candidate.incidentSearchTerms?.filter((term) => types.has(term)).length === 1
					? candidate.incidentSearchTerms.find((term) => types.has(term))
					: undefined);
			if (type && types.has(type)) group.types.add(type);
			group.urls.set(domain, candidate.sourceUrl);
			groups.set(key, group);
		}
	}
	// A single explicit road/chainage lead is sufficient to look for an independently
	// mapped milestone or calibrated alignment. Additional domains only prioritize lookup.
	const ranked = [...groups.values()].sort((a, b) => b.urls.size - a.urls.size).slice(0, 4);
	const lookupRoads = [
		...new Map(ranked.map((g) => [roadReferenceKey(g.road), g.road])).values(),
	].slice(0, 3);
	let osm: ReturnType<NonNullable<typeof readOsm>> | undefined;
	const result: SpatialIncident[] = [];
	for (const group of ranked) {
		const diagnostic: SearchReferenceDiagnostic = {
			road: group.road,
			meters: group.meters,
			sourceDomains: group.urls.size,
			status: "RESOLUTION_ERROR",
		};
		diagnostics?.push(diagnostic);
		try {
			const { road, meters } = group;
			let roadOnly = false;
			let estimatedOrigin: string | undefined;
			let usedCachedReference = false;
			let osmReferenceKey: string | undefined;
			let place = await resolveSpatialReference(
				db,
				name,
				{ kind: "CHAINAGE", name: road, fromMeters: meters },
				admin
			);
			if (
				!place &&
				calibrationRoutes.length &&
				calibrationTokens.length &&
				calibrationTokens.length <= 60
			) {
				// Search tokens remain unverified. Distinct source hosts must agree on both
				// anchors; the mapped route independently provides geometry and length.
				const anchors = calibrationTokens.filter(
					(token) => token?.scope === primary && https(token.sourceUrl)
				);
				const mapped = await resolveCalibratedRouteChainage(
					db,
					calibrationRoutes,
					road,
					{ fromMeters: meters },
					anchors,
					2
				).catch(() => undefined);
				if (mapped)
					place = {
						...mapped,
						precision: "ESTIMATED_POINT",
						geometryRole: "REFERENCE_COVERAGE",
						accuracyKind: "SEARCH_CALIBRATED_CHAINAGE",
						referenceUrl: mapped.referenceUrls[0],
					};
			}
			if (!place) {
				if (!bbox || !validReferenceBounds(bbox)) {
					diagnostic.status = "INVALID_BOUNDS";
					continue;
				}
				if (!readOsm) {
					diagnostic.status = "OSM_UNAVAILABLE";
					diagnostic.providerFailure = "NOT_CONFIGURED";
					continue;
				}
				if (!lookupRoads.some((name) => roadReferenceKey(name) === roadReferenceKey(road))) {
					diagnostic.status = "LOOKUP_BUDGET";
					continue;
				}
				const cacheKey = `ctms:incident-chainage:v1:${createHash("sha256")
					.update(
						JSON.stringify([
							primary,
							roadReferenceKey(road),
							meters,
							process.env.ROUTE_OSM_REUSE_POLICY,
						])
					)
					.digest("hex")}`;
				const selected = calibrationRoutes.some(
					(r) => ["MAPTILER", "OSM"].includes(r.source ?? "") && r.geometry === line
				);
				const approaches = selected
					? lookupRoads.flatMap((r) => approachEvidence(r, primary, calibrationTokens) ?? [])
					: [];
				osm ??= approaches.length
					? readOsm(
							lookupRoads,
							approaches.map((a) => a.name)
						)
					: readOsm(lookupRoads);
				const elements = await osm.catch((error) => {
					if (error instanceof TrailReadError) {
						diagnostic.providerPrimaryFailure = error.primary;
						diagnostic.providerFallbackFailure = error.fallback;
					}
					diagnostic.providerFailure =
						error?.primary === "RATE_LIMITED" || error?.fallback === "RATE_LIMITED"
							? "RATE_LIMITED"
							: discoveryFailure(error);
					return undefined;
				});
				if (!elements) {
					diagnostic.status = "OSM_UNAVAILABLE";
					const cached = chainageCache && (await readCachedChainage(chainageCache, cacheKey));
					if (!cached) continue;
					place = cached.place;
					estimatedOrigin = cached.estimatedOrigin;
					usedCachedReference = true;
				} else {
					usedCachedReference = elements.referenceFromSnapshot === true;
					if (!usedCachedReference) osmReferenceKey = cacheKey;
					const nodes = elements.filter(
						(element) => element.type !== "way" || !!element.tags?.highway
					);
					const mappedWays = nodes.filter(
						(way) =>
							way.type === "way" &&
							!!way.tags?.highway &&
							way.tags.area !== "yes" &&
							roadReferenceMatches(way.tags, road)
					);
					const roadNodes = new Set(mappedWays.flatMap((way) => way.nodes ?? []));
					diagnostic.mappedWays = mappedWays.length;
					diagnostic.mappedMilestones = nodes.filter(
						(node) =>
							roadNodes.has(node.id) &&
							!!referenceNode(node, bbox) &&
							milestoneMeters(node.tags ?? {}) !== undefined
					).length;
					diagnostic.status = mappedWays.length ? "CHAINAGE_UNCALIBRATED" : "ROAD_NOT_MAPPED";
					place =
						resolveOsmIncidentReference(nodes, bbox, {
							sourceUrl: [...group.urls.values()][0],
							location: `Km${Math.floor(meters / 1000)}+${meters % 1000}`,
							affectedRoadOrTrail: road,
						}) ?? (await resolveOsmRoadReference(db, nodes, bbox, road, { fromMeters: meters }));
					const approach = selected && approachEvidence(road, primary, calibrationTokens);
					if (!place && approach && !mappedWays.length) {
						place = await approachPoint(db, nodes, line, approach, meters);
						if (place) estimatedOrigin = approach.highway.toUpperCase();
					}
					// When chainage calibration is missing, the actual mapped named road
					// is still useful as reference coverage, never as a hazard footprint.
					if (!place && mappedWays.length) {
						const graph = osmRoadGraph(nodes, bbox, road);
						if (graph) {
							const ends = [...graph.adjacent].filter(([, neighbors]) => neighbors.size === 1);
							const path =
								ends.length === 2 &&
								[...graph.adjacent.values()].every((neighbors) => neighbors.size <= 2)
									? uniqueRoadPath(graph, ends[0][0], ends[1][0])
									: undefined;
							if (path && path.length === graph.adjacent.size) {
								const coordinates = path.map((id) => {
									const node = graph.nodes.get(id);

									if (!node) {
										throw new Error(`Missing road graph node: ${id}`);
									}

									return node.point;
								});
								const geometry: SafetyGeometry = { type: "LineString", coordinates };
								const [check] = await db.query(
									"WITH x AS (SELECT ST_GeomFromGeoJSON($1::text) g) SELECT ST_IsValid(g) AND ST_IsSimple(g) AND ST_Length(g::geography)>0 AS valid FROM x",
									[JSON.stringify(geometry)]
								);
								if (check?.valid === true) {
									roadOnly = true;
									const refs = mappedWays
										.slice(0, 3)
										.map((way) => `https://www.openstreetmap.org/way/${way.id}`);
									place = {
										geometry,
										precision: "APPROXIMATE_SEGMENT",
										geometryRole: "REFERENCE_COVERAGE",
										accuracyKind: "NAMED_ROAD_SECTION",
										referenceUrl: refs[0],
										referenceUrls: refs,
									};
								}
							} else diagnostic.status = "AMBIGUOUS_ROAD";
						}
					}
					if ((!place || place.geometry.type !== "Point") && chainageCache) {
						if (usedCachedReference) {
							const cached = await readCachedChainage(chainageCache, cacheKey);
							if (cached) {
								place = cached.place;
								estimatedOrigin = cached.estimatedOrigin;
								roadOnly = false;
							}
						} else {
							await chainageCache.del(cacheKey).catch(() => undefined);
						}
					}
				}
			}
			if (
				!place ||
				!isSafetyGeometry(place.geometry) ||
				!["Point", "LineString"].includes(place.geometry.type)
			)
				continue;
			const [match] = await db.query(
				"SELECT ST_DWithin(ST_GeomFromGeoJSON($1::text)::geography,ST_GeomFromGeoJSON($2::text)::geography,100) AS nearby",
				[JSON.stringify(line), JSON.stringify(place.uncertaintyGeometry ?? place.geometry)]
			);
			if (match?.nearby !== true) {
				diagnostic.status = "OUTSIDE_CORRIDOR";
				continue;
			}
			if (osmReferenceKey && place.geometry.type === "Point" && https(place.referenceUrl))
				await chainageCache
					?.set(
						osmReferenceKey,
						JSON.stringify({ place, estimatedOrigin }),
						"EX",
						CHAINAGE_CACHE_TTL_SECONDS
					)
					.catch(() => undefined);
			diagnostic.status = usedCachedReference
				? "CACHED_REFERENCE"
				: roadOnly
					? "ROAD_REFERENCE_ONLY"
					: "RESOLVED";
			diagnostic.accuracyKind = place.accuracyKind;
			result.push({
				...place,
				id: `search-reference:${primary}:${referenceName(road)}:${meters}`,
				precision: place.geometry.type === "Point" ? "ESTIMATED_POINT" : "APPROXIMATE_SEGMENT",
				geometryRole: "REFERENCE_COVERAGE",
				category: roadOnly ? "INFORMATION" : "PHYSICAL",
				applicability: "POTENTIAL_APPLICABILITY",
				effect: "UNVERIFIED",
				verificationStatus: "UNVERIFIED",
				lifecycleStatus: "UNKNOWN",
				sourceUrl: [...group.urls.values()][0],
				locationLabel: `Km${Math.floor(meters / 1000)}${meters % 1000 ? `+${String(meters % 1000).padStart(3, "0")}` : ""} · ${road}`,
				title: !roadOnly && group.types.size === 1 ? `Báo cáo ${[...group.types][0]}` : undefined,
				referenceUrls: [
					...new Set([
						...(place.referenceUrl ? [place.referenceUrl] : []),
						...(place.referenceUrls ?? []),
						...group.urls.values(),
					]),
				],
				reason:
					(roadOnly
						? `Đường được nguồn nhắc đến: ${road}. Chưa xác định được mốc Km${Math.floor(meters / 1000)}+${String(meters % 1000).padStart(3, "0")}. Nét đứt chỉ là đường tham chiếu, không phải phạm vi nguy hiểm.`
						: `Mốc tham chiếu Km${Math.floor(meters / 1000)}+${String(meters % 1000).padStart(3, "0")} · ${road}. ${estimatedOrigin ? `Vị trí được tính từ nút giao với ${estimatedOrigin}. Chưa xác nhận đây là mốc Km0 chính thức.` : "Có tín hiệu sự cố từ kết quả tìm kiếm. Chưa xác minh vị trí thực tế và hiện trạng."}`) +
					(usedCachedReference
						? " Đang dùng dữ liệu định vị đã lưu vì nguồn bản đồ tạm thời gián đoạn."
						: ""),
			});
		} catch {
			diagnostic.status = "RESOLUTION_ERROR";
		}
	}
	return result;
}

/** Source facts remain advisory even if their location can be mapped. */
export async function resolveDiscoverySpatial(
	db: Pick<DataSource, "query">,
	line: GeoLineString,
	scope: string | undefined,
	facts: DiscoverySpatialFact[],
	confirmedBbox?: number[],
	readOsm?: (roads: string[]) => Promise<Element[]>,
	verifyCoordinateContext?: (point: [number, number], administration: string) => Promise<boolean>,
	calibrationRoutes: RouteChainageContext[] = []
): Promise<SpatialIncident[]> {
	const results: SpatialIncident[] = [];
	let osm: Promise<Element[]> | undefined;
	const referenceNames = (fact: DiscoverySpatialFact, preferred?: string) =>
		[
			...new Set([
				...(preferred ? [preferred] : []),
				...facts.slice(0, 12).flatMap((candidate) => {
					if (
						candidate.discoveryScope !== fact.discoveryScope ||
						candidate.spatialEvidence?.version !== 1
					)
						return [];
					const fields = candidate.spatialEvidence.fields;
					return [
						evidenceValue(fields.roadReference),
						evidenceValue(fields.approximateArea),
					].filter((name): name is string => !!name);
				}),
			]),
		].slice(0, 3);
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
				firstRecordedDate: fact.recordedOccurrenceDate ?? fact.eventDate ?? fact.initialReportDate,
				title: category === "PHYSICAL" ? fact.incidentType : undefined,
				locationLabel: fact.location ?? fact.affectedRoadOrTrail,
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
					const origin = evidenceValue(evidence?.chainageOrigin);
					const landmark = evidenceValue(evidence?.landmark);
					const section = evidenceValue(evidence?.roadSection);
					const endpoints = evidenceValue(evidence?.sectionEndpoints);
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
						place = await resolveSpatialReference(
							db,
							scopeName,
							ref,
							fact.administrativeArea
						).catch(() => undefined);
						if (place) break;
					}
					const [confirmedName, confirmedAdmin, confirmedParent] = (scope ?? "").split("|");
					const [factName, factAdmin, factParent] = (fact.discoveryScope ?? scope ?? "").split("|");
					const sameScope =
						!!confirmedName &&
						!!confirmedAdmin &&
						!!factName &&
						!!factAdmin &&
						referenceName(confirmedName) === referenceName(factName) &&
						referenceName(confirmedAdmin) === referenceName(factAdmin) &&
						(!confirmedParent ||
							!factParent ||
							referenceName(confirmedParent) === referenceName(factParent)) &&
						admin.some(
							(name) => referenceName(name) === referenceName(fact.administrativeArea ?? "")
						);
					if (
						!place &&
						!coords &&
						category !== "COMMERCIAL" &&
						sameScope &&
						road &&
						chainage &&
						calibrationRoutes.length
					) {
						const anchors = facts.slice(0, 60).flatMap((candidate) => {
							const spatial = candidate.spatialEvidence;
							if (
								spatial?.version !== 1 ||
								spatial.status !== "EVIDENCE_VALIDATED" ||
								(candidate.discoveryScope ?? scope) !== (fact.discoveryScope ?? scope) ||
								referenceName(candidate.administrativeArea ?? "") !==
									referenceName(fact.administrativeArea ?? "")
							)
								return [];
							const candidateRoad = evidenceValue(spatial.fields.roadReference);
							if (!candidateRoad || roadReferenceKey(candidateRoad) !== roadReferenceKey(road))
								return [];
							const values = Array.isArray(spatial.fields.roadCalibrationAnchors)
								? spatial.fields.roadCalibrationAnchors.slice(0, 24).flatMap((claim) => {
										const value = evidenceValue(claim);
										return value ? [value] : [];
									})
								: [];
							const zero = evidenceValue(spatial.fields.chainageOrigin);
							if (zero?.meters === 0) values.push({ ...zero, basis: "EXPLICIT_MARKER" });
							return values;
						});
						const mapped = await resolveCalibratedRouteChainage(
							db,
							calibrationRoutes,
							road,
							chainage,
							anchors
						).catch(() => undefined);
						if (mapped)
							place = {
								...mapped,
								precision:
									mapped.geometry.type === "Point" ? "ESTIMATED_POINT" : "APPROXIMATE_SEGMENT",
								geometryRole: "REFERENCE_COVERAGE",
								accuracyKind: "ROUTE_CALIBRATED_CHAINAGE",
								referenceUrl: mapped.referenceUrls[0],
							};
					}
					if (
						!place &&
						category !== "COMMERCIAL" &&
						readOsm &&
						confirmedBbox &&
						sameScope &&
						((road && (chainage || (section && endpoints))) || (landmark && !approx))
					) {
						osm ??= readOsm(referenceNames(fact, road)).catch(() => []);
						const data = await osm;
						if (road && chainage && chainage.toMeters === undefined) {
							place = resolveOsmIncidentReference(data, confirmedBbox, {
								...fact,
								location: `Km${Math.floor(chainage.fromMeters / 1000)}+${chainage.fromMeters % 1000}`,
								affectedRoadOrTrail: road,
							});
						}
						if (!place && road && (chainage || (section && endpoints)))
							place = await resolveOsmRoadReference(
								db,
								data,
								confirmedBbox,
								road,
								chainage,
								endpoints,
								origin
							).catch(() => undefined);
						if (!place && !chainage && !section && landmark && !approx)
							place = resolveOsmIncidentReference(data, confirmedBbox, {
								...fact,
								location: landmark,
								spatialPrecision: "named_place",
							});
					}
					if (category !== "COMMERCIAL" && coords) {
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
								[JSON.stringify(point), JSON.stringify(place.uncertaintyGeometry ?? place.geometry)]
							);
							if (row?.intersects !== true) {
								covered = false;
								place = undefined;
								r.lifecycleStatus = "CONFLICTING";
							}
						}
						if (covered)
							place = {
								geometry: point,
								precision: "VERIFIED_POINT",
								referenceUrl: fact.sourceUrl,
								geometryRole: "INCIDENT_LOCATION",
								accuracyKind: "EXPLICIT_COORDINATE",
							};
					}
					if (
						!place &&
						r.lifecycleStatus !== "CONFLICTING" &&
						category !== "COMMERCIAL" &&
						approx
					) {
						const area = await resolveSpatialReference(
							db,
							scopeName,
							{ kind: "AREA", name: approx },
							fact.administrativeArea
						);
						if (area)
							place = {
								...area,
								precision: "APPROXIMATE_AREA",
								geometryRole: "REFERENCE_COVERAGE",
								accuracyKind: "NAMED_AREA",
							};
						if (!place && readOsm && confirmedBbox && sameScope) {
							osm ??= readOsm(referenceNames(fact, approx)).catch(() => []);
							place = await resolveOsmNamedArea(db, await osm, confirmedBbox, approx).catch(
								() => undefined
							);
						}
					}
					if (place) {
						// Spatial evidence may remain useful even if applicability analysis is unavailable.
						Object.assign(r, place);
						const [match] = await db.query(
							"SELECT ST_Intersects(ST_GeomFromGeoJSON($1::text)::geography,ST_GeomFromGeoJSON($2::text)::geography) AS intersects, ST_DWithin(ST_GeomFromGeoJSON($1::text)::geography,ST_GeomFromGeoJSON($2::text)::geography,100) AS nearby",
							[JSON.stringify(line), JSON.stringify(place.uncertaintyGeometry ?? place.geometry)]
						);
						if (typeof match?.intersects !== "boolean") throw Error("SPATIAL_UNAVAILABLE");
						Object.assign(r, {
							applicability:
								match?.intersects || match?.nearby
									? "POTENTIAL_APPLICABILITY"
									: ["APPROXIMATE_AREA", "ESTIMATED_POINT", "APPROXIMATE_SEGMENT"].includes(
												place.precision
											)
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
