import type { MigrationInterface, QueryRunner } from "typeorm";

export class RouteIncidentDiscovery1800700000000 implements MigrationInterface {
	async up(runner: QueryRunner) {
		await runner.query(`
CREATE TABLE route_incident_scopes (
 scope text PRIMARY KEY, report jsonb NOT NULL DEFAULT '{"status":"UNAVAILABLE","candidates":[],"validatedExtractions":[]}',
 checked_at timestamptz, next_check timestamptz NOT NULL DEFAULT now(), commercial_hold boolean NOT NULL DEFAULT false
);
CREATE TABLE route_incident_selections (
 token uuid PRIMARY KEY, host_id uuid NOT NULL, scope text NOT NULL REFERENCES route_incident_scopes(scope), expires_at timestamptz NOT NULL
);
CREATE TABLE route_incident_bindings (
 route_id uuid PRIMARY KEY REFERENCES trekking_routes(id) ON DELETE CASCADE,
 scope text NOT NULL REFERENCES route_incident_scopes(scope)
);
CREATE INDEX route_incident_binding_scope ON route_incident_bindings(scope);
CREATE INDEX route_incident_selection_expiry ON route_incident_selections(expires_at);
-- Commercial decisions must not influence route geometry or routing network screening.
CREATE OR REPLACE FUNCTION ctms_route_access(path geography, start_time timestamptz,end_time timestamptz)
RETURNS TABLE(revision bigint,effect text,reason text) LANGUAGE sql STABLE AS $$
 SELECT d.revision,CASE WHEN d.action='WARN_ONLY' THEN 'WARN_ONLY' WHEN d.valid_until<=start_time THEN 'HOLD' ELSE d.action END,d.reason_vi::text
 FROM route_access_decisions d
 WHERE d.action<>'REOPEN' AND d.valid_from<end_time AND ST_Intersects(d.scope,path)
 AND COALESCE(d.payload::jsonb->>'claim','') <> 'COMMERCIAL_PROHIBITION'
 AND (d.action<>'WARN_ONLY' OR d.valid_until IS NULL OR d.valid_until>start_time)
 AND NOT EXISTS(SELECT 1 FROM route_access_decisions r WHERE r.supersedes=d.revision AND r.valid_from<=start_time)
 ORDER BY CASE d.action WHEN 'BLOCKED' THEN 0 WHEN 'RESTRICTED' THEN 1 WHEN 'HOLD' THEN 2 ELSE 3 END,d.revision DESC
$$;
CREATE FUNCTION ctms_trip_commercial_access(path geography,start_time timestamptz,end_time timestamptz)
RETURNS TABLE(revision bigint,effect text,reason text) LANGUAGE sql STABLE AS $$
 SELECT d.revision,CASE WHEN d.valid_until<=start_time THEN 'HOLD' ELSE d.action END,d.reason_vi::text
 FROM route_access_decisions d
 WHERE d.action IN ('BLOCKED','HOLD','RESTRICTED') AND d.payload::jsonb->>'claim'='COMMERCIAL_PROHIBITION'
 AND d.valid_from<end_time AND ST_Intersects(d.scope,path)
 AND NOT EXISTS(SELECT 1 FROM route_access_decisions r WHERE r.supersedes=d.revision AND r.valid_from<=start_time)
 ORDER BY CASE d.action WHEN 'BLOCKED' THEN 0 ELSE 1 END,d.revision DESC
$$;
CREATE FUNCTION ctms_guard_trip_commercial() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE path geography; decision record; unresolved boolean; incident_report jsonb;
BEGIN
 IF NEW.status::text NOT IN ('pending_approval','published') THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND (NEW.route_id,NEW.starts_at,NEW.ends_at,NEW.status)
 IS NOT DISTINCT FROM (OLD.route_id,OLD.starts_at,OLD.ends_at,OLD.status) THEN RETURN NEW; END IF;
 SELECT route_geom INTO path FROM trekking_routes WHERE id=NEW.route_id FOR SHARE;
 LOCK TABLE route_access_decisions IN SHARE MODE;
 SELECT * INTO decision FROM ctms_trip_commercial_access(path,NEW.starts_at,NEW.ends_at) LIMIT 1;
 IF FOUND THEN RAISE EXCEPTION USING ERRCODE='PT401',MESSAGE=decision.effect,DETAIL=decision.reason; END IF;
 -- Serialize with worker updates. Discovery is a HOLD, never a confirmed prohibition.
 SELECT (s.commercial_hold OR s.checked_at IS NULL),s.report INTO unresolved,incident_report FROM route_incident_scopes s JOIN route_incident_bindings b ON b.scope=s.scope
 WHERE b.route_id=NEW.route_id FOR SHARE OF s;
 IF unresolved AND EXISTS (
   SELECT 1 FROM (
     SELECT c->>'sourceUrl' AS url FROM jsonb_array_elements(incident_report->'candidates') c WHERE c->>'commercialCandidate'='true'
     UNION SELECT f->>'sourceUrl' FROM jsonb_array_elements(incident_report->'validatedExtractions') f WHERE f->>'commercialRestriction' IN ('CONDITIONAL','PROHIBITED')
   ) material
 ) AND NOT EXISTS (
   SELECT 1 FROM (
     SELECT c->>'sourceUrl' AS url FROM jsonb_array_elements(incident_report->'candidates') c WHERE c->>'commercialCandidate'='true'
     UNION SELECT f->>'sourceUrl' FROM jsonb_array_elements(incident_report->'validatedExtractions') f WHERE f->>'commercialRestriction' IN ('CONDITIONAL','PROHIBITED')
   ) material WHERE NOT EXISTS (
     SELECT 1 FROM route_access_decisions d JOIN route_access_decisions r ON r.supersedes=d.revision
     WHERE d.evidence_url=material.url AND d.payload::jsonb->>'claim'='COMMERCIAL_PROHIBITION'
     AND r.payload::jsonb->>'claim'='COMMERCIAL_REOPEN' AND r.valid_from<=NEW.starts_at
     AND ST_Intersects(d.scope,path)
   )
 ) THEN unresolved:=false; END IF;
 IF unresolved THEN RAISE EXCEPTION USING ERRCODE='PT401',MESSAGE='HOLD',DETAIL='Chưa xác minh được hạn chế thương mại tại địa điểm của tuyến.'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_trip_commercial BEFORE INSERT OR UPDATE OF status,route_id,starts_at,ends_at ON trips
 FOR EACH ROW EXECUTE FUNCTION ctms_guard_trip_commercial();
`);
	}
	async down(runner: QueryRunner) {
		await runner.query(`
DROP TRIGGER guard_trip_commercial ON trips;
DROP FUNCTION ctms_guard_trip_commercial();
DROP FUNCTION ctms_trip_commercial_access(geography,timestamptz,timestamptz);
CREATE OR REPLACE FUNCTION ctms_route_access(path geography,start_time timestamptz,end_time timestamptz)
RETURNS TABLE(revision bigint,effect text,reason text) LANGUAGE sql STABLE AS $$
 SELECT d.revision,CASE WHEN d.action='WARN_ONLY' THEN 'WARN_ONLY' WHEN d.valid_until<=start_time THEN 'HOLD' ELSE d.action END,d.reason_vi::text
 FROM route_access_decisions d WHERE d.action<>'REOPEN' AND d.valid_from<end_time AND ST_Intersects(d.scope,path)
 AND (d.action<>'WARN_ONLY' OR d.valid_until IS NULL OR d.valid_until>start_time)
 AND NOT EXISTS(SELECT 1 FROM route_access_decisions r WHERE r.supersedes=d.revision AND r.valid_from<=start_time)
 ORDER BY CASE d.action WHEN 'BLOCKED' THEN 0 WHEN 'RESTRICTED' THEN 1 WHEN 'HOLD' THEN 2 ELSE 3 END,d.revision DESC
$$;
DROP TABLE route_incident_bindings,route_incident_selections,route_incident_scopes;
`);
	}
}
