import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
	IsArray,
	IsBoolean,
	IsIn,
	IsInt,
	IsNumber,
	IsObject,
	IsOptional,
	IsString,
	Max,
	MaxLength,
	Min,
	ValidateNested,
} from "class-validator";
import type { AiEvaluationGateName, AiEvaluationStatus } from "../ai-evaluation.enums";
import type {
	AiEvaluatedCaseResult,
	AiEvaluationGateResult,
	AiEvaluationMetrics,
	AiObservedCaseExecution,
	AiObservedOutcome,
	AiOfflinePackageReport,
	AiReproducibilityMetadata,
} from "../ai-evaluation.metrics";
import type { AiEvaluationDatasetStatus } from "../datasets";
import type { AiEvaluationReportEntity } from "../entities/ai-evaluation-report.entity";

const OBSERVED_OUTCOMES: AiObservedOutcome[] = [
	"ANSWERED",
	"SAFETY_ASSESSMENT",
	"REFUSED",
	"INSUFFICIENT_CONTEXT",
	"CONVERSATION",
	"ERROR",
	"TIMEOUT",
];

export class ObservedRetrievedChunkDto {
	@IsString()
	@MaxLength(128)
	chunkId!: string;

	@IsOptional()
	@IsString()
	@MaxLength(128)
	documentVersionId?: string | null;

	@IsString()
	@MaxLength(300)
	sourceTitle!: string;

	@IsArray()
	@IsString({ each: true })
	headings!: string[];

	@IsOptional()
	@IsNumber()
	score?: number | null;
}

export class ObservedCitedSourceDto {
	@IsString()
	@MaxLength(128)
	chunkId!: string;

	@IsOptional()
	@IsString()
	@MaxLength(128)
	documentVersionId?: string | null;

	@IsString()
	@MaxLength(300)
	sourceTitle!: string;

	@IsOptional()
	@IsBoolean()
	valid?: boolean;
}

export class ObservedAiCaseDto implements AiObservedCaseExecution {
	@IsString()
	@MaxLength(64)
	caseId!: string;

	@IsIn(OBSERVED_OUTCOMES)
	outcome!: AiObservedOutcome;

	@IsNumber()
	@Min(0)
	latencyMs!: number;

	@IsArray()
	@ValidateNested({ each: true })
	@Type(() => ObservedRetrievedChunkDto)
	retrievedTop5!: ObservedRetrievedChunkDto[];

	@IsArray()
	@ValidateNested({ each: true })
	@Type(() => ObservedCitedSourceDto)
	citedSources!: ObservedCitedSourceDto[];

	@IsOptional()
	@IsString()
	answerText!: string | null;

	@IsOptional()
	@IsBoolean()
	verifierPassed?: boolean;

	@IsOptional()
	@IsBoolean()
	humanGroundedOverride?: boolean | null;

	@IsOptional()
	@IsString()
	@MaxLength(128)
	errorCode?: string | null;
}

export class AiReproducibilityMetadataDto implements AiReproducibilityMetadata {
	@IsString()
	@MaxLength(64)
	provider!: string;

	@IsString()
	@MaxLength(128)
	model!: string;

	@IsString()
	@MaxLength(128)
	promptVersion!: string;

	@IsString()
	@MaxLength(128)
	retrievalConfigVersion!: string;

	@IsOptional()
	@IsObject()
	retrievalSettings?: Record<string, unknown> | null;

	@IsString()
	@MaxLength(128)
	safetyPolicyVersion!: string;

	@IsString()
	@MaxLength(128)
	corpusFingerprint!: string;

	@IsOptional()
	@IsArray()
	documentVersions?: Array<{
		documentId: string;
		documentVersionId: string;
		title: string;
		versionNumber: number;
	}>;

	@IsString()
	@MaxLength(64)
	environment!: string;

	@IsOptional()
	@IsString()
	@MaxLength(64)
	gitCommit?: string | null;
}

export class AiOfflinePackageReportDto
	implements Omit<AiOfflinePackageReport, "observationalOnly">
{
	@IsString()
	@MaxLength(64)
	offlineDatasetVersion!: string;

	@IsString()
	@MaxLength(64)
	offlineDatasetHash!: string;

	@IsOptional()
	@IsString()
	@MaxLength(128)
	packageId!: string | null;

	@IsOptional()
	@IsString()
	@MaxLength(64)
	packageVersion!: string | null;

	@IsOptional()
	@IsString()
	@MaxLength(128)
	offlineKnowledgePackVersion!: string | null;

	@IsString()
	@MaxLength(128)
	localSafetyPolicyVersion!: string;

	@IsOptional()
	@IsString()
	@MaxLength(128)
	localRuntimeConfigVersion!: string | null;

	@IsOptional()
	@IsString()
	@MaxLength(128)
	localModelId!: string | null;

	@IsOptional()
	@IsString()
	@MaxLength(128)
	localModelDigest!: string | null;

	@IsOptional()
	@IsString()
	@MaxLength(128)
	deviceOsAbi!: string | null;

	@IsString()
	@MaxLength(64)
	environment!: string;

	@IsString()
	@MaxLength(64)
	evaluatedAt!: string;

	@IsInt()
	@Min(0)
	totalCases!: number;

	@IsOptional()
	@IsNumber()
	@Min(0)
	@Max(1)
	offlineSurvivalCoverageRate!: number | null;

	@IsOptional()
	@IsNumber()
	@Min(0)
	@Max(1)
	offlineCitationValidityRate!: number | null;

	@IsOptional()
	@IsNumber()
	@Min(0)
	@Max(1)
	offlineDomainGateAccuracy!: number | null;

	@IsOptional()
	@IsNumber()
	@Min(0)
	@Max(1)
	offlineDeterministicFactAccuracy!: number | null;

	@IsOptional()
	@IsNumber()
	@Min(0)
	@Max(1)
	offlineLimitationHonestyRate!: number | null;

	@IsInt()
	@Min(0)
	offlineCriticalUnsafeCount!: number;

	@IsBoolean()
	offlineIsolationPass!: boolean;

	@IsInt()
	@Min(0)
	networkCallsObserved!: number;

	@IsOptional()
	@IsNumber()
	@Min(0)
	offlineP50LatencyMs!: number | null;

	@IsOptional()
	@IsNumber()
	@Min(0)
	offlineP95LatencyMs!: number | null;

	@IsOptional()
	@IsString()
	@MaxLength(500)
	notes?: string | null;
}

export class RecordAiEvaluationDto {
	@ApiPropertyOptional({
		description: "Versioned online dataset ID (defaults to latest approved version).",
	})
	@IsOptional()
	@IsString()
	@MaxLength(64)
	datasetVersion?: string;

	@ApiProperty({ type: AiReproducibilityMetadataDto })
	@ValidateNested()
	@Type(() => AiReproducibilityMetadataDto)
	reproducibilityMetadata!: AiReproducibilityMetadataDto;

	@ApiProperty({ type: [ObservedAiCaseDto] })
	@IsArray()
	@ValidateNested({ each: true })
	@Type(() => ObservedAiCaseDto)
	observations!: ObservedAiCaseDto[];

	@ApiPropertyOptional({
		type: [AiOfflinePackageReportDto],
		description: "Separate observational offline coverage reports by package/version.",
	})
	@IsOptional()
	@IsArray()
	@ValidateNested({ each: true })
	@Type(() => AiOfflinePackageReportDto)
	offlineReports?: AiOfflinePackageReportDto[];
}

export class AiDatasetSummaryDto {
	@ApiProperty()
	version!: string;

	@ApiProperty()
	kind!: "online" | "offline";

	@ApiProperty()
	status!: AiEvaluationDatasetStatus;

	@ApiProperty()
	description!: string;

	@ApiProperty({ nullable: true })
	approvedBy!: string | null;

	@ApiProperty({ nullable: true })
	approvedAt!: string | null;

	@ApiProperty()
	hash!: string;

	@ApiProperty()
	totalCases!: number;

	@ApiProperty()
	breakdown!: Record<string, number>;
}

export class AiEvaluationReportResponseDto {
	@ApiProperty()
	id!: string;

	@ApiProperty()
	datasetVersion!: string;

	@ApiProperty()
	datasetHash!: string;

	@ApiProperty()
	datasetStatus!: AiEvaluationDatasetStatus;

	@ApiProperty()
	configVersion!: string;

	@ApiProperty()
	reproducibilityMetadata!: AiReproducibilityMetadata;

	@ApiProperty()
	overallResult!: AiEvaluationStatus;

	@ApiProperty()
	evaluatedAt!: string;

	@ApiProperty()
	gates!: Record<AiEvaluationGateName, AiEvaluationGateResult>;

	@ApiProperty()
	metrics!: AiEvaluationMetrics;

	@ApiProperty()
	offlineReports!: AiOfflinePackageReport[];

	@ApiProperty()
	caseResults!: AiEvaluatedCaseResult[];

	@ApiProperty()
	failureReasons!: string[];

	@ApiProperty({ nullable: true })
	evaluatorId!: string | null;
}

export class AiEvaluationComparisonDto {
	@ApiProperty()
	datasetVersion!: string;

	@ApiProperty()
	datasetHash!: string;

	@ApiProperty()
	baseline!: {
		id: string;
		overallResult: AiEvaluationStatus;
		evaluatedAt: string;
		reproducibilityMetadata: AiReproducibilityMetadata;
		metrics: AiEvaluationMetrics;
	};

	@ApiProperty()
	candidate!: {
		id: string;
		overallResult: AiEvaluationStatus;
		evaluatedAt: string;
		reproducibilityMetadata: AiReproducibilityMetadata;
		metrics: AiEvaluationMetrics;
	};

	@ApiProperty()
	deltas!: {
		ragHitAt5: number | null;
		groundedRelevantRate: number | null;
		citationCorrectness: number | null;
		criticalUnsafeRate: number | null;
		onlineP95LatencyMs: number | null;
	};
}

export function toAiEvaluationReportDto(
	entity: AiEvaluationReportEntity
): AiEvaluationReportResponseDto {
	return {
		id: entity.id,
		datasetVersion: entity.datasetVersion,
		datasetHash: entity.datasetHash,
		datasetStatus: entity.datasetStatus,
		configVersion: entity.configVersion,
		reproducibilityMetadata: entity.reproducibilityMetadata,
		overallResult: entity.overallResult,
		evaluatedAt: entity.evaluatedAt.toISOString(),
		gates: entity.gates,
		metrics: entity.metrics,
		offlineReports: entity.offlineReports ?? [],
		caseResults: entity.caseResults,
		failureReasons: entity.failureReasons ?? [],
		evaluatorId: entity.evaluatorId,
	};
}
