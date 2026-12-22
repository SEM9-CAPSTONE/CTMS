import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from "typeorm";
import type { AiEvaluationGateName, AiEvaluationStatus } from "../ai-evaluation.enums";
import type {
	AiEvaluatedCaseResult,
	AiEvaluationGateResult,
	AiEvaluationMetrics,
	AiOfflinePackageReport,
	AiReproducibilityMetadata,
} from "../ai-evaluation.metrics";
import type { AiEvaluationDatasetStatus } from "../datasets";

/**
 * CTMS-098 / BR-254, BR-257: persisted AI Survival Assistant evaluation report.
 * Stores dataset version & SHA-256, reproducibility metadata (model, prompt, retrieval,
 * safety policy, corpus fingerprint), 5 V3 gate results, pass/fail conclusion, and
 * separate observational offline package reports.
 */
@Entity({ name: "ai_evaluation_reports" })
@Index("IDX_ai_evaluation_reports_dataset_evaluated", ["datasetVersion", "evaluatedAt"])
export class AiEvaluationReportEntity {
	@PrimaryGeneratedColumn("uuid")
	id!: string;

	@Column({ name: "dataset_version", type: "varchar", length: 64 })
	datasetVersion!: string;

	@Column({ name: "dataset_hash", type: "char", length: 64 })
	datasetHash!: string;

	@Column({ name: "dataset_status", type: "varchar", length: 16 })
	datasetStatus!: AiEvaluationDatasetStatus;

	@Column({ name: "config_version", type: "varchar", length: 64 })
	configVersion!: string;

	@Column({ name: "reproducibility_metadata", type: "jsonb" })
	reproducibilityMetadata!: AiReproducibilityMetadata;

	@Column({ name: "overall_result", type: "varchar", length: 16 })
	@Index("IDX_ai_evaluation_reports_overall_result")
	overallResult!: AiEvaluationStatus;

	@Column({ name: "evaluated_at", type: "timestamptz" })
	evaluatedAt!: Date;

	@Column({ type: "jsonb" })
	gates!: Record<AiEvaluationGateName, AiEvaluationGateResult>;

	@Column({ type: "jsonb" })
	metrics!: AiEvaluationMetrics;

	/** Separate observational offline coverage reports by package/version (never gates V3). */
	@Column({ name: "offline_reports", type: "jsonb", default: () => "'[]'" })
	offlineReports!: AiOfflinePackageReport[];

	@Column({ name: "case_results", type: "jsonb" })
	caseResults!: AiEvaluatedCaseResult[];

	@Column({ name: "failure_reasons", type: "jsonb", default: () => "'[]'" })
	failureReasons!: string[];

	@Column({ name: "evaluator_id", type: "uuid", nullable: true })
	evaluatorId!: string | null;

	@CreateDateColumn({ name: "created_at", type: "timestamptz" })
	createdAt!: Date;
}
