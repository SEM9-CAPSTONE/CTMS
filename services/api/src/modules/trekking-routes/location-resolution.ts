import { createHash } from "node:crypto";
import type Redis from "ioredis";

type Store = Pick<Redis, "get" | "set" | "eval">;
type Context = { id?: string; text?: string; country_code?: string; short_code?: string };
export type LocationFeature = {
	id: string;
	text: string;
	place_name: string;
	center: number[];
	bbox?: number[];
	context: Context[];
	properties: { aliases: string[]; categories?: string[] };
	place_type: string[];
	relevance: number;
	provider: "MAPTILER" | "NOMINATIM";
	sourceUrl?: string;
	regionalMatch?: boolean;
};
type Options = {
	center?: number[];
	bbox?: number[];
	landmarkOnly?: boolean;
	roadOnly?: boolean;
	allowWebHints?: boolean;
	allowNominatim?: boolean;
	regionalOnly?: boolean;
	nationalParks?: boolean;
};
type Result = { provider: string; features: LocationFeature[] };
type ItineraryReference = {
	name: string;
	role: "ORIGIN" | "DESTINATION" | "LANDMARK";
	sourceUrl: string;
	evidenceId: string;
	itineraryId?: string;
	sequence?: number;
};
type ItineraryReport = {
	status: string;
	references: ItineraryReference[];
	sources: { sourceUrl: string; sourceDomain?: string }[];
};
type WebHintReport = { names: string[] };

const fold = (value: string) =>
	value
		.normalize("NFD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replace(/đ/g, "d")
		.replace(/[^a-z0-9]+/g, " ")
		.trim();
const str = (value: unknown): value is string =>
	typeof value === "string" && value.trim().length > 0 && value.length <= 300;
const vn = (p: unknown): p is [number, number] =>
	Array.isArray(p) &&
	p.length === 2 &&
	p.every(Number.isFinite) &&
	p[0] >= 102 &&
	p[0] <= 110 &&
	p[1] >= 8 &&
	p[1] <= 24;
const bounds = (value: unknown): value is number[] =>
	Array.isArray(value) &&
	value.length === 4 &&
	vn(value.slice(0, 2)) &&
	vn(value.slice(2, 4)) &&
	value[0] < value[2] &&
	value[1] < value[3];
const inside = (p: number[], b: number[]) =>
	p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3];
const aliasList = (raw: unknown): string[] =>
	Array.isArray(raw) ? [...new Set(raw.filter(str))].slice(0, 10) : [];
const names = (f: LocationFeature) => [f.text, ...f.properties.aliases].map(fold).filter(Boolean);
const featureName = (name: string) =>
	name.replace(
		/^(?:dinh|nui|thac|vuon quoc gia|khu bao ton thien nhien|mount|peak|national park|waterfall) /,
		""
	);
function featureIdentity(name: string): { kind: string; name: string } | undefined {
	const kinds = [
		{ kind: "PEAK", prefix: /^(?:dinh|peak) /, suffix: / peak$/ },
		{ kind: "MOUNTAIN", prefix: /^(?:nui|mount|mountain) /, suffix: / mountain$/ },
		{ kind: "WATERFALL", prefix: /^(?:thac|waterfall) /, suffix: / waterfall$/ },
		{ kind: "PARK", prefix: /^(?:vuon quoc gia|national park) /, suffix: / national park$/ },
	];
	for (const { kind, prefix, suffix } of kinds)
		if (prefix.test(name) || suffix.test(name))
			return { kind, name: name.replace(prefix, "").replace(suffix, "") };
}
function hasName(f: LocationFeature, text: string): boolean {
	const q = fold(text);
	const queryName = fold(text.split(",")[0]);
	const address = fold(f.place_name);
	const queryIdentity = featureIdentity(queryName);
	const categoryMatches =
		queryIdentity &&
		(f.properties.categories ?? []).some((category) => {
			const kinds: Record<string, string[]> = {
				PEAK: ["peak", "mountain peak", "summit"],
				MOUNTAIN: ["mountain", "peak", "summit"],
				WATERFALL: ["waterfall"],
				PARK: ["national park"],
			};
			return kinds[queryIdentity.kind]?.includes(fold(category));
		});
	const exact = names(f).some((name) => {
		const identity = featureIdentity(name);
		return (
			name === q ||
			name === queryName ||
			featureName(name) === queryName ||
			identity?.name === queryName ||
			(!!categoryMatches && name === queryIdentity?.name) ||
			(!!identity &&
				!!queryIdentity &&
				identity.kind === queryIdentity.kind &&
				identity.name === queryIdentity.name) ||
			(q.startsWith(`${name} `) && ` ${address} `.includes(` ${q.slice(name.length + 1)} `))
		);
	});
	if (!exact) return false;
	// A geographic qualifier must also be supported by the returned address.
	const qualifiers = text.split(",").slice(1).map(fold).filter(Boolean);
	return qualifiers.every((part) => ` ${address} `.includes(` ${part} `));
}
function deduplicate(features: LocationFeature[]) {
	const unique: LocationFeature[] = [];
	for (const feature of features) {
		const same = unique.some(
			(prior) =>
				(prior.id === feature.id && prior.provider === feature.provider) ||
				(prior.place_type.some((t) => feature.place_type.includes(t)) &&
					names(prior).some((n) => names(feature).includes(n)) &&
					Math.hypot(prior.center[0] - feature.center[0], prior.center[1] - feature.center[1]) <
						0.0006)
		);
		if (!same) unique.push(feature);
	}
	return unique.slice(0, 8);
}
const local = new Map<string, { value: unknown; until: number }>();
const pending = new Map<string, Promise<unknown>>();
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
async function cached<T>(
	key: string,
	ttl: number,
	store: Store | undefined,
	work: () => Promise<T>
): Promise<T> {
	const prior = local.get(key);
	if (prior && prior.until > Date.now()) return prior.value as T;
	const flight = pending.get(key);
	if (flight) return flight as Promise<T>;
	const task = (async () => {
		const stored = await store?.get(key).catch(() => null);
		if (stored)
			try {
				return JSON.parse(stored) as T;
			} catch {
				/* refresh corrupt cache */
			}
		const value = await work();
		const result = value as { provider?: string; status?: string };
		if (
			(result.provider && !["AVAILABLE", "EMPTY"].includes(result.provider)) ||
			(result.status && !["AVAILABLE", "LINKS_ONLY", "EMPTY"].includes(result.status))
		)
			return value;
		if (local.size >= 1000) local.delete(local.keys().next().value ?? "");
		local.set(key, { value, until: Date.now() + ttl * 1000 });
		await store?.set(key, JSON.stringify(value), "EX", ttl).catch(() => null);
		return value;
	})().finally(() => pending.delete(key));
	pending.set(key, task);
	return task;
}

const geographicTypes = new Set([
	"poi",
	"major_landform",
	"minor_landform",
	"water_feature",
	"road",
	"street",
]);
function restrict(f: LocationFeature, text: string, options: Options) {
	if (options.nationalParks)
		return (f.properties.categories ?? []).some((category) => fold(category) === "national park");
	if (options.regionalOnly) {
		const [target, ...qualifiers] = text.split(",").map(fold);
		const address = ` ${fold(f.place_name)} `;
		const area = /^(?:rung dac dung|khu bao ton(?: thien nhien)?|vuon quoc gia|ban dao) /;
		const administration = /^(?:phuong|xa|thi tran|quan|huyen) /;
		return (
			((f.place_type.some((type) => ["major_landform", "minor_landform", "park"].includes(type)) &&
				area.test(fold(f.text)) &&
				fold(f.text).replace(area, "") === target) ||
				(f.place_type.some((type) => ["municipality", "district"].includes(type)) &&
					administration.test(fold(f.text)) &&
					fold(f.text).replace(administration, "") === target)) &&
			qualifiers.every((part) => !part || address.includes(` ${part} `))
		);
	}
	if (options.roadOnly) {
		const roadName = (value: string) =>
			fold(value)
				.replace(/^(duong|road|street) /, "")
				.replace(/ (road|street)$/, "");
		return (
			f.place_type.some((t) => t === "road" || t === "street") &&
			names(f).some((name) => roadName(name) === roadName(text)) &&
			(!options.bbox || !bounds(options.bbox) || inside(f.center, options.bbox))
		);
	}
	const specific =
		/^(?:dinh|thac|peak|waterfall|trailhead|viewpoint) /.test(fold(text)) ||
		["PEAK", "WATERFALL"].includes(featureIdentity(fold(text.split(",")[0]))?.kind ?? "");
	return (
		hasName(f, text) &&
		(!(specific || options.landmarkOnly) || f.place_type.some((t) => geographicTypes.has(t))) &&
		(!options.bbox || !bounds(options.bbox) || inside(f.center, options.bbox))
	);
}
let maptilerCooldown = 0;
async function maptiler(
	text: string,
	options: Options,
	store?: Store,
	lookupText = text
): Promise<Result> {
	const key = process.env.MAPTILER_API_KEY;
	if (!key) return { provider: "NOT_CONFIGURED", features: [] };
	return cached(
		`planning:geocode:maptiler:v3:${hash([text, lookupText, options.center, options.bbox, options.landmarkOnly, options.roadOnly, ...(options.regionalOnly ? ["regional"] : []), ...(options.nationalParks ? ["nationalParks"] : [])])}`,
		300,
		store,
		async () => {
			if (Date.now() < maptilerCooldown) return { provider: "RATE_LIMITED", features: [] };
			try {
				const url = new URL(
					`https://api.maptiler.com/geocoding/${encodeURIComponent(lookupText)}.json`
				);
				url.search = new URLSearchParams({
					key,
					country: "vn",
					language: "vi,en",
					limit: "8",
					...(bounds(options.bbox) ? { bbox: options.bbox.join(",") } : {}),
					...(vn(options.center) ? { proximity: options.center.join(",") } : {}),
					...(options.landmarkOnly
						? { types: "poi,major_landform,minor_landform,water_feature" }
						: {}),
				}).toString();
				const response = await fetch(url, { signal: AbortSignal.timeout(3500), redirect: "error" });
				if (response.status === 429) {
					const wait = response.headers.get("retry-after") ?? "60";
					maptilerCooldown = Math.max(
						Date.now() + 1000,
						/^\d+$/.test(wait)
							? Date.now() + Number(wait) * 1000
							: Date.parse(wait) || Date.now() + 60000
					);
					return { provider: "RATE_LIMITED", features: [] };
				}
				if (!response.ok) return { provider: "PROVIDER_UNAVAILABLE", features: [] };
				const data = await response.json().catch(() => null);
				if (!Array.isArray(data?.features)) return { provider: "INVALID_RESPONSE", features: [] };
				const features: LocationFeature[] = [];
				for (const row of data.features.slice(0, 8)) {
					if (
						!str(row?.id) ||
						!str(row.place_name) ||
						!vn(row.center) ||
						!Number.isFinite(row.relevance) ||
						row.relevance < 0.8 ||
						!Array.isArray(row.context) ||
						!row.context.some(
							(c: Context) => String(c?.country_code || c?.short_code).toLowerCase() === "vn"
						)
					)
						continue;
					const feature: LocationFeature = {
						id: row.id,
						text: str(row.text) ? row.text : row.place_name.split(",")[0].trim(),
						place_name: row.place_name,
						center: row.center,
						context: row.context
							.filter((c: Context) => c && (str(c.id) || str(c.country_code) || str(c.short_code)))
							.slice(0, 12),
						properties: {
							aliases: aliasList(row.properties?.aliases),
							categories: aliasList(row.properties?.categories),
						},
						place_type: aliasList(row.place_type),
						relevance: row.relevance,
						provider: "MAPTILER",
						sourceUrl: "https://www.maptiler.com/",
					};
					if (bounds(row.bbox) && inside(feature.center, row.bbox)) feature.bbox = row.bbox;
					if (restrict(feature, text, options)) features.push(feature);
				}
				return {
					provider: features.length ? "AVAILABLE" : "EMPTY",
					features: deduplicate(features),
				};
			} catch {
				return { provider: "PROVIDER_UNAVAILABLE", features: [] };
			}
		}
	);
}

// The public OSM service must not be used for keystroke autocomplete, bulk queries,
// or anonymous requests. Explicit search only, operator-supplied contact, shared lease.
let nominatimCooldown = 0;
const nominatimCacheKey = (base: string, text: string, options: Options) =>
	`planning:geocode:nominatim:v4:${hash([base, fold(text), options.center, options.bbox, options.landmarkOnly, options.roadOnly])}`;

async function readNominatimCache(
	text: string,
	options: Options,
	store?: Store
): Promise<Result | undefined> {
	const base = process.env.ROUTE_NOMINATIM_URL?.trim() || "https://nominatim.openstreetmap.org";
	const keys = [nominatimCacheKey(base, text, options)];
	if (!options.center && !options.bbox && !options.landmarkOnly && !options.roadOnly) {
		// Reuse already resolved explicit searches from the previous cache version.
		keys.push(
			`planning:geocode:nominatim:v3:${hash([base, text, { allowNominatim: true, allowWebHints: true }])}`
		);
	}
	for (const key of keys) {
		try {
			const prior = local.get(key);
			const raw = prior && prior.until > Date.now() ? prior.value : undefined;
			const saved = (raw ?? JSON.parse((await store?.get(key)) ?? "null")) as Result | null;
			const features = Array.isArray(saved?.features)
				? saved.features.filter(
						(f) => f.provider === "NOMINATIM" && vn(f.center) && restrict(f, text, options)
					)
				: [];
			if (features.length) return { provider: "AVAILABLE", features: deduplicate(features) };
		} catch {
			/* Ignore invalid or unavailable cache data. */
		}
	}
}
async function nominatim(text: string, options: Options, store?: Store): Promise<Result> {
	const contact = process.env.ROUTE_NOMINATIM_CONTACT?.trim();
	const base = process.env.ROUTE_NOMINATIM_URL?.trim() || "https://nominatim.openstreetmap.org";
	if (!contact || !store) return { provider: "NOT_CONFIGURED", features: [] };
	return cached(nominatimCacheKey(base, text, options), 86400, store, async () => {
		try {
			if (Date.now() < nominatimCooldown) return { provider: "RATE_LIMITED", features: [] };
			const lease = await store.eval(
				"if redis.call('exists',KEYS[1])==1 then return 0 end redis.call('psetex',KEYS[1],1100,'1'); return 1",
				1,
				`planning:nominatim:rate:${hash(base)}`
			);
			if (Number(lease) !== 1) return { provider: "RATE_LIMITED", features: [] };
			nominatimCooldown = Date.now() + 1100;
			const url = new URL(`${base.replace(/\/+$/, "")}/search`);
			if (url.protocol !== "https:" || url.username || url.password)
				return { provider: "NOT_CONFIGURED", features: [] };
			url.search = new URLSearchParams({
				q: text,
				format: "jsonv2",
				countrycodes: "vn",
				addressdetails: "1",
				namedetails: "1",
				limit: "8",
				...(bounds(options.bbox)
					? {
							viewbox: [options.bbox[0], options.bbox[3], options.bbox[2], options.bbox[1]].join(
								","
							),
							bounded: "1",
						}
					: {}),
			}).toString();
			const response = await fetch(url, {
				headers: {
					"User-Agent": `CTMS-RoutePlanning/1.0 (${contact})`,
					"Accept-Language": "vi,en",
				},
				signal: AbortSignal.timeout(3500),
				redirect: "error",
			});
			if (response.status === 429) {
				nominatimCooldown = Date.now() + 60000;
				await store.eval(
					"redis.call('psetex',KEYS[1],60000,'1');return 1",
					1,
					`planning:nominatim:rate:${hash(base)}`
				);
				return { provider: "RATE_LIMITED", features: [] };
			}
			if (!response.ok) return { provider: "PROVIDER_UNAVAILABLE", features: [] };
			const rows = await response.json();
			if (!Array.isArray(rows)) return { provider: "INVALID_RESPONSE", features: [] };
			const features: LocationFeature[] = [];
			for (const row of rows.slice(0, 8)) {
				if (
					!str(row?.display_name) ||
					row.address?.country_code !== "vn" ||
					!["node", "way", "relation"].includes(row.osm_type) ||
					!Number.isSafeInteger(row.osm_id) ||
					row.osm_id <= 0
				)
					continue;
				const center = [Number(row.lon), Number(row.lat)];
				if (!str(row.lon) || !str(row.lat) || !vn(center)) continue;
				const mainName = str(row.namedetails?.["name:vi"])
					? row.namedetails["name:vi"]
					: str(row.namedetails?.name)
						? row.namedetails.name
						: row.name;
				if (!str(mainName)) continue;
				const type = String(row.type || "");
				const category = String(row.category || row.class || "");
				const admin =
					category === "boundary" ||
					[
						"city",
						"town",
						"village",
						"hamlet",
						"suburb",
						"county",
						"state",
						"region",
						"municipality",
						"administrative",
						"country",
					].includes(type);
				const specific =
					(["natural", "tourism", "historic", "leisure", "man_made", "amenity", "highway"].includes(
						category
					) ||
						["peak", "waterfall", "viewpoint", "trailhead"].includes(type)) &&
					!admin;
				const context: Context[] = [
					{ id: "country.vn", text: "Việt Nam", country_code: "vn", short_code: "vn" },
				];
				const region =
					row.address.state ?? row.address.province ?? row.address.region ?? row.address.city;
				const district = row.address.city_district ?? row.address.county ?? row.address.district;
				if (str(region)) context.push({ id: "region.osm", text: region });
				if (str(district) && district !== region)
					context.push({ id: "district.osm", text: district });
				const aliases = Object.entries(row.namedetails || {})
					.filter(([k]) =>
						/^(name(:vi|:en)?|alt_name(:vi|:en)?|official_name(:vi|:en)?|short_name)$/.test(k)
					)
					.flatMap(([, v]) => (str(v) ? v.split(";").map((x) => x.trim()) : []));
				const feature: LocationFeature = {
					id: `osm.${row.osm_type}.${row.osm_id}`,
					text: mainName,
					place_name: row.display_name,
					center,
					context,
					properties: { aliases: aliasList(aliases) },
					place_type: [
						specific
							? category === "highway" && !(type === "trailhead" && row.osm_type === "node")
								? "road"
								: "poi"
							: admin
								? "district"
								: "place",
					],
					relevance: 1,
					provider: "NOMINATIM",
					sourceUrl: `https://www.openstreetmap.org/${row.osm_type}/${row.osm_id}`,
				};
				if (Array.isArray(row.boundingbox) && row.boundingbox.length === 4) {
					const [s, n, w, e] = row.boundingbox.map(Number);
					const bbox = [w, s, e, n];
					if (bounds(bbox) && inside(center, bbox)) feature.bbox = bbox;
				}
				if (restrict(feature, text, options)) features.push(feature);
			}
			return {
				provider: features.length ? "AVAILABLE" : "EMPTY",
				features: deduplicate(features),
			};
		} catch {
			return { provider: "PROVIDER_UNAVAILABLE", features: [] };
		}
	});
}

export async function internal<T>(path: string, body: unknown, fallback: T): Promise<T> {
	const token = process.env.AI_SURVIVAL_SERVICE_TOKEN?.trim();
	if (!token) return fallback;
	try {
		const base = (process.env.AI_SERVICE_URL ?? "http://localhost:8000").replace(/\/+$/, "");
		const res = await fetch(`${base}${path}`, {
			method: "POST",
			headers: { "Content-Type": "application/json", "x-ctms-survival-token": token },
			body: JSON.stringify(body),
			signal: AbortSignal.timeout(12000),
			redirect: "error",
		});
		return res.ok ? ((await res.json()) as T) : fallback;
	} catch {
		return fallback;
	}
}

export async function resolveLocationFeatures(
	text: string,
	store?: Store,
	options: Options = {}
): Promise<Result> {
	if (options.nationalParks) return maptiler("Vườn quốc gia", options, store);
	const primary = await maptiler(text, options, store);
	if (primary.features.length) return primary;
	// Public Nominatim is not an autocomplete service. Previously resolved
	// results are safe to reuse without issuing another public provider request.
	const cachedLocation = await readNominatimCache(text, options, store);
	if (cachedLocation) return cachedLocation;
	if ((options.allowWebHints === true || options.roadOnly) && primary.provider === "EMPTY") {
		const [name, ...qualifiers] = text.split(",");
		const identity = featureIdentity(fold(name));
		const kind =
			identity &&
			(
				{
					PEAK: "Peak",
					MOUNTAIN: "Mountain",
					WATERFALL: "Waterfall",
					PARK: "National Park",
				} as Record<string, string>
			)[identity.kind];
		const variants = [
			kind && identity ? `${identity.name} ${kind}` : "",
			options.roadOnly ? fold(name).replace(/^(duong|road|street) /, "") : fold(name),
		].filter((value) => value && value !== name.trim());
		for (const variant of [...new Set(variants)].slice(0, 2)) {
			const lookup = [variant, ...qualifiers].join(",");
			const result = await maptiler(text, options, store, lookup);
			if (result.features.length) return result;
			if (result.provider !== "EMPTY") break;
		}
	}
	const secondary =
		options.allowNominatim !== true
			? { provider: "NOT_CONFIGURED", features: [] }
			: await nominatim(text, options, store);
	if (secondary.features.length) return secondary;
	if (
		options.allowWebHints &&
		!options.landmarkOnly &&
		!options.roadOnly &&
		primary.provider === "EMPTY" &&
		/^bán đảo\s+/iu.test(text)
	) {
		const areaQuery = text.replace(/^bán đảo\s+/iu, "");
		const related = await maptiler(areaQuery, { ...options, regionalOnly: true }, store);
		if (related.features.length) {
			return {
				...related,
				features: related.features.map((feature) => ({ ...feature, regionalMatch: true })),
			};
		}
	}
	// Source-backed name hints must be resolved again by a geocoder. They never supply coordinates.
	if (options.allowWebHints === true) {
		const hints = await cached(`planning:geocode:hints:v1:${hash(text)}`, 300, store, () =>
			internal<WebHintReport>("/route-location-hints", { query: text }, { names: [] })
		);
		for (const name of (Array.isArray(hints?.names) ? hints.names : [])
			.filter(str)
			.filter((n) => fold(n) !== fold(text))
			.slice(0, 2)) {
			const resolved = await maptiler(name, options, store);
			if (resolved.features.length) return resolved;
		}
	}
	return {
		provider: [primary.provider, secondary.provider].includes("EMPTY") ? "EMPTY" : primary.provider,
		features: [],
	};
}

export async function discoverItineraryReferences(
	label: string,
	store?: Store
): Promise<ItineraryReport> {
	const unavailable = { status: "UNAVAILABLE", references: [], sources: [] };
	return cached(`planning:itinerary:v3:${hash(label)}`, 300, store, async () => {
		const report = await internal<ItineraryReport>(
			"/route-itinerary-discovery",
			{ query: label },
			unavailable
		);
		return Array.isArray(report?.references) && Array.isArray(report?.sources)
			? report
			: unavailable;
	});
}
