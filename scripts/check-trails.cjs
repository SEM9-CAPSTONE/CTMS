// Read-only network probe. Does not establish access, suitability or safety.
const path = require("node:path");
const api = path.resolve(__dirname, "../services/api");
process.env.TS_NODE_PROJECT = path.join(api, "tsconfig.json");
require(require.resolve("ts-node/register/transpile-only", { paths: [api] }));
const { TrailNetwork, graph, paths, discoveryFailure } = require(
	path.join(api, "src/modules/trekking-routes/trail-network.ts")
);
const { foldPlace, relevantPlace } = require(
	path.join(api, "src/modules/trekking-routes/route-planning.controller.ts")
);
async function main() {
	const probeVK = process.argv.includes("--vk");
	const name = (
		process.argv.slice(2).find((arg) => !arg.startsWith("--")) ||
		process.env.CTMS_EXTERNAL_DESTINATION ||
		""
	)
		.trim()
		.normalize("NFC");
	if (!process.env.MAPTILER_API_KEY || foldPlace(name).length < 3)
		return console.log("MISSING_KEY_OR_DESTINATION");
	const url = new URL("https://api.maptiler.com/geocoding/" + encodeURIComponent(name) + ".json");
	url.search = new URLSearchParams({
		country: "vn",
		language: "vi",
		limit: "5",
		key: process.env.MAPTILER_API_KEY,
	});
	const res = await fetch(url, { signal: AbortSignal.timeout(5000), redirect: "error" });
	if (!res.ok) return console.log("MapTiler HTTP", res.status);
	const places = (await res.json()).features.filter(
		(f) =>
			relevantPlace(f, foldPlace(name)) && foldPlace(f.place_name.split(",")[0]) === foldPlace(name)
	);
	if (places.length !== 1) return console.log("EXACT_MATCHES", places.length);
	const { center, place_name } = places[0];
	if (!probeVK && !process.argv.includes("--osm")) {
		const { discoverLandmarks } = require(
			path.join(api, "src/modules/trekking-routes/maptiler-trails.ts")
		);
		const t = Date.now();
		const { state, errors, points, routes, diagnostics } = await discoverLandmarks({
			center,
			label: place_name,
			bbox: places[0].bbox,
		});
		console.log(
			JSON.stringify({
				place_name,
				ms: Date.now() - t,
				source: "MAPTILER",
				bbox: places[0].bbox ?? null,
				diagnostics,
				state,
				errors,
				points,
				routes: routes.map((r) => ({
					from: r.from.name,
					to: r.to.name,
					vertices: r.coordinates.length,
				})),
				assessment: "NOT_TESTED",
			})
		);
		if (routes.length) return;
		process.exitCode = 1;
		return;
	}
	if (probeVK) {
		// One public-place lookup in this process only. No fallback or local extract.
		process.env.ROUTE_SAFETY_OVERPASS_URL =
			"https://maps.vk.com/osm/tools/overpass/api/interpreter";
		delete process.env.ROUTE_SAFETY_OVERPASS_FALLBACK_URL;
		delete process.env.ROUTE_OSM_EXTRACTS;
		console.log("Overpass probe: maps.vk.com");
	}
	const start = Date.now();
	try {
		const data = await new TrailNetwork().read(center);
		const g = graph(data, place_name.split(",")[0], center);
		console.log(
			JSON.stringify({
				place_name,
				ms: Date.now() - start,
				stamp: new Date(data.stamp),
				edges: g.edges.length,
				starts: g.starts.size,
				ends: g.ends.size,
				connected: paths(g).length,
				landmarks: [...g.landmarks.values()].slice(0, 12),
				paths: paths(g)
					.slice(0, 3)
					.map((p) => ({
						vertices: p.ids.length,
						ways: p.ways,
						start: g.landmarks.get(p.ids[0]),
						end: g.landmarks.get(p.ids.at(-1)),
					})),
			})
		);
	} catch (e) {
		let control;
		if (e.fallback === "OVERPASS_TIMEOUT" && process.env.ROUTE_SAFETY_OVERPASS_FALLBACK_URL) {
			const t = Date.now();
			try {
				const target = new URL(process.env.ROUTE_SAFETY_OVERPASS_FALLBACK_URL);
				if (target.protocol !== "https:") throw Error();
				target.searchParams.set("data", "[out:json][timeout:3];node(1);out ids;");
				const r = await fetch(target, { signal: AbortSignal.timeout(6000), redirect: "error" });
				control = { http: r.status, json: r.ok && Array.isArray((await r.json()).elements) };
			} catch (err) {
				control = { error: discoveryFailure(err) };
			}
			control.ms = Date.now() - t;
		}
		console.log(
			JSON.stringify({
				control,
				place_name,
				ms: Date.now() - start,
				primary: e.primary || discoveryFailure(e),
				fallback: e.fallback,
			})
		);
		process.exitCode = 1;
	}
}
main().catch((e) => {
	console.error("MapTiler", discoveryFailure(e));
	process.exitCode = 1;
});
