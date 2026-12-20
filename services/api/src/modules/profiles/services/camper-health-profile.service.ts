import {
	ConflictException,
	ForbiddenException,
	Injectable,
	Logger,
	NotFoundException,
} from "@nestjs/common";
// biome-ignore lint/style/useImportType: constructor-injected by NestJS DI
import { DataSource, EntityManager } from "typeorm";
import { AuditLog } from "../../auth/entities/audit-log.entity";
import { BookingMemberStatus } from "../../bookings/booking-member-status.enum";
import { TripStatus } from "../../trips/entities/trip.entity";
import { type User, UserRole, UserStatus } from "../../users/entities/user.entity";
// biome-ignore lint/style/useImportType: constructor-injected by NestJS DI
import { UsersRepository } from "../../users/users.repository";
import type { UpdateHealthProfileDto } from "../dto/update-health-profile.dto";
import { mergeActivityNotes } from "../entities/activity-profile";
import { Booking, BookingStatus } from "../entities/booking.entity";
import { EmergencyContact } from "../entities/emergency-contact.entity";
import type { HealthProfile } from "../entities/health-profile.entity";
import { TripPorterStatus } from "../entities/trip-porter.entity";
// biome-ignore lint/style/useImportType: constructor-injected by NestJS DI
import { HealthProfileRepository } from "../repositories/health-profile.repository";

const ACCOUNT_NOT_ACTIVE_MESSAGE = "Account is not active";
const ACCESS_DENIED_MESSAGE = "Access denied";
const CONFLICT_MESSAGE = "CONFLICT";

const ACTIVE_TRIP_STATUSES: readonly TripStatus[] = [TripStatus.PUBLISHED, TripStatus.ONGOING];
const ACTIVE_BOOKING_STATUSES: readonly BookingStatus[] = [
	BookingStatus.CONFIRMED,
	BookingStatus.PENDING_RECONFIRMATION,
];
const ACTIVE_MEMBER_STATUSES: readonly BookingMemberStatus[] = [
	BookingMemberStatus.REGISTERED,
	BookingMemberStatus.JOINED,
];

export type HealthProfileViewerRole = UserRole.CAMPER | UserRole.HOST | UserRole.PORTER;

@Injectable()
export class CamperHealthProfileService {
	private readonly logger = new Logger(CamperHealthProfileService.name);

	constructor(
		private readonly healthProfileRepository: HealthProfileRepository,
		private readonly usersRepository: UsersRepository,
		private readonly dataSource: DataSource
	) {}

	private async verifyUserIsActive(userId: string, manager?: EntityManager): Promise<User> {
		const repo = manager ? manager.withRepository(this.usersRepository) : this.usersRepository;
		const user = await repo.findOneWithRolesById(userId);
		if (!user) {
			throw new NotFoundException("User not found");
		}
		if (user.status !== UserStatus.ACTIVE) {
			throw new ForbiddenException(ACCOUNT_NOT_ACTIVE_MESSAGE);
		}
		return user;
	}

	async getOrCreateProfile(userId: string): Promise<HealthProfile> {
		// Enforce active account check (BR-202)
		const user = await this.verifyUserIsActive(userId);

		const profile = await this.healthProfileRepository.findByUserId(userId);
		if (profile) {
			return profile;
		}

		// Run inside transaction to create default profile (BR-207)
		return this.dataSource.transaction(async (manager: EntityManager) => {
			const transactionalHpRepository = manager.withRepository(this.healthProfileRepository);
			const existing = await transactionalHpRepository.findOne({
				where: { userId },
				relations: { user: true },
			});
			if (existing) {
				return existing;
			}

			const newProfile = transactionalHpRepository.create({
				userId,
				allergies: [],
				medicalConditions: [],
				isConsentGranted: false,
			});

			const saved = await transactionalHpRepository.save(newProfile);
			saved.user = user; // attach user back
			return saved;
		});
	}

	async updateProfile(
		userId: string,
		dto: UpdateHealthProfileDto,
		clientVersion: number
	): Promise<HealthProfile> {
		return this.dataSource.transaction(async (manager: EntityManager) => {
			// Enforce active account check (BR-202)
			await this.verifyUserIsActive(userId, manager);

			const hpRepository = manager.withRepository(this.healthProfileRepository);
			const auditLogRepository = manager.getRepository(AuditLog);

			const profile = await hpRepository.findOne({
				where: { userId },
				relations: { user: true },
			});

			if (!profile) {
				throw new NotFoundException("Health profile not found");
			}

			// Optimistic Locking Concurrency Control (BR-242)
			if (clientVersion !== profile.version) {
				throw new ConflictException(CONFLICT_MESSAGE);
			}

			const before = this.auditMetadataSnapshot(profile);
			const updatedFields = this.collectUpdatedFields(profile, dto);

			// Map updates
			profile.bloodType = dto.bloodType;
			profile.physicalFitnessLevel = dto.physicalFitnessLevel;
			if (dto.activityProfile) {
				const input = dto.activityProfile;
				const values = {
					comfortableDistanceKm: input.comfortableDistanceKm ?? null,
					comfortableWalkingMinutes: input.comfortableWalkingMinutes ?? null,
					activityNotes:
						input.activityNotes !== undefined
							? input.activityNotes?.trim() || null
							: input.mobilityLimitations !== undefined || input.professionalAdvice !== undefined
								? mergeActivityNotes(input.mobilityLimitations, input.professionalAdvice)
								: (profile.activityProfile?.activityNotes ?? null),
				};
				profile.activityProfile = {
					...values,
					confirmedAt: new Date().toISOString(),
				};
			}
			profile.dietaryRestrictions = dto.dietaryRestrictions || null;
			profile.emergencyNotes = dto.emergencyNotes || null;
			profile.allergies = dto.allergies;
			profile.medicalConditions = dto.medicalConditions;

			if (profile.isConsentGranted !== dto.isConsentGranted) {
				profile.isConsentGranted = dto.isConsentGranted;
				if (dto.isConsentGranted) {
					profile.consentGrantedAt = new Date();
				} else {
					profile.consentRevokedAt = new Date();
				}
			}

			profile.version = profile.version + 1;

			const saved = await hpRepository.save(profile);
			const after = this.auditMetadataSnapshot(saved, updatedFields);

			// Write privacy-safe audit metadata only (BR-173 / BR-223)
			await auditLogRepository.save({
				actorId: userId,
				action: "health_profile.updated",
				targetType: "user",
				targetId: userId,
				before,
				after,
				reason: "self_service_health_profile_update",
			});

			return saved;
		});
	}

	async grantConsent(userId: string): Promise<HealthProfile> {
		return this.dataSource.transaction(async (manager: EntityManager) => {
			await this.verifyUserIsActive(userId, manager);

			const hpRepository = manager.withRepository(this.healthProfileRepository);
			const auditLogRepository = manager.getRepository(AuditLog);

			let profile = await hpRepository.findOne({
				where: { userId },
				relations: { user: true },
			});

			if (!profile) {
				const user = await this.verifyUserIsActive(userId, manager);
				profile = hpRepository.create({
					userId,
					allergies: [],
					medicalConditions: [],
					isConsentGranted: false,
					version: 0,
				});
				profile.user = user;
			}

			const before = this.auditMetadataSnapshot(profile);

			profile.isConsentGranted = true;
			profile.consentGrantedAt = new Date();
			profile.version = profile.version + 1;

			const saved = await hpRepository.save(profile);
			const after = this.auditMetadataSnapshot(saved);

			await auditLogRepository.save({
				actorId: userId,
				action: "health_profile.consent_granted",
				targetType: "user",
				targetId: userId,
				before,
				after,
				reason: "self_service_health_consent_grant",
			});

			return saved;
		});
	}

	async revokeConsent(userId: string): Promise<HealthProfile> {
		return this.dataSource.transaction(async (manager: EntityManager) => {
			await this.verifyUserIsActive(userId, manager);

			const hpRepository = manager.withRepository(this.healthProfileRepository);
			const auditLogRepository = manager.getRepository(AuditLog);

			let profile = await hpRepository.findOne({
				where: { userId },
				relations: { user: true },
			});

			if (!profile) {
				const user = await this.verifyUserIsActive(userId, manager);
				profile = hpRepository.create({
					userId,
					allergies: [],
					medicalConditions: [],
					isConsentGranted: false,
					version: 0,
				});
				profile.user = user;
			}

			const before = this.auditMetadataSnapshot(profile);

			profile.isConsentGranted = false;
			profile.consentRevokedAt = new Date();
			profile.version = profile.version + 1;

			const saved = await hpRepository.save(profile);
			const after = this.auditMetadataSnapshot(saved);

			await auditLogRepository.save({
				actorId: userId,
				action: "health_profile.consent_revoked",
				targetType: "user",
				targetId: userId,
				before,
				after,
				reason: "self_service_health_consent_revoke",
			});

			return saved;
		});
	}

	async getCamperProfile(
		callerId: string,
		camperId: string,
		tripId?: string
	): Promise<{
		profile: HealthProfile;
		activeTripTitle?: string;
		viewerRole: HealthProfileViewerRole;
		emergencyContacts?: EmergencyContact[];
	}> {
		// Caller must be an active account (BR-202)
		const caller = await this.verifyUserIsActive(callerId);

		const camperParticipationCondition = `(booking.userId = :camperId OR EXISTS (
			SELECT 1 FROM "booking_members" bm
			WHERE bm."booking_id" = booking.id
			  AND bm."user_id" = :camperId
			  AND bm."member_status" IN (:...activeMemberStatuses)
		))`;

		const buildActiveParticipationQuery = () => {
			const qb = this.dataSource
				.getRepository(Booking)
				.createQueryBuilder("booking")
				.innerJoinAndSelect("booking.trip", "trip")
				.where(camperParticipationCondition, {
					camperId,
					activeMemberStatuses: ACTIVE_MEMBER_STATUSES,
				})
				.andWhere("booking.status IN (:...activeBookingStatuses)", {
					activeBookingStatuses: ACTIVE_BOOKING_STATUSES,
				})
				.andWhere("trip.status IN (:...activeTripStatuses)", {
					activeTripStatuses: ACTIVE_TRIP_STATUSES,
				});

			if (tripId) {
				qb.andWhere("trip.id = :tripId", { tripId });
			}

			return qb;
		};

		// Owner can always access their own health profile
		if (callerId === camperId) {
			const profile = await this.healthProfileRepository.findByUserId(camperId);
			if (!profile) {
				throw new NotFoundException("Health profile not found");
			}

			const activeBooking = await buildActiveParticipationQuery().getOne();

			return {
				profile,
				activeTripTitle: activeBooking?.trip.title,
				viewerRole: UserRole.CAMPER,
			};
		}

		// Authorize third-party role before querying profile to prevent existence oracle (BR-025 / CTMS-009)
		const callerRoles = this.usersRepository.getGrantedRoles(caller);
		const isHost = callerRoles.includes(UserRole.HOST);
		const isPorter = callerRoles.includes(UserRole.PORTER);
		if (!isHost && !isPorter) {
			throw new ForbiddenException(ACCESS_DENIED_MESSAGE);
		}

		// Check consent before exposing profile existence or contents (BR-025 / BR-218)
		const profile = await this.healthProfileRepository.findByUserId(camperId);
		if (!profile || !profile.isConsentGranted) {
			throw new ForbiddenException(ACCESS_DENIED_MESSAGE);
		}

		// Validate active Trip association; support multi-role accounts (HOST + PORTER)
		let booking: Booking | null = null;
		let viewerRole: UserRole.HOST | UserRole.PORTER | null = null;

		if (isHost) {
			booking = await buildActiveParticipationQuery()
				.andWhere("trip.hostId = :callerId", { callerId })
				.getOne();
			if (booking) {
				viewerRole = UserRole.HOST;
			}
		}

		if (!booking && isPorter) {
			booking = await buildActiveParticipationQuery()
				.innerJoin("trip_porters", "tp", "tp.trip_id = trip.id")
				.andWhere("tp.porter_id = :callerId", { callerId })
				.andWhere("tp.status = :assignedPorterStatus", {
					assignedPorterStatus: TripPorterStatus.ASSIGNED,
				})
				.getOne();
			if (booking) {
				viewerRole = UserRole.PORTER;
			}
		}

		if (!booking || !viewerRole) {
			throw new ForbiddenException(ACCESS_DENIED_MESSAGE);
		}

		const emergencyContactRepo = this.dataSource.getRepository(EmergencyContact);
		const emergencyContacts = emergencyContactRepo
			? await emergencyContactRepo.find({
					where: { userId: camperId },
					order: { createdAt: "ASC" },
				})
			: [];

		// Audit third-party read without recording any medical values (BR-173)
		const auditLogRepo = this.dataSource.getRepository(AuditLog);
		if (auditLogRepo) {
			await auditLogRepo.save({
				actorId: callerId,
				action: "health_profile.viewed",
				targetType: "user",
				targetId: camperId,
				before: null,
				after: {
					tripId: booking.trip.id,
					viewerRole,
				},
				reason: "authorized_trip_safety_access",
			});
		}

		return {
			profile,
			activeTripTitle: booking.trip.title,
			viewerRole,
			emergencyContacts,
		};
	}

	private collectUpdatedFields(entity: HealthProfile, dto: UpdateHealthProfileDto): string[] {
		const changed: string[] = [];
		if (entity.bloodType !== dto.bloodType) changed.push("bloodType");
		if (entity.physicalFitnessLevel !== dto.physicalFitnessLevel) {
			changed.push("physicalFitnessLevel");
		}
		if (dto.activityProfile) changed.push("activityProfile");
		if ((entity.dietaryRestrictions || null) !== (dto.dietaryRestrictions || null)) {
			changed.push("dietaryRestrictions");
		}
		if ((entity.emergencyNotes || null) !== (dto.emergencyNotes || null)) {
			changed.push("emergencyNotes");
		}
		if (JSON.stringify(entity.allergies) !== JSON.stringify(dto.allergies)) {
			changed.push("allergies");
		}
		if (JSON.stringify(entity.medicalConditions) !== JSON.stringify(dto.medicalConditions)) {
			changed.push("medicalConditions");
		}
		if (entity.isConsentGranted !== dto.isConsentGranted) {
			changed.push("isConsentGranted");
		}
		return changed;
	}

	/**
	 * Privacy-safe audit metadata (BR-173): never writes raw medical fields
	 * (bloodType, allergies, medicalConditions, medications, notes, dietaryRestrictions, activityProfile).
	 */
	private auditMetadataSnapshot(entity: HealthProfile, updatedFields?: string[]) {
		return {
			isConsentGranted: entity.isConsentGranted,
			consentGrantedAt: entity.consentGrantedAt?.toISOString() ?? null,
			consentRevokedAt: entity.consentRevokedAt?.toISOString() ?? null,
			allergyCount: entity.allergies?.length ?? 0,
			medicalConditionCount: entity.medicalConditions?.length ?? 0,
			hasDietaryRestrictions: Boolean(entity.dietaryRestrictions?.trim()),
			hasEmergencyNotes: Boolean(entity.emergencyNotes?.trim()),
			hasActivityProfile: Boolean(entity.activityProfile),
			version: entity.version,
			...(updatedFields ? { updatedFields } : {}),
		};
	}
}
