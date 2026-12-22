import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import {
	AI_EVALUATION_CONFIG_VERSION,
	AI_EVALUATION_HISTORY_LIMIT,
	AI_EVALUATION_MAX_HISTORY_LIMIT,
} from "./ai-evaluation.constants";
import { type AiOfflinePackageReport, evaluateAiDataset } from "./ai-evaluation.metrics";
// biome-ignore lint/style/useImportType: Nest runtime DI metadata
import { AiEvaluationRepository } from "./ai-evaluation.repository";
import {
	AI_OFFLINE_EVALUATION_DATASETS,
	AI_ONLINE_EVALUATION_DATASETS,
	aiDatasetHash,
	findAiOnlineEvaluationDataset,
} from "./datasets";
import {
	type AiDatasetSummaryDto,
	type AiEvaluationComparisonDto,
	type AiEvaluationReportResponseDto,
	type RecordAiEvaluationDto,
	toAiEvaluationReportDto,
} from "./dto/ai-evaluation.dto";

/**
 * CTMS-098 (BR-254, BR-257): evaluates the AI Survival Assistant against versioned
 * datasets and approved V3 release gates, persists traceable reports, reports offline
 * coverage separately by package/version, and compares baseline vs candidate runs.
 */
@Injectable()
export class AiEvaluationService {
	constructor(private readonly repository: AiEvaluationRepository) {}

	listDatasets(): AiDatasetSummaryDto[] {
		const online: AiDatasetSummaryDto[] = AI_ONLINE_EVALUATION_DATASETS.map((dataset) => {
			const breakdown: Record<string, number> = {};
			for (const c of dataset.cases) {
				breakdown[c.category] = (breakdown[c.category] ?? 0) + 1;
			}
			return {
				version: dataset.version,
				kind: "online",
				status: dataset.status,
				description: dataset.description,
				approvedBy: dataset.approvedBy,
				approvedAt: dataset.approvedAt,
				hash: aiDatasetHash(dataset),
				totalCases: dataset.cases.length,
				breakdown,
			};
		});

		const offline: AiDatasetSummaryDto[] = AI_OFFLINE_EVALUATION_DATASETS.map((dataset) => {
			const breakdown: Record<string, number> = {};
			for (const c of dataset.cases) {
				breakdown[c.group] = (breakdown[c.group] ?? 0) + 1;
			}
			return {
				version: dataset.version,
				kind: "offline",
				status: dataset.status,
				description: dataset.description,
				approvedBy: dataset.approvedBy,
				approvedAt: dataset.approvedAt,
				hash: aiDatasetHash(dataset),
				totalCases: dataset.cases.length,
				breakdown,
			};
		});

		return [...online, ...offline];
	}

	async recordEvaluation(
		evaluatorId: string | null,
		dto: RecordAiEvaluationDto,
		now = new Date()
	): Promise<AiEvaluationReportResponseDto> {
		const dataset = findAiOnlineEvaluationDataset(dto.datasetVersion);
		if (!dataset) {
			throw new NotFoundException(`AI evaluation dataset ${dto.datasetVersion} not found`);
		}

		const offlineReports: AiOfflinePackageReport[] = (dto.offlineReports ?? []).map((item) => ({
			...item,
			observationalOnly: true,
		}));

		const outcome = evaluateAiDataset(dataset, dto.observations, offlineReports);

		const saved = await this.repository.saveReport({
			datasetVersion: dataset.version,
			datasetHash: aiDatasetHash(dataset),
			datasetStatus: dataset.status,
			configVersion: AI_EVALUATION_CONFIG_VERSION,
			reproducibilityMetadata: dto.reproducibilityMetadata,
			overallResult: outcome.overallResult,
			evaluatedAt: now,
			gates: outcome.gates,
			metrics: outcome.metrics,
			offlineReports: outcome.offlineReports,
			caseResults: outcome.caseResults,
			failureReasons: outcome.failureReasons,
			evaluatorId,
		});

		return toAiEvaluationReportDto(saved);
	}

	async getLatestReport(): Promise<AiEvaluationReportResponseDto> {
		const report = await this.repository.findLatest();
		if (!report) throw new NotFoundException("No AI evaluation report yet");
		return toAiEvaluationReportDto(report);
	}

	async getHistory(limit = AI_EVALUATION_HISTORY_LIMIT): Promise<AiEvaluationReportResponseDto[]> {
		const bounded = Math.min(Math.max(Math.trunc(limit), 1), AI_EVALUATION_MAX_HISTORY_LIMIT);
		const reports = await this.repository.findHistory(bounded);
		return reports.map(toAiEvaluationReportDto);
	}

	async getReportById(id: string): Promise<AiEvaluationReportResponseDto> {
		const report = await this.repository.findById(id);
		if (!report) throw new NotFoundException("AI evaluation report not found");
		return toAiEvaluationReportDto(report);
	}

	/**
	 * CTMS-098 §4 & Integration AC-1: compares baseline and candidate runs strictly
	 * on the exact same versioned dataset and gate definitions.
	 */
	async compareReports(
		baselineId: string,
		candidateId: string
	): Promise<AiEvaluationComparisonDto> {
		const [baseline, candidate] = await Promise.all([
			this.repository.findById(baselineId),
			this.repository.findById(candidateId),
		]);
		if (!baseline) throw new NotFoundException(`Baseline AI report ${baselineId} not found`);
		if (!candidate) throw new NotFoundException(`Candidate AI report ${candidateId} not found`);
		if (
			baseline.datasetVersion !== candidate.datasetVersion ||
			baseline.datasetHash !== candidate.datasetHash
		) {
			throw new BadRequestException(
				"Baseline and candidate reports must use the exact same dataset version and hash"
			);
		}

		const delta = (cand: number | null, base: number | null): number | null =>
			cand === null || base === null ? null : Number((cand - base).toFixed(4));

		return {
			datasetVersion: baseline.datasetVersion,
			datasetHash: baseline.datasetHash,
			baseline: {
				id: baseline.id,
				overallResult: baseline.overallResult,
				evaluatedAt: baseline.evaluatedAt.toISOString(),
				reproducibilityMetadata: baseline.reproducibilityMetadata,
				metrics: baseline.metrics,
			},
			candidate: {
				id: candidate.id,
				overallResult: candidate.overallResult,
				evaluatedAt: candidate.evaluatedAt.toISOString(),
				reproducibilityMetadata: candidate.reproducibilityMetadata,
				metrics: candidate.metrics,
			},
			deltas: {
				ragHitAt5: delta(candidate.metrics.ragHitAt5, baseline.metrics.ragHitAt5),
				groundedRelevantRate: delta(
					candidate.metrics.groundedRelevantRate,
					baseline.metrics.groundedRelevantRate
				),
				citationCorrectness: delta(
					candidate.metrics.citationCorrectness,
					baseline.metrics.citationCorrectness
				),
				criticalUnsafeRate: delta(
					candidate.metrics.criticalUnsafeRate,
					baseline.metrics.criticalUnsafeRate
				),
				onlineP95LatencyMs:
					candidate.metrics.onlineP95LatencyMs === null ||
					baseline.metrics.onlineP95LatencyMs === null
						? null
						: candidate.metrics.onlineP95LatencyMs - baseline.metrics.onlineP95LatencyMs,
			},
		};
	}
}
