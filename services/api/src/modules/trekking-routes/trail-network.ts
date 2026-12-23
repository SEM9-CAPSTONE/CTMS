import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import type Redis from "ioredis";
import type { DataSource } from "typeorm";
import { providerUrl, readProviderJson } from "../route-safety/nchmf-http";
import {
	roadReferenceMatches,
	roadReferencePattern,
	roadReferenceTags,
} from "../route-safety/road-reference-name";
import { ROUTE_CONTEXT } from "../route-safety/route-context.policy";
import { estimateRouteDuration } from "../route-safety/route-duration.policy";
import { indexedRoads, roadIndexDirectory } from "./osm-road-index";
type Tags = Record<string, string>;
export type Element = {
	type: string;
	id: number;
	lat?: number;
	lon?: number;
	tags?: Tags;
	nodes?: number[];
	members?: { type: string; ref: number; role: string }[];
};
export type MappedDestination = {
	name: string;
	position: [number, number];
	start: boolean;
	ref: string;
	sourceUrl: string;
	kind: string;
};
type Edge = {
	a: number;
	b: number;
	way: number;
	layer: string;
	meters: number;
	cost: number;
	structure: boolean;
};
const fold = (s: string) =>
	s
		.normalize("NFD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replace(/\u0111/g, "d")
		.replace(/[^a-z0-9]+/g, " ")
		.trim();
const matches = (t: Tags, q: string) =>
	["name", "name:vi", "name:en", "alt_name", "official_name", "destination"].some((k) =>
		` ${fold(t[k] ?? "")} `.includes(` ${q} `)
	);
const pedestrianHighways = ["footway", "path", "steps", "track", "pedestrian"];
const localHighways = ["residential", "living_street", "service", "unclassified"];
const largerRoads = [
	"tertiary",
	"tertiary_link",
	"secondary",
	"secondary_link",
	"primary",
	"primary_link",
];
export function pedestrianWay(t: Tags) {
	if (t.motorroad === "yes" || (t.sidewalk === "no" && largerRoads.includes(t.highway)))
		return false;
	if (pedestrianHighways.includes(t.highway) || localHighways.includes(t.highway)) return true;
	// A major carriageway must explicitly allow pedestrians; generic road access alone is insufficient.
	return (
		largerRoads.includes(t.highway) &&
		["yes", "designated", "permissive", "public"].includes(t.foot)
	);
}
function denied(t: Tags) {
	return !!(
		t["foot:forward"] ||
		t["foot:backward"] ||
		t.barrier ||
		t.ford ||
		t.construction ||
		t.disused ||
		t.highway === "ford" ||
		t.area === "yes" ||
		(t["oneway:foot"] && t["oneway:foot"] !== "no") ||
		Object.keys(t).some((k) => k.includes("conditional")) ||
		[t.access, t.foot].some((v) => v && !["yes", "designated", "permissive", "public"].includes(v))
	);
}
export function graph(
	elements: Element[],
	query: string,
	center: number[],
	requireExplicitAccess = false
) {
	const q = fold(query);
	const landmarks = new Map<number, string>();
	const park = /^(vuon quoc gia|khu bao ton|cong vien|rung quoc gia) /.test(q);
	const nodes = new Map<number, [number, number]>();
	const starts = new Set<number>();
	const ends = new Set<number>();
	const edges: Edge[] = [];
	const variants: { name: string; ways: Set<number> }[] = [];
	const named = new Map<number, string>();
	for (const e of elements) {
		const t = e.tags ?? {};
		if (
			e.type === "relation" &&
			["hiking", "foot"].includes(t.route) &&
			matches(t, q) &&
			!denied(t)
		) {
			const ways = new Set(
				(e.members ?? []).filter((m) => m.type === "way" && !m.role).map((m) => m.ref)
			);
			if (ways.size && variants.length < 12) variants.push({ name: t.name || query, ways });
		}
		if (
			e.type !== "node" ||
			denied(t) ||
			typeof e.lon !== "number" ||
			typeof e.lat !== "number" ||
			!Number.isFinite(e.lon) ||
			!Number.isFinite(e.lat)
		)
			continue;
		const x = e.lon;
		const y = e.lat;
		if (x < 102 || x > 110 || y < 8 || y > 24 || Math.hypot(x - center[0], y - center[1]) > 0.16)
			continue;
		nodes.set(e.id, [x, y]);
		if (
			t.highway === "trailhead" ||
			(t.tourism === "information" &&
				t.information === "guidepost" &&
				t.hiking === "yes" &&
				!!t.name &&
				!!t.destination) ||
			(t.amenity === "parking" &&
				!!t.name &&
				(t.hiking === "yes" || t.information === "trailhead")) ||
			t.information === "trailhead" ||
			(t.entrance === "main" && !!t.name) ||
			(t.information === "visitor_centre" && !!t.name)
		) {
			starts.add(e.id);
			landmarks.set(e.id, t.name || "Điểm đầu đường mòn");
		}
		if (
			(t.natural === "peak" || t.tourism === "viewpoint" || t.waterway === "waterfall") &&
			((park && !!t.name && Math.hypot(x - center[0], y - center[1]) < 0.085) ||
				(matches(t, q) && Math.hypot(x - center[0], y - center[1]) < 0.025))
		) {
			ends.add(e.id);
			landmarks.set(e.id, t.name || query);
		}
	}
	for (const way of elements) {
		const t = way.tags ?? {};
		const ids = way.nodes ?? [];
		if (
			way.type !== "way" ||
			t.waterway ||
			(requireExplicitAccess &&
				(!["yes", "designated", "permissive", "public"].includes(t.foot ?? t.access ?? "") ||
					!!t.bridge ||
					!!t.tunnel)) ||
			!pedestrianWay(t) ||
			denied(t)
		)
			continue;
		if (matches(t, q)) named.set(way.id, t.name || query);
		for (let i = 1; i < ids.length; i++) {
			const a = ids[i - 1];
			const b = ids[i];
			const p = nodes.get(a);
			const r = nodes.get(b);
			if (!p || !r || a === b) continue;
			const meters =
				111195 * Math.hypot((p[0] - r[0]) * Math.cos((p[1] * Math.PI) / 180), p[1] - r[1]);
			if (meters > 0)
				edges.push({
					a,
					b,
					way: way.id,
					meters,
					// Ranking penalties only. No inference of permission or travel time.
					cost:
						meters *
						(1 +
							(t.highway === "steps" ? 0.25 : 0) +
							(localHighways.includes(t.highway)
								? 0.3
								: largerRoads.includes(t.highway)
									? 0.7
									: 0) +
							(t.sac_scale && t.sac_scale !== "hiking" ? 0.5 : 0) +
							(t.bridge || t.tunnel ? 0.3 : 0) +
							(t.incline && /^-?\d+(\.\d+)?%$/.test(t.incline)
								? Math.min(1, Math.abs(Number.parseFloat(t.incline)) / 50)
								: 0)),
					layer: [t.layer ?? "0", t.level ?? "0"].join(":"),
					structure: !!(t.bridge || t.tunnel),
				});
		}
	}
	return { nodes, starts, ends, edges, named, variants, landmarks };
}
type Graph = ReturnType<typeof graph>;
function nodePosition(g: Graph, id: number): [number, number] {
	const point = g.nodes.get(id);
	if (!point) throw Error("NETWORK_NODE_MISSING");
	return point;
}
// Only transition at shared node identities. Reject ambiguous changes of level.
export function paths(g: Graph, excluded = new Set<number>()) {
	const adj = new Map<number, Edge[]>();
	g.edges.forEach((e, i) => {
		if (excluded.has(i)) return;
		for (const edge of [e, { ...e, a: e.b, b: e.a }]) {
			const list = adj.get(edge.a) ?? [];
			list.push(edge);
			adj.set(edge.a, list);
		}
	});
	const results: { ids: number[]; ways: number[]; structure: boolean; name?: string }[] = [];
	for (const start of [...g.starts].slice(0, 12)) {
		type Visit = { node: number; cost: number; via?: Edge; parent?: Visit };
		const queue: Visit[] = [{ node: start, cost: 0 }];
		const best = new Map<string, number>();
		const found = new Set<number>();
		while (queue.length) {
			const visit = queue[0];
			const tail = queue.pop();
			if (!tail) break;
			if (queue.length) {
				let i = 0;
				while (2 * i + 1 < queue.length) {
					let child = 2 * i + 1;
					if (child + 1 < queue.length && queue[child + 1].cost < queue[child].cost) child++;
					if (queue[child].cost >= tail.cost) break;
					queue[i] = queue[child];
					i = child;
				}
				queue[i] = tail;
			}
			const at = visit.node;
			if (visit.via && visit.cost !== best.get(`${at}/${visit.via.layer}`)) continue;
			if (visit.via && g.ends.has(at) && !found.has(at)) {
				found.add(at);
				const ids = [at];
				const ways = new Set<number>();
				let structure = false;
				for (let cursor: Visit | undefined = visit; cursor?.via; cursor = cursor.parent) {
					ways.add(cursor.via.way);
					structure ||= cursor.via.structure;
					ids.push(cursor.via.a);
				}
				if (ids.length <= 10000)
					results.push({
						ids: ids.reverse(),
						ways: [...ways],
						structure,
						name: [...ways].map((w) => g.named.get(w)).find(Boolean),
					});
				if (results.length >= 8) return results;
				if (found.size === g.ends.size) break;
			}
			for (const e of adj.get(at) ?? []) {
				if (e.b === start || (visit.via && visit.via.layer !== e.layer)) continue;
				const key = `${e.b}/${e.layer}`;
				const cost = visit.cost + e.cost;
				if (cost >= (best.get(key) ?? Number.POSITIVE_INFINITY)) continue;
				best.set(key, cost);
				const next = { node: e.b, cost, via: e, parent: visit };
				let i = queue.length;
				while (i > 0) {
					const parent = (i - 1) >> 1;
					if (queue[parent].cost <= cost) break;
					queue[i] = queue[parent];
					i = parent;
				}
				queue[i] = next;
			}
		}
	}
	return results;
}
export function discoveryFailure(error: unknown): string {
	if (error instanceof TrailReadError) return error.fallback ?? error.primary;
	const e = error as {
		name?: string;
		message?: string;
		status?: number;
		kind?: string;
		cause?: { code?: string };
		driverError?: { code?: string };
	};
	if (e?.driverError) return e.driverError.code === "57014" ? "SPATIAL_TIMEOUT" : "SPATIAL_ERROR";
	if (e?.name === "TimeoutError" || e?.name === "AbortError") return "OVERPASS_TIMEOUT";
	if (
		e?.cause?.code &&
		["ENOTFOUND", "EAI_AGAIN", "ECONNRESET", "ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT"].includes(
			e.cause.code
		)
	)
		return e.cause.code;
	if (e?.status === 429) return "RATE_LIMITED";
	if (e?.kind === "HTML") return "OVERPASS_HTML";
	if (e?.kind === "QUERY_ERROR") return "OVERPASS_QUERY_ERROR";
	if (e?.name === "SyntaxError") return "OVERPASS_INVALID_JSON";
	if (e?.status && e.status >= 400 && e.status <= 599) return `HTTP_${e.status}`;
	if (e?.message?.includes("exceeds limit")) return "RESPONSE_TOO_LARGE";
	if (
		e?.message &&
		[
			"RATE_LIMITED",
			"INCOMPLETE",
			"OVERPASS_HTML",
			"OVERPASS_GATEWAY",
			"OVERPASS_TIMEOUT",
		].includes(e.message)
	)
		return e.message;
	return "DISCOVERY_ERROR";
}
export class TrailReadError extends Error {
	constructor(
		readonly primary: string,
		readonly fallback?: string
	) {
		super(fallback ?? primary);
	}
}
type Snapshot = { stamp: number; elements: Element[] };
const REFERENCE_FALLBACK_MAX_AGE_MS = 7 * 86400000;
type TrailElements = Element[] & { stamp: number; referenceFromSnapshot?: boolean };
function usableSnapshot(data: Snapshot, now = Date.now(), maxAgeMs = 86400000) {
	return (
		Number.isFinite(data?.stamp) &&
		data.stamp <= now &&
		now - data.stamp < maxAgeMs &&
		Array.isArray(data.elements) &&
		data.elements.length <= 18000 &&
		data.elements.every(
			(e) => e && Number.isSafeInteger(e.id) && ["node", "way", "relation"].includes(e.type)
		)
	);
}
// Server-pinned regional Overpass export. Never read paths supplied by the Host.
async function localSnapshot(
	center: number[],
	referenceBbox?: number[]
): Promise<Snapshot | undefined> {
	const raw = process.env.ROUTE_OSM_EXTRACTS;
	if (!raw || !process.env.ROUTE_OSM_REUSE_POLICY?.trim()) return;
	for (const entry of JSON.parse(raw).slice(0, 32)) {
		const [w, s, e, n] = entry.bbox;
		if (
			![w, s, e, n].every(Number.isFinite) ||
			center[0] < w ||
			center[0] > e ||
			center[1] < s ||
			center[1] > n ||
			(referenceBbox &&
				(referenceBbox[0] < w ||
					referenceBbox[1] < s ||
					referenceBbox[2] > e ||
					referenceBbox[3] > n))
		)
			continue;
		if ((await stat(entry.file)).size > 16 * 1024 * 1024) continue;
		const bytes = await readFile(entry.file);
		if (createHash("sha256").update(bytes).digest("hex") !== entry.sha256) continue;
		const doc = JSON.parse(bytes.toString("utf8"));
		const data = { stamp: Date.parse(doc.osm3s?.timestamp_osm_base), elements: doc.elements };
		if (!doc.remark && usableSnapshot(data)) return data;
	}
}
export function decodePedestrianLeg(raw: unknown): [number, number][] {
	if (
		Array.isArray(raw) &&
		raw.length <= 10000 &&
		raw.every((pt) => Array.isArray(pt) && pt.length === 2 && pt.every(Number.isFinite))
	)
		return raw as [number, number][];
	if (typeof raw !== "string" || raw.length > 160000) throw Error("INVALID_LEG");
	let pos = 0;
	let x = 0;
	let y = 0;
	const delta = () => {
		let value = 0;
		for (let shift = 0; shift <= 30 && pos < raw.length; shift += 5) {
			const b = raw.charCodeAt(pos++) - 63;
			if (b < 0 || b > 63) break;
			value += (b & 31) * 2 ** shift;
			if (b < 32) return value % 2 ? -(value + 1) / 2 : value / 2;
		}
		throw Error("INVALID_LEG");
	};
	const coordinates: [number, number][] = [];
	while (pos < raw.length) {
		y += delta();
		x += delta();
		if (coordinates.length >= 10000) throw Error("INVALID_LEG");
		coordinates.push([x / 1e6, y / 1e6]);
	}
	return coordinates;
}
export async function requestPedestrianLeg(
	locations: { lon: number; lat: number; waypoint: boolean }[],
	key: string
) {
	const url = new URL("https://api.maptiler.com/routing/v1/directions");
	url.searchParams.set("key", key);
	const payload = (await readProviderJson(url, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ profile: "pedestrian", locations }),
		signal: AbortSignal.timeout(6000),
	})) as { route?: { legs?: { geometry: unknown }[] } };
	const legs = payload?.route?.legs;
	if (!legs || legs.length !== 1) return;
	const coordinates = decodePedestrianLeg(legs[0].geometry);
	return coordinates;
}
async function pedestrianVariant(g: Graph, ids: number[]) {
	const key = process.env.MAPTILER_API_KEY;
	if (!key || (process.env.NODE_ENV === "test" && process.env.CTMS_BROWSER_CHECK !== "1")) return;
	const locations = [ids[0], ids[ids.length - 1]].map((id) => {
		const [lon, lat] = nodePosition(g, id);
		return { lon, lat, waypoint: true };
	});
	const coordinates = await requestPedestrianLeg(locations, key);
	if (!coordinates) return;
	const ways = matchNetwork(g, { type: "LineString", coordinates });
	if (!ways) return;
	const nodeIds = new Map<string, number | null>();
	for (const [id, xy] of g.nodes) {
		const k = edgeKey(xy, xy);
		nodeIds.set(k, nodeIds.has(k) ? null : id);
	}
	const route = coordinates.map((xy) => nodeIds.get(edgeKey(xy, xy)));
	if (
		route.some((id) => !id) ||
		route[0] !== ids[0] ||
		route.at(-1) !== ids.at(-1) ||
		new Set(route).size !== route.length
	)
		return;
	return { ids: route as number[], ways, structure: false };
}
export class TrailNetwork {
	private store?: Pick<Redis, "get" | "set">;
	useStore(store?: Pick<Redis, "get" | "set">) {
		this.store = store;
	}

	private cooldowns = new Map<string, number>();
	private async readEndpoint(url: URL, opts: RequestInit) {
		if ((this.cooldowns.get(url.origin) ?? 0) > Date.now()) throw Error("RATE_LIMITED");
		try {
			return await readProviderJson(url, opts);
		} catch (error) {
			const failure = error as { status?: number; retryAfter?: string | null };
			if (failure.status === 429) {
				const value = failure.retryAfter?.trim();
				const delay =
					value && /^\d+$/.test(value)
						? Number(value) * 1000
						: Date.parse(value ?? "") - Date.now();
				this.cooldowns.set(
					url.origin,
					Date.now() + Math.max(60000, Number.isFinite(delay) ? delay : 0)
				);
			}
			throw error;
		}
	}
	private cache = new Map<string, { expires: number; data: Element[] & { stamp: number } }>();
	private pending = new Map<string, Promise<TrailElements>>();
	/** Independently mapped POIs in the confirmed area, including nodes not on a trail edge.
	 * A bbox is a search bound, not proof of park membership or pedestrian access. */
	async discoverPoints(center: number[], bbox: number[]): Promise<MappedDestination[]> {
		const elements = await this.read(center, bbox, false, true);
		const points: MappedDestination[] = [];
		for (const e of elements) {
			const t = e.tags ?? {};
			const name = t["name:vi"] || t.name || t.official_name;
			if (
				e.type !== "node" ||
				!Number.isSafeInteger(e.id) ||
				denied(t) ||
				!name?.trim() ||
				name.length > 120 ||
				typeof e.lon !== "number" ||
				typeof e.lat !== "number" ||
				!Number.isFinite(e.lon) ||
				!Number.isFinite(e.lat) ||
				e.lon < bbox[0] ||
				e.lon > bbox[2] ||
				e.lat < bbox[1] ||
				e.lat > bbox[3]
			)
				continue;
			const start =
				t.highway === "trailhead" ||
				t.information === "trailhead" ||
				t.information === "visitor_centre" ||
				t.entrance === "main";
			const kind =
				t.tourism === "viewpoint" || (t.man_made === "tower" && t["tower:type"] === "observation")
					? "VIEWPOINT"
					: t.natural === "peak"
						? "PEAK"
						: t.waterway === "waterfall"
							? "WATERFALL"
							: t.natural === "cave_entrance" ||
									t.tourism === "attraction" ||
									["monument", "ruins", "archaeological_site"].includes(t.historic)
								? "OTHER"
								: undefined;
			if (!start && !kind) continue;
			points.push({
				name,
				position: [e.lon, e.lat],
				start,
				ref: `osm.node.${e.id}`,
				sourceUrl: `https://www.openstreetmap.org/node/${e.id}`,
				kind: kind ?? "OTHER",
			});
		}
		// Stable bounded discovery, with close-by mapped entrances first.
		const ranked = points.sort(
			(a, b) =>
				Number(b.start) - Number(a.start) ||
				Math.hypot(a.position[0] - center[0], a.position[1] - center[1]) -
					Math.hypot(b.position[0] - center[0], b.position[1] - center[1]) ||
				a.ref.localeCompare(b.ref)
		);
		return [
			...ranked.filter((p) => p.start).slice(0, 6),
			...ranked.filter((p) => !p.start).slice(0, 34),
		];
	}
	read(
		center: number[],
		referenceBbox?: number[],
		includeMixedRoads = false,
		poiOnly = false,
		referenceRoads: string[] = [],
		chainageOnly = false,
		approaches: string[] = []
	) {
		const [lon, lat] = center;
		const roads =
			referenceBbox && !poiOnly
				? [
						...new Set(
							referenceRoads.filter(
								(name) =>
									typeof name === "string" &&
									name.trim().length >= 3 &&
									name.length <= 120 &&
									[...name].every((c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127)
							)
						),
					]
						.slice(0, 3)
						.sort()
				: [];
		if (referenceBbox) {
			const [w, s, e, n] = referenceBbox;
			if (
				!process.env.ROUTE_OSM_REUSE_POLICY?.trim() ||
				referenceBbox.length !== 4 ||
				!referenceBbox.every(Number.isFinite) ||
				w < 102 ||
				e > 110 ||
				s < 8 ||
				n > 24 ||
				w >= e ||
				s >= n ||
				e - w > 0.5 ||
				n - s > 0.5
			)
				return Promise.reject(Error("LOCATION_UNCONFIRMED"));
		}
		const approachNames = chainageOnly
			? approaches.filter((name) => name.length >= 3 && name.length <= 120).slice(0, 2)
			: [];
		const roadIndex = chainageOnly && roads.length && !poiOnly ? roadIndexDirectory() : undefined;
		const key = `ctms:osm:v${referenceBbox ? 5 : 4}:${createHash("sha256")
			.update(
				JSON.stringify([
					center,
					process.env.ROUTE_SAFETY_OVERPASS_URL,
					process.env.ROUTE_SAFETY_OVERPASS_FALLBACK_URL,
					process.env.ROUTE_OSM_REUSE_POLICY,
					process.env.ROUTE_OSM_EXTRACTS,
					...(roadIndex ? [roadIndex] : []),
					includeMixedRoads,
					...(poiOnly ? ["poi-only"] : []),
					...(chainageOnly ? ["chainage-only"] : []),
					...approachNames,
					...(roads.length ? ["named-reference-roads", roads] : []),
					...(referenceBbox ? ["incident-references", referenceBbox] : []),
				])
			)
			.digest("hex")}`;
		const saved = this.cache.get(key);
		if (saved && saved.expires > Date.now()) return Promise.resolve(saved.data);
		const running = this.pending.get(key);
		if (running) return running;
		const task = (async () => {
			const remember = (snapshot: Snapshot) => {
				const fresh = Object.assign(snapshot.elements, { stamp: snapshot.stamp });
				if (this.cache.size >= 4) {
					const oldest = this.cache.keys().next();
					if (!oldest.done) this.cache.delete(oldest.value);
				}
				this.cache.set(key, {
					expires: Math.min(snapshot.stamp + 86400000, Date.now() + 120000),
					data: fresh,
				});
				return fresh;
			};
			try {
				const cached = await this.store?.get(key);
				if (cached) {
					const snapshot = JSON.parse(cached);
					if (usableSnapshot(snapshot)) return remember(snapshot);
				}
			} catch {
				/* Invalid cache is never evidence. */
			}
			const local = await localSnapshot(center, referenceBbox).catch(() => undefined);
			// Regional hiking snapshots may omit named highways. Do not cache such a
			// snapshot as a complete road-reference lookup when those roads are absent.
			if (
				local &&
				(!roads.length ||
					roads.every((road) =>
						local.elements.some(
							(way) =>
								way.type === "way" &&
								!!way.tags &&
								((!!way.tags.highway &&
									(roadReferenceMatches(way.tags, road) ||
										approachNames.some(
											(name) =>
												roadReferenceMatches(way.tags ?? {}, name) &&
												road.toLowerCase() === `đường lên đỉnh ${name}`.toLowerCase()
										))) ||
									((!!way.tags.boundary ||
										["park", "nature_reserve"].includes(way.tags.leisure) ||
										way.tags.landuse === "forest" ||
										way.tags.natural === "wood") &&
										["name", "ref", "official_name", "name:vi"].some(
											(key) => way.tags?.[key] === road
										)))
						)
					))
			)
				return remember(local);
			if (roadIndex && referenceBbox) {
				const indexed = await indexedRoads(roadIndex, referenceBbox, roads, approachNames).catch(
					() => undefined
				);
				if (indexed && usableSnapshot(indexed)) return remember(indexed);
			}
			const url = providerUrl(process.env.ROUTE_SAFETY_OVERPASS_URL || ROUTE_CONTEXT.overpassUrl);
			// Query only parent hiking relations of the selected ways. A relation
			// bounding-box scan also examines unrelated long routes and boundaries.
			const dy = 12000 / 111195;
			const dx = dy / Math.cos((lat * Math.PI) / 180);
			const area = `(${[lat - dy, lon - dx, lat + dy, lon + dx].join(",")})`;
			const pathsQuery = includeMixedRoads
				? `[out:json][timeout:15];(way${area}[highway~"^(path|footway|steps|pedestrian|track|residential|living_street|service|unclassified)$"];way${area}[highway~"^(tertiary|secondary|primary)(_link)?$"][foot~"^(yes|designated|permissive|public)$"];)->.paths;(.paths;node(w.paths);`
				: `[out:json][timeout:15];way${area}[highway~"^(path|footway|steps|pedestrian|track)$"]->.paths;(.paths;node(w.paths);`;
			const output = ");out body qt 18001;";
			const referenceArea =
				referenceBbox &&
				`(${[referenceBbox[1], referenceBbox[0], referenceBbox[3], referenceBbox[2]].join(",")})`;
			const namedRoadQueries = referenceArea
				? roads
						.flatMap((road) => [
							`way${referenceArea}[highway][~${JSON.stringify(`^(${roadReferenceTags.join("|")})$`)}~${JSON.stringify(roadReferencePattern(road))},i];`,
							...(chainageOnly ? [] : ["name", "ref", "official_name", "name:vi"]).flatMap((tag) =>
								[
									"[boundary]",
									'[leisure~"^(park|nature_reserve)$"]',
									"[landuse=forest]",
									"[natural=wood]",
								].map(
									(kind) =>
										`way${referenceArea}${kind}[${JSON.stringify(tag)}=${JSON.stringify(road)}];`
								)
							),
						])
						.join("")
				: "";
			// Reference geometry only. Never insert an access road into the walking graph.
			const connections = approachNames.length
				? `(${approachNames
						.map(
							(name) =>
								`way${referenceArea}[highway][~${JSON.stringify(`^(${roadReferenceTags.join("|")})$`)}~${JSON.stringify(roadReferencePattern(name))},i];`
						)
						.join(
							""
						)})->.approaches;node(w.approaches)->.joins;way(bn.joins)[highway]->.connections;`
				: "";
			// Include parent highway ways of explicitly mapped milestones, not just hiking ways.
			// This does not add road edges to the pedestrian routing graph.
			const referenceQuery =
				referenceArea &&
				(poiOnly
					? `[out:json][timeout:6];(node${referenceArea}[name][tourism~"^(viewpoint|attraction)$"];node${referenceArea}[name][natural~"^(peak|cave_entrance)$"];node${referenceArea}[name][waterway=waterfall];node${referenceArea}[name][highway=trailhead];node${referenceArea}[name][information~"^(trailhead|visitor_centre)$"];node${referenceArea}[name][entrance=main];node${referenceArea}[name][man_made=tower]["tower:type"=observation];node${referenceArea}[name][historic~"^(monument|ruins|archaeological_site)$"];);out body qt 18001;`
					: chainageOnly
						? `[out:json][timeout:15];${connections}node${referenceArea}[highway=milestone]->.markers;(way(bn.markers)[highway];${connections ? ".connections;" : ""}${namedRoadQueries})->.roads;(.markers;.roads;node(w.roads););out body qt 18001;`
						: `[out:json][timeout:15];node${referenceArea}[highway=milestone]->.markers;(way(bn.markers)[highway];${namedRoadQueries})->.roads;(.markers;.roads;node(w.roads);node${referenceArea}[name][tourism];node${referenceArea}[name][natural];node${referenceArea}[name][waterway];node${referenceArea}[name][highway=trailhead];node${referenceArea}[name][information];node${referenceArea}[name][entrance=main];node${referenceArea}[name][man_made=tower]["tower:type"=observation];node${referenceArea}[name][historic];);out body qt 18001;`);
			url.searchParams.set(
				"data",
				referenceQuery || `${pathsQuery}rel(bw.paths)[route~"^(hiking|foot)$"];${output}`
			);
			const opts = {
				signal: AbortSignal.timeout(poiOnly ? 8000 : 19000),
				headers: { "User-Agent": "CTMS/1 route discovery", Accept: "application/json" },
			};
			const validateResponse = (raw: unknown): Snapshot => {
				const data = raw as {
					osm3s?: { timestamp_osm_base: string };
					remark?: string;
					elements: Element[];
				};
				if (/timed out|timeout/i.test(data?.remark ?? "")) throw Error("OVERPASS_TIMEOUT");
				const snapshot = {
					elements: data?.elements,
					stamp: Date.parse(data?.osm3s?.timestamp_osm_base ?? ""),
				};
				if (data?.remark || !usableSnapshot(snapshot)) throw Error("INCOMPLETE");
				return snapshot;
			};
			const snapshot = await this.readEndpoint(url, opts)
				.then(validateResponse)
				.catch(async (error) => {
					const backup = process.env.ROUTE_SAFETY_OVERPASS_FALLBACK_URL;
					const primary = discoveryFailure(error);
					if (
						!backup ||
						(poiOnly && opts.signal.aborted) ||
						!(
							[
								"RATE_LIMITED",
								"OVERPASS_TIMEOUT",
								"OVERPASS_HTML",
								"OVERPASS_INVALID_JSON",
								"INCOMPLETE",
								"RESPONSE_TOO_LARGE",
								"ENOTFOUND",
								"EAI_AGAIN",
								"ECONNRESET",
								"ETIMEDOUT",
								"UND_ERR_CONNECT_TIMEOUT",
							].includes(primary) || [502, 503, 504].includes(error.status)
						)
					)
						throw error;
					const target = providerUrl(backup);
					if (target.origin === url.origin) throw error;
					// Retain node identities and access tags, omit only the parent relation lookup.
					target.searchParams.set("data", referenceQuery || pathsQuery + output);
					return this.readEndpoint(target, {
						...opts,
						signal: poiOnly ? opts.signal : AbortSignal.timeout(19000),
						method: "GET",
					})
						.then(validateResponse)
						.catch((secondary) => {
							throw new TrailReadError(primary, discoveryFailure(secondary));
						});
				})
				.catch(async (error) => {
					if (!roadIndex || !referenceBbox) throw error;
					const previous = await indexedRoads(
						roadIndex,
						referenceBbox,
						roads,
						approachNames,
						REFERENCE_FALLBACK_MAX_AGE_MS
					).catch(() => undefined);
					if (!previous || !usableSnapshot(previous, Date.now(), REFERENCE_FALLBACK_MAX_AGE_MS))
						throw error;
					return { ...previous, referenceFromSnapshot: true };
				});
			if ("referenceFromSnapshot" in snapshot)
				return Object.assign(snapshot.elements, {
					stamp: snapshot.stamp,
					referenceFromSnapshot: true,
				});
			if (
				this.store &&
				(process.env.ROUTE_OSM_REUSE_POLICY?.trim() ||
					(process.env.ROUTE_OSM_REUSE_POLICY === undefined &&
						(process.env.ROUTE_SAFETY_OVERPASS_URL || ROUTE_CONTEXT.overpassUrl) ===
							ROUTE_CONTEXT.overpassUrl))
			) {
				const payload = JSON.stringify(snapshot);
				if (Buffer.byteLength(payload) <= 4 * 1024 * 1024)
					await this.store
						.set(key, payload, "EX", process.env.ROUTE_OSM_REUSE_POLICY?.trim() ? 1800 : 120)
						.catch(() => null);
			}
			return remember(snapshot);
		})()
			.catch((err) => {
				if (err.status === 429) {
					throw Error("RATE_LIMITED");
				}
				if (err.kind === "HTML") throw Error("OVERPASS_HTML");
				if (err.status >= 500) throw Error("OVERPASS_GATEWAY");
				throw err;
			})
			.finally(() => this.pending.delete(key));
		this.pending.set(key, task);
		return task;
	}
	async discover(db: DataSource, center: number[], label: string, avoidFor?: GeoLineString) {
		const query = label
			.split(",")[0]
			.replace(/^(vườn quốc gia|khu bảo tồn thiên nhiên|đỉnh núi|đỉnh)\s+/iu, "");
		const g = graph(
			await this.read(center, undefined, true).catch((error) => {
				if (
					discoveryFailure(error) === "INCOMPLETE" ||
					discoveryFailure(error) === "RESPONSE_TOO_LARGE"
				)
					return this.read(center);
				throw error;
			}),
			/^(vuon quoc gia|khu bao ton|cong vien|rung quoc gia) /.test(fold(label))
				? label.split(",")[0]
				: query,
			center
		);
		const context = {
			counts: {
				nodes: g.nodes.size,
				edges: g.edges.length,
				starts: g.starts.size,
				ends: g.ends.size,
				relations: g.variants.length,
			},
			edges: g.edges.slice(0, 2500).map((e) => [nodePosition(g, e.a), nodePosition(g, e.b)]),
			points: [...g.landmarks]
				.slice(0, 50)
				.map(([id, name]) => ({ name, position: nodePosition(g, id), start: g.starts.has(id) })),
		};
		if (avoidFor) {
			const coords = avoidFor.coordinates;
			const exact = (point: number[]) =>
				new Set(
					[...g.nodes]
						.filter(([, xy]) => xy[0] === point[0] && xy[1] === point[1])
						.map(([id]) => id)
				);
			g.starts = exact(coords[0]);
			g.ends = exact(coords[coords.length - 1]);
			if (g.starts.size !== 1 || g.ends.size !== 1)
				return { items: [], state: "NO_VALID_ALTERNATIVE" };
		}
		const originals = paths(g);
		for (const v of g.variants) {
			for (const path of paths({ ...g, edges: g.edges.filter((e) => v.ways.has(e.way)) })) {
				if (originals.length < 12 && !originals.some((o) => o.ids.join() === path.ids.join()))
					originals.push({ ...path, name: v.name });
			}
		}
		const items: Array<{
			id: string;
			name: string;
			geometry: { type: string; coordinates: [number, number][] };
			source: string;
			lengthMeters: number;
			expectedDurationMinutes: number | null;
			access: string;
			eligible: boolean;
			reason?: string;
			alternative: boolean;
			structure: boolean;
			ways: number[];
			trailhead: number;
			destination: number;
		}> = [];
		if (!originals.length)
			return {
				context,
				items: [],
				state: !g.edges.length
					? "NO_NETWORK"
					: !g.starts.size
						? "NO_START"
						: !g.ends.size
							? "NO_END"
							: "DISCONNECTED",
			};
		const lines = g.edges.map((e) => ({
			type: "LineString",
			coordinates: [g.nodes.get(e.a), g.nodes.get(e.b)],
		}));
		const hits: { idx: number; effect: string; reason: string }[] = await db.query(
			`SELECT (ordinality-1)::int idx,d.effect,d.reason FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY AS x(line,ordinality)
 CROSS JOIN LATERAL ctms_route_access(ST_GeomFromGeoJSON(line::text)::geography,now(),now()+interval '1 microsecond') d WHERE d.effect<>'WARN_ONLY'`,
			[JSON.stringify(lines)]
		);
		const banned = new Set(hits.map((h) => h.idx));
		const key = (a: number, b: number) => [Math.min(a, b), Math.max(a, b)].join(":");
		const blocks = new Map(hits.map((h) => [key(g.edges[h.idx].a, g.edges[h.idx].b), h]));
		if (!avoidFor && !hits.length && originals.length === 1) {
			const first = originals[0].ids;
			const mid = Math.floor(first.length / 2);
			const excluded = new Set<number>();
			g.edges.forEach((e, i) => {
				if (key(e.a, e.b) === key(first[mid - 1], first[mid])) excluded.add(i);
			});
			const other = paths(g, excluded).find(
				(x) => x.ids[0] === first[0] && x.ids.at(-1) === first.at(-1)
			);
			if (other) originals.push(other);
		}
		if (!avoidFor && !hits.length && originals.length < 3) {
			const variant = await pedestrianVariant(g, originals[0].ids).catch(() => undefined);
			if (variant && !originals.some((p) => p.ids.join() === variant.ids.join()))
				originals.push(variant);
		}
		const alternatives = hits.length || avoidFor ? paths(g, banned) : [];
		let missing = false;
		for (const p of avoidFor ? alternatives : originals) {
			const conflict = p.ids
				.slice(1)
				.map((id, i) => blocks.get(key(p.ids[i], id)))
				.find(Boolean);
			const alt =
				conflict &&
				alternatives.find((x) => x.ids[0] === p.ids[0] && x.ids.at(-1) === p.ids.at(-1));
			if (conflict && !alt) missing = true;
			for (const route of alt ? [p, alt] : [p]) {
				const geometry = {
					type: "LineString",
					coordinates: route.ids.map((id) => nodePosition(g, id)),
				};
				const [check] = await db.query(
					`WITH l AS (SELECT ST_GeomFromGeoJSON($1::text)::geography AS geom) SELECT ST_Length(geom) meters, d.effect,d.reason FROM l LEFT JOIN LATERAL (SELECT * FROM ctms_route_access(geom,now(),now()+interval '1 microsecond') WHERE effect<>'WARN_ONLY' LIMIT 1) d ON true WHERE ST_IsSimple(geom::geometry)`,
					[JSON.stringify(geometry)]
				);
				if (
					!check ||
					check.meters <= 0 ||
					((avoidFor || route === alt) &&
						(check.effect ||
							route.structure ||
							!matchNetwork(g, { ...geometry, type: "LineString" })))
				) {
					if (route === alt) missing = true;
					continue;
				}
				const duration = estimateRouteDuration(
					[{ distanceMeters: check.meters, terrain: "UNKNOWN" }],
					null,
					null
				);
				const id = createHash("sha256").update(JSON.stringify(route.ids)).digest("hex");
				if (items.some((item) => item.id === id)) continue;
				items.push({
					id,
					name: (
						route.name ||
						(avoidFor
							? query
							: [
									g.landmarks.get(route.ids[0]),
									g.landmarks.get(route.ids[route.ids.length - 1]),
								].join(" – "))
					).slice(0, 140),
					geometry,
					source: "OSM",
					lengthMeters: check.meters,
					expectedDurationMinutes: duration.estimatedMinutes,
					access: check.effect || "UNKNOWN",
					eligible: !check.effect,
					reason: check.reason,
					alternative: !!avoidFor || route === alt,
					structure: route.structure,
					ways: route.ways,
					trailhead: route.ids[0],
					destination: route.ids[route.ids.length - 1],
				});
			}
		}
		return {
			items,
			context,
			state:
				(avoidFor && !items.length) || missing
					? "NO_VALID_ALTERNATIVE"
					: items.length
						? "CANDIDATES"
						: "INSUFFICIENT_ROUTE_DATA",
		};
	}
}

import type { GeoLineString } from "./entities/trekking-route.entity";
// MapTiler polyline6 rounding only. Ambiguous matches fail closed.
const edgeKey = (a: number[], b: number[]) =>
	[...a, ...b].map((x) => Math.round(x * 1e6)).join(",");
export function matchNetwork(g: ReturnType<typeof graph>, line: GeoLineString) {
	const index = new Map<string, typeof g.edges>();
	for (const e of g.edges)
		for (const edge of [e, { ...e, a: e.b, b: e.a }]) {
			const k = edgeKey(nodePosition(g, edge.a), nodePosition(g, edge.b));
			const list = index.get(k) ?? [];
			list.push(edge);
			index.set(k, list);
		}
	const ways = new Set<number>();
	let last: (typeof g.edges)[number] | undefined;
	for (let i = 1; i < line.coordinates.length; i++) {
		const rows = index.get(edgeKey(line.coordinates[i - 1], line.coordinates[i]));
		if (rows?.length !== 1) return null;
		const e = rows[0];
		if (e.structure || (last && (last.b !== e.a || last.layer !== e.layer))) return null;
		ways.add(e.way);
		last = e;
	}
	return ways.size ? [...ways] : null;
}
export const sharedTrailNetwork = new TrailNetwork();
