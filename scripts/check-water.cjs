// Bounded public control window only. Never print responses, credentials or user routes.
const hosts = [
	["primary", process.env.ROUTE_SAFETY_OVERPASS_URL || "https://overpass.private.coffee/api/interpreter"],
	["fallback", process.env.ROUTE_SAFETY_OVERPASS_FALLBACK_URL],
];
const box = "(15.1,108.8,15.11,108.81)";
const data = `[out:json][timeout:5];(node["natural"="spring"]${box};node["amenity"~"^(drinking_water|water_point)$"]${box};node["man_made"="water_well"]${box};way["waterway"~"^(stream|river)$"]${box};);out meta geom 1001;`;
async function check([source, endpoint]) {
	if (!endpoint) return;
	for (const method of ["POST", "GET"]) {
		const start = Date.now();
		const row = { source, method };
		try {
			const url = new URL(endpoint);
			if (url.protocol !== "https:" || url.username || url.password) throw Error();
			if (method === "GET") url.searchParams.set("data", data);
			const res = await fetch(url, {
				method, redirect: "manual", signal: AbortSignal.timeout(10000),
				headers: { Accept: "application/json", "User-Agent": "CTMS/0.1 (trekking route safety; nearby water mapping)" },
				body: method === "POST" ? new URLSearchParams({ data }) : undefined,
			});
			row.status = res.status;
			row.type = res.headers.get("content-type")?.split(";")[0];
			const text = await res.text();
			try {
				const json = JSON.parse(text);
				row.result = !Array.isArray(json?.elements) ? "INVALID" : json.remark ? "INCOMPLETE" : res.ok ? "JSON_OK" : "HTTP_ERROR";
				row.count = json?.elements?.length;
			} catch {
				row.result = /captcha|challenge-platform|anubis|checking your browser|just a moment/i.test(text)
					? "CHALLENGE" : /parse error|static error/i.test(text) ? "QUERY_ERROR"
					: /bad gateway|upstream/i.test(text) ? "GATEWAY" : "NON_JSON";
			}
			if (row.result !== "NON_JSON" && row.result !== "GATEWAY") break;
			if (![200,502].includes(res.status) || res.headers.has("retry-after")) break;
		} catch (e) {
			row.result = e.cause?.code || e.name;
			break;
		} finally {
			console.log(JSON.stringify({...row, ms: Date.now()-start}));
		}
	}
}
Promise.all(hosts.map(check));
