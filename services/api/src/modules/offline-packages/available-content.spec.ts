import type { EntityManager } from "typeorm";
import {
	fictionalPackageCore,
	fictionalPackageSafety,
} from "../../../test/support/offline-package-fixture";
import type { OfflineSafetySources } from "./offline-packages.types";
import { PackageReason } from "./offline-packages.types";
import type { PackageCoreReader } from "./package-core.reader";
import {
	ApprovedGuidanceSelector,
	EligibleHazardResolver,
	PackageEligibilityValidator,
	TripSafetyContextResolver,
	canonical,
	digest,
	selectedSourceFingerprint,
} from "./package-policy";
import { PublishedPackageFreshnessSource } from "./published-package-freshness.source";

describe("packages from available published content", () => {
	const resolver = new TripSafetyContextResolver();
	const validator = new PackageEligibilityValidator();
	const hazardResolver = new EligibleHazardResolver();
	const selector = new ApprovedGuidanceSelector();
	const core = fictionalPackageCore();
	it("allows an empty guidance library and a partial provider without inventing missing topics", () => {
		const input = fictionalPackageSafety();
		input.guidance = [];
		input.feeds[0].status = "PARTIAL";
		input.blockers = [PackageReason.HAZARD_FEED_UNAVAILABLE];
		const warnings = validator.validateAvailable(
			core,
			input,
			resolver.resolve(core, input),
			[],
			[],
			Date.now()
		);
		expect(warnings).toContain(PackageReason.HAZARD_FEED_UNAVAILABLE);
		expect(warnings.some((code) => code.startsWith("GUIDANCE_"))).toBe(false);
	});
	it.each([
		PackageReason.CORE_INCOMPLETE,
		PackageReason.PERSONAL_DATA_FORBIDDEN,
		PackageReason.GUIDANCE_POLICY_UNAVAILABLE,
	])("still rejects %s", (reason) => {
		const input = fictionalPackageSafety();
		input.blockers = [reason];
		expect(() =>
			validator.validateAvailable(core, input, resolver.resolve(core, input), [], [], Date.now())
		).toThrow(reason);
	});
	it("keeps unchanged content usable with unknown warning coverage, but rejects changed publications", async () => {
		const input = fictionalPackageSafety();
		input.guidance = [];
		input.feeds[0].status = "PARTIAL";
		input.feeds[0].validUntil = null;
		const manifest = {
			snapshots: {
				core: digest(canonical(core)),
				sources: selectedSourceFingerprint(input, [], []),
			},
		};
		const manager = {
			query: jest.fn().mockResolvedValue([{ manifest }]),
		} as unknown as EntityManager;
		const source = new PublishedPackageFreshnessSource(
			{ read: jest.fn().mockResolvedValue(input) } as unknown as OfflineSafetySources,
			{ read: jest.fn().mockResolvedValue(core) } as unknown as PackageCoreReader,
			resolver,
			hazardResolver,
			selector,
			validator
		);
		expect(await source.read(manager, core.tripId, "package")).toMatchObject({
			state: "current",
			expiresAt: null,
			reasonCodes: [],
			warningCodes: [PackageReason.HAZARD_FEED_UNAVAILABLE],
		});
		manifest.snapshots.sources = "old-publication";
		expect(await source.read(manager, core.tripId, "package")).toMatchObject({
			state: "expired",
			reasonCodes: ["SOURCE_CHANGED"],
		});
	});
});
