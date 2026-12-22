import type { DataSource } from "typeorm";
import type { GeoLineString } from "../trekking-routes/entities/trekking-route.entity";
import { roadReferenceKey } from "./road-reference-name";
import type { SafetyGeometry } from "./route-safety.types";
import { isSafetyGeometry } from "./safety-input";

export type RoadCalibrationAnchor = {
	name: string;
	road: string;
	meters: number;
	sourceUrl: string;
	basis: "EXPLICIT_MARKER" | "DOCUMENTED_ENDPOINT_LENGTH";
	sourcePermissionId?: string;
};

/** Search-derived lookup keys have no permission or validated-evidence claim. */
export type SearchCalibrationToken = Omit<RoadCalibrationAnchor, "sourcePermissionId" | "basis"> & {
	basis: RoadCalibrationAnchor["basis"] | "APPROACH_JUNCTION" | "ORIGIN_DISTANCE";
	scope: string;
};

type RouteEndpoint = { name: string; rawName?: string; position?: number[] };
export type RouteChainageContext = {
	geometry: GeoLineString;
	source?: string;
	from?: RouteEndpoint;
	to?: RouteEndpoint;
};

type Position = [number, number];
const key = (name: string) =>
	name.normalize("NFC").trim().toLocaleLowerCase("vi").replace(/\s+/g, " ");
const validMeters = (meters: number) =>
	Number.isSafeInteger(meters) && meters >= 0 && meters <= 999999;
const validLocation = (p: unknown): p is Position =>
	Array.isArray(p) &&
	p.length === 2 &&
	p.every(Number.isFinite) &&
	p[0] >= 102 &&
	p[0] <= 110 &&
	p[1] >= 8 &&
	p[1] <= 24;
const sourceUrl = (url: string) => {
	try {
		const parsed = new URL(url);
		return parsed.protocol === "https:" && !parsed.username && !parsed.password;
	} catch {
		return false;
	}
};

function distance(a: Position, b: Position): number {
	const rad = Math.PI / 180;
	const h =
		Math.sin(((b[1] - a[1]) * rad) / 2) ** 2 +
		Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(((b[0] - a[0]) * rad) / 2) ** 2;
	return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Interpolate only between two independently named and calibrated endpoints on the
 * same road. A suggested itinerary's start is never itself a Km0 claim. */
export async function resolveCalibratedRouteChainage(
	db: Pick<DataSource, "query">,
	routes: RouteChainageContext[],
	road: string,
	chainage: { fromMeters: number; toMeters?: number },
	anchors: (RoadCalibrationAnchor | SearchCalibrationToken)[],
	minimumSourceHosts = 1
): Promise<{ geometry: SafetyGeometry; referenceUrls: string[] } | undefined> {
	const from = chainage.fromMeters;
	const to = chainage.toMeters ?? from;
	if (
		!validMeters(from) ||
		!validMeters(to) ||
		to < from ||
		(chainage.toMeters !== undefined && to === from)
	)
		return;
	const roadKey = roadReferenceKey(road);
	if (!roadKey) return;
	if (anchors.length > 60) return;
	const valid = anchors
		.slice(0, 60)
		.filter(
			(a) =>
				a &&
				typeof a.name === "string" &&
				key(a.name).length >= 3 &&
				typeof a.road === "string" &&
				roadReferenceKey(a.road) === roadKey &&
				validMeters(a.meters) &&
				typeof a.sourceUrl === "string" &&
				sourceUrl(a.sourceUrl) &&
				["EXPLICIT_MARKER", "DOCUMENTED_ENDPOINT_LENGTH", "ORIGIN_DISTANCE"].includes(a.basis)
		);
	const matched = (endpoint: RouteEndpoint) => {
		const names = [endpoint.name, endpoint.rawName]
			.filter((n): n is string => typeof n === "string")
			.map(key);
		return valid.filter((a) => names.includes(key(a.name)));
	};
	const found: { geometry: SafetyGeometry; referenceUrls: string[]; samples: Position[] }[] = [];
	for (const route of routes.slice(0, 6)) {
		if (
			!route ||
			!["MAPTILER", "OSM"].includes(route.source ?? "") ||
			!route.from ||
			!route.to ||
			!validLocation(route.from.position) ||
			!validLocation(route.to.position) ||
			!isSafetyGeometry(route.geometry) ||
			route.geometry.type !== "LineString"
		)
			continue;
		const points = route.geometry.coordinates;
		if (
			!points.every(validLocation) ||
			distance(points[0], route.from.position) > 50 ||
			distance(points[points.length - 1], route.to.position) > 50
		)
			continue;
		const a = matched(route.from);
		const b = matched(route.to);
		if (!a.length || !b.length) continue;
		// Multiple sources with differing offsets for either endpoint are a conflict,
		// even when just one pair would happen to fit the itinerary length.
		if (new Set(a.map((x) => x.meters)).size !== 1 || new Set(b.map((x) => x.meters)).size !== 1)
			return;
		const host = (url: string) => new URL(url).hostname.replace(/^www\./, "");
		if (
			minimumSourceHosts > 1 &&
			[a, b].some(
				(values) => new Set(values.map((x) => host(x.sourceUrl))).size < minimumSourceHosts
			)
		)
			continue;
		const start = a[0].meters;
		const end = b[0].meters;
		const span = Math.abs(end - start);
		if (!span || from < Math.min(start, end) || to > Math.max(start, end)) continue;
		// Endpoint-length estimates are a pair from the same documented road, not
		// two unrelated road-length reports. Explicit markers may be combined.
		const pair = a.flatMap((x) =>
			b
				.filter(
					(y) =>
						(x.basis !== "DOCUMENTED_ENDPOINT_LENGTH" &&
							y.basis !== "DOCUMENTED_ENDPOINT_LENGTH") ||
						(x.sourceUrl === y.sourceUrl && x.basis === y.basis)
				)
				.map((y) => [x, y] as const)
		);
		if (!pair.length) continue;
		if (
			minimumSourceHosts > 1 &&
			[0, 1].some(
				(index) => new Set(pair.map((p) => host(p[index].sourceUrl))).size < minimumSourceHosts
			)
		)
			continue;
		const [check] = await db.query(
			"WITH x AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($1::text),4326) g) SELECT ST_IsValid(g) AND ST_IsSimple(g) AS valid, ST_Length(g::geography) AS length FROM x",
			[JSON.stringify(route.geometry)]
		);
		if (
			check?.valid !== true ||
			typeof check.length !== "number" ||
			!Number.isFinite(check.length) ||
			Math.abs(check.length - span) > Math.min(500, Math.max(50, span * 0.05))
		)
			continue;
		const cumulative = [0];
		for (let i = 1; i < points.length; i++)
			cumulative.push(cumulative[i - 1] + distance(points[i - 1], points[i]));
		const length = cumulative[cumulative.length - 1];
		if (length <= 0) continue;
		const offset = (m: number) => (length * (m - start)) / (end - start);
		const at = (m: number): Position => {
			if (m <= 0) return points[0];
			if (m >= length) return points[points.length - 1];
			const i = cumulative.findIndex((v) => v >= m);
			const t = (m - cumulative[i - 1]) / (cumulative[i] - cumulative[i - 1]);
			return [
				points[i - 1][0] + t * (points[i][0] - points[i - 1][0]),
				points[i - 1][1] + t * (points[i][1] - points[i - 1][1]),
			];
		};
		const lo = Math.min(offset(from), offset(to));
		const hi = Math.max(offset(from), offset(to));
		const geometry: SafetyGeometry =
			from === to
				? { type: "Point", coordinates: at(lo) }
				: {
						type: "LineString",
						coordinates: [
							at(lo),
							...points.filter((_, i) => cumulative[i] > lo && cumulative[i] < hi),
							at(hi),
						],
					};
		if (!isSafetyGeometry(geometry)) continue;
		found.push({
			geometry,
			referenceUrls: [...new Set(pair.flatMap(([x, y]) => [x.sourceUrl, y.sourceUrl]))],
			samples: [0, 0.25, 0.5, 0.75, 1].map((t) => at(offset(from + (to - from) * t))),
		});
	}
	if (!found.length) return;
	// Two possible mapped alignments must agree at the incident, not just the
	// start/end and total length; otherwise no advisory location is returned.
	if (found.some((v) => v.samples.some((point, i) => distance(point, found[0].samples[i]) > 30)))
		return;
	return {
		geometry: found[0].geometry,
		referenceUrls: [...new Set(found.flatMap((v) => v.referenceUrls))],
	};
}
