import { ConfigService } from "@nestjs/config";
import type { DataSource } from "typeorm";
import {
	type ActiveTrip,
	ActiveTripContextSource,
	activeTripAnswer,
	asksAboutActiveTrip,
	tripGenerationContext,
} from "./active-trip-context";
import { AiGenerationProvider } from "./ai-generation.provider";

const activeTripFixture: ActiveTrip = {
	id: "00000000-0000-4000-8000-000000000001",
	title: "Khám phá bán đảo Sơn Trà",
	startsAt: "2026-12-07T00:00:00.000Z",
	endsAt: "2026-12-07T10:00:00.000Z",
	meetingAt: "2026-12-06T23:30:00.000Z",
	hostName: "Nguyễn Minh Anh",
	routeName: "Đỉnh Bàn Cờ",
	lengthMeters: 6500,
	joined: true,
	waypointCount: 2,
	waypoints: [
		{ name: "Bãi gửi xe Sơn Trà", day: 1, plannedAt: "2026-12-07T00:00:00.000Z" },
		{ name: "Đỉnh Bàn Cờ", day: 1, plannedAt: null },
	],
};

it.each([
	[[], "NONE"],
	[[activeTripFixture], "ACTIVE"],
	[
		[
			{ ...activeTripFixture, joined: false },
			{ ...activeTripFixture, joined: false },
		],
		"AMBIGUOUS",
	],
	[[activeTripFixture, { ...activeTripFixture, joined: false }], "ACTIVE"],
	[[activeTripFixture, activeTripFixture], "AMBIGUOUS"],
] as const)("selects only a unique current participation (%s)", async (rows, status) => {
	const query = jest.fn().mockResolvedValue(rows);
	const source = new ActiveTripContextSource({ query } as unknown as DataSource);
	expect((await source.resolve("account")).status).toBe(status);
	expect(query.mock.calls[0][1]).toEqual(["account"]);
});

it("projects only readable facts into generation, without UUIDs or tracking permissions", () => {
	const context = tripGenerationContext({ status: "ACTIVE", trip: activeTripFixture });
	expect(JSON.stringify(context)).not.toContain(activeTripFixture.id);
	expect(JSON.stringify(context)).not.toContain("joined");
	expect(JSON.stringify(context)).toContain("Sơn Trà");

	expect(
		tripGenerationContext({
			status: "AMBIGUOUS",
			candidateTrips: [{ id: "trip-1", title: "Sơn Trà", routeName: "Hải Vân" }],
		})
	).toEqual({ status: "AMBIGUOUS" });
});

it("sends the current context through the authenticated generation adapter", async () => {
	const context = tripGenerationContext({ status: "ACTIVE", trip: activeTripFixture });
	const adapter = new AiGenerationProvider(
		new ConfigService({ AI_SURVIVAL_SERVICE_TOKEN: "fixture-token" })
	);
	const fetch = jest.spyOn(globalThis, "fetch").mockResolvedValue(
		new Response(
			JSON.stringify({
				status: "CONVERSATION",
				answer: "Mình đang hỗ trợ chuyến Sơn Trà.",
			})
		)
	);
	try {
		await adapter.generateGeneral(
			"Chuyến này thế nào?",
			"vi",
			[],
			new AbortController().signal,
			1000,
			false,
			context
		);
		const payload = JSON.parse(fetch.mock.calls[0][1]?.body as string);
		expect(payload.tripContext).toEqual(context);
		expect(JSON.stringify(payload)).not.toContain(activeTripFixture.id);
	} finally {
		fetch.mockRestore();
	}
});

it.each([
	"Tôi đang đi chuyến nào?",
	"chuyen nay may gio ket thuc",
	"Lịch trình hôm nay?",
	"Có bao nhiêu checkpoint?",
	"What is my current trip?",
])("recognizes a trip question: %s", (question) =>
	expect(asksAboutActiveTrip(question)).toBe(true)
);

it("answers from current facts and distinguishes itinerary from live progress", () => {
	const context = { status: "ACTIVE" as const, trip: activeTripFixture };
	expect(activeTripAnswer(context, "vi", "Tôi đang đi chuyến nào?")).toContain("Sơn Trà");
	expect(activeTripAnswer(context, "vi", "Chuyến này mấy giờ kết thúc?")).toContain("17:00");
	expect(activeTripAnswer(context, "vi", "Có bao nhiêu điểm dừng?")).toContain("2 điểm");
	expect(activeTripAnswer(context, "vi", "Điểm tiếp theo ở đâu?")).toContain(
		"chưa có dữ liệu tiến độ"
	);
	expect(activeTripAnswer(context, "vi", "Chuyến này bao gồm bữa ăn không?")).toBeUndefined();
});
