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
	'trekking_route.approved'
`;
const RESUMED_EVENT = "'trip.member_journey_resumed'";

/** BR-500: the Host is told to call off the rescue when the member can continue. */
export class AddJourneyResumedNotification1800100000000 implements MigrationInterface {
	name = "AddJourneyResumedNotification1800100000000";

	async up(runner: QueryRunner): Promise<void> {
		await this.allow(runner, `${EXISTING_EVENTS}, ${RESUMED_EVENT}`);
	}

	async down(runner: QueryRunner): Promise<void> {
		await runner.query(`DELETE FROM in_app_notifications WHERE event_type = ${RESUMED_EVENT}`);
		await this.allow(runner, EXISTING_EVENTS);
	}

	private async allow(runner: QueryRunner, events: string): Promise<void> {
		await runner.query(`
			ALTER TABLE in_app_notifications
				DROP CONSTRAINT CHK_in_app_notifications_event_type,
				ADD CONSTRAINT CHK_in_app_notifications_event_type CHECK (event_type IN (${events}))
		`);
	}
}
