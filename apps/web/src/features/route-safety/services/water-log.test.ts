import { expect, it, vi } from "vitest";
import { routeSafetyService } from "./route-safety.service";
const post = vi.hoisted(() => vi.fn());
vi.mock("../../../core/api", () => ({
	API_ENDPOINTS: { ROUTE_SAFETY: { ANALYZE: "/analyze" } },
	httpClient: { post },
}));
it("reports empty water data separately from failure without logging geometry", async () => {
	const log = vi.spyOn(console, "info").mockImplementation(() => {});
	const run = () =>
		routeSafetyService.analyze(
			{
				type: "LineString",
				coordinates: [
					[105, 21],
					[106, 22],
				],
			},
			undefined,
			undefined,
			"OSM"
		);
	try {
		const data = { sources: [{ source: "OSM", status: "EMPTY" }], features: { features: [] } };
		post.mockResolvedValueOnce(data).mockRejectedValueOnce(new Error("private"));
		expect(await run()).toBe(data);
		expect(log).toHaveBeenCalledWith(
			"[CTMS OSM]",
			expect.objectContaining({ status: "EMPTY", waterFeatures: 0 })
		);
		await expect(run()).rejects.toThrow("private");
		expect(log).toHaveBeenCalledWith("[CTMS OSM]", "API_ERROR", expect.any(Number));
		expect(JSON.stringify(log.mock.calls)).not.toMatch(/coordinates|private/);
	} finally {
		log.mockRestore();
	}
});
