import type { DataSource } from "typeorm";
import type { GeoLineString } from "./entities/trekking-route.entity";
import { type TrailNetwork, graph, matchNetwork, paths } from "./trail-network";
type XY = GeoLineString["coordinates"][number];
type Graph = ReturnType<typeof graph>;
type Result = {
	geometry: GeoLineString;
	mode: "LOCAL" | "FULL";
	lengthMeters: number;
	replacement: GeoLineString;
	waypoints: XY[];
};
const same = (a: number[], b: number[]) => a[0] === b[0] && a[1] === b[1];
const exactNode = (graph: Graph, point: XY) => {
	// MapTiler polyline6 rounding is the only tolerated coordinate equivalence.
	const matches = [...graph.nodes].filter(([, xy]) =>
		xy.every((v, i) => Math.round(v * 1e6) === Math.round(point[i] * 1e6))
	);
	return matches.length === 1 ? matches[0][0] : undefined;
};
function requiredIndices(line: GeoLineString, waypoints: XY[]) {
	const indices = new Set<number>([0, line.coordinates.length - 1]);
	for (const point of waypoints) {
		const matches = line.coordinates.flatMap((xy, i) => (same(xy, point) ? [i] : []));
		if (matches.length !== 1) return undefined;
		indices.add(matches[0]);
	}
	return [...indices].sort((a, b) => a - b);
}
function detour(g: Graph, banned: Set<number>, coordinates: XY[]) {
	const ids = coordinates.map((p) => exactNode(g, p));
	if (ids.some((id) => id === undefined)) return undefined;
	const line: XY[] = [];
	for (let i = 1; i < ids.length; i++) {
		const start = ids[i - 1];
		const end = ids[i];
		if (start === undefined || end === undefined) return undefined;
		if (start === end) continue;
		const path = paths({ ...g, starts: new Set([start]), ends: new Set([end]) }, banned)[0];
		if (!path || path.structure || path.ids.at(-1) !== end) return undefined;
		const segment: XY[] = [];
		for (const id of path.ids) {
			const point = g.nodes.get(id);
			if (!point) return undefined;
			segment.push(point);
		}
		segment[0] = coordinates[i - 1];
		segment[segment.length - 1] = coordinates[i];
		line.push(...segment.slice(line.length ? 1 : 0));
	}
	if (
		line.length < 2 ||
		line.length > 10000 ||
		!matchNetwork(g, { type: "LineString", coordinates: line })
	)
		return undefined;
	return line;
}
/** Exact shared network vertices only; preserve original coordinates outside the replacement. */
export async function findReroute(
	db: Pick<DataSource, "query">,
	g: Graph,
	original: GeoLineString,
	blocked: number[],
	banned: Set<number>,
	waypoints: XY[],
	fullOnly = false
): Promise<Result | undefined> {
	const coords = original.coordinates;
	const required = requiredIndices(original, waypoints);
	if (
		!required ||
		required.length > 34 ||
		!blocked.length ||
		blocked.some((i) => !Number.isInteger(i) || i < 0 || i >= coords.length - 1)
	)
		return undefined;
	const first = Math.min(...blocked);
	const last = Math.max(...blocked) + 1;
	// Try closest exact connection points first. Reject dropped waypoints or connector fabrication.
	const before = Array.from({ length: Math.min(12, first + 1) }, (_, i) => first - i).filter(
		(i) => exactNode(g, coords[i]) !== undefined
	);
	const after = Array.from(
		{ length: Math.min(12, coords.length - last) },
		(_, i) => last + i
	).filter((i) => exactNode(g, coords[i]) !== undefined);
	const options = (fullOnly ? [] : before)
		.flatMap((a) => after.map((b) => ({ a, b })))
		.sort((x, y) => x.b - x.a - (y.b - y.a))
		.slice(0, 12);
	options.push({ a: 0, b: coords.length - 1 });
	for (const { a, b } of options) {
		const interior = required.filter((i) => i > a && i < b);
		const replacement = detour(g, banned, [
			coords[a],
			...interior.map((i) => coords[i]),
			coords[b],
		]);
		if (!replacement) continue;
		const layer = (x: XY, y: XY) => {
			const a = exactNode(g, x);
			const b = exactNode(g, y);
			const edges = g.edges.filter((e) => (e.a === a && e.b === b) || (e.a === b && e.b === a));
			return edges.length === 1 ? edges[0].layer : undefined;
		};
		if (
			a > 0 &&
			(!layer(coords[a - 1], coords[a]) ||
				layer(coords[a - 1], coords[a]) !== layer(replacement[0], replacement[1]))
		)
			continue;
		if (
			b < coords.length - 1 &&
			(!layer(coords[b], coords[b + 1]) ||
				layer(coords[b], coords[b + 1]) !==
					layer(replacement[replacement.length - 2], replacement[replacement.length - 1]))
		)
			continue;

		const geometry: GeoLineString = {
			type: "LineString",
			coordinates: [...coords.slice(0, a), ...replacement, ...coords.slice(b + 1)],
		};
		if (
			geometry.coordinates.length > 10000 ||
			JSON.stringify(geometry) === JSON.stringify(original)
		)
			continue;
		// Check the whole candidate against current authoritative non-commercial access decisions.
		const [check] = await db.query(
			`WITH r AS (SELECT ST_GeomFromGeoJSON($1::text)::geography g)
            SELECT ST_Length(g) AS meters FROM r WHERE ST_IsValid(g::geometry) AND ST_IsSimple(g::geometry)
            AND NOT EXISTS(SELECT 1 FROM ctms_route_access(g,now(),now()+interval '1 microsecond') WHERE effect<>'WARN_ONLY')`,
			[JSON.stringify(geometry)]
		);
		if (!Number.isFinite(Number(check?.meters)) || Number(check.meters) <= 0) continue;
		return {
			geometry,
			mode: a === 0 && b === coords.length - 1 ? "FULL" : "LOCAL",
			lengthMeters: Number(check.meters),
			replacement: { type: "LineString", coordinates: replacement },
			waypoints: [...new Set([...required, a, b])].sort((x, y) => x - y).map((i) => coords[i]),
		};
	}
}
export async function rerouteBlockedRoute(
	db: DataSource,
	network: TrailNetwork,
	original: GeoLineString,
	waypoints: XY[]
) {
	// Explicit reuse permission is required for detour network data.
	if (!process.env.ROUTE_OSM_REUSE_POLICY?.trim()) return undefined;
	const hits: { idx: number }[] = await db.query(
		`SELECT (s.path[1]-1)::int idx
        FROM ST_DumpSegments(ST_GeomFromGeoJSON($1::text)) s
        WHERE EXISTS(SELECT 1 FROM ctms_route_access(s.geom::geography,now(),now()+interval '1 microsecond') WHERE effect='BLOCKED')`,
		[JSON.stringify(original)]
	);
	const blocked = hits.map((h) => h.idx);
	if (!blocked.length) return undefined;
	const center =
		original.coordinates[Math.floor((Math.min(...blocked) + Math.max(...blocked) + 1) / 2)];
	const search = async (at: XY, fullOnly = false) => {
		const g = graph(await network.read(at), "", at, true);
		if (!g.edges.length) return undefined;
		const edges = g.edges.map((e) => ({
			type: "LineString",
			coordinates: [g.nodes.get(e.a), g.nodes.get(e.b)],
		}));
		const exclusions: { idx: number }[] = await db.query(
			`SELECT (ordinality-1)::int idx FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY x(line,ordinality)
            WHERE EXISTS(SELECT 1 FROM ctms_route_access(ST_GeomFromGeoJSON(line::text)::geography,now(),now()+interval '1 microsecond') WHERE effect<>'WARN_ONLY')`,
			[JSON.stringify(edges)]
		);
		return findReroute(
			db,
			g,
			original,
			blocked,
			new Set(exclusions.map((e) => e.idx)),
			waypoints,
			fullOnly
		);
	};
	const result = await search(center).catch(() => undefined);
	if (result) return result;
	// One bounded full-route network lookup when the local extract does not span both ends.
	const mid = original.coordinates[Math.floor(original.coordinates.length / 2)];
	if (!same(mid, center)) return search(mid, true).catch(() => undefined);
}
