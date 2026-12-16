import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import type { DataSource } from "typeorm";
import { type Assertion, digest } from "../route-safety/eligibility";
import { estimateRouteDuration } from "../route-safety/route-duration.policy";
import type { GeoLineString } from "./entities/trekking-route.entity";

type Track = {
	geometry: GeoLineString;
	properties: {
		name: string;
		destination: string;
		startRef: string;
		endRef: string;
		source: string;
		surveyedAt: string;
		validUntil: string;
	};
};
type Policy = {
	file: string;
	sha256: string;
	permission: string;
	review: string;
	distribution: string;
	validUntil: string;
};
const text = (v: unknown) => typeof v === "string" && !!v.trim() && v.length <= 250;
const fold = (x: string) =>
	x
		.toLowerCase()
		.normalize("NFD")
		.replace(/\p{M}/gu, "")
		.replace(/đ/g, "d")
		.replace(/[^a-z0-9]+/g, " ")
		.trim();
// Private server configuration pins the exact bytes reviewed for public redistribution.
// No submission endpoint or host-provided paths.
export function approvedTracks(raw: Buffer, p: Policy, now = Date.now()): Track[] {
	if (
		p.distribution !== "PUBLIC_TREKKING" ||
		!text(p.permission) ||
		!text(p.review) ||
		!(Date.parse(p.validUntil) > now) ||
		createHash("sha256").update(raw).digest("hex") !== p.sha256
	)
		throw Error("CATALOG_POLICY");
	const doc = JSON.parse(raw.toString("utf8"));
	if (
		doc?.type !== "FeatureCollection" ||
		!Array.isArray(doc.features) ||
		doc.features.length > 500
	)
		throw Error("CATALOG_SCHEMA");
	return doc.features
		.filter((f: Track & { type: string }) => {
			const a = f?.properties;
			const c = f?.geometry?.coordinates;
			return (
				f?.type === "Feature" &&
				a &&
				[a.name, a.destination, a.startRef, a.endRef, a.source].every(text) &&
				a.name.length <= 140 &&
				Date.parse(a.surveyedAt) <= now &&
				Date.parse(a.validUntil) > now &&
				f.geometry?.type === "LineString" &&
				Array.isArray(c) &&
				c.length >= 2 &&
				c.length <= 10000 &&
				c.every(
					(pair, i) =>
						Array.isArray(pair) &&
						pair.length === 2 &&
						pair.every(Number.isFinite) &&
						pair[0] >= 102 &&
						pair[0] <= 110 &&
						pair[1] >= 8 &&
						pair[1] <= 24 &&
						(!i || String(pair) !== String(c[i - 1]))
				)
			);
		})
		.map(({ properties, geometry }: Track) => ({
			properties,
			geometry: { type: "LineString", coordinates: geometry.coordinates },
		}));
}
async function catalog() {
	const raw = process.env.ROUTE_SURVEY_CATALOG;
	if (!raw) throw Error("CATALOG_NOT_CONFIGURED");
	const p: Policy = JSON.parse(raw);
	if ((await stat(p.file)).size > 8000000) throw Error("CATALOG_SIZE");
	return { p, tracks: approvedTracks(await readFile(p.file), p) };
}
export async function surveyMatch(line: GeoLineString) {
	if (!process.env.ROUTE_SURVEY_CATALOG) return;
	const { p, tracks } = await catalog();
	const hash = digest(line.coordinates);
	const t = tracks.find((x) => digest(x.geometry.coordinates) === hash);
	if (!t) return;
	const a = t.properties;
	const evidence: Assertion = {
		kind: "SURVEY",
		revision: p.sha256,
		ref: a.source,
		geometryHash: hash,
		first: 1,
		last: line.coordinates.length - 1,
		verified: true,
		validFrom: Date.parse(a.surveyedAt),
		validUntil: Math.min(Date.parse(a.validUntil), Date.parse(p.validUntil)),
	};
	return { evidence, permission: p.permission, review: p.review };
}
export async function surveySuggestions(db: DataSource, label: string, center: number[]) {
	const { p, tracks } = await catalog();
	const items = [];
	for (const t of tracks
		.filter((t) => fold(t.properties.destination) === fold(label.split(",")[0]))
		.slice(0, 12)) {
		const [row] = await db.query(
			`WITH line AS (SELECT ST_GeomFromGeoJSON($1::text)::geography AS g)
 SELECT ST_Length(g) meters,d.effect,d.reason FROM line LEFT JOIN LATERAL (SELECT * FROM ctms_route_access(g,now(),now()+interval '1 microsecond') WHERE effect<>'WARN_ONLY' LIMIT 1) d ON true
 WHERE ST_IsSimple(g::geometry) AND ST_DWithin(ST_EndPoint(g::geometry)::geography,ST_SetSRID(ST_Point($2,$3),4326)::geography,2500)`,
			[JSON.stringify(t.geometry), ...center]
		);
		if (!row || !(row.meters > 0)) continue;
		items.push({
			id: digest([p.sha256, t.properties.source, t.geometry.coordinates]),
			name: t.properties.name,
			geometry: t.geometry,
			source: "SURVEY",
			attribution: t.properties.source,
			eligible: !row.effect,
			access: row.effect || "UNKNOWN",
			reason: row.reason,
			lengthMeters: row.meters,
			expectedDurationMinutes: estimateRouteDuration(
				[{ distanceMeters: row.meters, terrain: "UNKNOWN" }],
				null,
				null
			).estimatedMinutes,
		});
	}
	return items;
}
