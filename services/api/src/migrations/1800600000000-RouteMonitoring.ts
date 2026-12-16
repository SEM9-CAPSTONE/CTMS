import type { MigrationInterface, QueryRunner } from "typeorm";

const events = `'trip.review.requested','trip.review.reminder','trip.review.auto_rejected',
'trip.review.moderation_flagged','trip.review.auto_hidden','trip.review.moderation_unverified',
'trip.review.moderation_reminder','trip.review.moderation_escalated','trip.member_device_lost',
'trip.member_journey_stopped','trip.member_journey_resumed','trekking_route.approved'`;
export class RouteMonitoring1800600000000 implements MigrationInterface {
	async up(q: QueryRunner) {
		await q.query(`CREATE TABLE route_monitor_state(route_id uuid PRIMARY KEY REFERENCES trekking_routes(id) ON DELETE CASCADE, updated_at timestamptz NOT NULL, next_check timestamptz NOT NULL,revision text,has_alert boolean NOT NULL DEFAULT false);
CREATE TABLE route_feed_checks(source text PRIMARY KEY,next_check timestamptz NOT NULL);
ALTER TABLE in_app_notifications DROP CONSTRAINT chk_in_app_notifications_event_type,
ADD CONSTRAINT chk_in_app_notifications_event_type CHECK(event_type IN (${events},'trekking_route.access_changed'));
CREATE FUNCTION ctms_schedule_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_TABLE_NAME='route_access_decisions' THEN
 UPDATE route_monitor_state s SET next_check=now() FROM trekking_routes r WHERE s.route_id=r.id AND
 ST_Intersects(r.route_geom,COALESCE(NEW.scope,(SELECT scope FROM route_access_decisions WHERE revision=NEW.supersedes)));
 ELSE
 UPDATE route_monitor_state SET next_check=now() WHERE route_id=NEW.route_id;
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER schedule_notice AFTER INSERT ON route_access_decisions FOR EACH ROW EXECUTE FUNCTION ctms_schedule_check();
CREATE TRIGGER schedule_evidence AFTER INSERT OR UPDATE ON route_evidence_assertions FOR EACH ROW EXECUTE FUNCTION ctms_schedule_check();
CREATE TRIGGER schedule_trip AFTER INSERT OR UPDATE OF starts_at,ends_at,status,route_id ON trips FOR EACH ROW EXECUTE FUNCTION ctms_schedule_check();

-- Empty by default. Only a reviewed policy installed by an operator can enable additional checks.
CREATE TABLE route_eligibility_policy(singleton boolean PRIMARY KEY CHECK(singleton), approval_ref text NOT NULL CHECK(length(trim(approval_ref))>0),enforce_from timestamptz NOT NULL);
CREATE FUNCTION ctms_additional_gate() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE rid uuid; h uuid; path geography; t timestamptz:=clock_timestamp(); finish timestamptz; edges int; fingerprint text;
BEGIN
 IF NOT EXISTS(SELECT FROM route_eligibility_policy WHERE enforce_from<=t) THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME='trips' THEN
 IF NEW.status::text NOT IN ('draft','published','pending_approval') THEN RETURN NEW; END IF;
 rid:=NEW.route_id; t:=NEW.starts_at;finish:=NEW.ends_at;
 SELECT host_id,route_geom INTO h,path FROM trekking_routes WHERE id=rid FOR SHARE;
 ELSE
 IF NEW.status::text NOT IN ('pending_approval','active') THEN RETURN NEW; END IF;
 rid:=NEW.id;h:=NEW.host_id;path:=NEW.route_geom;finish:=t;
 END IF;
 LOCK TABLE route_evidence_assertions IN SHARE MODE;
 edges:=ST_NPoints(path::geometry)-1;
 fingerprint:=encode(sha256(convert_to(replace((ST_AsGeoJSON(path::geometry)::jsonb->'coordinates')::text,' ',''),'UTF8')),'hex');
 IF path IS NULL OR t IS NULL OR finish IS NULL OR finish<t OR EXISTS(
 SELECT FROM route_evidence_assertions e WHERE e.route_id=rid AND e.kind='IMPASSABLE' AND e.geometry_hash=fingerprint AND e.verified_at<=now() AND e.revoked_at IS NULL AND e.valid_from<=finish
 ) OR EXISTS(
 SELECT FROM unnest(ARRAY['COMMERCIAL_ACCESS','TERRAIN','TRACE']) AS required(k) WHERE NOT EXISTS(
 SELECT FROM route_evidence_assertions e WHERE e.route_id=rid AND e.geometry_hash=fingerprint AND e.first_edge=1 AND e.last_edge=edges
 AND e.activity='COMMERCIAL_TREKKING' AND (e.host_id IS NULL OR e.host_id=h)
 AND e.verified_at<=now() AND e.revoked_at IS NULL AND e.valid_from<=t AND e.valid_until>finish
 AND NOT EXISTS(SELECT FROM route_evidence_assertions n WHERE n.supersedes=e.revision AND n.verified_at<=now() AND n.valid_from<=finish)
 AND CASE k WHEN 'COMMERCIAL_ACCESS' THEN e.kind=k AND e.method='OFFICIAL_SIGNED'
 WHEN 'TERRAIN' THEN e.kind=k AND e.method='TERRAIN_VALIDATED'
 ELSE (e.kind,e.method) IN (('SURVEY','SURVEY_VALIDATED'),('FIELD','FIELD_VALIDATED'),('NETWORK','NETWORK_VALIDATED')) END
 )) THEN RAISE EXCEPTION USING ERRCODE='PT401',MESSAGE='HOLD',DETAIL='Cần kiểm tra lại bằng chứng và quyền tổ chức chuyến.'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER validate_evidence_route BEFORE INSERT OR UPDATE OF status,route_geom ON trekking_routes FOR EACH ROW EXECUTE FUNCTION ctms_additional_gate();
CREATE TRIGGER validate_evidence_trip BEFORE INSERT OR UPDATE OF status,route_id,starts_at,ends_at ON trips FOR EACH ROW EXECUTE FUNCTION ctms_additional_gate();`);
	}
	async down(q: QueryRunner) {
		await q.query(`ALTER TABLE in_app_notifications DROP CONSTRAINT chk_in_app_notifications_event_type, ADD CONSTRAINT chk_in_app_notifications_event_type CHECK(event_type IN (${events}));
DROP TRIGGER validate_evidence_trip ON trips; DROP TRIGGER validate_evidence_route ON trekking_routes;
DROP FUNCTION ctms_additional_gate(); DROP TABLE route_eligibility_policy;
DROP TRIGGER schedule_trip ON trips; DROP TRIGGER schedule_evidence ON route_evidence_assertions; DROP TRIGGER schedule_notice ON route_access_decisions; DROP FUNCTION ctms_schedule_check(); DROP TABLE route_monitor_state,route_feed_checks;`);
	}
}
