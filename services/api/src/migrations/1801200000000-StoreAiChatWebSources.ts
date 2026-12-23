import type { MigrationInterface, QueryRunner } from "typeorm";

export class StoreAiChatWebSources1801200000000 implements MigrationInterface {
	async up(runner: QueryRunner): Promise<void> {
		await runner.query("ALTER TABLE ai_chat_turns ADD COLUMN web_sources jsonb");
	}

	async down(runner: QueryRunner): Promise<void> {
		await runner.query("ALTER TABLE ai_chat_turns DROP COLUMN web_sources");
	}
}
