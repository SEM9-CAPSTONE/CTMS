import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
// biome-ignore lint/style/useImportType: Nest runtime injection metadata
import { DataSource, type EntityManager } from "typeorm";
import { InAppNotificationType } from "../../in-app-notifications/in-app-notification.entity";
// biome-ignore lint/style/useImportType: Nest runtime injection metadata
import { InAppNotificationsService } from "../../in-app-notifications/in-app-notifications.service";
// biome-ignore lint/style/useImportType: Nest runtime injection metadata
import { EventsGateway } from "../../realtime/events.gateway";
import type {
	HandOverMemberDto,
	JourneyStopDto,
	JourneyStopStatus,
	StopMemberJourneyDto,
} from "../dto/member-journey-stop.dto";
import { TripStatus } from "../entities/trip.entity";
import {
	// biome-ignore lint/style/useImportType: Nest runtime injection metadata
	type JourneyIncident,
	MemberJourneyStopsRepository,
	type StoredJourneyStop,
	journeyStopView,
} from "../repositories/member-journey-stops.repository";
// biome-ignore lint/style/useImportType: Nest runtime injection metadata
import {
	type GroupTrip,
	TripGroupStatusRepository,
} from "../repositories/trip-group-status.repository";

const CLOCK_SKEW_MS = 60_000;

/** BR-500: an injured or ill member stops while the group continues. */
@Injectable()
export class MemberJourneyStopsService {
	constructor(
		private readonly db: DataSource,
		private readonly trips: TripGroupStatusRepository,
		private readonly stops: MemberJourneyStopsRepository,
		private readonly notifications: InAppNotificationsService,
		private readonly events: EventsGateway
	) {}

	/** Idempotent by client id, and one waiting stop per member. */
	async stop(porterId: string, tripId: string, dto: StopMemberJourneyDto): Promise<JourneyStopDto> {
		const outcome = await this.db.transaction(async (manager) => {
			const { status, hostId } = await this.lockForPorter(manager, porterId, tripId);
			const stored = await this.stops.find(manager, dto.id);
			if (stored) {
				if (stored.tripId !== tripId || stored.incidentId !== dto.incidentId) {
					throw new ConflictException({ code: "JOURNEY_STOP_ID_CONFLICT" });
				}
				return { stop: stored };
			}
			this.assertOngoing(status);
			const stoppedAt = this.eventTime(dto.stoppedAt);
			const memberId = await this.stops.findInjuredMember(manager, tripId, dto.incidentId);
			if (!memberId) throw new NotFoundException({ code: "INJURED_MEMBER_NOT_FOUND" });
			if (!(await this.stops.insert(manager, tripId, memberId, porterId, dto, stoppedAt))) {
				const waiting = (await this.stops.listCurrent(manager, tripId)).find(
					(stop) => stop.memberId === memberId && stop.status === "waiting"
				);
				if (!waiting) throw new ConflictException({ code: "JOURNEY_STOP_ID_CONFLICT" });
				return { stop: waiting };
			}
			await this.notifications.enqueueHostMemberEvent(
				manager,
				InAppNotificationType.MEMBER_JOURNEY_STOPPED,
				tripId,
				dto.id,
				stoppedAt
			);
			return { stop: await this.requireStop(manager, tripId, dto.id), hostId };
		});
		// Only a new stop alerts the Host; a repeated request never does.
		if (outcome.hostId) {
			this.events.emitRescueRequested(outcome.hostId, {
				eventId: outcome.stop.id,
				tripId,
				eventTime: outcome.stop.stoppedAt.toISOString(),
			});
		}
		return journeyStopView(outcome.stop);
	}

	handOver(
		porterId: string,
		tripId: string,
		stopId: string,
		dto: HandOverMemberDto
	): Promise<JourneyStopDto> {
		return this.resolve(porterId, tripId, stopId, "handed_over", async (manager, stop) => {
			const handedOverAt = this.eventTime(dto.handedOverAt);
			if (handedOverAt < stop.stoppedAt) {
				throw new ConflictException({ code: "JOURNEY_STOP_TIME_INVALID" });
			}
			await this.stops.handOver(manager, stopId, porterId, dto, handedOverAt);
			const note = dto.note?.trim() ? `. ${dto.note.trim()}` : "";
			return this.stops.recordOnIncident(
				manager,
				stop.incidentId,
				porterId,
				`Đã bàn giao cho ${dto.receiverName.trim()}${note}`,
				false
			);
		});
	}

	resume(porterId: string, tripId: string, stopId: string): Promise<JourneyStopDto> {
		return this.resolve(porterId, tripId, stopId, "resumed", async (manager, stop) => {
			await this.stops.resume(manager, stopId, porterId);
			await this.notifications.enqueueHostMemberEvent(
				manager,
				InAppNotificationType.MEMBER_JOURNEY_RESUMED,
				tripId,
				stopId,
				new Date()
			);
			return this.stops.recordOnIncident(
				manager,
				stop.incidentId,
				porterId,
				"Thành viên đã ổn, tiếp tục hành trình",
				true
			);
		});
	}

	private async resolve(
		porterId: string,
		tripId: string,
		stopId: string,
		target: JourneyStopStatus,
		apply: (manager: EntityManager, stop: StoredJourneyStop) => Promise<JourneyIncident>
	): Promise<JourneyStopDto> {
		const outcome = await this.db.transaction(async (manager) => {
			const trip = await this.lockForPorter(manager, porterId, tripId);
			const stop = await this.requireStop(manager, tripId, stopId);
			// A repeated request keeps the original time and receiver.
			if (stop.status === target) return { stop };
			if (stop.status !== "waiting") {
				throw new ConflictException({ code: "JOURNEY_STOP_ALREADY_RESOLVED" });
			}
			this.assertOngoing(trip.status);
			const incident = await apply(manager, stop);
			return {
				stop: await this.requireStop(manager, tripId, stopId),
				incident,
				hostId: trip.hostId,
			};
		});
		// Screens showing the incident reload it; nothing is announced for a repeated request.
		if (outcome.incident) {
			this.events.emitTripIncidentUpdated({
				incidentId: outcome.incident.id,
				tripId,
				hostId: outcome.hostId,
				status: outcome.incident.status,
				assignedTo: outcome.incident.assignedTo,
				updatedAt: new Date().toISOString(),
			});
		}
		return journeyStopView(outcome.stop);
	}

	private async lockForPorter(
		manager: EntityManager,
		porterId: string,
		tripId: string
	): Promise<GroupTrip> {
		const trip = await this.trips.findTrip(tripId, manager, true);
		if (!trip || !(await this.trips.isAssignedPorter(tripId, porterId, manager))) {
			throw new NotFoundException({ code: "TRIP_NOT_ACCESSIBLE" });
		}
		return trip;
	}

	private async requireStop(
		manager: EntityManager,
		tripId: string,
		stopId: string
	): Promise<StoredJourneyStop> {
		const stop = await this.stops.find(manager, stopId);
		if (!stop || stop.tripId !== tripId) {
			throw new NotFoundException({ code: "JOURNEY_STOP_NOT_FOUND" });
		}
		return stop;
	}

	private assertOngoing(status: TripStatus): void {
		if (status !== TripStatus.ONGOING) throw new ConflictException({ code: "TRIP_NOT_ONGOING" });
	}

	private eventTime(value: string | undefined): Date {
		const now = Date.now();
		const time = value ? new Date(value) : new Date(now);
		if (time.getTime() > now + CLOCK_SKEW_MS) {
			throw new ConflictException({ code: "JOURNEY_STOP_TIME_INVALID" });
		}
		return time;
	}
}
