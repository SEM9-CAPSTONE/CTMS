import type { StoredKnowledgeChunk } from "../knowledge-chunks/knowledge-chunks.types";
import type { PackageCoveragePolicy } from "./offline-packages.types";

export const GUIDANCE_CLASSIFIER_VERSION = "published-procedure-v2";
type Topic = NonNullable<PackageCoveragePolicy["topicRules"]>[number];

export function normalizeTopicHeading(value: string): string {
	return value
		.normalize("NFC")
		.toLocaleLowerCase("vi")
		.replace(/^\s*(?:#{1,6}\s+)?(?:\d+(?:\.\d+)*[.)]?\s+)?/, "")
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.trim();
}

const common = new Set([
	"a",
	"an",
	"the",
	"on",
	"and",
	"to",
	"if",
	"you",
	"of",
	"for",
	"in",
	"và",
	"khi",
	"có",
	"cách",
	"về",
	"cho",
]);
function meaningfulWords(value: string): string[] {
	return normalizeTopicHeading(value)
		.split(" ")
		.filter((word) => word && !common.has(word))
		.map((word) => (word.length > 4 ? word.replace(/([a-z])s$/, "$1") : word));
}

export function matchesTopicWords(value: string, topic: Topic): boolean {
	const normalized = normalizeTopicHeading(value);
	const words = new Set(meaningfulWords(value));
	return topic.headings.some((heading) => {
		if (normalized === normalizeTopicHeading(heading)) return true;
		const required = meaningfulWords(heading);
		return required.length >= 2 && required.every((word) => words.has(word));
	});
}

function uniqueTopic(value: string, rules: Topic[]): Topic | undefined {
	const exact = rules.find((rule) => rule.headings.includes(normalizeTopicHeading(value)));
	if (exact) return exact;
	const near = rules.filter((rule) => matchesTopicWords(value, rule));
	return near.length === 1 ? near[0] : undefined;
}

export interface GuidanceTopicCandidate {
	topic: string;
	headings: string[];
	matchedHeading: string;
	method: "HEADING" | "SEMANTIC";
	titleChunkIndex?: number;
}

function similarity(left: number[] | null, right: number[] | null): number {
	if (!left || !right || !left.length || left.length !== right.length) return 0;
	let dot = 0;
	let a = 0;
	let b = 0;
	for (let index = 0; index < left.length; index++) {
		dot += left[index] * right[index];
		a += left[index] ** 2;
		b += right[index] ** 2;
	}
	return a && b ? dot / Math.sqrt(a * b) : 0;
}

/** Existing same-set embeddings propose candidates. Text and section checks still govern eligibility. */
export function discoverGuidanceTopics(
	chunks: StoredKnowledgeChunk[],
	rules: Topic[]
): GuidanceTopicCandidate[] {
	const candidates = new Map<string, GuidanceTopicCandidate>();
	const anchors = new Map<string, StoredKnowledgeChunk[]>();
	for (const chunk of chunks) {
		const path = chunk.metadata.headings;
		const untaggedTitle = !path.length && /^[^\r\n]{3,120}$/.test(chunk.content.trim());
		const titles = untaggedTitle ? [chunk.content.trim()] : path;
		for (const [index, title] of titles.entries()) {
			const rule = uniqueTopic(title, rules);
			if (!rule) continue;
			const headings = path.slice(0, index + 1);
			const titleChunkIndex = untaggedTitle ? chunk.chunk_index : undefined;
			candidates.set(JSON.stringify([rule.topic, headings, titleChunkIndex]), {
				topic: rule.topic,
				headings,
				matchedHeading: normalizeTopicHeading(title),
				method: "HEADING",
				titleChunkIndex,
			});
			const examples = anchors.get(rule.topic) ?? [];
			if (chunk.embedding?.length && examples.length < 4)
				anchors.set(rule.topic, [...examples, chunk]);
		}
	}
	for (const chunk of chunks) {
		const headings = chunk.metadata.headings;
		const title = headings.at(-1);
		if (
			!title ||
			!chunk.embedding?.length ||
			headings.some((heading) => uniqueTopic(heading, rules))
		)
			continue;
		const corroborated = rules.filter(
			(rule) =>
				matchesTopicWords(chunk.content, rule) &&
				anchors
					.get(rule.topic)
					?.some((anchor) => similarity(anchor.embedding, chunk.embedding) >= 0.82)
		);
		if (corroborated.length !== 1) continue;
		const [{ topic }] = corroborated;
		candidates.set(JSON.stringify([topic, headings]), {
			topic,
			headings,
			matchedHeading: normalizeTopicHeading(title),
			method: "SEMANTIC",
		});
	}
	return [...candidates.values()];
}
