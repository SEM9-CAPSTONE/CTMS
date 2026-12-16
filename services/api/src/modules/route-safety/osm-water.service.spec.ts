import { OsmWaterService, waterFailure } from "./osm-water.service";
it("shares a failed request and reports both upstreams during cooldown", async () => {
	const mock = jest
		.spyOn(globalThis, "fetch")
		.mockResolvedValueOnce(new Response(null, { status: 502 }))
		.mockResolvedValueOnce(new Response(null, { status: 503 }));
	const service = new OsmWaterService(
		new ConfigService({
			ROUTE_SAFETY_OVERPASS_URL: "https://primary.invalid/api/interpreter",
			ROUTE_SAFETY_OVERPASS_FALLBACK_URL: "https://backup.invalid/api/interpreter",
		})
	);
	const run = () =>
		service.collect(
			{
				type: "LineString",
				coordinates: [
					[105, 21],
					[105.2, 21.2],
				],
			},
			300
		);
	try {
		const results = await Promise.all([run(), run()]);
		results.push(await run());
		expect(results.map((x) => x.source.status)).toEqual([
			"UNAVAILABLE",
			"UNAVAILABLE",
			"UNAVAILABLE",
		]);
		expect(mock).toHaveBeenCalledTimes(2);
		expect(new URL(String(mock.mock.calls[1][0])).hostname).toBe("backup.invalid");
	} finally {
		mock.mockRestore();
	}
});
import { ConfigService } from "@nestjs/config";
import { waterData } from "./osm-water-query";
it("recovers from HTML once without forwarding primary credentials", async () => {
	const mock = jest
		.spyOn(globalThis, "fetch")
		.mockResolvedValueOnce(new Response("<html>unavailable</html>"))
		.mockResolvedValueOnce(Response.json({ elements: [{ type: "node", id: 1 }] }));
	try {
		const config = new ConfigService({
			ROUTE_SAFETY_OVERPASS_URL: "https://primary.invalid/api/interpreter?token=secret",
			ROUTE_SAFETY_OVERPASS_FALLBACK_URL: "https://backup.invalid/api/interpreter",
		});
		const result = await waterData(config, [105, 21, 105.2, 21.2], new AbortController().signal);
		expect(result.elements).toHaveLength(1);
		expect(mock).toHaveBeenCalledTimes(2);
		const [target, init] = mock.mock.calls[1];
		expect(String(target)).toBe("https://backup.invalid/api/interpreter");
		expect(String(init?.body)).toEqual(String(mock.mock.calls[0][1]?.body));
		expect(String(init?.body)).not.toContain("secret");
	} finally {
		mock.mockRestore();
	}
});

it.each([
	["<html>secret</html>", "HTTP_200_HTML"],
	["<?xml version='1.0'?><osm/>", "HTTP_200_XML"],
	["<html>parse error: secret</html>", "HTTP_200_QUERY_ERROR"],
	["{", "HTTP_200_MALFORMED_JSON"],
	["{}", "OVERPASS_SCHEMA"],
	['{"elements":[],"remark":"Query timed out secret"}', "OVERPASS_TIMEOUT"],
	['{"elements":[]}', "EMPTY"],
])("classifies water responses %s", async (body, expected) => {
	const fetchMock = jest.spyOn(globalThis, "fetch").mockResolvedValue(new Response(body));
	try {
		const outcome = await waterData(
			new ConfigService(),
			[105, 21, 105.2, 21.2],
			new AbortController().signal
		).then(() => "EMPTY", waterFailure);
		expect(outcome).toBe(expected);
		expect(fetchMock).toHaveBeenCalledTimes(1);
		const [url, init] = fetchMock.mock.calls[0];
		expect(String(url)).not.toContain("data=");
		expect(init?.method).toBe("POST");
		expect((init?.body as URLSearchParams).get("data")).toContain("[out:json]");
	} finally {
		fetchMock.mockRestore();
	}
});
it("reports both provider failures without URLs or tokens", () => {
	const dns = Object.assign(new Error("secret-url"), { cause: { code: "ENOTFOUND" } });
	const limited = Object.assign(new Error("secret-token"), { status: 429 });
	expect(waterFailure(new AggregateError([dns, limited]))).toBe(
		"map=ENOTFOUND overpass=RATE_LIMITED_429"
	);
	expect(waterFailure(new SyntaxError("secret-body"))).toBe("INVALID_RESPONSE");
	expect(waterFailure(new DOMException("secret", "TimeoutError"))).toBe("TIMEOUT");
});
