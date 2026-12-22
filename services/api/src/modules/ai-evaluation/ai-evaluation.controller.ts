import {
	Body,
	Controller,
	Get,
	HttpStatus,
	Param,
	ParseUUIDPipe,
	Post,
	Query,
	Req,
	UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiResponse, ApiTags } from "@nestjs/swagger";
import { Roles } from "../auth/decorators/roles.decorator";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import type { AuthenticatedUser } from "../auth/jwt.strategy";
import { UserRole } from "../users/entities/user.entity";
import { AI_EVALUATION_HISTORY_LIMIT } from "./ai-evaluation.constants";
// biome-ignore lint/style/useImportType: Nest runtime DI metadata
import { AiEvaluationService } from "./ai-evaluation.service";
import {
	AiDatasetSummaryDto,
	AiEvaluationComparisonDto,
	AiEvaluationReportResponseDto,
	// biome-ignore lint/style/useImportType: ValidationPipe needs runtime class metadata
	RecordAiEvaluationDto,
} from "./dto/ai-evaluation.dto";

interface AuthenticatedRequest {
	user: AuthenticatedUser;
}

const REPORT_ID_PIPE = new ParseUUIDPipe({
	errorHttpStatusCode: HttpStatus.UNPROCESSABLE_ENTITY,
});

@ApiTags("ai-evaluation")
@ApiBearerAuth()
@Controller("evaluations/ai")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
@ApiResponse({ status: 401, description: "Authentication required" })
@ApiResponse({ status: 403, description: "Admin role required" })
export class AiEvaluationController {
	constructor(private readonly evaluationService: AiEvaluationService) {}

	@Get("datasets")
	@ApiOperation({ summary: "List versioned CTMS-098 AI evaluation datasets (online & offline)" })
	@ApiResponse({ status: 200, type: [AiDatasetSummaryDto] })
	listDatasets(): AiDatasetSummaryDto[] {
		return this.evaluationService.listDatasets();
	}

	@Post("reports")
	@ApiOperation({
		summary: "Score and store a CTMS-098 AI Survival Assistant evaluation report",
		description:
			"Measures the 5 mandatory V3 quality metrics (RAG Hit@5 >= 85%, grounded/relevant >= 90%, citation correctness >= 95%, critical unsafe = 0%, online P95 <= 5000ms), stores BR-257 reproducibility metadata, and attaches observational offline coverage reports by package/version.",
	})
	@ApiResponse({ status: 201, type: AiEvaluationReportResponseDto })
	@ApiResponse({ status: 404, description: "Dataset version not found" })
	async recordEvaluation(
		@Req() request: AuthenticatedRequest,
		@Body() dto: RecordAiEvaluationDto
	): Promise<AiEvaluationReportResponseDto> {
		return this.evaluationService.recordEvaluation(request.user.userId, dto);
	}

	@Get("latest")
	@ApiOperation({ summary: "Get the latest CTMS-098 AI evaluation report" })
	@ApiResponse({ status: 200, type: AiEvaluationReportResponseDto })
	@ApiResponse({ status: 404, description: "No report yet" })
	async getLatest(): Promise<AiEvaluationReportResponseDto> {
		return this.evaluationService.getLatestReport();
	}

	@Get("reports")
	@ApiOperation({ summary: "List CTMS-098 AI evaluation reports, newest first" })
	@ApiQuery({ name: "limit", required: false, type: Number })
	@ApiResponse({ status: 200, type: [AiEvaluationReportResponseDto] })
	async getHistory(@Query("limit") limit?: string): Promise<AiEvaluationReportResponseDto[]> {
		const parsed = limit ? Number.parseInt(limit, 10) : AI_EVALUATION_HISTORY_LIMIT;
		return this.evaluationService.getHistory(
			Number.isNaN(parsed) ? AI_EVALUATION_HISTORY_LIMIT : parsed
		);
	}

	@Get("compare")
	@ApiOperation({
		summary: "Compare a baseline and candidate CTMS-098 report on the same dataset version",
	})
	@ApiQuery({ name: "baselineId", required: true, type: String })
	@ApiQuery({ name: "candidateId", required: true, type: String })
	@ApiResponse({ status: 200, type: AiEvaluationComparisonDto })
	async compare(
		@Query("baselineId", REPORT_ID_PIPE) baselineId: string,
		@Query("candidateId", REPORT_ID_PIPE) candidateId: string
	): Promise<AiEvaluationComparisonDto> {
		return this.evaluationService.compareReports(baselineId, candidateId);
	}

	@Get("reports/:id")
	@ApiOperation({ summary: "Get one CTMS-098 AI evaluation report by ID" })
	@ApiResponse({ status: 200, type: AiEvaluationReportResponseDto })
	@ApiResponse({ status: 404, description: "Report not found" })
	async getReportById(
		@Param("id", REPORT_ID_PIPE) id: string
	): Promise<AiEvaluationReportResponseDto> {
		return this.evaluationService.getReportById(id);
	}
}
