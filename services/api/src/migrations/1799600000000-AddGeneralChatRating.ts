import type { MigrationInterface, QueryRunner } from "typeorm";

export class AddGeneralChatRating1799600000000 implements MigrationInterface {
	async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`
			ALTER TABLE ai_chat_turns ADD COLUMN general_rating text
				CHECK (general_rating IS NULL OR (
					general_answer IS NOT NULL AND general_rating IN ('USEFUL', 'NOT_USEFUL')
				))
		`);
	}

	async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query("ALTER TABLE ai_chat_turns DROP COLUMN general_rating");
	}
}
