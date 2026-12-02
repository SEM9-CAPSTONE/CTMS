import type { MigrationInterface, QueryRunner } from "typeorm";

function publicationRights(allowOfflineText: boolean) {
	return `ALTER TABLE survival_document_versions
		DROP CONSTRAINT survival_document_versions_publication_rights_check,
		ADD CONSTRAINT survival_document_versions_publication_rights_check
		CHECK(status='DRAFT' OR (published_by IS NOT NULL AND published_at IS NOT NULL AND
			(rights->>'rightsReviewStatus' IS DISTINCT FROM 'PERMITTED' OR
				(reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND
				 rights @> '{"rightsReviewStatus":"PERMITTED","sourceReviewConfirmed":true}'::jsonb AND
				 (rights @> '{"internalRagUseAllowed":true}'::jsonb OR
				  rights @> '{"offlineRedistributionAllowed":true}'::jsonb OR
				  rights @> '{"translationAllowed":true}'::jsonb
				  ${allowOfflineText ? `OR rights @> '{"offlineTextRedistributionAllowed":true}'::jsonb` : ""})
				 AND COALESCE(length(btrim(rights->>'evidence')),0)>=10))));`;
}

export class AllowOfflineSourceTextRights1799300000000 implements MigrationInterface {
	async up(runner: QueryRunner) {
		await runner.query(publicationRights(true));
	}

	async down(runner: QueryRunner) {
		await runner.query(publicationRights(false));
	}
}
