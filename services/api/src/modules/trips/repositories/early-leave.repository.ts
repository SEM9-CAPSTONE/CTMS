import { Injectable } from "@nestjs/common";
import type { EntityManager } from "typeorm";
import type {
	EarlyLeaveCommitmentDto,
	EarlyLeaveDto,
	RequestEarlyLeaveDto,
} from "../dto/early-leave.dto";

export interface LeavingMember {
	memberId: string;
	memberStatus: "registered" | "joined" | "left";
	awaitingRescue: boolean;
	sosOpen: boolean;
}

export interface StoredEarlyLeave extends EarlyLeaveDto {
	tripId: string;
}

const REQUEST_SELECT = `SELECT r.id, r.trip_id AS "tripId", r.member_id AS "memberId",
	COALESCE(r.outcome, 'pending') AS status, r.reason, r.emergency_phone AS "emergencyPhone",
	jsonb_build_object('version', r.commitment_version, 'items', r.commitment_items) AS commitment,
	r.committed_at AS "committedAt", r.resolved_at AS "resolvedAt",
	resolver.full_name AS "resolvedByName", r.decline_reason AS "declineReason"
	FROM trip_early_leave_requests r LEFT JOIN users resolver ON resolver.id = r.resolved_by_id`;

const MEMBER_SELECT = `SELECT m.id AS "memberId", m.member_status AS "memberStatus",
	EXISTS (SELECT 1 FROM trip_member_journey_stops s
		WHERE s.member_id = m.id AND s.outcome IS NULL) AS "awaitingRescue",
	EXISTS (SELECT 1 FROM sos_alerts a WHERE a.trip_id = b.trip_id AND a.sender_id = m.user_id
		AND a.status IN ('active', 'acknowledged')) AS "sosOpen"
	FROM booking_members m JOIN bookings b ON b.id = m.booking_id
	WHERE b.trip_id = $1 AND b.status IN ('confirmed', 'pending_reconfirmation', 'completed')
	  AND m.member_status IN ('registered', 'joined', 'left')`;

/** BR-501 */
@Injectable()
export class EarlyLeaveRepository {
	/** The caller's own place on the Trip; a Camper never acts for a companion. */
	async findOwnMember(
		manager: EntityManager,
		tripId: string,
		userId: string
	): Promise<LeavingMember | null> {
		const rows: LeavingMember[] = await manager.query(
			`${MEMBER_SELECT} AND m.user_id = $2
			 ORDER BY (m.member_status = 'joined') DESC, m.created_at, m.id LIMIT 1`,
			[tripId, userId]
		);
		return rows[0] ?? null;
	}

	async findMember(
		manager: EntityManager,
		tripId: string,
		memberId: string
	): Promise<LeavingMember | null> {
		const rows: LeavingMember[] = await manager.query(`${MEMBER_SELECT} AND m.id = $2`, [
			tripId,
			memberId,
		]);
		return rows[0] ?? null;
	}

	async find(manager: EntityManager, id: string): Promise<StoredEarlyLeave | null> {
		const rows: StoredEarlyLeave[] = await manager.query(`${REQUEST_SELECT} WHERE r.id = $1`, [id]);
		return rows[0] ?? null;
	}

	async findLatest(manager: EntityManager, memberId: string): Promise<StoredEarlyLeave | null> {
		const rows: StoredEarlyLeave[] = await manager.query(
			`${REQUEST_SELECT} WHERE r.member_id = $1 ORDER BY r.committed_at DESC, r.id LIMIT 1`,
			[memberId]
		);
		return rows[0] ?? null;
	}

	/** Requests that still matter: waiting for the Porter, or approved. */
	async listCurrent(manager: EntityManager, tripId: string): Promise<StoredEarlyLeave[]> {
		return manager.query(
			`${REQUEST_SELECT} JOIN booking_members m ON m.id = r.member_id
			 WHERE r.trip_id = $1 AND ((r.outcome IS NULL AND m.member_status = 'joined')
				OR (r.outcome = 'approved' AND m.member_status = 'left'))
			 ORDER BY r.committed_at DESC, r.id`,
			[tripId]
		);
	}

	async insert(
		manager: EntityManager,
		tripId: string,
		memberId: string,
		userId: string,
		dto: RequestEarlyLeaveDto,
		commitment: EarlyLeaveCommitmentDto
	): Promise<void> {
		// The audit entry leaves out the relative's phone number and the free-text reason.
		await manager.query(
			`WITH inserted AS (
				INSERT INTO trip_early_leave_requests (id, trip_id, member_id, requested_by_id, reason,
					emergency_phone, commitment_version, commitment_items)
				VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb) RETURNING *
			) INSERT INTO audit_logs (actor_id, action, target_type, target_id, "after", reason)
			  SELECT requested_by_id, 'trip_member.early_leave_requested', 'booking_member', member_id,
				jsonb_build_object('tripId', trip_id, 'earlyLeaveId', id,
					'commitmentVersion', commitment_version, 'committedAt', committed_at),
				'camper_committed' FROM inserted`,
			[
				dto.id,
				tripId,
				memberId,
				userId,
				dto.reason.trim(),
				dto.emergencyPhone,
				commitment.version,
				JSON.stringify(commitment.items),
			]
		);
	}

	/** Approving also takes the member off the Trip, at the same moment. */
	async resolve(
		manager: EntityManager,
		id: string,
		actorId: string,
		outcome: "approved" | "declined" | "withdrawn",
		declineReason: string | null
	): Promise<void> {
		await manager.query(
			`WITH resolved AS (
				UPDATE trip_early_leave_requests
				SET outcome = $3, resolved_at = clock_timestamp(), resolved_by_id = $2, decline_reason = $4
				WHERE id = $1 AND outcome IS NULL RETURNING *
			), member AS (
				UPDATE booking_members m
				SET member_status = 'left', left_at = resolved.resolved_at,
				    status_updated_by = resolved.resolved_by_id, updated_at = now()
				FROM resolved
				WHERE resolved.outcome = 'approved' AND m.id = resolved.member_id
				  AND m.member_status = 'joined'
			) INSERT INTO audit_logs (actor_id, action, target_type, target_id, "after", reason)
			  SELECT resolved_by_id, 'trip_member.early_leave_' || outcome, 'booking_member', member_id,
				jsonb_build_object('tripId', trip_id, 'earlyLeaveId', id, 'resolvedAt', resolved_at),
				CASE outcome WHEN 'withdrawn' THEN 'camper_withdrew' ELSE 'porter_decided' END
			  FROM resolved`,
			[id, actorId, outcome, declineReason]
		);
	}
}

export function earlyLeaveView({ tripId: _tripId, ...request }: StoredEarlyLeave): EarlyLeaveDto {
	return request;
}
