import { ConflictException, Injectable } from "@nestjs/common";
// biome-ignore lint/style/useImportType: Nest runtime injection metadata
import { DataSource, type EntityManager } from "typeorm";
// biome-ignore lint/style/useImportType: Nest runtime injection metadata
import { PackageActivationService } from "../../offline-packages/package-activation.service";
import { TrekkingRouteStatus } from "../../trekking-routes/entities/trekking-route.entity";
import { type MemberEndCheckDto, MemberEndOutcome } from "../dto/end-trip.dto";
import {
	TripLifecycleBlock,
	type TripLifecycleResponseDto,
} from "../dto/trip-lifecycle-response.dto";
import { TripStatus } from "../entities/trip.entity";
import {
	type OperationalTrip,
	// biome-ignore lint/style/useImportType: Nest runtime injection metadata
	TripLifecycleRepository,
} from "../repositories/trip-lifecycle.repository";

const PRE_DEPARTURE_START_WINDOW_MS = 45 * 60 * 1000;

@Injectable()
export class TripLifecycleService {
	constructor(
		private readonly db: DataSource,
		private readonly repository: TripLifecycleRepository,
		private readonly packages: PackageActivationService
	) {}

	context(porterId: string, tripId: string): Promise<TripLifecycleResponseDto> {
		return this.db.transaction(async (manager) => {
			const trip = await this.repository.assignedTrip(manager, porterId, tripId, false);
			return this.project(manager, trip);
		});
	}

	async transition(
		porterId: string,
		tripId: string,
		target: TripStatus.ONGOING | TripStatus.COMPLETED,
		endChecks: MemberEndCheckDto[] = []
	): Promise<TripLifecycleResponseDto> {
		const outcome = await this.db.transaction(async (manager) => {
			const trip = await this.repository.assignedTrip(manager, porterId, tripId, true);
			// Repeated requests from an authorized Porter preserve the original time and audit.
			if (trip.status === target) return { result: await this.project(manager, trip) };
			const expected = target === TripStatus.ONGOING ? TripStatus.PUBLISHED : TripStatus.ONGOING;
			if (trip.status !== expected) {
				throw new ConflictException({ code: TripLifecycleBlock.INVALID_STATE });
			}
			if (target === TripStatus.ONGOING) {
				const block = await this.startBlock(manager, trip);
				if (block) throw new ConflictException({ code: block });
				// Required packages cannot be bypassed by a feature flag or a retry.
				const departure = await this.packages.assertDepartureReady(manager, tripId);
				// Commit blocked-departure diagnostics without changing Trip state.
				if (!departure.ready) return { blocked: departure.reasonCode };
			}
			if (target === TripStatus.COMPLETED) {
				await this.accountForMembers(manager, tripId, porterId, endChecks);
			}
			await this.repository.recordTransition(manager, trip, porterId, target);
			const changed = await this.repository.assignedTrip(manager, porterId, tripId, false);
			return { result: await this.project(manager, changed) };
		});
		if (outcome.blocked) throw new ConflictException({ code: outcome.blocked });
		if (!outcome.result) throw new Error("Lifecycle transition returned no result");
		return outcome.result;
	}

	/** BR-499..501: no open SOS, nobody waiting for rescue or to leave, every current member accounted for. */
	private async accountForMembers(
		manager: EntityManager,
		tripId: string,
		porterId: string,
		checks: MemberEndCheckDto[]
	): Promise<void> {
		if (await this.repository.hasOpenSos(manager, tripId)) {
			throw new ConflictException({ code: TripLifecycleBlock.SOS_OPEN });
		}
		if (await this.repository.hasMemberAwaitingRescue(manager, tripId)) {
			throw new ConflictException({ code: TripLifecycleBlock.MEMBER_AWAITING_RESCUE });
		}
		if (await this.repository.hasPendingEarlyLeave(manager, tripId)) {
			throw new ConflictException({ code: TripLifecycleBlock.EARLY_LEAVE_PENDING });
		}
		const members = await this.repository.accountableMembers(manager, tripId);
		const byId = new Map(checks.map((check) => [check.memberId, check]));
		const complete = members.every((member) => {
			const check = byId.get(member.memberId);
			// A member who checked in cannot be written off as never having come.
			return check && !(member.joined && check.outcome === MemberEndOutcome.ABSENT);
		});
		if (!complete || byId.size !== members.length) {
			throw new ConflictException({ code: TripLifecycleBlock.MEMBERS_UNACCOUNTED });
		}
		await this.repository.recordEndChecks(manager, tripId, porterId, checks);
	}

	private async startBlock(manager: EntityManager, trip: OperationalTrip): Promise<string | null> {
		if (trip.status !== TripStatus.PUBLISHED) return TripLifecycleBlock.INVALID_STATE;
		const [clock]: Array<{ now: Date }> = await manager.query("SELECT clock_timestamp() AS now");
		if (clock.now.getTime() < trip.startsAt.getTime() - PRE_DEPARTURE_START_WINDOW_MS) {
			return TripLifecycleBlock.TOO_EARLY;
		}
		if (clock.now >= trip.endsAt) return TripLifecycleBlock.SCHEDULE_ENDED;
		if (trip.weatherPausedAt) return TripLifecycleBlock.WEATHER_PAUSED;
		if (trip.routeStatus !== TrekkingRouteStatus.ACTIVE)
			return TripLifecycleBlock.ROUTE_UNAVAILABLE;
		if (trip.confirmedParticipants < trip.capacityMin) {
			return TripLifecycleBlock.INSUFFICIENT_PARTICIPANTS;
		}
		return null;
	}

	private async project(
		manager: EntityManager,
		trip: OperationalTrip
	): Promise<TripLifecycleResponseDto> {
		let block = await this.startBlock(manager, trip);
		if (!block) {
			const departure = await this.packages.assertDepartureReady(manager, trip.tripId, false);
			if (!departure.ready) block = departure.reasonCode;
		}
		return {
			tripId: trip.tripId,
			title: trip.title,
			status: trip.status,
			startsAt: trip.startsAt,
			endsAt: trip.endsAt,
			actualStartedAt: trip.actualStartedAt,
			actualEndedAt: trip.actualEndedAt,
			canStart: block === null,
			canEnd: trip.status === TripStatus.ONGOING,
			startBlockedReason: trip.status === TripStatus.PUBLISHED ? block : null,
		};
	}
}
