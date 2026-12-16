import { discoverLandmarks } from "./maptiler-trails";
const key = process.env.MAPTILER_API_KEY;
afterEach(() => {
	jest.restoreAllMocks();
	if (key) process.env.MAPTILER_API_KEY = key;
	else Reflect.deleteProperty(process.env, "MAPTILER_API_KEY");
});
it.each(["wrong endpoint", "street", "outage", "gap"])("rejects %s", async (scenario) => {
	process.env.MAPTILER_API_KEY = "fixture";
	const make = (name: string, x: number, type: string) => ({
		id: name,
		place_name: name,
		center: [x, 21],
		place_type: [type],
		context: [{ country_code: "vn" }],
		relevance: 1,
	});
	const mock = jest.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
		if (scenario === "outage") return new Response("", { status: 429 });
		if (String(url).includes("/geocoding/"))
			return Response.json({
				features: [
					make("Cổng vào Rừng Xanh", 105.01, scenario === "street" ? "address" : "poi"),
					make("Thác Rừng Xanh", 105.014, "poi"),
				],
			});
		return Response.json({
			route: {
				legs: [
					{
						geometry: [
							[105.01, 21],
							[scenario === "gap" ? 105.1 : 105.012, 21],
							[scenario === "gap" ? 105.014 : 105.013, 21],
						],
					},
				],
			},
		});
	});
	const result = await discoverLandmarks({ center: [105, 21], label: "Rừng Xanh" });
	expect(result.routes).toHaveLength(0);
	expect(result.state).toBe(
		{
			"wrong endpoint": "ENDPOINT_MISMATCH",
			street: "NO_START",
			outage: "PROVIDER_UNAVAILABLE",
			gap: "INVALID_LEG",
		}[scenario]
	);
	if (scenario === "outage") expect(result.errors).toContain("GEOCODING_HTTP_429");
	if (scenario === "street") expect(mock).toHaveBeenCalledTimes(5);
});

it("finds a bilingual entrance and explains filtered features without leaking keys", async () => {
	process.env.MAPTILER_API_KEY = "secret-test-key";
	const mock = jest.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
		const poi = new URL(String(url)).searchParams.get("types") === "poi";
		return Response.json({
			features: poi
				? ["Rừng Xanh Visitor Centre", "Đình Rừng Xanh", "Cổng vào Rừng Khác"].map((name, i) => ({
						id: name,
						place_name: name,
						place_type: ["poi"],
						center: [105.01 + i * 0.01, 21],
						context: [{ short_code: "vn" }],
						relevance: 1,
					}))
				: [],
		});
	});
	const r = await discoverLandmarks({ center: [105, 21], label: "Rừng Xanh" });
	expect(r.state).toBe("NO_END");
	expect(r.points).toHaveLength(1);
	expect(r.diagnostics[0].rejected).toEqual({ ROLE: 1, SCOPE: 1 });
	expect(JSON.stringify(r)).not.toContain("secret-test-key");
	expect(r.diagnostics.slice(5).map((d) => d.query)).toEqual(["Viewpoint", "Waterfall", "Peak"]);
	expect(mock).toHaveBeenCalledTimes(8);
});

it("uses a scoped viewpoint category only after finding a start without an end", async () => {
	process.env.MAPTILER_API_KEY = "fixture";
	const mock = jest.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
		const u = new URL(String(url));
		if (u.pathname.includes("routing"))
			return Response.json({
				route: {
					legs: [
						{
							geometry: [
								[105.01, 21],
								[105.012, 21],
								[105.014, 21],
							],
						},
					],
				},
			});
		const end = u.pathname.includes("Viewpoint") && u.searchParams.get("language") === "en";
		return Response.json({
			features: [
				{
					id: end ? "v" : "s",
					place_name: end ? "Mỏm Đá" : "Trung tâm du khách Rừng Xanh",
					properties: { categories: end ? ["viewpoint"] : [] },
					place_type: ["poi"],
					center: [end ? 105.014 : 105.01, 21],
					context: [{ short_code: "vn" }],
					relevance: 1,
				},
			],
		});
	});
	const r = await discoverLandmarks({
		label: "Rừng Xanh",
		center: [105, 21],
		bbox: [104.99, 20.99, 105.02, 21.02],
	});
	expect(r.routes).toHaveLength(1);
	expect(r.routes[0].to.name).toBe("Mỏm Đá");
	expect(mock).toHaveBeenCalledTimes(9);
});
