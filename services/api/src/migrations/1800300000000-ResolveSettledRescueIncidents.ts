import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * BR-500: the incident behind a Porter's rescue report now follows the Porter's outcome. Reports
 * settled before that rule left their incident open with no screen to close it from.
 */
export class ResolveSettledRescueIncidents1800300000000 implements MigrationInterface {
	name = "ResolveSettledRescueIncidents1800300000000";

	async up(runner: QueryRunner): Promise<void> {
		await runner.query(`
			WITH settled AS (
				SELECT DISTINCT ON (i.id) i.id, i.status, s.resolved_by_id, s.outcome, s.receiver_name
				FROM trip_incidents i JOIN trip_member_journey_stops s ON s.incident_id = i.id
				WHERE i.status IN ('open', 'investigating') AND s.outcome IS NOT NULL
				  AND NOT EXISTS (SELECT 1 FROM trip_member_journey_stops w
					WHERE w.incident_id = i.id AND w.outcome IS NULL)
				ORDER BY i.id, s.resolved_at DESC
			), moved AS (
				UPDATE trip_incidents i SET status = 'resolved' FROM settled WHERE i.id = settled.id
			) INSERT INTO incident_actions (id, incident_id, actor_id, action, from_status, to_status, note)
			SELECT gen_random_uuid(), id, resolved_by_id, 'status_changed', status, 'resolved',
				CASE outcome WHEN 'handed_over' THEN 'Đã bàn giao cho ' || receiver_name
					ELSE 'Thành viên đã ổn, tiếp tục hành trình' END
			FROM settled
		`);
	}

	/** The earlier status is kept in the incident history; nothing is reopened automatically. */
	async down(): Promise<void> {}
}
