import type { MigrationInterface, QueryRunner } from "typeorm";

export class RecoverOfflinePackageHazardSources1799200000000 implements MigrationInterface {
	async up(q: QueryRunner): Promise<void> {
		await q.query(`
			CREATE TABLE offline_package_hazard_refresh (
				route_id uuid PRIMARY KEY REFERENCES trekking_routes(id) ON DELETE CASCADE,
				next_check_at timestamptz NOT NULL
			);

			CREATE FUNCTION capture_offline_hazard_validity_change() RETURNS trigger LANGUAGE plpgsql AS $$
			DECLARE scope_geometry jsonb;
			BEGIN
				IF (OLD.snapshot->'source'->>'validUntil' IS NULL) =
					(NEW.snapshot->'source'->>'validUntil' IS NULL) THEN RETURN NULL; END IF;
				scope_geometry := NEW.snapshot->'routeGeometry';
				INSERT INTO offline_package_impacts(trip_id,source_reference,change_context)
				SELECT t.id,'knowledge:offline_package_hazard_snapshots:' || txid_current()::text,
					jsonb_build_object('sourceTable','offline_package_hazard_snapshots')
				FROM trips t JOIN trekking_routes r ON r.id=t.route_id
				WHERE t.status='published' AND (scope_geometry IS NULL OR
					ST_AsGeoJSON(r.route_geom)::jsonb=scope_geometry)
				ON CONFLICT DO NOTHING;
				RETURN NULL;
			END $$;
			CREATE TRIGGER offline_package_hazard_validity_change AFTER UPDATE ON offline_package_hazard_snapshots
				FOR EACH ROW EXECUTE FUNCTION capture_offline_hazard_validity_change();

			CREATE FUNCTION capture_offline_verified_zone_change() RETURNS trigger LANGUAGE plpgsql AS $$
			DECLARE prior jsonb; current_row jsonb; zone_ids uuid[]; hotspot_ids uuid[];
				prior_geom geography; current_geom geography;
				prior_radius double precision; current_radius double precision;
			BEGIN
				prior := CASE WHEN TG_OP='INSERT' THEN '{}'::jsonb ELSE to_jsonb(OLD) END;
				current_row := CASE WHEN TG_OP='DELETE' THEN '{}'::jsonb ELSE to_jsonb(NEW) END;
				IF prior IS NOT DISTINCT FROM current_row THEN RETURN NULL; END IF;
				IF TG_TABLE_NAME='route_danger_zones' THEN
					IF TG_OP<>'INSERT' THEN prior_geom := OLD.geom; prior_radius := OLD.radius_m; END IF;
					IF TG_OP<>'DELETE' THEN current_geom := NEW.geom; current_radius := NEW.radius_m; END IF;
				ELSIF TG_TABLE_NAME='danger_zone_proposals' THEN
					IF (prior->>'status',prior->>'danger_zone_id',prior->>'reviewed_at',prior->'approved_snapshot',prior->>'hazard_type')
						IS NOT DISTINCT FROM
						(current_row->>'status',current_row->>'danger_zone_id',current_row->>'reviewed_at',current_row->'approved_snapshot',current_row->>'hazard_type')
						THEN RETURN NULL; END IF;
					zone_ids := ARRAY[
						CASE WHEN prior->>'status'='APPROVED' THEN (prior->>'danger_zone_id')::uuid END,
						CASE WHEN current_row->>'status'='APPROVED' THEN (current_row->>'danger_zone_id')::uuid END
					];
				ELSIF TG_TABLE_NAME='hotspot_corrective_actions' THEN
					IF (prior - 'impact_requested_at') IS NOT DISTINCT FROM (current_row - 'impact_requested_at')
						THEN RETURN NULL; END IF;
					zone_ids := ARRAY[
						CASE WHEN prior->>'target_type'='trekking_route_danger_zone' THEN (prior->>'target_id')::uuid END,
						CASE WHEN current_row->>'target_type'='trekking_route_danger_zone' THEN (current_row->>'target_id')::uuid END
					];
				ELSE
					IF (prior->>'status',prior->>'evidence_hash',prior->>'route_version',prior->>'status_changed_at')
						IS NOT DISTINCT FROM
						(current_row->>'status',current_row->>'evidence_hash',current_row->>'route_version',current_row->>'status_changed_at')
						THEN RETURN NULL; END IF;
					hotspot_ids := ARRAY[(prior->>'id')::uuid,(current_row->>'id')::uuid];
					SELECT array_agg(target_id) INTO zone_ids FROM hotspot_corrective_actions
					WHERE hotspot_id=ANY(hotspot_ids) AND target_type='trekking_route_danger_zone';
				END IF;
				IF prior_geom IS NULL AND current_geom IS NULL AND array_remove(zone_ids,NULL) IS NULL
					THEN RETURN NULL; END IF;
				INSERT INTO offline_package_impacts(trip_id,source_reference,change_context)
				SELECT t.id,'verified-danger-zone:' || txid_current()::text,
					jsonb_build_object('sourceTable',TG_TABLE_NAME)
				FROM trips t JOIN trekking_routes r ON r.id=t.route_id WHERE t.status='published' AND (
					ST_DWithin(r.route_geom,prior_geom,COALESCE(prior_radius,0))
					OR ST_DWithin(r.route_geom,current_geom,COALESCE(current_radius,0))
					OR EXISTS (SELECT 1 FROM route_danger_zones z WHERE z.id=ANY(zone_ids)
						AND ST_DWithin(r.route_geom,z.geom,COALESCE(z.radius_m,0)))
				)
				ON CONFLICT DO NOTHING;
				RETURN NULL;
			END $$;
			CREATE TRIGGER offline_verified_zone_fact AFTER INSERT OR UPDATE OR DELETE ON route_danger_zones
				FOR EACH ROW EXECUTE FUNCTION capture_offline_verified_zone_change();
			CREATE TRIGGER offline_verified_zone_proposal AFTER INSERT OR UPDATE OR DELETE ON danger_zone_proposals
				FOR EACH ROW EXECUTE FUNCTION capture_offline_verified_zone_change();
			CREATE TRIGGER offline_verified_zone_correction AFTER INSERT OR UPDATE OR DELETE ON hotspot_corrective_actions
				FOR EACH ROW EXECUTE FUNCTION capture_offline_verified_zone_change();
			CREATE TRIGGER offline_verified_zone_hotspot AFTER INSERT OR UPDATE OR DELETE ON potential_safety_hotspots
				FOR EACH ROW EXECUTE FUNCTION capture_offline_verified_zone_change();

			INSERT INTO offline_package_impacts(trip_id,source_reference,change_context)
			SELECT id,'coverage-configuration:offline-coverage-v1',
				jsonb_build_object('configuration','offline-coverage-v1')
			FROM trips WHERE status='published' AND ends_at>clock_timestamp()
			ON CONFLICT DO NOTHING;
		`);
	}

	async down(q: QueryRunner): Promise<void> {
		await q.query(`
			DELETE FROM offline_package_impacts
			WHERE source_reference='coverage-configuration:offline-coverage-v1' AND job_id IS NULL;
			DROP TRIGGER offline_package_hazard_validity_change ON offline_package_hazard_snapshots;
			DROP FUNCTION capture_offline_hazard_validity_change();
			DROP TRIGGER offline_verified_zone_fact ON route_danger_zones;
			DROP TRIGGER offline_verified_zone_proposal ON danger_zone_proposals;
			DROP TRIGGER offline_verified_zone_correction ON hotspot_corrective_actions;
			DROP TRIGGER offline_verified_zone_hotspot ON potential_safety_hotspots;
			DROP FUNCTION capture_offline_verified_zone_change();
			DROP TABLE offline_package_hazard_refresh;
		`);
	}
}
