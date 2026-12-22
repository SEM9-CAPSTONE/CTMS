import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { AiEvaluationController } from "./ai-evaluation.controller";
import { AiEvaluationRepository } from "./ai-evaluation.repository";
import { AiEvaluationService } from "./ai-evaluation.service";
import { AiEvaluationReportEntity } from "./entities/ai-evaluation-report.entity";

/** CTMS-098: evaluate AI Survival Assistant against V3 release gates (Admin only). */
@Module({
	imports: [TypeOrmModule.forFeature([AiEvaluationReportEntity])],
	controllers: [AiEvaluationController],
	providers: [AiEvaluationService, AiEvaluationRepository],
	exports: [AiEvaluationService],
})
export class AiEvaluationModule {}
