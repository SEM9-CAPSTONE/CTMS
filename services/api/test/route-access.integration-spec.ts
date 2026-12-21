import { generateKeyPairSync, sign } from "node:crypto";
import { Client } from "pg";
import type { DataSource } from "typeorm";
import type { QueryRunner } from "typeorm";
import { RouteAccess1800400000000 } from "../src/migrations/1800400000000-RouteAccess";
import { RouteIncidentDiscovery1800700000000 } from "../src/migrations/1800700000000-RouteIncidentDiscovery";
import { SpatialIncidentResolution1800800000000 } from "../src/migrations/1800800000000-SpatialIncidentResolution";
import {
	refreshIncidentScope,
	resumeIncidentInvestigations,
} from "../src/modules/route-safety/incident-discovery";
import {
	type NoticePolicy,
	type OfficialNotice,
	recordNotice,
} from "../src/modules/route-safety/official-access";
import {
	containingDiscoveryArea,
	officialSpatialIncidents,
	resolveDiscoverySearchArea,
	resolveDiscoverySpatial,
	resolveSpatialReference,
} from "../src/modules/route-safety/spatial-incident";
import { rerouteBlockedRoute } from "../src/modules/trekking-routes/local-rerouting";
import type { Element, TrailNetwork } from "../src/modules/trekking-routes/trail-network";

it("interpolates documented Km0 along an OSM road using real PostGIS without an asserted hazard footprint", async () => {
	const connectionString = process.env.DATABASE_URL;
	if (!connectionString || !new URL(connectionString).pathname.endsWith("_test"))
		throw Error("Test database required");
	const client = new Client({ connectionString, connectionTimeoutMillis: 3000 });
	await client.connect();
	try {
		await client.query("CREATE EXTENSION IF NOT EXISTS postgis");
		const db = {
			query: async (sql: string, params?: unknown[]) => (await client.query(sql, params)).rows,
		};
		// Synthetic road and independently documented origin, not a real hazard.
		const road = "Đường Thử Nghiệm Mây Tím";
		const scope = "Rừng Thử Nghiệm|Nam Sơn";
		const bbox = [104.99, 20.99, 105.02, 21.03];
		const elements: Element[] = [
			{ type: "node", id: 1, lon: 105, lat: 21, tags: { name: "Cổng Rừng" } },
			{ type: "node", id: 2, lon: 105, lat: 21.02 },
			{ type: "way", id: 10, nodes: [1, 2], tags: { highway: "track", name: road } },
		];
		const line = {
			type: "LineString" as const,
			coordinates: [
				[105, 21.004],
				[105, 21.02],
			] as [number, number][],
		};
		const claim = <T>(value: T) => ({ value, evidenceReferences: ["E123456789abc-1"] });
		const fact = {
			sourceUrl: "https://example.invalid/incident",
			location: "Km1",
			affectedRoadOrTrail: road,
			administrativeArea: "Nam Sơn",
			incidentType: "Sạt lở",
			spatialEvidence: {
				version: 1 as const,
				status: "EVIDENCE_VALIDATED" as const,
				fields: {
					roadReference: claim(road),
					chainage: claim({ fromMeters: 1000 }),
					chainageOrigin: claim({
						name: "Cổng Rừng",
						road,
						sourceUrl: "https://example.invalid/origin",
						meters: 0 as const,
					}),
				},
			},
		};
		const [result] = await resolveDiscoverySpatial(
			db,
			line,
			scope,
			[fact],
			bbox,
			async () => elements
		);
		expect(result).toMatchObject({
			precision: "ESTIMATED_POINT",
			accuracyKind: "ORIGIN_CHAINAGE",
			geometryRole: "REFERENCE_COVERAGE",
			applicability: "POTENTIAL_APPLICABILITY",
			effect: "UNVERIFIED",
			geometry: { type: "Point" },
		});
		expect(result.blockedGeometry).toBeUndefined();
		expect(result.uncertaintyGeometry).toBeUndefined();
		const [distance] = await db.query(
			"SELECT ST_Distance(ST_SetSRID(ST_MakePoint(105,21),4326)::geography, ST_GeomFromGeoJSON($1::text)::geography) AS meters",
			[JSON.stringify(result.geometry)]
		);
		expect(Math.abs(distance.meters - 1000)).toBeLessThan(1);

		const [outside] = await resolveDiscoverySpatial(
			db,
			line,
			scope,
			[
				{
					...fact,
					location: "Km3",
					spatialEvidence: {
						...fact.spatialEvidence,
						fields: { ...fact.spatialEvidence.fields, chainage: claim({ fromMeters: 3000 }) },
					},
				},
			],
			bbox,
			async () => elements
		);
		expect(outside.precision).toBe("UNRESOLVED");
		expect(outside.geometry).toBeUndefined();
	} finally {
		await client.end();
	}
});

it("resolves only unique authorized containing areas using PostGIS", async () => {
	const connectionString = process.env.DATABASE_URL;
	if (!connectionString || !new URL(connectionString).pathname.endsWith("_test"))
		throw Error("Test database required");
	const client = new Client({ connectionString, connectionTimeoutMillis: 3000 });
	await client.connect();
	try {
		await client.query("CREATE EXTENSION IF NOT EXISTS postgis");
		const db = {
			query: async (sql: string, params?: unknown[]) => (await client.query(sql, params)).rows,
		};
		const area = {
			scopeName: "Rừng Ánh Bạc",
			name: "Rừng Ánh Bạc",
			administrativeArea: "Ngọc Sơn",
			kind: "AREA" as const,
			geometry: {
				type: "Polygon" as const,
				coordinates: [
					[
						[105, 21],
						[106, 21],
						[106, 22],
						[105, 22],
						[105, 21],
					],
				],
			},
			sourceUrl: "https://example.com/independent-boundary",
			permissionRef: "independent synthetic fixture",
		};
		expect(await containingDiscoveryArea(db, [105.5, 21.5], "Ngọc Sơn", [area])).toBe(
			"Rừng Ánh Bạc"
		);
		expect(await containingDiscoveryArea(db, [104, 21.5], "Ngọc Sơn", [area])).toBeUndefined();
		expect(await containingDiscoveryArea(db, [105.5, 21.5], "Mây Hồng", [area])).toBeUndefined();
		expect(
			await containingDiscoveryArea(db, [105.5, 21.5], "Ngọc Sơn", [{ ...area, permissionRef: "" }])
		).toBeUndefined();
		expect(
			await containingDiscoveryArea(db, [105.5, 21.5], "Ngọc Sơn", [
				area,
				{ ...area, name: "Đồi Mây Tím" },
			])
		).toBeUndefined();
	} finally {
		await client.end();
	}
});

it.each([
	{ status: "NO_RELEVANT_DATA", discoveryVersion: 2 },
	{
		status: "AVAILABLE",
		discoveryVersion: 3,
		candidateRankingVersion: 1,
		spatialVersion: 1,
		refreshClaimVersion: 5,
	},
])(
	"refreshes an outdated discovery report once before its original cache expiry: %j",
	async (previousReport) => {
		const connectionString = process.env.DATABASE_URL;
		if (!connectionString || !new URL(connectionString).pathname.endsWith("_test"))
			throw Error("Test database required");
		const client = new Client({ connectionString, connectionTimeoutMillis: 3000 });
		const token = process.env.AI_SURVIVAL_SERVICE_TOKEN;
		const fetchMock = jest.spyOn(globalThis, "fetch").mockImplementation(async () =>
			Response.json({
				status: "AVAILABLE",
				discoveryVersion: 3,
				candidateRankingVersion: 1,
				spatialVersion: 2,
				searchCoverage: "COMPLETE",
				candidates: [
					{ sourceUrl: "https://example.com/lead", geographicStatus: "ADMIN_CONTEXT_UNRESOLVED" },
				],
				validatedExtractions: [],
			})
		);
		process.env.AI_SURVIVAL_SERVICE_TOKEN = "fixture-token";
		await client.connect();
		try {
			await client.query(
				"BEGIN; CREATE TEMP TABLE route_incident_scopes(scope text PRIMARY KEY, report jsonb NOT NULL, checked_at timestamptz, next_check timestamptz NOT NULL, commercial_hold boolean NOT NULL DEFAULT false);"
			);
			await client.query(
				"INSERT INTO route_incident_scopes VALUES($1,$2,now(),now()+interval '1 hour',false)",
				[
					"Area|Region",
					JSON.stringify({
						...previousReport,
						candidates: [],
						validatedExtractions: [],
					}),
				]
			);
			const db = {
				query: async (sql: string, params?: unknown[]) => (await client.query(sql, params)).rows,
			} as unknown as DataSource;
			const [first, concurrent] = await Promise.all([
				refreshIncidentScope(db, "Area|Region"),
				refreshIncidentScope(db, "Area|Region"),
			]);
			expect(concurrent).toEqual(first);
			expect(first.status).toBe("AVAILABLE");
			expect(first.spatialVersion).toBe(2);
			expect(first.candidates).toHaveLength(1);
			expect((await refreshIncidentScope(db, "Area|Region")).discoveryVersion).toBe(3);
			expect(fetchMock).toHaveBeenCalledTimes(1);
		} finally {
			fetchMock.mockRestore();
			if (token === undefined) Reflect.deleteProperty(process.env, "AI_SURVIVAL_SERVICE_TOKEN");
			else process.env.AI_SURVIVAL_SERVICE_TOKEN = token;
			await client.query("ROLLBACK");
			await client.end();
		}
	},
	15000
);

it("persists deferred investigation, resumes an expired claim and retains leads after retry failure", async () => {
	const connectionString = process.env.DATABASE_URL;
	if (!connectionString || !new URL(connectionString).pathname.endsWith("_test"))
		throw Error("Test database required");
	const client = new Client({ connectionString, connectionTimeoutMillis: 3000 });
	const token = process.env.AI_SURVIVAL_SERVICE_TOKEN;
	const fetchMock = jest
		.spyOn(globalThis, "fetch")
		.mockResolvedValue(new Response(null, { status: 503 }));
	process.env.AI_SURVIVAL_SERVICE_TOKEN = "fixture-token";
	await client.connect();
	try {
		await client.query(`BEGIN;
CREATE TEMP TABLE route_incident_scopes(scope text PRIMARY KEY, report jsonb NOT NULL, checked_at timestamptz, next_check timestamptz NOT NULL, commercial_hold boolean NOT NULL DEFAULT false);
CREATE TEMP TABLE route_incident_bindings(scope text,route_id uuid);
CREATE TEMP TABLE route_monitor_state(route_id uuid,next_check timestamptz);
`);
		await client.query(
			"INSERT INTO route_incident_scopes VALUES($1,$2,now(),now()-interval '3 minutes',false)",
			[
				"Area|Region",
				JSON.stringify({
					status: "AVAILABLE",
					discoveryVersion: 3,
					spatialVersion: 2,
					candidateRankingVersion: 1,
					candidates: [{ sourceUrl: "https://example.com/lead" }],
					validatedExtractions: [],
					investigation: { status: "RUNNING" },
					continuationToken: "opaque",
					job: { id: "previous", budget: 2, attempts: 1 },
				}),
			]
		);
		const db = {
			query: async (sql: string, params?: unknown[]) => (await client.query(sql, params)).rows,
		} as unknown as DataSource;
		await Promise.all([resumeIncidentInvestigations(db), resumeIncidentInvestigations(db)]);
		expect(fetchMock).toHaveBeenCalledTimes(1);
		const row = (await client.query("SELECT report FROM route_incident_scopes")).rows[0].report;
		expect(row.investigation.status).toBe("FAILED");
		expect(row.candidates).toHaveLength(1);
		expect(row.continuationToken).toBeUndefined();
		const current = await refreshIncidentScope(db, "Area|Region");
		expect(current.candidates).toHaveLength(1);
		expect(current).not.toHaveProperty("claimId");
		expect(current).not.toHaveProperty("continuationToken");
	} finally {
		fetchMock.mockRestore();
		if (token === undefined) Reflect.deleteProperty(process.env, "AI_SURVIVAL_SERVICE_TOKEN");
		else process.env.AI_SURVIVAL_SERVICE_TOKEN = token;
		await client.query("ROLLBACK");
		await client.end();
	}
}, 15000);

it("returns initial leads before a continuation completes and recovers a transient provider failure", async () => {
	const connectionString = process.env.DATABASE_URL;
	if (!connectionString || !new URL(connectionString).pathname.endsWith("_test"))
		throw Error("Test database required");
	const client = new Client({ connectionString, connectionTimeoutMillis: 3000 });
	const token = process.env.AI_SURVIVAL_SERVICE_TOKEN;
	const base = {
		status: "AVAILABLE",
		discoveryVersion: 3,
		candidateRankingVersion: 1,
		spatialVersion: 2,
		candidates: [{ sourceUrl: "https://example.com/lead" }],
		validatedExtractions: [],
	};
	let release: () => void = () => undefined;
	const blocked = new Promise<void>((resolve) => {
		release = resolve;
	});
	const fetchMock = jest
		.spyOn(globalThis, "fetch")
		.mockResolvedValueOnce(
			Response.json({
				...base,
				continuationToken: "opaque",
				spatialFollowup: { status: "QUEUED", planned: 0, completed: 0 },
			})
		)
		.mockImplementationOnce(async () => {
			await blocked;
			return new Response(null, { status: 503 });
		})
		.mockResolvedValueOnce(
			Response.json({ ...base, spatialFollowup: { status: "COMPLETE", planned: 1, completed: 1 } })
		);
	process.env.AI_SURVIVAL_SERVICE_TOKEN = "fixture-token";
	await client.connect();
	try {
		await client.query(`BEGIN;
CREATE TEMP TABLE route_incident_scopes(scope text PRIMARY KEY, report jsonb NOT NULL, checked_at timestamptz, next_check timestamptz NOT NULL, commercial_hold boolean NOT NULL DEFAULT false);
CREATE TEMP TABLE route_incident_bindings(scope text,route_id uuid);
CREATE TEMP TABLE route_monitor_state(route_id uuid,next_check timestamptz);
`);
		await client.query("INSERT INTO route_incident_scopes VALUES($1,$2,NULL,now(),false)", [
			"Area|Region",
			JSON.stringify({ status: "UNAVAILABLE", candidates: [], validatedExtractions: [] }),
		]);
		const db = {
			query: async (sql: string, params?: unknown[]) => (await client.query(sql, params)).rows,
		} as unknown as DataSource;
		const initial = await refreshIncidentScope(db, "Area|Region");
		expect(initial.investigation?.status).toBe("QUEUED");
		expect(initial.candidates).toHaveLength(1);
		expect(initial).not.toHaveProperty("continuationToken");
		release();
		let queued = false;
		for (let i = 0; i < 50; i++) {
			const row = (await client.query("SELECT report FROM route_incident_scopes")).rows[0].report;
			if (row.investigation?.status === "QUEUED" && row.job?.attempts === 1) {
				queued = true;
				break;
			}
			await new Promise((resolve) => setTimeout(resolve, 15));
		}
		expect(queued).toBe(true);
		await resumeIncidentInvestigations(db);
		const finished = await refreshIncidentScope(db, "Area|Region");
		expect(finished.investigation?.status).toBe("COMPLETE");
		expect(finished.candidates).toHaveLength(1);
		expect(fetchMock.mock.calls).toHaveLength(3);
		expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).deferSpatial).toBe(true);
		expect(JSON.parse(String(fetchMock.mock.calls[2][1]?.body)).continuationToken).toBe("opaque");
	} finally {
		release();
		fetchMock.mockRestore();
		if (token === undefined) Reflect.deleteProperty(process.env, "AI_SURVIVAL_SERVICE_TOKEN");
		else process.env.AI_SURVIVAL_SERVICE_TOKEN = token;
		await client.query("ROLLBACK");
		await client.end();
	}
}, 15000);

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

it("separates commercial trip gate from route geometry and holds material unresolved discovery", async () => {
	const connectionString = process.env.DATABASE_URL;
	if (!connectionString || !new URL(connectionString).pathname.endsWith("_test"))
		throw Error("Test database required");
	const db = new Client({ connectionString, connectionTimeoutMillis: 3000 });
	await db.connect();
	try {
		await db.query(`BEGIN; CREATE SCHEMA incident_guard_${process.pid}; SET LOCAL search_path TO incident_guard_${process.pid},public;
 CREATE TABLE trekking_routes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),route_geom geography(LineString,4326),status text);
 CREATE TABLE trips(route_id uuid,starts_at timestamptz,ends_at timestamptz,status text);
 INSERT INTO trekking_routes(route_geom,status) VALUES('SRID=4326;LINESTRING(105 21,106 21)','draft');`);
		const runner = { query: (sql: string) => db.query(sql) } as unknown as QueryRunner;
		await new RouteAccess1800400000000().up(runner);
		await new RouteIncidentDiscovery1800700000000().up(runner);
		await db.query(`INSERT INTO route_access_decisions(authority,notice,restriction_key,evidence_url,permission_ref,reason_vi,payload,signature,action,mode,scope,scope_name,issued_at,valid_from)
 VALUES('fixture','ban','ban','https://example.invalid/commercial','fixture','Commercial prohibition','{"claim":"COMMERCIAL_PROHIBITION"}','fixture','BLOCKED','ALL','SRID=4326;POLYGON((105.4 20,105.6 20,105.6 22,105.4 22,105.4 20))'::geography,'area',now(),now()-interval '1 hour')`);
		await db.query("UPDATE trekking_routes SET status='pending_approval'");
		await db.query("UPDATE trekking_routes SET status='active'");
		const trip =
			"INSERT INTO trips SELECT id,now(),now()+interval '1 day','pending_approval' FROM trekking_routes";
		await db.query("SAVEPOINT reject_commercial");
		await expect(db.query(trip)).rejects.toMatchObject({ code: "PT401", message: "BLOCKED" });
		await db.query("ROLLBACK TO reject_commercial");
		await db.query(`INSERT INTO route_access_decisions(authority,notice,restriction_key,evidence_url,permission_ref,reason_vi,payload,signature,action,mode,scope,scope_name,issued_at,valid_from,supersedes)
 SELECT authority,'reopen',restriction_key,evidence_url,permission_ref,'Reopened','{"claim":"COMMERCIAL_REOPEN"}',signature,'REOPEN',mode,NULL,scope_name,now()+interval '1 second',now(),revision FROM route_access_decisions WHERE notice='ban'`);
		await db.query(
			"INSERT INTO route_incident_scopes(scope,commercial_hold,checked_at) VALUES('Independent area|Region',true,now())"
		);
		await db.query(
			"INSERT INTO route_incident_bindings SELECT id,'Independent area|Region' FROM trekking_routes"
		);
		await db.query("SAVEPOINT hold_discovery");
		await expect(db.query(trip)).rejects.toMatchObject({ code: "PT401", message: "HOLD" });
		await db.query("ROLLBACK TO hold_discovery");
		await db.query("UPDATE route_incident_scopes SET commercial_hold=false");
		await db.query(trip);
	} finally {
		await db.query("ROLLBACK");
		await db.end();
	}
}, 15000);

it("resolves signed calibrated chainage on original road and preserves separate spatial access gates", async () => {
	const connectionString = process.env.DATABASE_URL;
	if (!connectionString || !new URL(connectionString).pathname.endsWith("_test"))
		throw Error("Test database required");
	const client = new Client({ connectionString, connectionTimeoutMillis: 3000 });
	await client.connect();
	const previous = process.env.ROUTE_SPATIAL_REFERENCE_CATALOG;
	const previousReuse = process.env.ROUTE_OSM_REUSE_POLICY;
	try {
		await client.query(`BEGIN; CREATE SCHEMA spatial_test_${process.pid}; SET LOCAL search_path TO spatial_test_${process.pid},public;
        CREATE TABLE trekking_routes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),route_geom geography(LineString,4326),status text);
        CREATE TABLE trips(route_id uuid,starts_at timestamptz,ends_at timestamptz,status text);`);
		const runner = { query: (sql: string) => client.query(sql) } as unknown as QueryRunner;
		await new RouteAccess1800400000000().up(runner);
		await new RouteIncidentDiscovery1800700000000().up(runner);
		await new SpatialIncidentResolution1800800000000().up(runner);
		const query = async (sql: string, params?: unknown[]) => (await client.query(sql, params)).rows;
		const db = {
			query,
			transaction: async (fn: (m: unknown) => unknown) => fn({ query }),
		} as unknown as DataSource;
		const { publicKey, privateKey } = generateKeyPairSync("ed25519");
		const area = {
			type: "Polygon" as const,
			coordinates: [
				[
					[104.99, 20.99],
					[105.01, 20.99],
					[105.01, 21.02],
					[104.99, 21.02],
					[104.99, 20.99],
				],
			] as [number, number][][],
		};
		const line = {
			type: "LineString" as const,
			coordinates: [
				[105, 21],
				[105, 21.01],
			] as [number, number][],
		};
		const scopeName = "Khu Rừng Xanh";
		const policy: NoticePolicy = {
			authority: "fixture",
			origin: "https://example.invalid",
			permission: "fixture permission",
			scopeName,
			boundary: area,
			freshnessHours: 48,
			publicKey: publicKey.export({ type: "spki", format: "pem" }).toString(),
			allowedClaims: ["OBSTRUCTION", "COMMERCIAL_PROHIBITION"],
		};
		process.env.ROUTE_SPATIAL_REFERENCE_CATALOG = JSON.stringify([
			{
				scopeName,
				administrativeArea: "Nam Sơn",
				kind: "CHAINAGE",
				name: "Đường Sườn Núi",
				geometry: line,
				permissionRef: "fixture survey",
				sourceUrl: "https://example.invalid/alignment",
				chainage: { startMeters: 8000, endMeters: 9000, linearCalibration: true },
			},
		]);
		const spatialReference = {
			kind: "CHAINAGE" as const,
			name: "Đường Sườn Núi",
			fromMeters: 8500,
		};
		const resolved = await resolveSpatialReference(db, scopeName, spatialReference);
		expect(resolved?.precision).toBe("VERIFIED_POINT");
		expect(resolved?.geometry.type).toBe("Point");
		const lead = {
			sourceUrl: "https://example.invalid/incident",
			geographicStatus: "LOCATION_CANDIDATE_REVIEW",
			searchScopes: [`${scopeName}|Nam Sơn`],
			physicalSearchSignal: true,
		};
		const searchArea = await resolveDiscoverySearchArea(
			db,
			line,
			`${scopeName}|Nam Sơn`,
			[lead],
			[104.99, 20.99, 105.01, 21.02]
		);
		expect(searchArea).toMatchObject({
			category: "INFORMATION",
			precision: "UNRESOLVED",
			applicability: "UNRESOLVED_SCOPE",
			effect: "UNVERIFIED",
		});
		expect(searchArea?.blockedGeometry).toBeUndefined();
		expect(searchArea?.geometry).toBeUndefined();
		const mappedLead = await resolveDiscoverySpatial(db, line, `${scopeName}|Nam Sơn`, [
			{
				sourceUrl: lead.sourceUrl,
				location: "Km8+500",
				affectedRoadOrTrail: "Đường Sườn Núi",
				administrativeArea: "Nam Sơn",
				incidentType: "sạt lở",
				spatialEvidence: {
					version: 1,
					status: "EVIDENCE_VALIDATED",
					fields: {
						roadReference: { value: "Đường Sườn Núi", evidenceReferences: ["E123456789abc-1"] },
						chainage: { value: { fromMeters: 8500 }, evidenceReferences: ["E123456789abc-1"] },
					},
				},
			},
		]);
		expect(mappedLead).toEqual([
			expect.objectContaining({
				precision: "VERIFIED_POINT",
				applicability: "POTENTIAL_APPLICABILITY",
				effect: "UNVERIFIED",
				geometry: resolved?.geometry,
			}),
		]);
		expect(mappedLead[0].blockedGeometry).toBeUndefined();
		const notice: OfficialNotice = {
			authority: "fixture",
			notice: "physical",
			restrictionKey: "road",
			scopeName,
			url: "https://example.invalid/physical",
			reasonVi: "Đường hư hỏng",
			issuedAt: new Date(Date.now() - 60000).toISOString(),
			validFrom: new Date(Date.now() - 60000).toISOString(),
			mode: "FOOT",
			claim: "OBSTRUCTION",
			precision: "EXACT",
			spatialReference,
		};
		const signed = async (n: OfficialNotice) => {
			const payload = JSON.stringify(n);
			return recordNotice(
				db,
				{ payload, signature: sign(null, Buffer.from(payload), privateKey).toString("base64") },
				[policy]
			);
		};
		expect((await signed(notice)).action).toBe("BLOCKED");
		expect(
			(
				await signed({
					...notice,
					notice: "commercial",
					restrictionKey: "commercial",
					mode: "ALL",
					claim: "COMMERCIAL_PROHIBITION",
					precision: "AREA",
					spatialReference: undefined,
					url: "https://example.invalid/commercial",
				})
			).action
		).toBe("BLOCKED");
		const mapped = await officialSpatialIncidents(db, line);
		expect(mapped.find((i) => i.category === "PHYSICAL")).toMatchObject({
			precision: "VERIFIED_POINT",
			applicability: "CONFIRMED_INTERSECTION",
			effect: "BLOCKED",
			blockedGeometry: expect.anything(),
		});
		expect(mapped.find((i) => i.category === "COMMERCIAL")).toMatchObject({
			precision: "VERIFIED_AREA",
			effect: "BLOCKED",
			blockedGeometry: null,
		});
		// Same road, longer original itinerary and a separately authorized synthetic network.
		// The commercial area covers both alternatives; only the physical point is an exclusion.
		process.env.ROUTE_OSM_REUSE_POLICY = "independent fixture permission";
		const positions: [number, number][] = [
			[105, 20.998],
			[105, 21],
			[105, 21.01],
			[105, 21.012],
			[105.002, 21.005],
		];
		const networkNodes: Element[] = positions.map(([lon, lat], i) => ({
			type: "node",
			id: i + 1,
			lon,
			lat,
		}));
		const networkWays: Element[] = [
			{ type: "way", id: 10, nodes: [1, 2, 3, 4], tags: { highway: "path", foot: "yes" } },
			{ type: "way", id: 11, nodes: [2, 5, 3], tags: { highway: "path", foot: "yes" } },
		];
		const network = {
			read: async () => [...networkNodes, ...networkWays],
		} as unknown as TrailNetwork;
		const original = { type: "LineString" as const, coordinates: positions.slice(0, 4) };
		const detour = await rerouteBlockedRoute(db, network, original, [positions[0], positions[3]]);
		expect(detour?.mode).toBe("LOCAL");
		expect(detour?.geometry.coordinates).toEqual([
			positions[0],
			positions[1],
			positions[4],
			positions[2],
			positions[3],
		]);
		if (!detour) throw new Error("Expected a verified detour");
		expect(
			(await officialSpatialIncidents(db, detour.geometry)).some(
				(i) => i.category === "PHYSICAL" && i.effect === "BLOCKED"
			)
		).toBe(false);

		expect(
			(
				await signed({
					...notice,
					notice: "unknown",
					restrictionKey: "unknown",
					spatialReference: { ...spatialReference, fromMeters: 12000 },
				})
			).action
		).toBe("WARN_ONLY");
		await client.query(
			"INSERT INTO trekking_routes(route_geom,status) VALUES(ST_GeomFromGeoJSON($1)::geography,'draft')",
			[JSON.stringify(line)]
		);
		await client.query("SAVEPOINT check_approval");
		await expect(
			client.query("UPDATE trekking_routes SET status='pending_approval'")
		).rejects.toMatchObject({ code: "PT401" });
		await client.query("ROLLBACK TO check_approval");
	} finally {
		if (previous === undefined)
			Reflect.deleteProperty(process.env, "ROUTE_SPATIAL_REFERENCE_CATALOG");
		else process.env.ROUTE_SPATIAL_REFERENCE_CATALOG = previous;
		if (previousReuse === undefined) Reflect.deleteProperty(process.env, "ROUTE_OSM_REUSE_POLICY");
		else process.env.ROUTE_OSM_REUSE_POLICY = previousReuse;
		await client.query("ROLLBACK");
		await client.end();
	}
}, 15000);
