import { randomUUID } from "node:crypto";
import { DataSource, type QueryRunner } from "typeorm";
import { ActiveTripContextSource } from "../src/modules/ai-answers/active-trip-context";

describe("current chat trip participation SQL", () => {
	let db: DataSource;
	let runner: QueryRunner;
	let source: ActiveTripContextSource;
	const actor = randomUUID();
	const host = randomUUID();
	const route = randomUUID();
	const trip = randomUUID();
	const booking = randomUUID();

	beforeAll(async () => {
		const url = process.env.TEST_DATABASE_URL ?? "postgresql://ctms:ctms@127.0.0.1:5432/ctms_test";
		if (!new URL(url).pathname.endsWith("_test")) throw new Error("Requires a test database");
		db = await new DataSource({ type: "postgres", url, connectTimeoutMS: 3000 }).initialize();
		runner = db.createQueryRunner();
		await runner.connect();
		source = new ActiveTripContextSource({ query: runner.query.bind(runner) } as DataSource);
	});
	afterAll(async () => {
		await runner?.release();
		if (db?.isInitialized) await db.destroy();
	});
	beforeEach(async () => {
		await runner.startTransaction();
		// Temporary tables shadow public tables on this connection; no seed/accounts are changed.
		await runner.query(`
		 CREATE TEMP TABLE users(id uuid,full_name text) ON COMMIT DROP;
		 CREATE TEMP TABLE trekking_routes(id uuid,name text,length_meters float8) ON COMMIT DROP;
		 CREATE TEMP TABLE trips(id uuid,host_id uuid,route_id uuid,title text,status text,
		   starts_at timestamptz,ends_at timestamptz,meeting_at timestamptz) ON COMMIT DROP;
		 CREATE TEMP TABLE bookings(id uuid,trip_id uuid,user_id uuid,status text) ON COMMIT DROP;
		 CREATE TEMP TABLE booking_members(booking_id uuid,user_id uuid,member_status text,left_at timestamptz) ON COMMIT DROP;
		 CREATE TEMP TABLE trip_porters(trip_id uuid,porter_id uuid,status text) ON COMMIT DROP;
		 CREATE TEMP TABLE trip_waypoints(id uuid,trip_id uuid,name text,day_number int,sequence_order int,planned_at timestamptz) ON COMMIT DROP;
		`);
		await runner.query("INSERT INTO users VALUES($1,'Nguyễn Minh Anh')", [host]);
		await runner.query("INSERT INTO trekking_routes VALUES($1,'Đỉnh Bàn Cờ',6500)", [route]);
		await runner.query(
			"INSERT INTO trips VALUES($1,$2,$3,'Khám phá bán đảo Sơn Trà','ongoing',now(),now()+interval '1 day',null)",
			[trip, host, route]
		);
		await runner.query("INSERT INTO bookings VALUES($1,$2,$3,'confirmed')", [booking, trip, host]);
	});
	afterEach(async () => {
		if (runner?.isTransactionActive) await runner.rollbackTransaction();
	});

	it("requires the actual member, including a companion who did not buy the booking", async () => {
		expect(await source.resolve(actor)).toEqual({ status: "NONE" });
		await runner.query("INSERT INTO booking_members VALUES($1,$2,'joined',null)", [booking, actor]);
		expect(await source.resolve(actor)).toMatchObject({
			status: "ACTIVE",
			trip: { title: "Khám phá bán đảo Sơn Trà", waypointCount: 0 },
		});
	});
	it.each(["removed", "left", "no_show"])("excludes %s members", async (status) => {
		await runner.query("INSERT INTO booking_members VALUES($1,$2,$3,null)", [
			booking,
			actor,
			status,
		]);
		expect(await source.resolve(actor)).toEqual({ status: "NONE" });
	});
	it("rechecks booking cancellation and trip completion", async () => {
		await runner.query("INSERT INTO booking_members VALUES($1,$2,'registered',null)", [
			booking,
			actor,
		]);
		expect((await source.resolve(actor)).status).toBe("ACTIVE");
		await runner.query("UPDATE bookings SET status='cancelled'");
		expect((await source.resolve(actor)).status).toBe("NONE");
		await runner.query("UPDATE bookings SET status='confirmed'");
		await runner.query("UPDATE trips SET status='completed'");
		expect((await source.resolve(actor)).status).toBe("NONE");
	});
	it("requires assigned porter status and recognizes the owning host", async () => {
		expect((await source.resolve(host)).status).toBe("ACTIVE");
		await runner.query("INSERT INTO trip_porters VALUES($1,$2,'assigned')", [trip, actor]);
		expect((await source.resolve(actor)).status).toBe("ACTIVE");
		await runner.query("UPDATE trip_porters SET status='cancelled'");
		expect((await source.resolve(actor)).status).toBe("NONE");
	});
});
