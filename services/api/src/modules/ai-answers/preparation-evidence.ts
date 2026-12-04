import type { RagChunk } from "../rag/rag.types";

const fold = (text: string) =>
	text.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "").replace(/đ/gu, "d");

// These are evidence-topic requirements, never medical advice or a diagnosis.
const conditions = [
	{
		query: /\b(?:(?:bi|benh|mac|tien su(?: bi)?) hen(?: suyen| phe quan)?|asthma(?:tic)?)\b/u,
		evidence: /\b(?:asthma(?:tic)?|hen suyễn|hen phế quản|bệnh hen|hen)\b/iu,
	},
	{
		query: /\b(?:tieu duong|dai thao duong|diabet(?:es|ic))\b/u,
		evidence: /\b(?:tiểu đường|đái tháo đường|tieu duong|dai thao duong|diabet(?:es|ic))\b/iu,
	},
] as const;

/** Do not let broad planning excerpts stand in for condition-specific preparation.
 * Finding a term only permits normal generation/verification; it proves no advice safe. */
export function missingPreparationEvidence(question: string, chunks: RagChunk[]): boolean {
	const text = fold(question);
	if (
		!/\b(?:chuan bi|cbi|can mang|luu y|prepar\w*|pack\w*|precautions?)\b/u.test(text) ||
		/\b(?:thuoc|lieu|uong|dieu tri|medicat\w*|dose\w*|prescri\w*|inhaler|treatment)\b/u.test(text)
	)
		return false;
	const required = conditions.filter(({ query }) => query.test(text));
	return required.some(
		({ evidence }) =>
			!chunks.some(({ content, headings }) =>
				evidence.test([content, ...headings].join("\n").normalize("NFKC"))
			)
	);
}
