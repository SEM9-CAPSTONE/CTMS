import { ConflictException, ForbiddenException } from "@nestjs/common";
import type { DataSource, EntityManager } from "typeorm";
import { UserRole, UserStatus } from "../../users/entities/user.entity";
import type { User } from "../../users/entities/user.entity";
import type { UsersRepository } from "../../users/users.repository";
import { toSharedHealthProfileResponse } from "../dto/health-profile-response.dto";
import type { UpdateHealthProfileDto } from "../dto/update-health-profile.dto";
import type { EmergencyContact } from "../entities/emergency-contact.entity";
import { BloodType, FitnessLevel, HealthProfile } from "../entities/health-profile.entity";
import { TripPorterStatus } from "../entities/trip-porter.entity";
import type { HealthProfileRepository } from "../repositories/health-profile.repository";
import { CamperHealthProfileService } from "./camper-health-profile.service";

const CAMPER_ID = "11111111-1111-1111-1111-111111111111";
const CALLER_ID = "22222222-2222-2222-2222-222222222222";
const FIXED_DATE = new Date("2026-08-08T00:00:00.000Z");

type MockUsersRepository = {
	findOneWithRolesById: jest.Mock;
	getGrantedRoles: jest.Mock;
};

type MockHealthProfileRepository = {
	findByUserId: jest.Mock;
	findOne: jest.Mock;
	create: jest.Mock;
	save: jest.Mock;
};

function buildUser(overrides: Partial<User> = {}): User {
	return {
		id: CAMPER_ID,
		email: "camper@example.com",
		phone: "+84912345678",
		passwordHash: "hashed",
		role: UserRole.CAMPER,
		status: UserStatus.ACTIVE,
		fullName: "Nguyen Van B",
		dateOfBirth: null,
		gender: null,
		address: null,
		bio: null,
		createdAt: FIXED_DATE,
		updatedAt: FIXED_DATE,
		...overrides,
	};
}

function buildHealthProfile(overrides: Partial<HealthProfile> = {}): HealthProfile {
	const hp = new HealthProfile();
	hp.id = "hp-1111";
	hp.userId = CAMPER_ID;
	hp.bloodType = BloodType.UNKNOWN;
	hp.physicalFitnessLevel = FitnessLevel.BEGINNER;
	hp.dietaryRestrictions = null;
	hp.emergencyNotes = null;
	hp.allergies = [];
	hp.medicalConditions = [];
	hp.isConsentGranted = false;
	hp.consentGrantedAt = null;
	hp.consentRevokedAt = null;
	hp.version = 1;
	hp.createdAt = FIXED_DATE;
	hp.updatedAt = FIXED_DATE;
	hp.user = buildUser();

	Object.assign(hp, overrides);
	return hp;
}

describe("CamperHealthProfileService", () => {
	let service: CamperHealthProfileService;
	let usersRepository: MockUsersRepository;
	let transactionalUsersRepository: MockUsersRepository;
	let healthProfileRepository: MockHealthProfileRepository;
	let transactionalHealthProfileRepository: MockHealthProfileRepository;
	let auditLogRepository: { save: jest.Mock };
	let emergencyContactRepository: { find: jest.Mock };
	let bookingRepository: { createQueryBuilder: jest.Mock };
	let manager: { withRepository: jest.Mock; getRepository: jest.Mock };
	let dataSource: { transaction: jest.Mock; getRepository: jest.Mock };

	beforeEach(() => {
		usersRepository = {
			findOneWithRolesById: jest.fn(),
			getGrantedRoles: jest.fn((user: User) => [user.role]),
		};

		transactionalUsersRepository = {
			findOneWithRolesById: jest.fn(),
			getGrantedRoles: jest.fn((user: User) => [user.role]),
		};
		healthProfileRepository = {
			findByUserId: jest.fn(),
			findOne: jest.fn(),
			create: jest.fn((input) => input),
			save: jest.fn((input) => Promise.resolve(input)),
		};
		transactionalHealthProfileRepository = {
			findByUserId: jest.fn(),
			findOne: jest.fn(),
			create: jest.fn((input) => input),
			save: jest.fn((input) => Promise.resolve(input)),
		};
		auditLogRepository = { save: jest.fn() };
		emergencyContactRepository = { find: jest.fn().mockResolvedValue([]) };
		bookingRepository = {
			createQueryBuilder: jest.fn(),
		};

		manager = {
			withRepository: jest.fn((repository) => {
				if (repository === usersRepository) {
					return transactionalUsersRepository;
				}
				return transactionalHealthProfileRepository;
			}),
			getRepository: jest.fn().mockImplementation((entityClass) => {
				if (entityClass.name === "AuditLog") {
					return auditLogRepository;
				}
				return bookingRepository;
			}),
		};

		dataSource = {
			transaction: jest.fn(async (callback: (manager: EntityManager) => unknown) =>
				callback(manager as unknown as EntityManager)
			),
			getRepository: jest.fn().mockImplementation((entityClass) => {
				if (entityClass.name === "Booking") {
					return bookingRepository;
				}
				if (entityClass.name === "EmergencyContact") {
					return emergencyContactRepository;
				}
				if (entityClass.name === "AuditLog") {
					return auditLogRepository;
				}
				return null;
			}),
		};

		service = new CamperHealthProfileService(
			healthProfileRepository as unknown as HealthProfileRepository,
			usersRepository as unknown as UsersRepository,
			dataSource as unknown as DataSource
		);
	});

	describe("getOrCreateProfile", () => {
		it("returns existing profile if found", async () => {
			const existingProfile = buildHealthProfile();
			usersRepository.findOneWithRolesById.mockResolvedValue(buildUser());
			healthProfileRepository.findByUserId.mockResolvedValue(existingProfile);

			const result = await service.getOrCreateProfile(CAMPER_ID);

			expect(healthProfileRepository.findByUserId).toHaveBeenCalledWith(CAMPER_ID);
			expect(result).toBe(existingProfile);
		});

		it("creates default profile inside a transaction if not found", async () => {
			usersRepository.findOneWithRolesById.mockResolvedValue(buildUser());
			healthProfileRepository.findByUserId.mockResolvedValue(null);
			transactionalHealthProfileRepository.findOne.mockResolvedValue(null);

			const result = await service.getOrCreateProfile(CAMPER_ID);

			expect(dataSource.transaction).toHaveBeenCalledTimes(1);
			expect(transactionalHealthProfileRepository.create).toHaveBeenCalledWith(
				expect.objectContaining({
					userId: CAMPER_ID,
					allergies: [],
					medicalConditions: [],
					isConsentGranted: false,
				})
			);
			expect(result.userId).toBe(CAMPER_ID);
		});

		it.each([UserStatus.PENDING_VERIFICATION, UserStatus.SUSPENDED, UserStatus.DELETED])(
			"throws ForbiddenException when user status is %s",
			async (status) => {
				usersRepository.findOneWithRolesById.mockResolvedValue(buildUser({ status }));

				await expect(service.getOrCreateProfile(CAMPER_ID)).rejects.toBeInstanceOf(
					ForbiddenException
				);
			}
		);
	});

	describe("updateProfile", () => {
		it("records current activity on save without requiring a separate confirmation", async () => {
			transactionalUsersRepository.findOneWithRolesById.mockResolvedValue(buildUser());
			const existing = buildHealthProfile();
			transactionalHealthProfileRepository.findOne.mockResolvedValue(existing);
			const dto: UpdateHealthProfileDto = {
				bloodType: BloodType.UNKNOWN,
				physicalFitnessLevel: FitnessLevel.INTERMEDIATE,
				allergies: [],
				medicalConditions: [],
				isConsentGranted: true,
				activityProfile: {
					comfortableDistanceKm: 4,
					comfortableWalkingMinutes: 120,
					activityNotes: "  Khó đi xuống dốc dài  ",
				},
			};
			const saved = await service.updateProfile(CAMPER_ID, dto, 1);
			expect(saved.activityProfile).toMatchObject({
				comfortableDistanceKm: 4,
				comfortableWalkingMinutes: 120,
				activityNotes: "Khó đi xuống dốc dài",
			});
			expect(saved.activityProfile?.confirmedAt).toBeTruthy();
			const confirmedAt = saved.activityProfile?.confirmedAt;
			await service.updateProfile(
				CAMPER_ID,
				{ ...dto, activityProfile: { ...dto.activityProfile, confirmCurrent: false } },
				saved.version
			);
			expect(Date.parse(existing.activityProfile?.confirmedAt ?? "")).toBeGreaterThanOrEqual(
				Date.parse(confirmedAt ?? "")
			);
			await service.updateProfile(
				CAMPER_ID,
				{
					...dto,
					activityProfile: {
						...dto.activityProfile,
						comfortableDistanceKm: 3,
						confirmCurrent: false,
					},
				},
				existing.version
			);
			expect(existing.activityProfile?.confirmedAt).toBeTruthy();
			expect(existing.activityProfile?.comfortableDistanceKm).toBe(3);
		});

		it("merges legacy notes and allows the optional combined note to be cleared", async () => {
			transactionalUsersRepository.findOneWithRolesById.mockResolvedValue(buildUser());
			const existing = buildHealthProfile();
			transactionalHealthProfileRepository.findOne.mockResolvedValue(existing);
			const dto: UpdateHealthProfileDto = {
				bloodType: BloodType.UNKNOWN,
				physicalFitnessLevel: FitnessLevel.INTERMEDIATE,
				allergies: [],
				medicalConditions: [],
				isConsentGranted: true,
				activityProfile: {
					weeklyActiveDays: 3,
					comfortableDistanceKm: 4,
					comfortableWalkingMinutes: 120,
					mobilityLimitations: "Khó đi xuống dốc dài",
					professionalAdvice: "Tránh mang ba lô nặng",
					confirmCurrent: true,
				},
			};
			await service.updateProfile(CAMPER_ID, dto, existing.version);
			expect(existing.activityProfile?.activityNotes).toBe(
				"Khó đi xuống dốc dài\n\nTránh mang ba lô nặng"
			);
			expect(existing.activityProfile).not.toHaveProperty("weeklyActiveDays");
			expect(existing.activityProfile).not.toHaveProperty("professionalAdvice");
			await service.updateProfile(
				CAMPER_ID,
				{
					...dto,
					activityProfile: { comfortableDistanceKm: 5, comfortableWalkingMinutes: 120 },
				},
				existing.version
			);
			expect(existing.activityProfile?.activityNotes).toBe(
				"Khó đi xuống dốc dài\n\nTránh mang ba lô nặng"
			);
			await service.updateProfile(
				CAMPER_ID,
				{
					...dto,
					activityProfile: {
						comfortableDistanceKm: 5,
						comfortableWalkingMinutes: 120,
						activityNotes: "",
					},
				},
				existing.version
			);
			expect(existing.activityProfile?.activityNotes).toBeNull();
		});

		it("preserves an existing activity profile when a previous client omits the new fields", async () => {
			transactionalUsersRepository.findOneWithRolesById.mockResolvedValue(buildUser());
			const activity = {
				comfortableDistanceKm: 4,
				comfortableWalkingMinutes: 120,
				activityNotes: null,
				confirmedAt: "2026-11-19T00:00:00Z",
			};
			const existing = buildHealthProfile({ activityProfile: activity });
			transactionalHealthProfileRepository.findOne.mockResolvedValue(existing);
			await service.updateProfile(
				CAMPER_ID,
				{
					bloodType: BloodType.UNKNOWN,
					physicalFitnessLevel: FitnessLevel.INTERMEDIATE,
					allergies: [],
					medicalConditions: [],
					isConsentGranted: true,
				},
				1
			);
			expect(existing.activityProfile).toEqual(activity);
		});

		it("updates profile values, increments version and writes audit log in transaction", async () => {
			const activeUser = buildUser();
			const existingProfile = buildHealthProfile();
			transactionalUsersRepository.findOneWithRolesById.mockResolvedValue(activeUser);
			transactionalHealthProfileRepository.findOne.mockResolvedValue(existingProfile);

			const dto: UpdateHealthProfileDto = {
				bloodType: BloodType.O_PLUS,
				physicalFitnessLevel: FitnessLevel.INTERMEDIATE,
				dietaryRestrictions: "No gluten",
				emergencyNotes: "No known issues",
				allergies: [{ id: "alg-1", name: "Gluten", severity: "LOW", reaction: "Rash" }],
				medicalConditions: [],
				isConsentGranted: true,
			};

			const result = await service.updateProfile(CAMPER_ID, dto, 1);

			expect(result.bloodType).toBe(BloodType.O_PLUS);
			expect(result.physicalFitnessLevel).toBe(FitnessLevel.INTERMEDIATE);
			expect(result.dietaryRestrictions).toBe("No gluten");
			expect(result.version).toBe(2);
			expect(result.isConsentGranted).toBe(true);
			expect(result.consentGrantedAt).toBeInstanceOf(Date);
			expect(auditLogRepository.save).toHaveBeenCalledWith(
				expect.objectContaining({
					actorId: CAMPER_ID,
					action: "health_profile.updated",
					targetType: "user",
					targetId: CAMPER_ID,
					reason: "self_service_health_profile_update",
				})
			);

			// BR-173: audit log must never contain raw medical fields
			const savedAudit = auditLogRepository.save.mock.calls[0][0] as {
				before: Record<string, unknown>;
				after: Record<string, unknown>;
			};
			for (const forbidden of [
				"bloodType",
				"allergies",
				"medicalConditions",
				"dietaryRestrictions",
				"emergencyNotes",
				"activityProfile",
			]) {
				expect(savedAudit.before).not.toHaveProperty(forbidden);
				expect(savedAudit.after).not.toHaveProperty(forbidden);
			}
			expect(savedAudit.after).toMatchObject({
				version: 2,
				isConsentGranted: true,
				allergyCount: 1,
				hasDietaryRestrictions: true,
			});
		});

		it("throws ConflictException on mismatched client version (both stale and ahead)", async () => {
			const activeUser = buildUser();
			const existingProfile = buildHealthProfile({ version: 2 });
			transactionalUsersRepository.findOneWithRolesById.mockResolvedValue(activeUser);
			transactionalHealthProfileRepository.findOne.mockResolvedValue(existingProfile);

			const dto: UpdateHealthProfileDto = {
				bloodType: BloodType.O_PLUS,
				physicalFitnessLevel: FitnessLevel.INTERMEDIATE,
				dietaryRestrictions: undefined,
				emergencyNotes: undefined,
				allergies: [],
				medicalConditions: [],
				isConsentGranted: false,
			};

			await expect(service.updateProfile(CAMPER_ID, dto, 1)).rejects.toBeInstanceOf(
				ConflictException
			);
			await expect(service.updateProfile(CAMPER_ID, dto, 999)).rejects.toBeInstanceOf(
				ConflictException
			);
		});
	});

	describe("grantConsent & revokeConsent", () => {
		it("grants consent and increments version and logs audit", async () => {
			const activeUser = buildUser();
			const existingProfile = buildHealthProfile();
			transactionalUsersRepository.findOneWithRolesById.mockResolvedValue(activeUser);
			transactionalHealthProfileRepository.findOne.mockResolvedValue(existingProfile);

			const result = await service.grantConsent(CAMPER_ID);

			expect(result.isConsentGranted).toBe(true);
			expect(result.consentGrantedAt).toBeInstanceOf(Date);
			expect(result.version).toBe(2);
			expect(auditLogRepository.save).toHaveBeenCalledWith(
				expect.objectContaining({
					action: "health_profile.consent_granted",
				})
			);
		});

		it("revokes consent and logs audit", async () => {
			const activeUser = buildUser();
			const existingProfile = buildHealthProfile({ isConsentGranted: true });
			transactionalUsersRepository.findOneWithRolesById.mockResolvedValue(activeUser);
			transactionalHealthProfileRepository.findOne.mockResolvedValue(existingProfile);

			const result = await service.revokeConsent(CAMPER_ID);

			expect(result.isConsentGranted).toBe(false);
			expect(result.consentRevokedAt).toBeInstanceOf(Date);
			expect(result.version).toBe(2);
			expect(auditLogRepository.save).toHaveBeenCalledWith(
				expect.objectContaining({
					action: "health_profile.consent_revoked",
				})
			);
		});
	});

	describe("getCamperProfile", () => {
		const createMockQb = (result: unknown = null) => ({
			innerJoinAndSelect: jest.fn().mockReturnThis(),
			innerJoin: jest.fn().mockReturnThis(),
			where: jest.fn().mockReturnThis(),
			andWhere: jest.fn().mockReturnThis(),
			getOne: jest.fn().mockResolvedValue(result),
		});

		it("allows camper to view own health profile", async () => {
			const activeUser = buildUser();
			usersRepository.findOneWithRolesById.mockResolvedValue(activeUser);
			healthProfileRepository.findByUserId.mockResolvedValue(buildHealthProfile());

			const mockQueryBuilder = createMockQb(null);
			bookingRepository.createQueryBuilder.mockReturnValue(mockQueryBuilder);

			const { profile, viewerRole } = await service.getCamperProfile(CAMPER_ID, CAMPER_ID);

			expect(profile.userId).toBe(CAMPER_ID);
			expect(viewerRole).toBe(UserRole.CAMPER);
		});

		it("allows Host to view camper's profile with active trip/booking filters, returns minimized DTO and logs access", async () => {
			const hostUser = buildUser({ id: CALLER_ID, role: UserRole.HOST });
			const camperProfile = buildHealthProfile({
				isConsentGranted: true,
				bloodType: BloodType.O_PLUS,
				activityProfile: {
					comfortableDistanceKm: 10,
					comfortableWalkingMinutes: 240,
					activityNotes: "Riêng tư cá nhân",
					confirmedAt: "2026-08-08T00:00:00.000Z",
				},
			});
			usersRepository.findOneWithRolesById.mockResolvedValue(hostUser);
			healthProfileRepository.findByUserId.mockResolvedValue(camperProfile);
			emergencyContactRepository.find.mockResolvedValue([
				{
					id: "ec-1",
					userId: CAMPER_ID,
					name: "Trần Thị Lan",
					relationship: "Mẹ",
					phone: "+84911111111",
					email: "lan@example.com",
				} as EmergencyContact,
			]);

			const mockQueryBuilder = createMockQb({
				trip: { id: "trip-1", title: "Khám phá bán đảo Sơn Trà" },
			});
			bookingRepository.createQueryBuilder.mockReturnValue(mockQueryBuilder);

			const { profile, activeTripTitle, viewerRole, emergencyContacts } =
				await service.getCamperProfile(CALLER_ID, CAMPER_ID, "trip-1");

			expect(profile.userId).toBe(CAMPER_ID);
			expect(activeTripTitle).toBe("Khám phá bán đảo Sơn Trà");
			expect(viewerRole).toBe(UserRole.HOST);
			expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
				"booking.status IN (:...activeBookingStatuses)",
				expect.any(Object)
			);
			expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
				"trip.status IN (:...activeTripStatuses)",
				expect.any(Object)
			);
			expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith("trip.id = :tripId", {
				tripId: "trip-1",
			});

			// Must audit the third-party read without logging medical values
			expect(auditLogRepository.save).toHaveBeenCalledWith(
				expect.objectContaining({
					actorId: CALLER_ID,
					action: "health_profile.viewed",
					targetId: CAMPER_ID,
					after: { tripId: "trip-1", viewerRole: UserRole.HOST },
				})
			);

			// Shared response must minimize fields (no activityProfile, no accountStatus, no version, no contact email)
			const shared = toSharedHealthProfileResponse(profile, activeTripTitle, emergencyContacts);
			expect(shared).not.toHaveProperty("activityProfile");
			expect(shared).not.toHaveProperty("accountStatus");
			expect(shared).not.toHaveProperty("version");
			expect(shared.consent).not.toHaveProperty("grantedAt");
			expect(shared.consent).not.toHaveProperty("revokedAt");
			expect(shared.emergencyContacts).toEqual([
				{ name: "Trần Thị Lan", relationship: "Mẹ", phone: "+84911111111" },
			]);
			expect(shared.emergencyContacts[0]).not.toHaveProperty("email");
		});

		it("allows multi-role HOST+PORTER user to access via assigned PORTER role when not trip Host", async () => {
			const dualRoleUser = buildUser({ id: CALLER_ID, role: UserRole.HOST });
			usersRepository.findOneWithRolesById.mockResolvedValue(dualRoleUser);
			usersRepository.getGrantedRoles.mockReturnValue([UserRole.HOST, UserRole.PORTER]);
			healthProfileRepository.findByUserId.mockResolvedValue(
				buildHealthProfile({ isConsentGranted: true })
			);

			const hostQb = createMockQb(null);
			const porterQb = createMockQb({
				trip: { id: "trip-2", title: "Chinh phục Bạch Mã" },
			});
			bookingRepository.createQueryBuilder
				.mockReturnValueOnce(hostQb)
				.mockReturnValueOnce(porterQb);

			const result = await service.getCamperProfile(CALLER_ID, CAMPER_ID);

			expect(result.viewerRole).toBe(UserRole.PORTER);
			expect(result.activeTripTitle).toBe("Chinh phục Bạch Mã");
			expect(porterQb.andWhere).toHaveBeenCalledWith("tp.status = :assignedPorterStatus", {
				assignedPorterStatus: TripPorterStatus.ASSIGNED,
			});
		});

		it("denies access to ADMIN even if consent is granted (CTMS-009) without leaking existence", async () => {
			const adminUser = buildUser({ id: CALLER_ID, role: UserRole.ADMIN });
			usersRepository.findOneWithRolesById.mockResolvedValue(adminUser);

			await expect(service.getCamperProfile(CALLER_ID, CAMPER_ID)).rejects.toBeInstanceOf(
				ForbiddenException
			);
			expect(healthProfileRepository.findByUserId).not.toHaveBeenCalled();
		});

		it("returns 403 (not 404) to Host when target camper has no health profile (no existence oracle)", async () => {
			const hostUser = buildUser({ id: CALLER_ID, role: UserRole.HOST });
			usersRepository.findOneWithRolesById.mockResolvedValue(hostUser);
			healthProfileRepository.findByUserId.mockResolvedValue(null);

			await expect(service.getCamperProfile(CALLER_ID, CAMPER_ID)).rejects.toBeInstanceOf(
				ForbiddenException
			);
		});

		it("denies access to Host when consent is revoked (isConsentGranted = false)", async () => {
			const hostUser = buildUser({ id: CALLER_ID, role: UserRole.HOST });
			const camperProfile = buildHealthProfile({ isConsentGranted: false });
			usersRepository.findOneWithRolesById.mockResolvedValue(hostUser);
			healthProfileRepository.findByUserId.mockResolvedValue(camperProfile);

			await expect(service.getCamperProfile(CALLER_ID, CAMPER_ID)).rejects.toBeInstanceOf(
				ForbiddenException
			);
		});

		it("denies access to Host when no active booking relation exists", async () => {
			const hostUser = buildUser({ id: CALLER_ID, role: UserRole.HOST });
			const camperProfile = buildHealthProfile({ isConsentGranted: true });
			usersRepository.findOneWithRolesById.mockResolvedValue(hostUser);
			healthProfileRepository.findByUserId.mockResolvedValue(camperProfile);

			const mockQueryBuilder = createMockQb(null);
			bookingRepository.createQueryBuilder.mockReturnValue(mockQueryBuilder);

			await expect(service.getCamperProfile(CALLER_ID, CAMPER_ID)).rejects.toBeInstanceOf(
				ForbiddenException
			);
		});

		it("denies access to unrelated camper without querying profile existence", async () => {
			const otherCamper = buildUser({ id: CALLER_ID, role: UserRole.CAMPER });
			usersRepository.findOneWithRolesById.mockResolvedValue(otherCamper);

			await expect(service.getCamperProfile(CALLER_ID, CAMPER_ID)).rejects.toBeInstanceOf(
				ForbiddenException
			);
			expect(healthProfileRepository.findByUserId).not.toHaveBeenCalled();
		});
	});
});
