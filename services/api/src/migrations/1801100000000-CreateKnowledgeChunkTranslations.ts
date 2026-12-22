import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Stores server-side pre-translated copies of published survival knowledge chunks
 * (e.g. EN -> VI) for on-device offline knowledge packs without mutating the
 * original immutable `knowledge_chunks` audit records.
 */
export class CreateKnowledgeChunkTranslations1801100000000 implements MigrationInterface {
	name = "CreateKnowledgeChunkTranslations1801100000000";

	public async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`
			CREATE TABLE IF NOT EXISTS "knowledge_chunk_translations" (
				"chunk_id" uuid NOT NULL REFERENCES "knowledge_chunks"("id") ON DELETE CASCADE,
				"target_locale" varchar(16) NOT NULL,
				"translated_content" text NOT NULL CHECK (length(btrim("translated_content")) > 0),
				"translated_headings" text[] NOT NULL DEFAULT '{}'::text[],
				"translator_model" varchar(120) NOT NULL,
				"translated_at" timestamptz NOT NULL DEFAULT now(),
				CONSTRAINT "PK_knowledge_chunk_translations" PRIMARY KEY ("chunk_id", "target_locale")
			)
		`);

		await queryRunner.query(
			`CREATE INDEX IF NOT EXISTS "IDX_knowledge_chunk_translations_locale_chunk" ON "knowledge_chunk_translations" ("target_locale", "chunk_id")`
		);
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`DROP INDEX IF EXISTS "IDX_knowledge_chunk_translations_locale_chunk"`);
		await queryRunner.query(`DROP TABLE IF EXISTS "knowledge_chunk_translations"`);
	}
}
