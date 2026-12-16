// Diagnostic only. Names are validation fixtures, never route coordinates.
const fixtures = [
	["Fansipan", "Trạm Tôn", "Fansipan"],
	["Bạch Mã", "Ngũ Hồ", "Đỗ Quyên"],
	["Tà Năng – Phan Dũng", "Tà Năng", "Phan Dũng"],
	["Núi Chúa", "Núi Chúa", "Đá Hang"],
	["Pù Luông", "Bản Đôn", "Thác Hiêu"],
	["Bidoup – Núi Bà", "Hòn Giao", "Giang Ly"],
];
const norm = (s) =>
	s
		.normalize("NFD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replaceAll("đ", "d")
		.replace(/[^a-z0-9]+/g, " ")
		.trim();
const named = (e, q) =>
	["name", "name:vi", "name:en", "alt_name", "official_name"].some((k) =>
		(" " + norm(e.tags?.[k] || "") + " ").includes(" " + norm(q) + " ")
	);
const xy = (n) => [n.lon, n.lat];
const dist = (a, b) =>
	Math.hypot(
		(b[0] - a[0]) * 111320 * Math.cos(((a[1] + b[1]) * Math.PI) / 360),
		(b[1] - a[1]) * 111320
	);
function allowed(t = {}) {
	return (
		!t.barrier &&
		!t["oneway:foot"] &&
		!t.construction &&
		!t.opening_hours &&
		!Object.keys(t).some((k) => k.endsWith(":conditional")) &&
		[t.access, t.foot].every((v) => [undefined, "yes", "designated", "permissive"].includes(v))
	);
}
function graph(elements) {
	const nodes = new Map(
		elements
			.filter((n) => n.type === "node" && Number.isFinite(n.lon) && Number.isFinite(n.lat))
			.map((n) => [n.id, n])
	);
	const edges = new Map(),
		ways = new Map();
	for (const w of elements.filter((e) => e.type === "way")) {
		const t = w.tags || {};
		if (
			!allowed(t) ||
			!["path", "track", "footway", "steps", "pedestrian"].includes(t.highway) ||
			t.area === "yes" ||
			(t.bridge && t.tunnel)
		)
			continue;
		const ids = w.nodes;
		if (!ids?.length || ids.some((id) => !nodes.has(id) || !allowed(nodes.get(id).tags))) continue;
		ways.set(w.id, w);
		for (let i = 1; i < ids.length; i++)
			for (const [u, v] of [
				[ids[i - 1], ids[i]],
				[ids[i], ids[i - 1]],
			]) {
				if (!edges.has(u)) edges.set(u, []);
				edges.get(u).push({ v, way: w.id });
			}
	}
	return { nodes, edges, ways };
}
// Inventory only. Never feed these edges into the access-filtered routing graph.
function inventory(elements, from, to) {
	const raw = new Map(
		elements
			.filter(
				(e) =>
					e.type === "way" &&
					["path", "footway", "track", "steps", "pedestrian"].includes(e.tags?.highway) &&
					(named(e, from) || named(e, to))
			)
			.map((w) => [w.id, w])
	);
	const { nodes } = graph(elements);
	const adj = new Map(),
		edges = new Set(),
		missing = new Set();
	let meters = 0;
	for (const w of raw.values()) {
		for (const id of w.nodes || []) if (!nodes.has(id)) missing.add(id);
		for (let i = 1; i < w.nodes?.length; i++) {
			const a = w.nodes[i - 1],
				b = w.nodes[i];
			if (!nodes.has(a) || !nodes.has(b) || a === b) continue;
			const key = [a, b].sort().join("/");
			if (edges.has(key)) continue;
			edges.add(key);
			meters += dist(xy(nodes.get(a)), xy(nodes.get(b)));
			for (const [u, v] of [
				[a, b],
				[b, a],
			]) {
				if (!adj.has(u)) adj.set(u, new Set());
				adj.get(u).add(v);
			}
		}
	}
	const seen = new Set(),
		terminals = [];
	let components = 0,
		branches = 0;
	for (const [id, links] of adj) {
		if (links.size === 1) terminals.push(id);
		if (links.size > 2) branches++;
		if (seen.has(id)) continue;
		components++;
		const queue = [id];
		seen.add(id);
		for (const u of queue)
			for (const v of adj.get(u))
				if (!seen.has(v)) {
					seen.add(v);
					queue.push(v);
				}
	}
	const peaks = [...nodes.values()].filter((n) => n.tags?.natural === "peak" && named(n, to));
	return {
		id: "namedTopology",
		result: "PARTIALLY_VERIFIED",
		editable: false,
		ways: [...raw.keys()],
		permitTagged: [...raw.values()]
			.filter((w) => w.tags.access === "permit" || w.tags.foot === "permit")
			.map((w) => w.id),
		components,
		branches,
		terminals,
		missingNodes: missing.size,
		uniqueEdges: edges.size,
		observedMeters: Math.round(meters),
		simpleChain: components === 1 && !branches && terminals.length === 2 && !missing.size,
		peakOnNamedWays: peaks.some((n) => adj.has(n.id)),
		peakAtTerminal: peaks.some((n) => terminals.includes(n.id)),
	};
}
function chain(g, rel, start, end) {
	if (!allowed(rel.tags)) return;
	const members = rel.members.filter((m) => m.type !== "node");
	if (!members.length) return;
	let ids = [start],
		prior;
	for (const m of members) {
		const w = g.ways.get(m.ref);
		if (m.type !== "way" || !w || !["", "forward", "backward"].includes(m.role || "")) return;
		const t = w.tags;
		if (prior) {
			const level = (x) => String(x.layer ?? (x.bridge ? "1" : x.tunnel ? "-1" : "0"));
			// A change of grade requires an explicit shared end node. Reject ambiguous structure transfers.
			if (
				(prior.bridge && t.tunnel) ||
				(prior.tunnel && t.bridge) ||
				(((prior.bridge && t.bridge) ||
					(prior.tunnel && t.tunnel) ||
					(!prior.bridge && !prior.tunnel && !t.bridge && !t.tunnel)) &&
					level(prior) !== level(t))
			)
				return;
		}
		const forward = w.nodes[0] === ids.at(-1);
		if ((forward && m.role === "backward") || (!forward && m.role === "forward")) return;
		const part = forward ? w.nodes : [...w.nodes].reverse();
		if (part[0] !== ids.at(-1)) return;
		ids = ids.concat(part.slice(1));
		prior = t;
	}
	return ids.length > 1 && ids.at(-1) === end ? ids : undefined;
}
function samples(points) {
	const out = [points[0]];
	for (let i = 1; i < points.length; i++) {
		const a = points[i - 1],
			b = points[i],
			n = Math.ceil(dist(a, b) / 4);
		if (!Number.isFinite(n) || out.length + n > 25000) throw Error("sample limit");
		for (let j = 1; j <= n; j++) out.push(a.map((x, k) => x + ((b[k] - x) * j) / n));
	}
	return out;
}
// Discrete Frechet decision on the ordered, node-contiguous relation.
function ordered(track, route) {
	if (
		track.length < 2 ||
		route.length < 2 ||
		dist(track[0], route[0]) > 10 ||
		dist(track.at(-1), route.at(-1)) > 10
	)
		return false;
	const a = samples(track),
		b = samples(route);
	let prev = new Set([-1]);
	for (const p of a) {
		const next = new Set(),
			limit = Math.max(...prev) + 1;
		for (let j = Math.max(0, Math.min(...prev)); j < b.length; j++) {
			if (!prev.has(j) && !prev.has(j - 1) && !next.has(j - 1)) {
				if (j > limit) break;
				continue;
			}
			if (dist(p, b[j]) <= 12) next.add(j);
		}
		if (!next.size) return false;
		prev = next;
	}
	return prev.has(b.length - 1);
}
function connected(g, a, b, cut) {
	const seen = new Set([a]);
	for (const u of seen)
		for (const { v } of g.edges.get(u) || []) {
			if (cut && ((u === cut[0] && v === cut[1]) || (u === cut[1] && v === cut[0]))) continue;
			seen.add(v);
		}
	return seen.has(b);
}
function sole(g, ids) {
	const a = ids[0],
		b = ids.at(-1);
	if (!connected(g, a, b)) return;
	for (let j = 0; j < Math.min(64, ids.length - 1); j++) {
		const i = Math.floor(((j + 0.5) * (ids.length - 1)) / Math.min(64, ids.length - 1));
		const cut = ids.slice(i, i + 2);
		if (cut.includes(a) || cut.includes(b)) continue;
		if (!connected(g, a, b, cut)) return cut;
	}
}
async function run({
	db,
	request,
	log,
	directions,
	loadEditor,
	fixture,
	mapOnly = false,
	landmark = false,
	key,
}) {
	const spec = fixtures.find(([name]) => norm(name) === norm(fixture));
	if (!spec) throw new RangeError("Unknown fixture");
	const [name, from, to] = spec;
	const fail = (reason) =>
		log({
			name,
			reason,
			result: "PARTIALLY_VERIFIED",
			state: "INSUFFICIENT_ROUTE_DATA",
			editable: false,
		});
	let owned = [];
	if (db) {
		owned = (
			await db.query(
				"SELECT r.name, ST_AsGeoJSON(route_geom::geometry)::json geom FROM trekking_routes r JOIN users u ON u.id=r.host_id WHERE u.email=$1 AND r.status='active' AND ST_IsValid(route_geom::geometry) AND ST_NPoints(route_geom::geometry) BETWEEN 2 AND 10000 AND ST_Length(route_geom)>0",
				["host@ctms.local"]
			)
		).rows.filter(
			(r) => named({ tags: r }, name) || [from, to].every((q) => named({ tags: r }, q))
		);
		log({
			name,
			ownedActiveCandidates: owned.length,
			authorization: "OWNER_SCOPE_ONLY",
			result: "PARTIALLY_VERIFIED",
		});
	}
	const searchName = (s, label) => {
		const first = norm((s || "").split(",")[0]);
		return (
			first === norm(label) ||
			first.replace(/^(duong mon|loi mon|trailhead|trail) /, "") === norm(label)
		);
	};
	let response;
	if (mapOnly) {
		if (!key) return fail("NO_KEY");
		const osm = "https://api.openstreetmap.org/api/0.6/";
		const check = (r) => Array.isArray(r?.elements) && { elements: r.elements.length };
		const found = new Set();
		const seen = new Set();
		const elements = new Map();
		for (const label of new Set([to, from])) {
			let center;
			if (landmark && label === to) {
				const params = {
					action: "query",
					prop: "coordinates",
					titles: label,
					redirects: "1",
					format: "json",
					formatversion: "2",
				};
				const wiki = await request(
					"landmark-reference",
					"https://en.wikipedia.org/w/api.php?" + new URLSearchParams(params),
					{
						summary: params,
						headers: { "User-Agent": "CTMS-Phase01/0.1 (https://github.com/SEM9-CAPSTONE/CTMS)" },
					},
					(r) => Array.isArray(r?.query?.pages) && { pages: r.query.pages.length }
				);
				const coord = wiki?.query?.pages?.[0]?.coordinates?.[0];
				if (!coord || !Number.isFinite(coord.lon) || !Number.isFinite(coord.lat)) {
					log({
						label,
						reason: "NO_LANDMARK_REFERENCE",
						result: wiki ? "PARTIALLY_VERIFIED" : "BLOCKED",
					});
					continue;
				}
				center = [coord.lon, coord.lat];
			} else {
				const geo = await request(
					"lookup-" + label,
					"https://api.maptiler.com/geocoding/" +
						encodeURIComponent(label) +
						".json?country=vn&language=vi&key=" +
						encodeURIComponent(key),
					{ summary: { country: "vn", language: "vi" } },
					(r) => Array.isArray(r?.features) && { count: r.features.length }
				);
				if (!geo)
					return log({ name, result: "BLOCKED", reason: "GEOCODER_UNAVAILABLE", editable: false });
				log({
					label,
					result: "PARTIALLY_VERIFIED",
					candidates: geo.features.map((f) => ({
						name: f.place_name,
						type: f.place_type,
						score: f.relevance,
						failedChecks: [
							!searchName(f.place_name, label) && "NAME",
							!(f.relevance >= 0.8) && "RELEVANCE",
							![f, ...(f.context || [])].some(
								(c) => String(c.country_code || c.short_code).toLowerCase() === "vn"
							) && "COUNTRY",
							!(
								Array.isArray(f.center) &&
								f.center.length === 2 &&
								f.center.every(Number.isFinite)
							) && "CENTER",
						].filter(Boolean),
					})),
				});
				const matches = geo.features.filter(
					(f) =>
						typeof f.place_name === "string" &&
						searchName(f.place_name, label) &&
						f.relevance >= 0.8 &&
						[f, ...(f.context || [])].some(
							(c) => String(c.country_code || c.short_code).toLowerCase() === "vn"
						) &&
						Array.isArray(f.center) &&
						f.center.length === 2 &&
						f.center.every(Number.isFinite)
				);
				if (matches.length !== 1) {
					log({ label, exact: matches.length, result: "PARTIALLY_VERIFIED" });
					continue;
				}
				center = matches[0].center;
			}
			const [x, y] = center;
			if (x < 102 || x > 110 || y < 8 || y > 24) continue;
			const bbox = [x - 0.009, y - 0.009, x + 0.009, y + 0.009].map((v) => v.toFixed(6)).join(",");
			if (seen.has(bbox)) continue;
			seen.add(bbox);
			const window = await request(
				"map-" + label,
				osm + "map.json?bbox=" + bbox,
				{ summary: { bbox } },
				check
			);
			if (!window)
				return log({ name, result: "BLOCKED", reason: "MAP_UNAVAILABLE", editable: false });
			const leads = window.elements.filter(
				(e) =>
					e.type === "relation" &&
					Number.isSafeInteger(e.id) &&
					["hiking", "foot"].includes(e.tags?.route) &&
					(named(e, name) || (named(e, from) && named(e, to)))
			);
			for (const e of leads) found.add(e.id);
			for (const e of window.elements) elements.set(e.type + "/" + e.id, e);
			const trails = window.elements.filter(
				(e) => e.type === "way" && ["path", "footway", "track", "steps"].includes(e.tags?.highway)
			);
			log({
				label,
				namedWays: trails
					.filter((e) => named(e, from) || named(e, to))
					.slice(0, 12)
					.map((e) => ({
						id: e.id,
						name: e.tags.name,
						vertices: e.nodes?.length,
						access: e.tags.access,
						foot: e.tags.foot,
					})),
				trailheads: window.elements
					.filter(
						(e) =>
							e.type === "node" &&
							(e.tags?.information === "trailhead" ||
								e.tags?.highway === "trailhead" ||
								e.tags?.mountain_pass === "yes")
					)
					.slice(0, 12)
					.map((e) => ({ id: e.id, name: e.tags.name })),
				result: "PARTIALLY_VERIFIED",
				relations: leads.map((e) => e.id),
				peakNames: window.elements
					.filter((e) => e.tags?.natural === "peak")
					.slice(0, 8)
					.map((e) => e.tags.name || null),
				peaks: window.elements
					.filter((e) => e.tags?.natural === "peak" && named(e, label))
					.map((e) => e.id),
				paths: window.elements.filter((e) => e.type === "way" && e.tags?.highway === "path").length,
			});
		}
		if (found.size > 1) return fail("ITINERARY_SELECTION_REQUIRED");
		if (!found.size) {
			if (!elements.size) return fail("NO_CONFIRMED_RELATION_IN_WINDOWS");
			response = { elements: [...elements.values()] };
		} else {
			const id = [...found][0];
			response = await request(
				"relation-full",
				osm + "relation/" + id + "/full.json",
				{ summary: { id } },
				check
			);
		}
	} else {
		const regex = [...new Set([name, from, to].flatMap((x) => [x, norm(x)]))].join("|");
		const title = '[~"^(name|name:vi|name:en|alt_name|official_name)$"~"' + regex + '",i]';
		const query = async (id, data) =>
			request(
				id,
				"https://overpass.private.coffee/api/interpreter?data=" + encodeURIComponent(data),
				{ summary: data },
				(r) =>
					!r.remark &&
					Array.isArray(r.elements) && {
						elements: r.elements.length,
						asOf: r.osm3s?.timestamp_osm_base,
					}
			);
		const index = await query(
			"hiking-index",
			'[out:json][timeout:12];area["ISO3166-1"="VN"][admin_level=2]->.vn;rel(area.vn)[route~"^(hiking|foot)$"]' +
				title +
				";out tags 50;"
		);
		if (!index)
			return log({ name, result: "BLOCKED", reason: "INDEX_UNAVAILABLE", editable: false });
		const idsFound = index.elements
			.filter(
				(e) =>
					e.type === "relation" &&
					Number.isSafeInteger(e.id) &&
					(named(e, name) || (named(e, from) && named(e, to)))
			)
			.map((e) => e.id);
		if (!idsFound.length) return fail("NO_NAMED_RELATION_MATCH");
		if (idsFound.length > 4 || index.elements.length >= 50)
			return fail("ITINERARY_SELECTION_REQUIRED");
		response = await query(
			"hiking",
			"[out:json][timeout:12];rel(id:" +
				idsFound.join(",") +
				')->.routes;(.routes;way(r.routes);way(around.routes:250)[highway~"^(path|track|steps|footway|pedestrian)$"];)->.base;(.base;node(w.base););out body 15000;'
		);
	}
	if (!response)
		return log({ name, result: "BLOCKED", reason: "OSM_UNAVAILABLE", editable: false });
	if (response.elements.length >= 15000) return fail("TRUNCATED");
	const g = graph(response.elements);
	const topology = inventory(response.elements, from, to);
	log(topology);
	const relations = response.elements.filter(
		(e) =>
			e.type === "relation" &&
			["hiking", "foot"].includes(e.tags?.route) &&
			(named(e, name) || (named(e, from) && named(e, to)))
	);
	const starts = [...g.nodes.values()].filter(
		(n) =>
			(named(n, from) || relations.some((r) => r.tags.from && named(n, r.tags.from))) &&
			(n.tags.information === "trailhead" ||
				n.tags.highway === "trailhead" ||
				n.tags.mountain_pass === "yes")
	);
	const ends = [...g.nodes.values()].filter(
		(n) =>
			(named(n, to) || relations.some((r) => r.tags.to && named(n, r.tags.to))) &&
			(n.tags.natural === "peak" ||
				n.tags.information === "trailhead" ||
				n.tags.highway === "trailhead" ||
				n.tags.waterway === "waterfall")
	);
	log({
		name,
		from,
		to,
		relations: relations.map((r) => r.id),
		starts: starts.map((n) => n.id),
		ends: ends.map((n) => n.id),
		eligibleWays: g.ways.size,
		result: "PARTIALLY_VERIFIED",
	});
	const candidates = [];
	if (!relations.length && mapOnly) {
		const matches = [...g.ways.values()].filter((w) => named(w, from) || named(w, to));
		const linked =
			starts.length === 1 &&
			ends.length === 1 &&
			starts[0].id !== ends[0].id &&
			connected(g, starts[0].id, ends[0].id);
		log({
			name,
			scope: "WINDOWS_ONLY",
			eligibleNamedWays: matches.length,
			linked,
			result: "PARTIALLY_VERIFIED",
		});
		if (linked) {
			for (const w of matches) {
				const r = { tags: {}, members: [{ type: "way", ref: w.id, role: "" }] };
				const ids = chain(g, r, starts[0].id, ends[0].id);
				if (ids) candidates.push({ ids, r, source: "SINGLE_NAMED_WAY", way: w.id });
			}
		}
		if (!candidates.length)
			return fail(
				!starts.length
					? "TRAILHEAD_UNRESOLVED"
					: !ends.length
						? "DESTINATION_UNRESOLVED"
						: topology.permitTagged.length
							? "ACCESS_SCOPE_UNVERIFIED"
							: "NO_CONFIRMED_RELATION_IN_WINDOWS"
			);
	}
	for (const r of relations)
		for (const a of starts)
			for (const b of ends) {
				if (a.id === b.id || !named(a, r.tags.from || from) || !named(b, r.tags.to || to)) continue;
				const ids = chain(g, r, a.id, b.id);
				if (ids)
					candidates.push({
						ids,
						r,
						source: r.tags.from && r.tags.to ? "RELATION_LABELS" : "FIXTURE_ASSISTED",
					});
			}
	if (candidates.length !== 1)
		return fail(candidates.length ? "ITINERARY_SELECTION_REQUIRED" : "NO_EVIDENCED_CHAIN");
	const { ids, r } = candidates[0],
		track = ids.map((id) => xy(g.nodes.get(id)));
	log({
		name,
		relation: r.id,
		way: candidates[0].way,
		endpointSource: candidates[0].source,
		trackMeters: track.slice(1).reduce((s, p, i) => s + dist(track[i], p), 0),
		ownedMatches: owned.filter((row) => ordered(track, row.geom.coordinates)).length,
		result: "PARTIALLY_VERIFIED",
	});
	if (!process.env.MAPTILER_API_KEY) return fail("NO_KEY");
	await loadEditor();
	const a = track[0],
		b = track.at(-1);
	const route = await directions("trek", a, b);
	if (!route || !ordered(track, route)) return fail("ORDERED_MATCH_FAILED");
	log({
		name,
		ordered: true,
		result: "PARTIALLY_VERIFIED",
		routeMeters: route.slice(1).reduce((s, p, i) => s + dist(route[i], p), 0),
	});
	const cut = mapOnly ? undefined : sole(g, ids);
	if (db && cut) {
		const segment = cut.map((id) => xy(g.nodes.get(id)));
		const {
			rows: [row],
		} = await db.query(
			`WITH z AS (SELECT ST_Multi(ST_Buffer(ST_GeomFromGeoJSON($1::text)::geography,12)::geometry) geom)
SELECT ST_AsGeoJSON(geom)::json zone, ST_Intersects(geom::geography,ST_GeomFromGeoJSON($2::text)::geography) hit,
 ST_Disjoint(geom,ST_SetSRID(ST_Point($3,$4),4326)) AND ST_Disjoint(geom,ST_SetSRID(ST_Point($5,$6),4326)) outside FROM z`,
			[...[segment, route].map((coordinates) => ({ type: "LineString", coordinates })), ...a, ...b]
		);
		log({
			id: "relationCut",
			outside: row.outside,
			hit: row.hit,
			scope: "SAMPLED_NETWORK_ONLY",
			result: "PARTIALLY_VERIFIED",
		});
		if (row.hit && row.outside && row.zone.coordinates.every((p) => p.length === 1)) {
			const alt = await directions("relationCutProbe", a, b, row.zone);
			if (alt) {
				const {
					rows: [check],
				} = await db.query(
					"SELECT ST_Intersects(ST_GeomFromGeoJSON($1::text)::geography,ST_GeomFromGeoJSON($2::text)::geography) hit",
					[row.zone, { type: "LineString", coordinates: alt }]
				);
				log({
					id: "relationCutAlternative",
					hit: check.hit,
					result: check.hit ? "FAILED" : "PARTIALLY_VERIFIED",
				});
			}
		}
	}
	return fail("ACCESS_RIGHTS_AND_HAZARD_SCOPE_UNVERIFIED");
}
async function batch(options) {
	const rows = [];
	for (const [fixture, , to] of fixtures) {
		const row = { fixture, editable: false, result: "NOT_TESTED", reason: "RATE_LIMITED" };
		rows.push(row);
		if (options.stopped()) continue;
		options.start(fixture);
		const log = (e) => {
			options.log(e);
			if (e.ownedActiveCandidates !== undefined) row.owned = e.ownedActiveCandidates;
			if (e.id === "namedTopology")
				Object.assign(row, {
					ways: e.ways.length,
					permit: e.permitTagged.length,
					chain: e.simpleChain,
					meters: e.observedMeters,
				});
			if (e.starts) Object.assign(row, { starts: e.starts.length, ends: e.ends.length });
			if (e.ordered) row.ordered = true;
			if (e.editable === false && e.reason)
				Object.assign(row, { result: e.result, reason: e.reason });
		};
		try {
			await run({
				...options,
				request: (...args) => (options.stopped() ? undefined : options.request(...args)),
				fixture,
				landmark: fixture === to,
				mapOnly: true,
				log,
			});
		} catch {
			Object.assign(row, { result: "FAILED", reason: "DIAGNOSTIC_ERROR" });
		}
		if (options.stopped()) Object.assign(row, { result: "BLOCKED", reason: "RATE_LIMITED" });
	}
	return rows;
}
module.exports = { batch, run, graph, chain, ordered, sole, connected, inventory };
