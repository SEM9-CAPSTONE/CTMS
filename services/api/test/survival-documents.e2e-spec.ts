import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { KnowledgeChunksProvider } from "../src/modules/knowledge-chunks/knowledge-chunks.provider";
import { KnowledgeChunksRepository } from "../src/modules/knowledge-chunks/knowledge-chunks.repository";
import { DocumentStatus } from "../src/modules/survival-documents/survival-documents.types";
import { prepareSurvivalSourceFixture } from "./support/prepared-survival-source";
import {
	createSurvivalE2eApp,
	sourceTestEmail,
	sourceTestPassword,
} from "./support/survival-e2e-app";
import {
	type SourceTestDetail,
	fictionalMetadata,
	fictionalRights,
	uniqueFictionalPdf,
} from "./support/survival-source-fixture";

describe("CTMS-050 HTTP E2E with real login", () => {
	let app: INestApplication;
	let root: string;
	let bearer: string;
	const endpoint = "/api/admin/survival-documents";
	beforeAll(async () => {
		const setup = await createSurvivalE2eApp();
		app = setup.app;
		root = setup.storageRoot;
		const login = await request(app.getHttpServer())
			.post("/api/auth/login")
			.send({ identifier: sourceTestEmail("admin"), password: sourceTestPassword })
			.expect(200);
		bearer = `Bearer ${login.body.accessToken}`;
	}, 90000);
	afterAll(async () => {
		await app?.close();
		if (root) await rm(root, { recursive: true, force: true });
	});
	it("uploads, publishes, downloads and stops using an exact source version", async () => {
		const pdf = uniqueFictionalPdf();
		const metadata = {
			sourceTitle: "HTTP E2E fictional source",
			classification: fictionalMetadata.classification,
			locale: fictionalMetadata.locale,
		};
		const filename = `fictional-${randomUUID()}.pdf`;
		const upload = (filename: string, bytes = pdf) =>
			request(app.getHttpServer())
				.post(endpoint)
				.set("Authorization", bearer)
				.field("metadata", JSON.stringify(metadata))
				.attach("file", bytes, filename);
		let doc = (await upload(filename).expect(201)).body as SourceTestDetail;
		const id = doc.versions[0].id;
		expect(doc.versions[0].status).toBe(DocumentStatus.DRAFT);
		expect(doc.versions[0].rights.sourceReviewConfirmed).toBe(false);
		doc = await prepareSurvivalSourceFixture(
			app,
			app.get(KnowledgeChunksRepository).db,
			bearer,
			doc,
			{ confirmSource: true }
		);
		doc = (
			await request(app.getHttpServer())
				.post(`${endpoint}/${doc.id}/versions/${id}/publish`)
				.set("Authorization", bearer)
				.send({
					expectedRevision: doc.versions[0].revision,
					expectedDocumentRevision: doc.revision,
					confirmSource: true,
				})
				.expect(201)
		).body as SourceTestDetail;
		expect(doc.currentPublishedVersionId).toBe(id);
		expect(doc.versions[0].rights).toMatchObject({
			sourceReviewConfirmed: true,
			internalRagUseAllowed: false,
			offlineRedistributionAllowed: false,
		});
		expect(doc.versions[0].reviewedBy).toBeNull();
		expect(doc.history).toContainEqual(
			expect.objectContaining({
				action: "survival_document.publish",
				actorId: doc.versions[0].publishedBy,
				after: expect.objectContaining({
					checksum: doc.versions[0].checksum,
					sourceReviewConfirmed: true,
				}),
			})
		);
		const chunkSets = `${endpoint}/${doc.id}/versions/${id}/chunk-sets`;
		await request(app.getHttpServer()).post(chunkSets).set("Authorization", bearer).expect(404);
		await request(app.getHttpServer())
			.post(`${endpoint}/${doc.id}/versions/${id}/approve-processing`)
			.set("Authorization", bearer)
			.send({ expectedRevision: doc.versions[0].revision })
			.expect(404);
		const repo = app.get(KnowledgeChunksRepository);
		const provider = app.get(KnowledgeChunksProvider);
		const [event]: Array<{ id: string; payload: { regenerationNeeded: boolean } }> =
			await repo.db.query(
				"SELECT id,payload FROM survival_document_outbox WHERE version_id=$1 AND event_type='published_version_changed'",
				[id]
			);
		expect(event?.payload.regenerationNeeded).toBe(true);
		const [{ pending }]: Array<{ pending: number }> = await repo.db.query(
			`SELECT count(*)::int AS pending FROM survival_document_outbox e
			 WHERE (e.created_at,e.id) <= (
			   SELECT created_at,id FROM survival_document_outbox WHERE id=$1
			 ) AND NOT EXISTS (
			   SELECT 1 FROM knowledge_chunk_event_receipts r WHERE r.event_id=e.id
			 )`,
			[event.id]
		);
		// Other suites can leave earlier events on the shared test DB. Drain real batches.
		const configuration = provider.configuration();
		for (let batch = 0; batch < pending; batch++) {
			await repo.consumeEvents(configuration);
			if ((await repo.status(doc.id, id)).length > 0) break;
		}
		const queued = await request(app.getHttpServer())
			.get(chunkSets)
			.set("Authorization", bearer)
			.expect(200);
		expect(queued.body).toEqual([
			expect.objectContaining({ document_version_id: id, status: "READY", active: true }),
		]);
		const camperLogin = await request(app.getHttpServer())
			.post("/api/auth/login")
			.send({ identifier: sourceTestEmail("camper"), password: sourceTestPassword })
			.expect(200);
		const camperBearer = `Bearer ${camperLogin.body.accessToken}`;
		const reviewPath = `${endpoint}/${doc.id}/versions/${id}/rights`;
		const decision = {
			expectedRevision: doc.versions[0].revision,
			expectedDocumentRevision: doc.revision,
			licenseType: fictionalMetadata.licenseType,
			attribution: fictionalMetadata.attribution,
			rights: fictionalRights,
		};
		await request(app.getHttpServer())
			.get(`${endpoint}/${doc.id}`)
			.set("Authorization", camperBearer)
			.expect(403);
		await request(app.getHttpServer())
			.post(reviewPath)
			.set("Authorization", camperBearer)
			.send(decision)
			.expect(403);
		const reviewed = await request(app.getHttpServer())
			.post(reviewPath)
			.set("Authorization", bearer)
			.send(decision)
			.expect(200);
		expect(reviewed.body.knowledgeEligibility).toMatchObject({
			sourceIssue: null,
			offlineIssue: "USAGE_NOT_PERMITTED",
		});
		doc = reviewed.body as SourceTestDetail;
		await request(app.getHttpServer()).get(`${endpoint}/${doc.id}/versions/${id}/file`).expect(401);
		const bytes = await request(app.getHttpServer())
			.get(`${endpoint}/${doc.id}/versions/${id}/file`)
			.set("Authorization", bearer)
			.expect(200);
		expect(bytes.body).toEqual(pdf);
		doc = (
			await request(app.getHttpServer())
				.post(`${endpoint}/${doc.id}/versions/${id}/archive`)
				.set("Authorization", bearer)
				.send({ expectedRevision: doc.versions[0].revision, reason: "Test source withdrawn" })
				.expect(201)
		).body as SourceTestDetail;
		expect(doc.currentPublishedVersionId).toBeNull();
		expect(doc.versions[0].status).toBe(DocumentStatus.ARCHIVED);
		const duplicate = await upload(`renamed-${randomUUID()}.pdf`).expect(409);
		expect(duplicate.body).toMatchObject({
			code: "SOURCE_DUPLICATE_PDF",
			documentId: doc.id,
			versionId: id,
			versionNumber: 1,
			sourceTitle: metadata.sourceTitle,
		});
		const duplicateBoth = await upload(filename).expect(409);
		expect(duplicateBoth.body).toMatchObject({
			code: "SOURCE_DUPLICATE_PDF_NAME_AND_CONTENT",
			versionId: id,
		});
		const duplicateName = await upload(filename, uniqueFictionalPdf()).expect(409);
		expect(duplicateName.body).toMatchObject({
			code: "SOURCE_DUPLICATE_PDF_NAME",
			versionId: id,
		});
	});
	it.each(["camper", "host", "porter"])("rejects a real authenticated %s session", async (role) => {
		const login = await request(app.getHttpServer())
			.post("/api/auth/login")
			.send({ identifier: sourceTestEmail(role), password: sourceTestPassword })
			.expect(200);
		await request(app.getHttpServer())
			.get(endpoint)
			.set("Authorization", `Bearer ${login.body.accessToken}`)
			.expect(403);
	});
});
