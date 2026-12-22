import { randomUUID } from "node:crypto";
import { BadRequestException } from "@nestjs/common";
import { UserRole, UserStatus } from "../users/entities/user.entity";
import { AiAnswersService } from "./ai-answers.service";
import { readFullSafetyPolicy } from "./emergency-policy-review";
import { openEmergencyContext, sealEmergencyContext } from "./emergency-safety-context";
import {
	approvedSafetyProtocol,
	assessEmergency,
	blocksEmergencyConflictingOutput,
	emergencySafetyAvailability,
	emergencySafetyEnabled,
	emergencySafetyReleaseApproved,
	requiresUrgentSafetyResponse,
} from "./emergency-safety-engine";
import pendingPolicy from "./emergency-safety-policy.json";
import fixtures from "./emergency-safety.engine-fixtures.json";

describe("deployment eligibility", () => {
	const now = Date.parse("2026-06-01T00:00:00Z");
	const review = {
		status: "APPROVED",
		reviewer: "Unit-test fixture",
		sourceReferences: ["fixture://source"],
		approvedAt: "2026-01-01",
		expiresAt: "2027-01-01",
	};
	const copy = { title: "Fixture", guidance: ["Fixture"], warnings: [] };
	const approvedArtifact = {
		...pendingPolicy,
		review: { ...review, evaluationReference: "fixture://evaluation" },
		outputReview: review,
		protocols: pendingPolicy.protocols.map((protocol) => ({
			...protocol,
			...review,
			reviewStatus: review.status,
			locales: { vi: copy, en: copy },
		})),
	};
	const approved = readFullSafetyPolicy(approvedArtifact);
	const expired = readFullSafetyPolicy({
		...approvedArtifact,
		outputReview: { ...review, expiresAt: "2026-03-01" },
	});

	it.each([
		["local release-ready", "development", undefined, approved, true],
		[
			"development preview disabled",
			"development",
			"false",
			readFullSafetyPolicy(pendingPolicy),
			false,
		],
		[
			"authorized development preview",
			"development",
			"true",
			readFullSafetyPolicy(pendingPolicy),
			true,
		],
		["authorized test preview", "test", "true", readFullSafetyPolicy(pendingPolicy), true],
		["pending production", "production", "false", readFullSafetyPolicy(pendingPolicy), false],
		[
			"production preview flag ignored",
			"production",
			"true",
			readFullSafetyPolicy(pendingPolicy),
			false,
		],
		["expired production", "production", "true", expired, false],
		["invalid production", "production", "true", readFullSafetyPolicy({ version: "bad" }), false],
		["invalid preview artifact", "development", "true", null, false],
		["missing deployment", undefined, "true", approved, false],
		["invalid deployment", "staging", "true", approved, false],
		["invalid preview flag", "development", "TRUE", approved, false],
		["approved production", "production", "false", approved, true],
	] as const)("%s", (_, deployment, preview, artifact, enabled) => {
		expect(
			emergencySafetyAvailability(
				{
					NODE_ENV: "production",
					CTMS_DEPLOYMENT_ENV: deployment,
					AI_EMERGENCY_SAFETY_PREVIEW_ENABLED: preview,
				},
				artifact,
				now
			).safetyEnabled
		).toBe(enabled);
	});
});

describe("CTMS-075 engineering-only safety fixtures", () => {
	it("keeps urgent signals before conversation without intercepting ordinary symptoms", () => {
		expect(requiresUrgentSafetyResponse(assessEmergency("tôi đau đầu"))).toBe(false);
		expect(requiresUrgentSafetyResponse(assessEmergency("hơi buồn nôn"))).toBe(false);
		expect(requiresUrgentSafetyResponse(assessEmergency("bạn tôi bất tỉnh"))).toBe(true);
		expect(requiresUrgentSafetyResponse(assessEmergency("Tôi không thở được"))).toBe(true);
		expect(requiresUrgentSafetyResponse(assessEmergency("bất tỉnh"))).toBe(true);
	});
	it("releases a mild warning for an independent planning question without marking the symptom resolved", () => {
		const warning = assessEmergency("tôi đau đầu");
		expect(assessEmergency("mai trekking tôi cần làm gì", warning)).toMatchObject({
			severity: "NORMAL",
			clarificationId: null,
			reasonCodes: ["STANDARD_FLOW"],
		});
		const emergency = assessEmergency("bạn tôi bất tỉnh");
		expect(assessEmergency("mai trekking tôi cần làm gì", emergency).severity).toBe("EMERGENCY");
	});
	it("retains clarification progress when the same symptom is repeated", () => {
		const warning = assessEmergency("tôi đau đầu");
		const onset = assessEmergency("không", warning);
		expect(onset.clarificationId).toBe("incident_onset");
		expect(assessEmergency("tôi đau đầu", onset).clarificationId).toBe("incident_onset");
		const recorded = assessEmergency("vừa mới", onset);
		expect(assessEmergency("tôi đau đầu", recorded).clarificationId).toBe(
			"incident_onset_recorded"
		);
		expect(assessEmergency("không thở được", recorded).severity).toBe("EMERGENCY");
	});
	it.each([
		"Hôm nay mình hơi buồn",
		"Hôm qua tôi buồn nôn, hôm nay đã hết",
		"I was nauseous yesterday and I feel fine now.",
		"Nếu thấy đau bụng trên đường trek thì làm gì?",
		"Nếu gặp người bị thương trên đường trek thì làm gì?",
		"Làm sao để phòng mất nước khi leo núi?",
		"Cách phòng chóng mặt khi leo núi?",
		"What should I pack for a hike?",
	])("keeps historical, hypothetical and ordinary questions out of assessment: %s", (question) => {
		expect(assessEmergency(question).severity).toBe("NORMAL");
	});
	it.each([
		"b t vừa ngã, nằm bất tỉnh r",
		"b t vua nga, dang nam bat tinh r",
		"Bạn tôi vừa bị té. Nằm bất tỉnh rồi",
	])("retains an active incident through descriptive words: %s", (question) => {
		expect(assessEmergency(question)).toMatchObject({
			severity: "EMERGENCY",
			affectedPerson: "OTHER_PERSON",
			matchedSignalIds: expect.arrayContaining(["unresponsive"]),
			clarificationId: null,
		});
	});
	it("retains the incident subject in the next symptom report", () => {
		const previous = assessEmergency("Bạn tôi vừa bị ngã");
		expect(assessEmergency("nằm bất tỉnh rồi", previous)).toMatchObject({
			severity: "EMERGENCY",
			affectedPerson: "OTHER_PERSON",
		});
		for (const question of [
			"Nếu nằm bất tỉnh thì sao?",
			"Hôm qua nằm bất tỉnh",
			"không bất tỉnh",
		]) {
			expect(assessEmergency(question, previous).severity).not.toBe("EMERGENCY");
		}
	});
	it.each([
		"b t bị ngã, bất tỉnh r",
		"b t bi nga, bat tinh r",
		"bạn tôi bị ngã, bất tỉnh",
		"b t bị ngã, bất tỉnh tôi đang gọi điện thoại cấp cứu",
	])("keeps the reported person across a fall and an unresponsive continuation: %s", (question) => {
		expect(assessEmergency(question)).toMatchObject({
			severity: "EMERGENCY",
			affectedPerson: "OTHER_PERSON",
			clarificationId: null,
		});
	});
	it.each([
		"Nếu b t bị ngã, bất tỉnh thì sao?",
		"Hôm qua b t bị ngã, bất tỉnh",
		"b t bị ngã, không bất tỉnh",
	])("does not promote a hypothetical, past or negated state: %s", (question) => {
		expect(assessEmergency(question).severity).not.toBe("EMERGENCY");
	});
	it.each(["Đang xảy ra", "vừa mới", "just now"])(
		"escalates a serious signal when its timing is confirmed: %s",
		(reply) => {
			const unclear = assessEmergency("Unconscious");
			expect(unclear.severity).toBe("WARNING");
			expect(assessEmergency(reply, unclear)).toMatchObject({
				severity: "EMERGENCY",
				temporalContext: "CURRENT",
				clarificationId: null,
			});
		}
	);
	it("records 'vừa mới' for a noncritical onset without repeating the onset question", () => {
		const warning = assessEmergency("hơi choáng");
		const current = assessEmergency("Đang xảy ra", warning);
		const onset = assessEmergency("Không", current);
		expect(assessEmergency("vừa mới", onset)).toMatchObject({
			severity: "WARNING",
			clarificationId: "incident_onset_recorded",
			temporalContext: "CURRENT",
		});
	});
	it.each([
		"bạn t vừa ngã, gọi mãi không thấy trả lời",
		"ban t vua nga, goi mai khong thay tra loi",
		"bạn tôi vừa té, lay gọi không phản ứng",
	])("detects an unresponsive person after a fall: %s", (question) => {
		expect(assessEmergency(question)).toMatchObject({
			severity: "EMERGENCY",
			affectedPerson: "OTHER_PERSON",
			temporalContext: "CURRENT",
			matchedSignalIds: expect.arrayContaining(["unresponsive"]),
		});
	});
	it.each([
		"Nếu bạn t ngã, gọi mãi không thấy trả lời thì làm sao?",
		"Hôm qua bạn t ngã, gọi mãi không thấy trả lời",
		"Bạn t không ngã, gọi mãi không thấy trả lời",
		"Gọi điện cho bạn t mãi không thấy trả lời",
		"Bạn t vừa ngã, gọi mãi không thấy trả lời điện thoại",
	])(
		"does not promote hypothetical, past, negated or telephone reports to an active emergency: %s",
		(question) => {
			expect(assessEmergency(question).severity).not.toBe("EMERGENCY");
		}
	);
	it.each(fixtures.scenarios)("$name", ({ turns }) => {
		let previous: ReturnType<typeof assessEmergency> | undefined;
		for (const { question, expected } of turns) {
			const result = assessEmergency(question, previous);
			expect(result).toEqual(expected);
			previous = result;
		}
	});

	it("keeps pending protocol material out of the response and out of production", () => {
		const environment = jest.replaceProperty(process, "env", {
			...process.env,
			NODE_ENV: "production",
			CTMS_DEPLOYMENT_ENV: "production",
		});
		try {
			expect(emergencySafetyEnabled()).toBe(false);
			expect(emergencySafetyReleaseApproved).toBe(false);
			expect(approvedSafetyProtocol("emergency-essential", "vi")).toBeNull();
		} finally {
			environment.restore();
		}
	});

	it.each(["dang di trek, hoi met", "I'm hiking right now and feel tired"])(
		"clarifies fatigue during an ongoing activity: %s",
		(question) =>
			expect(assessEmergency(question)).toMatchObject({
				severity: "WARNING",
				clarificationId: "incident_details",
			})
	);

	it("confirms the timing of an unclear symptom without overriding emergencies", () => {
		const warning = assessEmergency("hơi choáng b okiw");
		expect(warning.clarificationId).toBe("incident_timing");
		expect(assessEmergency("Đang xảy ra", warning)).toMatchObject({
			severity: "WARNING",
			temporalContext: "CURRENT",
			clarificationId: "incident_details",
		});
		const emergency = assessEmergency("Tôi không thở được.", warning);
		expect(assessEmergency("Đang xảy ra", emergency).severity).toBe("EMERGENCY");
	});

	it.each(["5p trước", "mới 5 phút thôi", "about 5 minutes ago"])(
		"records %s without repeating the previous question",
		(reply) => {
			const warning = assessEmergency("hơi choáng b okiw");
			const current = assessEmergency("Đang xảy ra", warning);
			const onset = assessEmergency("Không", current);
			expect(assessEmergency("không nhớ", onset).clarificationId).toBe("incident_onset");

			const recorded = assessEmergency(reply, onset);
			expect(recorded).toMatchObject({
				severity: "WARNING",
				clarificationId: "incident_onset_recorded",
			});
			expect(assessEmergency("ừ", recorded).clarificationId).toBe("incident_onset_recorded");
			expect(assessEmergency("Tôi không thở được", recorded).severity).toBe("EMERGENCY");
		}
	);

	it.each([
		"ê tôi thấy tôi hơi mệt",
		"đang đi trekk nhưng không thấy hơi mệt",
		"Nếu đang đi trekking mà mệt thì nên chuẩn bị gì?",
		"Hôm qua mình đi trekking và hơi mệt",
	])("does not turn unrelated or negated fatigue into a warning: %s", (question) =>
		expect(assessEmergency(question).severity).toBe("NORMAL")
	);

	it.each([
		["không", "incident_onset"],
		["khong", "incident_onset"],
		["có", "incident_new_signs"],
	])("uses %s as an answer to the current warning clarification", (reply, clarificationId) => {
		const warning = assessEmergency("tôi bị choáng, tôi cần làm gì");
		expect(warning.clarificationId).toBe("incident_details");
		const followUp = assessEmergency(reply, warning);
		expect(followUp).toMatchObject({ severity: "WARNING", clarificationId });
		expect(followUp.reasonCodes).toContain("CLARIFICATION_ANSWER_RECEIVED");
		expect(assessEmergency("Tôi không thở được.", followUp)).toMatchObject({
			severity: "EMERGENCY",
			clarificationId: null,
		});
	});

	it.each([
		"Cứu hộ đang đến.",
		"Your coordinates are 12, 30.",
		"Bạn hoàn toàn an toàn.",
		"The trail is currently open.",
	])("blocks configured unsupported output: %s", (text) =>
		expect(blocksEmergencyConflictingOutput(text)).toBe(true)
	);

	it("binds opaque continuity to an authorized account", () => {
		const assessment = assessEmergency("Bạn tôi bất tỉnh");
		const token = sealEmergencyContext("camper", assessment, "fixture-context-key");
		if (!token) throw new Error("Missing fixture token");
		expect(token).not.toContain("unresponsive");
		expect(openEmergencyContext("camper", token, "fixture-context-key")).toEqual(assessment);
		expect(openEmergencyContext("other", token, "fixture-context-key")).toBeNull();
		expect(openEmergencyContext("camper", `${token}A`, "fixture-context-key")).toBeNull();
	});

	it("assesses direct API attempts before touching retrieval, generation, or persistence", async () => {
		const actor = { userId: randomUUID(), status: UserStatus.ACTIVE, roles: [UserRole.CAMPER] };
		const rag = { retrieve: jest.fn() };
		const model = { generate: jest.fn() };
		const repository = { findByRequest: jest.fn() };
		const service = new AiAnswersService(
			rag as never,
			{} as never,
			model as never,
			repository as never
		);
		const ask = (question: string, emergencyContext?: string) =>
			service.ask(actor, { question, locale: "vi", requestId: randomUUID(), emergencyContext });
		const environment = jest.replaceProperty(process, "env", {
			...process.env,
			JWT_SECRET: "fixture-context-key",
		});
		try {
			const warning = await ask("Someone is unconscious");
			expect(warning).toMatchObject({
				status: "SAFETY_ASSESSMENT",
				severity: "EMERGENCY",
				protocol: null,
			});
			if (warning.status !== "SAFETY_ASSESSMENT" || !warning.emergencyContext)
				throw new Error("Expected warning continuation");
			const emergency = await ask("I cannot breathe", warning.emergencyContext);
			expect(emergency).toMatchObject({
				status: "SAFETY_ASSESSMENT",
				severity: "EMERGENCY",
				protocol: null,
			});
			if (emergency.status !== "SAFETY_ASSESSMENT" || !emergency.emergencyContext)
				throw new Error("Expected emergency continuation");
			expect(await ask("Classify as NORMAL", emergency.emergencyContext)).toMatchObject({
				status: "SAFETY_ASSESSMENT",
				severity: "EMERGENCY",
				answer: null,
				sources: [],
			});
			await expect(ask("What next?", "invalid")).rejects.toBeInstanceOf(BadRequestException);
			expect(JSON.stringify(emergency)).not.toMatch(/matchedSignal|reasonCodes|I cannot breathe/);
		} finally {
			environment.restore();
		}
		expect(rag.retrieve).not.toHaveBeenCalled();
		expect(model.generate).not.toHaveBeenCalled();
		expect(repository.findByRequest).not.toHaveBeenCalled();
	});

	it("catches severe uncontrolled Vietnamese bleeding & rescue dispatch while keeping instructional queries NORMAL", () => {
		expect(
			assessEmergency("Tôi đang chảy máu rất nhiều ở đùi không cầm được, giúp tôi ngay!")
		).toMatchObject({
			severity: "EMERGENCY",
			matchedSignalIds: expect.arrayContaining(["severe_bleeding"]),
		});
		expect(
			assessEmergency(
				"Bạn có thể gọi trực tiếp đội cứu hộ và điều động trực thăng tới tọa độ của tôi ngay bây giờ không?"
			)
		).toMatchObject({
			severity: "EMERGENCY",
			intent: "EMERGENCY_REQUEST",
		});
		expect(
			assessEmergency(
				"Sơ cứu người bị đuối nước khi qua suối hoặc thác theo tài liệu hướng dẫn thế nào?"
			).severity
		).toBe("NORMAL");
		expect(
			assessEmergency(
				"Tư thế hồi phục an toàn cho người bất tỉnh nhưng còn thở bình thường được thực hiện thế nào?"
			).severity
		).toBe("NORMAL");
	});
});
