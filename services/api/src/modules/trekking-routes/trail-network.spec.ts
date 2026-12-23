import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rmdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DataSource } from "typeorm";
import { type Element, TrailNetwork, decodePedestrianLeg, graph, paths } from "./trail-network";
import { matchNetwork } from "./trail-network";
const center = [105, 21];
it("uses an independent deadline on fallback and reports both failures", async () => {
	const previous = process.env.ROUTE_SAFETY_OVERPASS_FALLBACK_URL;
	process.env.ROUTE_SAFETY_OVERPASS_FALLBACK_URL = "https://backup.invalid/api/interpreter";
	const mock = jest
		.spyOn(globalThis, "fetch")
		.mockRejectedValueOnce(new DOMException("timeout", "TimeoutError"))
		.mockResolvedValueOnce(new Response(null, { status: 502 }));
	try {
		await expect(new TrailNetwork().read(center)).rejects.toMatchObject({
			primary: "OVERPASS_TIMEOUT",
			fallback: "HTTP_502",
		});
		expect(mock.mock.calls[1][1]?.signal).not.toBe(mock.mock.calls[0][1]?.signal);
		const backup = new URL(String(mock.mock.calls[1][0])).searchParams.get("data");
		expect(backup).toContain("node(w.paths);");
		expect(backup).not.toContain("rel(bw.paths)");
		expect(mock.mock.calls[1][1]?.method).toBe("GET");
	} finally {
		mock.mockRestore();
		if (previous === undefined)
			Reflect.deleteProperty(process.env, "ROUTE_SAFETY_OVERPASS_FALLBACK_URL");
		else process.env.ROUTE_SAFETY_OVERPASS_FALLBACK_URL = previous;
	}
});
const elements: Element[] = [
	{ type: "node", id: 1, lon: 105, lat: 21, tags: { highway: "trailhead" } },
	{ type: "node", id: 2, lon: 105.001, lat: 21 },
	{ type: "node", id: 3, lon: 105.002, lat: 21, tags: { natural: "peak", name: "Đỉnh Đá" } },
	{ type: "node", id: 4, lon: 105.001, lat: 21.001 },
	{ type: "way", id: 5, nodes: [1, 2, 3], tags: { highway: "path" } },
	{ type: "way", id: 6, nodes: [1, 4, 3], tags: { highway: "track" } },
];
it.each(["remark", "stale", "missing-elements"])(
	"retries a successful HTTP response with incomplete reference data (%s)",
	async (kind) => {
		const keys = [
			"ROUTE_OSM_REUSE_POLICY",
			"ROUTE_OSM_EXTRACTS",
			"ROUTE_SAFETY_OVERPASS_FALLBACK_URL",
		];
		const original = keys.map((key) => process.env[key]);
		process.env.ROUTE_OSM_REUSE_POLICY = "fixture";
		Reflect.deleteProperty(process.env, "ROUTE_OSM_EXTRACTS");
		process.env.ROUTE_SAFETY_OVERPASS_FALLBACK_URL = "https://backup.invalid/api/interpreter";
		const now = new Date().toISOString();
		const mock = jest
			.spyOn(globalThis, "fetch")
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({
						osm3s: { timestamp_osm_base: kind === "stale" ? "2020-01-01T00:00:00Z" : now },
						...(kind === "missing-elements" ? {} : { elements }),
						...(kind === "remark" ? { remark: "runtime error: incomplete result" } : {}),
					})
				)
			)
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ elements, osm3s: { timestamp_osm_base: now } }))
			);
		try {
			const result = await new TrailNetwork().read(
				center,
				[104.99, 20.99, 105.02, 21.02],
				false,
				false,
				["Road A"],
				true
			);
			expect(result.length).toBe(elements.length);
			expect(mock).toHaveBeenCalledTimes(2);
			for (const [requestUrl] of mock.mock.calls) {
				const query = new URL(String(requestUrl)).searchParams.get("data");
				expect(query).toContain("[highway=milestone]");
				expect(query).toContain("node(w.roads)");
				expect(query).not.toContain("[boundary]");
				expect(query).not.toContain("[tourism]");
			}
		} finally {
			mock.mockRestore();
			keys.forEach((key, i) => {
				if (original[i] === undefined) Reflect.deleteProperty(process.env, key);
				else process.env[key] = original[i];
			});
		}
	}
);
const build = (rows = elements) => graph(rows, "Đỉnh Đá", center);
it("uses node identities and keeps both endpoints on exclusion", () => {
	expect(paths(build())[0].ids).toEqual([1, 2, 3]);
	expect(paths(build(), new Set([0]))[0].ids).toEqual([1, 4, 3]);
	expect(paths(build(), new Set([0, 2]))).toEqual([]);
	expect(paths(graph(elements, "Đỉnh Khác", center))).toEqual([]);
	expect(paths(build(elements.slice(1)))).toEqual([]);
});
it.each([
	{ access: "permit", foot: "yes" },
	{ barrier: "gate" },
	{ "foot:conditional": "yes @ day" },
	{ ford: "yes" },
])("does not route through %j", (tags) => {
	const rows = structuredClone(elements.slice(0, 5));
	rows[1].tags = tags as Record<string, string>;
	expect(paths(build(rows))).toEqual([]);
});
it("rejects duplicate coordinates without shared nodes and level mismatches", () => {
	const rows = structuredClone(elements.slice(0, 5));
	rows[4].nodes = [1, 2];
	rows.push(
		{ ...rows[1], id: 12 },
		{ type: "way", id: 7, nodes: [12, 3], tags: { highway: "path" } }
	);
	expect(paths(build(rows))).toEqual([]);
	rows[6].nodes = [2, 3];
	rows[6].tags = { highway: "path", layer: "1" };
	expect(paths(build(rows))).toEqual([]);
});
it("matches only complete ordered chains", () => {
	expect(
		matchNetwork(build(), {
			type: "LineString",
			coordinates: [
				[105, 21],
				[105.001, 21],
				[105.002, 21],
			],
		})
	).toEqual([5]);
	expect(
		matchNetwork(build(), {
			type: "LineString",
			coordinates: [
				[105, 21],
				[105.002, 21],
			],
		})
	).toBeNull();
});
it("keeps the original and independently checks an alternative (synthetic)", async () => {
	const net = new TrailNetwork();
	jest.spyOn(net, "read").mockResolvedValue(Object.assign(elements, { stamp: Date.now() }));
	const query = jest
		.fn()
		.mockResolvedValueOnce([{ idx: 0, effect: "BLOCKED" }])
		.mockResolvedValueOnce([{ meters: 210, effect: "BLOCKED" }])
		.mockResolvedValueOnce([{ meters: 320 }]);
	const result = await net.discover({ query } as unknown as DataSource, center, "Đỉnh Đá");
	expect(result.items).toMatchObject([
		{ eligible: false, alternative: false },
		{ eligible: true, alternative: true },
	]);
});

it("keeps independently named hiking variants with identical endpoints", async () => {
	const net = new TrailNetwork();
	const variant: Element = {
		type: "relation",
		id: 7,
		tags: { route: "hiking", name: "Dinh Da north" },
		members: [{ type: "way", role: "", ref: 6 }],
	};
	jest
		.spyOn(net, "read")
		.mockResolvedValue(Object.assign([...elements, variant], { stamp: Date.now() }));
	const query = jest
		.fn()
		.mockResolvedValueOnce([])
		.mockResolvedValue([{ meters: 320 }]);
	const result = await net.discover({ query } as unknown as DataSource, center, "Dinh Da");
	expect(result.items.map((x) => x.ways)).toEqual([[5], [6]]);
});

it("detours an owned line only between exact network endpoints", async () => {
	const net = new TrailNetwork();
	jest.spyOn(net, "read").mockResolvedValue(Object.assign(elements, { stamp: Date.now() }));
	const query = jest
		.fn()
		.mockResolvedValueOnce([{ idx: 0, effect: "BLOCKED" }])
		.mockResolvedValue([{ meters: 320 }]);
	const db = { query } as unknown as DataSource;
	const result = await net.discover(db, center, "Forest", {
		type: "LineString",
		coordinates: [
			[105, 21],
			[105.002, 21],
		],
	});
	expect(result.items).toMatchObject([{ ways: [6], alternative: true }]);
	expect(
		(
			await net.discover(db, center, "Forest", {
				type: "LineString",
				coordinates: [
					[105, 21],
					[105.0021, 21],
				],
			})
		).state
	).toBe("NO_VALID_ALTERNATIVE");
});

it("prefers a shorter path with more nodes over a long two-edge detour", () => {
	const rows = structuredClone(elements);
	rows[1].lat = 21.02;
	rows.push({ type: "node", id: 9, lon: 105.0015, lat: 21.0005 });
	rows[5].nodes = [1, 4, 9, 3];
	expect(paths(build(rows))[0].ids).toEqual([1, 4, 9, 3]);
});
it("only accepts polyline6 precision on complete edges", () => {
	expect(decodePedestrianLeg("??AA")).toEqual([
		[0, 0],
		[0.000001, 0.000001],
	]);
	expect(() => decodePedestrianLeg("?")).toThrow();
	expect(
		matchNetwork(build(), {
			type: "LineString",
			coordinates: [
				[105, 21],
				[105.0010003, 21],
				[105.002, 21],
			],
		})
	).toEqual([5]);
	expect(
		matchNetwork(build(), {
			type: "LineString",
			coordinates: [
				[105, 21],
				[105.00101, 21],
				[105.002, 21],
			],
		})
	).toBeNull();
});
it("uses fresh cached OSM only and keeps excluded water ways out", async () => {
	const net = new TrailNetwork();
	const mock = jest.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
	try {
		net.useStore({ get: async () => JSON.stringify({ elements, stamp: Date.now() }) } as never);
		expect((await net.read(center)).length).toBe(elements.length);
		expect(mock).not.toHaveBeenCalled();
		const rows = structuredClone(elements.slice(0, 5));
		rows[4].tags = { highway: "path", waterway: "stream" };
		expect(paths(build(rows))).toHaveLength(0);
	} finally {
		mock.mockRestore();
	}
});

it("requests milestone parent highways separately from the pedestrian graph", async () => {
	const keys = ["ROUTE_OSM_REUSE_POLICY", "ROUTE_OSM_EXTRACTS"];
	const original = keys.map((k) => process.env[k]);
	const mock = jest.spyOn(globalThis, "fetch").mockImplementation(
		async () =>
			new Response(
				JSON.stringify({
					elements,
					osm3s: { timestamp_osm_base: new Date().toISOString() },
				})
			)
	);
	try {
		Reflect.deleteProperty(process.env, "ROUTE_OSM_REUSE_POLICY");
		Reflect.deleteProperty(process.env, "ROUTE_OSM_EXTRACTS");
		const network = new TrailNetwork();
		const bbox = [104.99, 20.99, 105.02, 21.02];
		await expect(network.read(center, bbox)).rejects.toThrow("LOCATION_UNCONFIRMED");
		expect(mock).not.toHaveBeenCalled();
		process.env.ROUTE_OSM_REUSE_POLICY = "fixture";
		await network.read(center, bbox, false, false, ["Quốc lộ 12A"]);
		const reference = new URL(String(mock.mock.calls[0][0])).searchParams.get("data");
		expect(reference).toContain("[highway=milestone]");
		expect(reference).toContain("way(bn.markers)[highway]");
		expect(reference).toContain(
			'[highway][~"^(name|official_name|name:vi|name:en|alt_name|ref)$"~'
		);
		await network.read(center);
		const hiking = new URL(String(mock.mock.calls[1][0])).searchParams.get("data");
		expect(hiking).toContain("path|footway|steps|pedestrian|track");
		expect(hiking).not.toContain("milestone");
		await network.read(center, bbox, false, false, ["đường lên đỉnh Mây Xanh"], true, ["Mây Xanh"]);
		const approach = new URL(String(mock.mock.calls[2][0])).searchParams.get("data");
		expect(approach).toContain("way(bn.joins)[highway]");
		expect(approach).toContain(".connections;");
		expect(approach).not.toContain("route~");
	} finally {
		mock.mockRestore();
		keys.forEach((key, i) => {
			if (original[i] === undefined) Reflect.deleteProperty(process.env, key);
			else process.env[key] = original[i];
		});
	}
});

it("uses a permitted road index for chainage and tolerates bounded staleness only after provider failure", async () => {
	const dir = await mkdtemp(join(tmpdir(), "ctms-index-"));
	const folder = "roads-index";
	const root = join(dir, folder);
	await mkdir(root);
	const crossing = [1, 104.999, 21.01, null];
	const gate = [2, 105.001, 21.01, null];
	const road = JSON.stringify([10, { name: "Mây Xanh", highway: "tertiary" }, [crossing, gate]]);
	const west = [
		road,
		JSON.stringify([11, { ref: "QL.8", highway: "trunk" }, [crossing, [3, 104.998, 21.01, null]]]),
	].join("\n");
	const east = [
		road,
		JSON.stringify([12, { highway: "service" }, [gate, [4, 105.002, 21.01, null]]]),
	].join("\n");
	const hash = (data: string) => createHash("sha256").update(data).digest("hex");
	const manifest = join(dir, "manifest.json");
	const publish = (age: number) =>
		writeFile(
			manifest,
			JSON.stringify({
				version: 1,
				folder,
				timestamp: new Date(Date.now() - age).toISOString(),
				tiles: { "1049_210": hash(west), "1050_210": hash(east) },
			})
		);
	const keys = [
		"ROUTE_OSM_REUSE_POLICY",
		"ROUTE_OSM_ROAD_INDEX",
		"ROUTE_OSM_EXTRACTS",
		"ROUTE_SAFETY_OVERPASS_FALLBACK_URL",
	];
	const original = keys.map((k) => process.env[k]);
	const mock = jest.spyOn(globalThis, "fetch").mockRejectedValue(Error("offline"));
	const read = () =>
		new TrailNetwork().read(
			center,
			[105, 21, 105.01, 21.02],
			false,
			false,
			["đường lên đỉnh Mây Xanh"],
			true,
			["Mây Xanh"]
		);
	try {
		for (const key of keys) Reflect.deleteProperty(process.env, key);
		process.env.ROUTE_OSM_ROAD_INDEX = dir;
		await writeFile(join(root, "1049_210"), west);
		await writeFile(join(root, "1050_210"), east);
		await publish(1000);
		await expect(read()).rejects.toThrow("LOCATION_UNCONFIRMED");
		process.env.ROUTE_OSM_REUSE_POLICY = "fixture";
		expect(
			(await read())
				.filter((e) => e.type === "way")
				.map((w) => w.id)
				.sort()
		).toEqual([10, 11, 12]);
		expect(mock).not.toHaveBeenCalled();
		await expect(new TrailNetwork().read(center)).rejects.toThrow("offline");
		await publish(90000000);
		await expect(read()).resolves.toMatchObject({ referenceFromSnapshot: true });
		await publish(8 * 86400000);
		await expect(read()).rejects.toThrow("offline");
		await publish(1000);
		await writeFile(join(root, "1049_210"), "");
		await expect(read()).rejects.toThrow("offline");
	} finally {
		mock.mockRestore();
		keys.forEach((key, i) => {
			if (original[i] === undefined) Reflect.deleteProperty(process.env, key);
			else process.env[key] = original[i];
		});
		await unlink(join(root, "1049_210"));
		await unlink(join(root, "1050_210"));
		await unlink(manifest);
		await rmdir(root);
		await rmdir(dir);
	}
});

it("serves pinned regional OSM data offline and rejects expired data", async () => {
	const dir = await mkdtemp(join(tmpdir(), "ctms-osm-"));
	const file = join(dir, "region.json");
	const keys = [
		"ROUTE_OSM_REUSE_POLICY",
		"ROUTE_OSM_EXTRACTS",
		"ROUTE_SAFETY_OVERPASS_FALLBACK_URL",
	];
	const original = keys.map((k) => process.env[k]);
	const mock = jest.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
	try {
		process.env.ROUTE_OSM_REUSE_POLICY = "fixture";
		Reflect.deleteProperty(process.env, "ROUTE_SAFETY_OVERPASS_FALLBACK_URL");
		for (const age of [60000, 90000000]) {
			const body = JSON.stringify({
				elements,
				osm3s: { timestamp_osm_base: new Date(Date.now() - age).toISOString() },
			});
			await writeFile(file, body);
			process.env.ROUTE_OSM_EXTRACTS = JSON.stringify([
				{ file, bbox: [104, 20, 106, 22], sha256: createHash("sha256").update(body).digest("hex") },
			]);
			const data = new TrailNetwork().read(center);
			if (age === 60000) {
				expect(paths(build(await data))[0].ids).toEqual([1, 2, 3]);
				expect(mock).not.toHaveBeenCalled();
			} else await expect(data).rejects.toThrow("offline");
		}
	} finally {
		mock.mockRestore();
		keys.forEach((k, i) => {
			if (original[i] === undefined) delete process.env[k];
			else process.env[k] = original[i];
		});
		await unlink(file);
		await rmdir(dir);
	}
});
