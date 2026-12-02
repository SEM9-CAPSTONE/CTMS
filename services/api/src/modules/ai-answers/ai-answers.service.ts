import { createHash } from "node:crypto";
import {
	BadRequestException,
	ConflictException,
	HttpException,
	HttpStatus,
	Inject,
	Injectable,
	Logger,
	NotFoundException,
	Optional,
} from "@nestjs/common";
// biome-ignore lint/style/useImportType: Nest injection
import { ConfigService } from "@nestjs/config";
import type { AuthenticatedUser } from "../auth/jwt.strategy";
// biome-ignore lint/style/useImportType: Nest injection
import { RagRetrievalService } from "../rag/rag-retrieval.service";
// biome-ignore lint/style/useImportType: Nest injection
import { RagRepository, evidenceRef } from "../rag/rag.repository";
import { MAX_QUERY_LENGTH } from "../rag/rag.types";
import { answerSafetyV2 } from "./ai-answer-safety-v1";
import {
	aiUnavailable,
	ensureCamper,
	generationInput,
	groundedAnswer,
	invalidQuery,
} from "./ai-answers.policy";
// biome-ignore lint/style/useImportType: Nest injection
import { AiAnswersRepository } from "./ai-answers.repository";
import {
	MAX_ANSWER_REQUEST_MS,
	type StoredAnswer,
	answered,
	citedEvidence,
	unavailableAnswer,
} from "./ai-answers.types";
// biome-ignore lint/style/useImportType: Nest injection
import { AiGenerationProvider } from "./ai-generation.provider";
import { TRACE_SCHEMA_VERSION } from "./ai-inference-trace";
import {
	approvedBaselineProtocol,
	baselineDisposition,
	baselineVersion,
} from "./emergency-baseline";
import {
	EMERGENCY_HEALTH_SOURCE,
	type EmergencyHealthSource,
	generalEmergencyContinuation,
	personalizeEmergencyAssessment,
} from "./emergency-personal-context";
import { openEmergencyContext, sealEmergencyContext } from "./emergency-safety-context";
import {
	approvedSafetyProtocol,
	assessEmergency,
	blocksEmergencyConflictingOutput,
	emergencySafetyEnabled,
	emergencySafetyFallback,
	fullEmergencyPolicyAvailable,
} from "./emergency-safety-engine";
// biome-ignore lint/style/useImportType: Nest injection
import { VerifiedAnswerCache, cacheableQuestion } from "./verified-answer-cache";

function withinDeadline<T>(task: Promise<T>, signal: AbortSignal): Promise<T> {
	return new Promise((resolve, reject) => {
		const timeout = () => reject(aiUnavailable("AI_TIMEOUT"));
		if (signal.aborted) timeout();
		else signal.addEventListener("abort", timeout, { once: true });
		void task.then(resolve, reject).finally(() => signal.removeEventListener("abort", timeout));
	});
}

type AnswerInput = {
	requestId: string;
	question: string;
	locale: string;
	emergencyContext?: string;
};

@Injectable()
export class AiAnswersService {
	private readonly logger = new Logger(AiAnswersService.name);

	constructor(
		private readonly rag: RagRetrievalService,
		private readonly evidence: RagRepository,
		private readonly provider: AiGenerationProvider,
		private readonly repository: AiAnswersRepository,
		@Optional()
		@Inject(EMERGENCY_HEALTH_SOURCE)
		private readonly emergencyHealthSource?: EmergencyHealthSource,
		@Optional() private readonly config?: ConfigService,
		@Optional() private readonly verifiedCache?: VerifiedAnswerCache
	) {}

	async ask(actor: AuthenticatedUser, input: AnswerInput, clientSignal?: AbortSignal) {
		ensureCamper(actor);
		const { requestId, locale } = input;
		const question = input.question.trim();
		if (!question || input.question.length > MAX_QUERY_LENGTH || question.includes("\0")) {
			throw invalidQuery();
		}
		const startedAt = performance.now();
		const configured = Number(
			this.config?.get("AI_SURVIVAL_REQUEST_TIMEOUT_MS") ?? MAX_ANSWER_REQUEST_MS
		);
		const budget =
			Number.isInteger(configured) && configured >= 1000 && configured <= 13000
				? configured
				: MAX_ANSWER_REQUEST_MS;
		const deadline = startedAt + budget;
		const timeout = AbortSignal.timeout(budget);
		const signal = clientSignal ? AbortSignal.any([timeout, clientSignal]) : timeout;
		const safetyEnabled = emergencySafetyEnabled();
		if (!safetyEnabled) {
			const disposition = baselineDisposition(question);
			if (disposition || input.emergencyContext !== undefined) {
				const protocol = disposition === "EMERGENCY" ? approvedBaselineProtocol(locale) : null;
				if (!protocol) return this.fallback("AI_SAFETY_REFUSAL", locale, false);
				return {
					status: "SAFETY_ASSESSMENT" as const,
					severity: "EMERGENCY" as const,
					completeness: "SUFFICIENT" as const,
					protocol,
					clarificationId: null,
					policyVersion: baselineVersion,
					emergencyContext: null,
					answer: null,
					sources: [],
				};
			}
		}
		const publicQuestion =
			!input.emergencyContext && this.verifiedCache && fullEmergencyPolicyAvailable
				? cacheableQuestion(question, locale)
				: undefined;
		const publicAssessment = publicQuestion ? assessEmergency(question) : undefined;
		if (safetyEnabled) {
			const previous =
				typeof input.emergencyContext === "string"
					? openEmergencyContext(actor.userId, input.emergencyContext)
					: undefined;
			if (previous === null) throw invalidQuery();
			const general = publicAssessment ?? assessEmergency(question, previous);
			const assessment =
				this.emergencyHealthSource && general.severity === "WARNING"
					? await personalizeEmergencyAssessment(
							general,
							question,
							actor.userId,
							this.emergencyHealthSource
						)
					: general;
			if (assessment.severity !== "NORMAL") {
				return {
					status: "SAFETY_ASSESSMENT" as const,
					severity: assessment.severity,
					completeness: assessment.completeness,
					protocol: approvedSafetyProtocol(assessment.protocolId, locale),
					clarificationId: assessment.clarificationId,
					policyVersion: assessment.policyVersion,
					emergencyContext: sealEmergencyContext(
						actor.userId,
						generalEmergencyContinuation(assessment)
					),
					answer: null,
					sources: [],
				};
			}
		}
		const requestHash = createHash("sha256")
			.update(JSON.stringify({ question, locale }))
			.digest("hex");
		const timings: Record<string, number> = {};
		const telemetry: Record<string, string> = { requestId, outcome: "AI_UNAVAILABLE" };
		const measure = async <T>(stage: string, task: () => Promise<T>): Promise<T> => {
			const start = performance.now();
			try {
				return await task();
			} finally {
				timings[stage] = Math.round(performance.now() - start);
			}
		};

		let leaseId: string | null = null;
		try {
			const stored = await withinDeadline(
				this.repository.findByRequest(actor.userId, requestId),
				signal
			);
			if (stored) {
				const result = await this.replay(
					stored,
					requestHash,
					signal,
					deadline,
					locale,
					safetyEnabled
				);
				telemetry.outcome = result.status;
				return result;
			}
			const acquired = await withinDeadline(
				this.repository.acquire(actor.userId).then((id) => {
					if (id && signal.aborted) this.release(actor.userId, id, requestId);
					return id;
				}),
				signal
			);
			if (!acquired) {
				throw new HttpException({ code: "AI_RATE_LIMITED" }, HttpStatus.TOO_MANY_REQUESTS);
			}
			leaseId = acquired;
			const completed = await withinDeadline(
				this.repository.findByRequest(actor.userId, requestId),
				signal
			);
			if (completed) {
				const result = await this.replay(
					completed,
					requestHash,
					signal,
					deadline,
					locale,
					safetyEnabled
				);
				telemetry.outcome = result.status;
				return result;
			}

			const generationQuestion =
				publicAssessment?.severity === "NORMAL" ? (publicQuestion ?? question) : question;
			const rag = await measure("retrievalMs", () =>
				withinDeadline(
					this.rag.retrieve(
						actor,
						{ question: generationQuestion, locale },
						deadline,
						publicAssessment?.severity === "NORMAL"
					),
					signal
				).catch((error: unknown) => {
					if (error instanceof BadRequestException) throw invalidQuery();
					throw aiUnavailable(
						signal.aborted || performance.now() >= deadline - 1
							? "AI_TIMEOUT"
							: "RETRIEVAL_UNAVAILABLE"
					);
				})
			);
			telemetry.retrievalConfigVersion = rag.retrievalConfigVersion;
			telemetry.outcome = "INSUFFICIENT_CONTEXT";
			if (rag.status === "INSUFFICIENT_CONTEXT") {
				telemetry.reason = rag.reason;
				return this.fallback("AI_KNOWLEDGE_INSUFFICIENT", locale, safetyEnabled);
			}
			const body = generationInput(rag, generationQuestion, locale);
			if (!body) {
				telemetry.reason = "CONTEXT_BUDGET";
				return this.fallback("AI_KNOWLEDGE_INSUFFICIENT", locale, safetyEnabled);
			}

			const retrieved = rag.selectedChunks.map(evidenceRef);
			const verifiedCache = this.verifiedCache;
			const cacheKey =
				publicAssessment?.severity === "NORMAL"
					? verifiedCache?.key(
							body,
							retrieved,
							rag.retrievalConfigVersion,
							publicAssessment.policyVersion
						)
					: undefined;
			const cached =
				cacheKey && verifiedCache
					? await measure("cacheLookupMs", () =>
							withinDeadline(verifiedCache.read(cacheKey), signal)
						)
					: undefined;
			if (cacheKey) telemetry.cache = cached ? "HIT" : "MISS";
			const generation =
				cached ||
				(await measure("providerMs", () => {
					const remaining = this.remaining(deadline);
					return cacheKey && verifiedCache
						? verifiedCache.coalesce(cacheKey, signal, (sharedSignal) =>
								this.provider.generate(body, sharedSignal, remaining)
							)
						: this.provider.generate(body, signal, remaining);
				}).catch((error: unknown) => {
					const response = error instanceof HttpException ? error.getResponse() : null;
					const code =
						response && typeof response === "object" && "code" in response ? response.code : null;
					telemetry.reason =
						signal.aborted || code === "AI_TIMEOUT"
							? "PROVIDER_DEADLINE_EXCEEDED"
							: code === "AI_PROVIDER_RATE_LIMITED"
								? "PROVIDER_RATE_LIMITED"
								: code === "AI_PROVIDER_TRANSPORT"
									? "PROVIDER_TRANSPORT_FAILURE"
									: "PROVIDER_UNAVAILABLE";
					throw error;
				}));
			if (generation.status === "INSUFFICIENT_CONTEXT") {
				telemetry.reason = "GENERATION_TOKEN_BUDGET";
				return this.fallback("AI_KNOWLEDGE_INSUFFICIENT", locale, safetyEnabled);
			}
			const validateAndSave = async () => {
				if (generation.status === "REFUSED") {
					telemetry.reason = generation.reason ?? "MODEL_SEMANTIC_REFUSAL";
					return this.fallback("AI_SAFETY_REFUSAL", locale, safetyEnabled);
				}
				const verified = groundedAnswer(generation, rag.selectedChunks, locale, (reason) => {
					telemetry.reason = reason;
				});
				if (!verified) return this.fallback("AI_SAFETY_REFUSAL", locale, safetyEnabled);
				if (safetyEnabled && blocksEmergencyConflictingOutput(generation.answerText)) {
					telemetry.reason = "MEDICAL_SAFETY_REJECTED";
					return this.fallback("AI_SAFETY_REFUSAL", locale, safetyEnabled);
				}
				const cited = verified.cited.map(evidenceRef);
				const saved = await this.evidence.withCurrentEvidence(
					retrieved,
					Math.min(this.remaining(deadline), 1500),
					(manager) => {
						if (signal.aborted) throw aiUnavailable("AI_TIMEOUT");
						return this.repository.save(
							manager,
							actor.userId,
							acquired,
							requestId,
							{
								request_hash: requestHash,
								locale,
								question,
								answer: verified.answer,
								retrieved_evidence: retrieved,
								cited_chunk_ids: cited.map(({ chunkId }) => chunkId),
							},
							{
								provider: generation.provider,
								model: generation.model,
								promptVersion: generation.promptVersion,
								trace: {
									...generation.trace,
									schemaVersion: TRACE_SCHEMA_VERSION,
									retrievalSettings: rag.retrievalSettings,
									safetyPolicyVersion: answerSafetyV2.version,
									responseLocale: locale,
									sourceLocales: [...new Set(retrieved.map(({ source }) => source.locale))],
								},
							},
							rag.retrievalConfigVersion
						);
					},
					cited
				);
				if (signal.aborted) throw aiUnavailable("AI_TIMEOUT");
				if (!saved) telemetry.reason = "SOURCE_CHANGED";
				return saved
					? answered(saved)
					: this.fallback("AI_KNOWLEDGE_INSUFFICIENT", locale, safetyEnabled);
			};
			const result = await measure("validationAndPersistenceMs", () =>
				withinDeadline(validateAndSave(), signal)
			);
			if (generation.status === "ANSWERED") {
				const { model, provider, promptVersion } = generation;
				Object.assign(telemetry, { model, provider, promptVersion });
				if (cacheKey && !cached && result.status === "ANSWERED")
					void this.verifiedCache?.remember(cacheKey, generation);
			}
			telemetry.outcome = result.status;
			return result;
		} catch (error) {
			const failure = signal.aborted
				? aiUnavailable("AI_TIMEOUT")
				: error instanceof HttpException
					? error
					: aiUnavailable();
			const response = failure.getResponse();
			telemetry.outcome =
				typeof response === "object" && "code" in response
					? String(response.code)
					: "AI_UNAVAILABLE";
			if (
				safetyEnabled &&
				typeof response === "object" &&
				[
					"AI_TIMEOUT",
					"AI_UNAVAILABLE",
					"AI_PROVIDER_RATE_LIMITED",
					"AI_PROVIDER_TRANSPORT",
					"RETRIEVAL_UNAVAILABLE",
				].includes(telemetry.outcome)
			) {
				const safetyFallback = emergencySafetyFallback(locale);
				if (safetyFallback) {
					throw new HttpException({ ...response, safetyFallback }, failure.getStatus());
				}
			}
			throw failure;
		} finally {
			if (leaseId) {
				this.release(actor.userId, leaseId, requestId);
			}
			this.logger.log({
				...telemetry,
				...timings,
				durationMs: Math.round(performance.now() - startedAt),
			});
		}
	}

	async sources(actor: AuthenticatedUser, answerId: string) {
		ensureCamper(actor);
		const stored = await this.repository.findForOwner(actor.userId, answerId).catch(() => {
			throw aiUnavailable();
		});
		if (!stored) throw new NotFoundException({ code: "AI_ANSWER_NOT_FOUND" });
		return { answerId, sources: answered(stored).sources };
	}

	private release(userId: string, leaseId: string, requestId: string) {
		void this.repository
			.release(userId, leaseId)
			.catch(() => this.logger.warn({ requestId, outcome: "AI_LEASE_RELEASE_FAILED" }));
	}

	private remaining(deadline: number): number {
		const remaining = Math.floor(deadline - performance.now());
		if (remaining < 1) throw aiUnavailable("AI_TIMEOUT");
		return remaining;
	}

	private fallback(
		code: Parameters<typeof unavailableAnswer>[0],
		locale: string,
		safetyEnabled: boolean
	) {
		const result = unavailableAnswer(code);
		const fallback = safetyEnabled ? emergencySafetyFallback(locale) : null;
		return fallback ? { ...result, safetyFallback: fallback } : result;
	}

	private async replay(
		row: StoredAnswer,
		requestHash: string,
		signal: AbortSignal,
		deadline: number,
		locale: string,
		safetyEnabled: boolean
	) {
		if (row.request_hash !== requestHash) {
			throw new ConflictException({ code: "AI_REQUEST_ID_CONFLICT" });
		}
		const cited = citedEvidence(row);
		if (safetyEnabled && blocksEmergencyConflictingOutput(row.answer)) {
			return this.fallback("AI_SAFETY_REFUSAL", locale, safetyEnabled);
		}
		if (cited.length === 0 || cited.length !== row.cited_chunk_ids.length) {
			return this.fallback("AI_KNOWLEDGE_INSUFFICIENT", locale, safetyEnabled);
		}
		return (
			(await withinDeadline(
				this.evidence.withCurrentEvidence(
					row.retrieved_evidence,
					Math.min(this.remaining(deadline), 1500),
					async () => answered(row),
					cited
				),
				signal
			)) ?? this.fallback("AI_KNOWLEDGE_INSUFFICIENT", locale, safetyEnabled)
		);
	}
}
