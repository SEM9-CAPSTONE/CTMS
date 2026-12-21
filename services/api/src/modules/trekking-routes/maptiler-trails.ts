import { createHash } from "node:crypto";
import type { DataSource } from "typeorm";
import { readProviderJson } from "../route-safety/nchmf-http";
import { estimateRouteDuration } from "../route-safety/route-duration.policy";
import type { LocationFeature } from "./location-resolution";
import { type MappedDestination, requestPedestrianLeg } from "./trail-network";

type Point = {
	name: string;
	rawName?: string;
	provider?: "MAPTILER" | "NOMINATIM" | "OSM";
	position: number[];
	start: boolean;
	ref: string;
	sourceUrl?: string;
	approach?: boolean;
};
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
		.replace(/\u0111/g, "d")
		.replace(/[^a-z0-9]+/g, " ")
		.trim();
const distance = (a: number[], b: number[]) =>
	111320 * Math.hypot((a[0] - b[0]) * Math.cos((a[1] * Math.PI) / 180), a[1] - b[1]);
// A bilingual generic visitor-centre label is not two different names.
// Keep the provider's exact name and ID for traceability; never rename a
// specific landmark or infer an official name from a generic category.
const displayName = (name: string) =>
	/^trung tam (du khach|don khach) visitor cent(er|re)$/.test(fold(name))
		? "Trung tâm du khách"
		: name;
const namedPoint = (point: Point): Point => ({
	...point,
	rawName: point.rawName ?? point.name,
	name: displayName(point.name),
	provider: point.provider ?? (point.ref.startsWith("osm.") ? "OSM" : "MAPTILER"),
});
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
	parentArea,
	administrativeArea,
	selected,
	references = Promise.resolve([]),
	mappedPoints = Promise.resolve([]),
	findPointAccess,
	findRoadAccess,
}: {
	center: number[];
	label: string;
	bbox?: number[];
	parentArea?: string;
	administrativeArea?: string;
	selected?: { id: string; name: string; types: string[] };
	references?: Promise<{ feature: LocationFeature; role: "ORIGIN" | "DESTINATION" | "LANDMARK" }[]>;
	mappedPoints?: Promise<MappedDestination[]>;
	findPointAccess?: () => Promise<MappedDestination[]>;
	findRoadAccess?: () => Promise<LocationFeature[]>;
}) {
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
	const administrativeName = (value?: string) =>
		fold(value ?? "").replace(/^(thanh pho|tinh|quan|huyen|phuong|xa|thi xa|thi tran) /, "");
	const parent = administrativeName(parentArea);
	const admin = administrativeName(administrativeArea);
	const isStartName = (name: string) =>
		/^(cong (vao|chinh|vuon|khu|vqg)|trung tam (du khach|don khach|thong tin du lich)|diem bat dau duong mon|trailhead|visitor (center|centre)|park entrance)( |$)| (trailhead|visitor cent(er|re)|park entrance|national park gate)$/.test(
			name
		);
	const isParking = (name: string, categories: string[]) =>
		/^(bai (do|giu|xe)|parking)( |$)/.test(name) ||
		categories.some((category) => ["parking", "car park", "parking lot"].includes(category));
	const scenicKind = (name: string, categories: string[] = []) => {
		if (
			categories.some((c) =>
				["viewpoint", "observation deck", "observation tower", "lookout"].includes(c)
			) ||
			/^(diem ngam canh|dai quan sat|thap quan sat|vong(?: \w+){0,3} dai|viewpoint)( |$)| (vong dai|viewpoint|observation deck|observation tower|lookout)$/.test(
				name
			)
		)
			return "VIEWPOINT";
		if (categories.includes("waterfall") || /^(thac) | waterfall$/.test(name)) return "WATERFALL";
		if (categories.includes("peak") || /^(dinh|nui|peak) | peak$/.test(name)) return "PEAK";
		return "OTHER";
	};
	const destinationKinds = new Map<string, string>();
	const evidenced = new Set<string>();
	if (scope.length < 3) return result("NO_SCOPE");
	const pointFeature = (types: string[], name: string) =>
		types.some((t) => ["poi", "major_landform", "minor_landform", "water_feature"].includes(t)) &&
		!types.some((t) =>
			[
				"country",
				"region",
				"county",
				"municipality",
				"municipal_district",
				"place",
				"locality",
				"street",
				"road",
				"neighbourhood",
			].includes(t)
		) &&
		!/^(vuon quoc gia|khu bao ton|cong vien|rung quoc gia)\b/.test(fold(name));
	// A specifically selected peak/viewpoint/waterfall is already independently geocoded.
	// Never promote the center of its parent park or administrative area to an endpoint.
	if (
		selected &&
		pointFeature(selected.types, selected.name) &&
		scenicKind(fold(selected.name)) !== "OTHER" &&
		!/^đình /iu.test(selected.name)
	) {
		points.push(
			namedPoint({ name: selected.name, position: center, start: false, ref: selected.id })
		);
		destinationKinds.set(selected.id, scenicKind(fold(selected.name)));
	}
	const queries = points.some((point) => !point.start)
		? ["Điểm bắt đầu đường mòn", "Trung tâm du khách", "Bãi đỗ xe", "Parking"]
		: [
				`Cổng ${title}`,
				"Trung tâm du khách",
				"Thác",
				"Đỉnh",
				"Visitor Center",
				"Đài quan sát",
				"Viewpoint",
			];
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
				const categories = Array.isArray(f.properties?.categories)
					? f.properties.categories.filter((v): v is string => typeof v === "string").map(fold)
					: [];
				const nearbyAccess =
					points.some((point) => point.ref === selected?.id && !point.start) &&
					(isStartName(n) || isParking(n, categories)) &&
					distance(center, p) <= 8000;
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
							(parent.length >= 3 &&
								admin.length >= 3 &&
								isStartName(n) &&
								` ${fold(f.place_name)} `.includes(` ${parent} `) &&
								` ${fold(f.place_name)} `.includes(` ${admin} `)) ||
							(area && inside(area)) ||
							nearbyAccess ||
							reject("SCOPE")) &&
						(!points.some((q) => q.ref === f.id || distance(q.position, p) < 25) ||
							reject("DUPLICATE"))
					)
				)
					continue;
				const kind = scenicKind(n, categories);
				const scenic =
					f.place_type.includes("poi") &&
					categories.some((v) =>
						["waterfall", "viewpoint", "peak", "observation deck"].includes(v)
					) &&
					n.length > 2;
				const approach = Boolean(nearbyAccess && isParking(n, categories));
				const start = f.place_type.includes("poi") && (isStartName(n) || approach);
				if (!start && !scenic && (kind === "OTHER" || /^đình /iu.test(name))) {
					reject("ROLE");
					continue;
				}
				points.push(
					namedPoint({
						name,
						position: p,
						start,
						ref: f.id,
						provider: "MAPTILER",
						sourceUrl: "https://www.maptiler.com/",
						...(approach ? { approach: true } : {}),
					})
				);
				if (!start) destinationKinds.set(f.id, kind);
			}
		}
	};
	await search(queries);
	// A confirmed peak has no entrance of its own. Look for independently mapped
	// access points in its resolved parent area, never the parent centroid.
	if (
		diagnostics.length &&
		!errors.some((error) => /429|RATE_LIMITED/.test(error)) &&
		parentArea &&
		parent.length >= 3 &&
		admin.length >= 3 &&
		!points.some((p) => p.start)
	) {
		await search([
			`Cổng ${parentArea}`,
			`Điểm bắt đầu đường mòn ${parentArea}`,
			`Trailhead ${parentArea}`,
		]);
	}
	// Only expand a missing destination. Never repeat failed or rate-limited requests.
	if (!errors.length && points.some((p) => p.start) && !points.some((p) => !p.start)) {
		await search(["Viewpoint", "Waterfall", "Peak"], true);
	}
	// Start routing already resolved pairs while the independent itinerary and
	// OSM lookups are still running. Reserve most of the six-call budget for
	// additional destinations from those sources.
	const attemptedPairs = new Set<string>();
	const pairKey = ({ from, to }: { from: Point; to: Point }) => JSON.stringify([from.ref, to.ref]);
	const routePairs = (pairs: { from: Point; to: Point }[]) =>
		Promise.all(
			pairs.map(async ({ from, to }) => {
				attemptedPairs.add(pairKey({ from, to }));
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
						return;
					}
					if (
						distance(from.position, coordinates[0]) > 50 ||
						distance(to.position, coordinates[coordinates.length - 1]) > 50
					) {
						errors.push("ENDPOINT_MISMATCH");
						return;
					}
					routes.push({ from, to, coordinates });
				} catch (e) {
					errors.push(`ROUTING_${failure(e)}`);
				}
			})
		);
	const initialEnds = points.filter((p) => !p.start);
	const exactEnd = selected && initialEnds.find((p) => p.ref === selected.id);
	const initialPairs = (exactEnd ? [exactEnd] : initialEnds)
		.flatMap((to) => {
			const from = points.find((p) => p.start && distance(p.position, to.position) > 250);
			return from ? [{ from, to }] : [];
		})
		.slice(0, 2);
	const initialRouting = routePairs(initialPairs);
	const [resolvedReferences, osmPoints] = await Promise.all([
		references.catch(() => []),
		mappedPoints.catch(() => []),
	]);
	const addPoint = (point: Point, kind: string) => {
		const existing = points.find(
			(p) =>
				p.start === point.start &&
				(p.ref === point.ref ||
					(fold(p.name) === fold(displayName(point.name)) &&
						distance(p.position, point.position) < 50))
		);
		if (existing) {
			evidenced.add(existing.ref);
			if (kind !== "OTHER") destinationKinds.set(existing.ref, kind);
			return;
		}
		points.push(namedPoint(point));
		evidenced.add(point.ref);
		if (!point.start) destinationKinds.set(point.ref, kind);
	};
	for (const { feature: f, role } of resolvedReferences) {
		const name = f.text || f.place_name.split(",")[0];
		const kind = scenicKind(fold(name));
		const approach =
			role === "ORIGIN" && f.place_type.some((type) => type === "road" || type === "street");
		if (
			!f.id ||
			(role === "LANDMARK" && kind === "OTHER") ||
			(!approach && !pointFeature(f.place_type ?? [], name)) ||
			(approach && (distance(center, f.center) <= 250 || distance(center, f.center) > 10000)) ||
			distance(center, f.center) > 18000
		)
			continue;
		addPoint(
			{
				name,
				position: f.center,
				start: role === "ORIGIN",
				ref: f.id,
				provider: f.provider,
				sourceUrl: f.sourceUrl,
				...(approach ? { approach: true } : {}),
			},
			kind
		);
	}
	for (const point of osmPoints) addPoint(point, point.kind);
	// A named road is not a trailhead. A geocoded point on it may serve as a
	// proposed approach if the pedestrian provider can connect it to the exact
	// destination; existing endpoint and route safety checks still apply.
	if (
		selected &&
		points.some((p) => p.ref === selected.id && !p.start) &&
		!points.some((p) => p.start && !p.approach) &&
		findRoadAccess
	) {
		for (const feature of await findRoadAccess().catch(() => [])) {
			if (
				!feature.place_type.some((type) => type === "road" || type === "street") ||
				distance(center, feature.center) <= 250 ||
				distance(center, feature.center) > 10000
			)
				continue;
			addPoint(
				{
					name: feature.text,
					position: feature.center,
					start: true,
					approach: true,
					ref: feature.id,
					provider: feature.provider,
					sourceUrl: feature.sourceUrl,
				},
				"OTHER"
			);
		}
	}
	if (
		selected &&
		points.some((p) => p.ref === selected.id && !p.start) &&
		!points.some((p) => p.start) &&
		findPointAccess
	) {
		for (const point of await findPointAccess().catch(() => [])) {
			if (point.start) addPoint(point, point.kind);
		}
	}
	const starts = points.filter((p) => p.start);
	const selectedEnd = selected && points.find((p) => p.ref === selected.id && !p.start);
	const ends = selectedEnd
		? [selectedEnd]
		: points
				.filter((p) => !p.start)
				.sort((a, b) => Number(evidenced.has(b.ref)) - Number(evidenced.has(a.ref)));
	if (!starts.length || !ends.length)
		return result(
			!diagnostics.length ? "PROVIDER_UNAVAILABLE" : !starts.length ? "NO_START" : "NO_END"
		);
	// Preserve distinct destination types before considering more of the same
	// kind or multiple starting points for an already-covered destination.
	const kinds = new Set<string>();
	const varied = ends.filter((to) => {
		const kind = destinationKinds.get(to.ref) ?? "OTHER";
		if (kinds.has(kind)) return false;
		kinds.add(kind);
		return true;
	});
	const orderedEnds = [...varied, ...ends.filter((to) => !varied.includes(to))];
	const eligiblePairs = orderedEnds.flatMap((to) =>
		starts
			.filter((from) => distance(from.position, to.position) > 250)
			.map((from) => ({ from, to }))
	);
	const uniqueEnds = new Set<string>();
	const firstPairs = eligiblePairs.filter(({ to }) => {
		if (uniqueEnds.has(to.ref)) return false;
		uniqueEnds.add(to.ref);
		return true;
	});
	const rankedPairs = [
		...firstPairs,
		...eligiblePairs.filter((pair) => !firstPairs.includes(pair)),
	];
	const remainingPairs = rankedPairs
		.filter((pair) => !attemptedPairs.has(pairKey(pair)))
		.slice(0, Math.max(0, 6 - attemptedPairs.size));
	await Promise.all([initialRouting, routePairs(remainingPairs)]);
	routes.sort(
		(a, b) =>
			rankedPairs.findIndex((p) => p.from === a.from && p.to === a.to) -
			rankedPairs.findIndex((p) => p.from === b.from && p.to === b.to)
	);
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
	const items = await Promise.all(
		data.routes.map(async ({ from, to, coordinates }) => {
			const geometry = { type: "LineString", coordinates };
			const [check] = await db.query(
				`SELECT ST_Length(g::geography) meters,d.effect,d.reason FROM (SELECT ST_SetSRID(ST_GeomFromGeoJSON($1::text),4326) g) r LEFT JOIN LATERAL (SELECT * FROM ctms_route_access(g::geography,now(),now()+interval '1 microsecond') WHERE effect<>'WARN_ONLY' LIMIT 1) d ON true WHERE ST_IsSimple(g) AND ST_IsValid(g)`,
				[JSON.stringify(geometry)]
			);
			if (!Number.isFinite(check?.meters) || check.meters <= 0) return undefined;
			return {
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
			};
		})
	);
	return items.filter((item): item is NonNullable<typeof item> => item !== undefined);
}
