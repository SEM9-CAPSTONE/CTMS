import type { DataSource } from "typeorm";
import { SafetyEventType } from "../safety-events/safety-events.enums";
import { tripGenerationContext } from "./active-trip-context";
import { RealtimeTripContextService } from "./realtime-trip-context.service";
import {
	type AuthorizedActiveTrip,
	LOCATION_STALE_MS,
	WEATHER_STALE_MS,
	classifyFreshness,
	sanitizeRealtimeContext,
} from "./realtime-trip-context.types";

const NOW = new Date("2026-12-22T05:00:00.000Z");

const baseTrip: AuthorizedActiveTrip = {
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
};

function createQueryRouter(handlers: Record<string, (sql: string, params: unknown[]) => unknown>) {
	return jest.fn(async (sql: string, params: unknown[] = []) => {
		for (const [marker, handler] of Object.entries(handlers)) {
			if (sql.includes(marker)) {
				return handler(sql, params);
			}
		}
		return [];
	});
}

describe("classifyFreshness", () => {
	it("returns MISSING for null, undefined, or invalid dates", () => {
		expect(classifyFreshness(null, NOW.getTime(), LOCATION_STALE_MS)).toEqual({
			freshness: "MISSING",
			observedAt: null,
			ageMinutes: null,
		});
		expect(classifyFreshness("not-a-date", NOW.getTime(), LOCATION_STALE_MS)).toEqual({
			freshness: "MISSING",
			observedAt: null,
			ageMinutes: null,
		});
	});

	it("returns FRESH at exact threshold boundary and STALE 1ms past threshold", () => {
		const atBoundary = new Date(NOW.getTime() - LOCATION_STALE_MS);
		expect(classifyFreshness(atBoundary, NOW.getTime(), LOCATION_STALE_MS)).toEqual({
			freshness: "FRESH",
			observedAt: atBoundary.toISOString(),
			ageMinutes: 15,
		});

		const pastBoundary = new Date(NOW.getTime() - LOCATION_STALE_MS - 1);
		expect(classifyFreshness(pastBoundary, NOW.getTime(), LOCATION_STALE_MS)).toEqual({
			freshness: "STALE",
			observedAt: pastBoundary.toISOString(),
			ageMinutes: 15,
		});
	});

	it("clamps slight future clock skew to age 0 and FRESH", () => {
		const slightlyFuture = new Date(NOW.getTime() + 5_000);
		expect(classifyFreshness(slightlyFuture, NOW.getTime(), WEATHER_STALE_MS)).toEqual({
			freshness: "FRESH",
			observedAt: slightlyFuture.toISOString(),
			ageMinutes: 0,
		});
	});
});

describe("RealtimeTripContextService", () => {
	describe("authorization and ambiguity gating", () => {
		it("returns NONE and issues zero realtime queries when caller has no ongoing or upcoming check-in trip", async () => {
			const query = jest.fn().mockResolvedValue([]);
			const service = new RealtimeTripContextService({ query } as unknown as DataSource);

			const result = await service.resolve("outsider-user-id", { now: NOW });

			expect(result).toEqual({ status: "NONE", fetchedAt: NOW.toISOString() });
			expect(query).toHaveBeenCalledTimes(2);
			expect(query.mock.calls[0][1]).toEqual(["outsider-user-id"]);
			expect(query.mock.calls[1][1]?.[0]).toEqual("outsider-user-id");
			for (const [sql] of query.mock.calls) {
				expect(String(sql)).not.toContain("gps_logs");
				expect(String(sql)).not.toContain("trip_weather_forecasts");
				expect(String(sql)).not.toContain("emergency_broadcasts");
			}
		});

		it("returns AMBIGUOUS with candidateTrips and issues zero realtime queries when caller has multiple active trips", async () => {
			const secondTrip = {
				...baseTrip,
				id: "trip-2",
				title: "Ngắm biển từ đỉnh Bàn Cờ",
				routeName: "Bán Đảo Sơn Trà Discovery",
			};
			const query = jest.fn().mockResolvedValue([baseTrip, secondTrip]);
			const service = new RealtimeTripContextService({ query } as unknown as DataSource);

			const result = await service.resolve("camper-1", { now: NOW });

			expect(result).toEqual({
				status: "AMBIGUOUS",
				fetchedAt: NOW.toISOString(),
				candidateTrips: [
					{ id: baseTrip.id, title: baseTrip.title, routeName: baseTrip.routeName },
					{ id: secondTrip.id, title: secondTrip.title, routeName: secondTrip.routeName },
				],
			});
			expect(query).toHaveBeenCalledTimes(1);
		});

		it("resolves a unique ongoing trip when selectionHint names one candidate trip", async () => {
			const secondTrip = {
				...baseTrip,
				id: "trip-2",
				routeId: "route-2",
				title: "Trekking Sơn Trà – Hành trình ven biển",
				routeName: "Hải Vân Pass - Nam Hải Vân Trail",
			};
			const query = createQueryRouter({
				"WITH candidates AS": () => [baseTrip, secondTrip],
				"FROM trip_weather_forecasts": () => [],
				"FROM weather_risk_assessments": () => [],
				"FROM gps_logs": () => [],
				"FROM safety_events": () => [],
				"FROM checkpoints": () => [],
				"FROM emergency_broadcasts": () => [],
				"FROM trip_incidents": () => [],
				"FROM sos_alerts": () => [],
				"FROM verified_zones": () => [],
			});
			const service = new RealtimeTripContextService({ query } as unknown as DataSource);

			const result = await service.resolveSelectedTrip(
				"camper-1",
				"chuyến Hải Vân thời tiết thế nào?",
				{ now: NOW }
			);

			expect(result.status).toBe("ACTIVE");
			if (result.status === "ACTIVE") {
				expect(result.trip.id).toBe("trip-2");
				expect(result.trip.title).toBe(secondTrip.title);
			}
		});

		it("prefers exact title segment match even when routeName of another trip shares words", async () => {
			const sonTraTrip = {
				...baseTrip,
				id: "trip-son-tra",
				routeId: "route-hai-van",
				title: "Trekking Sơn Trà – Hành trình ven biển",
				routeName: "Hải Vân Pass - Nam Hải Vân Trail",
			};
			const banCoTrip = {
				...baseTrip,
				id: "trip-ban-co",
				routeId: "route-son-tra",
				title: "Ngắm biển từ đỉnh Bàn Cờ",
				routeName: "Bán Đảo Sơn Trà Discovery",
			};
			const query = createQueryRouter({
				"WITH candidates AS": () => [sonTraTrip, banCoTrip],
				"FROM trip_weather_forecasts": () => [],
				"FROM weather_risk_assessments": () => [],
				"FROM gps_logs": () => [],
				"FROM safety_events": () => [],
				"FROM checkpoints": () => [],
				"FROM emergency_broadcasts": () => [],
				"FROM trip_incidents": () => [],
				"FROM sos_alerts": () => [],
				"FROM verified_zones": () => [],
			});
			const service = new RealtimeTripContextService({ query } as unknown as DataSource);

			const result = await service.resolveSelectedTrip(
				"camper-1",
				"tôi muốn hỏi chuyến trekking sơn trà, chuyến này có bao nhiêu checkpoint",
				{ now: NOW }
			);

			expect(result.status).toBe("ACTIVE");
			if (result.status === "ACTIVE") {
				expect(result.trip.id).toBe("trip-son-tra");
			}
		});

		it("enforces camper-only scoping on GPS, SOS, broadcasts, and checkpoint visits", async () => {
			const query = createQueryRouter({
				"WITH candidates AS": () => [baseTrip],
				"FROM trip_weather_forecasts": () => [
					{
						riskLevel: "yellow",
						compositeScore: 1.1,
						worstReading: {
							rainfallMm: 8.5,
							windKph: 26,
							temperatureC: 24,
							visibilityM: 3500,
							thunderstorm: false,
						},
						forecastFrom: "2026-12-22T00:00:00.000Z",
						forecastTo: "2026-12-22T10:00:00.000Z",
						checkedAt: "2026-12-22T04:00:00.000Z",
						adviceText: "Có mưa rào nhẹ, mang áo mưa.",
					},
				],
				"FROM gps_logs": () => [
					{
						latitude: 16.1215,
						longitude: 108.2731,
						accuracyMeters: 12,
						altitudeMeters: 420,
						batteryLevel: 76,
						eventTime: "2026-12-22T04:55:00.000Z",
					},
				],
				"FROM safety_events": () => [
					{
						eventType: SafetyEventType.ON_ROUTE_RECOVERED,
						eventTime: "2026-12-22T04:50:00.000Z",
						distanceToRouteMeters: 8,
					},
				],
				"FROM checkpoints": () => [
					{
						id: "cp-1",
						name: "Cổng rừng Sơn Trà",
						type: "start",
						instructions: "Tập trung điểm danh",
						nearbyWaterOrShelter: true,
					},
					{
						id: "cp-2",
						name: "Cây Đa Ngàn Năm",
						type: "rest",
						instructions: "Nghỉ uống nước",
						nearbyWaterOrShelter: true,
					},
					{
						id: "cp-3",
						name: "Đỉnh Bàn Cờ",
						type: "finish",
						instructions: "Kết thúc hành trình",
						nearbyWaterOrShelter: false,
					},
				],
				"FROM automatic_checkpoint_visits": () => [
					{
						checkpointId: "cp-1",
						arrivedAt: "2026-12-22T01:00:00.000Z",
						source: "automatic",
					},
				],
				"FROM checkpoint_visits cv": () => [
					{
						checkpointId: "cp-1",
						arrivedAt: "2026-12-22T01:05:00.000Z",
						source: "porter_confirmed",
					},
				],
				"FROM emergency_broadcasts b": () => [
					{
						alertType: "severe_weather",
						content: "Gió mạnh trên đỉnh, cả đoàn giữ đội hình.",
						createdAt: "2026-12-22T04:30:00.000Z",
					},
				],
				"FROM trip_incidents": () => [
					{
						category: "slippery_or_landslide",
						severity: "medium",
						status: "open",
						description: "Đoạn dốc ẩm trơn gần Cây Đa.",
						occurredAt: "2026-12-22T04:15:00.000Z",
					},
				],
				"FROM sos_alerts": () => [
					{
						emergencyType: "injury",
						status: "acknowledged",
						eventTime: "2026-12-22T04:40:00.000Z",
					},
				],
				"FROM verified_zones": () => [
					{
						hazardType: "landslide",
						severity: "HIGH",
						description: "Khu vực taluy có nguy cơ trượt lở sau mưa lớn.",
						updatedAt: "2026-12-21T12:00:00.000Z",
					},
				],
			});

			const service = new RealtimeTripContextService({ query } as unknown as DataSource);
			const result = await service.resolve("camper-1", { now: NOW });

			expect(result.status).toBe("ACTIVE");
			if (result.status !== "ACTIVE") return;

			// Verify strict caller-scoped SQL filters for camper role
			const sqlCalls = query.mock.calls.map(([sql, params]) => ({ sql: String(sql), params }));
			expect(sqlCalls.find((c) => c.sql.includes("FROM gps_logs"))?.params).toEqual([
				baseTrip.id,
				"camper-1",
			]);
			expect(sqlCalls.find((c) => c.sql.includes("FROM safety_events"))?.params).toEqual([
				baseTrip.id,
				"camper-1",
			]);
			expect(
				sqlCalls.find((c) => c.sql.includes("emergency_broadcast_recipients"))?.params
			).toEqual([baseTrip.id, "camper-1"]);
			expect(sqlCalls.find((c) => c.sql.includes("FROM sos_alerts"))?.sql).toContain(
				"sender_id = $2"
			);
			expect(sqlCalls.find((c) => c.sql.includes("FROM sos_alerts"))?.params).toEqual([
				baseTrip.id,
				"camper-1",
			]);
			expect(sqlCalls.find((c) => c.sql.includes("FROM checkpoint_visits"))?.sql).toContain(
				"bm.user_id = $2"
			);

			// Verify aggregated values
			expect(result.weather).toMatchObject({
				freshness: "FRESH",
				source: "trip_forecast",
				riskLevel: "yellow",
				rainfallMm: 8.5,
				windKph: 26,
				ageMinutes: 60,
			});
			expect(result.location).toMatchObject({
				freshness: "FRESH",
				latitude: 16.1215,
				longitude: 108.2731,
				routeStatus: "ON_ROUTE",
				ageMinutes: 5,
			});
			expect(result.checkpoints).toMatchObject({
				freshness: "FRESH",
				totalCheckpoints: 3,
				completedCount: 1,
				lastCompletedCheckpoint: {
					name: "Cổng rừng Sơn Trà",
					source: "porter_confirmed",
					arrivedAt: "2026-12-22T01:05:00.000Z",
				},
				nextCheckpoint: {
					name: "Cây Đa Ngàn Năm",
					type: "rest",
					nearbyWaterOrShelter: true,
				},
			});
			expect(result.alerts).toMatchObject({
				freshness: "FRESH",
				activeCount: 4,
			});
			expect(result.alerts.activeSos[0].scope).toBe("self");
		});

		it("grants host trip-wide broadcast and anonymized trip SOS scope while keeping GPS self-scoped", async () => {
			const query = createQueryRouter({
				"WITH candidates AS": () => [{ ...baseTrip, participantRole: "host", joined: false }],
				"FROM emergency_broadcasts": () => [
					{
						alertType: "route_hazard",
						content: "Tạm dừng trước suối lớn.",
						createdAt: "2026-12-22T04:45:00.000Z",
					},
				],
				"FROM sos_alerts": () => [
					{
						emergencyType: "lost",
						status: "active",
						eventTime: "2026-12-22T04:50:00.000Z",
					},
				],
			});

			const service = new RealtimeTripContextService({ query } as unknown as DataSource);
			const result = await service.resolve("host-1", { now: NOW });

			expect(result.status).toBe("ACTIVE");
			if (result.status !== "ACTIVE") return;

			const sqlCalls = query.mock.calls.map(([sql, params]) => ({ sql: String(sql), params }));
			// Host reads all trip broadcasts without recipient join
			const broadcastQuery = sqlCalls.find((c) => c.sql.includes("FROM emergency_broadcasts"));
			expect(broadcastQuery?.sql).not.toContain("emergency_broadcast_recipients");
			expect(broadcastQuery?.params).toEqual([baseTrip.id]);
			// Host reads anonymized trip SOS alerts
			const sosQuery = sqlCalls.find((c) => c.sql.includes("FROM sos_alerts"));
			expect(sosQuery?.sql).not.toContain("sender_id = $2");
			expect(result.alerts.activeSos[0].scope).toBe("trip");
			// GPS remains self-scoped
			expect(sqlCalls.find((c) => c.sql.includes("FROM gps_logs"))?.params).toEqual([
				baseTrip.id,
				"host-1",
			]);
		});

		it("scopes assigned porter to recipient broadcasts and trip-level checkpoint/SOS progress", async () => {
			const query = createQueryRouter({
				"WITH candidates AS": () => [{ ...baseTrip, participantRole: "porter", joined: false }],
			});
			const service = new RealtimeTripContextService({ query } as unknown as DataSource);

			const result = await service.resolve("porter-1", { now: NOW });

			expect(result.status).toBe("ACTIVE");
			const sqlCalls = query.mock.calls.map(([sql, params]) => ({ sql: String(sql), params }));
			expect(
				sqlCalls.find((c) => c.sql.includes("emergency_broadcast_recipients"))?.params
			).toEqual([baseTrip.id, "porter-1"]);
			expect(sqlCalls.find((c) => c.sql.includes("FROM checkpoint_visits"))?.sql).toContain(
				"GROUP BY checkpoint_id"
			);
			expect(sqlCalls.find((c) => c.sql.includes("FROM sos_alerts"))?.sql).not.toContain(
				"sender_id = $2"
			);
		});
	});

	describe("freshness, staleness, fallback, and graceful degradation", () => {
		it("flags stale GPS (>15 min), stale weather (>6h), OFF_ROUTE status, and falls back to route weather assessment", async () => {
			const query = createQueryRouter({
				"WITH candidates AS": () => [baseTrip],
				"FROM trip_weather_forecasts": () => [],
				"FROM weather_risk_assessments": () => [
					{
						riskLevel: "red",
						compositeScore: 1.8,
						observedAt: "2026-12-21T20:00:00.000Z", // 9 hours old -> STALE
						createdAt: "2026-12-21T20:05:00.000Z",
						rainfallMm: 45,
						windKph: 52,
						temperatureC: 19,
						visibilityM: 600,
						thunderstorm: true,
					},
				],
				"FROM gps_logs": () => [
					{
						latitude: 16.11,
						longitude: 108.28,
						accuracyMeters: 18,
						altitudeMeters: null,
						batteryLevel: 35,
						eventTime: "2026-12-22T04:30:00.000Z", // 30 minutes old -> STALE
					},
				],
				"FROM safety_events": () => [
					{
						eventType: SafetyEventType.OFF_ROUTE,
						eventTime: "2026-12-22T04:29:00.000Z",
						distanceToRouteMeters: 82.4,
					},
				],
			});

			const service = new RealtimeTripContextService({ query } as unknown as DataSource);
			const result = await service.resolve("camper-1", { now: NOW });

			expect(result.status).toBe("ACTIVE");
			if (result.status !== "ACTIVE") return;

			expect(result.weather).toMatchObject({
				freshness: "STALE",
				source: "route_assessment",
				riskLevel: "red",
				thunderstorm: true,
				ageMinutes: 540,
			});
			expect(result.location).toMatchObject({
				freshness: "STALE",
				routeStatus: "OFF_ROUTE",
				distanceToRouteMeters: 82.4,
				ageMinutes: 30,
			});
			expect(result.checkpoints.freshness).toBe("MISSING");
			expect(result.alerts).toMatchObject({ freshness: "FRESH", activeCount: 0 });
		});

		it("degrades only failing or timed-out sources to UNAVAILABLE while keeping other slices FRESH", async () => {
			const query = createQueryRouter({
				"WITH candidates AS": () => [baseTrip],
				"FROM trip_weather_forecasts": () => {
					throw new Error("weather db error");
				},
				"FROM gps_logs": () =>
					new Promise(() => {
						// Intentionally hangs to trigger per-source timeout
					}),
				"FROM checkpoints": () => [
					{
						id: "cp-1",
						name: "Cổng rừng Sơn Trà",
						type: "start",
						instructions: null,
						nearbyWaterOrShelter: false,
					},
				],
			});

			const service = new RealtimeTripContextService({ query } as unknown as DataSource);
			const result = await service.resolve("camper-1", { now: NOW, sourceTimeoutMs: 25 });

			expect(result.status).toBe("ACTIVE");
			if (result.status !== "ACTIVE") return;

			expect(result.weather.freshness).toBe("UNAVAILABLE");
			expect(result.location.freshness).toBe("UNAVAILABLE");
			expect(result.checkpoints).toMatchObject({
				freshness: "FRESH",
				totalCheckpoints: 1,
				completedCount: 0,
				observedAt: null,
				nextCheckpoint: { name: "Cổng rừng Sơn Trà" },
			});
			expect(result.alerts).toMatchObject({ freshness: "FRESH", activeCount: 0 });
		});

		it("reports nextCheckpoint as null when all route checkpoints are completed", async () => {
			const query = createQueryRouter({
				"WITH candidates AS": () => [baseTrip],
				"FROM checkpoints": () => [
					{
						id: "cp-1",
						name: "Điểm xuất phát",
						type: "start",
						instructions: null,
						nearbyWaterOrShelter: true,
					},
				],
				"FROM automatic_checkpoint_visits": () => [
					{
						checkpointId: "cp-1",
						arrivedAt: "2026-12-22T02:00:00.000Z",
						source: "automatic",
					},
				],
			});

			const service = new RealtimeTripContextService({ query } as unknown as DataSource);
			const result = await service.resolve("camper-1", { now: NOW });

			expect(result.status).toBe("ACTIVE");
			if (result.status !== "ACTIVE") return;

			expect(result.checkpoints).toMatchObject({
				freshness: "FRESH",
				totalCheckpoints: 1,
				completedCount: 1,
				nextCheckpoint: null,
				observedAt: "2026-12-22T02:00:00.000Z",
			});
		});
	});

	describe("sanitizeRealtimeContext", () => {
		it("strips internal UUIDs, routeId, joined, and participantRole before generation", async () => {
			const query = createQueryRouter({
				"WITH candidates AS": () => [baseTrip],
			});
			const service = new RealtimeTripContextService({ query } as unknown as DataSource);
			const full = await service.resolve("camper-1", { now: NOW });
			const sanitized = sanitizeRealtimeContext(full);
			const serialized = JSON.stringify(sanitized);

			expect(serialized).not.toContain(baseTrip.id);
			expect(serialized).not.toContain(baseTrip.routeId);
			expect(serialized).not.toContain('"joined"');
			expect(serialized).not.toContain('"participantRole"');
			expect(serialized).toContain("Sơn Trà");
			expect(serialized).toContain(NOW.toISOString());

			if (full.status === "ACTIVE") {
				const genTrip = tripGenerationContext({ status: "ACTIVE", trip: full.trip });
				const genSerialized = JSON.stringify(genTrip);
				expect(genSerialized).not.toContain(baseTrip.id);
				expect(genSerialized).not.toContain(baseTrip.routeId);
				expect(genSerialized).not.toContain('"joined"');
				expect(genSerialized).not.toContain('"participantRole"');
				expect(genSerialized).not.toContain('"tripPhase"');
			}
			expect(serialized).not.toContain('"tripPhase"');
		});

		it("resolves an authorized published trip within the 24h check-in window when no ongoing trip exists", async () => {
			const query = createQueryRouter({
				"WITH candidates AS": () => [],
				"WITH upcoming_checkin_candidates AS": () => [
					{
						...baseTrip,
						joined: false,
						meetingAt: "2026-12-22T08:00:00.000Z",
						startsAt: "2026-12-22T09:00:00.000Z",
					},
				],
				"FROM checkpoints": () => [
					{
						id: "cp-1",
						name: "Cổng rừng Sơn Trà",
						type: "start",
						instructions: "Kiểm tra nước và giày trước khi xuất phát",
						nearbyWaterOrShelter: true,
						latitude: 16.125,
						longitude: 108.278,
					},
				],
			});

			const service = new RealtimeTripContextService({ query } as unknown as DataSource);
			const result = await service.resolve("camper-1", { now: NOW });

			expect(result.status).toBe("ACTIVE");
			if (result.status !== "ACTIVE") return;

			expect(result.trip.tripPhase).toBe("upcoming_checkin");
			expect(result.checkpoints.nextCheckpoint).toMatchObject({
				name: "Cổng rừng Sơn Trà",
				instructions: "Kiểm tra nước và giày trước khi xuất phát",
				latitude: 16.125,
				longitude: 108.278,
			});

			const sanitized = sanitizeRealtimeContext(result);
			const serialized = JSON.stringify(sanitized);
			expect(serialized).not.toContain('"tripPhase"');
			expect(serialized).not.toContain('"latitude":16.125');
			expect(serialized).not.toContain('"longitude":108.278');
		});
	});
});
