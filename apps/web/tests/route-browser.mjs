import { chromium, expect } from "@playwright/test";
import { createServer } from "vite";
let input = "";
for await (const chunk of process.stdin) input += chunk;
const data = JSON.parse(input);
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(data.api)) throw Error("Expected isolated server");
process.env.VITE_API_BASE_URL = "/api";
const server = await createServer({
	server: {
		host: "127.0.0.1",
		port: 5197,
		strictPort: true,
		open: false,
		proxy: { "/api": data.api },
	},
});
let browser;
try {
	await server.listen();
	const base = "http://127.0.0.1:5197";
	browser = await chromium.launch({
		executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
		args: ["--enable-unsafe-swiftshader"],
	});
	for (const role of ["host", "admin"]) {
		const user = {
			id: role === "host" ? data.owner : data.reviewer,
			email: role + "@ctms.local",
			role,
			roles: [role],
			status: "active",
			createdAt: new Date().toISOString(),
		};
		const page = await browser.newPage({
			storageState: {
				cookies: [],
				origins: [
					{
						origin: base,
						localStorage: [
							{ name: "accessToken", value: data[role] },
							{ name: "authUser", value: JSON.stringify(user) },
						],
					},
				],
			},
		});
		page.setDefaultTimeout(15000);
		const terms = page.getByRole("dialog", { name: "Cập nhật Điều khoản sử dụng", exact: true });
		await page.addLocatorHandler(terms, async () => {
			await terms.getByRole("button", { name: "Để sau", exact: true }).click();
			console.log(role, "Deferred terms reminder");
		});
		page.on("requestfailed", (r) => {
			if (r.failure()?.errorText.includes("NAME_NOT_RESOLVED"))
				console.warn("DNS", new URL(r.url()).hostname);
		});
		const button = (name) => page.getByRole("button", { name, exact: true });
		const patch = async (path, name) => {
			await expect(button(name)).toBeVisible();
			await expect(button(name)).toBeEnabled();
			const [res] = await Promise.all([
				page.waitForResponse(
					(r) =>
						r.request().method() === "PATCH" &&
						new URL(r.url()).pathname.endsWith("/" + data.id + "/" + path)
				),
				button(name).click(),
			]);
			expect(res.ok(), path + " HTTP " + res.status()).toBeTruthy();
		};
		if (role === "host") {
			await page.goto(base + "/host/trekking-routes/create");
			await expect(page.getByTestId("route-map-surface")).toBeVisible({ timeout: 20000 });
			await expect(button("Lưu nháp")).toBeVisible();
			if (data.destination) {
				await page.locator("#trek-location").fill(data.destination);
				const place = page
					.locator('button[data-source="MAP"]')
					.filter({ hasText: data.destination });
				await expect(place).toHaveCount(1, { timeout: 10000 });
				const [response] = await Promise.all([
					page.waitForResponse((r) => r.url().endsWith("/trekking-routes/suggestions"), {
						timeout: 110000,
					}),
					place.click(),
				]);
				if (!response.ok()) throw Error("DISCOVERY_HTTP_" + response.status());
				const result = await response.json();
				if (!Array.isArray(result?.items)) throw Error("DISCOVERY_INVALID_RESPONSE");
				const external = result.items.filter((x) => ["MAPTILER", "OSM"].includes(x.source));
				const candidate = external.find((x) => x.eligible === true);
				const diagnostic = JSON.stringify({
					state: result.state,
					discovery: result.discovery,
					sources: result.sources,
					graph: result.context?.counts,
					externalCandidates: external.length,
					access: external.map((x) => [x.access, x.assessment, x.eligible]),
				});
				process.send?.({ discovery: diagnostic });
				if (!candidate) {
					const reason = external.length ? "NO_SELECTABLE_EXTERNAL_ROUTE" : "NO_EXTERNAL_CANDIDATE";
					throw Error(reason + " " + diagnostic);
				}
				if (!Number.isFinite(candidate.lengthMeters))
					throw Error("INVALID_LENGTH_METERS " + diagnostic);
				console.log(
					JSON.stringify({
						sources: result.sources,
						edges: result.context?.edges?.length,
						candidates: result.items?.map((x) => ({
							source: x.source,
							meters: x.lengthMeters,
							vertices: x.geometry?.coordinates?.length,
							assessment: x.assessment,
							assessmentAvailable: x.assessmentAvailable,
							terrainStatus: x.terrainStatus,
							ways: x.ways,
							minutes: x.expectedDurationMinutes,
							ascent: x.ascent,
						})),
					})
				);
				expect(candidate.lengthMeters).toBeGreaterThan(0);
				expect(candidate.assessmentAvailable).toBe(true);
				expect(candidate.expectedDurationMinutes, "INVALID_DURATION_MINUTES").toBeGreaterThan(0);
				if (candidate.source === "MAPTILER") {
					expect(candidate.from.start).toBe(true);
					expect(candidate.to.start).toBe(false);
					expect(candidate.from.ref).not.toEqual(candidate.to.ref);
					expect(candidate.geometry.coordinates.length).toBeGreaterThan(2);
				} else expect(candidate.ways?.length, "MISSING_OSM_WAYS").toBeGreaterThan(0);
				await page.locator(`button[data-source="${candidate.source}"]`).first().waitFor();
				await page
					.locator(`button[data-source="${candidate.source}"]`)
					.nth(result.items.filter((x) => x.source === candidate.source).indexOf(candidate))
					.click();
				await button("Sử dụng tuyến này").click();
				await page.locator('input[name="name"]').fill("Hành trình qua rừng");
				const [saved] = await Promise.all([
					page.waitForResponse(
						(r) => r.request().method() === "POST" && r.url().endsWith("/trekking-routes")
					),
					button("Lưu nháp").click(),
				]);
				expect(saved.status()).toBe(201);
				expect(saved.request().postDataJSON().geometry.coordinates).toEqual(
					candidate.geometry.coordinates
				);
				expect(saved.request().postDataJSON().sourceRouteId).toBeUndefined();
				await page.close();
				break;
			}
			await page.goto(base + "/host/trekking-routes/" + data.id);
			await page.reload();
			await expect(page.getByText("Hành trình ven suối", { exact: true }).first()).toBeVisible();
			await button("Chỉnh sửa").click();
			await expect(page.locator('input[name="name"]')).toHaveValue("Hành trình ven suối");
			await patch("submit-for-approval", "Gửi duyệt");
		} else {
			await page.goto(base + "/admin/trekking-routes");
			await button("Xem xét tuyến Hành trình ven suối").click();
			await button("Ra quyết định").click();
			await patch("review", "Xác nhận quyết định");
		}
		await expect(page.locator("body")).not.toContainText("NaN");
		await page.close();
	}
} finally {
	await browser?.close();
	await server.close();
}
