import { Injectable } from "@nestjs/common";
// biome-ignore lint/style/useImportType: Nest runtime injection metadata
import { DataSource, type EntityManager } from "typeorm";
import type {
	DeviceLossDto,
	GroupCheckpointDto,
	GroupMemberArrivalDto,
	GroupMemberDto,
	ReportDeviceLossDto,
} from "../dto/member-device-loss.dto";
import type { TripStatus } from "../entities/trip.entity";

import {
	// biome-ignore lint/style/useImportType: Nest runtime injection metadata
	EarlyLeaveRepository,
	earlyLeaveView,
} from "./early-leave.repository";
import {
	// biome-ignore lint/style/useImportType: Nest runtime injection metadata
	MemberJourneyStopsRepository,
	journeyStopView,
} from "./member-journey-stops.repository";

export interface GroupTrip {
	id: string;
	hostId: string;
	routeId: string;
	status: TripStatus;
	actualEndedAt: Date | null;
}

export interface StoredDeviceLoss extends DeviceLossDto {
	tripId: string;
}

interface MemberArrivalRow extends GroupMemberArrivalDto {
	memberId: string;
}

const LOSS_COLUMNS = `l.id, l.trip_id AS "tripId", l.member_id AS "memberId", l.reason, l.note,
	l.reported_at AS "reportedAt", l.recovered_at AS "recoveredAt", reporter.full_name AS "reportedByName"`;

const TRIP_MEMBERS_SQL = `
	FROM booking_members m JOIN bookings b ON b.id = m.booking_id
	LEFT JOIN users u ON u.id = m.user_id
	WHERE b.trip_id = $1 AND b.status IN ('confirmed', 'pending_reconfirmation', 'completed')`;

/** Members the Porter is responsible for: not removed, not a no-show, not gone. */
export const ACCOUNTABLE_MEMBERS_SQL = `${TRIP_MEMBERS_SQL}
	  AND m.member_status IN ('registered', 'joined')`;

@Injectable()
export class TripGroupStatusRepository {
	constructor(
		private readonly db: DataSource,
		private readonly stops: MemberJourneyStopsRepository,
		private readonly earlyLeaves: EarlyLeaveRepository
	) {}

	async findTrip(tripId: string, manager: EntityManager, lock = false): Promise<GroupTrip | null> {
		const rows: GroupTrip[] = await manager.query(
			`SELECT id, host_id AS "hostId", route_id AS "routeId", status,
			        actual_ended_at AS "actualEndedAt"
			 FROM trips WHERE id = $1 ${lock ? "FOR UPDATE" : ""}`,
			[tripId]
		);
		return rows[0] ?? null;
	}

	async isAssignedPorter(
		tripId: string,
		userId: string,
		manager: EntityManager = this.db.manager
	): Promise<boolean> {
		const rows: unknown[] = await manager.query(
			"SELECT 1 FROM trip_porters WHERE trip_id = $1 AND porter_id = $2 AND status = 'assigned'",
			[tripId, userId]
		);
		return rows.length > 0;
	}

	async isJoinedMember(tripId: string, memberId: string, manager: EntityManager): Promise<boolean> {
		const rows: unknown[] = await manager.query(
			`SELECT 1 ${ACCOUNTABLE_MEMBERS_SQL} AND m.member_status = 'joined' AND m.id = $2`,
			[tripId, memberId]
		);
		return rows.length > 0;
	}

	async insertLoss(
		manager: EntityManager,
		tripId: string,
		porterId: string,
		dto: ReportDeviceLossDto,
		reportedAt: Date
	): Promise<boolean> {
		const rows: unknown[] = await manager.query(
			`WITH inserted AS (
				INSERT INTO trip_member_device_losses
					(id, trip_id, member_id, reason, note, reported_by_id, reported_at, captured_offline)
				VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
				ON CONFLICT DO NOTHING RETURNING *
			), logged AS (
				INSERT INTO audit_logs (actor_id, action, target_type, target_id, "after", reason)
				SELECT reported_by_id, 'trip_member.device_lost', 'booking_member', member_id,
					jsonb_build_object('tripId', trip_id, 'deviceLossId', id, 'reason', reason,
						'reportedAt', reported_at, 'capturedOffline', captured_offline),
					'porter_verified_in_person' FROM inserted
			) SELECT id FROM inserted`,
			[
				dto.id,
				tripId,
				dto.memberId,
				dto.reason,
				dto.note?.trim() || null,
				porterId,
				reportedAt,
				dto.capturedOffline ?? false,
			]
		);
		return rows.length > 0;
	}

	async findLoss(manager: EntityManager, id: string): Promise<StoredDeviceLoss | null> {
		const rows: StoredDeviceLoss[] = await manager.query(
			`SELECT ${LOSS_COLUMNS} FROM trip_member_device_losses l
			 LEFT JOIN users reporter ON reporter.id = l.reported_by_id WHERE l.id = $1`,
			[id]
		);
		return rows[0] ?? null;
	}

	async findOpenLosses(tripId: string, manager: EntityManager): Promise<StoredDeviceLoss[]> {
		return manager.query(
			`SELECT ${LOSS_COLUMNS} FROM trip_member_device_losses l
			 LEFT JOIN users reporter ON reporter.id = l.reported_by_id
			 WHERE l.trip_id = $1 AND l.recovered_at IS NULL`,
			[tripId]
		);
	}

	async recoverLoss(manager: EntityManager, lossId: string, porterId: string): Promise<void> {
		await manager.query(
			`WITH moved AS (
				UPDATE trip_member_device_losses SET recovered_at = clock_timestamp(), recovered_by_id = $2
				WHERE id = $1 AND recovered_at IS NULL RETURNING *
			) INSERT INTO audit_logs (actor_id, action, target_type, target_id, "after", reason)
			  SELECT recovered_by_id, 'trip_member.device_recovered', 'booking_member', member_id,
				jsonb_build_object('tripId', trip_id, 'deviceLossId', id, 'recoveredAt', recovered_at),
				'porter_confirmed' FROM moved`,
			[lossId, porterId]
		);
	}

	async findGroup(trip: GroupTrip): Promise<{
		openSosCount: number;
		checkpoints: GroupCheckpointDto[];
		members: GroupMemberDto[];
	}> {
		return this.db.transaction("REPEATABLE READ", async (manager) => {
			const [sos]: Array<{ count: number }> = await manager.query(
				`SELECT count(*)::int AS count FROM sos_alerts
				 WHERE trip_id = $1 AND status IN ('active', 'acknowledged')`,
				[trip.id]
			);
			const checkpoints: GroupCheckpointDto[] = await manager.query(
				`SELECT id AS "checkpointId", name, type, route_position::float8 AS "routePosition"
				 FROM checkpoints WHERE route_id = $1 ORDER BY route_position, created_at, id`,
				[trip.routeId]
			);
			const members: Array<Pick<GroupMemberDto, "memberId" | "displayName" | "memberStatus">> =
				await manager.query(
					`SELECT m.id AS "memberId", u.full_name AS "displayName", m.member_status AS "memberStatus"
					 ${TRIP_MEMBERS_SQL} AND m.member_status IN ('registered', 'joined', 'left')
					 ORDER BY m.created_at, m.id`,
					[trip.id]
				);
			// The Camper's own device evidence takes precedence over a Porter confirmation.
			const arrivals: MemberArrivalRow[] = await manager.query(
				`SELECT DISTINCT ON (x."memberId", x."checkpointId") x.* FROM (
					SELECT m.id AS "memberId", a.checkpoint_id AS "checkpointId", 'automatic' AS source,
						a.event_time AS "arrivedAt", NULL::text AS "confirmedByName", true AS "hasLocation", 0 AS rank
					FROM automatic_checkpoint_visits a
					JOIN bookings b ON b.trip_id = a.trip_id
					JOIN booking_members m ON m.booking_id = b.id AND m.user_id = a.user_id
					WHERE a.trip_id = $1
					UNION ALL
					SELECT v.member_id, v.checkpoint_id, v.confirmation_source, v.arrived_at,
						porter.full_name, v.location IS NOT NULL, 1
					FROM checkpoint_visits v LEFT JOIN users porter ON porter.id = v.confirmed_by_id
					WHERE v.trip_id = $1
				) x ORDER BY x."memberId", x."checkpointId", x.rank`,
				[trip.id]
			);
			const losses = await this.findOpenLosses(trip.id, manager);
			const stops = await this.stops.listCurrent(manager, trip.id);
			const leaves = await this.earlyLeaves.listCurrent(manager, trip.id);
			return {
				openSosCount: sos.count,
				checkpoints,
				members: members.map((member) => {
					const loss = losses.find((item) => item.memberId === member.memberId);
					const stop = stops.find((item) => item.memberId === member.memberId);
					const leave = leaves.find((item) => item.memberId === member.memberId);
					return {
						...member,
						deviceLoss: loss ? deviceLossView(loss) : null,
						journeyStop: stop ? journeyStopView(stop) : null,
						earlyLeave: leave ? earlyLeaveView(leave) : null,
						arrivals: arrivals
							.filter((arrival) => arrival.memberId === member.memberId)
							.map(({ checkpointId, source, arrivedAt, confirmedByName, hasLocation }) => ({
								checkpointId,
								source,
								arrivedAt,
								confirmedByName,
								hasLocation,
							})),
					};
				}),
			};
		});
	}
}

export function deviceLossView({ tripId: _tripId, ...loss }: StoredDeviceLoss): DeviceLossDto {
	return loss;
}
