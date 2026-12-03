import type { MigrationInterface, QueryRunner } from "typeorm";

export class CreateAiHealthConsent1799700000000 implements MigrationInterface {
	async up(runner: QueryRunner): Promise<void> {
		await runner.query(`CREATE TABLE ai_health_consents (
			user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
			version text NOT NULL, granted boolean NOT NULL DEFAULT false,
			revision integer NOT NULL DEFAULT 1,
			granted_at timestamptz, revoked_at timestamptz,
			updated_at timestamptz NOT NULL DEFAULT now()
		)`);
		await runner.query(`CREATE TABLE ai_health_consent_events (
			id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
			user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
			version text NOT NULL, granted boolean NOT NULL,
			revision integer NOT NULL, occurred_at timestamptz NOT NULL DEFAULT now()
		)`);
		await runner.query("CREATE INDEX ON ai_health_consent_events (user_id, occurred_at)");
	}
	async down(runner: QueryRunner): Promise<void> {
		await runner.query("DROP TABLE ai_health_consent_events");
		await runner.query("DROP TABLE ai_health_consents");
	}
}
