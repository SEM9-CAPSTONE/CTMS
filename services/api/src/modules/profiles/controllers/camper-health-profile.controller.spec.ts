import { ForbiddenException, type INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { JwtAuthGuard } from "../../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../../auth/guards/roles.guard";
import { UserRole, UserStatus } from "../../users/entities/user.entity";
import type { EmergencyContact } from "../entities/emergency-contact.entity";
import { BloodType, FitnessLevel, HealthProfile } from "../entities/health-profile.entity";
import { CamperHealthProfileService } from "../services/camper-health-profile.service";
import { CamperHealthProfileController } from "./camper-health-profile.controller";

const CAMPER_ID = "11111111-1111-4111-8111-111111111111";
const HOST_ID = "22222222-2222-4222-8222-222222222222";
const ADMIN_ID = "33333333-3333-4333-8333-333333333333";
const TRIP_ID = "44444444-4444-4444-8444-444444444444";

function sampleHealthProfile(): HealthProfile {
	const hp = new HealthProfile();
	hp.id = "55555555-5555-4555-8555-555555555555";
	hp.userId = CAMPER_ID;
	hp.bloodType = BloodType.O_PLUS;
	hp.physicalFitnessLevel = FitnessLevel.INTERMEDIATE;
	hp.activityProfile = {
		comfortableDistanceKm: 10,
		comfortableWalkingMinutes: 200,
		activityNotes: "Ghi chú vận động cá nhân",
		confirmedAt: "2026-12-01T00:00:00.000Z",
	};
	hp.dietaryRestrictions = "Kiêng hải sản";
	hp.emergencyNotes = "Mang ống hít dự phòng";
	hp.allergies = [{ id: "alg-1", name: "Đậu phộng", severity: "HIGH" }];
	hp.medicalConditions = [{ id: "med-1", name: "Hen suyễn nhẹ", medication: "Salbutamol" }];
	hp.isConsentGranted = true;
	hp.consentGrantedAt = new Date("2026-12-01T00:00:00.000Z");
	hp.consentRevokedAt = null;
	hp.version = 3;
	hp.createdAt = new Date("2026-12-01T00:00:00.000Z");
	hp.updatedAt = new Date("2026-12-01T00:00:00.000Z");
	hp.user = {
		id: CAMPER_ID,
		fullName: "Nguyễn Văn An",
		status: UserStatus.ACTIVE,
	} as HealthProfile["user"];
	return hp;
}

describe("CamperHealthProfileController (HTTP RBAC, Pipe & Minimization)", () => {
	let app: INestApplication;
	let activeRequestUser: { userId: string; role: UserRole; roles: UserRole[] };
	let serviceMock: {
		getOrCreateProfile: jest.Mock;
		updateProfile: jest.Mock;
		grantConsent: jest.Mock;
		revokeConsent: jest.Mock;
		getCamperProfile: jest.Mock;
	};

	beforeAll(async () => {
		activeRequestUser = { userId: CAMPER_ID, role: UserRole.CAMPER, roles: [UserRole.CAMPER] };
		serviceMock = {
			getOrCreateProfile: jest.fn(),
			updateProfile: jest.fn(),
			grantConsent: jest.fn(),
			revokeConsent: jest.fn(),
			getCamperProfile: jest.fn(),
		};

		const moduleRef = await Test.createTestingModule({
			controllers: [CamperHealthProfileController],
			providers: [{ provide: CamperHealthProfileService, useValue: serviceMock }, RolesGuard],
		})
			.overrideGuard(JwtAuthGuard)
			.useValue({
				canActivate: (context: {
					switchToHttp: () => { getRequest: () => Record<string, unknown> };
				}) => {
					const req = context.switchToHttp().getRequest();
					req.user = activeRequestUser;
					return true;
				},
			})
			.compile();

		app = moduleRef.createNestApplication();
		app.setGlobalPrefix("api");
		app.useGlobalPipes(
			new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })
		);
		await app.init();
	});

	afterAll(async () => {
		await app.close();
	});

	beforeEach(() => {
		jest.clearAllMocks();
	});

	it("blocks ADMIN from GET /api/camper/health-profile/:userId at RolesGuard (403)", async () => {
		activeRequestUser = { userId: ADMIN_ID, role: UserRole.ADMIN, roles: [UserRole.ADMIN] };

		await request(app.getHttpServer()).get(`/api/camper/health-profile/${CAMPER_ID}`).expect(403);
		expect(serviceMock.getCamperProfile).not.toHaveBeenCalled();
	});

	it("blocks HOST and ADMIN from self-service GET /api/camper/health-profile (403)", async () => {
		for (const role of [UserRole.HOST, UserRole.PORTER, UserRole.ADMIN]) {
			activeRequestUser = { userId: HOST_ID, role, roles: [role] };
			await request(app.getHttpServer()).get("/api/camper/health-profile").expect(403);
		}
		expect(serviceMock.getOrCreateProfile).not.toHaveBeenCalled();
	});

	it("rejects malformed non-UUID userId or tripId with 400 Bad Request", async () => {
		activeRequestUser = { userId: HOST_ID, role: UserRole.HOST, roles: [UserRole.HOST] };

		await request(app.getHttpServer()).get("/api/camper/health-profile/not-a-uuid").expect(400);
		await request(app.getHttpServer())
			.get(`/api/camper/health-profile/${CAMPER_ID}?tripId=invalid-trip`)
			.expect(400);
		expect(serviceMock.getCamperProfile).not.toHaveBeenCalled();
	});

	it("returns minimized SharedHealthProfileResponseDto with Cache-Control: no-store to authorized HOST", async () => {
		activeRequestUser = { userId: HOST_ID, role: UserRole.HOST, roles: [UserRole.HOST] };
		serviceMock.getCamperProfile.mockResolvedValue({
			profile: sampleHealthProfile(),
			activeTripTitle: "Khám phá bán đảo Sơn Trà",
			viewerRole: UserRole.HOST,
			emergencyContacts: [
				{
					id: "ec-1",
					userId: CAMPER_ID,
					name: "Trần Thị Lan",
					relationship: "Mẹ",
					phone: "+84911111111",
					email: "lan@example.com",
				} as EmergencyContact,
			],
		});

		const res = await request(app.getHttpServer())
			.get(`/api/camper/health-profile/${CAMPER_ID}?tripId=${TRIP_ID}`)
			.expect(200);

		expect(res.headers["cache-control"]).toBe("no-store");
		expect(serviceMock.getCamperProfile).toHaveBeenCalledWith(HOST_ID, CAMPER_ID, TRIP_ID);
		expect(res.body).toMatchObject({
			camperId: CAMPER_ID,
			camperName: "Nguyễn Văn An",
			bloodType: "O+",
			physicalFitnessLevel: "INTERMEDIATE",
			dietaryRestrictions: "Kiêng hải sản",
			emergencyNotes: "Mang ống hít dự phòng",
			emergencyContacts: [{ name: "Trần Thị Lan", relationship: "Mẹ", phone: "+84911111111" }],
			consent: {
				isConsentGranted: true,
				activeTripScope: "Khám phá bán đảo Sơn Trà",
			},
		});
		expect(res.body).not.toHaveProperty("activityProfile");
		expect(res.body).not.toHaveProperty("accountStatus");
		expect(res.body).not.toHaveProperty("version");
		expect(res.body.consent).not.toHaveProperty("grantedAt");
		expect(res.body.consent).not.toHaveProperty("revokedAt");
		expect(res.body.emergencyContacts[0]).not.toHaveProperty("email");
	});

	it("returns full HealthProfileResponseDto when Camper views own profile", async () => {
		activeRequestUser = { userId: CAMPER_ID, role: UserRole.CAMPER, roles: [UserRole.CAMPER] };
		serviceMock.getCamperProfile.mockResolvedValue({
			profile: sampleHealthProfile(),
			activeTripTitle: "Khám phá bán đảo Sơn Trà",
			viewerRole: UserRole.CAMPER,
		});

		const res = await request(app.getHttpServer())
			.get(`/api/camper/health-profile/${CAMPER_ID}`)
			.expect(200);

		expect(res.headers["cache-control"]).toBe("no-store");
		expect(res.body).toHaveProperty("activityProfile");
		expect(res.body).toHaveProperty("accountStatus", "ACTIVE");
		expect(res.body).toHaveProperty("version", 3);
	});

	it("propagates 403 when service rejects unauthorized access", async () => {
		activeRequestUser = { userId: HOST_ID, role: UserRole.HOST, roles: [UserRole.HOST] };
		serviceMock.getCamperProfile.mockRejectedValue(new ForbiddenException("Access denied"));

		await request(app.getHttpServer()).get(`/api/camper/health-profile/${CAMPER_ID}`).expect(403);
	});
});
