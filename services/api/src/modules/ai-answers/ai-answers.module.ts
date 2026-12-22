import { Module } from "@nestjs/common";
import { AiInvestigationModule } from "../ai-investigations/ai-investigation.module";
import { AuthModule } from "../auth/auth.module";
import { ProfilesModule } from "../profiles/profiles.module";
import { RagModule } from "../rag/rag.module";
import { ActiveTripContextSource } from "./active-trip-context";
import { AiAnswersController } from "./ai-answers.controller";
import { AiAnswersRepository } from "./ai-answers.repository";
import { AiAnswersService } from "./ai-answers.service";
import { AiFeedbackService } from "./ai-feedback.service";
import { AiGenerationProvider } from "./ai-generation.provider";
import { HealthProfileAdvice } from "./health-profile-advice";
import { HealthProfileConsent } from "./health-profile-consent";
import { HealthProfileConsentController } from "./health-profile-consent.controller";
import { RealtimeTripContextService } from "./realtime-trip-context.service";
import { VerifiedAnswerCache } from "./verified-answer-cache";

@Module({
	imports: [AuthModule, RagModule, AiInvestigationModule, ProfilesModule],
	controllers: [AiAnswersController, HealthProfileConsentController],
	providers: [
		ActiveTripContextSource,
		RealtimeTripContextService,
		AiAnswersService,
		AiAnswersRepository,
		AiGenerationProvider,
		AiFeedbackService,
		VerifiedAnswerCache,
		HealthProfileAdvice,
		HealthProfileConsent,
	],
})
export class AiAnswersModule {}
