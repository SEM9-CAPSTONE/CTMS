// Run from CTMS root with node --env-file=.env. Never print provider bodies or secrets.
const env = process.env,
	dns = require("node:dns").promises;
const api = require("node:module").createRequire(process.cwd() + "/services/api/package.json");
const fs = require("node:fs");
const batchMode = require.main === module && process.argv.includes("--batch");
const output =
	require.main === module &&
	(batchMode
		? require("node:path").join(require("node:os").tmpdir(), "ctms-trek-" + Date.now() + ".jsonl")
		: process.argv[2]);
let throttle, activeFixture;
if (output) fs.writeFileSync(output, "", { flag: "wx" });
const log = (x) => {
	if (batchMode && x.status === 429) throttle = x.retryAfterSeconds || 120;
	const s = JSON.stringify({ at: new Date(), fixture: activeFixture, ...x }) + "\n";
	if (output) fs.appendFileSync(output, s, "utf8");
	if (!batchMode || x.id === "batchSummary") process.stdout.write(s, "utf8");
};
api("ts-node").register({
	transpileOnly: true,
	skipProject: true,
	compilerOptions: {
		module: "CommonJS",
		moduleResolution: "Node",
		target: "ES2022",
		experimentalDecorators: true,
	},
});
const { vndmsEvent } = api("./src/modules/route-safety/vndms-event.ts");
let adapter;
async function loadEditor() {
	const web = require("node:module").createRequire(process.cwd() + "/apps/web/package.json");
	const { createServer } = await import(
		require("node:url").pathToFileURL(
			require("node:path").join(
				require("node:path").dirname(web.resolve("vite/package.json")),
				"dist/node/index.js"
			)
		).href
	);
	const server = await createServer({
		root: "apps/web",
		configFile: false,
		envFile: false,
		server: { middlewareMode: true, hmr: false, watch: null },
		optimizeDeps: { noDiscovery: true },
		plugins: [
			{
				name: "diagnostic-export",
				enforce: "pre",
				transform(code, id) {
					if (id.endsWith("/route-directions.service.ts"))
						return code + "\nexport { normalizeDirections }";
				},
			},
		],
	});
	try {
		adapter = await server.ssrLoadModule(
			"/src/features/trekking-routes/services/route-directions.service.ts"
		);
		return adapter;
	} finally {
		await server.close();
	}
}
const keys = (x) =>
	x && typeof x === "object" && !Array.isArray(x)
		? Object.keys(x)
				.filter((k) => /^[a-zA-Z_]{1,35}$/.test(k) && !/key|token|password|secret/i.test(k))
				.slice(0, 30)
		: [];
function shape(j) {
	const route = j?.route ?? j?.routes?.[0],
		leg = route?.legs?.[0];
	const codes = {};
	for (const k of ["code", "status", "error"]) {
		const value = j?.[k];
		if (value != null)
			codes[k] =
				Number.isInteger(value) ||
				/^(MT_[A-Z_]+|OK|ERROR|SUCCESS|UNAUTHORIZED|FORBIDDEN|NO_ROUTE)$/i.test(value)
					? value
					: typeof value;
	}
	return {
		envelope: Array.isArray(j) ? "array" : j === null ? "null" : typeof j,
		keys: keys(j),
		codes,
		collections: keys(j).filter((k) => Array.isArray(j[k])),
		routeKeys: keys(route),
		legCount: route?.legs?.length,
		legKeys: keys(leg),
		geometry: Array.isArray(leg?.geometry) ? "positions" : typeof leg?.geometry,
	};
}
function events(j) {
	if (!Array.isArray(j) || j.length > 20000) return;
	const invalid = {},
		rows = [],
		now = new Date().toISOString();
	for (const r of j) {
		let candidate;
		try {
			candidate = vndmsEvent(r, now, v + "/EventDisaster/Searching");
		} catch {}
		if (candidate) {
			rows.push(candidate);
			continue;
		}
		const fields = [
			!Number.isSafeInteger(r?.id) && "id",
			!point([r?.lon, r?.lat]) && "coordinates",
			typeof r?.da_ketthuc !== "boolean" && "da_ketthuc",
			!(typeof r?.name_vn === "string" && r.name_vn.trim()) && "name_vn",
			!r?.time_start && "time_start",
		].filter(Boolean);
		for (const k of fields.length ? fields : ["timeOrGeometry"]) invalid[k] = (invalid[k] || 0) + 1;
	}
	return {
		rowKeys: keys(j[0]),
		rows: j.length,
		accepted: rows.length,
		rejected: j.length - rows.length,
		invalid,
		active: rows.filter((r) => r.lifecycleStatus === "ACTIVE").length,
		latest: rows
			.map((r) => r.updatedAt)
			.sort()
			.at(-1),
		coverage: !j.length
			? "EMPTY"
			: !rows.length
				? "INVALID_RESPONSE"
				: rows.length < j.length
					? "PARTIAL"
					: "PARSED",
		result:
			j.length && !rows.length
				? "FAILED"
				: rows.length < j.length
					? "PARTIALLY_VERIFIED"
					: "LIVE_VERIFIED",
		schema: rows.length === j.length,
	};
}
const split = (q) => q.split(/\s+[–—-]\s+/u).map((s) => s.trim());
const fold = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/[đĐ]/g, "d").toLowerCase();
function select(q, features) {
	const exact = q.normalize("NFC").toLowerCase() !== fold(q);
	const words = (s) =>
		(exact ? s.normalize("NFC").toLowerCase() : fold(s)).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
	const matches = new Map();
	for (const f of features) {
		const context = [f, ...(Array.isArray(f.context) ? f.context : [])];
		if (!context.some((c) => String(c.country_code || c.short_code).toLowerCase() === "vn"))
			continue;
		if (
			!words(q) ||
			!(" " + words(f.place_name.split(",")[0]) + " ").includes(" " + words(q) + " ") ||
			!(f.relevance >= 0.8)
		)
			continue;
		matches.set(f.id || JSON.stringify([fold(f.place_name), f.center]), f);
	}
	return [...matches.values()];
}
const hosts = [
	"api.maptiler.com",
	"generativelanguage.googleapis.com",
	"vndms.gov.vn",
	"luquetsatlo.nchmf.gov.vn",
	"geosllq.vndss.com",
	"overpass.private.coffee",
	"api.openstreetmap.org",
];
const [mt, g, v, n, w, o, m] = hosts.map((h) => "https://" + h);
const down = new Set();
let db;
const reason = (e) =>
	String(e.cause?.code || e.code || e.name)
		.replace(/[^A-Za-z0-9_]/g, "")
		.slice(0, 35);
async function request(id, url, opts = {}, check) {
	const u = new URL(url),
		t = Date.now(),
		event = {
			id,
			request: (opts.method || "GET") + " " + u.origin + u.pathname,
			params: opts.summary,
			status: null,
		};
	if (down.has(u.hostname)) {
		log({ ...event, result: "BLOCKED", reason: "DNS previously failed" });
		return;
	}
	try {
		const res = await fetch(url, {
			...opts,
			signal: AbortSignal.timeout(16000),
			redirect: "manual",
		});
		event.status = res.status;
		event.contentType = res.headers.get("content-type")?.split(";")[0];
		const raw = await res.text();
		event.html = /^\s*<(?:!doctype|html|head|body|form)/i.test(raw);
		let j;
		try {
			j = JSON.parse(raw);
			event.shape = shape(j);
		} catch {}
		if (!res.ok) {
			if (res.status === 429) {
				const value = res.headers.get("retry-after");
				const delay =
					value && /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
				event.retryAfterSeconds =
					Number.isFinite(delay) && delay > 0 ? Math.ceil(delay / 1000) : 120;
				event.delaySource = Number.isFinite(delay) && delay > 0 ? "provider" : "suggested";
			}
			if (id === "excludedOrigin" && res.status === 400 && j?.code === "MT_PATH_NOT_FOUND") {
				log({ ...event, ms: Date.now() - t, result: "LIVE_VERIFIED", reason: "EXPECTED_NO_PATH" });
				return;
			}
			log({
				...event,
				ms: Date.now() - t,
				result: "FAILED",
				reason:
					res.status === 429
						? "RATE_LIMITED"
						: [401, 403].includes(res.status)
							? "AUTH_OR_POLICY"
							: "HTTP",
			});
			return;
		}
		if (j === undefined) throw new SyntaxError();
		const fields = check(j);
		if (!fields) throw new SyntaxError();
		log({ ...event, ms: Date.now() - t, result: "LIVE_VERIFIED", schema: true, ...fields });
		return j;
	} catch (e) {
		log({
			...event,
			ms: Date.now() - t,
			result: event.status ? "FAILED" : "BLOCKED",
			reason: event.html
				? "HTML_RESPONSE"
				: e instanceof SyntaxError
					? "INVALID_RESPONSE"
					: e.constructor.name === "RouteDirectionsError"
						? "INVALID_ROUTE"
						: reason(e),
		});
	}
}
async function local() {
	for (const k of ["DATABASE_URL", "REDIS_URL"]) {
		if (
			k === "REDIS_URL" &&
			(batchMode || process.argv.includes("--routing-only") || process.argv.includes("--trek"))
		)
			continue;
		let t = Date.now(),
			client;
		try {
			if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(env[k]).hostname)) throw Error();
			if (k === "DATABASE_URL") {
				client = new (api("pg").Client)({
					connectionString: env[k],
					connectionTimeoutMillis: 3000,
					statement_timeout: 30000,
				});
				client.on("error", () => {});
				await client.connect();
				await client.query("BEGIN READ ONLY");
				const { rows } = await client.query(
					"SELECT postgis_version() version, ST_Intersects('LINESTRING(0 0,2 2)'::geometry,'POINT(1 1)'::geometry) hit"
				);
				log({
					id: k,
					ms: Date.now() - t,
					...rows[0],
					result: rows[0].hit ? "LIVE_VERIFIED" : "FAILED",
				});
				db = client;
			} else {
				client = new (api("ioredis"))(env[k], {
					retryStrategy: () => null,
					connectTimeout: 3000,
					commandTimeout: 4000,
					lazyConnect: true,
				});
				let cause;
				client.on("error", (e) => {
					cause = e;
				});
				await client.connect().catch((e) => {
					throw cause || e;
				});
				const key = "ctms:phase01:" + require("node:crypto").randomUUID();
				const wins = (
					await Promise.all(
						Array.from({ length: 8 }, () => client.set(key, "probe", "EX", 15, "NX"))
					)
				).filter(Boolean).length;
				const hit = (await client.get(key)) === "probe";
				log({
					id: k,
					ms: Date.now() - t,
					wins,
					hit,
					result: wins === 1 && hit ? "LIVE_VERIFIED" : "FAILED",
				});
			}
		} catch (e) {
			log({ id: k, result: "BLOCKED", reason: reason(e), ms: Date.now() - t });
		} finally {
			if (k === "REDIS_URL") client?.disconnect();
			else if (client && !db) await client.end();
		}
	}
}
const point = (p) =>
	Array.isArray(p) &&
	p.length === 2 &&
	p.every(Number.isFinite) &&
	Math.abs(p[0]) <= 180 &&
	Math.abs(p[1]) <= 90;
const line = (coordinates) => ({ type: "LineString", coordinates });
async function directions(id, a, b, avoidLocations) {
	const body = {
		profile: "pedestrian",
		locations: [a, b].map(([lon, lat]) => ({ lon, lat, waypoint: true })),
		avoidLocations,
	};
	let coords;
	const j = await request(
		id,
		mt + "/routing/v1/directions?key=" + encodeURIComponent(env.MAPTILER_API_KEY),
		{
			method: "POST",
			summary: body,
			body: JSON.stringify(body),
			headers: { "Content-Type": "application/json" },
		},
		(r) => {
			coords = adapter.normalizeDirections(
				r,
				[a, b],
				adapter.DEFAULT_SNAP_LIMIT_METERS
			).coordinates;
			return (
				coords.length > 1 &&
				coords.every(point) && { vertices: coords.length, first: coords[0], last: coords.at(-1) }
			);
		}
	);
	return j && coords;
}
async function paths(id, lon, lat, radius, urban = false) {
	const filter = urban
		? "footway|pedestrian|path|living_street|residential"
		: "path|footway|track|steps";
	const data =
		"[out:json][timeout:12];way(around:" +
		radius +
		"," +
		lat +
		"," +
		lon +
		')[highway~"^(' +
		filter +
		')$"];out geom 500;';
	const around = "(around:" + radius + "," + lat + "," + lon + ")";
	const extras = await request(
		id + "-context",
		o +
			"/api/interpreter?data=" +
			encodeURIComponent(
				"[out:json][timeout:12];(node" +
					around +
					"[barrier];node" +
					around +
					"[information=trailhead];rel" +
					around +
					"[route=hiking];);out body 500;"
			),
		{ summary: { radius, lat, lon, layers: ["barrier", "trailhead", "hiking"] } },
		(r) =>
			!r.remark &&
			Array.isArray(r.elements) && {
				barriers: r.elements.filter((e) => e.tags?.barrier).length,
				relations: r.elements.filter((e) => e.tags?.route === "hiking").length,
				trailheads: r.elements.filter((e) => e.tags?.information === "trailhead").length,
			}
	);
	if (!extras || extras.elements.length >= 500) return;
	const blocked = new Set(
		extras.elements.filter((e) => e.type === "node" && e.tags?.barrier).map((e) => e.id)
	);
	const j = await request(
		id,
		o + "/api/interpreter?data=" + encodeURIComponent(data),
		{ summary: data },
		(r) =>
			!r.remark &&
			Array.isArray(r.elements) &&
			r.elements.every(
				(e) =>
					e.type === "way" &&
					e.nodes?.length >= 2 &&
					e.nodes.length === e.geometry?.length &&
					e.geometry.every((p) => point([p.lon, p.lat]))
			) && {
				ways: r.elements.length,
				truncatedPossible: r.elements.length === 500,
				asOf: r.osm3s?.timestamp_osm_base,
			}
	);
	if (!j) return;
	return buildGraph(id, j.elements, blocked);
}
function buildGraph(id, ways, blocked) {
	const graph = new Map(),
		edges = [];
	for (const way of ways) {
		const tags = way.tags || {};
		if (
			!["yes", "designated", "permissive", undefined].includes(tags.access) ||
			!["yes", "designated", "permissive", undefined].includes(tags.foot) ||
			tags["foot:conditional"] ||
			tags["access:conditional"] ||
			tags["oneway:foot"]
		)
			continue;
		way.nodes.forEach((key, i) => {
			if (!graph.has(key)) graph.set(key, new Set());
			if (i) {
				const prev = way.nodes[i - 1];
				if (blocked.has(prev) || blocked.has(key)) return;
				graph.get(prev).add(key);
				graph.get(key).add(prev);
				edges.push({
					u: prev,
					v: key,
					g: line(way.geometry.slice(i - 1, i + 1).map((p) => [p.lon, p.lat])),
				});
			}
		});
	}
	const seen = new Set(),
		sizes = [];
	for (const start of graph.keys()) {
		if (seen.has(start)) continue;
		const q = [start];
		seen.add(start);
		for (const k of q)
			for (const next of graph.get(k))
				if (!seen.has(next)) {
					seen.add(next);
					q.push(next);
				}
		sizes.push(q.length);
	}
	log({
		id,
		result: "PARTIALLY_VERIFIED",
		components: sizes.length,
		largestNodes: Math.max(0, ...sizes),
		edges: edges.length,
	});
	return edges;
}
function urbanEdges(elements) {
	const nodes = new Map(elements.filter((e) => e.type === "node").map((e) => [e.id, e]));
	const blocked = new Set(
		[...nodes.values()]
			.filter(
				(e) =>
					e.tags?.barrier ||
					e.tags?.access === "private" ||
					e.tags?.foot === "no" ||
					e.tags?.access === "no"
			)
			.map((e) => e.id)
	);
	const ways = elements
		.filter(
			(e) =>
				e.type === "way" &&
				["path", "pedestrian", "living_street", "footway", "residential", "steps"].includes(
					e.tags?.highway
				) &&
				e.tags.area !== "yes" &&
				e.nodes?.length >= 2 &&
				e.nodes.every((k) => point([nodes.get(k)?.lon, nodes.get(k)?.lat]))
		)
		.map((e) => ({ ...e, geometry: e.nodes.map((k) => nodes.get(k)) }));
	return buildGraph("urbanControl", ways, blocked);
}
async function control() {
	const a = [105.851488, 21.027923],
		b = [105.854805, 21.03094];
	const base = await directions("baseline", a, b);
	if (!base || !db) return;
	const bbox = "105.847,21.024,105.859,21.035";
	const map = await request(
		"urbanMap",
		m + "/api/0.6/map.json?bbox=" + bbox,
		{ summary: { bbox } },
		(j) => Array.isArray(j.elements) && { elements: j.elements.length }
	);
	if (!map) return;
	const edges = urbanEdges(map.elements);
	if (!edges?.length) return;
	const query = async (sql, args, stage = "restrictionSQL") => {
		const start = Date.now();
		try {
			return (await db.query(sql, args)).rows[0];
		} catch (error) {
			log({
				id: stage,
				result: "FAILED",
				ms: Date.now() - start,
				sqlState: reason(error),
				reason:
					error.code === "57014"
						? /statement timeout/i.test(error.message)
							? "STATEMENT_TIMEOUT"
							: "QUERY_CANCELED"
						: "SQL_ERROR",
			});
			throw error;
		}
	};
	const { zone } = await query(
		`SELECT ST_AsGeoJSON(ST_Multi(ST_Buffer(ST_LineSubstring(ST_GeomFromGeoJSON($1::text),0.48,0.52)::geography,12)::geometry))::json zone`,
		[line(base)]
	);
	if (zone.coordinates.some((p) => p.length !== 1)) return;
	async function validate(id, coords, z) {
		const start = Date.now();
		const row = await query(
			`WITH RECURSIVE p AS (
 SELECT ST_GeomFromGeoJSON($1::text) l, ST_GeomFromGeoJSON($2::text) z,
 ST_SetSRID(ST_Point(105.851488,21.027923),4326) a, ST_SetSRID(ST_Point(105.854805,21.03094),4326) b),
 e AS MATERIALIZED (SELECT ST_GeomFromGeoJSON((value->'g')::text) g,value->>'u' u,value->>'v' v FROM jsonb_array_elements($3::jsonb)),
 classified AS MATERIALIZED (SELECT e.*,NOT ST_Intersects(g::geography,z::geography) allowed FROM e,p),
 good AS MATERIALIZED (SELECT * FROM classified WHERE allowed),
 nodes AS (SELECT u id,ST_StartPoint(g) pt FROM good UNION ALL SELECT v,ST_EndPoint(g) FROM good),
 walk(x) AS (SELECT id FROM nodes,p WHERE ST_DWithin(pt::geography,a::geography,25)
 UNION SELECT CASE WHEN x=u THEN v ELSE u END FROM walk JOIN good ON x=u OR x=v),
 metric AS MATERIALIZED (SELECT ST_Transform(l,32648) projected FROM p),
 nearby AS MATERIALIZED (SELECT ST_Transform(g,32648) edge,allowed FROM classified,metric
 WHERE ST_DWithin(ST_Transform(g,32648),projected,12)),
 masks AS MATERIALIZED (SELECT ST_Buffer(ST_Collect(edge),12) allmask,
 ST_Buffer(ST_Collect(edge) FILTER (WHERE allowed),12) openmask,count(*)::int nearby_count FROM nearby),
 gaps AS MATERIALIZED (SELECT projected,nearby_count,
 ST_Difference(projected,COALESCE(openmask,'SRID=32648;POLYGON EMPTY'::geometry)) gap,
 ST_Difference(projected,COALESCE(allmask,'SRID=32648;POLYGON EMPTY'::geometry)) fullgap FROM metric,masks)
 SELECT nearby_count,ST_Intersects(l::geography,z::geography) hit,
 ST_DWithin(ST_StartPoint(l)::geography,a::geography,25) AND ST_DWithin(ST_EndPoint(l)::geography,b::geography,25) endpoints,
 EXISTS(SELECT 1 FROM walk JOIN nodes ON nodes.id=x WHERE ST_DWithin(pt::geography,b::geography,25)) connected,
 ST_IsEmpty(gap) covered, ST_Length(gap) AS "uncoveredMeters",
 ST_Length(projected) AS "lengthMeters", ST_Length(fullgap) AS "uncoveredBeforeClosureMeters",
 ST_AsGeoJSON(ST_Transform(ST_StartPoint(ST_GeometryN(ST_CollectionExtract(gap,2),1)),4326))::json AS "firstGap"
 FROM p CROSS JOIN gaps`,
			[line(coords), z, JSON.stringify(edges)],
			id
		);
		const pass =
			row.endpoints &&
			row.connected &&
			(id === "baselineSQL" ? row.hit : id === "alternativeSQL" && !row.hit);
		log({
			id,
			ms: Date.now() - start,
			...row,
			spatialControl: pass,
			result: pass ? "PARTIALLY_VERIFIED" : "FAILED",
		});
		return row;
	}
	const pre = await validate("baselineSQL", base, zone);
	if (!pre.hit || !pre.endpoints || !pre.connected) return;
	const alt = await directions("avoid", a, b, zone);
	if (alt) await validate("alternativeSQL", alt, zone);
	// Impossible endpoint control. A solid exclusion contains the requested origin.
	const { ring } = await query(
		`WITH p AS (SELECT ST_Transform(ST_SetSRID(ST_Point(105.851488,21.027923),4326),3857) g)
 SELECT ST_AsGeoJSON(ST_Transform(ST_Collect(ST_MakeEnvelope(ST_X(g)+x,ST_Y(g)+y,ST_X(g)+xx,ST_Y(g)+yy,3857)),4326))::json ring
 FROM p,(VALUES(-100,-100,100,100)) t(x,y,xx,yy)`,
		[]
	);
	const trapped = await directions("excludedOrigin", a, b, ring);
	if (trapped) await validate("perimeterSQL", trapped, ring);
}
async function main() {
	await local();
	if (batchMode) {
		const rows = await require("./phase01-trek.cjs").batch({
			db,
			key: env.MAPTILER_API_KEY,
			log,
			loadEditor,
			directions,
			stopped: () => throttle,
			start: (name) => {
				activeFixture = name;
				console.error("Đang kiểm tra", name);
			},
			request: async (...args) => {
				if (throttle) return;
				await new Promise((resolve) => setTimeout(resolve, 1100));
				return request(...args);
			},
		});
		activeFixture = undefined;
		log({ id: "batchSummary", output, dbAvailable: !!db, retryAfterSeconds: throttle, rows });
		return;
	}
	if (process.argv.includes("--trek"))
		return require("./phase01-trek.cjs").run({
			db,
			request,
			log,
			directions,
			loadEditor,
			mapOnly: process.argv.includes("--map-api"),
			landmark: process.argv.includes("--landmark"),
			key: env.MAPTILER_API_KEY,
			fixture: process.argv[process.argv.indexOf("--trek") + 1] || "Fansipan",
		});
	if (process.argv.includes("--routing-only")) {
		if (!db || !env.MAPTILER_API_KEY)
			return log({ id: "control", result: "BLOCKED", reason: "POSTGIS_OR_KEY" });
		await loadEditor();
		return control();
	}
	for (const host of hosts) {
		const t = Date.now();
		try {
			await dns.lookup(host);
			log({ host, dns: true, ms: Date.now() - t });
		} catch (e) {
			down.add(host);
			log({ host, result: "BLOCKED", dns: reason(e), ms: Date.now() - t });
		}
	}
	if (down.size === hosts.length) {
		const t = Date.now();
		try {
			const r = await fetch(mt, { signal: AbortSignal.timeout(5000) });
			log({ https: r.status, ms: Date.now() - t });
		} catch (e) {
			log({ https: reason(e), ms: Date.now() - t });
		}
		return;
	}
	if (env.GEMINI_API_KEY)
		await request(
			"model",
			g + "/v1beta/models/" + encodeURIComponent(env.AI_SURVIVAL_MODEL),
			{ headers: { "x-goog-api-key": env.GEMINI_API_KEY } },
			(j) =>
				Array.isArray(j.supportedGenerationMethods) && { methods: j.supportedGenerationMethods }
		);
	const date =
		new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 13).replace("T", " ") + ":00:00";
	await request(
		"warnings",
		n + "/LayerMapBox/getDSCanhbaoSLLQ",
		{
			method: "POST",
			body: new URLSearchParams({ date, sogiodubao: 6 }),
			summary: { date, sogiodubao: 6 },
		},
		(j) =>
			Array.isArray(j) &&
			j.every(
				(r) =>
					r.commune_id &&
					r.thoigian &&
					r.ngay_capnhat &&
					r.sogiodubao === 6 &&
					r.nguycosatlo != null &&
					r.nguycoluquet != null
			) && { rows: j.length, sampleTime: j[0]?.thoigian }
	);
	for (const year of [+date.slice(0, 4), +date.slice(0, 4) - 1])
		await request(
			"events",
			v + "/EventDisaster/Searching?year=" + year + "&keyword=",
			{ summary: { year, keyword: "" } },
			events
		);
	const params =
		"service=WFS&version=2.0.0&request=GetFeature&typeNames=cwrs_sllq:bgmap_commune&outputFormat=application/json&srsName=CRS:84&bbox=107.83,16.18,107.86,16.21,CRS:84&count=1000";
	await request(
		"boundaries",
		w + "/geoserversllq/ows?" + params,
		{ summary: params },
		(j) =>
			Array.isArray(j.features) &&
			j.features.every((f) => ["Polygon", "MultiPolygon"].includes(f.geometry?.type)) && {
				areas: j.features.length,
			}
	);
	await request(
		"osm",
		m + "/api/0.6/map.json?bbox=107.83,16.18,107.86,16.21",
		{ summary: "107.83,16.18,107.86,16.21" },
		(j) => Array.isArray(j.elements) && { elements: j.elements.length }
	);
	if (!env.MAPTILER_API_KEY || down.has(hosts[0])) return;
	const names = [
		"Bạch Mã",
		"Tà Năng – Phan Dũng",
		"Fansipan",
		"Núi Chúa",
		"Pù Luông",
		"Bidoup – Núi Bà",
	];
	const endpoints = names.flatMap((q) => (split(q).length === 2 ? split(q) : []));
	for (const q of new Set([
		"abc",
		"xqzvjkzz",
		"Tân Phú",
		"Hồ Hoàn Kiếm",
		"2.3522,48.8566",
		...names,
		...names.map(fold),
		...endpoints,
	])) {
		const j = await request(
			q,
			mt +
				"/geocoding/" +
				encodeURIComponent(q) +
				".json?country=vn&language=vi&key=" +
				encodeURIComponent(env.MAPTILER_API_KEY),
			{ summary: "country=vn&language=vi" },
			(r) =>
				Array.isArray(r.features) &&
				r.features.every((f) => point(f.center) && typeof f.place_name === "string") && {
					matches: r.features.slice(0, 4).map((f) => [f.place_name, f.center, f.relevance]),
					count: r.features.length,
				}
		);
		if (!j) break;
		const candidates = select(q, j.features);
		log({
			q,
			unique: candidates.length,
			decision:
				candidates.length > 1 ? "AMBIGUOUS" : candidates.length ? "CONFIRM_REQUIRED" : "UNRESOLVED",
			boundary: "NOT_TESTED",
		});
		if (!names.includes(q) || candidates.length !== 1) continue;
		const f = candidates[0];
		if (db) {
			const result = await db.query(
				"SELECT count(*) candidates FROM trekking_routes WHERE status='active' AND ST_DWithin(route_geom,ST_SetSRID(ST_Point($1,$2),4326)::geography,5000) AND ST_IsValid(route_geom::geometry) AND length_meters>0",
				f.center
			);
			log({ q, ...result.rows[0], result: "PARTIALLY_VERIFIED" });
		}
		await paths(q, ...f.center, 1500);
	}
	await loadEditor();
	await control();
}
module.exports = { urbanEdges, events, shape, loadEditor, select, split, request };
if (require.main === module)
	main()
		.catch((e) => {
			log({ result: "FAILED", reason: reason(e) });
			process.exitCode = 1;
		})
		.finally(() => db?.end());
