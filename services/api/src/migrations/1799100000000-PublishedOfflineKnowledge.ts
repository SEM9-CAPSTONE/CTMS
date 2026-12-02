import type { MigrationInterface, QueryRunner } from "typeorm";

/** Coverage policy is operational configuration. No production policy is seeded. */
export class PublishedOfflineKnowledge1799100000000 implements MigrationInterface {
	async up(q: QueryRunner): Promise<void> {
		await q.query(`
			CREATE TABLE offline_package_hazard_snapshots (
				route_fingerprint text NOT NULL,
				source_id text NOT NULL,
				snapshot jsonb NOT NULL,
				PRIMARY KEY(route_fingerprint,source_id)
			);
			CREATE TABLE offline_package_coverage_policies (
				version text PRIMARY KEY,
				policy jsonb NOT NULL CHECK(jsonb_typeof(policy)='object'),
				approved_by uuid NOT NULL REFERENCES users(id),
				approved_at timestamptz NOT NULL,
				active boolean NOT NULL DEFAULT false,
				CHECK((policy->>'version') IS NOT DISTINCT FROM version),
				CHECK(COALESCE(length(btrim(policy->>'approvalId')),0)>0)
			);
			CREATE UNIQUE INDEX offline_package_one_active_policy
				ON offline_package_coverage_policies(active) WHERE active;
			CREATE FUNCTION capture_offline_knowledge_change() RETURNS trigger LANGUAGE plpgsql AS $$
			DECLARE before_payload jsonb; after_payload jsonb; scope_geometry jsonb;
			BEGIN
				IF TG_TABLE_NAME='survival_documents' AND TG_OP='UPDATE' THEN
					IF OLD.current_published_version_id IS NOT DISTINCT FROM NEW.current_published_version_id
						THEN RETURN NULL; END IF;
				END IF;
				IF TG_TABLE_NAME='survival_document_versions' THEN
					IF (TG_OP='DELETE' AND OLD.status<>'PUBLISHED') OR
						(TG_OP='UPDATE' AND OLD.status<>'PUBLISHED' AND NEW.status<>'PUBLISHED')
						THEN RETURN NULL; END IF;
				END IF;
				IF TG_TABLE_NAME='offline_package_hazard_snapshots' AND TG_OP='UPDATE' THEN
					before_payload := OLD.snapshot #- '{source,checkedAt}' #- '{source,dataTime}' #- '{source,validUntil}';
					after_payload := NEW.snapshot #- '{source,checkedAt}' #- '{source,dataTime}' #- '{source,validUntil}';
					SELECT jsonb_set(before_payload,'{candidates}',COALESCE(jsonb_agg(
						v - 'fetchedAt' - 'updatedAt' ORDER BY v->>'id'),'[]'::jsonb))
						INTO before_payload FROM jsonb_array_elements(OLD.snapshot->'candidates') v;
					SELECT jsonb_set(after_payload,'{candidates}',COALESCE(jsonb_agg(
						v - 'fetchedAt' - 'updatedAt' ORDER BY v->>'id'),'[]'::jsonb))
						INTO after_payload FROM jsonb_array_elements(NEW.snapshot->'candidates') v;
					IF before_payload IS NOT DISTINCT FROM after_payload AND
						NOT COALESCE(
							(OLD.snapshot->'source'->>'validUntil')::timestamptz <= clock_timestamp()
							AND (NEW.snapshot->'source'->>'validUntil')::timestamptz > clock_timestamp(), false
						)
						THEN RETURN NULL; END IF;
				END IF;
				IF TG_OP='UPDATE' AND to_jsonb(NEW) IS NOT DISTINCT FROM to_jsonb(OLD) THEN RETURN NULL; END IF;
				IF TG_TABLE_NAME='offline_package_hazard_snapshots' THEN
					scope_geometry := CASE WHEN TG_OP='DELETE' THEN OLD.snapshot->'routeGeometry'
						ELSE NEW.snapshot->'routeGeometry' END;
				END IF;
				INSERT INTO offline_package_impacts(trip_id,source_reference,change_context)
				SELECT t.id,'knowledge:' || TG_TABLE_NAME || ':' || txid_current()::text,
					jsonb_build_object('sourceTable',TG_TABLE_NAME)
				FROM trips t WHERE t.status='published' AND (scope_geometry IS NULL OR EXISTS (
					SELECT 1 FROM trekking_routes r WHERE r.id=t.route_id
						AND ST_AsGeoJSON(r.route_geom)::jsonb=scope_geometry
				))
				ON CONFLICT(trip_id,source_reference) DO NOTHING;
				RETURN NULL;
			END $$;
			CREATE TRIGGER offline_knowledge_document_change AFTER UPDATE OR DELETE ON survival_documents
				FOR EACH ROW EXECUTE FUNCTION capture_offline_knowledge_change();
			CREATE TRIGGER offline_knowledge_version_change AFTER UPDATE OR DELETE ON survival_document_versions
				FOR EACH ROW EXECUTE FUNCTION capture_offline_knowledge_change();
			CREATE TRIGGER offline_knowledge_publication_change AFTER INSERT OR UPDATE OR DELETE ON knowledge_chunk_publications
				FOR EACH ROW EXECUTE FUNCTION capture_offline_knowledge_change();
			CREATE TRIGGER offline_knowledge_policy_change AFTER INSERT OR UPDATE OR DELETE ON offline_package_coverage_policies
				FOR EACH ROW EXECUTE FUNCTION capture_offline_knowledge_change();
			CREATE TRIGGER offline_knowledge_hazard_change AFTER INSERT OR UPDATE OR DELETE ON offline_package_hazard_snapshots
				FOR EACH ROW EXECUTE FUNCTION capture_offline_knowledge_change();
		`);
	}
	async down(q: QueryRunner): Promise<void> {
		await q.query(`DROP TRIGGER offline_knowledge_document_change ON survival_documents;
			DROP TRIGGER offline_knowledge_version_change ON survival_document_versions;
			DROP TRIGGER offline_knowledge_publication_change ON knowledge_chunk_publications;
			DROP TRIGGER offline_knowledge_policy_change ON offline_package_coverage_policies;
			DROP TRIGGER offline_knowledge_hazard_change ON offline_package_hazard_snapshots;
			DROP FUNCTION capture_offline_knowledge_change();`);
		await q.query("DROP TABLE offline_package_coverage_policies, offline_package_hazard_snapshots");
	}
}
