import type { MigrationInterface, QueryRunner } from "typeorm";

// Append-only operational decisions. Ingestion is restricted to trusted server workflows.
export class RouteAccess1800400000000 implements MigrationInterface {
	async up(runner: QueryRunner) {
		await runner.query(`
CREATE TABLE route_access_decisions (
 revision bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 authority text NOT NULL CHECK(btrim(authority)<>''),
 notice text NOT NULL CHECK(btrim(notice)<>''),
 restriction_key text NOT NULL CHECK(btrim(restriction_key)<>''),
 evidence_url text NOT NULL CHECK(evidence_url LIKE 'https://%'),
 permission_ref text NOT NULL CHECK(btrim(permission_ref)<>''),
 reason_vi varchar(500) NOT NULL CHECK(btrim(reason_vi)<>''),
 payload text NOT NULL,signature text NOT NULL,
 action text NOT NULL CHECK(action IN ('BLOCKED','RESTRICTED','HOLD','REOPEN','WARN_ONLY')),
 mode text NOT NULL CHECK(mode IN ('FOOT','ALL','VEHICLE')),
 CHECK(mode<>'VEHICLE' OR action='WARN_ONLY'),
 scope geography(Geometry,4326),
 scope_name text NOT NULL CHECK(btrim(scope_name)<>''),
 issued_at timestamptz NOT NULL,
 valid_from timestamptz NOT NULL,
 valid_until timestamptz,
 checked_at timestamptz NOT NULL DEFAULT now(),
 supersedes bigint UNIQUE REFERENCES route_access_decisions(revision),
 UNIQUE(authority,notice,restriction_key,mode),
 CHECK(valid_until IS NULL OR valid_until>valid_from),
 CHECK((action='REOPEN')=(supersedes IS NOT NULL)),
 CHECK(action<>'REOPEN' OR valid_until IS NULL),
 CHECK(scope IS NULL OR (ST_IsValid(scope::geometry) AND NOT ST_IsEmpty(scope::geometry))),
 CHECK(scope IS NOT NULL OR action='REOPEN')
);
CREATE INDEX route_access_scope ON route_access_decisions USING gist(scope);
CREATE FUNCTION ctms_access_record() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Append only'; END IF;
 IF NEW.action='REOPEN' AND NOT EXISTS (
 SELECT 1 FROM route_access_decisions d WHERE d.revision=NEW.supersedes AND d.action<>'REOPEN'
 AND d.authority=NEW.authority AND d.mode=NEW.mode AND d.restriction_key=NEW.restriction_key
 AND d.scope_name=NEW.scope_name AND d.issued_at<NEW.issued_at AND NEW.valid_from>=d.valid_from
 AND NEW.scope IS NULL
 ) THEN RAISE EXCEPTION 'Invalid reopening'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER ctms_access_record BEFORE INSERT OR UPDATE OR DELETE ON route_access_decisions
 FOR EACH ROW EXECUTE FUNCTION ctms_access_record();

CREATE FUNCTION ctms_route_access(path geography, start_time timestamptz,end_time timestamptz)
RETURNS TABLE(revision bigint,effect text,reason text) LANGUAGE sql STABLE AS $$
 SELECT d.revision,CASE WHEN d.action='WARN_ONLY' THEN 'WARN_ONLY' WHEN d.valid_until<=start_time THEN 'HOLD' ELSE d.action END,d.reason_vi::text
 FROM route_access_decisions d
 WHERE d.action<>'REOPEN' AND d.valid_from<end_time
 AND ST_Intersects(d.scope,path)
 AND (d.action<>'WARN_ONLY' OR d.valid_until IS NULL OR d.valid_until>start_time)
 AND NOT EXISTS(SELECT 1 FROM route_access_decisions r WHERE r.supersedes=d.revision AND r.valid_from<=start_time)
 ORDER BY CASE d.action WHEN 'BLOCKED' THEN 0 WHEN 'RESTRICTED' THEN 1 WHEN 'HOLD' THEN 2 ELSE 3 END,d.revision DESC
$$;

CREATE FUNCTION ctms_guard_route_access() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE path geography; t timestamptz; finish timestamptz; decision record;
BEGIN
 IF TG_TABLE_NAME='trips' THEN
   IF NEW.status::text NOT IN ('draft','pending_approval','published') THEN RETURN NEW; END IF;
   IF TG_OP='UPDATE' AND (NEW.route_id,NEW.starts_at,NEW.ends_at,NEW.status)
       IS NOT DISTINCT FROM (OLD.route_id,OLD.starts_at,OLD.ends_at,OLD.status) THEN RETURN NEW; END IF;
   SELECT route_geom INTO path FROM trekking_routes WHERE id=NEW.route_id FOR SHARE;
   t:=NEW.starts_at; finish:=NEW.ends_at;
 ELSE
   IF NEW.status::text NOT IN ('pending_approval','active') THEN RETURN NEW; END IF;
   path:=NEW.route_geom;
 END IF;
 LOCK TABLE route_access_decisions IN SHARE MODE;
 t:=COALESCE(t,clock_timestamp());
 finish:=COALESCE(finish,t+interval '1 microsecond');
 SELECT * INTO decision FROM ctms_route_access(path,t,finish) WHERE effect<>'WARN_ONLY' LIMIT 1;
 IF FOUND THEN RAISE EXCEPTION USING ERRCODE='PT401',MESSAGE=decision.effect,DETAIL=decision.reason; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_trek_access BEFORE INSERT OR UPDATE OF status,route_geom ON trekking_routes
 FOR EACH ROW EXECUTE FUNCTION ctms_guard_route_access();
CREATE TRIGGER guard_trip_access BEFORE INSERT OR UPDATE OF status,route_id,starts_at,ends_at ON trips
 FOR EACH ROW EXECUTE FUNCTION ctms_guard_route_access();
`);
	}
	async down(runner: QueryRunner) {
		await runner.query(`DROP TRIGGER guard_trip_access ON trips;
DROP TRIGGER guard_trek_access ON trekking_routes;
DROP FUNCTION ctms_guard_route_access();
DROP FUNCTION ctms_route_access(geography,timestamptz,timestamptz);
DROP TABLE route_access_decisions;
DROP FUNCTION ctms_access_record();`);
	}
}
