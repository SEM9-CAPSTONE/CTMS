import { randomUUID } from "node:crypto";
import { type INestApplication, ValidationPipe } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { DataSource } from "typeorm";
import { AppModule } from "../src/modules/app.module";
import { InAppNotificationsService } from "../src/modules/in-app-notifications/in-app-notifications.service";
import { EventsGateway } from "../src/modules/realtime/events.gateway";
import { readReviewReputations } from "../src/modules/review-reputation/review-reputation";
import { ScheduleProgressRepository } from "../src/modules/schedule-progress/schedule-progress.repository";
import { validationExceptionFactory } from "../src/shared/pipes/validation-exception-factory";
import { assertSafeTestDatabase } from "./support/assert-safe-test-database";

/** BR-500: an injured member stops while the group continues. */
describe("Camper is injured and cannot continue (HTTP and real PostgreSQL)", () => {
	let app: INestApplication;
	let db: DataSource;
	let jwt: JwtService;
	const hostId = randomUUID();
	const porterId = randomUUID();
	const outsiderId = randomUUID();
	const camperId = randomUUID();
	const secondCamperId = randomUUID();
	const routeId = randomUUID();
	const firstCheckpoint = randomUUID();
	const secondCheckpoint = randomUUID();
	let tripId: string;
	let bookingId: string;
	let injured: string;
	let other: string;

	function call(method: "get" | "post", path: string, body: object = {}, id = porterId) {
		const role = id === hostId ? "host" : id === camperId ? "camper" : "porter";
		const req = request(app.getHttpServer())
			[method](`/api/trips/${tripId}/${path}`)
			.set("Authorization", `Bearer ${jwt.sign({ sub: id, roles: [role], status: "active" })}`);
		return method === "get" ? req : req.send(body);
	}
	const post = (path: string, body: object = {}, id = porterId) => call("post", path, body, id);

	/** Both reviews open when the Trip ends and the Booking completes. */
	function asCamper(method: "get" | "post", path: string, body: object = {}) {
		const token = jwt.sign({ sub: camperId, roles: ["camper"], status: "active" });
		const req = request(app.getHttpServer())
			[method](`/api/bookings/${bookingId}/${path}`)
			.set("Authorization", `Bearer ${token}`);
		return method === "get" ? req : req.send(body);
	}

	async function incident(over: object = {}): Promise<string> {
		const id = randomUUID();
		await post("incidents", {
			id,
			category: "injury",
			severity: "high",
			description: "Trật cổ chân khi xuống dốc, không thể tự đi tiếp",
			occurredAt: new Date(Date.now() - 1000).toISOString(),
			memberId: injured,
			...over,
		}).expect(200);
		return id;
	}
	async function stopJourney(over: object = {}): Promise<string> {
		const result = await post("journey-stops", {
			id: randomUUID(),
			incidentId: await incident(),
			...over,
		}).expect(200);
		return result.body.id;
	}
	const handover = (stopId: string, over: object = {}, id = porterId) =>
		post(
			`journey-stops/${stopId}/handover`,
			{ receiverType: "medical", receiverName: "Trạm y tế phường Thọ Quang", ...over },
			id
		);
	const arrive = (checkpointId: string, over: object = {}) =>
		post(`checkpoints/${checkpointId}/arrival`, over).expect(201);
	const safe = (...ids: string[]) => ({
		members: ids.map((memberId) => ({ memberId, outcome: "safe" })),
	});
	const visitedBy = async (memberId: string): Promise<string[]> =>
		(
			await db.query("SELECT checkpoint_id FROM checkpoint_visits WHERE member_id = $1", [memberId])
		).map((row: { checkpoint_id: string }) => row.checkpoint_id);
	const audits = (action: string): Promise<unknown[]> =>
		db.query(`SELECT 1 FROM audit_logs WHERE action = $1 AND "after"->>'tripId' = $2`, [
			action,
			tripId,
		]);
	async function memberRow(id: string): Promise<{ member_status: string; left_at: Date | null }> {
		const [row] = await db.query(
			"SELECT member_status, left_at FROM booking_members WHERE id = $1",
			[id]
		);
		return row;
	}
	async function tripStatus(): Promise<string> {
		const [row] = await db.query("SELECT status FROM trips WHERE id = $1", [tripId]);
		return row.status;
	}

	beforeAll(async () => {
		const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
		app = module.createNestApplication();
		app.setGlobalPrefix("api");
		app.useGlobalPipes(
			new ValidationPipe({
				transform: true,
				whitelist: true,
				forbidNonWhitelisted: true,
				exceptionFactory: validationExceptionFactory,
			})
		);
		await app.init();
		db = module.get(DataSource);
		jwt = module.get(JwtService);
		await assertSafeTestDatabase(db);
		for (const [id, role, name] of [
			[hostId, "host", "Trần Minh Đức"],
			[porterId, "porter", "Nguyễn Minh Sơn"],
			[outsiderId, "porter", "Lê Hoàng Nam"],
			[camperId, "camper", "Phạm Thu Trang"],
			[secondCamperId, "camper", "Vũ Đức Anh"],
		]) {
			await db.query(
				`INSERT INTO users(id,email,password_hash,role,status,full_name)
				 VALUES($1,$2,'unused',$3,'active',$4)`,
				[id, `${id}@example.com`, role, name]
			);
		}
		await db.query(
			`INSERT INTO trekking_routes(id,host_id,name,route_geom,length_meters,difficulty,expected_duration_minutes,status)
			 VALUES($1,$2,'Đường rừng Sơn Trà',ST_GeogFromText('LINESTRING(108.22 16.1,108.25 16.12)'),3500,'moderate',240,'active')`,
			[routeId, hostId]
		);
		for (const [id, name, position] of [
			[firstCheckpoint, "Trạm nghỉ suối Đá", 0.3],
			[secondCheckpoint, "Đỉnh Bàn Cờ", 0.9],
		]) {
			await db.query(
				`INSERT INTO checkpoints (id, route_id, name, location, radius_m, type, expected_arrival_offset, instructions, nearby_water_or_shelter, route_position)
				 VALUES ($1, $2, $3, ST_GeogFromText('POINT(108.22 16.1)'), 50, 'rest', 60, 'Nghỉ chân', true, $4)`,
				[id, routeId, name, position]
			);
		}
	}, 60_000);

	beforeEach(async () => {
		tripId = randomUUID();
		bookingId = randomUUID();
		await db.query(
			`INSERT INTO trips(id,host_id,route_id,title,trip_type,duration_nights,starts_at,ends_at,
			 meeting_point,booking_deadline,capacity_min,capacity_max,seats_taken,price_per_person,status,actual_started_at)
			 VALUES($1,$2,$3,'Khám phá rừng Sơn Trà','day_trip',0,now()-interval '2 hours',now()+interval '4 hours',
			 ST_GeogFromText('POINT(108.22 16.1)'),now()-interval '1 day',1,12,2,0,'ongoing',now()-interval '2 hours')`,
			[tripId, hostId, routeId]
		);
		await db.query("INSERT INTO trip_porters(trip_id,porter_id,status) VALUES($1,$2,'assigned')", [
			tripId,
			porterId,
		]);
		await db.query(
			`INSERT INTO bookings(id,trip_id,user_id,num_people,status,payment_status,total_amount)
			 VALUES($1,$2,$3,2,'confirmed','not_required',0)`,
			[bookingId, tripId, camperId]
		);
		[injured, other] = [randomUUID(), randomUUID()];
		for (const [id, user] of [
			[injured, camperId],
			[other, secondCamperId],
		]) {
			await db.query(
				`INSERT INTO booking_members (id, booking_id, user_id, is_primary, member_status, checked_in_at)
				 VALUES ($1, $2, $3, false, 'joined', now() - interval '2 hours')`,
				[id, bookingId, user]
			);
		}
	});

	afterEach(async () => {
		if (!db?.isInitialized) return;
		await db.query(`DELETE FROM audit_logs WHERE "after"->>'tripId' = $1 OR target_id = $2`, [
			tripId,
			tripId,
		]);
		await db.query("DELETE FROM sos_alerts WHERE trip_id = $1", [tripId]);
		await db.query("DELETE FROM gps_logs WHERE trip_id = $1", [tripId]);
		await db.query("DELETE FROM in_app_notifications WHERE trip_id = $1", [tripId]);
		await db.query(
			"DELETE FROM incident_actions WHERE incident_id IN (SELECT id FROM trip_incidents WHERE trip_id = $1)",
			[tripId]
		);
		await db.query("DELETE FROM trip_incidents WHERE trip_id = $1", [tripId]);
		for (const table of ["porter_review", "trip_review"]) {
			await db.query(
				`DELETE FROM ${table}_revisions WHERE review_id IN (SELECT id FROM ${table}s WHERE trip_id = $1)`,
				[tripId]
			);
			await db.query(`DELETE FROM ${table}s WHERE trip_id = $1`, [tripId]);
		}
		await db.query("DELETE FROM bookings WHERE id = $1", [bookingId]);
		await db.query("DELETE FROM trips WHERE id = $1", [tripId]);
	});

	afterAll(async () => {
		if (db?.isInitialized) {
			await db.query("DELETE FROM checkpoints WHERE route_id = $1", [routeId]);
			await db.query("DELETE FROM trekking_routes WHERE id = $1", [routeId]);
			await db.query("DELETE FROM audit_logs WHERE actor_id = ANY($1)", [
				[hostId, porterId, camperId],
			]);
			await db.query("DELETE FROM users WHERE id = ANY($1)", [
				[hostId, porterId, outsiderId, camperId, secondCamperId],
			]);
		}
		await app?.close();
	});

	it("names the injured member on the incident", async () => {
		const id = await incident();
		const list = await call("get", "incidents", {}, hostId).expect(200);
		expect(list.body.items).toEqual([
			expect.objectContaining({ id, memberId: injured, memberName: "Phạm Thu Trang" }),
		]);
	});

	it("rejects an incident naming someone outside the Trip", async () => {
		await post("incidents", {
			id: randomUUID(),
			category: "injury",
			severity: "high",
			description: "Trật cổ chân",
			occurredAt: new Date().toISOString(),
			memberId: randomUUID(),
		}).expect(422);
	});

	it("stops one member, keeps them tracked, and tells the Host once", async () => {
		const body = { id: randomUUID(), incidentId: await incident() };
		const results = await Promise.all([
			post("journey-stops", body),
			post("journey-stops", body),
			post("journey-stops", { ...body, id: randomUUID() }),
		]);
		expect(results.map((result) => result.status)).toEqual([200, 200, 200]);
		expect(new Set(results.map((result) => result.body.id)).size).toBe(1);
		expect(results[0].body).toMatchObject({ status: "waiting", memberId: injured });
		expect(await memberRow(injured)).toMatchObject({ member_status: "joined", left_at: null });
		expect(await audits("trip_member.journey_stopped")).toHaveLength(1);
		const inbox = await app.get(InAppNotificationsService).list(hostId, { limit: 20 });
		expect(
			inbox.items.filter((item) => item.eventType === "trip.member_journey_stopped")
		).toHaveLength(1);
	});

	it.each([
		["an incident without a member", () => ({ memberId: undefined })],
		["an incident that is not an injury", () => ({ category: "route_obstruction" })],
	])("rejects %s", async (_name, over) => {
		const incidentId = await incident(over());
		await post("journey-stops", { id: randomUUID(), incidentId }).expect(404);
	});

	it("rejects other callers and a Trip that is not ongoing", async () => {
		const incidentId = await incident();
		const body = { id: randomUUID(), incidentId };
		await post("journey-stops", body, outsiderId).expect(404);
		await post("journey-stops", body, hostId).expect(403);
		await post("journey-stops", body, camperId).expect(403);
		await db.query("UPDATE trips SET status='completed' WHERE id=$1", [tripId]);
		const result = await post("journey-stops", body).expect(409);
		expect(result.body.code).toBe("TRIP_NOT_ONGOING");
	});

	it("lets the group continue while later checkpoints do not apply to the member", async () => {
		await arrive(firstCheckpoint);
		const beforeStop = new Date(Date.now() - 500).toISOString();
		const stopId = await stopJourney();
		await arrive(secondCheckpoint);
		expect(await visitedBy(injured)).toEqual([firstCheckpoint]);
		expect((await visitedBy(other)).sort()).toEqual([firstCheckpoint, secondCheckpoint].sort());
		// An arrival captured before the stop but synchronized afterwards still counts.
		await arrive(secondCheckpoint, {
			memberIds: [injured],
			arrivedAt: new Date(Date.parse(beforeStop) - 60_000).toISOString(),
			location: { type: "Point", coordinates: [108.22, 16.1] },
			capturedOffline: true,
		});
		expect(await visitedBy(injured)).toHaveLength(2);
		const group = await call("get", "group-status", {}, hostId).expect(200);
		expect(
			group.body.members.find((item: { memberId: string }) => item.memberId === injured)
		).toMatchObject({ memberStatus: "joined", journeyStop: { id: stopId, status: "waiting" } });
	});

	describe("the Host's rescue list", () => {
		const list = (query = "", id = hostId, role = "host") =>
			request(app.getHttpServer())
				.get(`/api/host/sos-alerts?tripId=${tripId}${query}`)
				.set("Authorization", `Bearer ${jwt.sign({ sub: id, roles: [role], status: "active" })}`);
		const items = async (query = "") => (await list(query).expect(200)).body.items;

		it("shows a Porter's report next to SOS alerts, newest first", async () => {
			await db.query(
				`INSERT INTO sos_alerts (id, trip_id, sender_id, emergency_type, event_time, status)
				 VALUES ($1, $2, $3, 'lost', now() - interval '1 hour', 'active')`,
				[randomUUID(), tripId, secondCamperId]
			);
			const capturedAt = new Date(Date.now() - 1000).toISOString();
			const incidentId = await incident({
				location: { latitude: 16.11, longitude: 108.23, accuracyMeters: 8, capturedAt },
			});
			const stopId = await stopJourney({ incidentId });
			const result = await list().expect(200);
			expect(result.body.total).toBe(2);
			expect(result.body.items).toEqual([
				expect.objectContaining({
					id: stopId,
					source: "porter_report",
					status: "active",
					emergencyType: "injury",
					senderName: "Nguyễn Minh Sơn",
					affectedName: "Phạm Thu Trang",
					tripTitle: "Khám phá rừng Sơn Trà",
					severity: "high",
					incidentId,
					location: expect.objectContaining({
						latitude: 16.11,
						longitude: 108.23,
						accuracyMeters: 8,
					}),
				}),
				expect.objectContaining({
					source: "sos",
					senderName: "Vũ Đức Anh",
					affectedName: "Vũ Đức Anh",
				}),
			]);
			expect((await list("&limit=1&page=2").expect(200)).body).toMatchObject({
				total: 2,
				items: [{ source: "sos" }],
			});
			await list("", porterId, "porter").expect(403);
		});

		it("is searchable by the injured member, the Porter and the kind of emergency", async () => {
			await stopJourney();
			for (const search of ["thu trang", "minh sơn", "injury"]) {
				expect(await items(`&search=${encodeURIComponent(search)}`)).toHaveLength(1);
			}
			expect(await items("&search=khong-co")).toHaveLength(0);
		});

		it("follows the Host's handling, and only the Porter settles it", async () => {
			const stopId = await stopJourney();
			const [{ incidentId }] = await items();
			await request(app.getHttpServer())
				.patch(`/api/trips/${tripId}/incidents/${incidentId}/status`)
				.set(
					"Authorization",
					`Bearer ${jwt.sign({ sub: hostId, roles: ["host"], status: "active" })}`
				)
				.send({ status: "investigating" })
				.expect(200);
			expect(await items("&status=active")).toHaveLength(0);
			expect(await items("&status=acknowledged")).toEqual([
				expect.objectContaining({ id: stopId, acknowledgedByName: "Trần Minh Đức" }),
			]);
			await db.query("UPDATE trip_incidents SET status = 'closed' WHERE id = $1", [incidentId]);
			expect(await items("&status=acknowledged")).toHaveLength(1);
			await handover(stopId).expect(200);
			expect(await items("&status=closed")).toEqual([
				expect.objectContaining({
					id: stopId,
					closedByName: "Nguyễn Minh Sơn",
					resolutionNote: "Đã bàn giao cho Trạm y tế phường Thọ Quang",
				}),
			]);
		});

		it("falls back to the Porter's latest position, and never invents one", async () => {
			await stopJourney();
			expect((await items())[0].location).toBeNull();
			await db.query(
				`INSERT INTO gps_logs(id,trip_id,user_id,participant_role,event_time,location,accuracy_meters,config_version,received_at)
				 VALUES($1,$2,$3,'porter',now(),ST_GeogFromText('POINT(108.24 16.12)'),5,'v3',now())`,
				[randomUUID(), tripId, porterId]
			);
			expect((await items())[0].location).toMatchObject({ latitude: 16.12, longitude: 108.24 });
		});

		it("counts on the Host overview until the Porter settles it", async () => {
			const overview = async () =>
				(
					await request(app.getHttpServer())
						.get("/api/host/monitoring/overview")
						.set(
							"Authorization",
							`Bearer ${jwt.sign({ sub: hostId, roles: ["host"], status: "active" })}`
						)
						.expect(200)
				).body;
			const stopId = await stopJourney();
			const waiting = await overview();
			expect(waiting.kpis.unresolvedSos).toBe(1);
			expect(waiting.sos.data.items).toEqual([
				expect.objectContaining({
					id: stopId,
					source: "porter_report",
					status: "active",
					affectedName: "Phạm Thu Trang",
					tripTitle: "Khám phá rừng Sơn Trà",
				}),
			]);
			await handover(stopId).expect(200);
			expect((await overview()).kpis.unresolvedSos).toBe(0);
		});

		it("hides another Host's reports", async () => {
			await stopJourney();
			await db.query("UPDATE users SET role = 'host' WHERE id = $1", [outsiderId]);
			try {
				expect((await list("", outsiderId).expect(200)).body.items).toEqual([]);
			} finally {
				await db.query("UPDATE users SET role = 'porter' WHERE id = $1", [outsiderId]);
			}
		});

		it("alerts the Host once per report", async () => {
			const emit = jest.spyOn(app.get(EventsGateway), "emitRescueRequested");
			const body = { id: randomUUID(), incidentId: await incident() };
			await post("journey-stops", body).expect(200);
			await post("journey-stops", body).expect(200);
			expect(emit).toHaveBeenCalledTimes(1);
			expect(emit).toHaveBeenCalledWith(hostId, expect.objectContaining({ tripId }));
			emit.mockRestore();
		});
	});

	it("raises no behind-schedule warning for someone waiting for rescue", async () => {
		await stopJourney();
		const campers = await app.get(ScheduleProgressRepository).findJoinedCampers(tripId);
		expect(campers.map((camper) => camper.userId)).toEqual([secondCamperId]);
	});

	it("hands the member over once and only then removes them from the Trip", async () => {
		const stopId = await stopJourney();
		const first = await handover(stopId).expect(200);
		expect(first.body).toMatchObject({
			status: "handed_over",
			receiverType: "medical",
			receiverName: "Trạm y tế phường Thọ Quang",
		});
		const repeated = await handover(stopId, { receiverName: "Người khác" }).expect(200);
		expect(repeated.body).toEqual(first.body);
		const row = await memberRow(injured);
		expect(row.member_status).toBe("left");
		expect(row.left_at?.toISOString()).toBe(first.body.resolvedAt);
		expect(await audits("trip_member.handed_over")).toHaveLength(1);
		await post(`journey-stops/${stopId}/resume`).expect(409);
		const group = await call("get", "group-status").expect(200);
		expect(
			group.body.members.find((item: { memberId: string }) => item.memberId === injured)
		).toMatchObject({ memberStatus: "left", journeyStop: { status: "handed_over" } });
	});

	it.each([
		["no receiver", { receiverName: " " }, 422],
		["an unknown receiver type", { receiverType: "friend" }, 422],
		["a time before the stop", { handedOverAt: "2026-01-01T00:00:00.000Z" }, 409],
		["a future time", { handedOverAt: "2099-01-01T00:00:00.000Z" }, 409],
	])("rejects a handover with %s", async (_name, over, status) => {
		const stopId = await stopJourney();
		await handover(stopId, over).expect(status);
		expect((await memberRow(injured)).member_status).toBe("joined");
	});

	it("rejects a handover by another Porter", async () => {
		const stopId = await stopJourney();
		await handover(stopId, {}, outsiderId).expect(404);
	});

	it("resumes the journey, and checkpoints apply again", async () => {
		const stopId = await stopJourney();
		await post(`journey-stops/${stopId}/resume`).expect(200);
		await post(`journey-stops/${stopId}/resume`).expect(200);
		expect(await audits("trip_member.journey_resumed")).toHaveLength(1);
		await handover(stopId).expect(409);
		await arrive(secondCheckpoint);
		expect(await visitedBy(injured)).toEqual([secondCheckpoint]);
		await post("lifecycle/end", safe(injured, other)).expect(200);
	});

	describe("the Host's incident", () => {
		const only = async () => (await call("get", "incidents", {}, hostId).expect(200)).body.items[0];
		const history = async (): Promise<Array<Record<string, unknown>>> =>
			db.query(
				`SELECT action, from_status, to_status, note FROM incident_actions
				 WHERE incident_id IN (SELECT id FROM trip_incidents WHERE trip_id = $1) ORDER BY created_at`,
				[tripId]
			);

		it("is resolved once when the member resumes, and the Host is told", async () => {
			const stopId = await stopJourney();
			await db.query("UPDATE trip_incidents SET status = 'investigating' WHERE trip_id = $1", [
				tripId,
			]);
			await post(`journey-stops/${stopId}/resume`).expect(200);
			await post(`journey-stops/${stopId}/resume`).expect(200);
			expect((await only()).status).toBe("resolved");
			expect((await history()).slice(1)).toEqual([
				{
					action: "status_changed",
					from_status: "investigating",
					to_status: "resolved",
					note: "Thành viên đã ổn, tiếp tục hành trình",
				},
			]);
			const inbox = await app.get(InAppNotificationsService).list(hostId, { limit: 20 });
			expect(
				inbox.items.filter((item) => item.eventType === "trip.member_journey_resumed")
			).toHaveLength(1);
		});

		it("that is not a rescue is left to the Host", async () => {
			await incident();
			expect(await only()).toMatchObject({ handledAsRescue: false, status: "open" });
		});

		it("that the Host already closed stays closed", async () => {
			const stopId = await stopJourney();
			await db.query("UPDATE trip_incidents SET status = 'closed' WHERE trip_id = $1", [tripId]);
			await post(`journey-stops/${stopId}/resume`).expect(200);
			expect((await only()).status).toBe("closed");
			expect((await history()).at(-1)).toMatchObject({ action: "note_added", to_status: null });
		});

		it("is resolved on handover, recording who took over", async () => {
			const stopId = await stopJourney();
			expect((await only()).handledAsRescue).toBe(true);
			await handover(stopId, { note: "Đã nẹp cổ chân" }).expect(200);
			expect((await only()).status).toBe("resolved");
			expect((await history()).at(-1)).toMatchObject({
				action: "status_changed",
				to_status: "resolved",
				note: "Đã bàn giao cho Trạm y tế phường Thọ Quang. Đã nẹp cổ chân",
			});
		});
	});

	it("blocks ending while a member waits for rescue, even if declared safe", async () => {
		await stopJourney();
		const result = await post("lifecycle/end", safe(injured, other)).expect(409);
		expect(result.body.code).toBe("TRIP_MEMBER_AWAITING_RESCUE");
		expect(await tripStatus()).toBe("ongoing");
	});

	it("ends after handover, completing the Booking", async () => {
		await handover(await stopJourney()).expect(200);
		await post("lifecycle/end", safe(other)).expect(200);
		expect(await tripStatus()).toBe("completed");
		const [row] = await db.query("SELECT status FROM trip_incidents WHERE trip_id = $1", [tripId]);
		expect(row.status).toBe("resolved");
		const [booking] = await db.query("SELECT status FROM bookings WHERE id = $1", [bookingId]);
		expect(booking.status).toBe("completed");
	});

	it("lets a handed-over member review the Trip and the Porter, and counts both ratings", async () => {
		await handover(await stopJourney()).expect(200);
		expect((await asCamper("get", "porter-reviews/context").expect(200)).body.eligible).toBe(false);
		await post("lifecycle/end", safe(other)).expect(200);
		const context = await asCamper("get", "porter-reviews/context").expect(200);
		expect(context.body).toMatchObject({ eligible: true, reason: null });
		await asCamper("post", "porter-reviews", {
			porterId,
			rating: 5,
			comment: "Porter sơ cứu rất bình tĩnh và đưa mình xuống trạm y tế an toàn.",
		}).expect(201);
		await asCamper("post", "reviews", {
			target: "trip",
			rating: 4,
			comment: "Chuyến đi được chuẩn bị tốt, hỗ trợ kịp thời khi có sự cố.",
		}).expect(201);
		const ratings = await readReviewReputations(db.manager, "porter", [porterId]);
		expect(ratings.get(porterId)).toEqual({ ratingAverage: 5, ratingCount: 1 });
		const token = jwt.sign({ sub: camperId, roles: ["camper"], status: "active" });
		const own = await request(app.getHttpServer())
			.get("/api/porter-reviews/participations")
			.set("Authorization", `Bearer ${token}`)
			.expect(200);
		expect(own.body.items).toEqual([expect.objectContaining({ bookingId })]);
		const summary = await request(app.getHttpServer())
			.get("/api/trip-reviews/summary")
			.set("Authorization", `Bearer ${token}`)
			.expect(200);
		expect(summary.body).toEqual([expect.objectContaining({ bookingId, canCreate: true })]);
	});

	it("still refuses a review from a member who left without being handed over", async () => {
		await post("lifecycle/end", safe(injured, other)).expect(200);
		await db.query(
			"UPDATE booking_members SET member_status = 'left', left_at = now() WHERE id = $1",
			[injured]
		);
		await asCamper("post", "porter-reviews", { porterId, rating: 5 }).expect(409);
		await asCamper("post", "reviews", { target: "trip", rating: 4 }).expect(409);
	});

	it("lets the Host complete a Booking whose member was handed over", async () => {
		await handover(await stopJourney()).expect(200);
		await db.query("UPDATE trips SET status='completed' WHERE id=$1", [tripId]);
		const token = jwt.sign({ sub: hostId, roles: ["host"], status: "active" });
		const result = await request(app.getHttpServer())
			.post(`/api/bookings/${bookingId}/complete`)
			.set("Authorization", `Bearer ${token}`);
		expect([200, 201]).toContain(result.status);
	});
});
