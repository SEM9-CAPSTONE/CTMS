import {
	fictionalPackageCore,
	fictionalPackageSafety,
} from "../../../test/support/offline-package-fixture";
import { OFFLINE_COVERAGE_V1, loadOfflineCoveragePolicy } from "./coverage-policy-v1";
import { packageCoverageMatrix } from "./package-coverage";
import { PackageEligibilityValidator, TripSafetyContextResolver } from "./package-policy";

describe("system coverage policy", () => {
	it("loads all mandatory topics without administrative approval or source mappings", () => {
		const policy = loadOfflineCoveragePolicy();
		expect(policy?.baselineTopics).toHaveLength(7);
		expect(policy?.conditionTopics).toHaveLength(8);
		expect(policy?.requiredConditions).toEqual(["overnight"]);
		expect(policy?.hazardTopics).toHaveLength(7);
		expect(policy?.approvalId).toBeUndefined();
		expect(policy?.requireCheckpoints).toBe(false);
		expect(policy?.guidanceRules).toBeUndefined();
		expect(policy?.configurationSha256).toMatch(/^[a-f0-9]{64}$/);
	});
	it("retains UNKNOWN optional evidence and requires its topic only when confirmed", () => {
		const input = fictionalPackageSafety();
		const policy = loadOfflineCoveragePolicy();
		if (!policy) throw new Error("Configured policy missing");
		input.policy = policy;
		input.guidance = [];
		const core = fictionalPackageCore();
		const resolver = new TripSafetyContextResolver();
		let context = resolver.resolve(core, input);
		expect(context.conditions.find((row) => row.code === "water_crossing")).toMatchObject({
			state: "UNKNOWN",
			evidenceRef: null,
		});
		const check = () =>
			new PackageEligibilityValidator().validate(core, input, context, [], [], Date.now());
		expect(check).toThrow("GUIDANCE_COVERAGE_INCOMPLETE");
		expect(check).not.toThrow("CONTEXT_UNKNOWN");
		expect(packageCoverageMatrix(policy, context, [], []).map((row) => row.topic)).not.toContain(
			"water_crossing_safety"
		);
		input.conditionEvidence.push({
			code: "water_crossing",
			state: "CONFIRMED",
			evidenceRef: "route-evidence",
		});
		context = resolver.resolve(core, input);
		expect(packageCoverageMatrix(policy, context, [], [])).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ topic: "water_crossing_safety", coverage: "MISSING" }),
			])
		);
	});
	it("rejects missing, unsupported, ambiguous and incomplete configuration", () => {
		expect(loadOfflineCoveragePolicy(null)).toBeNull();
		expect(loadOfflineCoveragePolicy({ ...OFFLINE_COVERAGE_V1, version: "unknown" })).toBeNull();
		expect(
			loadOfflineCoveragePolicy({ ...OFFLINE_COVERAGE_V1, baselineTopics: ["trekking"] })
		).toBeNull();
		expect(
			loadOfflineCoveragePolicy({
				...OFFLINE_COVERAGE_V1,
				requiredGovernmentSources: ["NCHMF", "OSM"],
			})
		).toBeNull();
		expect(
			loadOfflineCoveragePolicy({
				...OFFLINE_COVERAGE_V1,
				topicRules: [
					...OFFLINE_COVERAGE_V1.topicRules,
					{ topic: "other", headings: ["emergency response"] },
				],
			})
		).toBeNull();
	});
	it("reports exact source provenance and missing coverage", () => {
		const input = fictionalPackageSafety();
		if (!input.policy) throw new Error("Fixture policy missing");
		input.policy.baselineTopics.push("basic_first_aid");
		const context = new TripSafetyContextResolver().resolve(fictionalPackageCore(), input);
		const rows = packageCoverageMatrix(input.policy, context, [], input.guidance);
		expect(rows.find((row) => row.topic === "basic_first_aid")).toEqual({
			topic: "basic_first_aid",
			triggers: ["baseline"],
			coverage: "MISSING",
			sources: [],
		});
		expect(rows.find((row) => row.topic === "trekking")?.sources[0].chunkSetId).toBe(
			"fictional-chunk-set"
		);
	});
});
