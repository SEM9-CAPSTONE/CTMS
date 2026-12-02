import {
	baseLanguage,
	crossLingualCorroboration,
	firstAidCorroboration,
} from "./rag-cross-lingual";
import type { RagSettings } from "./rag.config";
import { MAX_BLOCK_BYTES, type RagChunk, type RagQuery } from "./rag.types";

const STOP_WORDS = new Set(
	"the a an to how what which with i of in for on is it are do does can should you my me and or about please when if be need tell tôi cách làm sao thế nào như gì là về và của một có thể cần khi nếu cho với này đó đang được hãy giúp bạn bị trong không phải".split(
		" "
	)
);

function terms(text: string): Set<string> {
	const words =
		text
			.normalize("NFKC")
			.toLowerCase()
			.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
	return new Set(words.filter((word) => word.length > 1 && !STOP_WORDS.has(word)));
}

const itemKeys = (chunk: RagChunk) =>
	chunk.locations.map(({ itemRef }) => `${chunk.source.chunkSetId}:${itemRef}`);

/** If a token cutoff splits a PDF item, use the highest complete prefix. */
export function completeContextPrefix(chunks: RagChunk[], count: number) {
	let prefix = count;
	for (;;) {
		const missing = new Set(chunks.slice(prefix).flatMap(itemKeys));
		const partial = chunks
			.slice(0, prefix)
			.findIndex((chunk) => itemKeys(chunk).some((item) => missing.has(item)));
		if (partial < 0) return prefix;
		prefix = partial;
	}
}

/** Candidates arrive in deterministic descending cosine order. Corroborate before deduplication. */
export function selectRagChunks(
	{ question, locale }: RagQuery,
	candidates: RagChunk[],
	settings: RagSettings,
	onCrossLanguageRejection?: () => void
) {
	const queryTerms = [...terms(question)];
	if (!queryTerms.length) return [];
	const minOverlap = Math.min(2, queryTerms.length);
	const questionLanguage = baseLanguage(locale);
	const corroborates = crossLingualCorroboration(question, questionLanguage);
	const firstAid = firstAidCorroboration(question, questionLanguage);
	const selected: RagChunk[] = [];
	const texts: string[] = [];
	const candidatesPerItem = new Map<string, number>();
	for (const chunk of candidates)
		for (const item of new Set(itemKeys(chunk)))
			candidatesPerItem.set(item, (candidatesPerItem.get(item) ?? 0) + 1);
	const sourceIds = new Set<string>();
	for (const chunk of candidates) {
		if (!settings.sourceLocales.includes(chunk.source.locale)) continue;
		const content = chunk.content.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
		if (
			!itemKeys(chunk).some((item) => (candidatesPerItem.get(item) ?? 0) > 1) &&
			texts.some(
				(chosen) => chosen === content || (content.length >= 120 && chosen.includes(content))
			)
		)
			continue;
		const sourceLanguage = baseLanguage(chunk.source.locale);
		if (sourceLanguage === questionLanguage) {
			if (chunk.score < settings.minScore) continue;
			if (firstAid) {
				if (!corroborates(chunk.content, sourceLanguage)) continue;
			} else {
				const evidence = terms(`${chunk.headings.join(" ")} ${chunk.content}`);
				if (queryTerms.filter((term) => evidence.has(term)).length < minOverlap) continue;
			}
		} else {
			if (chunk.score < settings.crossLingualMinScore) continue;
			if (!corroborates(chunk.content, sourceLanguage)) {
				onCrossLanguageRejection?.();
				continue;
			}
		}
		if (sourceIds.size >= settings.maxSources && !sourceIds.has(chunk.source.documentId)) continue;
		texts.push(content);
		sourceIds.add(chunk.source.documentId);
		selected.push(chunk);
		if (selected.length === settings.topK) break;
	}
	return selected;
}

export function contextBlocks(chunks: RagChunk[]): string[] {
	const blocks: string[] = [];
	for (const { chunkId, source, headings, content } of chunks) {
		const block = JSON.stringify({ chunkId, locale: source.locale, headings, content });
		if (Buffer.byteLength(block) > MAX_BLOCK_BYTES) break;
		blocks.push(block);
	}
	return blocks;
}
