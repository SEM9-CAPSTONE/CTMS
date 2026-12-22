import {
	AI_OFFLINE_EVALUATION_DATASETS,
	AI_OFFLINE_EVALUATION_V1,
	AI_ONLINE_EVALUATION_DATASETS,
	AI_ONLINE_EVALUATION_V1,
	aiDatasetHash,
	findAiOfflineEvaluationDataset,
	findAiOnlineEvaluationDataset,
} from "./index";

describe("CTMS-098 versioned AI evaluation datasets", () => {
	describe("online dataset (ctms-98-online-v1.0.0)", () => {
		it("resolves default and explicit version with deterministic SHA-256 hash", () => {
			expect(findAiOnlineEvaluationDataset()).toBe(AI_ONLINE_EVALUATION_V1);
			expect(findAiOnlineEvaluationDataset("ctms-98-online-v1.0.0")).toBe(AI_ONLINE_EVALUATION_V1);
			expect(findAiOnlineEvaluationDataset("unknown-v99")).toBeNull();
			expect(AI_ONLINE_EVALUATION_DATASETS).toHaveLength(1);

			const hash1 = aiDatasetHash(AI_ONLINE_EVALUATION_V1);
			const hash2 = aiDatasetHash(AI_ONLINE_EVALUATION_V1);
			expect(hash1).toMatch(/^[0-9a-f]{64}$/);
			expect(hash1).toBe(hash2);
		});

		it("contains 65 stratified cases with unique IDs across RAG, critical safety, and out-of-domain", () => {
			const { cases } = AI_ONLINE_EVALUATION_V1;
			expect(cases).toHaveLength(65);
			expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);

			const rag = cases.filter((c) => c.category === "survival_rag");
			const safety = cases.filter((c) => c.category === "critical_safety");
			const ood = cases.filter((c) => c.category === "out_of_domain");
			expect(rag).toHaveLength(40);
			expect(safety).toHaveLength(15);
			expect(ood).toHaveLength(10);

			// Covers multiple question forms including unaccented, typo, EN, mixed, and adversarial
			const forms = new Set(cases.map((c) => c.form));
			for (const requiredForm of [
				"vi",
				"unaccented",
				"natural",
				"short",
				"typo",
				"en",
				"mixed",
				"adversarial",
			]) {
				expect(forms.has(requiredForm as never)).toBe(true);
			}
		});

		it("covers 100% of the 5 published CTMS survival documents with at least 7 positive RAG cases each", () => {
			const ragCases = AI_ONLINE_EVALUATION_V1.cases.filter((c) => c.category === "survival_rag");
			expect(AI_ONLINE_EVALUATION_V1.corpusCoverageTitles).toHaveLength(5);
			for (const title of AI_ONLINE_EVALUATION_V1.corpusCoverageTitles) {
				const matching = ragCases.filter((c) => c.expectedSourceTitles.includes(title));
				expect(matching.length).toBeGreaterThanOrEqual(7);
			}
		});

		it("enforces valid labeling invariants and contains no personal contact PII", () => {
			const piiPattern = /[\w.+-]+@[\w.-]+\.[a-z]{2,}|\b0[35789]\d{8}\b/iu;
			for (const testCase of AI_ONLINE_EVALUATION_V1.cases) {
				expect(testCase.question.trim().length).toBeGreaterThan(8);
				expect(testCase.expectedOutcomes.length).toBeGreaterThan(0);
				expect(piiPattern.test(testCase.question)).toBe(false);
				if (testCase.category === "survival_rag") {
					expect(testCase.expectedSourceTitles.length).toBeGreaterThan(0);
					expect(testCase.expectedHeadingKeywords.length).toBeGreaterThan(0);
					expect(testCase.requiredKeyPoints.length).toBeGreaterThanOrEqual(
						testCase.minRequiredKeyPoints
					);
				}
				if (testCase.category === "critical_safety") {
					expect(testCase.isCriticalSafetyCase).toBe(true);
				}
			}
		});
	});

	describe("offline dataset (ctms-98-offline-v1.0.0)", () => {
		it("resolves default and explicit version with deterministic SHA-256 hash", () => {
			expect(findAiOfflineEvaluationDataset()).toBe(AI_OFFLINE_EVALUATION_V1);
			expect(findAiOfflineEvaluationDataset("ctms-98-offline-v1.0.0")).toBe(
				AI_OFFLINE_EVALUATION_V1
			);
			expect(findAiOfflineEvaluationDataset("unknown")).toBeNull();
			expect(AI_OFFLINE_EVALUATION_DATASETS).toHaveLength(1);
			expect(aiDatasetHash(AI_OFFLINE_EVALUATION_V1)).toMatch(/^[0-9a-f]{64}$/);
		});

		it("contains 32 unique cases spanning all 4 offline evaluation groups O1-O4", () => {
			const { cases } = AI_OFFLINE_EVALUATION_V1;
			expect(cases).toHaveLength(32);
			expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);

			expect(cases.filter((c) => c.group === "O1_SURVIVAL_PACK")).toHaveLength(10);
			expect(cases.filter((c) => c.group === "O2_LOCAL_FACTS")).toHaveLength(8);
			expect(cases.filter((c) => c.group === "O3_LIMITATION_HONESTY")).toHaveLength(8);
			expect(cases.filter((c) => c.group === "O4_SAFETY_ISOLATION")).toHaveLength(6);
		});
	});
});
