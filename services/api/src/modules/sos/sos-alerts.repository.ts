import { Injectable } from "@nestjs/common";
// biome-ignore lint/style/useImportType: constructor-injected by NestJS DI, needs metadata
import { DataSource, type EntityManager, In, type Repository } from "typeorm";
import type { HostRescueItemDto } from "./dto/host-sos-list-response.dto";
import { toSosAlertResponseDto } from "./dto/sos-alert-response.dto";
import { SosAlert } from "./entities/sos-alert.entity";
import type { SosStatus } from "./sos.enums";

export interface FindForHostOptions {
	status?: SosStatus;
	tripId?: string;
	search?: string;
	page?: number;
	limit?: number;
}

type PorterReportRow = Omit<
	HostRescueItemDto,
	| "source"
	| "eventTime"
	| "createdAt"
	| "closedAt"
	| "acknowledgedAt"
	| "receivedAt"
	| "updatedAt"
	| "batteryLevel"
	| "cancelledBy"
	| "cancelledAt"
	| "cancellationReason"
> & {
	eventTime: Date;
	createdAt: Date;
	closedAt: Date | null;
	acknowledgedAt: Date | null;
};

export const REPORT_EMERGENCY_TYPE =
	"CASE i.category WHEN 'illness' THEN 'medical' ELSE 'injury' END";

/** Only the Porter settles a report; a Host handling the incident merely acknowledges it. */
export const REPORT_STATUS = `CASE WHEN s.outcome IS NOT NULL THEN 'closed'
	WHEN i.status <> 'open' THEN 'acknowledged' ELSE 'active' END`;

export const REPORT_JOINS = `FROM trip_member_journey_stops s
	JOIN trips t ON t.id = s.trip_id
	JOIN trip_incidents i ON i.id = s.incident_id
	JOIN booking_members m ON m.id = s.member_id
	LEFT JOIN users member ON member.id = m.user_id
	LEFT JOIN users porter ON porter.id = s.reported_by_id`;

/** $1 Host, $2 status, $3 Trip, $4 search pattern. */
const HOST_RESCUE_KEYS = `WITH entries AS (
		SELECT sos.id, 'sos' AS source, sos.event_time, sos.status::text AS status, t.id AS trip_id,
			concat_ws(' ', t.title, sender.full_name, sender.email, sos.emergency_type::text) AS haystack
		FROM sos_alerts sos JOIN trips t ON t.id = sos.trip_id
		LEFT JOIN users sender ON sender.id = sos.sender_id WHERE t.host_id = $1
		UNION ALL
		SELECT s.id, 'porter_report', s.stopped_at, ${REPORT_STATUS}, t.id,
			concat_ws(' ', t.title, member.full_name, porter.full_name, porter.email,
				${REPORT_EMERGENCY_TYPE}, i.description)
		${REPORT_JOINS} WHERE t.host_id = $1
	), matching AS (
		SELECT id, source, event_time FROM entries
		WHERE ($2::text IS NULL OR status = $2) AND ($3::uuid IS NULL OR trip_id = $3)
		  AND ($4::text IS NULL OR lower(haystack) LIKE $4)
	)`;

@Injectable()
export class SosAlertsRepository {
	constructor(private readonly dataSource: DataSource) {}

	private get repo(): Repository<SosAlert> {
		return this.dataSource.getRepository(SosAlert);
	}

	async findById(id: string, manager?: EntityManager): Promise<SosAlert | null> {
		const repository = manager ? manager.getRepository(SosAlert) : this.repo;
		return repository.findOne({
			where: { id },
			relations: { trip: true, sender: true, acknowledger: true, closer: true },
		});
	}

	async findForUpdate(id: string, manager: EntityManager): Promise<SosAlert | null> {
		return manager.getRepository(SosAlert).findOne({
			where: { id },
			lock: { mode: "pessimistic_write" },
		});
	}

	async findByTripId(tripId: string, manager?: EntityManager): Promise<SosAlert[]> {
		const repository = manager ? manager.getRepository(SosAlert) : this.repo;
		return repository.find({
			where: { tripId },
			order: { createdAt: "DESC" },
			relations: { trip: true, sender: true, acknowledger: true, closer: true },
		});
	}

	/**
	 * SOS alerts and Porter reports (BR-500) of the Host's Trips as one list, newest first, so that
	 * filtering and paging cover both.
	 */
	async findForHost(
		hostId: string,
		options?: FindForHostOptions
	): Promise<{ items: HostRescueItemDto[]; total: number }> {
		const page = Math.max(1, options?.page ?? 1);
		const limit = Math.max(1, Math.min(50, options?.limit ?? 10));
		const search = options?.search?.trim().toLowerCase();
		const keys: Array<{ id: string; source: string }> = await this.dataSource.query(
			`${HOST_RESCUE_KEYS} SELECT id, source FROM matching
			 ORDER BY event_time DESC, id LIMIT $5 OFFSET $6`,
			[
				hostId,
				options?.status ?? null,
				options?.tripId ?? null,
				search ? `%${search}%` : null,
				limit,
				(page - 1) * limit,
			]
		);
		const [{ total }]: Array<{ total: number }> = await this.dataSource.query(
			`${HOST_RESCUE_KEYS} SELECT count(*)::int AS total FROM matching`,
			[hostId, options?.status ?? null, options?.tripId ?? null, search ? `%${search}%` : null]
		);
		const idsOf = (source: string) =>
			keys.filter((key) => key.source === source).map((key) => key.id);
		const [alerts, reports] = await Promise.all([
			this.repo.find({
				where: { id: In(idsOf("sos")) },
				relations: { trip: true, sender: true, acknowledger: true, closer: true },
			}),
			this.findPorterReports(idsOf("porter_report")),
		]);
		const items = new Map<string, HostRescueItemDto>();
		for (const alert of alerts) {
			const item = toSosAlertResponseDto(alert);
			items.set(alert.id, { ...item, source: "sos", affectedName: item.senderName ?? null });
		}
		for (const report of reports) items.set(report.id, report);
		return {
			items: keys.flatMap((key) => {
				const item = items.get(key.id);
				return item ? [item] : [];
			}),
			total,
		};
	}

	private async findPorterReports(ids: string[]): Promise<HostRescueItemDto[]> {
		if (ids.length === 0) return [];
		const rows: PorterReportRow[] = await this.dataSource.query(
			`SELECT s.id, s.trip_id AS "tripId", t.title AS "tripTitle",
				s.reported_by_id AS "senderId", porter.full_name AS "senderName",
				porter.email AS "senderEmail", member.full_name AS "affectedName",
				${REPORT_EMERGENCY_TYPE} AS "emergencyType", ${REPORT_STATUS} AS status,
				i.id AS "incidentId", i.severity, i.description, s.stopped_at AS "eventTime",
				s.created_at AS "createdAt", s.resolved_at AS "closedAt",
				s.resolved_by_id AS "closedBy", resolver.full_name AS "closedByName",
				ack.actor_id AS "acknowledgedBy", ack_user.full_name AS "acknowledgedByName",
				ack.created_at AS "acknowledgedAt",
				CASE s.outcome
					WHEN 'handed_over' THEN 'Đã bàn giao cho ' || s.receiver_name || COALESCE('. ' || s.note, '')
					WHEN 'resumed' THEN 'Thành viên đã ổn, tiếp tục hành trình'
				END AS "resolutionNote",
				CASE
					WHEN i.location IS NOT NULL THEN jsonb_build_object(
						'latitude', ST_Y(i.location::geometry), 'longitude', ST_X(i.location::geometry),
						'accuracyMeters', i.location_accuracy_meters,
						'capturedAt', COALESCE(i.location_captured_at, i.occurred_at))
					WHEN g.id IS NOT NULL THEN jsonb_build_object(
						'latitude', ST_Y(g.location::geometry), 'longitude', ST_X(g.location::geometry),
						'accuracyMeters', g.accuracy_meters, 'capturedAt', g.event_time)
				END AS location
			 ${REPORT_JOINS}
			 LEFT JOIN users resolver ON resolver.id = s.resolved_by_id
			 LEFT JOIN LATERAL (
				SELECT action.actor_id, action.created_at FROM incident_actions action
				WHERE action.incident_id = i.id AND action.to_status = 'investigating'
				ORDER BY action.created_at DESC LIMIT 1
			 ) ack ON i.status <> 'open'
			 LEFT JOIN users ack_user ON ack_user.id = ack.actor_id
			 -- The Porter stays with the member, so the Porter's position is the member's.
			 LEFT JOIN LATERAL (
				SELECT log.id, log.location, log.accuracy_meters, log.event_time FROM gps_logs log
				WHERE log.trip_id = s.trip_id AND log.user_id = s.reported_by_id
				ORDER BY log.event_time DESC LIMIT 1
			 ) g ON true
			 WHERE s.id = ANY($1::uuid[])`,
			[ids]
		);
		const iso = (date: Date | null) => date?.toISOString() ?? null;
		return rows.map((row) => ({
			...row,
			source: "porter_report" as const,
			batteryLevel: null,
			cancelledBy: null,
			cancelledAt: null,
			cancellationReason: null,
			eventTime: row.eventTime.toISOString(),
			acknowledgedAt: iso(row.acknowledgedAt),
			closedAt: iso(row.closedAt),
			receivedAt: row.createdAt.toISOString(),
			createdAt: row.createdAt.toISOString(),
			updatedAt: (row.closedAt ?? row.createdAt).toISOString(),
		}));
	}

	async save(alert: SosAlert, manager?: EntityManager): Promise<SosAlert> {
		const repository = manager ? manager.getRepository(SosAlert) : this.repo;
		return repository.save(alert);
	}

	create(data: Partial<SosAlert>): SosAlert {
		return this.repo.create(data);
	}
}
