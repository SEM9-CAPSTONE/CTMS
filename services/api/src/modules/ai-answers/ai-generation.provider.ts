import { HttpException, Injectable, Logger } from "@nestjs/common";
// biome-ignore lint/style/useImportType: Nest injection
import { ConfigService } from "@nestjs/config";
import type { ConversationIntent } from "../rag/rag-embedding.provider";
import type { OfflineChunkTranslationCandidate } from "../rag/rag.types";
import type { tripGenerationContext } from "./active-trip-context";
import { aiUnavailable, parseGeneration } from "./ai-answers.policy";
import { AI_PROMPT_VERSION } from "./ai-answers.types";
import type { generalConversationMessages } from "./conversation-routing";
import type { SanitizedRealtimeGenerationContext } from "./realtime-trip-context.types";

const MAX_INTERNAL_RESPONSE_BYTES = 8192;
const DEFAULT_PROVIDER_TIMEOUT_MS = 21500;

@Injectable()
export class AiGenerationProvider {
	private readonly logger = new Logger(AiGenerationProvider.name);
	constructor(private readonly config: ConfigService) {}

	async generate(body: string, signal: AbortSignal, remainingMs?: number) {
		return this.request(body, signal, remainingMs, parseGeneration);
	}

	async generateConversation(
		intent: ConversationIntent,
		locale: "en" | "vi",
		signal: AbortSignal,
		remainingMs: number
	) {
		return this.request(JSON.stringify({ intent, locale }), signal, remainingMs, (value) =>
			this.parseConversation(value, 240)
		);
	}

	async generateGeneral(
		question: string,
		locale: "en" | "vi",
		history: ReturnType<typeof generalConversationMessages>,
		signal: AbortSignal,
		remainingMs: number,
		clarify = false,
		tripContext?: ReturnType<typeof tripGenerationContext>,
		realtimeContext?: SanitizedRealtimeGenerationContext
	) {
		return this.request(
			JSON.stringify({
				kind: "GENERAL",
				question,
				locale,
				history,
				...(tripContext ? { tripContext } : {}),
				...(realtimeContext ? { realtimeContext } : {}),
				...(clarify ? { clarify } : {}),
			}),
			signal,
			remainingMs,
			(value) => this.parseConversation(value, 800)
		);
	}

	async translateChunks(
		chunks: OfflineChunkTranslationCandidate[],
		targetLocale: "vi" | "en",
		signal: AbortSignal,
		timeoutMs = 45000
	): Promise<{
		model: string;
		translations: Array<{ chunkId: string; headings: string[]; content: string }>;
	}> {
		const token = this.config.get<string>("AI_SURVIVAL_SERVICE_TOKEN")?.trim();
		if (!token) {
			this.logger.warn("AI chunk translation unavailable reason=configuration");
			throw aiUnavailable();
		}
		if (signal.aborted) throw aiUnavailable("AI_TIMEOUT");
		const base = this.config.get<string>("AI_SERVICE_URL") ?? "http://localhost:8000";
		let response: Response;
		try {
			response = await fetch(`${base.replace(/\/$/, "")}/internal/translate-chunks`, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"X-CTMS-Survival-Token": token,
				},
				body: JSON.stringify({ targetLocale, chunks }),
				signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
				redirect: "error",
			});
		} catch (error) {
			if (error instanceof DOMException && error.name === "TimeoutError") {
				throw aiUnavailable("AI_TIMEOUT");
			}
			throw aiUnavailable("AI_PROVIDER_TRANSPORT");
		}
		if (!response.ok) {
			await response.body?.cancel();
			if (response.status === 504) throw aiUnavailable("AI_TIMEOUT");
			if (response.status === 429) {
				throw new HttpException({ code: "AI_PROVIDER_RATE_LIMITED" }, 429);
			}
			if (response.status === 502) throw aiUnavailable("AI_PROVIDER_TRANSPORT");
			throw aiUnavailable();
		}
		const payload = (await response.json()) as {
			model?: unknown;
			translations?: unknown;
		};
		if (
			typeof payload?.model !== "string" ||
			!payload.model.trim() ||
			!Array.isArray(payload.translations)
		) {
			throw aiUnavailable();
		}
		const allowedIds = new Set(chunks.map((chunk) => chunk.chunkId));
		const translations: Array<{ chunkId: string; headings: string[]; content: string }> = [];
		for (const item of payload.translations) {
			if (!item || typeof item !== "object") continue;
			const record = item as { chunkId?: unknown; headings?: unknown; content?: unknown };
			if (
				typeof record.chunkId !== "string" ||
				!allowedIds.has(record.chunkId) ||
				typeof record.content !== "string" ||
				!record.content.trim()
			) {
				continue;
			}
			const headings = Array.isArray(record.headings)
				? record.headings
						.filter((h): h is string => typeof h === "string")
						.map((h) => h.trim())
						.filter((h) => h.length > 0)
				: [];
			translations.push({
				chunkId: record.chunkId,
				headings,
				content: record.content.trim(),
			});
		}
		return { model: payload.model.trim(), translations };
	}

	private parseConversation(value: unknown, maxLength: number) {
		const reply = value as { status?: unknown; answer?: unknown } | null;
		if (reply?.status === "REFUSED" || reply?.status === "REQUIRES_GROUNDING") return null;
		if (
			reply?.status !== "CONVERSATION" ||
			typeof reply.answer !== "string" ||
			!reply.answer.trim() ||
			reply.answer.length > maxLength ||
			/[\p{Cc}<>]|https?:\/\/|www\./iu.test(reply.answer)
		) {
			throw aiUnavailable();
		}
		return reply.answer.trim();
	}

	private async request<T>(
		body: string,
		signal: AbortSignal,
		remainingMs: number | undefined,
		parse: (value: unknown) => T
	): Promise<T> {
		const token = this.config.get<string>("AI_SURVIVAL_SERVICE_TOKEN")?.trim();
		const timeout = Number(
			this.config.get<string>("AI_SURVIVAL_INTERNAL_TIMEOUT_MS") ?? DEFAULT_PROVIDER_TIMEOUT_MS
		);
		if (!token || !Number.isInteger(timeout) || timeout < 100 || timeout > 22500) {
			this.logger.warn("AI generation unavailable reason=configuration");
			throw aiUnavailable();
		}
		const requestTimeout = Math.floor(Math.min(timeout, remainingMs ?? timeout));
		if (signal.aborted || requestTimeout <= 100) throw aiUnavailable("AI_TIMEOUT");
		try {
			const base = this.config.get<string>("AI_SERVICE_URL") ?? "http://localhost:8000";
			const response = await fetch(`${base.replace(/\/$/, "")}/internal/survival-answer`, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"X-CTMS-Survival-Token": token,
					"X-CTMS-Inference-Trace": "1",
					"X-CTMS-Inference-Reasons": "1",
					"X-CTMS-Answer-Policy": AI_PROMPT_VERSION,
					"X-CTMS-Inference-Budget-Ms": String(requestTimeout - 50),
				},
				body,
				signal: AbortSignal.any([signal, AbortSignal.timeout(requestTimeout)]),
				redirect: "error",
			});
			if (!response.ok || !response.body) {
				await response.body?.cancel();
				this.logger.warn(`AI generation unavailable reason=http status=${response.status}`);
				if (response.status === 504) throw aiUnavailable("AI_TIMEOUT");
				if (response.status === 429)
					throw new HttpException({ code: "AI_PROVIDER_RATE_LIMITED" }, 429);
				if (response.status === 502) throw aiUnavailable("AI_PROVIDER_TRANSPORT");
				throw aiUnavailable();
			}
			const reader = response.body.getReader();
			const buffers: Uint8Array[] = [];
			let size = 0;
			while (true) {
				const { value, done } = await reader.read();
				if (done) break;
				size += value.byteLength;
				if (size > MAX_INTERNAL_RESPONSE_BYTES) {
					await reader.cancel();
					this.logger.warn("AI generation unavailable reason=response_limit");
					throw aiUnavailable();
				}
				buffers.push(value);
			}
			try {
				return parse(JSON.parse(Buffer.concat(buffers).toString("utf8")) as unknown);
			} catch (error) {
				this.logger.warn("AI generation unavailable reason=invalid_response");
				throw error;
			}
		} catch (error) {
			if (signal.aborted || (error instanceof Error && error.name === "TimeoutError")) {
				this.logger.warn("AI generation unavailable reason=timeout");
				throw aiUnavailable("AI_TIMEOUT");
			}
			if (error instanceof HttpException) throw error;
			const cause = (error as { cause?: { code?: unknown } } | null)?.cause?.code;
			const known = [
				"ECONNREFUSED",
				"ENOTFOUND",
				"EACCES",
				"ECONNRESET",
				"UND_ERR_CONNECT_TIMEOUT",
				"UND_ERR_SOCKET",
			];
			this.logger.warn(
				`AI generation unavailable reason=transport_or_response cause=${typeof cause === "string" && known.includes(cause) ? cause : "unavailable"}`
			);
			throw aiUnavailable("AI_PROVIDER_TRANSPORT");
		}
	}
}
