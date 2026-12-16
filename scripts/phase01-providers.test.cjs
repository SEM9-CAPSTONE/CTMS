const { test } = require("node:test");
const assert = require("node:assert/strict");
test("only excluded origin expects the exact no-path error", async (t) => {
	const logs = [];
	t.mock.method(process.stdout, "write", (s) => {
		logs.push(JSON.parse(s));
		return true;
	});
	for (const [id, code] of [
		["excludedOrigin", "MT_PATH_NOT_FOUND"],
		["avoid", "MT_PATH_NOT_FOUND"],
		["excludedOrigin", "MT_KEY_INVALID"],
	]) {
		const mock = t.mock.method(
			global,
			"fetch",
			async () => new Response(JSON.stringify({ code }), { status: 400 })
		);
		await request(id, "https://example.org/", {}, () => false);
		mock.mock.restore();
	}
	assert.deepEqual(
		logs.map((x) => x.result),
		["LIVE_VERIFIED", "FAILED", "FAILED"]
	);
});
test("live name regressions", () => {
	const match = (q, name) =>
		select(q, [{ place_name: name, relevance: 1, country_code: "vn" }]).length;
	assert.equal(match("Bạch Mã", "Phường Bạch Mai"), 0);
	assert.equal(match("Núi Chúa", "Núi Chứa Chan"), 0);
	assert.equal(match("Bidoup – Núi Bà", "Vườn quốc gia Bidoup Núi Bà"), 1);
});
test("OSM control preserves distinct node IDs and rejects barriers and private paths", () => {
	const { urbanEdges } = require("./phase01-providers.cjs");
	const nodes = [1, 2, 3, 4].map((id) => ({
		id,
		type: "node",
		lon: 105,
		lat: 21,
		tags: id === 4 ? { barrier: "gate" } : {},
	}));
	const way = (nodes, access) => ({ type: "way", nodes, tags: { highway: "footway", access } });
	const edges = urbanEdges([...nodes, way([1, 2, 4]), way([2, 3], "private"), way([3, 1])]);
	assert.deepEqual(
		edges.map((e) => [e.u, e.v]),
		[
			[1, 2],
			[3, 1],
		]
	);
});
const { loadEditor, events, shape, split, select, request } = require("./phase01-providers.cjs");
test("editor singular envelope, polyline6 and position arrays", async () => {
	const { normalizeDirections } = await loadEditor();
	const p = [
		[0, 0],
		[0.000002, 0.000001],
	];
	for (const geometry of ["??AC", p])
		assert.deepEqual(
			normalizeDirections({ route: { legs: [{ geometry }] } }, p, 75).coordinates,
			p
		);
	for (const j of [
		{ routes: [] },
		{ route: { legs: [] } },
		{ route: { legs: [{ geometry: "~" }] } },
		{
			route: {
				legs: [
					{
						geometry: [
							[0, 0],
							[190, 0],
						],
					},
				],
			},
		},
	])
		assert.throws(() => normalizeDirections(j, p, 75));
});
test("VNDMS partial, invalid, nested, and empty are distinct", () => {
	const r = {
		id: 1,
		name_vn: "Sạt lở",
		lat: 16,
		lon: 107,
		da_ketthuc: false,
		time_start: "2025-01-01T00:00:00",
	};
	assert.equal(events([r]).coverage, "PARSED");
	assert.equal(events([r, null]).coverage, "PARTIAL");
	assert.equal(events([{ ...r, lon: null }]).coverage, "INVALID_RESPONSE");
	assert.equal(events([]).coverage, "EMPTY");
	assert.equal(events({ data: [] }), undefined);
	assert.deepEqual(shape({ data: [] }).collections, ["data"]);
});
test("corridor, duplicates, relevance and country", () => {
	assert.deepEqual(split("Tà Năng – Phan Dũng"), ["Tà Năng", "Phan Dũng"]);
	const f = { place_name: "Bạch Mã, Huế", country_code: "VN", relevance: 1, id: "a" };
	assert.equal(
		select("bach ma", [
			f,
			f,
			{ ...f, relevance: 0.3, id: "b" },
			{ ...f, id: "c", country_code: "fr" },
		]).length,
		1
	);
	assert.equal(select("Bạch Mã", [f, { ...f, id: "d" }]).length, 2);
});
test("HTTP 200 HTML and malformed JSON fail without logging bodies", async (t) => {
	const logs = [];
	t.mock.method(process.stdout, "write", (s) => {
		logs.push(s);
		return true;
	});
	for (const body of ["<html>private-value", "{private-value"]) {
		const mock = t.mock.method(global, "fetch", async () => new Response(body));
		assert.equal(
			await request("events", "https://example.org/?key=private-value", {}, events),
			undefined
		);
		mock.mock.restore();
	}
	assert.ok(logs.some((s) => s.includes("HTML_RESPONSE")));
	assert.ok(logs.every((s) => !s.includes("private-value")));
});
