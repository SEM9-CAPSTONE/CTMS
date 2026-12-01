import { fictionalPackageCore } from "../../../test/support/offline-package-fixture";
import { PackageReason } from "./offline-packages.types";
import type { PackageHazardCollector } from "./package-hazard-collector";
import { PublishedOfflineSafetySources } from "./published-offline-safety-sources";

describe("published source database read", () => {
	const collector = { collect: jest.fn() };
	const adapter = new PublishedOfflineSafetySources(collector as unknown as PackageHazardCollector);
	it("collects upstream before the transactional read", async () => {
		await adapter.prepare("trip");
		expect(collector.collect).toHaveBeenCalledWith("trip");
	});
	it("loads the repository policy without a database approval and keeps missing feeds unavailable", async () => {
		const manager = { query: jest.fn().mockResolvedValue([]) };
		const result = await adapter.read(manager as never, fictionalPackageCore(), true);
		expect(result.policy?.configurationSha256).toMatch(/^[a-f0-9]{64}$/);
		expect(result.policy?.approvalId).toBeUndefined();
		expect(result.blockers).toEqual([PackageReason.HAZARD_FEED_UNAVAILABLE]);
		expect(result.feeds).toEqual([]);
		expect(manager.query.mock.calls[0][0]).toContain("IN SHARE MODE NOWAIT");
		expect(manager.query.mock.calls[1][0]).toContain("ORDER BY id FOR SHARE");
	});
	it.each(["EMPTY", "PARTIAL", "UNAVAILABLE"] as const)(
		"preserves the %s authoritative result",
		async (status) => {
			const manager = {
				query: jest
					.fn()
					.mockResolvedValueOnce([])
					.mockResolvedValueOnce([
						{
							source_id: "NCHMF",
							snapshot: {
								source: {
									source: "NCHMF",
									status,
									checkedAt: "2026-01-01T00:00:00Z",
									validUntil: null,
									dataTime: null,
								},
								candidates: [],
							},
						},
					])
					.mockResolvedValueOnce([]),
			};
			const result = await adapter.read(manager as never, fictionalPackageCore(), false);
			expect(result.feeds[0].status).toBe(status);
			expect(result.feeds[0].validUntil).toBeNull();
			expect(result.hazards).toEqual([]);
		}
	);
});
