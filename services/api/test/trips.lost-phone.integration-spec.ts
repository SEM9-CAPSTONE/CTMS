import { randomUUID } from "node:crypto";
import { type INestApplication, ValidationPipe } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { DataSource } from "typeorm";
import { AppModule } from "../src/modules/app.module";
import { InAppNotificationsService } from "../src/modules/in-app-notifications/in-app-notifications.service";
import { validationExceptionFactory } from "../src/shared/pipes/validation-exception-factory";
import { assertSafeTestDatabase } from "./support/assert-safe-test-database";

/** BR-498 (confirming on behalf of a member without a phone) and BR-499 (final roll call). */
describe("Camper loses their phone (HTTP and real PostgreSQL)", () => {
	let app: INestApplication;
	let db: DataSource;
	let jwt: JwtService;
	const hostId = randomUUID();
	const otherHostId = randomUUID();
	const porterId = randomUUID();
	const outsiderId = randomUUID();
	const camperId = randomUUID();
	const secondCamperId = randomUUID();
	const userIds = [hostId, otherHostId, porterId, outsiderId, camperId, secondCamperId];
	const routeId = randomUUID();
	const checkpointId = randomUUID();
	let tripId: string;
	let bookingId: string;
	let lostMember: string;
	let otherMember: string;

	const token = (id: string, role: string) =>
		jwt.sign({ sub: id, roles: [role], status: "active" });
	function post(path: string, body: object = {}, id = porterId, role = "porter") {
		return request(app.getHttpServer())
			.post(`/api/trips/${tripId}/${path}`)
			.set("Authorization", `Bearer ${token(id, role)}`)
			.send(body);
	}
	function group(id = porterId, role = "porter") {
		return request(app.getHttpServer())
			.get(`/api/trips/${tripId}/group-status`)
			.set("Authorization", `Bearer ${token(id, role)}`);
	}
	const lossBody = (over: object = {}) => ({
		id: randomUUID(),
		memberId: lostMember,
		reason: "lost",
		note: "Rơi điện thoại khi qua suối",
		verifiedInPerson: true,
		...over,
	});
	const arrive = (over: object = {}) => post(`checkpoints/${checkpointId}/arrival`, over);
	const safe = (memberId: string) => ({ memberId, outcome: "safe" });
	const everyoneSafe = () => ({ members: [safe(lostMember), safe(otherMember)] });
	const audits = (action: string): Promise<Array<{ actor_id: string; after: object }>> =>
		db.query(
			`SELECT actor_id, "after" FROM audit_logs WHERE action = $1 AND "after"->>'tripId' = $2`,
			[action, tripId]
		);
	const visits = (): Promise<
		Array<{
			member_id: string;
			confirmation_source: string;
			device_loss_id: string | null;
			arrived_at: Date;
		}>
	> => db.query("SELECT * FROM checkpoint_visits WHERE trip_id = $1", [tripId]);
	async function tripStatus(): Promise<string> {
		const [row]: Array<{ status: string }> = await db.query(
			"SELECT status FROM trips WHERE id = $1",
			[tripId]
		);
		return row.status;
	}
	async function member(userId: string | null, status: string): Promise<string> {
		const id = randomUUID();
		await db.query(
			`INSERT INTO booking_members (id, booking_id, user_id, is_primary, member_status)
			 VALUES ($1, $2, $3, false, $4)`,
			[id, bookingId, userId, status]
		);
		return id;
	}
	async function sos(status: string): Promise<void> {
		await db.query(
			`INSERT INTO sos_alerts (id, trip_id, sender_id, emergency_type, event_time, status)
			 VALUES ($1, $2, $3, 'injury', now(), $4)`,
			[randomUUID(), tripId, camperId, status]
		);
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
			[otherHostId, "host", "Đỗ Quang Huy"],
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
		await db.query(
			`INSERT INTO checkpoints (id, route_id, name, location, radius_m, type, expected_arrival_offset, instructions, nearby_water_or_shelter, route_position)
			 VALUES ($1, $2, 'Trạm nghỉ suối Đá', ST_GeogFromText('POINT(108.22 16.1)'), 50, 'rest', 60, 'Nghỉ chân', true, 0.3)`,
			[checkpointId, routeId]
		);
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
		lostMember = await member(camperId, "joined");
		otherMember = await member(secondCamperId, "joined");
	});

	afterEach(async () => {
		if (!db?.isInitialized) return;
		await db.query(`DELETE FROM audit_logs WHERE "after"->>'tripId' = $1 OR target_id = $2`, [
			tripId,
			tripId,
		]);
		await db.query("DELETE FROM in_app_notifications WHERE trip_id = $1", [tripId]);
		await db.query("DELETE FROM sos_alerts WHERE trip_id = $1", [tripId]);
		await db.query("DELETE FROM automatic_checkpoint_visits WHERE trip_id = $1", [tripId]);
		await db.query("DELETE FROM checkpoint_arrival_contexts WHERE trip_id = $1", [tripId]);
		await db.query("DELETE FROM bookings WHERE id = $1", [bookingId]);
		await db.query("DELETE FROM trips WHERE id = $1", [tripId]);
	});

	afterAll(async () => {
		if (db?.isInitialized) {
			await db.query("DELETE FROM checkpoints WHERE id = $1", [checkpointId]);
			await db.query("DELETE FROM trekking_routes WHERE id = $1", [routeId]);
			await db.query("DELETE FROM users WHERE id = ANY($1)", [userIds]);
		}
		await app?.close();
	});

	describe("BR-498: reporting the phone", () => {
		it("records the report with its Porter, an audit entry and one Host notification", async () => {
			const result = await post("device-losses", lossBody()).expect(200);
			expect(result.body).toMatchObject({
				memberId: lostMember,
				reason: "lost",
				reportedByName: "Nguyễn Minh Sơn",
				recoveredAt: null,
			});
			expect(await audits("trip_member.device_lost")).toMatchObject([{ actor_id: porterId }]);
			const inbox = await app.get(InAppNotificationsService).list(hostId, { limit: 20 });
			expect(inbox.items.filter((item) => item.eventType === "trip.member_device_lost")).toEqual([
				expect.objectContaining({
					target: { type: "trip", tripId, title: "Khám phá rừng Sơn Trà", action: "view" },
				}),
			]);
		});

		it("stores one report when it is resent, or sent twice for the same member", async () => {
			const body = lossBody();
			const responses = await Promise.all([
				post("device-losses", body),
				post("device-losses", body),
				post("device-losses", lossBody()),
			]);
			expect(responses.map((response) => response.status)).toEqual([200, 200, 200]);
			expect(new Set(responses.map((response) => response.body.id)).size).toBe(1);
			expect(await audits("trip_member.device_lost")).toHaveLength(1);
		});

		it("rejects an unassigned Porter, a Host and a missing in-person check", async () => {
			await post("device-losses", lossBody(), outsiderId).expect(404);
			await post("device-losses", lossBody(), hostId, "host").expect(403);
			await post("device-losses", lossBody({ verifiedInPerson: false })).expect(422);
			expect(await audits("trip_member.device_lost")).toHaveLength(0);
		});

		it("rejects someone who has not checked in or is not on the Trip", async () => {
			const registered = await member(null, "registered");
			await post("device-losses", lossBody({ memberId: registered })).expect(404);
			await post("device-losses", lossBody({ memberId: randomUUID() })).expect(404);
		});

		it("accepts a late upload captured before the Trip ended, but no new report after it", async () => {
			const reportedAt = new Date(Date.now() - 60_000).toISOString();
			await post("lifecycle/end", everyoneSafe()).expect(200);
			await post("device-losses", lossBody({ reportedAt, capturedOffline: true })).expect(200);
			const late = await post("device-losses", lossBody({ memberId: otherMember })).expect(409);
			expect(late.body.code).toBe("TRIP_NOT_ONGOING");
		});
	});

	describe("BR-498: confirming a checkpoint on the member's behalf", () => {
		it("marks only the member without a phone as a proxy confirmation and audits it", async () => {
			const loss = await post("device-losses", lossBody()).expect(200);
			await arrive().expect(201);
			const rows = await visits();
			expect(rows.find((row) => row.member_id === lostMember)).toMatchObject({
				confirmation_source: "porter_proxy",
				device_loss_id: loss.body.id,
			});
			expect(rows.find((row) => row.member_id === otherMember)).toMatchObject({
				confirmation_source: "porter_group",
				device_loss_id: null,
			});
			expect(await audits("checkpoint_visit.proxy_confirmed")).toMatchObject([
				{ actor_id: porterId, after: { memberId: lostMember, hasLocation: false } },
			]);
		});

		it.each(["lost", "damaged", "out_of_battery", "no_gps"])(
			"accepts %s as the reason the phone cannot record the checkpoint",
			async (reason) => {
				await post("device-losses", lossBody({ reason })).expect(200);
				await arrive({ memberIds: [lostMember] }).expect(201);
				expect(await visits()).toMatchObject([{ confirmation_source: "porter_proxy" }]);
			}
		);

		it("rejects an unknown reason", async () => {
			await post("device-losses", lossBody({ reason: "forgot" })).expect(422);
		});

		it("does not call it a proxy confirmation without a report", async () => {
			await arrive({ memberIds: [lostMember] }).expect(201);
			expect(await visits()).toMatchObject([{ confirmation_source: "porter_group" }]);
			expect(await audits("checkpoint_visit.proxy_confirmed")).toHaveLength(0);
		});

		it("adds a late member without rewriting the first arrival time", async () => {
			const first = new Date(Date.now() - 600_000).toISOString();
			await arrive({ memberIds: [otherMember], arrivedAt: first }).expect(201);
			await post("device-losses", lossBody()).expect(200);
			await arrive().expect(201);
			await arrive().expect(201);
			const rows = await visits();
			expect(rows).toHaveLength(2);
			expect(rows.find((row) => row.member_id === otherMember)?.arrived_at.toISOString()).toBe(
				first
			);
			expect(await audits("checkpoint_visit.proxy_confirmed")).toHaveLength(1);
		});

		it("stops proxy confirmation once the phone is back, without duplicating the recovery", async () => {
			const loss = await post("device-losses", lossBody()).expect(200);
			const path = `device-losses/${loss.body.id}/recover`;
			const recovered = await post(path).expect(200);
			expect((await post(path).expect(200)).body.recoveredAt).toBe(recovered.body.recoveredAt);
			await post(path, {}, outsiderId).expect(404);
			expect(await audits("trip_member.device_recovered")).toHaveLength(1);
			await arrive().expect(201);
			expect((await visits()).every((row) => row.confirmation_source === "porter_group")).toBe(
				true
			);
			// The same member may lose the phone again.
			await post("device-losses", lossBody()).expect(200);
		});

		it("keeps the Porter confirmation but shows the Camper's own evidence when it syncs", async () => {
			await post("device-losses", lossBody()).expect(200);
			await arrive().expect(201);
			const packageId = randomUUID();
			await db.query(
				`INSERT INTO checkpoint_arrival_contexts (trip_id, route_id, route_version, package_id, package_version, checkpoints)
				 VALUES ($1, $2, 'v1', $3, 'v1', '[]')`,
				[tripId, routeId, packageId]
			);
			await db.query(
				`INSERT INTO automatic_checkpoint_visits (id, trip_id, user_id, checkpoint_id, route_id, route_version,
				 package_id, package_version, event_time, location, samples, detected_offline, fingerprint)
				 VALUES ($1, $2, $3, $4, $5, 'v1', $6, 'v1', now(), ST_GeogFromText('POINT(108.22 16.1)'), '[1,2,3]', true, 'f')`,
				[randomUUID(), tripId, camperId, checkpointId, routeId, packageId]
			);
			const result = await group().expect(200);
			const sources = Object.fromEntries(
				result.body.members.map(
					(item: { memberId: string; arrivals: Array<{ source: string }> }) => [
						item.memberId,
						item.arrivals.map((arrival) => arrival.source),
					]
				)
			);
			expect(sources).toEqual({ [lostMember]: ["automatic"], [otherMember]: ["porter_group"] });
			expect(await visits()).toHaveLength(2);
		});
	});

	describe("group status access", () => {
		it("is visible to the assigned Porter and owning Host only", async () => {
			await post("device-losses", lossBody()).expect(200);
			for (const [id, role] of [
				[porterId, "porter"],
				[hostId, "host"],
			]) {
				const result = await group(id, role).expect(200);
				expect(result.body).toMatchObject({ tripId, status: "ongoing", openSosCount: 0 });
				expect(result.body.checkpoints).toEqual([
					expect.objectContaining({ checkpointId, name: "Trạm nghỉ suối Đá", type: "rest" }),
				]);
				const lost = result.body.members.find(
					(item: { memberId: string }) => item.memberId === lostMember
				);
				expect(lost).toMatchObject({
					displayName: "Phạm Thu Trang",
					deviceLoss: { reason: "lost" },
				});
				expect(lost.deviceLoss).not.toHaveProperty("tripId");
			}
			await group(outsiderId).expect(404);
			await group(otherHostId, "host").expect(404);
			await group(camperId, "camper").expect(403);
		});
	});

	describe("BR-499: ending the Trip", () => {
		it("does not require checkpoints, so a lost phone never traps the group", async () => {
			await post("device-losses", lossBody()).expect(200);
			await post("lifecycle/end", everyoneSafe()).expect(200);
			expect(await tripStatus()).toBe("completed");
			expect(await visits()).toHaveLength(0);
			expect(await audits("trip_member.end_checked")).toHaveLength(2);
		});

		it.each([
			["no roll call", () => ({})],
			["a missing member", () => ({ members: [safe(otherMember)] })],
			["an unknown member", () => ({ members: [...everyoneSafe().members, safe(randomUUID())] })],
			[
				"a checked-in member declared absent",
				() => ({
					members: [
						safe(otherMember),
						{ memberId: lostMember, outcome: "absent", reason: "Không thấy đến điểm hẹn" },
					],
				}),
			],
		])("blocks %s and changes nothing", async (_name, body) => {
			const result = await post("lifecycle/end", body()).expect(409);
			expect(result.body.code).toBe("TRIP_MEMBERS_UNACCOUNTED");
			expect(await tripStatus()).toBe("ongoing");
			expect(await audits("trip_member.end_checked")).toHaveLength(0);
		});

		it.each([undefined, "", "   "])("requires a reason to leave early (%p)", async (reason) => {
			await post("lifecycle/end", {
				members: [safe(otherMember), { memberId: lostMember, outcome: "left_early", reason }],
			}).expect(422);
			expect(await tripStatus()).toBe("ongoing");
		});

		it("records why a member left early", async () => {
			await post("lifecycle/end", {
				members: [
					safe(otherMember),
					{ memberId: lostMember, outcome: "left_early", reason: "Xuống núi cùng người nhà" },
				],
			}).expect(200);
			const rows = await db.query(
				"SELECT outcome, reason, confirmed_by_id FROM trip_member_end_checks WHERE trip_id=$1 AND member_id=$2",
				[tripId, lostMember]
			);
			expect(rows).toEqual([
				{
					outcome: "left_early",
					reason: "Xuống núi cùng người nhà",
					confirmed_by_id: porterId,
				},
			]);
		});

		it("asks about a member who was never checked in, but not about a no-show", async () => {
			const registered = await member(null, "registered");
			await member(null, "no_show");
			await post("lifecycle/end", everyoneSafe()).expect(409);
			await post("lifecycle/end", {
				members: [
					...everyoneSafe().members,
					{ memberId: registered, outcome: "absent", reason: "Không đến điểm hẹn" },
				],
			}).expect(200);
		});

		it.each(["active", "acknowledged"])("blocks while an SOS is %s", async (status) => {
			await sos(status);
			const result = await post("lifecycle/end", everyoneSafe()).expect(409);
			expect(result.body.code).toBe("TRIP_SOS_OPEN");
			expect(await tripStatus()).toBe("ongoing");
			await db.query("UPDATE sos_alerts SET status='closed' WHERE trip_id=$1", [tripId]);
			await post("lifecycle/end", everyoneSafe()).expect(200);
		});

		it("records the roll call once under concurrent requests", async () => {
			const ends = await Promise.all([
				post("lifecycle/end", everyoneSafe()),
				post("lifecycle/end", everyoneSafe()),
			]);
			expect(ends.map((result) => result.status)).toEqual([200, 200]);
			expect(await audits("trip_member.end_checked")).toHaveLength(2);
		});

		it("rejects an unassigned Porter", async () => {
			await post("lifecycle/end", everyoneSafe(), outsiderId).expect(404);
			expect(await tripStatus()).toBe("ongoing");
		});
	});
});
