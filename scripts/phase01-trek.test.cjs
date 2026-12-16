const { test } = require("node:test");
const assert = require("node:assert/strict");
const { graph, chain, ordered, sole, connected, run } = require("./phase01-trek.cjs");
const nodes = [1, 2, 3, 4, 5].map((id) => ({
	type: "node",
	id,
	lon: 104 + (id === 5 ? 2 : id) * 0.001,
	lat: 22,
	tags:
		id === 1
			? { name: "Trạm Tôn", information: "trailhead" }
			: id === 4
				? { name: "Fansipan", natural: "peak" }
				: {},
}));
const way = (id, ids, tags = {}) => ({
	type: "way",
	id,
	nodes: ids,
	tags: { highway: "path", ...tags },
});
const rel = {
	type: "relation",
	id: 11,
	tags: { route: "hiking", name: "Fansipan" },
	members: [1, 2].map((ref) => ({ type: "way", ref, role: "" })),
};
const data = [...nodes, way(1, [1, 2]), way(2, [2, 3, 4]), rel];
const track = nodes.slice(0, 4).map((n) => [n.lon, n.lat]);
test("identity, grade, access, conditional and barrier", () => {
	assert.deepEqual(chain(graph(data), rel, 1, 4), [1, 2, 3, 4]);
	for (const replacement of [
		way(2, [5, 3, 4]),
		way(2, [2, 3, 4], { access: "private" }),
		way(2, [2, 3, 4], { "foot:conditional": "no @ (wet)" }),
		way(2, [2, 3, 4], { layer: "2" }),
		{ ...nodes[1], tags: { barrier: "gate" } },
	]) {
		const rows = data.map((e) =>
			e.type === replacement.type && e.id === replacement.id ? replacement : e
		);
		assert.ok(!chain(graph(rows), rel, 1, 4));
	}
	assert.ok(
		!chain(
			graph([...nodes, way(1, [1, 2], { bridge: "yes" }), way(2, [2, 3, 4], { tunnel: "yes" })]),
			rel,
			1,
			4
		)
	);
});
test("ordered geometry rejects reversal, skipped bends and shifted endpoints", () => {
	assert.ok(ordered(track, track));
	assert.ok(!ordered(track, [track[0], track[2], track[1], track[3]]));
	assert.ok(!ordered(track, track.slice(1)));
	assert.ok(!ordered(track, [track[0], [104.002, 22.001], track[3]]));
});
test("interior sole edge and alternate connection", () => {
	const g = graph(data),
		ids = [1, 2, 3, 4];
	assert.deepEqual(sole(g, ids), [2, 3]);
	assert.equal(connected(g, 1, 4, [2, 3]), false);
	assert.equal(sole(graph([...data, way(3, [1, 4])]), ids), undefined);
});
test("missing trailhead stops routing", async () => {
	const log = [];
	await run({
		fixture: "Fansipan",
		log: (x) => log.push(x),
		request: async () => ({ elements: data.slice(1) }),
		directions: () => assert.fail(),
	});
	assert.equal(log.at(-1).state, "INSUFFICIENT_ROUTE_DATA");
});
test("stop before geometry on empty relation index or throttling", async () => {
	for (const response of [undefined, { elements: [] }]) {
		let calls = 0;
		const logs = [];
		await run({
			fixture: "Fansipan",
			request: async (id, url, opts) => {
				calls++;
				assert.equal(id, "hiking-index");
				assert.ok(!opts.summary.includes("way("));
				return response;
			},
			log: (x) => logs.push(x),
		});
		assert.equal(calls, 1);
		assert.equal(logs.at(-1).editable, false);
	}
});
test("map API probes bounded windows without Overpass or routing from a place center", async () => {
	const calls = [],
		logs = [];
	await run({
		fixture: "Fansipan",
		mapOnly: true,
		key: "fixture",
		log: (x) => logs.push(x),
		request: async (id, url) => {
			calls.push(new URL(url).hostname);
			if (id === "lookup-Fansipan")
				return {
					features: [
						{ place_name: "Fansipan, Sa Pa", country_code: "vn", center: [104, 22], relevance: 1 },
					],
				};
			if (id.startsWith("lookup")) return { features: [] };
			return { elements: [] };
		},
	});
	assert.deepEqual(calls, ["api.maptiler.com", "api.openstreetmap.org", "api.maptiler.com"]);
	assert.equal(logs.at(-1).editable, false);
});
test("reference changes window only, no routing on missing relation", async () => {
	const logs = [];
	await run({
		fixture: "Fansipan",
		mapOnly: true,
		landmark: true,
		key: "mock",
		log: (x) => logs.push(x),
		request: async (id, url, opts) => {
			if (id === "landmark-reference")
				return { query: { pages: [{ coordinates: [{ lon: 104, lat: 22 }] }] } };
			if (id === "map-Fansipan") {
				assert.equal(opts.summary.bbox, "103.991000,21.991000,104.009000,22.009000");
				return { elements: [] };
			}
			return { features: [{ place_name: "Other", relevance: 1 }] };
		},
	});
	assert.equal(logs.at(-1).editable, false);
	assert.deepEqual(logs.find((x) => x.candidates).candidates[0].failedChecks, [
		"NAME",
		"COUNTRY",
		"CENTER",
	]);
});
test("trail prefix opens a window but address alone is never a trailhead", async () => {
	const calls = [],
		logs = [];
	await run({
		fixture: "Fansipan",
		mapOnly: true,
		key: "mock",
		log: (x) => logs.push(x),
		request: async (id) => {
			calls.push(id);
			if (id === "lookup-Fansipan") return { features: [] };
			if (id === "lookup-Trạm Tôn")
				return {
					features: ["Đường mòn Trạm Tôn", "Trầm Sơn", "Đường mòn Trạm Tôn Bắc"].map(
						(place_name) => ({ place_name, country_code: "vn", relevance: 1, center: [104, 22] })
					),
				};
			return { elements: [{ type: "node", id: 1, lon: 104, lat: 22, tags: { name: "Trạm Tôn" } }] };
		},
	});
	assert.ok(calls.includes("map-Trạm Tôn"));
	assert.deepEqual(logs.find((x) => x.starts).starts, []);
	assert.equal(logs.at(-1).editable, false);
});
test("permit topology deduplicates shared ways without opening access", () => {
	const { inventory, graph } = require("./phase01-trek.cjs");
	const a = {
		type: "way",
		id: 8,
		nodes: [1, 2],
		tags: { name: "Đường mòn Trạm Tôn", highway: "path", access: "permit", foot: "yes" },
	};
	const b = { ...a, id: 9, nodes: [3, 2] };
	const rows = [1, 2, 3]
		.map((id) => ({
			id,
			type: "node",
			lon: 104 + id / 1000,
			lat: 22,
			tags: id === 3 ? { natural: "peak", name: "Fansipan" } : {},
		}))
		.concat([a, a, b]);
	const t = inventory(rows, "Trạm Tôn", "Fansipan");
	assert.equal(t.uniqueEdges, 2);
	assert.equal(t.simpleChain, true);
	assert.equal(t.peakAtTerminal, true);
	assert.deepEqual(t.permitTagged, [8, 9]);
	assert.equal(graph(rows).ways.size, 0);
	assert.equal(inventory(rows.slice(1), "Trạm Tôn", "Fansipan").simpleChain, false);
});
test("batch stops on throttle and accounts for every fixture", async () => {
	let calls = 0;
	const rows = await require("./phase01-trek.cjs").batch({
		key: "mock",
		start() {},
		log() {},
		stopped: () => calls > 0,
		request: async () => {
			calls++;
			return undefined;
		},
	});
	assert.equal(rows.length, 6);
	assert.equal(rows[0].result, "BLOCKED");
	assert.equal(rows[1].result, "NOT_TESTED");
	assert.equal(calls, 1);
});
