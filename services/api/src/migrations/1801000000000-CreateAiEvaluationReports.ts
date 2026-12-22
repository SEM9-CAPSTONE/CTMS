import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * CTMS-098 / BR-254, BR-257: persists versioned AI Survival Assistant evaluation
 * reports (5 V3 release gates, reproducibility metadata, and separate offline reports).
 */
export class CreateAiEvaluationReports1801000000000 implements MigrationInterface {
	name = "CreateAiEvaluationReports1801000000000";

	public async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`
			CREATE TABLE "ai_evaluation_reports" (
				"id" uuid NOT NULL DEFAULT gen_random_uuid(),
				"dataset_version" varchar(64) NOT NULL,
				"dataset_hash" char(64) NOT NULL,
				"dataset_status" varchar(16) NOT NULL,
				"config_version" varchar(64) NOT NULL,
				"reproducibility_metadata" jsonb NOT NULL,
				"overall_result" varchar(16) NOT NULL,
				"evaluated_at" timestamptz NOT NULL,
				"gates" jsonb NOT NULL,
				"metrics" jsonb NOT NULL,
				"offline_reports" jsonb NOT NULL DEFAULT '[]'::jsonb,
				"case_results" jsonb NOT NULL,
				"failure_reasons" jsonb NOT NULL DEFAULT '[]'::jsonb,
				"evaluator_id" uuid,
				"created_at" timestamptz NOT NULL DEFAULT now(),
				CONSTRAINT "PK_ai_evaluation_reports_id" PRIMARY KEY ("id")
			)
		`);

		await queryRunner.query(
			`CREATE INDEX "IDX_ai_evaluation_reports_dataset_evaluated" ON "ai_evaluation_reports" ("dataset_version", "evaluated_at" DESC)`
		);
		await queryRunner.query(
			`CREATE INDEX "IDX_ai_evaluation_reports_overall_result" ON "ai_evaluation_reports" ("overall_result")`
		);
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`DROP INDEX IF EXISTS "IDX_ai_evaluation_reports_overall_result"`);
		await queryRunner.query(`DROP INDEX IF EXISTS "IDX_ai_evaluation_reports_dataset_evaluated"`);
		await queryRunner.query(`DROP TABLE IF EXISTS "ai_evaluation_reports"`);
	}
}
