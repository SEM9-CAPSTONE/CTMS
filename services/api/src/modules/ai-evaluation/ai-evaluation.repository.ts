import { Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
// biome-ignore lint/style/useImportType: Nest runtime DI metadata
import { Repository } from "typeorm";
import { AiEvaluationReportEntity } from "./entities/ai-evaluation-report.entity";

@Injectable()
export class AiEvaluationRepository {
	constructor(
		@InjectRepository(AiEvaluationReportEntity)
		private readonly reports: Repository<AiEvaluationReportEntity>
	) {}

	async saveReport(
		data: Omit<AiEvaluationReportEntity, "id" | "createdAt">
	): Promise<AiEvaluationReportEntity> {
		const entity = this.reports.create(data);
		return this.reports.save(entity);
	}

	async findLatest(): Promise<AiEvaluationReportEntity | null> {
		const rows = await this.reports.find({
			order: { evaluatedAt: "DESC", createdAt: "DESC" },
			take: 1,
		});
		return rows[0] ?? null;
	}

	async findHistory(limit: number): Promise<AiEvaluationReportEntity[]> {
		return this.reports.find({
			order: { evaluatedAt: "DESC", createdAt: "DESC" },
			take: limit,
		});
	}

	async findById(id: string): Promise<AiEvaluationReportEntity | null> {
		return this.reports.findOne({ where: { id } });
	}
}
