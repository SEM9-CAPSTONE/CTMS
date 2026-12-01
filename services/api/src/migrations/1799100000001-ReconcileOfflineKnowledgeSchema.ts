import type { MigrationInterface, QueryRunner } from "typeorm";

/** Repairs databases that recorded the earlier coverage-table-only build of 1799100000000. */
export class ReconcileOfflineKnowledgeSchema1799100000001 implements MigrationInterface {
	async up(q: QueryRunner): Promise<void> {
		await q.query(`
			CREATE TABLE IF NOT EXISTS offline_package_hazard_snapshots (
				route_fingerprint text NOT NULL,
				source_id text NOT NULL,
				snapshot jsonb NOT NULL,
				PRIMARY KEY(route_fingerprint,source_id)
			);
		`);
		const [schema]: { capture: string | null }[] = await q.query(
			"SELECT to_regprocedure('capture_offline_knowledge_change()') AS capture"
		);
		if (!schema.capture) {
			await q.query(`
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
			`);
		}
		await q.query(`
			DO $$
			BEGIN
				IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='offline_knowledge_document_change'
					AND tgrelid='survival_documents'::regclass) THEN
					CREATE TRIGGER offline_knowledge_document_change AFTER UPDATE OR DELETE ON survival_documents
					FOR EACH ROW EXECUTE FUNCTION capture_offline_knowledge_change();
				END IF;
				IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='offline_knowledge_version_change'
					AND tgrelid='survival_document_versions'::regclass) THEN
					CREATE TRIGGER offline_knowledge_version_change AFTER UPDATE OR DELETE ON survival_document_versions
					FOR EACH ROW EXECUTE FUNCTION capture_offline_knowledge_change();
				END IF;
				IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='offline_knowledge_publication_change'
					AND tgrelid='knowledge_chunk_publications'::regclass) THEN
					CREATE TRIGGER offline_knowledge_publication_change AFTER INSERT OR UPDATE OR DELETE ON knowledge_chunk_publications
					FOR EACH ROW EXECUTE FUNCTION capture_offline_knowledge_change();
				END IF;
				IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='offline_knowledge_policy_change'
					AND tgrelid='offline_package_coverage_policies'::regclass) THEN
					CREATE TRIGGER offline_knowledge_policy_change AFTER INSERT OR UPDATE OR DELETE ON offline_package_coverage_policies
					FOR EACH ROW EXECUTE FUNCTION capture_offline_knowledge_change();
				END IF;
				IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='offline_knowledge_hazard_change'
					AND tgrelid='offline_package_hazard_snapshots'::regclass) THEN
					CREATE TRIGGER offline_knowledge_hazard_change AFTER INSERT OR UPDATE OR DELETE ON offline_package_hazard_snapshots
					FOR EACH ROW EXECUTE FUNCTION capture_offline_knowledge_change();
				END IF;
			END $$;
		`);
	}

	async down(_q: QueryRunner): Promise<void> {
		// Canonical tables and triggers belong to 1799100000000 and may contain operational data.
	}
}
