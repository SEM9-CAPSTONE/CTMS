import { ConfigService } from "@nestjs/config";
import type { AuthenticatedUser } from "../auth/jwt.strategy";
import type { RagRetrievalService } from "../rag/rag-retrieval.service";
import type { RagRepository } from "../rag/rag.repository";
import { UserRole, UserStatus } from "../users/entities/user.entity";
import type { AiAnswersRepository } from "./ai-answers.repository";
import { AiAnswersService } from "./ai-answers.service";
import { AiGenerationProvider } from "./ai-generation.provider";
import { guardedRoute } from "./conversation-routing";
import { asksAboutRealtimeTrip, realtimeTripAnswer } from "./realtime-trip-answer";
import type { RealtimeTripContextService } from "./realtime-trip-context.service";
import { type RealtimeTripContext, sanitizeRealtimeContext } from "./realtime-trip-context.types";
import type { VerifiedAnswerCache } from "./verified-answer-cache";

const actor: AuthenticatedUser = {
	userId: "00000000-0000-4000-8000-000000000099",
	status: UserStatus.ACTIVE,
	roles: [UserRole.CAMPER],
	email: "camper@ctms.local",
};

const activeRealtimeFixture: Extract<RealtimeTripContext, { status: "ACTIVE" }> = {
	status: "ACTIVE",
	fetchedAt: "2026-12-22T05:00:00.000Z",
	trip: {
		id: "00000000-0000-4000-8000-000000000010",
		routeId: "00000000-0000-4000-8000-000000000020",
		participantRole: "camper",
		title: "Khám phá bán đảo Sơn Trà",
		startsAt: "2026-12-22T00:00:00.000Z",
		endsAt: "2026-12-22T10:00:00.000Z",
		meetingAt: "2026-12-21T23:30:00.000Z",
		hostName: "Nguyễn Minh Anh",
		routeName: "Đỉnh Bàn Cờ",
		lengthMeters: 6500,
		joined: true,
		waypointCount: 3,
		waypoints: [
			{ name: "Cổng rừng Sơn Trà", day: 1, plannedAt: "2026-12-22T00:30:00.000Z" },
			{ name: "Cây Đa Ngàn Năm", day: 1, plannedAt: "2026-12-22T03:00:00.000Z" },
			{ name: "Đỉnh Bàn Cờ", day: 1, plannedAt: "2026-12-22T06:00:00.000Z" },
		],
	},
	weather: {
		freshness: "FRESH",
		observedAt: "2026-12-22T04:00:00.000Z",
		ageMinutes: 60,
		source: "trip_forecast",
		riskLevel: "yellow",
		compositeScore: 1.1,
		rainfallMm: 8.5,
		windKph: 26,
		temperatureC: 24,
		visibilityM: 3500,
		thunderstorm: false,
		forecastFrom: "2026-12-22T00:00:00.000Z",
		forecastTo: "2026-12-22T10:00:00.000Z",
		adviceText: "Có mưa rào nhẹ, nên mang áo mưa.",
	},
	location: {
		freshness: "FRESH",
		observedAt: "2026-12-22T04:55:00.000Z",
		ageMinutes: 5,
		latitude: 16.12151,
		longitude: 108.27314,
		accuracyMeters: 12,
		altitudeMeters: 420,
		batteryLevel: 76,
		routeStatus: "ON_ROUTE",
		distanceToRouteMeters: 6,
		safetyEventAt: "2026-12-22T04:50:00.000Z",
	},
	checkpoints: {
		freshness: "FRESH",
		observedAt: "2026-12-22T01:05:00.000Z",
		totalCheckpoints: 3,
		completedCount: 1,
		completedCheckpoints: [
			{
				name: "Cổng rừng Sơn Trà",
				type: "start",
				arrivedAt: "2026-12-22T01:05:00.000Z",
				source: "porter_confirmed",
			},
		],
		lastCompletedCheckpoint: {
			name: "Cổng rừng Sơn Trà",
			type: "start",
			arrivedAt: "2026-12-22T01:05:00.000Z",
			source: "porter_confirmed",
		},
		nextCheckpoint: {
			name: "Cây Đa Ngàn Năm",
			type: "rest",
			nearbyWaterOrShelter: true,
			instructions: "Nghỉ uống nước",
		},
	},
	alerts: {
		freshness: "FRESH",
		checkedAt: "2026-12-22T05:00:00.000Z",
		activeCount: 2,
		broadcasts: [
			{
				alertType: "severe_weather",
				content: "Gió mạnh gần đỉnh, cả đoàn giữ đội hình.",
				createdAt: "2026-12-22T04:30:00.000Z",
			},
		],
		openIncidents: [],
		activeSos: [],
		dangerZones: [
			{
				hazardType: "landslide",
				severity: "HIGH",
				description: "Khu vực taluy có nguy cơ trượt lở.",
				updatedAt: "2026-12-21T12:00:00.000Z",
			},
		],
	},
};

describe("asksAboutRealtimeTrip", () => {
	it.each([
		"Thời tiết chuyến này hôm nay thế nào?",
		"Vị trí hiện tại của tôi ở đâu?",
		"Tôi có đang lệch tuyến không?",
		"Điểm checkpoint tiếp theo là gì?",
		"Chuyến này có cảnh báo gì không?",
		"What is the weather forecast for my trip?",
		"Where am I right now?",
		"Any active alerts on this route?",
	])("recognizes operational realtime question: %s", (question) => {
		expect(asksAboutRealtimeTrip(question)).toBe(true);
	});

	it.each([
		"Bị rắn cắn trên chuyến này sơ cứu thế nào?",
		"Chảy máu nhiều khi leo núi phải làm sao?",
		"Cách lọc nước suối khi đi rừng?",
		"How to treat hypothermia on a trek?",
	])("does not hijack survival/first-aid questions: %s", (question) => {
		expect(asksAboutRealtimeTrip(question)).toBe(false);
	});
});

describe("realtimeTripAnswer", () => {
	it("discloses limitations when user has NONE or AMBIGUOUS ongoing trips", () => {
		expect(
			realtimeTripAnswer(
				{ status: "NONE", fetchedAt: activeRealtimeFixture.fetchedAt },
				"vi",
				"Thời tiết sao?"
			)
		).toContain("chưa tìm thấy chuyến đang diễn ra");
		expect(
			realtimeTripAnswer(
				{ status: "AMBIGUOUS", fetchedAt: activeRealtimeFixture.fetchedAt },
				"vi",
				"Vị trí hiện tại?"
			)
		).toContain("nhiều chuyến cùng diễn ra");

		expect(asksAboutRealtimeTrip("tôi đang có nhiều chuyến tham gia tên gì")).toBe(true);
		expect(asksAboutRealtimeTrip("những chuyến đang on going")).toBe(true);
		expect(asksAboutRealtimeTrip("đưa ra những chuyến tôi đang on going hiện tại")).toBe(true);

		const listed = realtimeTripAnswer(
			{
				status: "AMBIGUOUS",
				fetchedAt: activeRealtimeFixture.fetchedAt,
				candidateTrips: [
					{
						id: "trip-1",
						title: "Trekking Sơn Trà – Hành trình ven biển",
						routeName: "Hải Vân Pass - Nam Hải Vân Trail",
					},
					{
						id: "trip-2",
						title: "Ngắm biển từ đỉnh Bàn Cờ",
						routeName: "Bán Đảo Sơn Trà Discovery",
					},
				],
			},
			"vi",
			"những chuyến đang on going"
		);
		expect(listed).toContain("Trekking Sơn Trà – Hành trình ven biển");
		expect(listed).toContain("Ngắm biển từ đỉnh Bàn Cờ");

		expect(asksAboutRealtimeTrip("cảnh báo sạt lở đất làm sao tránh")).toBe(false);
		expect(guardedRoute("bị bỏng nước sôi làm sao?", "UNCERTAIN")).toBe("SURVIVAL");
		expect(guardedRoute("bị ong đốt sưng phù", "UNCERTAIN")).toBe("SURVIVAL");
	});

	it("answers weather, location, checkpoints, and alerts with Vietnam timestamps (UTC+7)", () => {
		const weatherReply = realtimeTripAnswer(
			activeRealtimeFixture,
			"vi",
			"Thời tiết chuyến này sao?"
		);
		expect(weatherReply).toContain("Vàng");
		expect(weatherReply).toContain("24°C");
		expect(weatherReply).toContain("8.5 mm");
		expect(weatherReply).toContain("11:00"); // 04:00Z -> 11:00 UTC+7

		const locationReply = realtimeTripAnswer(
			activeRealtimeFixture,
			"vi",
			"Vị trí hiện tại của tôi?"
		);
		expect(locationReply).toContain("16.12151, 108.27314");
		expect(locationReply).toContain("Đang đi đúng tuyến");
		expect(locationReply).toContain("11:55"); // 04:55Z -> 11:55 UTC+7

		const checkpointReply = realtimeTripAnswer(
			activeRealtimeFixture,
			"vi",
			"Điểm checkpoint tiếp theo là gì?"
		);
		expect(checkpointReply).toContain("1/3 checkpoint");
		expect(checkpointReply).toContain("Cổng rừng Sơn Trà");
		expect(checkpointReply).toContain("Cây Đa Ngàn Năm");
		expect(checkpointReply).toContain("nguồn nước/trú ẩn");

		const alertsReply = realtimeTripAnswer(
			activeRealtimeFixture,
			"vi",
			"Chuyến này có cảnh báo gì không?"
		);
		expect(alertsReply).toContain("12:00"); // 05:00Z -> 12:00 UTC+7
		expect(alertsReply).toContain("Gió mạnh gần đỉnh");
		expect(alertsReply).toContain("trượt lở");
	});

	it("explicitly warns when weather or GPS data is STALE and flags OFF_ROUTE", () => {
		const staleContext: Extract<RealtimeTripContext, { status: "ACTIVE" }> = {
			...activeRealtimeFixture,
			weather: { ...activeRealtimeFixture.weather, freshness: "STALE", ageMinutes: 420 },
			location: {
				...activeRealtimeFixture.location,
				freshness: "STALE",
				ageMinutes: 35,
				routeStatus: "OFF_ROUTE",
				distanceToRouteMeters: 85,
			},
		};

		const weatherReply = realtimeTripAnswer(staleContext, "vi", "Dự báo thời tiết?");
		expect(weatherReply).toContain("đã cũ");
		expect(weatherReply).toContain("7 giờ trước");

		const locationReply = realtimeTripAnswer(staleContext, "vi", "Tôi có đang lệch tuyến không?");
		expect(locationReply).toContain("LỆCH TUYẾN");
		expect(locationReply).toContain("85 m");
		expect(locationReply).toContain("đã cũ");
		expect(locationReply).toContain("35 phút trước");
	});

	it("states clear limitations without guessing when slices are MISSING or UNAVAILABLE", () => {
		const degraded: Extract<RealtimeTripContext, { status: "ACTIVE" }> = {
			...activeRealtimeFixture,
			weather: { ...activeRealtimeFixture.weather, freshness: "MISSING" },
			location: { ...activeRealtimeFixture.location, freshness: "UNAVAILABLE" },
			checkpoints: { ...activeRealtimeFixture.checkpoints, freshness: "UNAVAILABLE" },
			alerts: { ...activeRealtimeFixture.alerts, freshness: "UNAVAILABLE" },
		};

		expect(realtimeTripAnswer(degraded, "vi", "Thời tiết hôm nay?")).toContain("không suy đoán");
		expect(realtimeTripAnswer(degraded, "vi", "Vị trí GPS?")).toContain("không suy đoán");
		expect(realtimeTripAnswer(degraded, "vi", "Điểm tiếp theo?")).toContain("không suy đoán");
		expect(realtimeTripAnswer(degraded, "vi", "Có cảnh báo gì không?")).toContain("không suy đoán");
	});
});

describe("AiAnswersService realtime integration", () => {
	function createService(realtimeContext: RealtimeTripContext) {
		const repo = {
			findByRequest: jest.fn().mockResolvedValue(undefined),
			findChatTurn: jest.fn().mockResolvedValue(undefined),
			acquire: jest.fn().mockResolvedValue("lease-1"),
			release: jest.fn().mockResolvedValue(undefined),
			chatHistory: jest.fn().mockResolvedValue([]),
			saveGeneralTurn: jest.fn().mockResolvedValue(undefined),
		} as unknown as AiAnswersRepository;
		const rag = {
			conversationRoute: jest.fn().mockResolvedValue("GENERAL"),
			retrieve: jest.fn(),
		} as unknown as RagRetrievalService;
		const evidence = {} as unknown as RagRepository;
		const provider = {
			generateGeneral: jest.fn().mockResolvedValue("Chuyến Sơn Trà hiện đang diễn ra thuận lợi."),
		} as unknown as AiGenerationProvider;
		const cache = {
			key: jest.fn(),
			read: jest.fn(),
			coalesce: jest.fn(),
			remember: jest.fn(),
		} as unknown as VerifiedAnswerCache;
		const realtimeTrips = {
			resolve: jest.fn().mockResolvedValue(realtimeContext),
		} as unknown as RealtimeTripContextService;
		const config = new ConfigService({
			AI_CHAT_V2_ENABLED: "true",
			AI_CHAT_CONTEXT_ENABLED: "true",
			AI_CHAT_GENERAL_ENABLED: "true",
		});

		const service = new AiAnswersService(
			rag,
			evidence,
			provider,
			repo,
			undefined,
			config,
			cache,
			undefined,
			undefined,
			realtimeTrips
		);
		return { service, repo, provider, cache, realtimeTrips };
	}

	it("returns realtime location answer, redacts coordinates in stored chat history, and skips verified cache", async () => {
		const { service, repo, cache, realtimeTrips } = createService(activeRealtimeFixture);

		const response = await service.ask(
			actor,
			{
				requestId: "11111111-1111-4111-8111-111111111111",
				question: "Vị trí hiện tại của tôi ở đâu?",
				locale: "vi",
			},
			undefined,
			{}
		);

		expect(realtimeTrips.resolve).toHaveBeenCalledWith(actor.userId);
		expect(response.status).toBe("CONVERSATION");
		if (response.status === "CONVERSATION") {
			expect(response.answer).toContain("16.12151, 108.27314");
		}
		expect(cache.read).not.toHaveBeenCalled();
		// Stored history redacts raw GPS coordinates
		const savedTurn = (repo.saveGeneralTurn as jest.Mock).mock.calls[0][3];
		expect(savedTurn.general_answer).toContain("[redacted]");
		expect(savedTurn.general_answer).not.toContain("16.12151, 108.27314");
	});

	it("keeps emergency triage ahead of realtime trip facts", async () => {
		const { service, realtimeTrips } = createService(activeRealtimeFixture);

		const response = await service.ask(
			actor,
			{
				requestId: "22222222-2222-4222-8222-222222222222",
				question: "Bạn tôi bất tỉnh không thở được, vị trí hiện tại ở đâu?",
				locale: "vi",
			},
			undefined,
			{}
		);

		expect(response.status).toBe("SAFETY_ASSESSMENT");
		expect(realtimeTrips.resolve).not.toHaveBeenCalled();
	});

	it("forwards sanitized realtimeContext (without UUIDs) to provider on general trip conversation", async () => {
		const { service, provider } = createService(activeRealtimeFixture);

		const response = await service.ask(
			actor,
			{
				requestId: "33333333-3333-4333-8333-333333333333",
				question: "Tình hình chuyến này nhìn chung có ổn không?",
				locale: "vi",
			},
			undefined,
			{}
		);

		expect(response.status).toBe("CONVERSATION");
		const providerArgs = (provider.generateGeneral as jest.Mock).mock.calls[0];
		const passedRealtime = providerArgs[7];
		expect(passedRealtime).toEqual(sanitizeRealtimeContext(activeRealtimeFixture));
		expect(JSON.stringify(passedRealtime)).not.toContain(activeRealtimeFixture.trip.id);
		expect(JSON.stringify(passedRealtime)).not.toContain(activeRealtimeFixture.trip.routeId);
	});

	it("replays identical requestId cleanly even when fetchedAt advances without underlying fact changes", async () => {
		const { service, repo, realtimeTrips } = createService(activeRealtimeFixture);
		const requestId = "44444444-4444-4444-8444-444444444444";

		await service.ask(
			actor,
			{ requestId, question: "Thời tiết chuyến này thế nào?", locale: "vi" },
			undefined,
			{}
		);
		const savedTurn = (repo.saveGeneralTurn as jest.Mock).mock.calls[0][3];

		// Simulate retry 5 seconds later: fetchedAt changed, underlying weather/GPS unchanged
		(realtimeTrips.resolve as jest.Mock).mockResolvedValueOnce({
			...activeRealtimeFixture,
			fetchedAt: "2026-12-22T05:00:05.000Z",
			alerts: { ...activeRealtimeFixture.alerts, checkedAt: "2026-12-22T05:00:05.000Z" },
		});
		(repo.findChatTurn as jest.Mock).mockResolvedValueOnce(savedTurn);

		const replayed = await service.ask(
			actor,
			{ requestId, question: "Thời tiết chuyến này thế nào?", locale: "vi" },
			undefined,
			{}
		);
		expect(replayed.status).toBe("CONVERSATION");
	});

	it("serializes realtimeContext inside AiGenerationProvider.generateGeneral payload", async () => {
		const adapter = new AiGenerationProvider(
			new ConfigService({ AI_SURVIVAL_SERVICE_TOKEN: "fixture-token" })
		);
		const fetchSpy = jest
			.spyOn(globalThis, "fetch")
			.mockResolvedValue(
				new Response(JSON.stringify({ status: "CONVERSATION", answer: "Thời tiết hiện mức Vàng." }))
			);
		try {
			const sanitized = sanitizeRealtimeContext(activeRealtimeFixture);
			await adapter.generateGeneral(
				"Chuyến này ổn không?",
				"vi",
				[],
				new AbortController().signal,
				1000,
				false,
				undefined,
				sanitized
			);
			const body = JSON.parse(fetchSpy.mock.calls[0][1]?.body as string);
			expect(body.realtimeContext).toEqual(sanitized);
		} finally {
			fetchSpy.mockRestore();
		}
	});

	it("answers pre-departure check-in questions for upcoming trips within the 24h window", () => {
		const upcomingFixture: Extract<RealtimeTripContext, { status: "ACTIVE" }> = {
			...activeRealtimeFixture,
			trip: {
				...activeRealtimeFixture.trip,
				tripPhase: "upcoming_checkin",
				joined: false,
			},
		};
		expect(asksAboutRealtimeTrip("Tôi đã check-in chuyến này chưa? Giờ tập trung mấy giờ?")).toBe(
			true
		);
		const reply = realtimeTripAnswer(
			upcomingFixture,
			"vi",
			"Tôi đã check-in chuyến này chưa? Giờ tập trung mấy giờ?"
		);
		expect(reply).toContain("Chuyến sắp khởi hành");
		expect(reply).toContain("Đã đăng ký");
		expect(reply).toContain("Giờ tập trung:");
		expect(reply).toContain("không thể tự bấm check-in thay bạn");
	});

	it("includes nextCheckpoint instructions and straight-line distance estimate when GPS & checkpoint coordinates exist", () => {
		const nextCp = activeRealtimeFixture.checkpoints.nextCheckpoint;
		if (!nextCp) throw new Error("Expected nextCheckpoint in fixture");
		const withCoords: Extract<RealtimeTripContext, { status: "ACTIVE" }> = {
			...activeRealtimeFixture,
			checkpoints: {
				...activeRealtimeFixture.checkpoints,
				nextCheckpoint: {
					...nextCp,
					latitude: 16.126,
					longitude: 108.278,
				},
			},
		};
		const reply = realtimeTripAnswer(withCoords, "vi", "Điểm checkpoint tiếp theo là gì?");
		expect(reply).toContain("Cây Đa Ngàn Năm");
		expect(reply).toContain("Hướng dẫn tại điểm tiếp theo: Nghỉ uống nước");
		expect(reply).toContain("Khoảng cách tới điểm tiếp theo:");
		expect(reply).toContain("ước tính đường chim bay");
	});

	it("routes operational landslide status on the current route to realtime alerts, but leaves hazard education to RAG", () => {
		expect(asksAboutRealtimeTrip("Tuyến này hôm nay có bị sạt lở hay lũ quét không?")).toBe(true);
		expect(asksAboutRealtimeTrip("Dấu hiệu nhận biết và cách phòng tránh sạt lở đất là gì?")).toBe(
			false
		);
		expect(asksAboutRealtimeTrip("Cách xử lý khi gặp lũ quét trong rừng?")).toBe(false);

		const alertReply = realtimeTripAnswer(
			activeRealtimeFixture,
			"vi",
			"Tuyến này hôm nay có bị sạt lở không?"
		);
		expect(alertReply).toContain("Vùng nguy hiểm đã xác minh");
		expect(alertReply).toContain("trượt lở");
	});
});
