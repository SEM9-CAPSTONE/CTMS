import { baseLanguage, crossLingualRankingSignal } from "./rag-cross-lingual";
import type { RagSettings } from "./rag.config";
import { MAX_BLOCK_BYTES, type RagChunk, type RagQuery } from "./rag.types";

const STOP_WORDS = new Set(
	"the a an to how what which with i of in for on is it are do does can should you my me and or about please when if be need tell tôi cách làm sao thế nào như gì là về và của một có thể cần khi nếu cho với này đó đang được hãy giúp bạn bị trong không phải".split(
		" "
	)
);

function folded(text: string): string {
	return text.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "").replace(/đ/gu, "d");
}

const FOLDED_STOP_WORDS = new Set([...STOP_WORDS].map(folded));

function terms(text: string): Set<string> {
	const words = folded(text).match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
	return new Set(words.filter((word) => word.length > 1 && !FOLDED_STOP_WORDS.has(word)));
}

/** Reject labels and unanswered form prompts, without an intent-specific vocabulary. */
export function hasEvidenceBody(chunk: Pick<RagChunk, "content" | "headings">): boolean {
	const content = chunk.content.trim();
	const lines = content
		.split(/\r?\n/u)
		.map((line) => line.trim())
		.filter(Boolean);
	if (
		!content ||
		/^[^\n:]{1,80}:\s*$/u.test(content) ||
		lines.every((line) => /[?？]$/u.test(line))
	)
		return false;
	const words = content.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
	if (words.length < 3) return false;
	if (
		words.length <= 12 &&
		chunk.headings.some((heading) => folded(heading.trim()) === folded(content))
	)
		return false;
	return words.length >= 12 || /[.!;。]$|\n\s*[-■•]/u.test(content);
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

/** Similarity floors and source rules remain hard gates; lexical/topic matches only affect rank. */
export function selectRagChunks(
	{ question, locale }: RagQuery,
	candidates: RagChunk[],
	settings: RagSettings,
	_onCrossLanguageRejection?: () => void
) {
	const queryTerms = [...terms(question)];
	if (!queryTerms.length) return [];
	const questionLanguage = baseLanguage(locale);
	const topicSignal = crossLingualRankingSignal(question, questionLanguage);
	const ranked = candidates
		.filter(
			(chunk) =>
				settings.sourceLocales.includes(chunk.source.locale) &&
				Number.isFinite(chunk.score) &&
				chunk.score >=
					(baseLanguage(chunk.source.locale) === questionLanguage
						? settings.minScore
						: settings.crossLingualMinScore) &&
				hasEvidenceBody(chunk)
		)
		.map((chunk, position) => {
			const bodyTerms = terms(chunk.content);
			const overlap = queryTerms.filter((term) => bodyTerms.has(term)).length;
			return {
				chunk,
				position,
				rankScore:
					chunk.score +
					topicSignal(chunk.content, baseLanguage(chunk.source.locale)) +
					(0.02 * overlap) / queryTerms.length,
			};
		})
		.sort(
			(left, right) =>
				right.rankScore - left.rankScore ||
				right.chunk.score - left.chunk.score ||
				left.position - right.position
		);
	const selected: RagChunk[] = [];
	const texts: string[] = [];
	const candidatesPerItem = new Map<string, number>();
	for (const { chunk } of ranked)
		for (const item of new Set(itemKeys(chunk)))
			candidatesPerItem.set(item, (candidatesPerItem.get(item) ?? 0) + 1);
	const sourceIds = new Set<string>();
	for (const { chunk } of ranked) {
		const content = chunk.content.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
		if (
			!itemKeys(chunk).some((item) => (candidatesPerItem.get(item) ?? 0) > 1) &&
			texts.some(
				(chosen) => chosen === content || (content.length >= 120 && chosen.includes(content))
			)
		)
			continue;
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
