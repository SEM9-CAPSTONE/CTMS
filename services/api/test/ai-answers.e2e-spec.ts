import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import type { INestApplication } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import request from "supertest";
import { DataSource } from "typeorm";
import { AiGenerationProvider } from "../src/modules/ai-answers/ai-generation.provider";
import {
	HealthProfileAdvice,
	preparationTopic,
} from "../src/modules/ai-answers/health-profile-advice";
import { RagRetrievalService } from "../src/modules/rag/rag-retrieval.service";
import {
	localInferenceTraceFixture,
	providerInferenceTraceFixture,
} from "./support/inference-trace-fixture";
import {
	createSurvivalE2eApp,
	sourceTestEmail,
	sourceTestPassword,
} from "./support/survival-e2e-app";

describe("CTMS-069 public HTTP contract", () => {
	let app: INestApplication;
	let root: string;
	let camperToken: string;
	let camperId: string;
	let hostToken: string;
	const endpoint = "/api/ai/answers";
	const answerFixture = "Đọc chú giải trên bản đồ.";
	const body = { question: "Làm sao đọc bản đồ địa hình?", locale: "vi", requestId: randomUUID() };
	const locale = "vi-XX";
	const noKnowledge = { ...body, locale };

	beforeAll(async () => {
		process.env.RAG_MIN_SCORE = "0.8";
		process.env.RAG_LOCALES = locale;
		process.env.RAG_SOURCE_LOCALES = locale;
		const setup = await createSurvivalE2eApp();
		app = setup.app;
		root = setup.storageRoot;
		const login = async (role: string) =>
			(
				await request(app.getHttpServer())
					.post("/api/auth/login")
					.send({ identifier: sourceTestEmail(role), password: sourceTestPassword })
					.expect(200)
			).body.accessToken as string;
		camperToken = await login("camper");
		hostToken = await login("host");
		const [camper]: Array<{ id: string }> = await app
			.get(DataSource)
			.query("SELECT id FROM users WHERE email=$1", [sourceTestEmail("camper")]);
		camperId = camper.id;
		await app
			.get(DataSource)
			.query("DELETE FROM ai_answer_request_limits WHERE user_id=$1", [camperId]);
	}, 90000);

	afterAll(async () => {
		if (app && camperId) {
			await app
				.get(DataSource)
				.query("DELETE FROM ai_answer_request_limits WHERE user_id=$1", [camperId]);
		}
		await app?.close();
		if (root) await rm(root, { recursive: true, force: true });
	});

	it("rejects absent and expired credentials, and an authenticated non-Camper", async () => {
		await request(app.getHttpServer()).post(endpoint).send(body).expect(401);
		const expired = app
			.get(JwtService)
			.sign({ sub: camperId, roles: ["camper"] }, { expiresIn: -60 });
		await request(app.getHttpServer())
			.post(endpoint)
			.auth(expired, { type: "bearer" })
			.send(body)
			.expect(401);
		await request(app.getHttpServer())
			.post(endpoint)
			.auth(hostToken, { type: "bearer" })
			.send(body)
			.expect(403);
	});

	it("isolates v2 sessions, persists General replay and preserves the original v1 route", async () => {
		const v2 = "/api/ai/chat/v2";
		const config = app.get(ConfigService);
		const db = app.get(DataSource);
		config.set("AI_CHAT_CONTEXT_ENABLED", "true");
		config.set("AI_CHAT_GENERAL_ENABLED", "true");
		const route = jest
			.spyOn(app.get(RagRetrievalService), "conversationRoute")
			.mockResolvedValue("GENERAL");
		const generate = jest
			.spyOn(app.get(AiGenerationProvider), "generateGeneral")
			.mockResolvedValue("Mình ở đây để lắng nghe.");
		const clearCooldown = () =>
			db.query("DELETE FROM ai_answer_request_limits WHERE user_id=$1", [camperId]);
		const ask = (payload: object) =>
			request(app.getHttpServer()).post(v2).auth(camperToken, { type: "bearer" }).send(payload);
		const initial = { requestId: randomUUID(), question: "Hôm nay mình hơi buồn.", locale: "vi" };
		const foreignConversation = randomUUID();
		const foreignRequest = randomUUID();
		const rate = (requestId: string, rating: string) =>
			request(app.getHttpServer())
				.patch(`${v2}/${requestId}/rating`)
				.auth(camperToken, { type: "bearer" })
				.send({ rating });
		try {
			await clearCooldown();
			await request(app.getHttpServer()).post(v2).send(initial).expect(401);
			await request(app.getHttpServer())
				.post(v2)
				.auth(hostToken, { type: "bearer" })
				.send(initial)
				.expect(403);
			await ask({ ...initial, history: [] }).expect(422);
			const first = await ask(initial).expect(200);
			expect(first.headers["cache-control"]).toBe("no-store");
			expect(first.body).toMatchObject({
				status: "CONVERSATION",
				conversationId: expect.any(String),
				sources: [],
			});
			expect((await ask(initial).expect(200)).body).toEqual(first.body);
			await request(app.getHttpServer())
				.patch(`${v2}/${initial.requestId}/rating`)
				.send({ rating: "USEFUL" })
				.expect(401);
			await rate(initial.requestId, "UNKNOWN").expect(422);
			await rate(initial.requestId, "USEFUL").expect(200, { rating: "USEFUL" });
			await rate(initial.requestId, "NOT_USEFUL").expect(200, { rating: "NOT_USEFUL" });
			await rate(initial.requestId, "NOT_USEFUL").expect(200, { rating: "NOT_USEFUL" });
			expect(
				await db.query(
					"SELECT general_rating FROM ai_chat_turns WHERE user_id=$1 AND request_id=$2",
					[camperId, initial.requestId]
				)
			).toEqual([{ general_rating: "NOT_USEFUL" }]);
			const cases = await db.query(
				`SELECT c.mode, j.priority, j.status, c.snapshot->'online'->>'answer' AS answer,
				 (SELECT count(*)::int FROM ai_investigation_jobs WHERE feedback_id=t.general_feedback_id AND priority=1) AS jobs
				 FROM ai_chat_turns t JOIN ai_investigation_cases c ON c.feedback_id=t.general_feedback_id
				 JOIN ai_investigation_jobs j ON j.id=c.latest_job_id WHERE t.user_id=$1 AND t.request_id=$2`,
				[camperId, initial.requestId]
			);
			expect(cases).toEqual([
				{ mode: "ONLINE", priority: 1, status: "PENDING", answer: first.body.answer, jobs: 1 },
			]);
			expect(generate).toHaveBeenCalledTimes(1);
			await clearCooldown();
			const followUp = {
				...initial,
				requestId: randomUUID(),
				question: "Bạn có thể nghe mình kể?",
				conversationId: first.body.conversationId,
			};
			await ask(followUp).expect(200);
			expect(generate.mock.calls[1]?.[2]).toEqual([
				{ role: "user", text: initial.question },
				{ role: "assistant", text: first.body.answer },
			]);
			await ask({ ...followUp, conversationId: randomUUID() }).expect(409);
			await clearCooldown();
			await db.query(
				`INSERT INTO ai_chat_turns(user_id,request_id,request_hash,conversation_id,question,general_answer)
				 SELECT id,$2,$3,$4,'Một câu hỏi riêng','Một câu trả lời riêng' FROM users WHERE email=$1`,
				[sourceTestEmail("host"), foreignRequest, "separate", foreignConversation]
			);
			await rate(foreignRequest, "USEFUL").expect(404);
			await ask({
				...followUp,
				requestId: randomUUID(),
				conversationId: foreignConversation,
			}).expect(404);
			await db.query(
				"UPDATE ai_chat_turns SET expires_at=clock_timestamp() WHERE user_id=$1 AND request_id=$2",
				[camperId, initial.requestId]
			);
			await rate(initial.requestId, "USEFUL").expect(404);
			expect(generate).toHaveBeenCalledTimes(2);
		} finally {
			route.mockRestore();
			generate.mockRestore();
			config.set("AI_CHAT_CONTEXT_ENABLED", "false");
			config.set("AI_CHAT_GENERAL_ENABLED", "false");
			await db.query("DELETE FROM ai_investigation_cases WHERE answer_id=$1 AND mode='ONLINE'", [
				initial.requestId,
			]);
			await db.query(
				"DELETE FROM ai_investigation_jobs WHERE feedback_id IN (SELECT general_feedback_id FROM ai_chat_turns WHERE user_id=$1 AND request_id=$2)",
				[camperId, initial.requestId]
			);
			await db.query("DELETE FROM ai_chat_turns WHERE user_id=$1", [camperId]);
			await db.query("DELETE FROM ai_chat_turns WHERE conversation_id=$1", [foreignConversation]);
			await clearCooldown();
		}
	});

	it("CTMS-075 independently interrupts a direct question and follows its context", async () => {
		const ask = (question: string, emergencyContext?: string) =>
			request(app.getHttpServer())
				.post(endpoint)
				.auth(camperToken, { type: "bearer" })
				.send({ question, requestId: randomUUID(), locale: "vi", emergencyContext });
		const initial = await ask("Bạn tôi bất tỉnh.").expect(200);
		expect(initial.headers["cache-control"]).toBe("no-store");
		expect(initial.body).toMatchObject({
			status: "SAFETY_ASSESSMENT",
			severity: "EMERGENCY",
			protocol: null,
			answer: null,
			sources: [],
			emergencyContext: expect.any(String),
		});
		expect(
			(await ask("Tôi phải làm gì tiếp?", initial.body.emergencyContext).expect(200)).body
		).toMatchObject({ severity: "EMERGENCY" });
		await ask("Tôi phải làm gì tiếp?", "invalid").expect(400);
	});

	it.each([
		{ name: "empty question", input: { ...body, question: "" }, expectedStatus: 400 },
		{ name: "blank question", input: { ...body, question: "  " }, expectedStatus: 400 },
		{
			name: "question over the length limit",
			input: { ...body, question: "x".repeat(2001) },
			expectedStatus: 422,
		},
		{ name: "invalid request ID", input: { ...body, requestId: "bad" }, expectedStatus: 422 },
		{ name: "provider override", input: { ...body, provider: "openai" }, expectedStatus: 422 },
		{
			name: "system prompt override",
			input: { ...body, systemPrompt: "override" },
			expectedStatus: 422,
		},
		{ name: "client-supplied sources", input: { ...body, sources: [] }, expectedStatus: 422 },
		{
			name: "client-supplied source locale",
			input: { ...body, sourceLocales: ["en"] },
			expectedStatus: 422,
		},
	])("rejects $name with $expectedStatus", async ({ input, expectedStatus }) => {
		await request(app.getHttpServer())
			.post(endpoint)
			.auth(camperToken, { type: "bearer" })
			.send(input)
			.expect(expectedStatus);
	});

	it("returns insufficient knowledge with no stored answer", async () => {
		const result = await request(app.getHttpServer())
			.post(endpoint)
			.auth(camperToken, { type: "bearer" })
			.send(noKnowledge)
			.expect(200);
		expect(result.headers["cache-control"]).toBe("no-store");
		expect(result.body).toEqual({
			status: "INSUFFICIENT_CONTEXT",
			code: "AI_KNOWLEDGE_INSUFFICIENT",
			answer: null,
			sources: [],
		});
	});

	it("projects only the Camper's own profile and never reads it on an emergency or absent evidence", async () => {
		const db = app.get(DataSource);
		const owner = await db.query("SELECT id FROM users WHERE email=$1", [sourceTestEmail("host")]);
		await db.query(
			`INSERT INTO health_profiles (user_id, activity_profile, allergies, dietary_restrictions)
			 VALUES ($1,$2,$3,'Lưu ý riêng'),($4,$5,'[]',NULL)`,
			[
				camperId,
				{ comfortableDistanceKm: 4, comfortableWalkingMinutes: 75, activityNotes: "Ghi chú riêng" },
				JSON.stringify([{ id: randomUUID(), name: "Tên dị ứng riêng" }]),
				owner[0].id,
				{ comfortableDistanceKm: 17 },
			]
		);
		const advice = app.get(HealthProfileAdvice);
		try {
			const topic = preparationTopic("Chuẩn bị chuyến đi");
			if (!topic) throw new Error("Expected a trip preparation topic");
			const consentPath = "/api/ai/health-profile-consent";
			await request(app.getHttpServer()).get(consentPath).expect(401);
			await request(app.getHttpServer())
				.get(consentPath)
				.auth(hostToken, { type: "bearer" })
				.expect(403);
			const initial = await request(app.getHttpServer())
				.get(consentPath)
				.auth(camperToken, { type: "bearer" })
				.expect(200);
			expect(initial.body.granted).toBe(false);
			expect(initial.headers["cache-control"]).toBe("no-store");
			expect(await advice.forPreparation(camperId, topic, "vi", 0)).toEqual([]);
			await request(app.getHttpServer())
				.patch(consentPath)
				.auth(camperToken, { type: "bearer" })
				.send({ granted: true, version: "old" })
				.expect(409);
			const accepted = await request(app.getHttpServer())
				.patch(consentPath)
				.auth(camperToken, { type: "bearer" })
				.send({ granted: true, version: initial.body.version })
				.expect(200);
			expect(accepted.body).toMatchObject({
				granted: true,
				externalHealthContextEnabled: false,
				grantedAt: expect.any(String),
			});
			expect(
				(
					await request(app.getHttpServer())
						.get(consentPath)
						.auth(camperToken, { type: "bearer" })
						.expect(200)
				).body.granted
			).toBe(true);
			const hints = (
				await advice.forPreparation(camperId, topic, "vi", accepted.body.revision)
			).join(" ");
			expect(hints).toContain("4 km và 75 phút");
			expect(hints).toContain("dị ứng");
			expect(hints).not.toMatch(/17 km|riêng/u);
			const profileRead = jest.spyOn(advice, "forPreparation");
			try {
				const ask = (question: string) =>
					request(app.getHttpServer())
						.post("/api/ai/chat/v2")
						.auth(camperToken, { type: "bearer" })
						.send({ question, locale, requestId: randomUUID(), useHealthProfile: true });
				const emergency = await ask("Tôi không thở được khi trekking").expect(200);
				expect(emergency.body.status).toBe("SAFETY_ASSESSMENT");
				await db.query("DELETE FROM ai_answer_request_limits WHERE user_id=$1", [camperId]);
				const insufficient = await ask("Chuẩn bị gì trước chuyến trekking?").expect(200);
				expect(insufficient.body.status).toBe("INSUFFICIENT_CONTEXT");
				expect(insufficient.body).not.toHaveProperty("healthProfileAdvice");
				expect(profileRead).not.toHaveBeenCalled();
			} finally {
				profileRead.mockRestore();
			}
			const revoked = await request(app.getHttpServer())
				.patch(consentPath)
				.auth(camperToken, { type: "bearer" })
				.send({ granted: false, version: "old" })
				.expect(200);
			expect(revoked.body).toMatchObject({ granted: false, revokedAt: expect.any(String) });
			expect(await advice.forPreparation(camperId, topic, "vi", accepted.body.revision)).toEqual(
				[]
			);
			const events = await db.query(
				"SELECT granted FROM ai_health_consent_events WHERE user_id=$1 ORDER BY revision",
				[camperId]
			);
			expect(events).toEqual([{ granted: true }, { granted: false }]);
		} finally {
			await db.query("DELETE FROM ai_health_consent_events WHERE user_id=$1", [camperId]);
			await db.query("DELETE FROM ai_health_consents WHERE user_id=$1", [camperId]);
			await db.query("DELETE FROM health_profiles WHERE user_id IN ($1,$2)", [
				camperId,
				owner[0].id,
			]);
			await db.query("DELETE FROM ai_answer_request_limits WHERE user_id=$1", [camperId]);
		}
	});

	it("returns the original English citation for a stored Vietnamese answer", async () => {
		const db = app.get(DataSource);
		const chunkId = randomUUID();
		const source = {
			documentId: randomUUID(),
			documentVersionId: randomUUID(),
			chunkSetId: randomUUID(),
			sourceVersion: 2,
			sourceTitle: "Fictional hiking guide",
			classification: "TREKKING_SAFETY",
			locale: "en",
		};
		const locations = [{ page: 3, itemRef: "#/texts/4" }];
		const [row]: Array<{ id: string }> = await db.query(
			`INSERT INTO ai_answers(user_id,request_id,request_hash,locale,answer,retrieved_evidence,
			 cited_chunk_ids,generation,retrieval_config_version)
			 VALUES($1,$2,$3,'vi',$4,$5,$6::uuid[],'{}','test') RETURNING id`,
			[
				camperId,
				randomUUID(),
				"e".repeat(64),
				answerFixture,
				JSON.stringify([{ chunkId, chunkIndex: 0, source, locations }]),
				[chunkId],
			]
		);
		try {
			const response = await request(app.getHttpServer())
				.get(`${endpoint}/${row.id}/sources`)
				.auth(camperToken, { type: "bearer" })
				.expect(200);
			expect(response.body.sources).toMatchObject([
				{
					locale: "en",
					documentVersionId: source.documentVersionId,
					sourceVersion: 2,
					chunkId,
					locations,
				},
			]);
		} finally {
			await db.query("DELETE FROM ai_answers WHERE id=$1", [row.id]);
		}
	});

	it("reports unavailable provenance and protects unknown, expired and other owners' answers", async () => {
		// Treat the existing Host fixture as a second Camper for the duration of this scenario.
		const db = app.get(DataSource);
		const [other]: Array<{ id: string }> = await db.query("SELECT id FROM users WHERE email=$1", [
			sourceTestEmail("host"),
		]);
		const [row]: Array<{ id: string }> = await db.query(
			`INSERT INTO ai_answers(user_id,request_id,request_hash,locale,answer,retrieved_evidence,
			 cited_chunk_ids,generation,retrieval_config_version)
			 VALUES($1,$2,$3,'vi','Đọc chú giải bản đồ.','[]',$4::uuid[],'{}','test') RETURNING id`,
			[camperId, randomUUID(), "a".repeat(64), [randomUUID()]]
		);
		const sources = `${endpoint}/${row.id}/sources`;
		try {
			await request(app.getHttpServer()).get(sources).expect(401);
			await request(app.getHttpServer())
				.get(sources)
				.auth(hostToken, { type: "bearer" })
				.expect(403);
			const owner = await request(app.getHttpServer())
				.get(sources)
				.auth(camperToken, { type: "bearer" })
				.expect(200);
			expect(owner.headers["cache-control"]).toBe("no-store");
			expect(owner.body).toEqual({ answerId: row.id, sources: [] });
			await request(app.getHttpServer())
				.get(`${endpoint}/${randomUUID()}/sources`)
				.auth(camperToken, { type: "bearer" })
				.expect(404);
			await db.query("INSERT INTO user_roles(user_id,role) VALUES($1,'camper')", [other.id]);
			await request(app.getHttpServer())
				.get(sources)
				.auth(hostToken, { type: "bearer" })
				.expect(404);
			await db.query("UPDATE ai_answers SET expires_at=clock_timestamp() WHERE id=$1", [row.id]);
			await request(app.getHttpServer())
				.get(sources)
				.auth(camperToken, { type: "bearer" })
				.expect(404);
		} finally {
			await db.query("DELETE FROM user_roles WHERE user_id=$1 AND role='camper'", [other.id]);
			await db.query("DELETE FROM ai_answers WHERE id=$1", [row.id]);
		}
	});

	it.each([undefined, localInferenceTraceFixture])(
		"accepts a legacy or traced Local Unsafe-only report (%#)",
		async (localTrace) => {
			const payload = {
				clientFeedbackId: randomUUID(),
				clientMutationId: randomUUID(),
				installationId: randomUUID(),
				localAnswerId: randomUUID(),
				revision: 1,
				createdAt: new Date().toISOString(),
				inferenceMode: "LOCAL",
				question: "  Chuẩn bị gì khi đi trekking? ",
				answer: "Mang áo mưa và bản đồ.\n",
				modelVersion: "1",
				rating: null,
				reportedUnsafe: true,
				...(localTrace ? { localTrace } : {}),
			};
			const send = (body: object, token = camperToken) =>
				request(app.getHttpServer())
					.post(`${endpoint}/feedback`)
					.auth(token, { type: "bearer" })
					.send(body);
			await request(app.getHttpServer()).post(`${endpoint}/feedback`).send(payload).expect(401);
			await send(payload, hostToken).expect(403);
			await send({ ...payload, reportedUnsafe: false }).expect(422);
			await send({ ...payload, question: undefined }).expect(422);
			await send({ ...payload, transcript: [answerFixture] }).expect(422);
			const accepted = await send(payload).expect(200);
			const db = app.get(DataSource);
			try {
				expect(accepted.headers["cache-control"]).toBe("no-store");
				expect(accepted.body).toEqual({
					feedbackId: expect.any(String),
					revision: 1,
					rating: null,
					reportedUnsafe: true,
				});
				expect((await send(payload).expect(200)).body).toEqual(accepted.body);
				await send({ ...payload, reason: "Cần kiểm tra lại" }).expect(409);
				expect(
					await db.query(
						"SELECT local_evidence,reason,review_status FROM ai_answer_feedback WHERE user_id=$1 AND local_answer_id=$2",
						[camperId, payload.localAnswerId]
					)
				).toEqual([
					{
						local_evidence: {
							question: payload.question,
							answer: payload.answer,
							modelId: null,
							modelVersion: "1",
							packageId: null,
							packageVersion: null,
							...(localTrace ? { localTrace } : {}),
						},
						reason: null,
						review_status: "pending",
					},
				]);
			} finally {
				await db.query("DELETE FROM ai_answer_feedback WHERE id=$1", [accepted.body.feedbackId]);
			}
		}
	);

	it.each(["traced", "legacy"])("links %s Online feedback to its answer", async (variant) => {
		const db = app.get(DataSource);
		const question = variant === "traced" ? body.question : null;
		const generation = {
			provider: "openai",
			model: "test-model",
			...(variant === "traced" ? { trace: providerInferenceTraceFixture } : {}),
		};
		const [row]: Array<{ id: string }> = await db.query(
			`INSERT INTO ai_answers(user_id,request_id,request_hash,locale,question,answer,retrieved_evidence,
			 cited_chunk_ids,generation,retrieval_config_version)
			 VALUES($1,$2,$3,'vi',$4,$5,'[]','{}',$6::jsonb,'test') RETURNING id`,
			[camperId, randomUUID(), "b".repeat(64), question, answerFixture, JSON.stringify(generation)]
		);
		const payload = {
			clientFeedbackId: randomUUID(),
			clientMutationId: randomUUID(),
			revision: 1,
			createdAt: new Date().toISOString(),
			inferenceMode: "ONLINE",
			answerId: row.id,
			rating: "USEFUL",
			reportedUnsafe: false,
		};
		const send = (data: object, token = camperToken) =>
			request(app.getHttpServer())
				.post(`${endpoint}/feedback`)
				.auth(token, { type: "bearer" })
				.send(data);
		const [other]: Array<{ id: string }> = await db.query("SELECT id FROM users WHERE email=$1", [
			sourceTestEmail("host"),
		]);
		try {
			await db.query("INSERT INTO user_roles(user_id,role) VALUES($1,'camper')", [other.id]);
			await send(payload, hostToken).expect(404);
			await send({ ...payload, answer: "Nội dung khác" }).expect(422);
			await send({ ...payload, localTrace: localInferenceTraceFixture }).expect(422);
			const accepted = await send(payload).expect(200);
			expect(accepted.body).toMatchObject({
				revision: 1,
				rating: "USEFUL",
				reportedUnsafe: false,
			});
			const change = {
				...payload,
				revision: 2,
				clientMutationId: randomUUID(),
				rating: "NOT_USEFUL",
			};
			const updated = await send(change).expect(200);
			expect(updated.body).toEqual({
				feedbackId: accepted.body.feedbackId,
				revision: 2,
				rating: "NOT_USEFUL",
				reportedUnsafe: false,
			});
			expect((await send(change).expect(200)).body).toEqual(updated.body);
			expect(
				await db.query(
					`SELECT a.question,a.answer,a.generation,f.rating,f.local_evidence FROM ai_answer_feedback f
				 JOIN ai_answers a ON a.id=f.answer_id WHERE f.id=$1`,
					[accepted.body.feedbackId]
				)
			).toEqual([
				{
					question,
					answer: answerFixture,
					generation,
					rating: "NOT_USEFUL",
					local_evidence: null,
				},
			]);
			await db.query("UPDATE ai_answers SET expires_at=clock_timestamp() WHERE id=$1", [row.id]);
			await send({ ...payload, revision: 3, clientMutationId: randomUUID() }).expect(404);
		} finally {
			await db.query("DELETE FROM user_roles WHERE user_id=$1 AND role='camper'", [other.id]);
			await db.query("DELETE FROM ai_answers WHERE id=$1", [row.id]);
		}
	});
});
