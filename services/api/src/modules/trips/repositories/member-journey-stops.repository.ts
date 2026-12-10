import { Injectable } from "@nestjs/common";
import type { EntityManager } from "typeorm";
import type {
	HandOverMemberDto,
	JourneyStopDto,
	StopMemberJourneyDto,
} from "../dto/member-journey-stop.dto";

export interface StoredJourneyStop extends JourneyStopDto {
	tripId: string;
}

const STOP_SELECT = `SELECT s.id, s.trip_id AS "tripId", s.member_id AS "memberId",
	s.incident_id AS "incidentId", COALESCE(s.outcome, 'waiting') AS status,
	s.stopped_at AS "stoppedAt", reporter.full_name AS "reportedByName",
	s.resolved_at AS "resolvedAt", s.receiver_type AS "receiverType",
	s.receiver_name AS "receiverName", s.note
	FROM trip_member_journey_stops s LEFT JOIN users reporter ON reporter.id = s.reported_by_id`;

@Injectable()
export class MemberJourneyStopsRepository {
	/** The checked-in member named by an injury or illness incident of the Trip. */
	async findInjuredMember(
		manager: EntityManager,
		tripId: string,
		incidentId: string
	): Promise<string | null> {
		const rows: Array<{ memberId: string }> = await manager.query(
			`SELECT m.id AS "memberId" FROM trip_incidents i
			 JOIN booking_members m ON m.id = i.member_id
			 WHERE i.id = $2 AND i.trip_id = $1 AND i.category IN ('injury', 'illness')
			   AND m.member_status = 'joined'`,
			[tripId, incidentId]
		);
		return rows[0]?.memberId ?? null;
	}

	async find(manager: EntityManager, id: string): Promise<StoredJourneyStop | null> {
		const rows: StoredJourneyStop[] = await manager.query(`${STOP_SELECT} WHERE s.id = $1`, [id]);
		return rows[0] ?? null;
	}

	/** Stops that still matter: waiting for rescue, or handed over. Newest first. */
	async listCurrent(manager: EntityManager, tripId: string): Promise<StoredJourneyStop[]> {
		return manager.query(
			`${STOP_SELECT} WHERE s.trip_id = $1 AND s.outcome IS DISTINCT FROM 'resumed'
			 ORDER BY s.stopped_at DESC, s.id`,
			[tripId]
		);
	}

	async insert(
		manager: EntityManager,
		tripId: string,
		memberId: string,
		porterId: string,
		dto: StopMemberJourneyDto,
		stoppedAt: Date
	): Promise<boolean> {
		const rows: unknown[] = await manager.query(
			`WITH inserted AS (
				INSERT INTO trip_member_journey_stops
					(id, trip_id, member_id, incident_id, stopped_at, reported_by_id, captured_offline)
				VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING RETURNING *
			), logged AS (
				INSERT INTO audit_logs (actor_id, action, target_type, target_id, "after", reason)
				SELECT reported_by_id, 'trip_member.journey_stopped', 'booking_member', member_id,
					jsonb_build_object('tripId', trip_id, 'journeyStopId', id, 'incidentId', incident_id,
						'stoppedAt', stopped_at, 'capturedOffline', captured_offline),
					'member_injured_or_ill' FROM inserted
			) SELECT id FROM inserted`,
			[dto.id, tripId, memberId, dto.incidentId, stoppedAt, porterId, dto.capturedOffline ?? false]
		);
		return rows.length > 0;
	}

	/** The member leaves the Trip here, not when the journey stops, so rescuers keep their GPS. */
	async handOver(
		manager: EntityManager,
		stopId: string,
		porterId: string,
		dto: HandOverMemberDto,
		handedOverAt: Date
	): Promise<void> {
		await manager.query(
			`WITH moved AS (
				UPDATE trip_member_journey_stops
				SET outcome = 'handed_over', resolved_at = $2, resolved_by_id = $3,
				    receiver_type = $4, receiver_name = $5, note = $6
				WHERE id = $1 AND outcome IS NULL RETURNING *
			), member AS (
				UPDATE booking_members m
				SET member_status = 'left', left_at = moved.resolved_at,
				    status_updated_by = moved.resolved_by_id, updated_at = now()
				FROM moved WHERE m.id = moved.member_id AND m.member_status = 'joined'
			) INSERT INTO audit_logs (actor_id, action, target_type, target_id, "before", "after", reason)
			  SELECT resolved_by_id, 'trip_member.handed_over', 'booking_member', member_id,
				jsonb_build_object('memberStatus', 'joined'),
				jsonb_build_object('memberStatus', 'left', 'tripId', trip_id, 'journeyStopId', id,
					'receiverType', receiver_type, 'handedOverAt', resolved_at),
				'member_injured_or_ill' FROM moved`,
			[
				stopId,
				handedOverAt,
				porterId,
				dto.receiverType,
				dto.receiverName.trim(),
				dto.note?.trim() || null,
			]
		);
	}

	async resume(manager: EntityManager, stopId: string, porterId: string): Promise<void> {
		await manager.query(
			`WITH moved AS (
				UPDATE trip_member_journey_stops
				SET outcome = 'resumed', resolved_at = clock_timestamp(), resolved_by_id = $2
				WHERE id = $1 AND outcome IS NULL RETURNING *
			) INSERT INTO audit_logs (actor_id, action, target_type, target_id, "after", reason)
			  SELECT resolved_by_id, 'trip_member.journey_resumed', 'booking_member', member_id,
				jsonb_build_object('tripId', trip_id, 'journeyStopId', id, 'resumedAt', resolved_at),
				'porter_confirmed' FROM moved`,
			[stopId, porterId]
		);
	}
}

export function journeyStopView({ tripId: _tripId, ...stop }: StoredJourneyStop): JourneyStopDto {
	return stop;
}
