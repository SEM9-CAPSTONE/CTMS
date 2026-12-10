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
	'trekking_route.approved'
`;
const JOURNEY_STOPPED_EVENT = "'trip.member_journey_stopped'";

/**
 * BR-500: an injured or ill member stops the journey, waits for rescue, and leaves the Trip only
 * when handed over to someone. The group continues in the meantime.
 */
export class AddMemberJourneyStops1800000000000 implements MigrationInterface {
	name = "AddMemberJourneyStops1800000000000";

	async up(runner: QueryRunner): Promise<void> {
		await runner.query(`
			ALTER TABLE trip_incidents
				ADD COLUMN member_id uuid REFERENCES booking_members(id) ON DELETE SET NULL
		`);
		await runner.query(`
			CREATE TABLE trip_member_journey_stops (
				id uuid PRIMARY KEY,
				trip_id uuid NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
				member_id uuid NOT NULL REFERENCES booking_members(id) ON DELETE CASCADE,
				incident_id uuid NOT NULL REFERENCES trip_incidents(id) ON DELETE CASCADE,
				stopped_at timestamptz NOT NULL,
				reported_by_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
				captured_offline boolean NOT NULL DEFAULT false,
				outcome varchar(20) CHECK (outcome IN ('handed_over', 'resumed')),
				resolved_at timestamptz,
				resolved_by_id uuid REFERENCES users(id) ON DELETE RESTRICT,
				receiver_type varchar(20) CHECK (receiver_type IN ('host', 'medical', 'rescue', 'family')),
				receiver_name varchar(150),
				note varchar(500),
				created_at timestamptz NOT NULL DEFAULT now(),
				CHECK ((outcome IS NULL) = (resolved_at IS NULL)),
				CHECK ((outcome IS NULL) = (resolved_by_id IS NULL)),
				CHECK (outcome IS DISTINCT FROM 'handed_over'
					OR (receiver_type IS NOT NULL AND receiver_name IS NOT NULL))
			)
		`);
		await runner.query(`
			CREATE UNIQUE INDEX uq_trip_member_journey_stops_waiting
			ON trip_member_journey_stops(trip_id, member_id) WHERE outcome IS NULL
		`);
		await runner.query(`
			ALTER TABLE in_app_notifications
				DROP CONSTRAINT CHK_in_app_notifications_event_type,
				ADD CONSTRAINT CHK_in_app_notifications_event_type
					CHECK (event_type IN (${EXISTING_EVENTS}, ${JOURNEY_STOPPED_EVENT}))
		`);
	}

	async down(runner: QueryRunner): Promise<void> {
		await runner.query(
			`DELETE FROM in_app_notifications WHERE event_type = ${JOURNEY_STOPPED_EVENT}`
		);
		await runner.query(`
			ALTER TABLE in_app_notifications
				DROP CONSTRAINT CHK_in_app_notifications_event_type,
				ADD CONSTRAINT CHK_in_app_notifications_event_type
					CHECK (event_type IN (${EXISTING_EVENTS}))
		`);
		await runner.query("DROP TABLE trip_member_journey_stops");
		await runner.query("ALTER TABLE trip_incidents DROP COLUMN member_id");
	}
}
