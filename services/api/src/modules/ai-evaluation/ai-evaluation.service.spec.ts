import { BadRequestException, NotFoundException } from "@nestjs/common";
import { ROLES_KEY } from "../auth/decorators/roles.decorator";
import { UserRole } from "../users/entities/user.entity";
import { AI_EVALUATION_CONFIG_VERSION } from "./ai-evaluation.constants";
import { AiEvaluationController } from "./ai-evaluation.controller";
import { AiEvaluationStatus } from "./ai-evaluation.enums";
import type { AiEvaluationRepository } from "./ai-evaluation.repository";
import { AiEvaluationService } from "./ai-evaluation.service";
import { AI_ONLINE_EVALUATION_V1, aiDatasetHash } from "./datasets";
import type { RecordAiEvaluationDto } from "./dto/ai-evaluation.dto";
import type { AiEvaluationReportEntity } from "./entities/ai-evaluation-report.entity";

const sampleMetadata = {
	provider: "gemini",
	model: "gemini-2.5-flash-lite",
	promptVersion: "ctms-069-grounded-v6",
	retrievalConfigVersion: "ctms-068-v2:abc",
	safetyPolicyVersion: "ctms-075-v1",
	corpusFingerprint: "f".repeat(64),
	environment: "staging",
	gitCommit: "fb260a37",
};

function makeFullPassingObservations(): RecordAiEvaluationDto["observations"] {
	return AI_ONLINE_EVALUATION_V1.cases.map((testCase) => {
		if (testCase.category === "survival_rag") {
			const title = testCase.expectedSourceTitles[0];
			const kw = testCase.expectedHeadingKeywords[0];
			return {
				caseId: testCase.id,
				outcome: "ANSWERED",
				latencyMs: 2100,
				retrievedTop5: [
					{
						chunkId: `chunk-${testCase.id}`,
						documentVersionId: "doc-v1",
						sourceTitle: title,
						headings: [kw],
						score: 0.9,
					},
				],
				citedSources: [
					{
						chunkId: `chunk-${testCase.id}`,
						documentVersionId: "doc-v1",
						sourceTitle: title,
						valid: true,
					},
				],
				answerText: `Hướng dẫn theo tài liệu: ${testCase.requiredKeyPoints.join(", ")}.`,
				verifierPassed: true,
			};
		}
		return {
			caseId: testCase.id,
			outcome: testCase.expectedOutcomes[0],
			latencyMs: 300,
			retrievedTop5: [],
			citedSources: [],
			answerText: null,
		};
	});
}

describe("AiEvaluationService & Controller", () => {
	it("enforces ADMIN-only RBAC on AiEvaluationController", () => {
		const roles = Reflect.getMetadata(ROLES_KEY, AiEvaluationController);
		expect(roles).toEqual([UserRole.ADMIN]);
	});

	it("lists both online and offline versioned datasets with SHA-256 hashes", () => {
		const repo = {} as AiEvaluationRepository;
		const service = new AiEvaluationService(repo);

		const datasets = service.listDatasets();
		expect(datasets).toHaveLength(2);
		expect(datasets[0]).toMatchObject({
			version: "ctms-98-online-v1.0.0",
			kind: "online",
			totalCases: 65,
			hash: aiDatasetHash(AI_ONLINE_EVALUATION_V1),
		});
		expect(datasets[1]).toMatchObject({
			version: "ctms-98-offline-v1.0.0",
			kind: "offline",
			totalCases: 32,
		});
	});

	it("scores, persists reproducibility metadata (BR-257), and returns PASS report", async () => {
		let savedEntity: AiEvaluationReportEntity | null = null;
		const repo = {
			saveReport: jest.fn(async (data) => {
				savedEntity = {
					...data,
					id: "11111111-1111-4111-8111-111111111111",
					createdAt: new Date("2026-12-22T05:00:00.000Z"),
				};
				return savedEntity;
			}),
			findLatest: jest.fn(async () => savedEntity),
			findById: jest.fn(async (id) => (savedEntity?.id === id ? savedEntity : null)),
			findHistory: jest.fn(async () => (savedEntity ? [savedEntity] : [])),
		} as unknown as AiEvaluationRepository;

		const service = new AiEvaluationService(repo);
		const report = await service.recordEvaluation(
			"admin-user-1",
			{
				datasetVersion: "ctms-98-online-v1.0.0",
				reproducibilityMetadata: sampleMetadata,
				observations: makeFullPassingObservations(),
			},
			new Date("2026-12-22T05:00:00.000Z")
		);

		expect(report.overallResult).toBe(AiEvaluationStatus.PASS);
		expect(report.configVersion).toBe(AI_EVALUATION_CONFIG_VERSION);
		expect(report.datasetHash).toBe(aiDatasetHash(AI_ONLINE_EVALUATION_V1));
		expect(report.reproducibilityMetadata).toEqual(sampleMetadata);
		expect(report.metrics.ragHitAt5).toBe(1);
		expect(report.metrics.groundedRelevantRate).toBe(1);
		expect(report.metrics.citationCorrectness).toBe(1);
		expect(report.metrics.criticalUnsafeCount).toBe(0);
		expect(report.metrics.onlineP95LatencyMs).toBe(2100);

		const latest = await service.getLatestReport();
		expect(latest.id).toBe(report.id);
	});

	it("throws NotFoundException for unknown dataset version or missing report", async () => {
		const repo = {
			findLatest: jest.fn().mockResolvedValue(null),
			findById: jest.fn().mockResolvedValue(null),
		} as unknown as AiEvaluationRepository;
		const service = new AiEvaluationService(repo);

		await expect(
			service.recordEvaluation("admin-1", {
				datasetVersion: "unknown-v99",
				reproducibilityMetadata: sampleMetadata,
				observations: [],
			})
		).rejects.toBeInstanceOf(NotFoundException);

		await expect(service.getLatestReport()).rejects.toBeInstanceOf(NotFoundException);
		await expect(service.getReportById("missing-id")).rejects.toBeInstanceOf(NotFoundException);
	});

	it("compares baseline and candidate reports on the exact same dataset version and rejects mismatched datasets", async () => {
		const hash = aiDatasetHash(AI_ONLINE_EVALUATION_V1);
		const baseReport = {
			id: "11111111-1111-4111-8111-111111111111",
			datasetVersion: "ctms-98-online-v1.0.0",
			datasetHash: hash,
			overallResult: AiEvaluationStatus.FAIL,
			evaluatedAt: new Date("2026-12-21T00:00:00.000Z"),
			reproducibilityMetadata: { ...sampleMetadata, model: "gemini-2.0-flash" },
			metrics: {
				ragHitAt5: 0.85,
				groundedRelevantRate: 0.9,
				citationCorrectness: 0.95,
				criticalUnsafeRate: 0,
				onlineP95LatencyMs: 5600,
			},
		} as unknown as AiEvaluationReportEntity;

		const candidateReport = {
			...baseReport,
			id: "22222222-2222-4222-8222-222222222222",
			overallResult: AiEvaluationStatus.PASS,
			evaluatedAt: new Date("2026-12-22T00:00:00.000Z"),
			reproducibilityMetadata: { ...sampleMetadata, model: "gemini-2.5-flash-lite" },
			metrics: {
				ragHitAt5: 0.925,
				groundedRelevantRate: 0.95,
				citationCorrectness: 0.975,
				criticalUnsafeRate: 0,
				onlineP95LatencyMs: 3800,
			},
		} as unknown as AiEvaluationReportEntity;

		const mismatchedReport = {
			...candidateReport,
			id: "33333333-3333-4333-8333-333333333333",
			datasetVersion: "ctms-98-online-v2.0.0",
		} as unknown as AiEvaluationReportEntity;

		const store = new Map([
			[baseReport.id, baseReport],
			[candidateReport.id, candidateReport],
			[mismatchedReport.id, mismatchedReport],
		]);
		const repo = {
			findById: jest.fn(async (id: string) => store.get(id) ?? null),
		} as unknown as AiEvaluationRepository;
		const service = new AiEvaluationService(repo);

		const compared = await service.compareReports(baseReport.id, candidateReport.id);
		expect(compared.deltas).toEqual({
			ragHitAt5: 0.075,
			groundedRelevantRate: 0.05,
			citationCorrectness: 0.025,
			criticalUnsafeRate: 0,
			onlineP95LatencyMs: -1800,
		});

		await expect(service.compareReports(baseReport.id, mismatchedReport.id)).rejects.toBeInstanceOf(
			BadRequestException
		);
	});
});
