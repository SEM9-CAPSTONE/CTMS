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
	'trekking_route.approved'
`;
const DEVICE_LOST_EVENT = "'trip.member_device_lost'";

/**
 * BR-498 / BR-499: a Porter records that a member's phone is unusable, confirms checkpoints on the
 * member's behalf with a trace, and accounts for every member before ending the Trip.
 */
export class AddPorterLostDeviceHandling1799900000000 implements MigrationInterface {
	name = "AddPorterLostDeviceHandling1799900000000";

	async up(runner: QueryRunner): Promise<void> {
		await runner.query(`
			CREATE TABLE trip_member_device_losses (
				id uuid PRIMARY KEY,
				trip_id uuid NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
				member_id uuid NOT NULL REFERENCES booking_members(id) ON DELETE CASCADE,
				reason varchar(20) NOT NULL CHECK (reason IN ('lost', 'damaged', 'out_of_battery')),
				note varchar(500),
				reported_by_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
				reported_at timestamptz NOT NULL,
				captured_offline boolean NOT NULL DEFAULT false,
				recovered_at timestamptz,
				recovered_by_id uuid REFERENCES users(id) ON DELETE RESTRICT,
				created_at timestamptz NOT NULL DEFAULT now()
			)
		`);
		await runner.query(`
			CREATE UNIQUE INDEX uq_trip_member_device_losses_open
			ON trip_member_device_losses(trip_id, member_id) WHERE recovered_at IS NULL
		`);
		await runner.query(`
			CREATE TABLE trip_member_end_checks (
				trip_id uuid NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
				member_id uuid NOT NULL REFERENCES booking_members(id) ON DELETE CASCADE,
				outcome varchar(20) NOT NULL CHECK (outcome IN ('safe', 'left_early', 'absent')),
				reason varchar(500),
				confirmed_by_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
				confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
				PRIMARY KEY (trip_id, member_id),
				CHECK (outcome = 'safe' OR reason IS NOT NULL)
			)
		`);
		await runner.query(`
			ALTER TABLE checkpoint_visits
				ADD COLUMN confirmation_source varchar(20) NOT NULL DEFAULT 'porter_group'
					CHECK (confirmation_source IN ('porter_group', 'porter_proxy')),
				ADD COLUMN device_loss_id uuid REFERENCES trip_member_device_losses(id) ON DELETE SET NULL
		`);
		await runner.query(`
			ALTER TABLE in_app_notifications
				DROP CONSTRAINT CHK_in_app_notifications_event_type,
				ADD CONSTRAINT CHK_in_app_notifications_event_type
					CHECK (event_type IN (${EXISTING_EVENTS}, ${DEVICE_LOST_EVENT}))
		`);
	}

	async down(runner: QueryRunner): Promise<void> {
		await runner.query(`DELETE FROM in_app_notifications WHERE event_type = ${DEVICE_LOST_EVENT}`);
		await runner.query(`
			ALTER TABLE in_app_notifications
				DROP CONSTRAINT CHK_in_app_notifications_event_type,
				ADD CONSTRAINT CHK_in_app_notifications_event_type
					CHECK (event_type IN (${EXISTING_EVENTS}))
		`);
		await runner.query(
			"ALTER TABLE checkpoint_visits DROP COLUMN device_loss_id, DROP COLUMN confirmation_source"
		);
		await runner.query("DROP TABLE trip_member_end_checks");
		await runner.query("DROP TABLE trip_member_device_losses");
	}
}
