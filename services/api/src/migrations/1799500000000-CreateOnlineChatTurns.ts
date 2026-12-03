import type { MigrationInterface, QueryRunner } from "typeorm";

export class CreateOnlineChatTurns1799500000000 implements MigrationInterface {
	async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`
			CREATE TABLE ai_chat_turns (
				user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
				request_id uuid NOT NULL,
				request_hash text NOT NULL,
				conversation_id uuid NOT NULL,
				question text NOT NULL,
				general_answer text,
				answer_id uuid REFERENCES ai_answers(id) ON DELETE CASCADE,
				created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
				expires_at timestamptz NOT NULL DEFAULT (clock_timestamp() + interval '24 hours'),
				PRIMARY KEY (user_id, request_id),
				CHECK (num_nonnulls(general_answer, answer_id) = 1)
			);
			CREATE INDEX ai_chat_turns_history ON ai_chat_turns(user_id, conversation_id, created_at DESC);
			CREATE INDEX ai_chat_turns_expiry ON ai_chat_turns(expires_at);
		`);
	}

	async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query("DROP TABLE ai_chat_turns");
	}
}
