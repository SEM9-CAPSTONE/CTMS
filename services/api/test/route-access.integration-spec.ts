import { Client } from "pg";
import type { QueryRunner } from "typeorm";
import { RouteAccess1800400000000 } from "../src/migrations/1800400000000-RouteAccess";

it("synthetic area restrictions guard every geometry origin, trip and matching reopening", async () => {
	const connectionString = process.env.DATABASE_URL;
	if (!connectionString) throw Error("Test database required");
	if (!new URL(connectionString).pathname.endsWith("_test")) throw Error("Test database required");
	const db = new Client({ connectionString, connectionTimeoutMillis: 3000 });
	await db.connect();
	try {
		await db.query(`BEGIN;
 CREATE SCHEMA guard_test_${process.pid};
 SET LOCAL search_path TO guard_test_${process.pid},public;
 CREATE TABLE trekking_routes(id uuid primary key default gen_random_uuid(),route_geom geography(LineString,4326),status text);
 CREATE TABLE trips(route_id uuid,starts_at timestamptz,ends_at timestamptz,status text);
 INSERT INTO trekking_routes(route_geom,status) VALUES('SRID=4326;LINESTRING(105 21,106 21)','active');`);
		await new RouteAccess1800400000000().up({
			query: (sql: string) => db.query(sql),
		} as unknown as QueryRunner);
		const blocked = async (sql: string) => {
			await db.query("SAVEPOINT attempt");
			await expect(db.query(sql)).rejects.toMatchObject({ code: "PT401" });
			await db.query("ROLLBACK TO attempt");
		};
		const insert =
			"INSERT INTO route_access_decisions(authority,notice,restriction_key,evidence_url,permission_ref,reason_vi,payload,signature,action,mode,scope,scope_name,issued_at,valid_from,supersedes)";
		await db.query(
			`${insert} SELECT 'fixture',k,k,'https://example.invalid','test','Tạm đóng','{}','fixture','BLOCKED','FOOT','SRID=4326;POLYGON((105.4 20,105.6 20,105.6 22,105.4 22,105.4 20))'::geography,'area',now()-interval '1 hour',now()-interval '1 hour',NULL::bigint FROM unnest(array['a','b']) k`
		);
		await blocked(
			"INSERT INTO trips SELECT id,now(),now()+interval '1 day','draft' FROM trekking_routes"
		);
		for (const origin of ["manual", "import", "suggestion"]) {
			await db.query(
				"INSERT INTO trekking_routes(route_geom,status) SELECT route_geom,'draft' FROM trekking_routes WHERE status='active'"
			);
			await blocked(
				`UPDATE trekking_routes SET status='pending_approval' WHERE status='draft' /* ${origin} */`
			);
		}
		const reopen = async (key: string) =>
			db.query(
				`${insert} SELECT authority,'open',restriction_key,evidence_url,permission_ref,reason_vi,payload,signature,'REOPEN',mode,NULL,scope_name,now(),now(),revision FROM route_access_decisions WHERE notice=$1`,
				[key]
			);
		await reopen("a");
		await blocked("UPDATE trekking_routes SET status='active' WHERE status='draft'");
		await reopen("b");
		await db.query("UPDATE trekking_routes SET status='pending_approval' WHERE status='draft'");
	} finally {
		await db.query("ROLLBACK");
		await db.end();
	}
}, 15000);
