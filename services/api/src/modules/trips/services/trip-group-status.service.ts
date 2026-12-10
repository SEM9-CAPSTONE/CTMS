import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
// biome-ignore lint/style/useImportType: Nest runtime injection metadata
import { DataSource, type EntityManager } from "typeorm";
import type { AuthenticatedUser } from "../../auth/jwt.strategy";
import { InAppNotificationType } from "../../in-app-notifications/in-app-notification.entity";
// biome-ignore lint/style/useImportType: Nest runtime injection metadata
import { InAppNotificationsService } from "../../in-app-notifications/in-app-notifications.service";
import { UserRole } from "../../users/entities/user.entity";
import type {
	DeviceLossDto,
	ReportDeviceLossDto,
	TripGroupStatusDto,
} from "../dto/member-device-loss.dto";
import { TripStatus } from "../entities/trip.entity";
import {
	type GroupTrip,
	type StoredDeviceLoss,
	// biome-ignore lint/style/useImportType: Nest runtime injection metadata
	TripGroupStatusRepository,
	deviceLossView,
} from "../repositories/trip-group-status.repository";

const CLOCK_SKEW_MS = 60_000;

@Injectable()
export class TripGroupStatusService {
	constructor(
		private readonly db: DataSource,
		private readonly repository: TripGroupStatusRepository,
		private readonly notifications: InAppNotificationsService
	) {}

	async groupStatus(actor: AuthenticatedUser, tripId: string): Promise<TripGroupStatusDto> {
		const trip = await this.repository.findTrip(tripId, this.db.manager);
		const allowed =
			trip !== null &&
			((actor.roles.includes(UserRole.HOST) && trip.hostId === actor.userId) ||
				(actor.roles.includes(UserRole.PORTER) &&
					(await this.repository.isAssignedPorter(tripId, actor.userId))));
		if (!trip || !allowed) throw new NotFoundException({ code: "TRIP_NOT_ACCESSIBLE" });
		return { tripId: trip.id, status: trip.status, ...(await this.repository.findGroup(trip)) };
	}

	/** BR-498: idempotent by client id, and one open report per member. */
	async reportLoss(
		porterId: string,
		tripId: string,
		dto: ReportDeviceLossDto
	): Promise<DeviceLossDto> {
		return this.db.transaction(async (manager) => {
			const trip = await this.lockForPorter(manager, porterId, tripId);
			const stored = await this.repository.findLoss(manager, dto.id);
			if (stored) {
				if (stored.tripId !== tripId || stored.memberId !== dto.memberId) {
					throw new ConflictException({ code: "DEVICE_LOSS_ID_CONFLICT" });
				}
				return deviceLossView(stored);
			}
			const now = new Date();
			const reportedAt = dto.reportedAt ? new Date(dto.reportedAt) : now;
			if (reportedAt.getTime() > now.getTime() + CLOCK_SKEW_MS) {
				throw new ConflictException({ code: "DEVICE_LOSS_TIME_INVALID" });
			}
			// A report captured offline may arrive after the Trip ended, never one made afterwards.
			const open =
				trip.status === TripStatus.ONGOING ||
				(trip.status === TripStatus.COMPLETED &&
					trip.actualEndedAt !== null &&
					reportedAt <= trip.actualEndedAt);
			if (!open) throw new ConflictException({ code: "TRIP_NOT_ONGOING" });
			if (!(await this.repository.isJoinedMember(tripId, dto.memberId, manager))) {
				throw new NotFoundException({ code: "TRIP_MEMBER_NOT_FOUND" });
			}
			const inserted = await this.repository.insertLoss(manager, tripId, porterId, dto, reportedAt);
			if (!inserted) {
				const existing = (await this.repository.findOpenLosses(tripId, manager)).find(
					(loss) => loss.memberId === dto.memberId
				);
				if (!existing) throw new ConflictException({ code: "DEVICE_LOSS_ID_CONFLICT" });
				return deviceLossView(existing);
			}
			await this.notifications.enqueueHostMemberEvent(
				manager,
				InAppNotificationType.MEMBER_DEVICE_LOST,
				tripId,
				dto.id,
				reportedAt
			);
			return deviceLossView(await this.requireLoss(manager, tripId, dto.id));
		});
	}

	async recover(porterId: string, tripId: string, lossId: string): Promise<DeviceLossDto> {
		return this.db.transaction(async (manager) => {
			await this.lockForPorter(manager, porterId, tripId);
			await this.requireLoss(manager, tripId, lossId);
			await this.repository.recoverLoss(manager, lossId, porterId);
			return deviceLossView(await this.requireLoss(manager, tripId, lossId));
		});
	}

	private async lockForPorter(
		manager: EntityManager,
		porterId: string,
		tripId: string
	): Promise<GroupTrip> {
		const trip = await this.repository.findTrip(tripId, manager, true);
		if (!trip || !(await this.repository.isAssignedPorter(tripId, porterId, manager))) {
			throw new NotFoundException({ code: "TRIP_NOT_ACCESSIBLE" });
		}
		return trip;
	}

	private async requireLoss(
		manager: EntityManager,
		tripId: string,
		lossId: string
	): Promise<StoredDeviceLoss> {
		const loss = await this.repository.findLoss(manager, lossId);
		if (!loss || loss.tripId !== tripId) {
			throw new NotFoundException({ code: "DEVICE_LOSS_NOT_FOUND" });
		}
		return loss;
	}
}
