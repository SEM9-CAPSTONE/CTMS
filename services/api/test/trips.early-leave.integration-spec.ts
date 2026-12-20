import { randomUUID } from "node:crypto";
import { type INestApplication, ValidationPipe } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { DataSource } from "typeorm";
import { AppModule } from "../src/modules/app.module";
import { InAppNotificationsService } from "../src/modules/in-app-notifications/in-app-notifications.service";
import { EARLY_LEAVE_COMMITMENT } from "../src/modules/trips/early-leave-commitment";
import { validationExceptionFactory } from "../src/shared/pipes/validation-exception-factory";
import { assertSafeTestDatabase } from "./support/assert-safe-test-database";

/** BR-501: a Camper leaves by choice, after a commitment and the Porter's confirmation. */
describe("Camper leaves the group early (HTTP and real PostgreSQL)", () => {
	let app: INestApplication;
	let db: DataSource;
	let jwt: JwtService;
	const hostId = randomUUID();
	const porterId = randomUUID();
	const outsiderId = randomUUID();
	const camperId = randomUUID();
	const secondCamperId = randomUUID();
	const strangerId = randomUUID();
	const routeId = randomUUID();
	const checkpointId = randomUUID();
	const roles: Record<string, string> = {
		[hostId]: "host",
		[porterId]: "porter",
		[outsiderId]: "porter",
		[camperId]: "camper",
		[secondCamperId]: "camper",
		[strangerId]: "camper",
	};
	let tripId: string;
	let bookingId: string;
	let leaving: string;
	let other: string;

	function call(method: "get" | "post", path: string, id: string, body: object = {}) {
		const token = jwt.sign({ sub: id, roles: [roles[id]], status: "active" });
		const req = request(app.getHttpServer())
			[method](`/api/trips/${tripId}/${path}`)
			.set("Authorization", `Bearer ${token}`);
		return method === "get" ? req : req.send(body);
	}
	const form = (over: object = {}) => ({
		id: randomUUID(),
		reason: "Công ty có việc gấp, phải về trong chiều nay",
		emergencyPhone: "0905123456",
		commitmentVersion: EARLY_LEAVE_COMMITMENT.version,
		acceptedItems: EARLY_LEAVE_COMMITMENT.items.map((item) => item.code),
		...over,
	});
	const ask = (over: object = {}, id = camperId) => call("post", "early-leave", id, form(over));
	const approve = (requestId: string, id = porterId, body: object = { metInPerson: true }) =>
		call("post", `early-leave/${requestId}/approve`, id, body);
	const decline = (requestId: string, reason = "Trời sắp tối, đường về chưa an toàn") =>
		call("post", `early-leave/${requestId}/decline`, porterId, { reason });
	const withdraw = (requestId: string, id = camperId) =>
		call("post", `early-leave/${requestId}/withdraw`, id);
	const endTrip = (...ids: string[]) =>
		call("post", "lifecycle/end", porterId, {
			members: ids.map((memberId) => ({ memberId, outcome: "safe" })),
		});
	async function asked(): Promise<string> {
		return (await ask().expect(200)).body.id;
	}
	async function memberRow(id: string): Promise<{ member_status: string; left_at: Date | null }> {
		const [row] = await db.query(
			"SELECT member_status, left_at FROM booking_members WHERE id = $1",
			[id]
		);
		return row;
	}
	const requestCount = async (): Promise<number> =>
		(
			await db.query(
				"SELECT count(*)::int AS count FROM trip_early_leave_requests WHERE trip_id = $1",
				[tripId]
			)
		)[0].count;
	const audits = (action: string): Promise<Array<{ after: object }>> =>
		db.query(`SELECT "after" FROM audit_logs WHERE action = $1 AND "after"->>'tripId' = $2`, [
			action,
			tripId,
		]);
	const sos = (senderId: string) =>
		db.query(
			`INSERT INTO sos_alerts (id, trip_id, sender_id, emergency_type, event_time, status)
			 VALUES ($1, $2, $3, 'lost', now(), 'active')`,
			[randomUUID(), tripId, senderId]
		);
	async function waitForRescue(memberId: string): Promise<void> {
		const incidentId = randomUUID();
		await call("post", "incidents", porterId, {
			id: incidentId,
			category: "injury",
			severity: "high",
			description: "Trật cổ chân khi xuống dốc",
			occurredAt: new Date(Date.now() - 1000).toISOString(),
			memberId,
		}).expect(200);
		await call("post", "journey-stops", porterId, { id: randomUUID(), incidentId }).expect(200);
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
		for (const [index, id] of Object.keys(roles).entries()) {
			await db.query(
				`INSERT INTO users(id,email,password_hash,role,status,full_name)
				 VALUES($1,$2,'unused',$3,'active',$4)`,
				[
					id,
					`${id}@example.com`,
					roles[id],
					[
						"Trần Minh Đức",
						"Nguyễn Minh Sơn",
						"Lê Hoàng Nam",
						"Phạm Thu Trang",
						"Vũ Đức Anh",
						"Đỗ Gia Hân",
					][index],
				]
			);
		}
		await db.query(
			`INSERT INTO trekking_routes(id,host_id,name,route_geom,length_meters,difficulty,expected_duration_minutes,status)
			 VALUES($1,$2,'Đường rừng Sơn Trà',ST_GeogFromText('LINESTRING(108.22 16.1,108.25 16.12)'),3500,'moderate',240,'active')`,
			[routeId, hostId]
		);
		await db.query(
			`INSERT INTO checkpoints (id, route_id, name, location, radius_m, type, expected_arrival_offset, instructions, nearby_water_or_shelter, route_position)
			 VALUES ($1, $2, 'Đỉnh Bàn Cờ', ST_GeogFromText('POINT(108.22 16.1)'), 50, 'rest', 60, 'Nghỉ chân', true, 0.5)`,
			[checkpointId, routeId]
		);
	}, 60_000);

	beforeEach(async () => {
		[tripId, bookingId, leaving, other] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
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
		for (const [id, user] of [
			[leaving, camperId],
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
		await db.query(`DELETE FROM audit_logs WHERE "after"->>'tripId' = $1 OR target_id = $1::uuid`, [
			tripId,
		]);
		await db.query("DELETE FROM sos_alerts WHERE trip_id = $1", [tripId]);
		await db.query("DELETE FROM in_app_notifications WHERE trip_id = $1", [tripId]);
		await db.query(
			"DELETE FROM incident_actions WHERE incident_id IN (SELECT id FROM trip_incidents WHERE trip_id = $1)",
			[tripId]
		);
		await db.query("DELETE FROM trip_incidents WHERE trip_id = $1", [tripId]);
		await db.query("DELETE FROM bookings WHERE id = $1", [bookingId]);
		await db.query("DELETE FROM trips WHERE id = $1", [tripId]);
	});

	afterAll(async () => {
		if (db?.isInitialized) {
			await db.query("DELETE FROM checkpoints WHERE route_id = $1", [routeId]);
			await db.query("DELETE FROM trekking_routes WHERE id = $1", [routeId]);
			await db.query("DELETE FROM audit_logs WHERE actor_id = ANY($1)", [Object.keys(roles)]);
			await db.query("DELETE FROM users WHERE id = ANY($1)", [Object.keys(roles)]);
		}
		await app?.close();
	});

	it("keeps the exact commitment and leaves the Camper in the group until the Porter decides", async () => {
		const before = await call("get", "early-leave", camperId).expect(200);
		expect(before.body).toEqual({
			blockedReason: null,
			commitment: EARLY_LEAVE_COMMITMENT,
			request: null,
		});
		const created = await ask().expect(200);
		expect(created.body).toMatchObject({
			status: "pending",
			memberId: leaving,
			emergencyPhone: "0905123456",
			commitment: EARLY_LEAVE_COMMITMENT,
			resolvedAt: null,
		});
		expect(await memberRow(leaving)).toEqual({ member_status: "joined", left_at: null });
		const after = await call("get", "early-leave", camperId).expect(200);
		expect(after.body).toMatchObject({
			blockedReason: "EARLY_LEAVE_PENDING",
			request: { id: created.body.id },
		});
		const [audit] = await audits("trip_member.early_leave_requested");
		expect(audit.after).toMatchObject({ commitmentVersion: EARLY_LEAVE_COMMITMENT.version });
		expect(JSON.stringify(audit.after)).not.toContain("0905123456");
	});

	it.each([
		["an item is not accepted", { acceptedItems: ["voluntary"] }, 422],
		["an unknown item replaces one", { acceptedItems: ["a", "b", "c", "d"] }, 422],
		["the wording has changed", { commitmentVersion: "2020-01" }, 409],
		["the reason is blank", { reason: "   " }, 422],
		["the phone number is invalid", { emergencyPhone: "12345" }, 422],
	])("stores nothing when %s", async (_name, over, status) => {
		await ask(over).expect(status);
		expect(await requestCount()).toBe(0);
	});

	it("stores one request when it is sent repeatedly or twice at once", async () => {
		const id = randomUUID();
		const same = await Promise.all([ask({ id }), ask({ id })]);
		expect(same.map((result) => result.status)).toEqual([200, 200]);
		const another = await ask().expect(409);
		expect(another.body.code).toBe("EARLY_LEAVE_PENDING");
		expect(await requestCount()).toBe(1);
		expect(await audits("trip_member.early_leave_requested")).toHaveLength(1);
		// Someone else cannot read a request by guessing its id.
		await ask({ id }, secondCamperId).expect(409);
	});

	it("lets the member leave once the Porter confirms, and tells the Host once", async () => {
		const id = await asked();
		const results = await Promise.all([approve(id), approve(id)]);
		expect(results.map((result) => result.status)).toEqual([200, 200]);
		expect(results[0].body).toMatchObject({
			status: "approved",
			resolvedByName: "Nguyễn Minh Sơn",
		});
		expect(results[1].body.resolvedAt).toBe(results[0].body.resolvedAt);
		const row = await memberRow(leaving);
		expect(row.member_status).toBe("left");
		expect(row.left_at?.toISOString()).toBe(results[0].body.resolvedAt);
		expect((await memberRow(other)).member_status).toBe("joined");
		expect(await audits("trip_member.early_leave_approved")).toHaveLength(1);
		const inbox = await app.get(InAppNotificationsService).list(hostId, { limit: 20 });
		expect(inbox.items).toEqual([
			expect.objectContaining({
				eventType: "trip.member_left_early",
				target: expect.objectContaining({ type: "trip", action: "view" }),
			}),
		]);
		expect((await call("get", "early-leave", camperId).expect(200)).body.blockedReason).toBe(
			"MEMBER_ALREADY_LEFT"
		);
	});

	it("shows the commitment to the Porter and the Host only", async () => {
		const id = await asked();
		await approve(id).expect(200);
		for (const viewer of [porterId, hostId]) {
			const group = await call("get", "group-status", viewer).expect(200);
			const byId = new Map(
				group.body.members.map((item: { memberId: string }) => [item.memberId, item])
			);
			expect(byId.get(leaving)).toMatchObject({
				memberStatus: "left",
				earlyLeave: { id, status: "approved", commitment: EARLY_LEAVE_COMMITMENT },
			});
			expect(byId.get(other)).toMatchObject({ earlyLeave: null });
		}
		await call("get", "group-status", secondCamperId).expect(403);
		expect((await call("get", "early-leave", secondCamperId).expect(200)).body.request).toBeNull();
	});

	it("keeps the member when the Porter declines, and they may ask again", async () => {
		const id = await asked();
		expect((await decline(id).expect(200)).body).toMatchObject({
			status: "declined",
			declineReason: "Trời sắp tối, đường về chưa an toàn",
		});
		expect((await approve(id).expect(409)).body.code).toBe("EARLY_LEAVE_ALREADY_RESOLVED");
		expect((await memberRow(leaving)).member_status).toBe("joined");
		const context = await call("get", "early-leave", camperId).expect(200);
		expect(context.body).toMatchObject({ blockedReason: null, request: { status: "declined" } });
		await ask().expect(200);
	});

	it("lets only the Camper withdraw, and only before the decision", async () => {
		const id = await asked();
		await withdraw(id, secondCamperId).expect(404);
		expect((await withdraw(id).expect(200)).body.status).toBe("withdrawn");
		expect((await approve(id).expect(409)).body.code).toBe("EARLY_LEAVE_ALREADY_RESOLVED");
		const second = await asked();
		await approve(second).expect(200);
		await withdraw(second).expect(409);
		expect((await memberRow(leaving)).member_status).toBe("left");
	});

	it("rejects other callers and a Porter who has not met the Camper", async () => {
		await ask({}, strangerId).expect(404);
		await ask({}, porterId).expect(403);
		const id = await asked();
		await approve(id, outsiderId).expect(404);
		await approve(id, hostId).expect(403);
		await approve(id, camperId).expect(403);
		await approve(id, porterId, {}).expect(422);
		await call("post", `early-leave/${id}/decline`, porterId, { reason: " " }).expect(422);
		expect((await memberRow(leaving)).member_status).toBe("joined");
	});

	it("refuses a Camper who needs rescue, also when that happens after asking", async () => {
		await sos(camperId);
		expect((await ask().expect(409)).body.code).toBe("MEMBER_SOS_OPEN");
		await db.query("DELETE FROM sos_alerts WHERE trip_id = $1", [tripId]);
		// Another member's SOS does not hold this Camper back.
		await sos(secondCamperId);
		const id = await asked();
		await waitForRescue(leaving);
		expect((await approve(id).expect(409)).body.code).toBe("MEMBER_AWAITING_RESCUE");
		expect((await memberRow(leaving)).member_status).toBe("joined");
	});

	it.each([
		["not checked in", "registered", "ongoing", "MEMBER_NOT_CHECKED_IN"],
		["on a finished Trip", "joined", "completed", "TRIP_NOT_ONGOING"],
	])("refuses a Camper %s", async (_name, member, trip, code) => {
		await db.query("UPDATE booking_members SET member_status = $2 WHERE id = $1", [
			leaving,
			member,
		]);
		await db.query("UPDATE trips SET status = $2 WHERE id = $1", [tripId, trip]);
		expect((await ask().expect(409)).body.code).toBe(code);
	});

	it("cannot change a stored commitment or decision", async () => {
		const id = await asked();
		const change = (column: string, value: string) =>
			db.query(`UPDATE trip_early_leave_requests SET ${column} = $2 WHERE id = $1`, [id, value]);
		await expect(change("commitment_items", "[]")).rejects.toThrow("cannot be changed");
		await expect(change("reason", "Lý do khác")).rejects.toThrow("cannot be changed");
		await decline(id).expect(200);
		await expect(change("decline_reason", "Lý do khác")).rejects.toThrow("cannot be changed");
	});

	it("ends the Trip without the member who left, but not while a request waits", async () => {
		const id = await asked();
		expect((await endTrip(leaving, other).expect(409)).body.code).toBe("TRIP_EARLY_LEAVE_PENDING");
		await approve(id).expect(200);
		await call("post", `checkpoints/${checkpointId}/arrival`, porterId).expect(201);
		const visits = await db.query("SELECT member_id FROM checkpoint_visits WHERE trip_id = $1", [
			tripId,
		]);
		expect(visits).toEqual([{ member_id: other }]);
		await endTrip(other).expect(200);
		const [booking] = await db.query("SELECT status FROM bookings WHERE id = $1", [bookingId]);
		expect(booking.status).toBe("completed");
	});

	it("is settled by the handover when a Camper who asked is injured instead", async () => {
		await asked();
		await waitForRescue(leaving);
		const group = await call("get", "group-status", porterId).expect(200);
		const stop = group.body.members.find(
			(item: { memberId: string }) => item.memberId === leaving
		).journeyStop;
		await call("post", `journey-stops/${stop.id}/handover`, porterId, {
			receiverType: "medical",
			receiverName: "Trạm y tế phường Thọ Quang",
		}).expect(200);
		await endTrip(other).expect(200);
	});
});
