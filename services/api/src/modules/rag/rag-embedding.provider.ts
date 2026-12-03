import { createHash } from "node:crypto";
import { BadRequestException, Injectable, ServiceUnavailableException } from "@nestjs/common";
// biome-ignore lint/style/useImportType: Nest injection
import { ConfigService } from "@nestjs/config";
import {
	EMBEDDING_DIMENSIONS,
	EMBEDDING_MODEL,
	EMBEDDING_REVISION,
} from "../knowledge-chunks/knowledge-chunks.types";
import { CONTEXT_TOKENIZER } from "./rag.types";

const MAX_RESPONSE_BYTES = 16384;
const NORM_TOLERANCE = 0.001;
export type ConversationIntent = "GREETING" | "ATTENTION" | "THANKS";
export type ConversationRoute = "GENERAL" | "SURVIVAL" | "MIXED" | "UNCERTAIN";

function unavailable() {
	return new ServiceUnavailableException({ code: "RAG_EMBEDDING_UNAVAILABLE" });
}

@Injectable()
export class RagEmbeddingProvider {
	private readonly publicResults = new Map<string, { expires: number; values: number[] }>();

	constructor(private readonly config: ConfigService) {}

	async conversationRoute(
		question: string,
		recentQuestions: string[],
		timeoutMs: number,
		shortGeneralReply = false
	): Promise<ConversationRoute> {
		const { route } = await this.request(
			"conversation-route",
			{ question, recentQuestions, ...(shortGeneralReply ? { shortGeneralReply } : {}) },
			timeoutMs
		);
		if (route === "GENERAL" || route === "SURVIVAL" || route === "MIXED" || route === "UNCERTAIN")
			return route;
		throw unavailable();
	}

	async conversationIntent(
		question: string,
		timeoutMs: number
	): Promise<ConversationIntent | null> {
		const { intent } = await this.request("conversation-intent", { question }, timeoutMs);
		return intent === "GREETING" || intent === "ATTENTION" || intent === "THANKS" ? intent : null;
	}

	async embed(question: string, timeoutMs: number, reuse = false): Promise<number[]> {
		const key = reuse ? this.publicKey(EMBEDDING_REVISION, question) : undefined;
		const cached = this.readPublic(key);
		if (cached) return cached;
		const result = await this.request("query-embedding", { question }, timeoutMs);
		const vector = result.embedding;
		if (
			result.dimensions !== EMBEDDING_DIMENSIONS ||
			!Array.isArray(vector) ||
			vector.length !== EMBEDDING_DIMENSIONS ||
			!vector.every((value) => typeof value === "number" && Number.isFinite(value)) ||
			Math.abs(Math.hypot(...vector) - 1) > NORM_TOLERANCE
		) {
			throw unavailable();
		}
		this.rememberPublic(key, vector);
		return vector;
	}

	async countPrefixes(blocks: string[], timeoutMs: number, reuse = false): Promise<number[]> {
		const key = reuse ? this.publicKey(CONTEXT_TOKENIZER, JSON.stringify(blocks)) : undefined;
		const cached = this.readPublic(key);
		if (cached) return cached;
		const result = await this.request("context-token-counts", { blocks }, timeoutMs);
		const counts = result.counts;
		if (
			result.tokenizer !== CONTEXT_TOKENIZER ||
			!Array.isArray(counts) ||
			counts.length !== blocks.length ||
			!counts.every((count) => Number.isSafeInteger(count) && count > 0)
		) {
			throw unavailable();
		}
		this.rememberPublic(key, counts);
		return counts;
	}

	private publicKey(revision: string, input: string) {
		return createHash("sha256").update(revision).update("\0").update(input).digest("hex");
	}

	private readPublic(key: string | undefined) {
		if (!key) return;
		const cached = this.publicResults.get(key);
		if (!cached || cached.expires <= performance.now()) return;
		this.publicResults.delete(key);
		this.publicResults.set(key, cached);
		return [...cached.values];
	}

	private rememberPublic(key: string | undefined, values: number[]) {
		if (!key) return;
		this.publicResults.delete(key);
		this.publicResults.set(key, { expires: performance.now() + 300_000, values: [...values] });
		if (this.publicResults.size > 128) {
			const oldest = this.publicResults.keys().next().value;
			if (oldest) this.publicResults.delete(oldest);
		}
	}

	private async request(
		path: "query-embedding" | "context-token-counts" | "conversation-intent" | "conversation-route",
		payload: object,
		timeoutMs: number
	): Promise<Record<string, unknown>> {
		const token = this.config.get<string>("KNOWLEDGE_SERVICE_TOKEN");
		if (!token) throw unavailable();
		try {
			const base = this.config.get<string>("KNOWLEDGE_SERVICE_URL") ?? "http://localhost:8001";
			const response = await fetch(`${base.replace(/\/$/, "")}/${path}`, {
				method: "POST",
				headers: { "Content-Type": "application/json", "X-CTMS-Knowledge-Token": token },
				body: JSON.stringify(payload),
				signal: AbortSignal.timeout(timeoutMs),
				redirect: "error",
			});
			if (!response.ok) {
				await response.body?.cancel();
				if (response.status === 422 && path === "query-embedding") {
					throw new BadRequestException({ code: "RAG_INVALID_QUERY" });
				}
				throw unavailable();
			}
			const reader = response.body?.getReader();
			if (!reader) throw unavailable();
			const parts: Uint8Array[] = [];
			let size = 0;
			while (true) {
				const { value, done } = await reader.read();
				if (done) break;
				size += value.byteLength;
				if (size > MAX_RESPONSE_BYTES) {
					await reader.cancel();
					throw unavailable();
				}
				parts.push(value);
			}
			const value: unknown = JSON.parse(Buffer.concat(parts).toString("utf8"));
			if (!value || typeof value !== "object") throw unavailable();
			const result = value as Record<string, unknown>;
			if (result.model !== EMBEDDING_MODEL || result.revision !== EMBEDDING_REVISION) {
				throw unavailable();
			}
			return result;
		} catch (error) {
			if (error instanceof BadRequestException) throw error;
			throw unavailable();
		}
	}
}
