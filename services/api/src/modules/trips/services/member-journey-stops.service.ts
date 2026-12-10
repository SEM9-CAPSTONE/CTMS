import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
// biome-ignore lint/style/useImportType: Nest runtime injection metadata
import { DataSource, type EntityManager } from "typeorm";
import { InAppNotificationType } from "../../in-app-notifications/in-app-notification.entity";
// biome-ignore lint/style/useImportType: Nest runtime injection metadata
import { InAppNotificationsService } from "../../in-app-notifications/in-app-notifications.service";
import type {
	HandOverMemberDto,
	JourneyStopDto,
	JourneyStopStatus,
	MemberAwaitingRescueDto,
	StopMemberJourneyDto,
} from "../dto/member-journey-stop.dto";
import { TripStatus } from "../entities/trip.entity";
import {
	// biome-ignore lint/style/useImportType: Nest runtime injection metadata
	MemberJourneyStopsRepository,
	type StoredJourneyStop,
	journeyStopView,
} from "../repositories/member-journey-stops.repository";
// biome-ignore lint/style/useImportType: Nest runtime injection metadata
import { TripGroupStatusRepository } from "../repositories/trip-group-status.repository";

const CLOCK_SKEW_MS = 60_000;

/** BR-500: an injured or ill member stops while the group continues. */
@Injectable()
export class MemberJourneyStopsService {
	constructor(
		private readonly db: DataSource,
		private readonly trips: TripGroupStatusRepository,
		private readonly stops: MemberJourneyStopsRepository,
		private readonly notifications: InAppNotificationsService
	) {}

	listAwaitingRescue(hostId: string): Promise<MemberAwaitingRescueDto[]> {
		return this.stops.listAwaitingRescue(this.db.manager, hostId);
	}

	/** Idempotent by client id, and one waiting stop per member. */
	async stop(porterId: string, tripId: string, dto: StopMemberJourneyDto): Promise<JourneyStopDto> {
		return this.db.transaction(async (manager) => {
			const status = await this.lockForPorter(manager, porterId, tripId);
			const stored = await this.stops.find(manager, dto.id);
			if (stored) {
				if (stored.tripId !== tripId || stored.incidentId !== dto.incidentId) {
					throw new ConflictException({ code: "JOURNEY_STOP_ID_CONFLICT" });
				}
				return journeyStopView(stored);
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
				return journeyStopView(waiting);
			}
			await this.notifications.enqueueHostMemberEvent(
				manager,
				InAppNotificationType.MEMBER_JOURNEY_STOPPED,
				tripId,
				dto.id,
				stoppedAt
			);
			return journeyStopView(await this.requireStop(manager, tripId, dto.id));
		});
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
		});
	}

	resume(porterId: string, tripId: string, stopId: string): Promise<JourneyStopDto> {
		return this.resolve(porterId, tripId, stopId, "resumed", (manager) =>
			this.stops.resume(manager, stopId, porterId)
		);
	}

	private async resolve(
		porterId: string,
		tripId: string,
		stopId: string,
		target: JourneyStopStatus,
		apply: (manager: EntityManager, stop: StoredJourneyStop) => Promise<void>
	): Promise<JourneyStopDto> {
		return this.db.transaction(async (manager) => {
			const status = await this.lockForPorter(manager, porterId, tripId);
			const stop = await this.requireStop(manager, tripId, stopId);
			// A repeated request keeps the original time and receiver.
			if (stop.status === target) return journeyStopView(stop);
			if (stop.status !== "waiting") {
				throw new ConflictException({ code: "JOURNEY_STOP_ALREADY_RESOLVED" });
			}
			this.assertOngoing(status);
			await apply(manager, stop);
			return journeyStopView(await this.requireStop(manager, tripId, stopId));
		});
	}

	private async lockForPorter(
		manager: EntityManager,
		porterId: string,
		tripId: string
	): Promise<TripStatus> {
		const trip = await this.trips.findTrip(tripId, manager, true);
		if (!trip || !(await this.trips.isAssignedPorter(tripId, porterId, manager))) {
			throw new NotFoundException({ code: "TRIP_NOT_ACCESSIBLE" });
		}
		return trip.status;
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
