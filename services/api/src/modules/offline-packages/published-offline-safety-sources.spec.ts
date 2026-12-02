import { fictionalPackageCore } from "../../../test/support/offline-package-fixture";
import { PackageReason } from "./offline-packages.types";
import type { PackageHazardCollector } from "./package-hazard-collector";
import { PublishedOfflineSafetySources } from "./published-offline-safety-sources";

describe("published source database read", () => {
	const collector = { collect: jest.fn(), proximityMeters: 300 };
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
					.mockResolvedValueOnce([])
					.mockResolvedValue([]),
			};
			const result = await adapter.read(manager as never, fictionalPackageCore(), false);
			expect(result.feeds[0].providerStatus).toBe(status);
			expect(result.feeds[0].status).toBe(status === "EMPTY" ? "STALE" : status);
			expect(result.feeds[0].validUntil).toBeNull();
			expect(result.hazards).toEqual([]);
		}
	);
	it.each([
		["VNDMS", "VNDMS", "representative_event_location"],
		["NCHMF", "VNDMS", "administrative_warning_area"],
	])(
		"blocks an active %s snapshot whose candidate has unusable scope or provenance",
		async (sourceId, candidateSource, geometryRole) => {
			const checkedAt = "2026-01-01T00:00:00Z";
			const validUntil = "2099-01-01T00:00:00Z";
			const core = fictionalPackageCore();
			const scoped = sourceId === candidateSource;
			const manager = {
				query: jest
					.fn()
					.mockResolvedValueOnce([])
					.mockResolvedValueOnce([
						{
							source_id: sourceId,
							snapshot: {
								routeGeometry: core.geometry,
								proximityMeters: 300,
								source: { source: sourceId, status: "LIVE", checkedAt, validUntil },
								candidates: [
									{
										source: candidateSource,
										sourceType: "OFFICIAL_CURRENT",
										id: "provider-warning",
										sourceReference: "https://example.org/warning",
										hazardType: "landslide",
										lifecycleStatus: "ACTIVE",
										geometry: { type: "Point", coordinates: [108, 16] },
										geometryRole,
										validFrom: checkedAt,
										validUntil,
									},
								],
							},
						},
					])
					.mockResolvedValueOnce(
						scoped ? [{ index: 0, intersects: false, distanceMeters: 50 }] : []
					)
					.mockResolvedValueOnce([])
					.mockResolvedValue([]),
			};
			const result = await adapter.read(manager as never, core, false);
			expect(result.blockers).toContain(PackageReason.HAZARD_FEED_INVALID);
			expect(result.hazards).toEqual([]);
			expect(manager.query).toHaveBeenCalledTimes(scoped ? 5 : 4);
			if (scoped)
				expect(result.informationalWarnings?.[0].limitations).toContain("AFFECTED_AREA_UNKNOWN");
		}
	);
});
