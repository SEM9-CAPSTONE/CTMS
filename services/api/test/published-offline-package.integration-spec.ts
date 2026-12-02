import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ValidationPipe } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { Test } from "@nestjs/testing";
import { unzipSync } from "fflate";
import { Client } from "pg";
import request from "supertest";
import { DataSource } from "typeorm";
import { KnowledgeChunksProvider } from "../src/modules/knowledge-chunks/knowledge-chunks.provider";
import { KnowledgeChunksRepository } from "../src/modules/knowledge-chunks/knowledge-chunks.repository";
import {
	type ChunkSet,
	chunkConfiguration,
} from "../src/modules/knowledge-chunks/knowledge-chunks.types";
import { KnowledgeChunksWorker } from "../src/modules/knowledge-chunks/knowledge-chunks.worker";
import { loadOfflineCoveragePolicy } from "../src/modules/offline-packages/coverage-policy-v1";
import { OfflinePackagesService } from "../src/modules/offline-packages/offline-packages.service";
import { MAX_ATTEMPTS } from "../src/modules/offline-packages/offline-packages.types";
import { OfflinePackagesWorker } from "../src/modules/offline-packages/offline-packages.worker";
import { PackageHazardCollector } from "../src/modules/offline-packages/package-hazard-collector";
import { NchmfSafetyService } from "../src/modules/route-safety/nchmf-safety.service";
import type { SafetyGeometry } from "../src/modules/route-safety/route-safety.types";
import { VndmsSafetyService } from "../src/modules/route-safety/vndms-safety.service";
import { assertSafeTestDatabase } from "./support/assert-safe-test-database";
import { withIntegrity } from "./support/knowledge-integrity-fixture";
import {
	fictionalMetadata,
	fictionalRights,
	uniqueFictionalPdf,
} from "./support/survival-source-fixture";

const line = {
	type: "LineString",
	coordinates: [
		[108.2208, 16.0471],
		[108.2508, 16.0671],
	],
};
const sha256 = (bytes: Buffer | Uint8Array) => createHash("sha256").update(bytes).digest("hex");

it("publishes and classifies prepared knowledge, then generates and locks the applicable package through existing HTTP workflows", async () => {
	const baseUrl = new URL(
		process.env.TEST_DATABASE_URL ?? "postgresql://ctms:ctms@127.0.0.1:5432/ctms_test"
	);
	if (!baseUrl.pathname.endsWith("_test")) throw new Error("Requires a test database");
	const database = `ctms221_${randomUUID().replace(/-/g, "")}_test`;
	const maintenance = new Client({ connectionString: new URL("/postgres", baseUrl).toString() });
	await maintenance.connect();
	const root = await mkdtemp(join(tmpdir(), "ctms221-"));
	const environment = {
		DATABASE_URL: process.env.DATABASE_URL,
		OFFLINE_PACKAGE_STORAGE_ROOT: process.env.OFFLINE_PACKAGE_STORAGE_ROOT,
		SURVIVAL_DOCUMENT_STORAGE_ROOT: process.env.SURVIVAL_DOCUMENT_STORAGE_ROOT,
		OFFLINE_PACKAGE_WORKER_ENABLED: process.env.OFFLINE_PACKAGE_WORKER_ENABLED,
	};
	try {
		await maintenance.query(`CREATE DATABASE "${database}"`);
		baseUrl.pathname = database;
		process.env.DATABASE_URL = baseUrl.toString();
		process.env.OFFLINE_PACKAGE_STORAGE_ROOT = join(root, "packages");
		process.env.SURVIVAL_DOCUMENT_STORAGE_ROOT = join(root, "documents");
		process.env.OFFLINE_PACKAGE_WORKER_ENABLED = "false";
		const { AppModule } = jest.requireActual<typeof import("../src/modules/app.module")>(
			"../src/modules/app.module"
		);
		const policy = loadOfflineCoveragePolicy();
		if (!policy) throw new Error("Missing coverage policy");
		const topics = [...policy.baselineTopics, "landslide_safety"];
		const provider = {
			configuration: chunkConfiguration,
			generate: jest.fn(async (set: ChunkSet) =>
				withIntegrity({
					document_version_id: set.document_version_id,
					source_version: set.source_version,
					checksum: set.checksum,
					locale: set.locale,
					configuration: set.configuration,
					quality: { status: "PASSED" as const, issues: [], page_count: 1 },
					chunks: topics.map((topic, index) => {
						const heading = policy.topicRules
							?.find((rule) => rule.topic === topic)
							?.headings.at(-1);
						if (!heading) throw new Error("Missing fixture heading");
						const content =
							"1. Kiểm tra thông tin trên bảng hướng dẫn.\n2. Thực hiện theo thứ tự được chỉ dẫn.";
						return {
							chunk_index: index,
							content,
							embedding_text: `passage: ${heading}\n${content}`,
							token_count: 30,
							headings: [heading],
							locations: [
								{
									page: 1,
									item_ref: `#/texts/${index}`,
									bbox: { l: 0, t: 10, r: 100, b: 0, coord_origin: "BOTTOMLEFT" },
								},
							],
							embedding: Array.from({ length: set.configuration.embedding_dimensions }, (_, i) =>
								Number(i === index)
							),
						};
					}),
				})
			),
		};
		const checkedAt = new Date().toISOString();
		const validUntil = new Date(Date.now() + 3_600_000).toISOString();
		const warning = (id: string, geometry: SafetyGeometry) => ({
			id,
			geometry,
			sourceType: "OFFICIAL_CURRENT",
			source: "NCHMF",
			sourceReference: "https://example.org/canh-bao",
			hazardType: "landslide",
			severity: "HIGH",
			geometryRole: "provider_warning",
			issuedAt: checkedAt,
			fetchedAt: checkedAt,
			updatedAt: checkedAt,
			observedAt: null,
			validFrom: checkedAt,
			validUntil,
			lifecycleStatus: "ACTIVE",
			verificationStatus: "SOURCE_PROVIDED",
			accuracyMeters: null,
		});
		const nearby = warning("slope-marker", { type: "Point", coordinates: [108.234, 16.0567] });
		const area = warning("warning-area", {
			type: "Polygon",
			coordinates: [
				[
					[108.232, 16.054],
					[108.237, 16.054],
					[108.237, 16.058],
					[108.232, 16.058],
					[108.232, 16.054],
				],
			],
		});
		let complete = false;
		const module = await Test.createTestingModule({ imports: [AppModule] })
			.overrideProvider(KnowledgeChunksProvider)
			.useValue(provider)
			.overrideProvider(NchmfSafetyService)
			.useValue({
				collect: async () => ({
					source: { source: "NCHMF", status: "LIVE", checkedAt, validUntil, dataTime: checkedAt },
					candidates: [nearby, area, nearby],
				}),
			})
			.overrideProvider(VndmsSafetyService)
			.useValue({
				collect: async () => ({
					source: {
						source: "VNDMS",
						status: complete ? "LIVE" : "PARTIAL",
						checkedAt,
						validUntil: complete ? validUntil : null,
						dataTime: checkedAt,
					},
					candidates: [
						{
							...nearby,
							id: "older-event",
							source: "VNDMS",
							sourceType: "BASE_HISTORICAL",
							geometryRole: "representative_event_location",
							validFrom: null,
							validUntil: null,
							lifecycleStatus: "RESOLVED",
						},
					],
				}),
			})
			.compile();
		const app = module.createNestApplication();
		app.setGlobalPrefix("api");
		app.useGlobalPipes(
			new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })
		);
		try {
			await app.init();
			const db = module.get(DataSource);
			await assertSafeTestDatabase(db);
			const jwt = module.get(JwtService);
			const account = async (email: string, name: string, role: string) => {
				const [{ id }]: { id: string }[] = await db.query(
					"INSERT INTO users(email,full_name,role,status,password_hash) VALUES($1,$2,$3,'active','unused') RETURNING id",
					[email, name, role]
				);
				await db.query("INSERT INTO user_roles(user_id,role) VALUES($1,$2)", [id, role]);
				return { id, auth: `Bearer ${jwt.sign({ sub: id, roles: [role] })}` };
			};
			const host = await account("host@ctms.local", "Nguyễn Minh Khôi", "host");
			const admin = await account("admin@ctms.local", "Trần Ngọc Linh", "admin");
			const camper = await account("camper@ctms.local", "Lê Thanh Tùng", "camper");
			await db.query("INSERT INTO user_roles(user_id,role) VALUES($1,'porter')", [camper.id]);
			const porterAuth = `Bearer ${jwt.sign({ sub: camper.id, roles: ["porter"] })}`;
			const http = request(app.getHttpServer());
			const documents = "/api/admin/survival-documents";
			const draft = (
				await http
					.post(documents)
					.set("Authorization", admin.auth)
					.field(
						"metadata",
						JSON.stringify({ ...fictionalMetadata, sourceTitle: "Sổ tay an toàn đường mòn" })
					)
					.attach("file", uniqueFictionalPdf(), "so-tay-an-toan.pdf")
					.expect(201)
			).body;
			const versionPath = `${documents}/${draft.id}/versions/${draft.versions[0].id}`;
			const rights = {
				...fictionalRights,
				internalRagUseAllowed: false,
				offlineTextRedistributionAllowed: true,
			};
			const prepared = (
				await http
					.post(`${versionPath}/prepare`)
					.set("Authorization", admin.auth)
					.send({
						expectedRevision: draft.versions[0].revision,
						expectedDocumentRevision: draft.revision,
						rights,
					})
					.expect(201)
			).body;
			const knowledge = module.get(KnowledgeChunksRepository);
			await knowledge.consumeEvents(chunkConfiguration());
			expect(await module.get(KnowledgeChunksWorker).processOne()).toBe(true);
			expect(await knowledge.status(draft.id, draft.versions[0].id)).toEqual(
				expect.arrayContaining([
					expect.objectContaining({ status: "READY", chunk_count: topics.length }),
				])
			);
			await http
				.post(`${versionPath}/publish`)
				.set("Authorization", admin.auth)
				.send({
					expectedRevision: prepared.versions[0].revision,
					expectedDocumentRevision: prepared.revision,
					rights,
				})
				.expect(201);
			await knowledge.consumeEvents(chunkConfiguration());
			expect(await knowledge.status(draft.id, draft.versions[0].id)).toEqual(
				expect.arrayContaining([
					expect.objectContaining({ active: true, status: "READY", chunk_count: topics.length }),
				])
			);
			expect(await knowledge.readCurrent(draft.id)).toEqual([]);

			const routeId = (
				await http
					.post("/api/trekking-routes")
					.set("Authorization", host.auth)
					.send({
						name: "Đường mòn Sơn Trà",
						description: "Tuyến đi bộ qua sườn núi",
						geometry: line,
						difficulty: "moderate",
						expectedDurationMinutes: 180,
					})
					.expect(201)
			).body.id;
			const route = `/api/trekking-routes/${routeId}`;
			const start = { type: "Point", coordinates: line.coordinates[0] };
			const finish = { type: "Point", coordinates: line.coordinates[1] };
			const checkpoint = (
				await http
					.post(`${route}/checkpoints`)
					.set("Authorization", host.auth)
					.send({
						name: "Lối vào đường mòn",
						location: start,
						type: "start",
						expectedArrivalOffset: 0,
						nearbyWaterOrShelter: false,
						instructions: "Tập trung cạnh bảng hướng dẫn.",
					})
					.expect(201)
			).body.id;
			await http.patch(`${route}/submit-for-approval`).set("Authorization", host.auth).expect(200);
			await http
				.patch(`${route}/review`)
				.set("Authorization", admin.auth)
				.send({ action: "approve" })
				.expect(200);
			const [day] = new Date(Date.now() + 7 * 3_600_000).toISOString().split("T");
			const startsAt = new Date(`${day}T00:00:00+07:00`).toISOString();
			const endsAt = new Date(`${day}T23:59:59+07:00`).toISOString();
			const waypoints = [
				{
					type: "start",
					name: "Lối vào",
					location: start,
					dayNumber: 1,
					sequenceOrder: 1,
					plannedAt: startsAt,
				},
				{
					type: "finish",
					name: "Lối xuống",
					location: finish,
					dayNumber: 1,
					sequenceOrder: 2,
					plannedAt: endsAt,
				},
			];
			const tripId = (
				await http
					.post("/api/trips")
					.set("Authorization", host.auth)
					.send({
						routeId,
						title: "Khám phá bán đảo Sơn Trà",
						description: "Đi bộ qua rừng và dừng chân ngắm biển.",
						tripType: "day_trip",
						startsAt,
						endsAt,
						meetingPoint: start,
						waypoints,
						capacityMin: 1,
						capacityMax: 6,
						pricePerPerson: 0,
						meetingAt: new Date(Date.parse(startsAt) - 900_000).toISOString(),
						bookingDeadline: new Date(Date.parse(startsAt) - 3_600_000).toISOString(),
					})
					.expect(201)
			).body.id;
			const trip = `/api/trips/${tripId}`;
			await http
				.patch(`${trip}/waypoints`)
				.set("Authorization", host.auth)
				.send({ waypoints })
				.expect(200);
			const [pending] = await db.query("SELECT updated_at FROM trips WHERE id=$1", [tripId]);
			await http
				.patch(`${trip}/review`)
				.set("Authorization", admin.auth)
				.send({ action: "approve", reviewedUpdatedAt: pending.updated_at.toISOString() })
				.expect(200);
			const worker = module.get(OfflinePackagesWorker);
			const packages = module.get(OfflinePackagesService);
			const [job] = await db.query("SELECT id,status FROM offline_package_jobs WHERE trip_id=$1", [
				tripId,
			]);
			expect(job.status).toBe("PENDING");
			expect(await worker.processOne()).toBe(true);
			expect((await packages.getJobStatus(tripId, job.id))?.status).toBe("RETRYABLE_FAILED");
			for (let attempt = 1; attempt < MAX_ATTEMPTS; attempt++) {
				await db.query("UPDATE offline_package_jobs SET next_attempt_at=now() WHERE id=$1", [
					job.id,
				]);
				expect(await worker.processOne()).toBe(true);
			}
			expect(await packages.getJobStatus(tripId, job.id)).toMatchObject({
				status: "BLOCKED",
				reason_codes: ["HAZARD_FEED_UNAVAILABLE"],
			});
			expect(await packages.getReadyMetadata(tripId)).toBeNull();
			complete = true;
			await module.get(PackageHazardCollector).collect(tripId, true);
			const drainImpacts = async () => {
				await packages.dispatchPendingImpacts();
				for (let i = 0; i < 12 && (await worker.processOne()); i++) {
					/* drain fixture jobs */
				}
			};
			await drainImpacts();
			const first = await packages.getReadyMetadata(tripId, 1);
			expect(first).toMatchObject({ packageVersion: 1 });
			const download = (version: number, auth: string) =>
				http.get(`${trip}/offline-packages/${version}/download`).set("Authorization", auth);
			await download(1, porterAuth).expect(404);
			const [{ id: booking }] = await db.query(
				"INSERT INTO bookings(trip_id,user_id,status,num_people) VALUES($1,$2,'confirmed',1) RETURNING id",
				[tripId, camper.id]
			);
			await db.query(
				"INSERT INTO booking_members(booking_id,user_id,member_status) VALUES($1,$2,'registered')",
				[booking, camper.id]
			);
			const binary = (version: number, auth: string) =>
				download(version, auth)
					.buffer(true)
					.parse((res, done) => {
						const parts: Buffer[] = [];
						res.on("data", (part) => parts.push(Buffer.from(part)));
						res.on("end", () => done(null, Buffer.concat(parts)));
					})
					.expect(200);
			const firstZip: Buffer = (await binary(1, camper.auth)).body;
			expect(sha256(firstZip)).toBe(first?.sha256);
			await db.query(
				"INSERT INTO trip_porters(trip_id,porter_id,status) VALUES($1,$2,'assigned')",
				[tripId, camper.id]
			);
			await http
				.post(`${trip}/lifecycle/start`)
				.set("Authorization", porterAuth)
				.expect(409)
				.expect(({ body }) => expect(body.code).toBe("PACKAGE_DEPARTURE_NOT_READY"));
			expect((await binary(1, porterAuth)).body).toEqual(firstZip);
			const files = unzipSync(firstZip);
			const manifest = await packages.getManifest(tripId, 1);
			expect(manifest?.guidance).toHaveLength(topics.length);
			expect(
				manifest?.guidance.every((unit) => unit.documentVersionId === draft.versions[0].id)
			).toBe(true);
			for (const file of manifest?.files ?? []) expect(sha256(files[file.path])).toBe(file.sha256);
			expect(JSON.parse(Buffer.from(files["hazards.geojson"]).toString()).features).toMatchObject([
				{ geometry: nearby.geometry, properties: { evidence: "AUTHORITATIVE" } },
				{ geometry: area.geometry, properties: { evidence: "AUTHORITATIVE" } },
				{ geometry: nearby.geometry, properties: { evidence: "INFORMATIONAL" } },
			]);
			await db.query(
				"UPDATE checkpoints SET instructions='Tập trung bên lối vào phía đông.' WHERE id=$1",
				[checkpoint]
			);
			await drainImpacts();
			const second = await packages.getReadyMetadata(tripId, 2);
			if (!second) throw new Error("Impact failed to produce a replacement");
			expect((await binary(1, porterAuth)).body).toEqual(firstZip);
			const device = { deviceId: randomUUID(), packageId: second.id };
			await http
				.post(`${trip}/offline-package-policy/device-report`)
				.set("Authorization", porterAuth)
				.send({ ...device, sha256: second.sha256, status: "active" })
				.expect(201);
			await http
				.post(`${trip}/offline-package-policy/departure-ready`)
				.set("Authorization", porterAuth)
				.send(device)
				.expect(201);
			await http.post(`${trip}/lifecycle/start`).set("Authorization", porterAuth).expect(200);
			await db.query(
				"UPDATE checkpoints SET instructions='Tập trung bên lối vào phía tây.' WHERE id=$1",
				[checkpoint]
			);
			await drainImpacts();
			await http
				.get(`${trip}/offline-packages/latest`)
				.set("Authorization", porterAuth)
				.expect(200)
				.expect(({ body }) =>
					expect(body).toMatchObject({ packageVersion: 2, activationAllowed: false })
				);
			expect(await packages.getReadyMetadata(tripId, 3)).toBeNull();
			expect(provider.generate).toHaveBeenCalledTimes(1);
		} finally {
			await app.close();
		}
	} finally {
		for (const [key, value] of Object.entries(environment)) {
			if (value === undefined) Reflect.deleteProperty(process.env, key);
			else process.env[key] = value;
		}
		await maintenance.query(`DROP DATABASE IF EXISTS "${database}"`);
		await maintenance.end();
		await rm(root, { recursive: true, force: true });
	}
}, 90_000);
