import { isUUID } from "class-validator";
import type { DataSource, EntityManager } from "typeorm";
import type { WeatherRiskRule } from "../modules/weather/entities/weather-risk-rule.entity";
import { weatherRuleLimitViolations } from "../modules/weather/services/weather-risk-rule-limits";
import { scoreWeatherReading } from "../modules/weather/services/weather-risk-scoring";
import dataSource from "../shared/database/data-source";
import { readableDemoTripTitle, tidyDemoCopyForReview } from "./main.seed";
import {
	CAMPER_HEALTH_PROFILE_SEEDS,
	DA_NANG_SEED_ROUTE_UPDATES,
	DA_NANG_TRIP_MOVES,
	PORTER_CONFLICT_ASSIGNMENT_TRIP,
	PORTER_CONFLICT_TARGET_TRIP,
	PORTER_CONFLICT_TRIP_TITLE,
	PORTER_LEVEL_DEMO_COPY,
	PORTER_NON_CONFLICT_TARGET_TRIP,
	PORTER_SEED_FIXTURES,
	PORTER_SEED_ROUTE_NAMES,
	SEED_ACCOUNTS,
	SURVIVAL_DOCUMENT_PRESERVED_TABLES,
	WEATHER_AI_REVIEW_CASES,
	WEATHER_AI_REVIEW_PROPOSED_RULE,
	cleanDatabase,
	porterLifecycleFixtureId,
	porterSeedTripWindowsOverlap,
	refreshDaNangSeedData,
	refreshPorterLevelDemoCopy,
	rewriteDaNangSeedCopy,
	runMasterSeed,
	seedCamperHealthProfile,
	seedCamperTripPreferences,
	seedMemberLocations,
	seedReviewAnalysisScenarios,
} from "./main.seed";

describe("Master seed entry point", () => {
	it("does not recreate an ended operational Trip just to add member telemetry", async () => {
		const query = jest.fn().mockResolvedValue([]);
		const manager = { query } as unknown as EntityManager;
		const ds = {
			isInitialized: true,
			transaction: (work: (m: EntityManager) => Promise<unknown>) => work(manager),
		} as unknown as DataSource;
		await expect(seedMemberLocations(ds, false)).resolves.toBeUndefined();
		expect(query).toHaveBeenCalledTimes(1);
		await expect(seedMemberLocations(ds)).rejects.toThrow("không đặt lại chuyến đã kết thúc");
		expect(query).toHaveBeenCalledTimes(2);
	});
	it("seeds weather cases the default thresholds and the AI judge differently", () => {
		const defaults = {
			...WEATHER_AI_REVIEW_PROPOSED_RULE,
			rainfallYellowThreshold: 10,
			rainfallRedThreshold: 50,
			windYellowThreshold: 40,
			windRedThreshold: 70,
			tempLowYellow: 5,
			visibilityRedThreshold: 1000,
			rainfallWeight: 0.3,
			windWeight: 0.25,
			yellowMaxScore: 1.2,
		} as WeatherRiskRule;
		const proposed = WEATHER_AI_REVIEW_PROPOSED_RULE as WeatherRiskRule;
		const levels = WEATHER_AI_REVIEW_CASES.map((item) => [
			scoreWeatherReading(item.reading, defaults).riskLevel,
			item.aiLevel,
		]);
		expect(levels).toEqual([
			["green", "red"],
			["yellow", "red"],
			["yellow", "green"],
			["yellow", "green"],
		]);
		expect(
			WEATHER_AI_REVIEW_CASES.map((item) => scoreWeatherReading(item.reading, proposed).riskLevel)
		).toEqual(WEATHER_AI_REVIEW_CASES.map((item) => item.aiLevel));
		expect(weatherRuleLimitViolations(WEATHER_AI_REVIEW_PROPOSED_RULE)).toEqual([]);
	});
	it("generates stable RFC-valid UUIDs for operational Trips and related records", () => {
		const key = "porter-lifecycle:2026-11-21:departure";
		for (const suffix of ["", ":booking", ":member"]) {
			const id = porterLifecycleFixtureId(key + suffix);
			expect(isUUID(id)).toBe(true);
			expect(porterLifecycleFixtureId(key + suffix)).toBe(id);
		}
		expect(porterLifecycleFixtureId(key)).not.toBe(porterLifecycleFixtureId(`${key}:booking`));
	});
	it.each([
		"--member-locations-only",
		"--porter-lifecycle-only",
		"--da-nang-only",
		"--health-profile-only",
		"--health-recommendations-only",
		"--financial-adjustments-only",
		"--bank-accounts-only",
		"--group-bookings-only",
		"--revenue-analytics-only",
		"--review-analysis-only",
		"--safety-hotspots-only",
		"--danger-zone-reports-only",
		"--weather-ai-review-only",
		"--survival-knowledge-only",
		"--fresh",
	])("refuses %s in production before connecting to the database", async (flag) => {
		const environment = jest.replaceProperty(process, "env", {
			...process.env,
			NODE_ENV: "production",
		});
		const argv = jest.replaceProperty(process, "argv", ["node", "main.seed.ts", flag]);
		const initialize = jest.spyOn(dataSource, "initialize");
		try {
			await expect(runMasterSeed()).rejects.toThrow("production");
			expect(initialize).not.toHaveBeenCalled();
		} finally {
			initialize.mockRestore();
			argv.restore();
			environment.restore();
		}
	});

	it("rejects the retired survival seed before any database work, even in fresh mode", async () => {
		const argv = jest.replaceProperty(process, "argv", [
			"node",
			"main.seed.ts",
			"--survival-knowledge-only",
			"--fresh",
		]);
		const initialize = jest
			.spyOn(dataSource, "initialize")
			.mockRejectedValue(new Error("Unexpected connection"));
		try {
			await expect(runMasterSeed()).rejects.toThrow("Đã ngừng tạo tài liệu sinh tồn tự động");
			expect(initialize).not.toHaveBeenCalled();
		} finally {
			initialize.mockRestore();
			argv.restore();
		}
	});

	it("closes the database when a financial-only seed fails without prerequisite accounts", async () => {
		const environment = jest.replaceProperty(process, "env", {
			...process.env,
			NODE_ENV: "test",
		});
		const argv = jest.replaceProperty(process, "argv", [
			"node",
			"main.seed.ts",
			"--financial-adjustments-only",
		]);
		const initialized = jest.replaceProperty(dataSource, "isInitialized", true);
		const query = jest.spyOn(dataSource, "query").mockResolvedValue([]);
		const destroy = jest.spyOn(dataSource, "destroy").mockResolvedValue();
		try {
			await expect(runMasterSeed()).rejects.toThrow("admin, host và camper");
			expect(query).toHaveBeenCalledTimes(1);
			expect(destroy).toHaveBeenCalledTimes(1);
		} finally {
			destroy.mockRestore();
			query.mockRestore();
			initialized.restore();
			argv.restore();
			environment.restore();
		}
	});
});

describe("Review analysis seed", () => {
	it("accepts the Dev Compose database and reuses the main Camper account", async () => {
		const environment = jest.replaceProperty(process, "env", {
			...process.env,
			NODE_ENV: "development",
			DATABASE_URL: "postgresql://ctms:ctms@postgres:5432/ctms_dev",
		});
		const query = jest.fn(async (sql: string, _params?: unknown[]) => {
			if (sql.startsWith("SELECT id, email FROM users")) {
				return [
					{ id: "host-id", email: "host@ctms.local" },
					{ id: "camper-id", email: "camper@ctms.local" },
				];
			}
			if (sql.startsWith("SELECT id FROM trekking_routes")) return [{ id: "route-id" }];
			return [];
		});
		const transaction = (work: (manager: { query: typeof query }) => Promise<unknown>) =>
			work({ query });
		try {
			await seedReviewAnalysisScenarios({
				isInitialized: true,
				transaction,
			} as unknown as DataSource);
			const bookingInserts = query.mock.calls.filter(([sql]) =>
				sql.startsWith("INSERT INTO bookings")
			);
			expect(bookingInserts).toHaveLength(32);
			expect(bookingInserts.every(([, params]) => params?.[2] === "camper-id")).toBe(true);
			expect(query.mock.calls.some(([sql]) => /INSERT INTO (users|user_roles)\b/.test(sql))).toBe(
				false
			);
			expect(query.mock.calls.some(([sql]) => /UPDATE trip_reviews\b/.test(sql))).toBe(false);
		} finally {
			environment.restore();
		}
	});

	it.each([
		["production", "postgres:5432/ctms_dev", "development-only"],
		["development", "external-db:5432/ctms_dev", "local development/test database"],
		["development", "postgres:5432/ctms_prod", "local development/test database"],
	])("rejects %s with database %s before connecting", async (nodeEnv, database, error) => {
		const environment = jest.replaceProperty(process, "env", {
			...process.env,
			NODE_ENV: nodeEnv,
			DATABASE_URL: `postgresql://ctms:ctms@${database}`,
		});
		const initialize = jest.fn();
		try {
			await expect(
				seedReviewAnalysisScenarios({ initialize } as unknown as DataSource)
			).rejects.toThrow(error);
			expect(initialize).not.toHaveBeenCalled();
		} finally {
			environment.restore();
		}
	});
});

describe("Da Nang seed maintenance", () => {
	it("moves known northern trip copy while preserving appended notes", () => {
		expect(rewriteDaNangSeedCopy("Săn mây Y Tý - Bát Xát (Lào Cai)")).toBe(
			"Săn mây đỉnh Núi Chúa – Hòa Vang"
		);
		expect(
			rewriteDaNangSeedCopy(
				"Cung đường ruộng bậc thang và biển mây ngút ngàn Lào Cai.\nKhách đã báo sẽ đến điểm hẹn lúc 6 giờ."
			)
		).toBe(
			"Đi bộ xuyên rừng Bà Nà, nghỉ qua đêm trên sườn Núi Chúa và đón biển mây trong ánh bình minh.\nKhách đã báo sẽ đến điểm hẹn lúc 6 giờ."
		);
		expect(rewriteDaNangSeedCopy("Khách đã báo sẽ đến điểm hẹn lúc 6 giờ.")).toBe(
			"Khách đã báo sẽ đến điểm hẹn lúc 6 giờ."
		);
	});

	it("keeps replacement route coordinates around Da Nang and names free of scenario tags", () => {
		for (const route of DA_NANG_SEED_ROUTE_UPDATES) {
			for (const point of route.path.split(",")) {
				const [lng, lat] = point.trim().split(/\s+/).map(Number);
				expect(lng).toBeGreaterThanOrEqual(107.7);
				expect(lng).toBeLessThanOrEqual(108.5);
				expect(lat).toBeGreaterThanOrEqual(15.8);
				expect(lat).toBeLessThanOrEqual(16.4);
			}
		}
		for (const move of DA_NANG_TRIP_MOVES)
			expect(move.title).not.toMatch(/CTMS|demo|Fansipan|Y Tý|Mù Cang|Lào Cai|Yên Bái/i);
	});

	it("repairs existing copy without changing keys, financial values or statuses", async () => {
		const query = jest.fn().mockImplementation(async (sql: string) => {
			if (sql.startsWith("SELECT t.id,t.title,t.description,t.itinerary"))
				return [
					{
						id: "trip-existing",
						title: "Săn mây Y Tý - Bát Xát (Lào Cai)",
						description: "Khách sẽ đến điểm hẹn lúc 6 giờ.",
						itinerary: { summary: "Nghỉ tại điểm hẹn trước giờ khởi hành." },
					},
				];
			return [];
		});
		const transaction = async (work: (manager: { query: typeof query }) => Promise<unknown>) =>
			work({ query });
		const result = await refreshDaNangSeedData({
			isInitialized: true,
			transaction,
		} as unknown as DataSource);
		expect(result).toEqual({ tripsUpdated: 1, routesUpdated: 0, areasUpdated: 0 });
		const update = query.mock.calls.find(([sql]) => sql.startsWith("UPDATE trips SET title="));
		expect(update?.[1]).toEqual([
			"trip-existing",
			"Săn mây đỉnh Núi Chúa – Hòa Vang",
			"Khách sẽ đến điểm hẹn lúc 6 giờ.",
			JSON.stringify({ summary: "Nghỉ tại điểm hẹn trước giờ khởi hành." }),
		]);
		for (const [sql] of query.mock.calls) {
			expect(sql).not.toMatch(/\b(?:INSERT|DELETE|TRUNCATE)\b/i);
			expect(sql).not.toMatch(
				/\bSET\s+(?:id|status|balance|amount|price_per_person|route_id|host_id)\s*=/i
			);
		}
	});

	it("does not rewrite records whose copy is already localized", async () => {
		const query = jest.fn().mockImplementation(async (sql: string) =>
			sql.startsWith("SELECT t.id,t.title,t.description,t.itinerary")
				? [
						{
							id: "trip-existing",
							title: "Săn mây đỉnh Núi Chúa – Hòa Vang",
							description: "Khách sẽ đến điểm hẹn lúc 6 giờ.",
							itinerary: null,
						},
					]
				: []
		);
		const transaction = async (work: (manager: { query: typeof query }) => Promise<unknown>) =>
			work({ query });
		expect(
			await refreshDaNangSeedData({ isInitialized: true, transaction } as unknown as DataSource)
		).toEqual({
			tripsUpdated: 0,
			routesUpdated: 0,
			areasUpdated: 0,
		});
		expect(query.mock.calls.some(([sql]) => sql.startsWith("UPDATE trips SET title="))).toBe(false);
	});
});

describe("Porter demo copy maintenance", () => {
	it("refuses production before opening a transaction", async () => {
		const previous = process.env.NODE_ENV;
		process.env.NODE_ENV = "production";
		const transaction = jest.fn();
		try {
			await expect(
				refreshPorterLevelDemoCopy({ transaction } as unknown as DataSource)
			).rejects.toThrow("production");
			expect(transaction).not.toHaveBeenCalled();
		} finally {
			process.env.NODE_ENV = previous;
		}
	});
	it("skips untouched-copy updates when no exact demo row matches", async () => {
		const query = jest.fn().mockResolvedValue([]);
		const transaction = async (work: (manager: { query: typeof query }) => Promise<unknown>) =>
			work({ query });
		expect(await refreshPorterLevelDemoCopy({ transaction } as unknown as DataSource)).toEqual({
			requestsUpdated: 0,
			policiesUpdated: 0,
		});
		expect(query).toHaveBeenCalledTimes(4);
		const requestSql = query.mock.calls[0][0] as string;
		expect(requestSql).toContain("r.version=$6");
		expect(requestSql).toContain("porter_level_decisions");
		expect(requestSql).toContain("porter_level_request_evidence");
		expect(query.mock.calls[0][1][0]).toBe("c1380000-0000-4000-8000-000000000001");
		expect(PORTER_LEVEL_DEMO_COPY.reason).not.toMatch(/DEMO|CTMS-|pending|người test/);
	});
});

describe("PORTER_SEED_FIXTURES", () => {
	it("uses unique deterministic account identifiers and valid profile values", () => {
		expect(new Set(PORTER_SEED_FIXTURES.map((fixture) => fixture.key)).size).toBe(
			PORTER_SEED_FIXTURES.length
		);
		expect(new Set(PORTER_SEED_FIXTURES.map((fixture) => fixture.email)).size).toBe(
			PORTER_SEED_FIXTURES.length
		);
		expect(new Set(PORTER_SEED_FIXTURES.map((fixture) => fixture.phone)).size).toBe(
			PORTER_SEED_FIXTURES.length
		);

		for (const fixture of PORTER_SEED_FIXTURES) {
			if (!fixture.profile) continue;
			expect(fixture.profile.experienceYears).toBeGreaterThanOrEqual(0);
			expect(fixture.profile.completedTrips).toBeGreaterThanOrEqual(0);
			expect(fixture.profile.ratingAvg).toBeGreaterThanOrEqual(0);
			expect(fixture.profile.ratingAvg).toBeLessThanOrEqual(5);
		}
	});

	it("covers eligibility, qualification, availability, account, profile, and conflict scenarios", () => {
		expect(
			PORTER_SEED_FIXTURES.some(
				(fixture) =>
					fixture.userStatus === "active" &&
					fixture.profile?.availabilityStatus === "available" &&
					fixture.qualification?.proficiency === "expert"
			)
		).toBe(true);
		expect(
			PORTER_SEED_FIXTURES.some((fixture) => fixture.qualification?.proficiency === "proficient")
		).toBe(true);
		expect(
			PORTER_SEED_FIXTURES.some((fixture) => fixture.qualification?.proficiency === "learning")
		).toBe(true);
		expect(
			PORTER_SEED_FIXTURES.some((fixture) => fixture.profile?.availabilityStatus === "unavailable")
		).toBe(true);
		expect(PORTER_SEED_FIXTURES.some((fixture) => fixture.userStatus === "suspended")).toBe(true);
		expect(PORTER_SEED_FIXTURES.some((fixture) => fixture.profile === null)).toBe(true);
		expect(
			PORTER_SEED_FIXTURES.some(
				(fixture) => fixture.conflictingTripTitle === PORTER_CONFLICT_TRIP_TITLE
			)
		).toBe(true);
	});

	it("keeps learning out of lead eligibility while providing multiple verified lead fixtures", () => {
		const leadEligible = PORTER_SEED_FIXTURES.filter(
			(fixture) =>
				fixture.userStatus === "active" &&
				fixture.profile?.availabilityStatus === "available" &&
				(fixture.qualification?.proficiency === "proficient" ||
					fixture.qualification?.proficiency === "expert")
		);
		const learning = PORTER_SEED_FIXTURES.find(
			(fixture) => fixture.qualification?.proficiency === "learning"
		);

		expect(leadEligible.length).toBeGreaterThanOrEqual(3);
		expect(learning?.key).toBe("learning-support");
		expect(learning?.qualification?.timesLed).toBe(0);
	});

	it("references only canonical seeded Routes", () => {
		const routeNames = new Set(PORTER_SEED_ROUTE_NAMES);
		for (const fixture of PORTER_SEED_FIXTURES) {
			for (const routeName of fixture.qualification?.routeNames ?? []) {
				expect(routeNames.has(routeName)).toBe(true);
			}
		}
	});

	it("uses a distinct assigned Trip whose schedule overlaps the searchable target", () => {
		expect(PORTER_CONFLICT_ASSIGNMENT_TRIP.title).not.toBe(PORTER_CONFLICT_TARGET_TRIP.title);
		expect(
			porterSeedTripWindowsOverlap(
				PORTER_CONFLICT_ASSIGNMENT_TRIP.window,
				PORTER_CONFLICT_TARGET_TRIP.window
			)
		).toBe(true);
	});

	it("keeps the conflict Porter eligible for a non-overlapping Trip window", () => {
		expect(
			porterSeedTripWindowsOverlap(
				PORTER_CONFLICT_ASSIGNMENT_TRIP.window,
				PORTER_NON_CONFLICT_TARGET_TRIP.window
			)
		).toBe(false);
	});
});

describe("Readable demo copy", () => {
	it("removes only recognized demo tags and leaves a real title untouched", () => {
		expect(readableDemoTripTitle("[DEMO CTMS-306] Sơn Trà - Xem dữ liệu ngoại tuyến")).toBe(
			"Sơn Trà – Hành trình ven biển"
		);
		expect(readableDemoTripTitle("[CTMS-024] Khám Phá Sơn Trà (Bình thường - Còn 12 chỗ)")).toBe(
			"Khám Phá Sơn Trà"
		);
		expect(readableDemoTripTitle("Chuyến Sơn Trà")).toBe("Chuyến Sơn Trà");
	});
	it("refuses cleanup without the opt-in flag", async () => {
		const environment = jest.replaceProperty(process, "env", {
			...process.env,
			CTMS138_DEMO_SEED: "",
		});
		const transaction = jest.fn();
		try {
			await expect(tidyDemoCopyForReview({ transaction } as unknown as DataSource)).rejects.toThrow(
				"CTMS138_DEMO_SEED"
			);
			expect(transaction).not.toHaveBeenCalled();
		} finally {
			environment.restore();
		}
	});
});

describe("cleanDatabase fresh seed behavior", () => {
	const sampleTables = [
		"migrations",
		"spatial_ref_sys",
		"geo_areas",
		"users",
		"user_roles",
		"audit_logs",
		"trips",
		"bookings",
		"ai_investigation_history",
		...SURVIVAL_DOCUMENT_PRESERVED_TABLES,
	];

	it("preserves survival documents, RAG tables, survival audit logs, and referenced users by default", async () => {
		const adminId = "11111111-1111-4111-8111-111111111111";
		const query = jest.fn(async (sql: string) => {
			if (sql.includes("FROM pg_tables")) {
				return sampleTables.map((tablename) => ({ tablename }));
			}
			if (sql.includes("AS user_id")) {
				return [{ user_id: adminId }];
			}
			return [];
		});
		const ds = { isInitialized: true, query } as unknown as DataSource;

		await cleanDatabase(ds);

		const truncateCall = query.mock.calls.find(([sql]) => sql.startsWith("TRUNCATE TABLE"));
		expect(truncateCall).toBeDefined();
		const truncateSql = truncateCall?.[0] ?? "";
		expect(truncateSql).toContain('"trips"');
		expect(truncateSql).toContain('"bookings"');
		expect(truncateSql).toContain('"ai_investigation_history"');
		for (const protectedTable of [
			"migrations",
			"spatial_ref_sys",
			"geo_areas",
			"users",
			"user_roles",
			"audit_logs",
			...SURVIVAL_DOCUMENT_PRESERVED_TABLES,
		]) {
			expect(truncateSql).not.toContain(`"${protectedTable}"`);
		}

		expect(query).toHaveBeenCalledWith(
			`DELETE FROM "audit_logs" WHERE "target_type" IS DISTINCT FROM 'survival_document'`
		);
		expect(query).toHaveBeenCalledWith(
			`DELETE FROM "user_roles" WHERE NOT ("user_id" = ANY($1::uuid[]))`,
			[[adminId]]
		);
		expect(query).toHaveBeenCalledWith(`DELETE FROM "users" WHERE NOT ("id" = ANY($1::uuid[]))`, [
			[adminId],
		]);
	});

	it("deletes all users without TRUNCATE CASCADE when no survival documents exist yet", async () => {
		const query = jest.fn(async (sql: string) => {
			if (sql.includes("FROM pg_tables")) {
				return sampleTables.map((tablename) => ({ tablename }));
			}
			return [];
		});
		const ds = { isInitialized: true, query } as unknown as DataSource;

		await cleanDatabase(ds);

		const truncateCall = query.mock.calls.find(([sql]) => sql.startsWith("TRUNCATE TABLE"));
		expect(truncateCall?.[0]).not.toContain('"users"');
		expect(query).toHaveBeenCalledWith(`DELETE FROM "user_roles"`);
		expect(query).toHaveBeenCalledWith(`DELETE FROM "users"`);
	});

	it("wipes survival documents too only when preserveSurvivalDocuments is explicitly false", async () => {
		const query = jest.fn(async (sql: string) => {
			if (sql.includes("FROM pg_tables")) {
				return sampleTables.map((tablename) => ({ tablename }));
			}
			return [];
		});
		const ds = { isInitialized: true, query } as unknown as DataSource;

		await cleanDatabase(ds, { preserveSurvivalDocuments: false });

		const truncateCall = query.mock.calls.find(([sql]) => sql.startsWith("TRUNCATE TABLE"));
		const truncateSql = truncateCall?.[0] ?? "";
		expect(truncateSql).toContain('"users"');
		expect(truncateSql).toContain('"survival_documents"');
		expect(truncateSql).toContain('"knowledge_chunks"');
		expect(truncateSql).not.toContain('"migrations"');
		expect(truncateSql).not.toContain('"geo_areas"');
	});
});

describe("Secondary camper seed and health profiles", () => {
	it("registers camper2@ctms.local with Camper@123 and distinct contact details", () => {
		const camper = SEED_ACCOUNTS.find((account) => account.email === "camper@ctms.local");
		const camper2 = SEED_ACCOUNTS.find((account) => account.email === "camper2@ctms.local");
		expect(camper).toBeDefined();
		expect(camper2).toMatchObject({
			email: "camper2@ctms.local",
			password: "Camper@123",
			role: "camper",
			fullName: "Phạm Minh Khôi",
		});
		expect(camper2?.phone).not.toBe(camper?.phone);
		const phones = SEED_ACCOUNTS.map((account) => account.phone);
		expect(new Set(phones).size).toBe(phones.length);
	});

	it("seeds similar health profiles for camper@ctms.local and camper2@ctms.local", async () => {
		const environment = jest.replaceProperty(process, "env", {
			...process.env,
			NODE_ENV: "development",
		});
		const userIds: Record<string, string> = {
			"camper@ctms.local": "11111111-1111-4111-8111-111111111111",
			"camper2@ctms.local": "22222222-2222-4222-8222-222222222222",
		};
		const query = jest.fn(async (sql: string, params?: unknown[]) => {
			if (sql.startsWith("SELECT id FROM users")) {
				const email = String(params?.[0] ?? "");
				return userIds[email] ? [{ id: userIds[email] }] : [];
			}
			return [];
		});
		const ds = {
			isInitialized: true,
			transaction: (work: (m: EntityManager) => Promise<unknown>) =>
				work({ query } as unknown as EntityManager),
		} as unknown as DataSource;

		try {
			await seedCamperHealthProfile(ds);
			const inserts = query.mock.calls.filter(([sql]) =>
				sql.startsWith("INSERT INTO health_profiles")
			);
			expect(inserts).toHaveLength(2);
			expect(inserts.map(([, params]) => params?.[0])).toEqual([
				userIds["camper@ctms.local"],
				userIds["camper2@ctms.local"],
			]);
			for (const [, params] of inserts) {
				expect(params?.[2]).toBe("INTERMEDIATE");
				const conditions = JSON.parse(String(params?.[5])) as Array<{ id: string }>;
				expect(conditions).toHaveLength(1);
				expect(isUUID(conditions[0].id)).toBe(true);
			}
			const conditionIds = CAMPER_HEALTH_PROFILE_SEEDS.flatMap((seed) =>
				seed.medicalConditions.map((condition) => condition.id)
			);
			expect(new Set(conditionIds).size).toBe(conditionIds.length);
		} finally {
			environment.restore();
		}
	});

	it("skips camper2 health profile cleanly if camper2 does not exist yet", async () => {
		const environment = jest.replaceProperty(process, "env", {
			...process.env,
			NODE_ENV: "development",
		});
		const query = jest.fn(async (sql: string, params?: unknown[]) => {
			if (sql.startsWith("SELECT id FROM users")) {
				return params?.[0] === "camper@ctms.local"
					? [{ id: "11111111-1111-4111-8111-111111111111" }]
					: [];
			}
			return [];
		});
		const ds = {
			isInitialized: true,
			transaction: (work: (m: EntityManager) => Promise<unknown>) =>
				work({ query } as unknown as EntityManager),
		} as unknown as DataSource;

		try {
			await expect(seedCamperHealthProfile(ds)).resolves.toBeUndefined();
			const inserts = query.mock.calls.filter(([sql]) =>
				sql.startsWith("INSERT INTO health_profiles")
			);
			expect(inserts).toHaveLength(1);
		} finally {
			environment.restore();
		}
	});

	it("seeds camping and trekking experience plus preferences for camper@ctms.local and camper2@ctms.local", async () => {
		const userIds: Record<string, string> = {
			"camper@ctms.local": "11111111-1111-4111-8111-111111111111",
			"camper2@ctms.local": "22222222-2222-4222-8222-222222222222",
		};
		const query = jest.fn(async (sql: string, params?: unknown[]) => {
			if (sql.startsWith('SELECT "id" FROM "users"')) {
				const email = String(params?.[0] ?? "");
				return userIds[email] ? [{ id: userIds[email] }] : [];
			}
			return [];
		});
		const ds = { isInitialized: true, query } as unknown as DataSource;

		await seedCamperTripPreferences(ds);

		const prefInserts = query.mock.calls.filter(([sql]) =>
			sql.startsWith('INSERT INTO "camper_trip_preferences"')
		);
		const expUpdates = query.mock.calls.filter(([sql]) => sql.startsWith('UPDATE "users" SET'));
		expect(prefInserts).toHaveLength(2);
		expect(expUpdates).toHaveLength(2);
		expect(expUpdates[1]?.[1]).toEqual([
			userIds["camper2@ctms.local"],
			2,
			"Đã trekking bán đảo Sơn Trà, đèo Hải Vân và cắm trại qua đêm ở Hòa Bắc.",
		]);
	});
});
