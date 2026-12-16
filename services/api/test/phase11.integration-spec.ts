import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { ValidationPipe } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { Test } from "@nestjs/testing";
import { Client } from "pg";
import request from "supertest";
import { DataSource } from "typeorm";
import { AppModule } from "../src/modules/app.module";
import { digest } from "../src/modules/route-safety/eligibility";
import { RouteSafetyRepository } from "../src/modules/route-safety/route-safety.repository";
import type { SafetyCandidate } from "../src/modules/route-safety/route-safety.types";
import type { GeoLineString } from "../src/modules/trekking-routes/entities/trekking-route.entity";
import { assertSafeTestDatabase } from "./support/assert-safe-test-database";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw Error("Test database required");
const url = new URL(databaseUrl);
const local = (u: URL) => ["localhost", "127.0.0.1"].includes(u.hostname);
const enabled = local(url) && /^\/ctms_p11_[0-9]+_test$/.test(url.pathname);
const root = "/api/trekking-routes";
(enabled ? describe : describe.skip)("Phase 1.1 isolated full schema", () => {
	let app: import("@nestjs/common").INestApplication;
	let db: DataSource;
	let host: string;
	let admin: string;
	let owner: string;
	const api = () => request(app.getHttpServer());
	const patch = (id: string, review = false) =>
		api()
			.patch(`${root}/${id}${review ? "/review" : "/submit-for-approval"}`)
			.set("Authorization", review ? admin : host)
			.send(review ? { action: "approve" } : {});
	const post = (path: string, data: object) =>
		api()
			.post(root + path)
			.set("Authorization", host)
			.send(data);
	beforeAll(async () => {
		const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
		app = mod.createNestApplication();
		app.setGlobalPrefix("api");
		app.useGlobalPipes(
			new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true })
		);
		await app.init();
		db = app.get(DataSource);
		await assertSafeTestDatabase(db);
		expect(await db.query("SELECT id FROM users LIMIT 1")).toHaveLength(0);
		for (const role of ["host", "admin"]) {
			const id = randomUUID();
			await db.query(
				"INSERT INTO users(id,email,password_hash,role,status,full_name) VALUES($1,$2,'disabled',$3,'active',$4)",
				[id, `${role}@ctms.local`, role, role === "host" ? "Nguyễn Minh Anh" : "Trần Thanh Hà"]
			);
			await db.query("INSERT INTO user_roles(user_id,role) VALUES($1,$2)", [id, role]);
			const auth = `Bearer ${mod.get(JwtService).sign({ sub: id, roles: [role] })}`;
			if (role === "host") {
				owner = id;
				host = auth;
			} else admin = auth;
		}
	}, 180000);
	afterAll(async () => {
		await app?.close();
	});
	(process.env.CTMS_BROWSER_CHECK === "1" ? it : it.skip)(
		"real browser isolated handoff",
		async () => {
			const destination = process.env.CTMS_EXTERNAL_DESTINATION?.trim();
			if (destination)
				expect(await db.query("SELECT id FROM trekking_routes LIMIT 1")).toHaveLength(0);
			const { body } = destination
				? { body: { id: null } }
				: await post("", {
						name: "H\u00e0nh tr\u00ecnh ven su\u1ed1i",
						geometry: {
							type: "LineString",
							coordinates: [
								[105, 21],
								[105.01, 21],
								[105.02, 21],
							],
						},
						difficulty: "moderate",
						expectedDurationMinutes: 360,
					}).expect(201);
			await app.listen(0, "127.0.0.1");
			const [reviewer] = await db.query("SELECT id FROM users WHERE role='admin'");
			const awaitUrl = await app.getUrl();
			const child = spawn(process.execPath, ["tests/route-browser.mjs"], {
				cwd: resolve(__dirname, "../../../apps/web"),
				stdio: ["pipe", "inherit", "inherit", "ipc"],
			});
			await new Promise<void>((ok, fail) => {
				let diagnostic = "No discovery response received";
				child.on("message", (message: { discovery?: string }) => {
					if (typeof message?.discovery === "string") diagnostic = message.discovery;
				});
				child.on("error", fail);
				child.on("close", (code) =>
					code === 0 ? ok() : fail(Error(`Browser workflow incomplete — ${diagnostic}`))
				);
				child.stdin.end(
					JSON.stringify({
						api: awaitUrl,
						destination,
						host: host.slice(7),
						admin: admin.slice(7),
						owner,
						reviewer: reviewer.id,
						id: body.id,
					})
				);
			});
			if (destination) {
				expect(
					await db.query(
						"SELECT status,ST_NPoints(route_geom::geometry)>1 AS usable FROM trekking_routes WHERE host_id=$1",
						[owner]
					)
				).toEqual([{ status: "draft", usable: true }]);
				return;
			}
			expect(
				(await db.query("SELECT status FROM trekking_routes WHERE id=$1", [body.id]))[0].status
			).toBe("active");
		},
		160000
	);
	it("Phase 1.2 evidence is scoped to owner and geometry and water crosses edge two", async () => {
		const repo = app.get(RouteSafetyRepository);
		const route = randomUUID();
		const line: GeoLineString = {
			type: "LineString",
			coordinates: [
				[105, 21],
				[105.01, 21],
				[105.02, 21],
			],
		};
		const hash = digest(line.coordinates);
		await db.query(
			`INSERT INTO trekking_routes(id,host_id,name,route_geom,length_meters,difficulty,expected_duration_minutes,status)
		 VALUES($1,$2,'Đi bộ qua thung lũng',ST_GeomFromGeoJSON($3::text)::geography,2080,'moderate',180,'draft')`,
			[route, owner, JSON.stringify(line)]
		);
		await db.query(
			`INSERT INTO route_evidence_assertions(route_id,geometry_hash,first_edge,last_edge,kind,source_type,source_ref,permission_ref,method,activity,host_id,valid_from,valid_until,verified_at)
		 VALUES($1,$2,1,1,'FIELD','synthetic','field-test','test-only','FIELD_VALIDATED','COMMERCIAL_TREKKING',$3,now()-interval '1 hour',now()+interval '1 hour',now())`,
			[route, hash, owner]
		);
		expect(await repo.evidence(route, owner, hash)).toMatchObject([
			{ first: 1, last: 1, verified: true },
		]);
		expect(await repo.evidence(route, randomUUID(), hash)).toEqual([]);
		expect(await repo.evidence(route, owner, digest([...line.coordinates].reverse()))).toEqual([]);
		const river = {
			id: "river",
			sourceType: "RESOURCE",
			hazardType: "water_river",
			geometry: {
				type: "LineString",
				coordinates: [
					[105.015, 20.99],
					[105.015, 21.01],
				],
			},
		} as SafetyCandidate;
		const rows = await repo.candidates(owner, route, line, 50, [river]);
		expect(rows.find((r) => r.id === "river")?.crossingEdges).toEqual([2]);
		expect(await repo.access(line)).toEqual([]);
	});
	it("applies all application migrations and both guards", async () => {
		expect(await db.showMigrations()).toBe(false);
		expect(
			await db.query(
				"SELECT tgname FROM pg_trigger WHERE tgname IN ('guard_trip_access','guard_trek_access') AND tgenabled='O'"
			)
		).toHaveLength(2);
	});
	it("requires real MapTiler candidates through HTTP", async () => {
		const { body } = await post("/locations/resolve", { query: "Núi Chúa" }).expect(200);
		expect(body.provider).toBe("AVAILABLE");
		expect(body.items).toContainEqual(
			expect.objectContaining({ source: "MAP", label: expect.stringMatching(/Núi Chúa/i) })
		);
	}, 10000);
	it("copies a read-only local owner route and edits only its draft", async () => {
		const sourceUrl = process.env.P11_SOURCE_URL;
		if (!sourceUrl) throw Error("Source database required");
		const source = new URL(sourceUrl);
		if (!local(source) || source.pathname === url.pathname)
			throw Error("Separate local source required");
		const client = new Client({
			connectionString: source.href,
			options: "-c default_transaction_read_only=on",
			connectionTimeoutMillis: 4000,
		});
		await client.connect();
		try {
			const read = async () =>
				(
					await client.query(
						`SELECT r.name,ST_AsGeoJSON(r.route_geom::geometry,15) AS line,r.difficulty,r.expected_duration_minutes AS duration,md5(r::text) fingerprint FROM trekking_routes r JOIN users u ON u.id=r.host_id WHERE u.email='host@ctms.local' AND r.status='active' AND r.name ILIKE '%Núi Chúa%' ORDER BY r.id`
					)
				).rows;
			const before = await read();
			expect(before).toHaveLength(1);
			const r = before[0];
			const id = randomUUID();
			await db.query(
				"INSERT INTO trekking_routes(id,host_id,name,route_geom,length_meters,difficulty,expected_duration_minutes,status) SELECT $1,$2,$3,g,ST_Length(g),$5,$6,'active' FROM (SELECT ST_GeomFromGeoJSON($4::text)::geography g) x",
				[id, owner, r.name, r.line, r.difficulty, r.duration]
			);
			const snapshot = () =>
				db.query("SELECT md5(r::text) FROM trekking_routes r WHERE id=$1", [id]);
			const original = await snapshot();
			const selection = await post("/locations/resolve", { query: "nui chua" }).expect(200);
			const { token } = selection.body.items.find((x: { source: string }) => x.source === "CTMS");
			const result = await post("/suggestions", { token }).expect(200);
			const candidate = result.body.items.find((x: { id: string }) => x.id === id);
			expect(candidate.eligible).toBe(true);
			const data = {
				name: "Khám phá rừng Bà Nà",
				geometry: candidate.geometry,
				difficulty: r.difficulty,
				expectedDurationMinutes: Math.max(600, r.duration),
			};
			const copy = await post("", { ...data, sourceRouteId: id }).expect(201);
			expect(copy.body.status).toBe("draft");
			expect(copy.body.id).not.toBe(id);
			const geometry = { ...data.geometry, coordinates: [...data.geometry.coordinates].reverse() };
			await api()
				.patch(`${root}/${copy.body.id}`)
				.set("Authorization", host)
				.send({ ...data, geometry })
				.expect(200);
			expect(
				(
					await db.query(
						"SELECT ST_OrderingEquals(route_geom::geometry,ST_Reverse((SELECT route_geom::geometry FROM trekking_routes WHERE id=$1))) AS edited FROM trekking_routes WHERE id=$2",
						[id, copy.body.id]
					)
				)[0].edited
			).toBe(true);
			expect(await snapshot()).toEqual(original);
			expect(await read()).toEqual(before);
		} finally {
			await client.end();
		}
	}, 60000);
	it("serializes closure against HTTP submission, review and trip creation and preserves locked records", async () => {
		const coordinates = [
			[108.2208, 16.0471],
			[108.2508, 16.0671],
		];
		const geometry = { type: "LineString", coordinates };
		const data = { geometry, difficulty: "moderate", expectedDurationMinutes: 300 };
		const create = async (name: string, extra: object) =>
			(await post("", { ...data, name, ...extra }).expect(201)).body.id as string;
		const id = await create("Đường ven suối", {});
		await patch(id).expect(200);
		await patch(id, true).expect(200);
		const pending = await create("Đường qua rừng", {});
		await patch(pending).expect(200);
		const drafts = await Promise.all(
			[
				{ drawing: { mode: "manual", waypoints: coordinates } },
				{ drawing: { mode: "smart", waypoints: coordinates } },
				{},
				{ sourceRouteId: id },
			].map((extra, i) => create(["Ven hồ", "Qua đèo", "Dọc suối", "Xuyên rừng"][i], extra))
		);
		const base = Date.now();
		const date = (h: number) => new Date(base + h * 3600000).toISOString();
		const trip = (title: string) =>
			api()
				.post("/api/trips")
				.set("Authorization", host)
				.send({
					routeId: id,
					title,
					tripType: "overnight",
					startsAt: date(240),
					endsAt: date(264),
					bookingDeadline: date(192),
					meetingAt: date(239),
					capacityMin: 2,
					capacityMax: 12,
					pricePerPerson: 0,
					meetingPoint: { type: "Point", coordinates: coordinates[0] },
					waypoints: coordinates.map((point, i) => ({
						type: i ? "finish" : "start",
						name: i ? "Đích" : "Khởi hành",
						location: { type: "Point", coordinates: point },
						dayNumber: i + 1,
						sequenceOrder: i + 1,
						plannedAt: date(i ? 264 : 240),
					})),
				});
		const active = (await trip("Đi bộ ven suối").expect(201)).body.id;
		await db.query("UPDATE trips SET status='ongoing' WHERE id=$1", [active]);
		const pkg = randomUUID();
		const device = randomUUID();
		await db.query(
			"INSERT INTO offline_packages(id,trip_id,package_version,generation_key,schema_version,manifest,provenance,sha256,size_bytes,artifact_key,generated_at) VALUES($1,$2,1,repeat('a',64),1,'{}','{}',repeat('b',64),1,repeat('b',64)||'.zip',now())",
			[pkg, active]
		);
		const args = [active, owner, device, pkg];
		await db.query(
			"INSERT INTO offline_package_device_reports(trip_id,user_id,device_id,package_id,status,verified_sha256,verified_at,activated_at) VALUES($1,$2,$3,$4,'active',repeat('b',64),now(),now())",
			args
		);
		await db.query(
			"INSERT INTO offline_package_departures(trip_id,user_id,device_id,package_id,locked_at) VALUES($1,$2,$3,$4,now())",
			args
		);
		const snapshot = () =>
			db.query(
				"SELECT ST_AsEWKB(r.route_geom::geometry),p.sha256,p.artifact_key,d.locked_at FROM trips t JOIN trekking_routes r ON r.id=t.route_id JOIN offline_package_departures d ON d.trip_id=t.id JOIN offline_packages p ON p.id=d.package_id WHERE t.id=$1 AND t.status='ongoing'",
				[active]
			);
		const before = await snapshot();
		expect(before).toHaveLength(1);
		const writer = db.createQueryRunner();
		await writer.startTransaction();
		try {
			await writer.query(
				`INSERT INTO route_access_decisions(authority,notice,restriction_key,evidence_url,permission_ref,reason_vi,payload,signature,action,mode,scope,scope_name,issued_at,valid_from) VALUES('synthetic','a','a','https://example.invalid','fixture','Tạm đóng','{}','fixture','BLOCKED','FOOT','SRID=4326;POLYGON((108.23 16,108.24 16,108.24 16.1,108.23 16.1,108.23 16))'::geography,'area',now(),now())`
			);
			const responses = Promise.all([
				...drafts.map((d) => patch(d)),
				patch(pending, true),
				trip("Khám phá thung lũng"),
			]);
			let waiting = 0;
			for (let i = 0; i < 100 && waiting < 6; i++) {
				await new Promise((resolve) => setTimeout(resolve, 50));
				waiting = Number(
					(
						await writer.query(
							"SELECT count(*) n FROM pg_locks WHERE relation='route_access_decisions'::regclass AND mode='ShareLock' AND NOT granted"
						)
					)[0].n
				);
			}
			await writer.commitTransaction();
			for (const result of await responses) {
				expect(result.status).toBe(409);
				expect(result.body.code).toBe("ROUTE_ACCESS_BLOCKED");
			}
			expect(waiting).toBe(6);
			expect(await snapshot()).toEqual(before);
		} finally {
			if (writer.isTransactionActive) await writer.rollbackTransaction();
			await writer.release();
		}
	}, 90000);
});
