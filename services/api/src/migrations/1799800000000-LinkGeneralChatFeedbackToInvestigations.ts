import type { MigrationInterface, QueryRunner } from "typeorm";

export class LinkGeneralChatFeedbackToInvestigations1799800000000 implements MigrationInterface {
	async up(runner: QueryRunner): Promise<void> {
		await runner.query("ALTER TABLE ai_chat_turns ADD COLUMN general_feedback_id uuid");
	}

	async down(runner: QueryRunner): Promise<void> {
		await runner.query("ALTER TABLE ai_chat_turns DROP COLUMN general_feedback_id");
	}
}
