import type { StoredKnowledgeChunk } from "../knowledge-chunks/knowledge-chunks.types";
import { publishedSourceIssue } from "../survival-documents/source-policy";
import type { SourceVersion } from "../survival-documents/survival-documents.types";
import { GUIDANCE_CLASSIFIER_VERSION, discoverGuidanceTopics } from "./guidance-topic-discovery";
import {
	type ApprovedGuidanceUnit,
	type GuidanceCoverageIssue,
	type PackageCoveragePolicy,
	PackageReason,
} from "./offline-packages.types";
import { canonical, digest } from "./package-policy";

type SectionRule = NonNullable<PackageCoveragePolicy["guidanceRules"]>[number] & {
	matchedHeading?: string;
	method?: "HEADING" | "SEMANTIC";
	titleChunkIndex?: number;
};

const action =
	/^(?:call|contact|check|follow|avoid|move|stop|keep|stay|place|remove|apply|use|protect|wait|leave|take|turn|do not|don't|ensure|seek|monitor|retrace|assess|make|send|shout|open|look|listen|lift|raise|support|clean|cover|drink|find|rest|alert|signal|gọi|liên hệ|kiểm tra|thực hiện|tránh|di chuyển|dừng|giữ|đặt|bỏ|dùng|bảo vệ|chờ|rời|không|đảm bảo|theo dõi|đánh giá|quan sát|nâng|làm sạch|che|uống|tìm|nghỉ)(?=\s|$)/iu;
const numberedStep = /^[ \t]*(?:[+*\-][ \t]+)?\(?(\d+)[.)][ \t]+(\S.*)$/;

function startsWithHeading(chunk: StoredKnowledgeChunk, headings: readonly string[]): boolean {
	return headings.every((heading, index) => chunk.metadata.headings[index] === heading);
}

function sectionChunks(chunks: StoredKnowledgeChunk[], rule: SectionRule) {
	const selected =
		rule.titleChunkIndex === undefined
			? chunks.filter((chunk) => startsWithHeading(chunk, rule.headings))
			: [chunks[rule.titleChunkIndex]];
	if (!selected.length) return { selected, headingSteps: [] };
	const owned = new Set(
		selected.flatMap((chunk) => chunk.metadata.locations.map((loc) => loc.item_ref))
	);
	const continuation = (chunk: StoredKnowledgeChunk) =>
		!chunk.metadata.headings.length &&
		chunk.metadata.locations.every((loc) => owned.has(loc.item_ref));
	const first = selected[0].chunk_index;
	const last = selected[selected.length - 1].chunk_index;
	const initial = new Set(selected);
	const intervening = chunks.slice(first, last + 1);
	if (intervening.every((chunk) => initial.has(chunk) || continuation(chunk)))
		selected.splice(0, selected.length, ...intervening);
	for (let index = first - 1; index >= 0 && continuation(chunks[index]); index--)
		selected.unshift(chunks[index]);
	for (let index = last + 1; index < chunks.length && continuation(chunks[index]); index++)
		selected.push(chunks[index]);
	if (!rule.matchedHeading || selected.length !== 1) return { selected, headingSteps: [] };
	const parent = rule.headings.slice(0, -1);
	const index = parent.length;
	const headingSteps: RegExpMatchArray[] = [];
	// Some extracts flatten the numbered children into siblings. Only consume an
	// adjacent, explicitly numbered run at the same depth under the same parent.
	for (const chunk of chunks.slice(selected[0].chunk_index + 1)) {
		if (!startsWithHeading(chunk, parent)) break;
		const heading = chunk.metadata.headings[index];
		const step = heading?.match(numberedStep);
		if (!step || chunk.metadata.headings.length !== index + 1) break;
		if (step[0] !== headingSteps.at(-1)?.[0]) headingSteps.push(step);
		selected.push(chunk);
	}
	return { selected, headingSteps };
}

function procedureIssue(
	selected: StoredKnowledgeChunk[],
	headingSteps: RegExpMatchArray[]
): GuidanceCoverageIssue["reason"] | null {
	const text = selected.map((chunk) => chunk.content).join("\n");
	const scope = selected.flatMap((chunk) => chunk.metadata.headings).join("\n");
	const foreignEmergencyNumber = /\b(?:call|dial|phone|contact)\s+(?:911|9-1-1|999|9-9-9|000)\b/iu;
	// Foreign emergency numbers need an authorized local adaptation. Preserve the
	// original pages and wording instead of changing individual instructions.
	if (
		foreignEmergencyNumber.test(text) ||
		foreignEmergencyNumber.test(scope) ||
		/\b(?:call|contact|notify)\s+(?:the\s+)?(?:NHS|NPS|park dispatch)\b/iu.test(text) ||
		/!\[[^\]]*\]\(|<img\b/iu.test(text) ||
		selected.some((chunk) =>
			chunk.metadata.locations.some((loc) => /^#\/(?:pictures|figures)\//i.test(loc.item_ref))
		) ||
		/\b(pediatric|paediatric|neonatal|infants?|children only|for children|pregnancy|pregnant|clinicians only)\b|trẻ sơ sinh|dành cho trẻ|phụ nữ mang thai/iu.test(
			scope
		)
	)
		return PackageReason.GUIDANCE_CONTENT_UNSUPPORTED;
	// Excerpts that delegate essential instructions cannot stand alone.
	if (
		/\b(?:see|refer to)\s+(?:the\s+)?(?:section|chapter|appendix|page|table|figure)|\bcontinued (?:on|from)\b|(?:xem|tham khảo)\s+(?:mục|chương|trang|phụ lục|bảng|hình)/iu.test(
			text
		)
	)
		return PackageReason.GUIDANCE_PROCEDURE_INCOMPLETE;
	const instructions = headingSteps.length
		? headingSteps
		: [...text.matchAll(new RegExp(numberedStep.source, "gm"))];
	if (instructions.length)
		return instructions.length >= 2 &&
			instructions.every(
				([, number, instruction], index) => Number(number) === index + 1 && action.test(instruction)
			)
			? null
			: PackageReason.GUIDANCE_PROCEDURE_INCOMPLETE;
	// Docling uses a Markdown marker followed by the source glyph for some
	// printed lists. Keep the entire list and require actionable items.
	const bullets = [...text.matchAll(/^[ \t]*[-+*–—•●■▪][ \t]+(?:[■▪][ \t]+)?(\S.*)$/gm)];
	const lettered = [...text.matchAll(/^[ \t]*\(?([a-z])[.)][ \t]+(\S.*)$/gim)];
	if (lettered.length)
		return lettered.length >= 2 &&
			lettered.every(
				([, letter, instruction], index) =>
					letter.toLowerCase().charCodeAt(0) === 97 + index && action.test(instruction)
			)
			? null
			: PackageReason.GUIDANCE_PROCEDURE_INCOMPLETE;
	return bullets.length >= 2 && bullets.every(([, instruction]) => action.test(instruction))
		? null
		: PackageReason.GUIDANCE_PROCEDURE_INCOMPLETE;
}

/** Prepare whole contiguous published procedures using structural and topical evidence. */
export function publishedGuidance(
	source: SourceVersion,
	set: {
		id: string;
		checksum: string;
		source_version: number;
		locale: string;
		chunk_count: number;
	},
	chunks: StoredKnowledgeChunk[],
	policy: PackageCoveragePolicy,
	issues: GuidanceCoverageIssue[] = [],
	availableContent = false
): ApprovedGuidanceUnit[] {
	if (
		set.checksum !== source.checksum ||
		set.source_version !== source.versionNumber ||
		set.locale !== source.metadata.locale ||
		chunks.length !== set.chunk_count ||
		!chunks.length ||
		chunks.some(
			(chunk, index) =>
				chunk.chunk_index !== index ||
				chunk.chunk_set_id !== set.id ||
				chunk.document_version_id !== source.id ||
				chunk.source_version !== source.versionNumber ||
				chunk.locale !== set.locale ||
				!chunk.content.trim() ||
				!Array.isArray(chunk.metadata?.headings) ||
				!chunk.metadata.headings.every((heading) => typeof heading === "string") ||
				!Array.isArray(chunk.metadata.locations) ||
				!chunk.metadata.locations.length ||
				chunk.metadata.locations.some(
					(loc) => !Number.isSafeInteger(loc.page) || loc.page < 1 || !loc.item_ref
				)
		)
	)
		return [];
	const sourceIssue = publishedSourceIssue(source, source.id, "OFFLINE_TEXT");
	const { publishedBy, publishedAt } = source;
	const result: ApprovedGuidanceUnit[] = [];
	const rules: SectionRule[] = policy.topicRules
		? discoverGuidanceTopics(chunks, policy.topicRules).map((candidate) => ({
				...candidate,
				id: candidate.topic,
				classification: "",
				applicableConditions: [],
				excludedConditions: [],
			}))
		: (policy.guidanceRules ?? []);
	for (const rule of rules) {
		if (
			(!rule.headings.length && rule.titleChunkIndex === undefined) ||
			(rule.documentId && rule.documentId !== source.documentId) ||
			(!rule.matchedHeading && rule.classification !== source.metadata.classification)
		)
			continue;
		const { selected, headingSteps } = sectionChunks(chunks, rule);
		if (!selected.length) continue;
		const pageRefs = selected.flatMap((chunk) =>
			chunk.metadata.locations.map((loc) => ({
				chunkId: chunk.id,
				page: loc.page,
				itemRef: loc.item_ref,
			}))
		);
		const report = (reason: GuidanceCoverageIssue["reason"]) =>
			issues.push({
				topic: rule.topic,
				reason,
				sourceTitle: source.metadata.sourceTitle,
				documentVersionId: source.id,
				versionNumber: source.versionNumber,
				chunkSetId: set.id,
				pageRefs,
				sourceEligibilityIssue: sourceIssue ?? undefined,
			});
		if (sourceIssue) {
			report(PackageReason.GUIDANCE_SOURCE_INELIGIBLE);
		}
		if (
			selected.some(
				(chunk, index) => index > 0 && chunk.chunk_index !== selected[index - 1].chunk_index + 1
			)
		) {
			report(PackageReason.GUIDANCE_PROCEDURE_INCOMPLETE);
			continue;
		}
		if (rule.matchedHeading && !availableContent) {
			const preceding = chunks[selected[0].chunk_index - 1];
			const following = chunks[selected[selected.length - 1].chunk_index + 1];
			const adjacentUnscopedWarning = [preceding, following].some(
				(chunk) =>
					chunk?.metadata.headings.every((heading, index) => heading === rule.headings[index]) &&
					/(?:^|\n)\s*(?:warning|caution|contraindications?|cảnh báo|chống chỉ định)\s*:/iu.test(
						chunk.content
					)
			);
			const issue = adjacentUnscopedWarning
				? PackageReason.GUIDANCE_PROCEDURE_INCOMPLETE
				: procedureIssue(selected, headingSteps);
			if (issue) {
				report(issue);
				continue;
			}
		}
		// An item referenced outside the selection proves the section is incomplete.
		const refs = new Set(
			selected.flatMap((chunk) => chunk.metadata.locations.map((loc) => loc.item_ref))
		);
		const selectedIds = new Set(selected.map((chunk) => chunk.id));
		if (
			chunks.some(
				(chunk) =>
					!selectedIds.has(chunk.id) &&
					chunk.metadata.locations.some((loc) => refs.has(loc.item_ref))
			)
		) {
			report(PackageReason.GUIDANCE_PROCEDURE_INCOMPLETE);
			continue;
		}
		if (sourceIssue || !publishedBy || !publishedAt) continue;
		const content = selected
			.map((chunk) => [...chunk.metadata.headings, chunk.content].join("\n"))
			.join("\n\n");
		result.push({
			id: digest(canonical({ document: source.documentId, rule: rule.id, content })),
			topic: rule.topic,
			applicableConditions: rule.applicableConditions,
			excludedConditions: rule.excludedConditions,
			source,
			currentPublishedVersionId: source.id,
			currentChunkSetId: set.id,
			chunkSet: {
				id: set.id,
				documentVersionId: source.id,
				sourceChecksum: source.checksum,
				status: "READY",
			},
			chunkIds: selected.map((chunk) => chunk.id),
			pageRefs,
			content,
			complete: true,
			containsPersonalData: false,
			publication: {
				kind: availableContent ? "PUBLISHED_REFERENCE" : undefined,
				documentVersionId: source.id,
				publishedBy,
				publishedAt,
				policyVersion: policy.version,
				ruleId: rule.id,
				matchedHeading: rule.matchedHeading,
				classificationVersion: rule.method ? GUIDANCE_CLASSIFIER_VERSION : undefined,
				topicEvidence: rule.method,
				sectionEvidenceRef: rule.sectionEvidenceRef,
				contentHash: digest(content),
			},
		});
	}
	return result;
}
