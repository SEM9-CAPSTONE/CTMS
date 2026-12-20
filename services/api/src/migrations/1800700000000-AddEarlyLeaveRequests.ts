import type { MigrationInterface, QueryRunner } from "typeorm";

const EXISTING_EVENTS = `
	'trip.review.requested',
	'trip.review.reminder',
	'trip.review.auto_rejected',
	'trip.review.moderation_flagged',
	'trip.review.auto_hidden',
	'trip.review.moderation_unverified',
	'trip.review.moderation_reminder',
	'trip.review.moderation_escalated',
	'trip.member_device_lost',
	'trip.member_journey_stopped',
	'trip.member_journey_resumed',
	'trekking_route.approved',
	'trekking_route.access_changed'
`;
const LEFT_EARLY_EVENT = "'trip.member_left_early'";

/**
 * BR-501: a Camper asks to leave an ongoing Trip and commits to the stated terms; they leave only
 * once the Porter confirms. What they committed to can never be changed afterwards.
 */
export class AddEarlyLeaveRequests1800700000000 implements MigrationInterface {
	name = "AddEarlyLeaveRequests1800700000000";

	async up(runner: QueryRunner): Promise<void> {
		await runner.query(`
			CREATE TABLE trip_early_leave_requests (
				id uuid PRIMARY KEY,
				trip_id uuid NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
				member_id uuid NOT NULL REFERENCES booking_members(id) ON DELETE CASCADE,
				requested_by_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
				reason varchar(500) NOT NULL,
				emergency_phone varchar(20) NOT NULL,
				commitment_version varchar(20) NOT NULL,
				commitment_items jsonb NOT NULL,
				committed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
				outcome varchar(20) CHECK (outcome IN ('approved', 'declined', 'withdrawn')),
				resolved_at timestamptz,
				resolved_by_id uuid REFERENCES users(id) ON DELETE RESTRICT,
				decline_reason varchar(500),
				CHECK ((outcome IS NULL) = (resolved_at IS NULL)),
				CHECK ((outcome IS NULL) = (resolved_by_id IS NULL)),
				CHECK ((outcome IS NOT DISTINCT FROM 'declined') = (decline_reason IS NOT NULL))
			)
		`);
		await runner.query(`
			CREATE UNIQUE INDEX uq_trip_early_leave_requests_pending
			ON trip_early_leave_requests(member_id) WHERE outcome IS NULL
		`);
		await runner.query(
			"CREATE INDEX idx_trip_early_leave_requests_trip ON trip_early_leave_requests(trip_id)"
		);
		await runner.query(`
			CREATE FUNCTION ctms_protect_early_leave_commitment() RETURNS trigger LANGUAGE plpgsql AS $$
			BEGIN
				IF OLD.outcome IS NOT NULL OR
					(NEW.id, NEW.trip_id, NEW.member_id, NEW.requested_by_id, NEW.reason, NEW.emergency_phone,
						NEW.commitment_version, NEW.commitment_items, NEW.committed_at)
					IS DISTINCT FROM
					(OLD.id, OLD.trip_id, OLD.member_id, OLD.requested_by_id, OLD.reason, OLD.emergency_phone,
						OLD.commitment_version, OLD.commitment_items, OLD.committed_at)
				THEN
					RAISE EXCEPTION 'An early leave commitment cannot be changed';
				END IF;
				RETURN NEW;
			END; $$
		`);
		await runner.query(`
			CREATE TRIGGER protect_early_leave_commitment BEFORE UPDATE ON trip_early_leave_requests
			FOR EACH ROW EXECUTE FUNCTION ctms_protect_early_leave_commitment()
		`);
		await this.allow(runner, `${EXISTING_EVENTS}, ${LEFT_EARLY_EVENT}`);
	}

	async down(runner: QueryRunner): Promise<void> {
		await runner.query(`DELETE FROM in_app_notifications WHERE event_type = ${LEFT_EARLY_EVENT}`);
		await this.allow(runner, EXISTING_EVENTS);
		await runner.query("DROP TABLE trip_early_leave_requests");
		await runner.query("DROP FUNCTION ctms_protect_early_leave_commitment()");
	}

	private async allow(runner: QueryRunner, events: string): Promise<void> {
		await runner.query(`
			ALTER TABLE in_app_notifications
				DROP CONSTRAINT CHK_in_app_notifications_event_type,
				ADD CONSTRAINT CHK_in_app_notifications_event_type CHECK (event_type IN (${events}))
		`);
	}
}
