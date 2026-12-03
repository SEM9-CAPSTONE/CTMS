import { Injectable } from "@nestjs/common";
// biome-ignore lint/style/useImportType: Nest injection
import { ConfigService } from "@nestjs/config";
import type { RagSettings } from "./rag.config";
import type { RagChunk, RagQuery } from "./rag.types";

export const SEMANTIC_SELECTION_VERSION = "ctms-semantic-evidence-v1";
const MAX_SUMMARY_BYTES = 11600;
const MAX_REQUEST_BYTES = 16384;

function clipUtf8(text: string, bytes: number): string {
	let result = "";
	for (const character of text) {
		if (Buffer.byteLength(result) + Buffer.byteLength(character) > bytes) break;
		result += character;
	}
	return result;
}

/** Search hints only. Full original passages, never these summaries, become evidence. */
export function semanticCandidatePool(
	query: RagQuery,
	candidates: RagChunk[],
	settings: RagSettings
) {
	const language = query.locale.split("-")[0];
	const seen = new Set<string>();
	return candidates
		.filter((chunk) => {
			const key = `${chunk.source.documentVersionId}:${chunk.chunkId}`;
			if (
				seen.has(key) ||
				!settings.sourceLocales.includes(chunk.source.locale) ||
				chunk.score <
					(chunk.source.locale.split("-")[0] === language
						? settings.minScore
						: settings.crossLingualMinScore) ||
				chunk.content.trim().split(/\s+/u).length < 8
			)
				return false;
			seen.add(key);
			return true;
		})
		.slice(0, 128);
}

export function semanticSelectionPayload(query: RagQuery, pool: RagChunk[], topK: number) {
	const bytesPerCandidate = Math.min(
		480,
		Math.floor(MAX_SUMMARY_BYTES / Math.max(pool.length, 1)) - 32
	);
	const candidates = pool.map((chunk, index) => ({
		index,
		heading: clipUtf8(chunk.headings.join(" / "), Math.min(48, Math.floor(bytesPerCandidate / 4))),
		excerpt: clipUtf8(chunk.content, Math.max(32, Math.floor((bytesPerCandidate * 3) / 4))),
	}));
	const payload = JSON.stringify({
		question: query.question,
		locale: query.locale,
		topK,
		candidates,
	});
	return Buffer.byteLength(payload) <= MAX_REQUEST_BYTES ? payload : null;
}

export function parseSemanticSelection(value: unknown, pool: RagChunk[], settings: RagSettings) {
	if (!value || typeof value !== "object") throw new Error("Invalid semantic selection");
	const result = value as Record<string, unknown>;
	const indices = result.indices;
	if (
		Object.keys(result).sort().join(",") !== "indices,model,version" ||
		result.version !== SEMANTIC_SELECTION_VERSION ||
		typeof result.model !== "string" ||
		!/^[\w.:-]{1,128}$/u.test(result.model) ||
		!Array.isArray(indices) ||
		indices.length > settings.topK ||
		new Set(indices).size !== indices.length ||
		!indices.every((index) => Number.isInteger(index) && index >= 0 && index < pool.length)
	)
		throw new Error("Invalid semantic selection");
	const sources = new Set<string>();
	return indices.flatMap((index: number) => {
		const chunk = pool[index];
		if (sources.size >= settings.maxSources && !sources.has(chunk.source.documentId)) return [];
		sources.add(chunk.source.documentId);
		return [chunk];
	});
}

@Injectable()
export class RagSemanticSelectionProvider {
	constructor(private readonly config: ConfigService) {}

	enabled() {
		return (
			this.config.get("RAG_SEMANTIC_SELECTION_ENABLED") === "true" &&
			this.config.get("NODE_ENV") !== "production"
		);
	}

	async select(
		query: RagQuery,
		candidates: RagChunk[],
		settings: RagSettings,
		timeoutMs: number,
		signal?: AbortSignal
	) {
		const pool = semanticCandidatePool(query, candidates, settings);
		if (!pool.length) return { chunks: [], candidates: 0, requests: 0 };
		const body = semanticSelectionPayload(query, pool, settings.topK);
		if (!body) throw new Error("Semantic selection payload exceeds budget");
		const token = this.config.get<string>("AI_SURVIVAL_SERVICE_TOKEN")?.trim();
		if (!token) throw new Error("Semantic selection service unavailable");
		const base = this.config.get<string>("AI_SERVICE_URL") ?? "http://localhost:8000";
		const timeout = AbortSignal.timeout(timeoutMs);
		const response = await fetch(`${base.replace(/\/$/u, "")}/internal/evidence-selection`, {
			method: "POST",
			redirect: "error",
			headers: {
				"Content-Type": "application/json",
				"X-CTMS-Survival-Token": token,
				"X-CTMS-Inference-Budget-Ms": String(timeoutMs - 50),
			},
			body,
			signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
		});
		if (!response.ok || !response.body) {
			await response.body?.cancel();
			throw new Error("Semantic selection unavailable");
		}
		const reader = response.body.getReader();
		const buffers: Uint8Array[] = [];
		let size = 0;
		for (;;) {
			const { value, done } = await reader.read();
			if (done) break;
			size += value.byteLength;
			if (size > 4096) {
				await reader.cancel();
				throw new Error("Semantic selection response exceeds budget");
			}
			buffers.push(value);
		}
		return {
			chunks: parseSemanticSelection(
				JSON.parse(Buffer.concat(buffers).toString("utf8")),
				pool,
				settings
			),
			candidates: pool.length,
			requests: 1,
		};
	}
}
