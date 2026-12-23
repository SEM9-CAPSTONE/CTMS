import type { MigrationInterface, QueryRunner } from "typeorm";

export class RouteAccessReviewHold1801100000000 implements MigrationInterface {
	name = "RouteAccessReviewHold1801100000000";

	async up(runner: QueryRunner): Promise<void> {
		await runner.query(`
CREATE TABLE route_access_review_leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  host_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  query_name text NOT NULL,
  scope_name text NOT NULL,
  source_url text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(host_id, query_name, scope_name, source_url)
);
CREATE TABLE route_access_review_bindings (
  route_id uuid NOT NULL REFERENCES trekking_routes(id) ON DELETE CASCADE,
  lead_id uuid NOT NULL REFERENCES route_access_review_leads(id) ON DELETE CASCADE,
  PRIMARY KEY(route_id, lead_id)
);

CREATE FUNCTION ctms_guard_route_access_review() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE selected_route_id uuid; selected_host_id uuid; selected_name text; held boolean;
BEGIN
  IF TG_TABLE_NAME = 'trips' THEN
    IF NEW.status::text NOT IN ('draft', 'pending_approval', 'published') THEN RETURN NEW; END IF;
    IF TG_OP = 'UPDATE' AND (NEW.route_id, NEW.status, NEW.starts_at, NEW.ends_at)
       IS NOT DISTINCT FROM (OLD.route_id, OLD.status, OLD.starts_at, OLD.ends_at) THEN RETURN NEW; END IF;
    SELECT r.id, r.host_id, r.name INTO selected_route_id, selected_host_id, selected_name
    FROM trekking_routes r WHERE r.id = NEW.route_id FOR SHARE;
  ELSE
    IF NEW.status::text NOT IN ('pending_approval', 'active') THEN RETURN NEW; END IF;
    selected_route_id := NEW.id;
    selected_host_id := NEW.host_id;
    selected_name := NEW.name;
  END IF;

  -- An unresolved lead pauses approval. It supplies no restriction geometry.
  SELECT EXISTS (SELECT 1 FROM route_access_review_bindings b WHERE b.route_id = selected_route_id)
    OR EXISTS (
      SELECT 1 FROM route_access_review_leads l
      WHERE l.host_id = selected_host_id
        AND (
          strpos(' ' || lower(regexp_replace(selected_name, '[^[:alnum:]]+', ' ', 'g')) || ' ',
                 ' ' || lower(l.query_name) || ' ') > 0
          OR strpos(' ' || lower(regexp_replace(selected_name, '[^[:alnum:]]+', ' ', 'g')) || ' ',
                    ' ' || lower(l.scope_name) || ' ') > 0
        )
    ) INTO held;
  IF held THEN
    RAISE EXCEPTION USING ERRCODE = 'PT401', MESSAGE = 'REVIEW_HOLD',
      DETAIL = 'Tuyến có cảnh báo tiếp cận cần xác minh vị trí áp dụng trước khi duyệt hoặc tạo chuyến.';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER guard_trek_access_review
BEFORE INSERT OR UPDATE OF status, route_geom, name ON trekking_routes
FOR EACH ROW EXECUTE FUNCTION ctms_guard_route_access_review();
CREATE TRIGGER guard_trip_access_review
BEFORE INSERT OR UPDATE OF status, route_id, starts_at, ends_at ON trips
FOR EACH ROW EXECUTE FUNCTION ctms_guard_route_access_review();
`);
	}

	async down(runner: QueryRunner): Promise<void> {
		await runner.query(`
DROP TRIGGER guard_trip_access_review ON trips;
DROP TRIGGER guard_trek_access_review ON trekking_routes;
DROP FUNCTION ctms_guard_route_access_review();
DROP TABLE route_access_review_bindings, route_access_review_leads;
`);
	}
}
