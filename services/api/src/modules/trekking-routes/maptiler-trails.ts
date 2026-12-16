import { createHash } from "node:crypto";
import type { DataSource } from "typeorm";
import { readProviderJson } from "../route-safety/nchmf-http";
import { estimateRouteDuration } from "../route-safety/route-duration.policy";
import { requestPedestrianLeg } from "./trail-network";

type Point = { name: string; position: number[]; start: boolean; ref: string };
type Feature = {
	id: string;
	place_name: string;
	place_type: string[];
	properties?: { categories?: unknown };
	center: number[];
	context: { country_code?: string; short_code?: string }[];
	relevance: number;
};
const fold = (s: string) =>
	s
		.normalize("NFD")
		.toLowerCase()
		.replace(/\p{M}/gu, "")
		.replace(/đ/g, "d")
		.replace(/[^a-z0-9]+/g, " ")
		.trim();
const distance = (a: number[], b: number[]) =>
	111320 * Math.hypot((a[0] - b[0]) * Math.cos((a[1] * Math.PI) / 180), a[1] - b[1]);
const failure = (e: unknown) =>
	e instanceof Error && e.name === "TimeoutError"
		? "TIMEOUT"
		: String(
				(e as { kind?: string })?.kind ||
					(Number.isInteger((e as { status: number })?.status)
						? `HTTP_${(e as { status: number }).status}`
						: "UNAVAILABLE")
			)
				.replace(/[^A-Z0-9_]/g, "")
				.slice(0, 40);

export async function discoverLandmarks({
	center,
	label,
	bbox,
}: { center: number[]; label: string; bbox?: number[] }) {
	const key = process.env.MAPTILER_API_KEY;
	const points: Point[] = [];
	const routes: { from: Point; to: Point; coordinates: number[][] }[] = [];
	const errors: string[] = [];
	const diagnostics: {
		query: string;
		count: number;
		rejected: Record<string, number>;
		samples: {
			name: string;
			types: string[];
			categories?: string[];
			reason: string;
			score: number;
		}[];
	}[] = [];
	const result = (state: string) => ({ points, routes, state, errors, diagnostics });
	if (!key) return result("NOT_CONFIGURED");
	const [x, y] = center;
	const bounds = [
		Math.max(102, x - 0.18),
		Math.max(8, y - 0.17),
		Math.min(110, x + 0.18),
		Math.min(24, y + 0.17),
	];
	const area =
		bbox &&
		bbox[0] < x &&
		bbox[1] < y &&
		bbox[2] > x &&
		bbox[3] > y &&
		bbox[2] - bbox[0] > 0.01 &&
		bbox[3] - bbox[1] > 0.01
			? bbox
			: undefined;
	const title = label.split(",")[0];
	const scope = fold(title).replace(/^(vuon quoc gia|khu bao ton thien nhien|nui|dinh) /, "");
	if (scope.length < 3) return result("NO_SCOPE");
	const queries = [`Cổng ${title}`, "Trung tâm du khách", "Thác", "Đỉnh", "Visitor Center"];
	const search = async (queries: string[], english = false) => {
		const batches = await Promise.all(
			queries.map(async (query) => {
				const url = new URL(`https://api.maptiler.com/geocoding/${encodeURIComponent(query)}.json`);
				url.search = new URLSearchParams({
					key,
					country: "vn",
					language: english ? "en" : "vi",
					bbox: bounds.join(","),
					proximity: center.join(","),
					limit: "10",
					types: query === "Đỉnh" || query === "Peak" ? "poi,major_landform" : "poi",
				}).toString();
				try {
					const data = (await readProviderJson(url, { signal: AbortSignal.timeout(4500) })) as {
						features: Feature[];
					};
					if (
						!Array.isArray(data?.features) ||
						data.features.some((f) => typeof f?.place_name !== "string" || !Array.isArray(f.center))
					)
						return "INVALID_RESPONSE";
					return data.features.slice(0, 10);
				} catch (e) {
					return failure(e);
				}
			})
		);
		for (const [i, batch] of batches.entries()) {
			if (typeof batch === "string") {
				errors.push(`GEOCODING_${batch}`);
				continue;
			}
			const diag: (typeof diagnostics)[number] = {
				query: queries[i],
				count: batch.length,
				rejected: {},
				samples: [],
			};
			diagnostics.push(diag);
			for (const f of batch) {
				const p = f.center;
				const name = f.place_name.split(",")[0].trim();
				const n = fold(name);
				const reject = (reason: string) => {
					diag.rejected[reason] = (diag.rejected[reason] ?? 0) + 1;
					if (diag.samples.length < 4)
						diag.samples.push({
							name: name.slice(0, 90),
							types: f.place_type,
							categories: Array.isArray(f.properties?.categories)
								? f.properties.categories
										.filter((v): v is string => typeof v === "string")
										.slice(0, 5)
								: [],
							score: f.relevance,
							reason,
						});
					return false;
				};
				const inside = (b: number[]) =>
					p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3];
				if (
					!(
						((typeof f.id === "string" && f.id.trim()) || reject("MISSING_ID")) &&
						((Array.isArray(f.place_type) &&
							f.place_type.some((t) =>
								["poi", "major_landform", "minor_landform", "water_feature"].includes(t)
							)) ||
							reject("TYPE")) &&
						((Number.isFinite(f.relevance) && f.relevance >= 0.8) || reject("RELEVANCE")) &&
						((Array.isArray(f.context) &&
							f.context.some(
								(c) => String(c?.country_code || c?.short_code).toLowerCase() === "vn"
							)) ||
							reject("COUNTRY")) &&
						((p.length === 2 && p.every(Number.isFinite) && inside(bounds)) || reject("BOUNDS")) &&
						(` ${fold(f.place_name)} `.includes(` ${scope} `) ||
							(area && inside(area)) ||
							reject("SCOPE")) &&
						(!points.some((q) => q.ref === f.id || distance(q.position, p) < 25) ||
							reject("DUPLICATE"))
					)
				)
					continue;
				const categories = Array.isArray(f.properties?.categories)
					? f.properties.categories.filter((v): v is string => typeof v === "string").map(fold)
					: [];
				const scenic =
					f.place_type.includes("poi") &&
					categories.some((v) =>
						["waterfall", "viewpoint", "peak", "observation deck"].includes(v)
					) &&
					n.length > 2;
				const start =
					f.place_type.includes("poi") &&
					/^(cong (vao|chinh|vuon|khu|vqg)|trung tam (du khach|don khach|thong tin du lich)|diem bat dau duong mon|trailhead|visitor (center|centre)|park entrance)( |$)| (trailhead|visitor cent(er|re)|park entrance|national park gate)$/.test(
						n
					);
				if (
					!start &&
					!scenic &&
					(!/^(thac|dinh|diem ngam canh|dai quan sat|viewpoint|peak) .+| (waterfall|peak|viewpoint)$/.test(
						n
					) ||
						/^đình /iu.test(name))
				) {
					reject("ROLE");
					continue;
				}
				points.push({ name, position: p, start, ref: f.id });
			}
		}
	};
	await search(queries);
	// Only expand a missing destination. Never repeat failed or rate-limited requests.
	if (!errors.length && points.some((p) => p.start) && !points.some((p) => !p.start)) {
		await search(["Viewpoint", "Waterfall", "Peak"], true);
	}
	const starts = points.filter((p) => p.start);
	const ends = points.filter((p) => !p.start);
	if (!starts.length || !ends.length)
		return result(
			!diagnostics.length ? "PROVIDER_UNAVAILABLE" : !starts.length ? "NO_START" : "NO_END"
		);
	const pairs = starts
		.flatMap((from) => ends.map((to) => ({ from, to })))
		.filter(({ from, to }) => distance(from.position, to.position) > 250)
		.slice(0, 2);
	for (const { from, to } of pairs) {
		try {
			const coordinates = await requestPedestrianLeg(
				[from, to].map(({ position: [lon, lat] }) => ({ lon, lat, waypoint: true })),
				key
			);
			if (
				!coordinates ||
				coordinates.length < 3 ||
				coordinates.length > 10000 ||
				coordinates.some(
					(p, i) =>
						p.length !== 2 ||
						!p.every(Number.isFinite) ||
						distance(center, p) > 30000 ||
						(i > 0 && distance(coordinates[i - 1], p) > 500)
				)
			) {
				errors.push("INVALID_LEG");
				continue;
			}
			if (
				distance(from.position, coordinates[0]) > 50 ||
				distance(to.position, coordinates[coordinates.length - 1]) > 50
			) {
				errors.push("ENDPOINT_MISMATCH");
				continue;
			}
			routes.push({ from, to, coordinates });
		} catch (e) {
			errors.push(`ROUTING_${failure(e)}`);
		}
	}
	return result(
		routes.length
			? "CANDIDATES"
			: errors.find((e) => e.startsWith("ROUTING_")) || errors.at(-1) || "NO_PAIR"
	);
}

export async function screenLandmarks(
	db: DataSource,
	data: Awaited<ReturnType<typeof discoverLandmarks>>
) {
	const items = [];
	for (const { from, to, coordinates } of data.routes) {
		const geometry = { type: "LineString", coordinates };
		const [check] = await db.query(
			`SELECT ST_Length(g::geography) meters,d.effect,d.reason FROM (SELECT ST_SetSRID(ST_GeomFromGeoJSON($1::text),4326) g) r LEFT JOIN LATERAL (SELECT * FROM ctms_route_access(g::geography,now(),now()+interval '1 microsecond') WHERE effect<>'WARN_ONLY' LIMIT 1) d ON true WHERE ST_IsSimple(g) AND ST_IsValid(g)`,
			[JSON.stringify(geometry)]
		);
		if (!Number.isFinite(check?.meters) || check.meters <= 0) continue;
		items.push({
			id: createHash("sha256").update(JSON.stringify(geometry)).digest("hex"),
			source: "MAPTILER",
			name: `${from.name} – ${to.name}`.slice(0, 140),
			geometry,
			from,
			to,
			lengthMeters: check.meters,
			expectedDurationMinutes: estimateRouteDuration(
				[{ distanceMeters: check.meters, terrain: "UNKNOWN" }],
				null,
				null
			).estimatedMinutes,
			access: check.effect || "UNKNOWN",
			eligible: !check.effect,
			reason: check.reason,
			networkVerification: "UNVERIFIED",
		});
	}
	return items;
}
