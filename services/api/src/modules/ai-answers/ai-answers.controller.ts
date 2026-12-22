import type { ServerResponse } from "node:http";
import {
	Body,
	Controller,
	Get,
	Header,
	HttpCode,
	HttpStatus,
	Param,
	ParseUUIDPipe,
	Patch,
	Post,
	Query,
	Res,
	UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import {
	ArrayMaxSize,
	ArrayUnique,
	IsArray,
	IsBoolean,
	IsIn,
	IsInt,
	IsOptional,
	IsString,
	IsUUID,
	Matches,
	Max,
	MaxLength,
	Min,
} from "class-validator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { Roles } from "../auth/decorators/roles.decorator";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import type { AuthenticatedUser } from "../auth/jwt.strategy";
import { MAX_QUERY_LENGTH } from "../rag/rag.types";
import { UserRole } from "../users/entities/user.entity";
// biome-ignore lint/style/useImportType: Nest injection
import { AiAnswersService } from "./ai-answers.service";
import { MAX_CONVERSATION_ANSWERS } from "./ai-answers.types";
import type { FeedbackRating } from "./ai-feedback.policy";
// biome-ignore lint/style/useImportType: Nest injection
import { AiFeedbackService } from "./ai-feedback.service";
import { MAX_EMERGENCY_CONTEXT_LENGTH } from "./emergency-safety-context";

class AskQuestionDto {
	@IsUUID("4")
	requestId!: string;

	@IsString()
	@MaxLength(MAX_QUERY_LENGTH)
	question!: string;

	@IsString()
	@Matches(/^[a-z]{2,3}(?:-[A-Z]{2})?$/)
	locale!: string;

	@IsOptional()
	@IsString()
	@MaxLength(MAX_EMERGENCY_CONTEXT_LENGTH)
	emergencyContext?: string;
}

class AskSurvivalQuestionDto extends AskQuestionDto {
	@IsOptional()
	@IsArray()
	@ArrayMaxSize(MAX_CONVERSATION_ANSWERS)
	@ArrayUnique()
	@IsUUID("4", { each: true })
	previousAnswerIds?: string[];
}

class AskChatQuestionDto extends AskQuestionDto {
	@IsOptional()
	@IsUUID("4")
	conversationId?: string;

	@IsOptional()
	@IsBoolean()
	useHealthProfile?: boolean;
}

class AskEmergencyGuidanceDto extends AskQuestionDto {
	@IsOptional()
	@IsString()
	@MaxLength(MAX_QUERY_LENGTH)
	previousQuestion?: string;
}

class RateChatTurnDto {
	@IsIn(["USEFUL", "NOT_USEFUL"] satisfies FeedbackRating[])
	rating!: FeedbackRating;
}

class TranslateOfflineKnowledgeDto {
	@IsOptional()
	@IsIn(["vi", "en"])
	targetLocale?: "vi" | "en";

	@IsOptional()
	@IsInt()
	@Min(1)
	@Max(100)
	limit?: number;
}

@ApiTags("AI Answers")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.CAMPER, UserRole.PORTER)
@Controller("ai")
export class AiAnswersController {
	constructor(
		private readonly service: AiAnswersService,
		private readonly feedbackService: AiFeedbackService
	) {}

	@Post("answers")
	@HttpCode(HttpStatus.OK)
	@Header("Cache-Control", "no-store")
	@ApiOperation({ summary: "Ask an online first-aid or survival question" })
	async ask(
		@CurrentUser() actor: AuthenticatedUser,
		@Body() body: AskSurvivalQuestionDto,
		@Res({ passthrough: true }) response: ServerResponse
	) {
		return this.respond(actor, body, response);
	}

	@Post("chat/v2")
	@HttpCode(HttpStatus.OK)
	@Header("Cache-Control", "no-store")
	@ApiOperation({ summary: "Ask an online question in a Camper conversation" })
	askChat(
		@CurrentUser() actor: AuthenticatedUser,
		@Body() body: AskChatQuestionDto,
		@Res({ passthrough: true }) response: ServerResponse
	) {
		return this.respond(actor, body, response, {
			conversationId: body.conversationId,
			useHealthProfile: body.useHealthProfile,
		});
	}

	@Post("chat/v2/emergency-guidance")
	@HttpCode(HttpStatus.OK)
	@Header("Cache-Control", "no-store")
	@ApiOperation({ summary: "Get grounded guidance after immediate emergency escalation" })
	async emergencyGuidance(
		@CurrentUser() actor: AuthenticatedUser,
		@Body() body: AskEmergencyGuidanceDto,
		@Res({ passthrough: true }) response: ServerResponse
	) {
		const disconnect = new AbortController();
		const abort = () => disconnect.abort();
		response.once("close", abort);
		if (response.destroyed) abort();
		try {
			return await this.service.emergencyGuidance(actor, body, disconnect.signal);
		} finally {
			response.off("close", abort);
		}
	}

	@Patch("chat/v2/:requestId/rating")
	@Header("Cache-Control", "no-store")
	@ApiOperation({ summary: "Rate an owned online General conversation reply" })
	rateChatTurn(
		@CurrentUser() actor: AuthenticatedUser,
		@Param("requestId", new ParseUUIDPipe({ version: "4" })) requestId: string,
		@Body() body: RateChatTurnDto
	) {
		return this.feedbackService.rateGeneralTurn(actor, requestId, body.rating);
	}

	private async respond(
		actor: AuthenticatedUser,
		body: AskQuestionDto,
		response: ServerResponse,
		chat?: { conversationId?: string; useHealthProfile?: boolean }
	) {
		const disconnect = new AbortController();
		const abort = () => disconnect.abort();
		response.once("close", abort);
		if (response.destroyed) abort();
		try {
			return await this.service.ask(actor, body, disconnect.signal, chat);
		} finally {
			response.off("close", abort);
		}
	}

	@Post("answers/feedback")
	@HttpCode(HttpStatus.OK)
	@Header("Cache-Control", "no-store")
	@ApiOperation({ summary: "Submit feedback on a completed Online or Local answer" })
	feedback(@CurrentUser() actor: AuthenticatedUser, @Body() body: unknown) {
		return this.feedbackService.submit(actor, body);
	}

	@Get("offline-knowledge-pack")
	@Header("Cache-Control", "private, no-cache")
	@ApiOperation({
		summary: "Download verified published survival knowledge chunks for offline Q&A",
	})
	async offlineKnowledgePack(
		@CurrentUser() actor: AuthenticatedUser,
		@Query("locale") locale: string | undefined,
		@Res({ passthrough: true }) response: ServerResponse
	) {
		const pack = await this.service.offlineKnowledgePack(actor, locale);
		response.setHeader("ETag", `"${pack.packVersion}"`);
		return pack;
	}

	@Post("offline-knowledge-pack/translate")
	@Roles(UserRole.ADMIN)
	@HttpCode(HttpStatus.OK)
	@Header("Cache-Control", "no-store")
	@ApiOperation({
		summary: "Pre-translate untranslated published survival chunks for offline knowledge packs",
	})
	async translateOfflineKnowledgePack(
		@Body() body: TranslateOfflineKnowledgeDto,
		@Res({ passthrough: true }) response: ServerResponse
	) {
		const disconnect = new AbortController();
		const abort = () => {
			if (!response.writableEnded) disconnect.abort();
		};
		response.once("close", abort);
		try {
			return await this.service.translateOfflineKnowledgeChunks(
				body.targetLocale ?? "vi",
				body.limit ?? 30,
				disconnect.signal
			);
		} finally {
			response.off("close", abort);
		}
	}

	@Get("answers/:answerId/sources")
	@Header("Cache-Control", "no-store")
	@ApiOperation({ summary: "Read source metadata recorded for an owned answer" })
	sources(
		@CurrentUser() actor: AuthenticatedUser,
		@Param("answerId", ParseUUIDPipe) answerId: string
	) {
		return this.service.sources(actor, answerId);
	}
}
