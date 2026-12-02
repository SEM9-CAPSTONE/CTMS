import type { MigrationInterface, QueryRunner } from "typeorm";

function versionGuard(reviewCurrentPublication: boolean): string {
	const review = reviewCurrentPublication
		? `AND NOT (
			OLD.status='PUBLISHED' AND NEW.status='PUBLISHED'
			AND NEW.revision=OLD.revision+1 AND NEW.reviewed_by IS NOT NULL AND NEW.reviewed_at IS NOT NULL
			AND NEW.original_version_id IS NOT DISTINCT FROM OLD.original_version_id
			AND (NEW.metadata-ARRAY['licenseType','licenseUrl','attribution','permissionEvidence'])
				IS NOT DISTINCT FROM (OLD.metadata-ARRAY['licenseType','licenseUrl','attribution','permissionEvidence'])
			AND EXISTS (SELECT 1 FROM survival_documents d
				WHERE d.id=OLD.document_id AND d.current_published_version_id=OLD.id)
		)`
		: "";
	return `CREATE OR REPLACE FUNCTION survival_version_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
	 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Source versions cannot be deleted'; END IF;
	 IF NEW.status<>OLD.status AND NOT ((OLD.status='DRAFT' AND NEW.status='PUBLISHED') OR
	  (OLD.status='PUBLISHED' AND NEW.status IN ('SUPERSEDED','ARCHIVED')))
	 THEN RAISE EXCEPTION 'Illegal source lifecycle transition'; END IF;
	 IF (NEW.id,NEW.document_id,NEW.version_number,NEW.file_ref,NEW.original_filename,NEW.checksum,NEW.size,NEW.content_type,NEW.created_by,NEW.created_at)
	  IS DISTINCT FROM (OLD.id,OLD.document_id,OLD.version_number,OLD.file_ref,OLD.original_filename,OLD.checksum,OLD.size,OLD.content_type,OLD.created_by,OLD.created_at)
	 THEN RAISE EXCEPTION 'Source file identity is immutable'; END IF;
	 IF OLD.status IN ('PUBLISHED','SUPERSEDED','ARCHIVED') AND
	  (NEW.metadata,NEW.rights,NEW.original_version_id,NEW.reviewed_by,NEW.reviewed_at) IS DISTINCT FROM
	  (OLD.metadata,OLD.rights,OLD.original_version_id,OLD.reviewed_by,OLD.reviewed_at)
	  ${review} THEN RAISE EXCEPTION 'Source provenance is immutable'; END IF;
	 IF OLD.published_at IS NOT NULL AND (NEW.published_at,NEW.published_by) IS DISTINCT FROM (OLD.published_at,OLD.published_by)
	 THEN RAISE EXCEPTION 'Publication provenance is immutable'; END IF;
	 RETURN NEW; END $$;`;
}

function publicationRights(independentUses: boolean): string {
	const permissions = independentUses
		? `(rights @> '{"internalRagUseAllowed":true}'::jsonb OR
			rights @> '{"offlineRedistributionAllowed":true}'::jsonb OR rights @> '{"translationAllowed":true}'::jsonb)`
		: `rights @> '{"internalRagUseAllowed":true}'::jsonb`;
	return `ALTER TABLE survival_document_versions
		DROP CONSTRAINT survival_document_versions_publication_rights_check,
		ADD CONSTRAINT survival_document_versions_publication_rights_check
		CHECK(status='DRAFT' OR (published_by IS NOT NULL AND published_at IS NOT NULL AND
			(rights->>'rightsReviewStatus' IS DISTINCT FROM 'PERMITTED' OR
				(reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND
				 rights @> '{"rightsReviewStatus":"PERMITTED","sourceReviewConfirmed":true}'::jsonb AND
				 ${permissions} AND COALESCE(length(btrim(rights->>'evidence')),0)>=10))));`;
}

export class ReviewPublishedSourceRights1799200000000 implements MigrationInterface {
	async up(runner: QueryRunner): Promise<void> {
		await runner.query(versionGuard(true));
		await runner.query(publicationRights(true));
	}

	async down(runner: QueryRunner): Promise<void> {
		await runner.query(publicationRights(false));
		await runner.query(versionGuard(false));
	}
}
