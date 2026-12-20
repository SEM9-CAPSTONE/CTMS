import {
	ConflictException,
	Injectable,
	NotFoundException,
	UnprocessableEntityException,
} from "@nestjs/common";
// biome-ignore lint/style/useImportType: Nest runtime injection metadata
import { DataSource, type EntityManager } from "typeorm";
import { InAppNotificationType } from "../../in-app-notifications/in-app-notification.entity";
// biome-ignore lint/style/useImportType: Nest runtime injection metadata
import { InAppNotificationsService } from "../../in-app-notifications/in-app-notifications.service";
import {
	EarlyLeaveBlock,
	type EarlyLeaveContextDto,
	type EarlyLeaveDto,
	type RequestEarlyLeaveDto,
} from "../dto/early-leave.dto";
import { EARLY_LEAVE_COMMITMENT } from "../early-leave-commitment";
import { TripStatus } from "../entities/trip.entity";
import {
	// biome-ignore lint/style/useImportType: Nest runtime injection metadata
	EarlyLeaveRepository,
	type LeavingMember,
	type StoredEarlyLeave,
	earlyLeaveView,
} from "../repositories/early-leave.repository";
// biome-ignore lint/style/useImportType: Nest runtime injection metadata
import { TripGroupStatusRepository } from "../repositories/trip-group-status.repository";

/** BR-501: a Camper leaves an ongoing Trip by choice, after committing and the Porter's confirmation. */
@Injectable()
export class EarlyLeaveService {
	constructor(
		private readonly db: DataSource,
		private readonly trips: TripGroupStatusRepository,
		private readonly requests: EarlyLeaveRepository,
		private readonly notifications: InAppNotificationsService
	) {}

	context(userId: string, tripId: string): Promise<EarlyLeaveContextDto> {
		return this.db.transaction("REPEATABLE READ", async (manager) => {
			const { status, member } = await this.ownPlace(manager, userId, tripId, false);
			const latest = await this.requests.findLatest(manager, member.memberId);
			return {
				blockedReason:
					this.memberBlock(status, member) ??
					(latest?.status === "pending" ? EarlyLeaveBlock.PENDING : null),
				commitment: EARLY_LEAVE_COMMITMENT,
				request: latest ? earlyLeaveView(latest) : null,
			};
		});
	}

	request(userId: string, tripId: string, dto: RequestEarlyLeaveDto): Promise<EarlyLeaveDto> {
		return this.db.transaction(async (manager) => {
			const { status, member } = await this.ownPlace(manager, userId, tripId, true);
			const stored = await this.requests.find(manager, dto.id);
			if (stored) {
				if (stored.memberId !== member.memberId) {
					throw new ConflictException({ code: "EARLY_LEAVE_ID_CONFLICT" });
				}
				return earlyLeaveView(stored);
			}
			const block = this.memberBlock(status, member);
			if (block) throw new ConflictException({ code: block });
			if ((await this.requests.findLatest(manager, member.memberId))?.status === "pending") {
				throw new ConflictException({ code: EarlyLeaveBlock.PENDING });
			}
			// The Camper must have read the current wording and accepted all of it.
			if (dto.commitmentVersion !== EARLY_LEAVE_COMMITMENT.version) {
				throw new ConflictException({ code: "EARLY_LEAVE_COMMITMENT_CHANGED" });
			}
			const required = EARLY_LEAVE_COMMITMENT.items.map((item) => item.code);
			const complete =
				dto.acceptedItems.length === required.length &&
				required.every((code) => dto.acceptedItems.includes(code));
			if (!complete) {
				throw new UnprocessableEntityException({ code: "EARLY_LEAVE_COMMITMENT_INCOMPLETE" });
			}
			await this.requests.insert(
				manager,
				tripId,
				member.memberId,
				userId,
				dto,
				EARLY_LEAVE_COMMITMENT
			);
			return earlyLeaveView(await this.requireRequest(manager, tripId, dto.id));
		});
	}

	withdraw(userId: string, tripId: string, requestId: string): Promise<EarlyLeaveDto> {
		return this.db.transaction(async (manager) => {
			const { member } = await this.ownPlace(manager, userId, tripId, true);
			const request = await this.requireRequest(manager, tripId, requestId);
			if (request.memberId !== member.memberId) {
				throw new NotFoundException({ code: "EARLY_LEAVE_NOT_FOUND" });
			}
			return this.resolve(manager, request, "withdrawn", userId);
		});
	}

	approve(porterId: string, tripId: string, requestId: string): Promise<EarlyLeaveDto> {
		return this.db.transaction(async (manager) => {
			const status = await this.lockForPorter(manager, porterId, tripId);
			const request = await this.requireRequest(manager, tripId, requestId);
			if (request.status === "pending") {
				// The situation may have changed since the Camper asked.
				const member = await this.requests.findMember(manager, tripId, request.memberId);
				if (!member) throw new NotFoundException({ code: "TRIP_MEMBER_NOT_FOUND" });
				const block = this.memberBlock(status, member);
				if (block) throw new ConflictException({ code: block });
			}
			const approved = await this.resolve(manager, request, "approved", porterId);
			await this.notifications.enqueueHostMemberEvent(
				manager,
				InAppNotificationType.MEMBER_LEFT_EARLY,
				tripId,
				requestId,
				approved.resolvedAt ?? new Date()
			);
			return approved;
		});
	}

	decline(
		porterId: string,
		tripId: string,
		requestId: string,
		reason: string
	): Promise<EarlyLeaveDto> {
		return this.db.transaction(async (manager) => {
			await this.lockForPorter(manager, porterId, tripId);
			const request = await this.requireRequest(manager, tripId, requestId);
			return this.resolve(manager, request, "declined", porterId, reason.trim());
		});
	}

	/** Repeating the same decision keeps the original one; a different decision is refused. */
	private async resolve(
		manager: EntityManager,
		request: StoredEarlyLeave,
		outcome: "approved" | "declined" | "withdrawn",
		actorId: string,
		declineReason: string | null = null
	): Promise<EarlyLeaveDto> {
		if (request.status === outcome) return earlyLeaveView(request);
		if (request.status !== "pending") {
			throw new ConflictException({ code: "EARLY_LEAVE_ALREADY_RESOLVED" });
		}
		await this.requests.resolve(manager, request.id, actorId, outcome, declineReason);
		return earlyLeaveView(await this.requireRequest(manager, request.tripId, request.id));
	}

	private memberBlock(status: TripStatus, member: LeavingMember): EarlyLeaveBlock | null {
		if (member.memberStatus === "left") return EarlyLeaveBlock.ALREADY_LEFT;
		if (status !== TripStatus.ONGOING) return EarlyLeaveBlock.TRIP_NOT_ONGOING;
		if (member.memberStatus !== "joined") return EarlyLeaveBlock.NOT_CHECKED_IN;
		if (member.awaitingRescue) return EarlyLeaveBlock.AWAITING_RESCUE;
		if (member.sosOpen) return EarlyLeaveBlock.SOS_OPEN;
		return null;
	}

	private async ownPlace(
		manager: EntityManager,
		userId: string,
		tripId: string,
		lock: boolean
	): Promise<{ status: TripStatus; member: LeavingMember }> {
		const trip = await this.trips.findTrip(tripId, manager, lock);
		const member = trip && (await this.requests.findOwnMember(manager, tripId, userId));
		if (!trip || !member) throw new NotFoundException({ code: "TRIP_NOT_ACCESSIBLE" });
		return { status: trip.status, member };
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

	private async requireRequest(
		manager: EntityManager,
		tripId: string,
		requestId: string
	): Promise<StoredEarlyLeave> {
		const request = await this.requests.find(manager, requestId);
		if (!request || request.tripId !== tripId) {
			throw new NotFoundException({ code: "EARLY_LEAVE_NOT_FOUND" });
		}
		return request;
	}
}
