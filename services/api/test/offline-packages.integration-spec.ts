import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { ConfigService } from "@nestjs/config";
import { Test } from "@nestjs/testing";
import { unzipSync } from "fflate";
import { DataSource, type EntityManager } from "typeorm";
import { CreateKnowledgeChunks1794100000000 } from "../src/migrations/1794100000000-CreateKnowledgeChunks";
import { CreateOfflinePackages1794200000000 } from "../src/migrations/1794200000000-CreateOfflinePackages";
import { CreatePackageActivationPolicy1795100000000 } from "../src/migrations/1795100000000-CreatePackageActivationPolicy";
import { TrackOfflinePackageImpacts1796600000000 } from "../src/migrations/1796600000000-TrackOfflinePackageImpacts";
import { ApproveSurvivalDocumentProcessing1796700000000 } from "../src/migrations/1796700000000-ApproveSurvivalDocumentProcessing";
import { ShareKnowledgeEmbeddings1797200000000 } from "../src/migrations/1797200000000-ShareKnowledgeEmbeddings";
import { PublishedOfflineKnowledge1799100000000 } from "../src/migrations/1799100000000-PublishedOfflineKnowledge";
import { ReconcileOfflineKnowledgeSchema1799100000001 } from "../src/migrations/1799100000001-ReconcileOfflineKnowledgeSchema";
import { RecoverOfflinePackageHazardSources1799200000000 } from "../src/migrations/1799200000000-RecoverOfflinePackageHazardSources";
import { TrackOfflinePackageWeatherEvidence1799400000000 } from "../src/migrations/1799400000000-TrackOfflinePackageWeatherEvidence";
import { KnowledgeChunksRepository } from "../src/modules/knowledge-chunks/knowledge-chunks.repository";
import { OfflinePackageAccessRepository } from "../src/modules/offline-package-download/offline-package-access.repository";
import { OfflinePackageDownloadService } from "../src/modules/offline-package-download/offline-package-download.service";
import { OfflinePackagesModule } from "../src/modules/offline-packages/offline-packages.module";
import { OfflinePackagesRepository } from "../src/modules/offline-packages/offline-packages.repository";
import { OfflinePackagesService } from "../src/modules/offline-packages/offline-packages.service";
import {
	MAX_ATTEMPTS,
	OfflineSafetySources,
	type PackageCore,
	PackageFailure,
	type PackageJob,
	PackageJobStatus,
	PackageReason,
	type PackageSafetyInputs,
} from "../src/modules/offline-packages/offline-packages.types";
import { OfflinePackagesWorker } from "../src/modules/offline-packages/offline-packages.worker";
import { UnavailableOfflineSafetySources } from "../src/modules/offline-packages/offline-safety-sources";
import { PackageActivationService } from "../src/modules/offline-packages/package-activation.service";
import { PackageArtifactBuilder } from "../src/modules/offline-packages/package-artifact.builder";
import { LocalPackageArtifactStorage } from "../src/modules/offline-packages/package-artifact.storage";
import { PackageCoreReader } from "../src/modules/offline-packages/package-core.reader";
import { UnavailablePackageFreshnessSource } from "../src/modules/offline-packages/package-freshness.source";
import { readGovernmentEvidence } from "../src/modules/offline-packages/package-government-evidence";
import {
	ApprovedGuidanceSelector,
	EligibleHazardResolver,
	PackageEligibilityValidator,
	TripSafetyContextResolver,
} from "../src/modules/offline-packages/package-policy";
import { publishedTripConditions } from "../src/modules/offline-packages/package-trip-conditions";
import { NchmfSafetyService } from "../src/modules/route-safety/nchmf-safety.service";
import type {
	SafetyCandidate,
	SafetyGeometry,
} from "../src/modules/route-safety/route-safety.types";
import { VndmsSafetyService } from "../src/modules/route-safety/vndms-safety.service";
import { TripStatus } from "../src/modules/trips/entities/trip.entity";
import { assertSafeTestDatabase } from "./support/assert-safe-test-database";
import { fictionalPackageSafety } from "./support/offline-package-fixture";

// Real PostgreSQL/PostGIS and real migration, queue, transactions and filesystem.
// Minimal core tables isolate this suite. Fictional upstream approvals live only in this schema.
class FictionalDatabaseSources extends OfflineSafetySources {
	async read(
		manager: EntityManager,
		_core: PackageCore,
		lock: boolean
	): Promise<PackageSafetyInputs> {
		const rows: { inputs: PackageSafetyInputs }[] = await manager.query(
			`SELECT inputs FROM test_safety_revision WHERE id=1${lock ? " FOR SHARE" : ""}`
		);
		return rows[0].inputs;
	}
}

describe("CTMS-052 PostgreSQL publication, fencing and immutable artifacts", () => {
	const schema = `ctms52_${randomUUID().replace(/-/g, "")}`;
	const testRoot = resolve(__dirname, "../test-results");
	let db: DataSource;
	let root: string;
	let oldRoot: string | undefined;
	let repo: OfflinePackagesRepository;
	let service: OfflinePackagesService;
	let storage: LocalPackageArtifactStorage;
	let tripId: string;
	let routeId: string;
	const sources = new FictionalDatabaseSources();
	function generator(source: OfflineSafetySources = sources): OfflinePackagesService {
		return new OfflinePackagesService(
			db,
			repo,
			new PackageCoreReader(),
			source,
			new TripSafetyContextResolver(),
			new EligibleHazardResolver(),
			new ApprovedGuidanceSelector(),
			new PackageEligibilityValidator(),
			new PackageArtifactBuilder(),
			storage,
			new PackageActivationService(
				db,
				new UnavailablePackageFreshnessSource(),
				storage,
				new PackageArtifactBuilder()
			)
		);
	}
	beforeAll(async () => {
		const url = process.env.TEST_DATABASE_URL ?? "postgresql://ctms:ctms@127.0.0.1:5432/ctms_test";
		if (!new URL(url).pathname.endsWith("_test")) throw new Error("Requires a test database");
		db = new DataSource({
			type: "postgres",
			url,
			extra: { options: `-c search_path=${schema},public`, connectionTimeoutMillis: 3000 },
		});
		await db.initialize();
		await assertSafeTestDatabase(db);
		await db.query(`CREATE EXTENSION IF NOT EXISTS postgis; CREATE SCHEMA ${schema}`);
		await db.query(`
		 CREATE TABLE users(id uuid PRIMARY KEY);
		 CREATE TABLE trekking_routes(id uuid PRIMARY KEY,route_geom geography(LineString,4326));
		 CREATE TABLE trips(id uuid PRIMARY KEY,route_id uuid NOT NULL REFERENCES trekking_routes(id),status text NOT NULL,trip_type text NOT NULL,starts_at timestamptz NOT NULL,ends_at timestamptz NOT NULL,host_id uuid);
		 CREATE TABLE trip_porters(trip_id uuid,porter_id uuid,status text);
		 CREATE TABLE bookings(id uuid PRIMARY KEY,trip_id uuid,status text);
		 CREATE TABLE booking_members(booking_id uuid,user_id uuid,member_status text,left_at timestamptz);
		 CREATE TABLE checkpoints(id uuid PRIMARY KEY,route_id uuid NOT NULL REFERENCES trekking_routes(id),name text,type text,location geography(Point,4326),radius_m integer,expected_arrival_offset integer,instructions text,route_position double precision);
		 CREATE TABLE trip_waypoints(id uuid PRIMARY KEY,trip_id uuid NOT NULL REFERENCES trips(id),checkpoint_id uuid,type text,name text,location geography(Point,4326),day_number integer,sequence_order integer,planned_at timestamptz,duration_minutes integer);
		 CREATE TABLE test_safety_revision(id integer PRIMARY KEY,inputs jsonb NOT NULL);
		 CREATE TABLE weather_risk_rules(id uuid PRIMARY KEY,temp_low_yellow float8,temp_high_yellow float8);
		 CREATE TABLE trip_weather_forecasts(id uuid PRIMARY KEY,trip_id uuid,route_id uuid,
		  status text,trip_starts_at timestamptz,trip_ends_at timestamptz,forecast_from timestamptz,
		  forecast_to timestamptz,worst_reading jsonb,rule_version_id uuid,
		  checked_at timestamptz,created_at timestamptz);
		`);
		const runner = db.createQueryRunner();
		try {
			await new CreateOfflinePackages1794200000000().up(runner);
			await new CreatePackageActivationPolicy1795100000000().up(runner);
			await new TrackOfflinePackageImpacts1796600000000().up(runner);
			await new TrackOfflinePackageWeatherEvidence1799400000000().up(runner);
		} finally {
			await runner.release();
		}
		oldRoot = process.env.OFFLINE_PACKAGE_STORAGE_ROOT;
		await mkdir(testRoot, { recursive: true });
		root = await mkdtemp(join(testRoot, "ctms52-integration-"));
		process.env.OFFLINE_PACKAGE_STORAGE_ROOT = root;
		repo = new OfflinePackagesRepository(db);
		storage = new LocalPackageArtifactStorage();
		service = generator();
	}, 30000);
	afterAll(async () => {
		if (db?.isInitialized) {
			await assertSafeTestDatabase(db);
			await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
			await db.destroy();
		}
		if (root) {
			if (dirname(root) !== testRoot) throw new Error("Unexpected cleanup path");
			await rm(root, { recursive: true, force: true });
		}
		if (oldRoot === undefined) Reflect.deleteProperty(process.env, "OFFLINE_PACKAGE_STORAGE_ROOT");
		else process.env.OFFLINE_PACKAGE_STORAGE_ROOT = oldRoot;
	});
	beforeEach(async () => {
		jest.restoreAllMocks();
		const current: { schema: string }[] = await db.query("SELECT current_schema() AS schema");
		if (current[0].schema !== schema)
			throw new Error("Refusing cleanup outside the private test schema");
		// Only the private schema is truncated; READY immutability forbids individual deletion.
		await db.query(
			"TRUNCATE offline_package_audit,offline_package_artifact_cleanup,offline_package_jobs,offline_packages,trip_waypoints,checkpoints,trips,trekking_routes,test_safety_revision,trip_weather_forecasts,weather_risk_rules CASCADE"
		);
		await db.query("INSERT INTO test_safety_revision VALUES(1,$1::jsonb)", [
			JSON.stringify(fictionalPackageSafety()),
		]);
		routeId = randomUUID();
		tripId = randomUUID();
		await db.query(
			"INSERT INTO trekking_routes VALUES($1,ST_GeogFromText('SRID=4326;LINESTRING(108 16,108.01 16.01)'))",
			[routeId]
		);
		await db.query(
			"INSERT INTO trips VALUES($1,$2,'draft','day_trip','2026-12-01T01:00:00Z','2026-12-01T10:00:00Z')",
			[tripId, routeId]
		);
		await db.query(
			"INSERT INTO checkpoints VALUES($1,$2,'Checkpoint','rest',ST_GeogFromText('SRID=4326;POINT(108 16)'),30,10,'Fictional instructions',0.5)",
			[randomUUID(), routeId]
		);
		for (const [index, type] of ["start", "finish"].entries())
			await db.query(
				"INSERT INTO trip_waypoints VALUES($1,$2,NULL,$3,'Waypoint',ST_GeogFromText('SRID=4326;POINT(108 16)'),1,$4,$5,0)",
				[randomUUID(), tripId, type, index, index ? "2026-12-01T10:00:00Z" : "2026-12-01T01:00:00Z"]
			);
	});
	async function publish(): Promise<void> {
		await db.query("UPDATE trips SET status='published' WHERE id=$1", [tripId]);
	}
	it("requeues a core-blocked itinerary once per revision and never retries unrelated blockers", async () => {
		await publish();
		await db.query("UPDATE trips SET ends_at=clock_timestamp()+interval '1 day' WHERE id=$1", [
			tripId,
		]);
		const bookingId = randomUUID();
		await db.query("INSERT INTO bookings VALUES($1,$2,'confirmed')", [bookingId, tripId]);
		try {
			await repo.request(tripId, "initial");
			await db.query(
				`UPDATE offline_package_jobs SET status='BLOCKED',reason_codes='["CORE_INCOMPLETE"]'::jsonb WHERE trip_id=$1`,
				[tripId]
			);
			await db.query("DELETE FROM checkpoints WHERE route_id=$1", [routeId]);
			await repo.queueInitialPackagesForConfirmedTrips();
			let rows = await db.query(
				"SELECT id FROM offline_package_jobs WHERE trip_id=$1 AND request_key LIKE 'waypoint-core-v1:%'",
				[tripId]
			);
			expect(rows).toHaveLength(1);
			await db.query(
				`UPDATE offline_package_jobs SET status='BLOCKED',reason_codes='["CORE_INCOMPLETE"]'::jsonb WHERE id=$1`,
				[rows[0].id]
			);
			await repo.queueInitialPackagesForConfirmedTrips();
			rows = await db.query(
				"SELECT id FROM offline_package_jobs WHERE trip_id=$1 AND request_key LIKE 'waypoint-core-v1:%'",
				[tripId]
			);
			expect(rows).toHaveLength(1);
			await db.query(
				"UPDATE trip_waypoints SET planned_at=planned_at+interval '1 minute' WHERE trip_id=$1",
				[tripId]
			);
			await repo.queueInitialPackagesForConfirmedTrips();
			rows = await db.query(
				"SELECT id FROM offline_package_jobs WHERE trip_id=$1 AND request_key LIKE 'waypoint-core-v1:%'",
				[tripId]
			);
			expect(rows).toHaveLength(2);
			await db.query(
				`UPDATE offline_package_jobs SET status='BLOCKED',reason_codes='["GUIDANCE_COVERAGE_INCOMPLETE"]'::jsonb WHERE trip_id=$1`,
				[tripId]
			);
			await db.query(
				"UPDATE trip_waypoints SET planned_at=planned_at+interval '1 minute' WHERE trip_id=$1",
				[tripId]
			);
			await repo.queueInitialPackagesForConfirmedTrips();
			expect(
				await db.query(
					"SELECT id FROM offline_package_jobs WHERE trip_id=$1 AND request_key LIKE 'waypoint-core-v1:%'",
					[tripId]
				)
			).toHaveLength(2);
		} finally {
			await db.query("DELETE FROM bookings WHERE id=$1", [bookingId]);
		}
	});
	async function claim(): Promise<PackageJob> {
		const job = await repo.claim();
		if (!job) throw new Error("Expected durable request");
		return job;
	}
	async function updateSafety(
		change: (input: PackageSafetyInputs) => void,
		manager = db.manager
	): Promise<void> {
		const input = fictionalPackageSafety();
		change(input);
		await manager.query("UPDATE test_safety_revision SET inputs=$1::jsonb WHERE id=1", [
			JSON.stringify(input),
		]);
	}
	it("confirms an extreme only from the latest fresh forecast for the exact published schedule", async () => {
		await publish();
		const now = Date.now();
		const startsAt = new Date(now + 3600_000).toISOString();
		const endsAt = new Date(now + 7200_000).toISOString();
		const forecastId = randomUUID();
		const rule = randomUUID();
		const checkedAt = new Date(now - 60_000).toISOString();
		await db.query("UPDATE trips SET starts_at=$2,ends_at=$3 WHERE id=$1", [
			tripId,
			startsAt,
			endsAt,
		]);
		await db.query("INSERT INTO weather_risk_rules VALUES($1,8,35)", [rule]);
		await db.query(
			`INSERT INTO trip_weather_forecasts VALUES($1,$2,$3,'available',$4,$5,$4,$5,$6,$7,$8,$8)`,
			[
				forecastId,
				tripId,
				routeId,
				startsAt,
				endsAt,
				{ temperatureAt: startsAt, temperatureC: 36 },
				rule,
				checkedAt,
			]
		);
		const core = await new PackageCoreReader().read(db.manager, tripId);
		const condition = await publishedTripConditions(db.manager, core, now);
		expect(condition).toEqual([
			{
				code: "high_temperature_exposure",
				state: "CONFIRMED",
				evidenceRef: `trip-weather:${rule}:${forecastId}`,
			},
		]);
		expect(
			await publishedTripConditions(db.manager, { ...core, routeId: randomUUID() }, now)
		).toEqual([]);
		expect(await publishedTripConditions(db.manager, core, now + 7 * 3600_000)).toEqual([]);
		expect(
			(await repo.pendingImpacts()).filter((impact) =>
				impact.source_reference.startsWith("trip-weather:")
			)
		).toHaveLength(1);
		await db.query("UPDATE trip_weather_forecasts SET checked_at=now() WHERE id=$1", [forecastId]);
		expect(
			(await repo.pendingImpacts()).filter((impact) =>
				impact.source_reference.startsWith("trip-weather:")
			)
		).toHaveLength(1);
		await db.query("UPDATE trip_weather_forecasts SET status='out_of_range' WHERE id=$1", [
			forecastId,
		]);
		expect(await publishedTripConditions(db.manager, core, Date.now())).toEqual([]);
		expect(
			(await repo.pendingImpacts()).filter((impact) =>
				impact.source_reference.startsWith("trip-weather:")
			)
		).toHaveLength(2);
	});
	it("matches original government warning shapes in meters and preserves informational limitations", async () => {
		const core = await new PackageCoreReader().read(db.manager, tripId);
		const checkedAt = "2026-12-02T01:00:00Z";
		const now = Date.parse("2026-12-02T01:10:00Z");
		const validUntil = "2026-12-02T02:00:00Z";
		const candidate = (id: string, geometry: SafetyGeometry): SafetyCandidate => ({
			id,
			geometry,
			source: "NCHMF",
			sourceType: "OFFICIAL_CURRENT",
			sourceReference: "https://example.org/warnings",
			hazardType: "landslide",
			severity: "UNKNOWN",
			geometryRole: "provider_warning",
			description: "Cảnh báo sạt lở",
			observedAt: null,
			issuedAt: checkedAt,
			fetchedAt: checkedAt,
			updatedAt: checkedAt,
			validFrom: checkedAt,
			validUntil,
			lifecycleStatus: "ACTIVE",
			verificationStatus: "SOURCE_PROVIDED",
			radiusMeters: null,
			accuracyMeters: null,
			distanceMeters: 0,
			intersects: false,
		});
		const direct = candidate("direct", { type: "Point", coordinates: [108, 16] });
		const nearby = candidate("nearby", { type: "Point", coordinates: [108.005, 16.006] });
		const far = candidate("far", { type: "Point", coordinates: [108.005, 16.02] });
		const ring = (latitude: number): [number, number][] => [
			[108.0048, latitude],
			[108.0052, latitude],
			[108.0052, latitude + 0.0004],
			[108.0048, latitude + 0.0004],
			[108.0048, latitude],
		];
		const intersects = candidate("area", { type: "Polygon", coordinates: [ring(16.0049)] });
		const nearArea = candidate("near-area", {
			type: "MultiPolygon",
			coordinates: [[ring(16.006)]],
		});
		const multiple = candidate("multipoint", {
			type: "MultiPoint",
			coordinates: [
				[108.003, 16.003],
				[108, 16.03],
			],
		});
		const line = candidate("line", {
			type: "LineString",
			coordinates: [
				[108.003, 16.004],
				[108.004, 16.004],
			],
		});
		const multiLine = candidate("multiline", {
			type: "MultiLineString",
			coordinates: [
				[
					[108.005, 16.006],
					[108.006, 16.007],
				],
			],
		});
		const expired = { ...nearby, id: "expired", validUntil: "2026-12-02T01:05:00Z" };
		const warning = {
			...nearby,
			id: "partial-event",
			source: "VNDMS",
			geometryRole: "representative_event_location",
			validFrom: null,
			validUntil: null,
		};
		const evidence = await readGovernmentEvidence(
			db.manager,
			core,
			[
				{
					source_id: "NCHMF",
					snapshot: {
						routeGeometry: core.geometry,
						proximityMeters: 300,
						source: { source: "NCHMF", status: "LIVE", checkedAt, validUntil, dataTime: checkedAt },
						candidates: [
							direct,
							nearby,
							far,
							intersects,
							nearArea,
							multiple,
							line,
							multiLine,
							direct,
							expired,
						],
					},
				},
				{
					source_id: "VNDMS",
					snapshot: {
						routeGeometry: core.geometry,
						proximityMeters: 300,
						source: {
							source: "VNDMS",
							status: "PARTIAL",
							checkedAt,
							validUntil: null,
							dataTime: checkedAt,
						},
						candidates: [warning],
					},
				},
			],
			300,
			now
		);
		expect(evidence.hazards.map(({ id }) => id)).toEqual([
			"direct",
			"nearby",
			"area",
			"near-area",
			"multipoint",
			"line",
			"multiline",
		]);
		const matching = new Map(evidence.hazards.map((hazard) => [hazard.id, hazard]));
		expect(matching.get("direct")?.match).toMatchObject({ distanceMeters: 0, intersects: true });
		expect(matching.get("nearby")?.geometry).toEqual(nearby.geometry);
		expect(matching.get("nearby")?.match.distanceMeters).toBeGreaterThan(0);
		expect(matching.get("nearby")?.match.distanceMeters).toBeLessThan(300);
		expect(matching.get("area")?.match.intersects).toBe(true);
		expect(matching.get("near-area")?.match.intersects).toBe(false);
		expect(evidence.informationalWarnings).toMatchObject([
			{ id: "expired", limitations: ["NOT_CURRENT"] },
			{
				id: "partial-event",
				providerStatus: "PARTIAL",
				geometry: warning.geometry,
				limitations: ["PROVIDER_COVERAGE_INCOMPLETE", "AFFECTED_AREA_UNKNOWN", "VALIDITY_UNKNOWN"],
			},
		]);
		const input = { ...fictionalPackageSafety(), ...evidence };
		if (input.policy) input.policy.requiredGovernmentSources = ["NCHMF", "VNDMS"];
		const context = new TripSafetyContextResolver().resolve(core, input);
		expect(new EligibleHazardResolver().resolve(input, context, now)).toHaveLength(7);
		expect(() =>
			new PackageEligibilityValidator().validate(
				{ ...core, status: TripStatus.PUBLISHED },
				input,
				context,
				evidence.hazards,
				input.guidance,
				now
			)
		).toThrow(PackageReason.HAZARD_FEED_UNAVAILABLE);
	});
	it("rolls back the initial request with publication and deduplicates repeated publish", async () => {
		await expect(
			db.transaction(async (manager) => {
				await manager.query("UPDATE trips SET status='published' WHERE id=$1", [tripId]);
				throw new Error("rollback");
			})
		).rejects.toThrow("rollback");
		expect(await repo.claim()).toBeNull();
		await publish();
		await publish();
		const jobs: { count: string }[] = await db.query("SELECT count(*) FROM offline_package_jobs");
		expect(jobs[0].count).toBe("1");
	});
	it("makes the first READY version applicable under system-managed coverage", async () => {
		await updateSafety((input) => {
			if (!input.policy) throw new Error("Missing fixture policy");
			input.policy.configurationSha256 = "a".repeat(64);
		});
		await publish();
		await service.generate(await claim());
		const first = await service.getReadyMetadata(tripId, 1);
		expect(first?.packageVersion).toBe(1);
		expect(
			await db.query("SELECT package_id FROM offline_package_requirements WHERE trip_id=$1", [
				tripId,
			])
		).toEqual([{ package_id: first?.id }]);
	});
	it("backfills previously published Trips and supports migration rollback/reapply", async () => {
		const runner = db.createQueryRunner();
		try {
			const migration = new CreateOfflinePackages1794200000000();
			const impacts = new TrackOfflinePackageImpacts1796600000000();
			const activation = new CreatePackageActivationPolicy1795100000000();
			await impacts.down(runner);
			await activation.down(runner);
			await migration.down(runner);
			await publish();
			await migration.up(runner);
			await activation.up(runner);
			await impacts.up(runner);
			expect((await claim()).trip_id).toBe(tripId);
		} finally {
			await runner.release();
		}
	});
	it("rejects draft requests and sparse published core", async () => {
		await expect(service.requestInitial(tripId)).rejects.toMatchObject({
			reasons: [PackageReason.TRIP_NOT_PUBLISHED],
		});
		await publish();
		await db.query("DELETE FROM trip_waypoints WHERE trip_id=$1", [tripId]);
		await expect(service.generate(await claim())).rejects.toMatchObject({
			reasons: expect.arrayContaining([PackageReason.CORE_INCOMPLETE]),
		});
		expect(await service.getReadyMetadata(tripId)).toBeNull();
	});
	it("creates a verified artifact, metadata and audit atomically", async () => {
		await publish();
		const job = await claim();
		await service.generate(job);
		const metadata = await service.getReadyMetadata(tripId);
		expect(metadata?.packageVersion).toBe(1);
		expect(await service.readArtifact(tripId, 1)).toBeInstanceOf(Buffer);
		expect((await service.getJobStatus(tripId, job.id))?.status).toBe(PackageJobStatus.READY);
		const audit: { status: string }[] = await db.query(
			"SELECT status FROM offline_package_audit WHERE job_id=$1 ORDER BY id",
			[job.id]
		);
		expect(audit.map((row) => row.status)).toEqual(["GENERATING", "READY"]);
	});
	it("keeps production BLOCKED while authoritative upstream contracts are absent", async () => {
		await publish();
		const job = await claim();
		try {
			await generator(new UnavailableOfflineSafetySources()).generate(job);
			throw new Error("Expected blocker");
		} catch (error) {
			expect(error).toBeInstanceOf(PackageFailure);
			await repo.fail(job, error as PackageFailure);
		}
		expect((await repo.status(tripId, job.id))?.status).toBe(PackageJobStatus.BLOCKED);
		expect(await repo.ready(tripId)).toBeNull();
		expect(await repo.claim()).toBeNull();
	});
	it("claims once concurrently and reuses the same package across impact identities", async () => {
		await publish();
		const claims = await Promise.all([repo.claim(), repo.claim()]);
		expect(claims.filter(Boolean)).toHaveLength(1);
		const initial = claims.find((job) => job !== null);
		if (!initial) throw new Error();
		await service.generate(initial);
		await Promise.all([
			service.requestImpact(tripId, "impact-a"),
			service.requestImpact(tripId, "impact-b"),
		]);
		await Promise.all([
			claim().then((job) => service.generate(job)),
			claim().then((job) => service.generate(job)),
		]);
		const packages: { count: string }[] = await db.query("SELECT count(*) FROM offline_packages");
		expect(packages[0].count).toBe("1");
	});
	it("preserves immutable v1 when approved inputs produce v2", async () => {
		await publish();
		await service.generate(await claim());
		const original = await service.readArtifact(tripId, 1);
		await updateSafety((input) => {
			input.revision = "fictional-revision-2";
			input.guidance[0].approval.version = "2";
		});
		const impact = await service.requestImpact(tripId, "approved-guidance-2");
		expect((await service.requestImpact(tripId, "approved-guidance-2")).id).toBe(impact.id);
		await service.generate(await claim());
		const replacement = await service.getReadyMetadata(tripId);
		expect(replacement?.packageVersion).toBe(2);
		expect(
			await db.query(
				`SELECT i.source_reference,r.package_id FROM offline_package_impacts i
			 JOIN offline_package_jobs j ON j.id=i.job_id
			 JOIN offline_package_requirements r ON r.trip_id=i.trip_id AND r.package_id=j.package_id
			 WHERE i.trip_id=$1`,
				[tripId]
			)
		).toEqual([{ source_reference: "approved-guidance-2", package_id: replacement?.id }]);
		expect((await service.readArtifact(tripId, 1))?.equals(original as Buffer)).toBe(true);
		await expect(
			db.query("UPDATE offline_packages SET size_bytes=1 WHERE trip_id=$1", [tripId])
		).rejects.toThrow("immutable");
		await expect(
			db.query("DELETE FROM offline_packages WHERE trip_id=$1", [tripId])
		).rejects.toThrow("immutable");
	});
	it("captures committed core changes, ignores no-ops and reuses one job", async () => {
		await publish();
		await service.generate(await claim());
		await db.query("UPDATE checkpoints SET instructions=instructions WHERE route_id=$1", [routeId]);
		expect(await repo.pendingImpacts()).toEqual([]);
		await expect(
			db.transaction(async (m) => {
				await m.query(
					"UPDATE checkpoints SET instructions='Follow trail markers' WHERE route_id=$1",
					[routeId]
				);
				throw new Error("rollback");
			})
		).rejects.toThrow("rollback");
		expect(await repo.pendingImpacts()).toEqual([]);
		await db.query("UPDATE checkpoints SET instructions='Follow trail markers' WHERE route_id=$1", [
			routeId,
		]);
		expect(await repo.pendingImpacts()).toHaveLength(1);
		await Promise.all([service.dispatchPendingImpacts(), service.dispatchPendingImpacts()]);
		await service.generate(await claim());
		expect(await repo.claim()).toBeNull();
		expect((await service.getReadyMetadata(tripId))?.packageVersion).toBe(2);
	});

	it("leaves the old version intact when departure wins the publication race", async () => {
		await publish();
		await service.generate(await claim());
		const original = await service.getReadyMetadata(tripId);
		await db.query("UPDATE checkpoints SET instructions='Follow trail markers' WHERE route_id=$1", [
			routeId,
		]);
		await service.dispatchPendingImpacts();
		const replacementJob = await claim();
		const put = storage.put.bind(storage);
		jest.spyOn(storage, "put").mockImplementationOnce(async (key, bytes) => {
			await put(key, bytes);
			await db.query("UPDATE trips SET status='ongoing' WHERE id=$1", [tripId]);
		});
		await expect(service.generate(replacementJob)).rejects.toBeInstanceOf(PackageFailure);
		expect(await service.getReadyMetadata(tripId)).toEqual(original);
		expect(
			await db.query("SELECT * FROM offline_package_requirements WHERE trip_id=$1", [tripId])
		).toEqual([]);
	});

	it("defers chunk cleanup during package revalidation and preserves the published ZIP after cleanup", async () => {
		// Use the real chunk schema and cleanup against the same private DB as the package worker.
		await db.query(`
			CREATE TABLE survival_documents(id uuid PRIMARY KEY, current_published_version_id uuid);
			CREATE TABLE survival_document_versions(
				id uuid PRIMARY KEY, document_id uuid NOT NULL REFERENCES survival_documents(id),
				version_number integer NOT NULL, revision integer DEFAULT 1, status text NOT NULL,
				knowledge_revision integer NOT NULL DEFAULT 1,
				preparation_confirmed_by text, preparation_confirmed_at timestamptz,
				restored_from_version_id uuid, restoration_reason text,
				metadata jsonb NOT NULL, rights jsonb NOT NULL,
				file_ref text NOT NULL, original_filename text DEFAULT 'fixture.pdf',
				checksum text NOT NULL, size integer DEFAULT 100, content_type text DEFAULT 'application/pdf',
				original_version_id uuid, created_by text DEFAULT 'fixture-admin', created_at timestamptz DEFAULT now(),
				reviewed_by text, reviewed_at timestamptz, published_by text DEFAULT 'fixture-admin',
				published_at timestamptz DEFAULT now(), reason text,
				UNIQUE(document_id,id)
			);
			CREATE TABLE survival_document_outbox(
				id uuid PRIMARY KEY,
				event_type varchar(40) NOT NULL
				  CHECK(event_type IN ('published_version_changed','source_unavailable','document_deleted'))
			);
		`);
		const runner = db.createQueryRunner();
		try {
			await new CreateKnowledgeChunks1794100000000().up(runner);
			await new ApproveSurvivalDocumentProcessing1796700000000().up(runner);
			await new ShareKnowledgeEmbeddings1797200000000().up(runner);
		} finally {
			await runner.release();
		}
		const documentId = randomUUID();
		await db.query("INSERT INTO survival_documents(id) VALUES($1)", [documentId]);
		async function activate(versionNumber: number) {
			const versionId = randomUUID();
			const setId = randomUUID();
			const chunkId = randomUUID();
			const input = fictionalPackageSafety();
			const unit = input.guidance[0];
			const source = { ...unit.source, id: versionId, documentId, versionNumber };
			await db.transaction(async (manager) => {
				await manager.query("SELECT id FROM survival_documents WHERE id=$1 FOR UPDATE", [
					documentId,
				]);
				await manager.query(
					"UPDATE survival_document_versions SET status='SUPERSEDED' WHERE document_id=$1",
					[documentId]
				);
				await manager.query(
					`
					INSERT INTO survival_document_versions(id,document_id,version_number,status,metadata,rights,file_ref,checksum,reviewed_by,reviewed_at)
					VALUES($1,$2,$3,'PUBLISHED',$4,$5,$6,$7,$8,$9)`,
					[
						versionId,
						documentId,
						versionNumber,
						source.metadata,
						source.rights,
						source.fileRef,
						source.checksum,
						source.reviewedBy,
						source.reviewedAt,
					]
				);
				await manager.query(
					`
					INSERT INTO knowledge_chunk_sets(
						id,document_id,document_version_id,source_version,checksum,locale,configuration,config_hash,status,chunk_count,completed_at
					) VALUES($1,$2,$3,$4,$5,$6,'{}','fixture','READY',1,now()-interval '8 days')`,
					[setId, documentId, versionId, versionNumber, source.checksum, source.metadata.locale]
				);
				await manager.query(
					`
					INSERT INTO knowledge_chunks(id,chunk_set_id,document_version_id,source_version,locale,chunk_index,content,embedding_text,metadata,embedding)
					VALUES($1,$2,$3,$4,$5,0,$6,$6,'{}',ARRAY[1.0])`,
					[chunkId, setId, versionId, versionNumber, source.metadata.locale, unit.content]
				);
				await manager.query(
					"UPDATE survival_documents SET current_published_version_id=$2 WHERE id=$1",
					[documentId, versionId]
				);
				await manager.query(
					`
					INSERT INTO knowledge_chunk_publications(document_id,chunk_set_id) VALUES($1,$2)
					ON CONFLICT(document_id) DO UPDATE SET chunk_set_id=excluded.chunk_set_id`,
					[documentId, setId]
				);
				await updateSafety((safety) => {
					safety.revision = versionId;
					safety.guidance[0] = {
						...unit,
						source,
						currentPublishedVersionId: versionId,
						currentChunkSetId: setId,
						chunkSet: { ...unit.chunkSet, id: setId, documentVersionId: versionId },
						chunkIds: [chunkId],
						pageRefs: [{ ...unit.pageRefs[0], chunkId }],
					};
				}, manager);
			});
			return { setId, chunkId };
		}
		const knowledge = new KnowledgeChunksRepository(db);
		const first = await activate(1);
		await publish();
		await service.generate(await claim());
		const original = await service.readArtifact(tripId, 1);
		const originalHash = (await service.getReadyMetadata(tripId, 1))?.sha256;
		expect(original).toBeInstanceOf(Buffer);
		const second = await activate(2);
		class LockingSources extends FictionalDatabaseSources {
			override async read(manager: EntityManager, core: PackageCore, lock: boolean) {
				if (lock)
					await manager.query("SELECT id FROM survival_documents WHERE id=$1 FOR SHARE", [
						documentId,
					]);
				const inputs = await super.read(manager, core, lock);
				const rows: Array<{ id: string }> = await manager.query(
					"SELECT id FROM knowledge_chunks WHERE id=$1 AND chunk_set_id=$2",
					[second.chunkId, second.setId]
				);
				expect(rows).toHaveLength(1);
				if (lock)
					expect(await knowledge.cleanupHistory(7)).toEqual({
						deleted: 0,
						retainedByDependency: 0,
					});
				return inputs;
			}
		}
		await service.requestImpact(tripId, "new-survival-version");
		await generator(new LockingSources()).generate(await claim());
		expect((await service.getManifest(tripId, 2))?.guidance[0].chunkSetId).toBe(second.setId);
		expect(await knowledge.cleanupHistory(7)).toEqual({ deleted: 1, retainedByDependency: 0 });
		expect(await db.query("SELECT id FROM knowledge_chunks WHERE id=$1", [first.chunkId])).toEqual(
			[]
		);
		const retained = await service.readArtifact(tripId, 1);
		expect(retained).toEqual(original);
		expect(
			createHash("sha256")
				.update(retained as Buffer)
				.digest("hex")
		).toBe(originalHash);
		// Exercise the actual Nest providers, including the collector and configured policy.
		const migration = db.createQueryRunner();
		try {
			await new PublishedOfflineKnowledge1799100000000().up(migration);
			// Reproduce the recorded coverage-only migration found in development.
			await migration.query(
				"DROP TABLE offline_package_hazard_snapshots; DROP FUNCTION capture_offline_knowledge_change() CASCADE"
			);
			const reconcile = new ReconcileOfflineKnowledgeSchema1799100000001();
			await reconcile.up(migration);
			await reconcile.up(migration);
			await db.query(`
				CREATE TABLE route_danger_zones(id uuid,route_id uuid,geom geography,description text,severity text,radius_m integer);
				CREATE TABLE hotspot_corrective_actions(id uuid,created_at timestamptz,"after" jsonb,hotspot_id uuid,
					hotspot_evidence_hash char(64),hotspot_route_version varchar,hotspot_status_changed_at timestamptz,
					target_type text,target_id uuid,route_id uuid,action_type text);
				CREATE TABLE danger_zone_proposals(id uuid,reviewed_at timestamptz,approved_snapshot jsonb,hazard_type text,
					danger_zone_id uuid,route_id uuid,status text);
				CREATE TABLE potential_safety_hotspots(id uuid,route_id uuid,status text,evidence_hash char(64),
					route_version varchar,status_changed_at timestamptz);
			`);
			await new RecoverOfflinePackageHazardSources1799200000000().up(migration);
		} finally {
			await migration.release();
		}
		await db.query(
			`UPDATE knowledge_chunk_sets SET quality_report=
			'{"status":"PASSED","issues":[],"integrity":{"complete":true}}' WHERE id=$1`,
			[second.setId]
		);
		await db.query("UPDATE knowledge_chunks SET metadata=$2,content=$3 WHERE id=$1", [
			second.chunkId,
			{
				headings: ["Emergency response"],
				locations: [
					{
						page: 1,
						item_ref: "#/texts/1",
						bbox: { l: 10, t: 10, r: 100, b: 40, coord_origin: "TOPLEFT" },
					},
				],
			},
			"1. Check the instructions.\n2. Follow the posted instructions.\nWARNING: Preserve original ordering.",
		]);
		await db.query("UPDATE trips SET ends_at=now()+interval '1 day' WHERE id=$1", [tripId]);
		const module = await Test.createTestingModule({ imports: [OfflinePackagesModule] })
			.useMocker((token) => {
				if (token === DataSource) return db;
				if (token === ConfigService)
					return new ConfigService({
						OFFLINE_PACKAGE_WORKER_ENABLED: "false",
						ROUTE_SAFETY_LIVE_ENABLED: "false",
						ROUTE_SAFETY_VNDMS_ENABLED: "false",
					});
				return undefined;
			})
			.compile();
		try {
			const core = await new PackageCoreReader().read(db.manager, tripId);
			const adapter = module.get(OfflineSafetySources);
			const production = module.get(OfflinePackagesService);
			const worker = module.get(OfflinePackagesWorker);
			const initial = await db.transaction((m) => adapter.read(m, core, true));
			expect(initial.policy).toMatchObject({ version: "offline-coverage-v1" });
			expect(initial.policy?.approvalId).toBeUndefined();
			expect(await db.query("SELECT * FROM offline_package_coverage_policies")).toEqual([]);
			expect(initial.guidance).toHaveLength(1);
			expect(initial.guidance[0].approval).toBeUndefined();
			expect(initial.guidance[0].chunkSet.id).toBe(second.setId);
			expect(initial.guidance[0].pageRefs).toEqual([
				{ chunkId: second.chunkId, page: 1, itemRef: "#/texts/1" },
			]);
			expect(initial.guidance[0].content).toContain("WARNING: Preserve original ordering.");

			const request = await production.requestImpact(tripId, "published-source-adapter");
			await worker.processOne();
			const blocked = await production.getJobStatus(tripId, request.id);
			expect(blocked?.status).toBe(PackageJobStatus.BLOCKED);
			expect(blocked?.reason_codes).toEqual(
				expect.arrayContaining([
					PackageReason.GUIDANCE_COVERAGE_INCOMPLETE,
					PackageReason.GUIDANCE_TOPIC_MISSING,
					PackageReason.HAZARD_FEED_UNAVAILABLE,
				])
			);
			expect(blocked?.reason_codes).not.toContain(PackageReason.GUIDANCE_POLICY_UNAVAILABLE);
			expect(blocked?.reason_codes).not.toContain(PackageReason.CONTEXT_UNKNOWN);
			expect(await production.getReadyMetadata(tripId, 3)).toBeNull();
			expect(await production.readArtifact(tripId, 1)).toEqual(original);

			// A later provider transition produces a new durable impact even when the
			// original generation job has already used all of its attempts.
			await db.query("UPDATE offline_package_jobs SET attempts=$2 WHERE id=$1", [
				request.id,
				MAX_ATTEMPTS,
			]);
			await db.query(`UPDATE offline_package_hazard_snapshots
				SET snapshot=jsonb_set(snapshot,'{source,status}','"EMPTY"') WHERE source_id='NCHMF'`);
			const impactsBefore = await repo.pendingImpacts();
			const nchmf = jest.spyOn(module.get(NchmfSafetyService), "collect").mockResolvedValue({
				source: {
					source: "NCHMF",
					status: "EMPTY",
					checkedAt: new Date().toISOString(),
					dataTime: new Date().toISOString(),
					validUntil: new Date(Date.now() + 3600000).toISOString(),
				},
				candidates: [],
			});
			await adapter.refreshDue();
			await adapter.refreshDue();
			expect(nchmf).toHaveBeenCalledTimes(1);
			const earlier = new Set(impactsBefore.map((impact) => impact.source_reference));
			const recovered = (await repo.pendingImpacts()).find(
				(impact) => impact.trip_id === tripId && !earlier.has(impact.source_reference)
			);
			expect(recovered?.source_reference).toMatch(/^knowledge:offline_package_hazard_snapshots:/);
			const freshJob = await production.requestImpact(tripId, recovered?.source_reference ?? "");
			expect(freshJob.attempts).toBe(0);
			expect(freshJob.id).not.toBe(request.id);
			const zone = randomUUID();
			const proposal = randomUUID();
			await db.transaction(async (m) => {
				await m.query(
					`INSERT INTO route_danger_zones VALUES
					($1,$2,ST_GeogFromText('SRID=4326;POINT(108 16)'), 'Đoạn đường trơn', 'medium', 30)`,
					[zone, routeId]
				);
				await m.query(
					`INSERT INTO danger_zone_proposals
					SELECT $1,now(),jsonb_build_object('description',description,'severity',severity,
						'geometry',ST_AsGeoJSON(geom::geometry)::jsonb,'radiusMeters',radius_m),
						'SLIPPERY_OR_LANDSLIDE',id,route_id,'APPROVED' FROM route_danger_zones WHERE id=$2`,
					[proposal, zone]
				);
			});
			expect((await adapter.read(db.manager, core, false)).blockers).toContain(
				PackageReason.HAZARD_FEED_INVALID
			);
			const zoneImpacts = (await repo.pendingImpacts()).filter((impact) =>
				impact.source_reference.startsWith("verified-danger-zone:")
			);
			expect(zoneImpacts).toHaveLength(1);
			await db.query("DELETE FROM danger_zone_proposals WHERE id=$1", [proposal]);
			expect((await adapter.read(db.manager, core, false)).blockers).not.toContain(
				PackageReason.HAZARD_FEED_INVALID
			);
			expect(
				(await repo.pendingImpacts()).filter((impact) =>
					impact.source_reference.startsWith("verified-danger-zone:")
				)
			).toHaveLength(2);

			// Complete the corpus only in this private schema. Only the external
			// provider boundary is controlled; use the real source reader and worker.
			const rules = initial.policy?.topicRules ?? [];
			const missing = (initial.policy?.baselineTopics ?? []).filter(
				(topic) => topic !== "emergency_response"
			);
			await db.transaction(async (m) => {
				for (const [index, topic] of missing.entries()) {
					const heading = rules.find((rule) => rule.topic === topic)?.headings[0];
					const content = "1. Check the printed instructions.\n2. Follow the indicated sequence.";
					await m.query(
						`INSERT INTO knowledge_chunks(id,chunk_set_id,document_version_id,source_version,
						locale,chunk_index,content,embedding_text,metadata,embedding)
						VALUES($1,$2,$3,2,$4,$5,$6,$6,$7,ARRAY[1.0])`,
						[
							randomUUID(),
							second.setId,
							initial.guidance[0].source.id,
							initial.guidance[0].source.metadata.locale,
							index + 1,
							content,
							{
								headings: [heading],
								locations: [{ page: index + 2, item_ref: `#/texts/${index + 2}` }],
							},
						]
					);
				}
				await m.query("UPDATE knowledge_chunk_sets SET chunk_count=$2 WHERE id=$1", [
					second.setId,
					missing.length + 1,
				]);
			});
			const providerTime = new Date().toISOString();
			jest.spyOn(module.get(VndmsSafetyService), "collect").mockResolvedValue({
				source: {
					source: "VNDMS",
					status: "EMPTY",
					checkedAt: providerTime,
					dataTime: providerTime,
					validUntil: new Date(Date.now() + 3600000).toISOString(),
				},
				candidates: [],
			});
			await production.dispatchPendingImpacts();
			const recoveredInputs = await adapter.read(db.manager, core, false);
			expect(recoveredInputs.guidance.map((unit) => unit.topic)).toEqual(
				expect.arrayContaining(initial.policy?.baselineTopics ?? [])
			);
			while (await worker.processOne()) {
				// Drain the durable impact requests from the recovery and publication changes.
			}
			const ready = await production.getReadyMetadata(tripId, 3);
			expect(ready?.packageVersion).toBe(3);
			const porter = randomUUID();
			await db.query("INSERT INTO users VALUES($1)", [porter]);
			await db.query("INSERT INTO trip_porters VALUES($1,$2,'assigned')", [tripId, porter]);
			const activation = module.get(PackageActivationService);
			const download = new OfflinePackageDownloadService(
				new OfflinePackageAccessRepository(db),
				production,
				activation
			);
			await expect(download.download(randomUUID(), tripId, 3)).rejects.toMatchObject({
				status: 404,
			});
			const { bytes, status } = await download.download(porter, tripId, 3);
			expect(status).toBe(200);
			expect(createHash("sha256").update(bytes).digest("hex")).toBe(ready?.sha256);
			const files = unzipSync(bytes);
			const manifest = await production.getManifest(tripId, 3);
			expect(manifest?.guidance).toHaveLength(missing.length + 1);
			expect(manifest?.guidance.every((unit) => unit.chunkSetId === second.setId)).toBe(true);
			expect(manifest?.hazardSourceSummary).toContainEqual(
				expect.objectContaining({
					sourceId: "VNDMS",
					dataTime: providerTime,
					outcome: "NO_ACTIVE_ALERT",
				})
			);
			for (const { path, sha256 } of manifest?.files ?? [])
				expect(createHash("sha256").update(files[path]).digest("hex")).toBe(sha256);

			await db.query("UPDATE checkpoints SET instructions=$2 WHERE route_id=$1", [
				routeId,
				"Tập trung bên lối vào phía đông.",
			]);
			await production.dispatchPendingImpacts();
			expect(await worker.processOne()).toBe(true);
			const replacement = await download.metadata(porter, tripId);
			expect(replacement.packageVersion).toBe(4);
			expect((await download.download(porter, tripId, 3)).bytes).toEqual(bytes);
			const report = {
				status: "active" as const,
				deviceId: randomUUID(),
				packageId: replacement.id,
				sha256: replacement.sha256,
			};
			await activation.report(porter, tripId, report);
			await activation.confirmDeparture(porter, tripId, report);
			await db.transaction(async (m) => {
				await m.query("SELECT id FROM trips WHERE id=$1 FOR UPDATE", [tripId]);
				expect(await activation.assertDepartureReady(m, tripId)).toMatchObject({
					ready: true,
					packageId: replacement.id,
				});
				await m.query("UPDATE trips SET status='ongoing' WHERE id=$1", [tripId]);
			});
			expect(await download.metadata(porter, tripId)).toMatchObject({
				packageVersion: 4,
				activationAllowed: false,
			});
			expect(
				await db.query(
					"SELECT package_id FROM offline_package_departures WHERE trip_id=$1 AND locked_at IS NOT NULL",
					[tripId]
				)
			).toEqual([{ package_id: replacement.id }]);
			await db.query("UPDATE survival_document_versions SET status='ARCHIVED' WHERE id=$1", [
				initial.guidance[0].source.id,
			]);
			const withdrawn = await db.transaction((m) => adapter.read(m, core, true));
			expect(withdrawn.guidance).toEqual([]);
			expect(await production.readArtifact(tripId, 1)).toEqual(original);
		} finally {
			await module.close();
		}
	});
	it("rejects source insert/withdrawal during artifact construction", async () => {
		await publish();
		const put = storage.put.bind(storage);
		jest.spyOn(storage, "put").mockImplementation(async (key, bytes) => {
			await put(key, bytes);
			await updateSafety((input) => {
				input.revision = "withdrawal";
				input.guidance = [];
			});
		});
		await expect(service.generate(await claim())).rejects.toMatchObject({
			reasons: [PackageReason.SOURCE_CHANGED],
		});
		expect(await repo.ready(tripId)).toBeNull();
	});
	it("fences a concurrent core insert with the final SHARE lock", async () => {
		await publish();
		const put = storage.put.bind(storage);
		jest.spyOn(storage, "put").mockImplementation(async (key, bytes) => {
			await put(key, bytes);
			await db.query("UPDATE checkpoints SET instructions='changed' WHERE route_id=$1", [routeId]);
		});
		await expect(service.generate(await claim())).rejects.toMatchObject({
			reasons: [PackageReason.SOURCE_CHANGED],
		});
		const runner = db.createQueryRunner();
		await runner.startTransaction();
		try {
			await new PackageCoreReader().read(runner.manager, tripId, true);
			await expect(
				db.transaction(async (manager) => {
					await manager.query("SET LOCAL lock_timeout='100ms'");
					await manager.query(
						"UPDATE checkpoints SET instructions='concurrent' WHERE route_id=$1",
						[routeId]
					);
				})
			).rejects.toThrow();
		} finally {
			await runner.rollbackTransaction();
			await runner.release();
		}
	});
	it("recovers an expired lease and refuses the stale worker", async () => {
		await publish();
		const first = await claim();
		await db.query(
			"UPDATE offline_package_jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE id=$1",
			[first.id]
		);
		const recovered = await claim();
		expect(recovered.id).toBe(first.id);
		expect(recovered.lease_token).not.toBe(first.lease_token);
		expect(await repo.heartbeat(first)).toBe(false);
		await expect(service.generate(first)).rejects.toMatchObject({
			reasons: [PackageReason.LEASE_LOST],
		});
		await service.generate(recovered);
		expect((await repo.ready(tripId))?.package_version).toBe(1);
	});
	it("bounds retries and records an exhausted worker crash", async () => {
		await publish();
		for (let attempt = 1; attempt <= 3; attempt++) {
			const job = await claim();
			expect(job.attempts).toBe(attempt);
			await db.query(
				"UPDATE offline_package_jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE id=$1",
				[job.id]
			);
		}
		expect(await repo.claim()).toBeNull();
		const jobs: PackageJob[] = await db.query("SELECT * FROM offline_package_jobs");
		expect(jobs[0].status).toBe(PackageJobStatus.FAILED);
		expect(jobs[0].reason_codes).toEqual([PackageReason.LEASE_LOST]);
	});
	it("retains retryable technical failures with bounded backoff", async () => {
		await publish();
		const job = await claim();
		await repo.fail(job, new PackageFailure([PackageReason.GENERATION_FAILED], true));
		expect((await repo.status(tripId, job.id))?.status).toBe(PackageJobStatus.RETRYABLE_FAILED);
		expect(await repo.claim()).toBeNull();
		await db.query(
			"UPDATE offline_package_jobs SET next_attempt_at=clock_timestamp() WHERE id=$1",
			[job.id]
		);
		await service.generate(await claim());
		expect(await repo.ready(tripId)).not.toBeNull();
	});
	it("never publishes when storage write or integrity validation fails", async () => {
		await publish();
		const job = await claim();
		jest.spyOn(storage, "put").mockRejectedValueOnce(new Error("disk unavailable"));
		await expect(service.generate(job)).rejects.toThrow("disk unavailable");
		expect(await repo.ready(tripId)).toBeNull();
		jest
			.spyOn(storage, "read")
			.mockRejectedValueOnce(new PackageFailure([PackageReason.ARTIFACT_INVALID]));
		await expect(service.generate(job)).rejects.toThrow();
		expect(await repo.ready(tripId)).toBeNull();
	});
	it("rolls back metadata if completion fails and collects the orphan", async () => {
		await publish();
		const job = await claim();
		jest.spyOn(repo, "complete").mockRejectedValueOnce(new Error("commit failed"));
		await expect(service.generate(job)).rejects.toThrow("commit failed");
		expect(await repo.ready(tripId)).toBeNull();
		await repo.fail(job, new PackageFailure([PackageReason.GENERATION_FAILED], true));
		await db.query("UPDATE offline_package_artifact_cleanup SET next_cleanup_at=clock_timestamp()");
		await service.cleanupOrphans();
		jest.restoreAllMocks();
		await db.query("UPDATE offline_package_jobs SET next_attempt_at=clock_timestamp()");
		await service.generate(await claim());
		expect(await repo.ready(tripId)).not.toBeNull();
	});
});
