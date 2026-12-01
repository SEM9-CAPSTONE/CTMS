import type { StoredKnowledgeChunk } from "../knowledge-chunks/knowledge-chunks.types";
import {
	assertRights,
	isConfiguredKnowledgeSource,
	isEligiblePublishedSource,
} from "../survival-documents/source-policy";
import type { SourceVersion } from "../survival-documents/survival-documents.types";
import { normalizeTopicHeading } from "./coverage-policy-v1";
import type { ApprovedGuidanceUnit, PackageCoveragePolicy } from "./offline-packages.types";
import { canonical, digest } from "./package-policy";

type SectionRule = NonNullable<PackageCoveragePolicy["guidanceRules"]>[number] & {
	matchedHeading?: string;
};

function classifiedSections(
	chunks: StoredKnowledgeChunk[],
	policy: PackageCoveragePolicy
): SectionRule[] {
	const sections = new Map<string, SectionRule>();
	for (const chunk of chunks) {
		const path = chunk.metadata.headings;
		for (const [index, heading] of path.entries()) {
			const normalized = normalizeTopicHeading(heading);
			const rule = policy.topicRules?.find((topic) => topic.headings.includes(normalized));
			if (!rule) continue;
			const headings = path.slice(0, index + 1);
			sections.set(canonical(headings), {
				id: rule.topic,
				topic: rule.topic,
				headings,
				matchedHeading: normalized,
				classification: "",
				applicableConditions: [],
				excludedConditions: [],
			});
			break;
		}
	}
	return [...sections.values()];
}

function isStandaloneProcedure(selected: StoredKnowledgeChunk[]): boolean {
	const text = selected.map((chunk) => chunk.content).join("\n");
	const scope = selected.flatMap((chunk) => chunk.metadata.headings).join("\n");
	// Reject specialized populations and excerpts that delegate steps to another section.
	if (
		/\b(pediatric|paediatric|neonatal|infants?|children only|for children|pregnancy|pregnant|clinicians only)\b|trẻ sơ sinh|dành cho trẻ|phụ nữ mang thai/iu.test(
			scope
		) ||
		/\b(?:see|refer to)\s+(?:the\s+)?(?:section|chapter|appendix|page|table|figure)|\bcontinued (?:on|from)\b|(?:xem|tham khảo)\s+(?:mục|chương|trang|phụ lục|bảng|hình)/iu.test(
			text
		)
	)
		return false;
	const instructions = [...text.matchAll(/^\s*(\d+)[.)]\s+(\S.*)$/gm)];
	const action =
		/^(?:call|contact|check|follow|avoid|move|stop|keep|stay|place|remove|apply|use|protect|wait|leave|take|turn|do not|don't|ensure|seek|monitor|gọi|liên hệ|kiểm tra|thực hiện|tránh|di chuyển|dừng|giữ|đặt|bỏ|dùng|bảo vệ|chờ|rời|không|đảm bảo|theo dõi)(?=\s|$)/iu;
	if (instructions.length)
		return (
			instructions.length >= 2 &&
			instructions.every(
				([, number, instruction], index) => Number(number) === index + 1 && action.test(instruction)
			)
		);
	// Docling uses a Markdown marker followed by the source glyph for some
	// printed lists. Keep the entire list and require actionable items.
	const bullets = [...text.matchAll(/^[ \t]*[-•■▪][ \t]+(?:[■▪][ \t]+)?(\S.*)$/gm)];
	return bullets.length >= 2 && bullets.every(([, instruction]) => action.test(instruction));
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
	policy: PackageCoveragePolicy
): ApprovedGuidanceUnit[] {
	if (
		!source.publishedBy ||
		!source.publishedAt ||
		!isEligiblePublishedSource(source, source.id) ||
		!isConfiguredKnowledgeSource(source) ||
		!source.rights.offlineRedistributionAllowed ||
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
	try {
		assertRights(source.metadata, source.rights, "OFFLINE");
	} catch {
		return [];
	}
	const result: ApprovedGuidanceUnit[] = [];
	const rules: SectionRule[] = policy.topicRules
		? classifiedSections(chunks, policy)
		: (policy.guidanceRules ?? []);
	for (const rule of rules) {
		if (
			!rule.headings.length ||
			(rule.documentId && rule.documentId !== source.documentId) ||
			(!rule.matchedHeading && rule.classification !== source.metadata.classification)
		)
			continue;
		const selected = chunks.filter((chunk) =>
			rule.headings.every((heading, index) => chunk.metadata.headings[index] === heading)
		);
		if (
			!selected.length ||
			selected.some(
				(chunk, index) => index > 0 && chunk.chunk_index !== selected[index - 1].chunk_index + 1
			)
		)
			continue;
		if (rule.matchedHeading) {
			const preceding = chunks[selected[0].chunk_index - 1];
			if (
				(preceding &&
					/(?:^|\n)\s*(?:warning|caution|contraindications?|cảnh báo|chống chỉ định)\s*:/iu.test(
						preceding.content
					)) ||
				!isStandaloneProcedure(selected)
			)
				continue;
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
		)
			continue;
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
			pageRefs: selected.flatMap((chunk) =>
				chunk.metadata.locations.map((loc) => ({
					chunkId: chunk.id,
					page: loc.page,
					itemRef: loc.item_ref,
				}))
			),
			content,
			complete: true,
			containsPersonalData: false,
			publication: {
				documentVersionId: source.id,
				publishedBy: source.publishedBy,
				publishedAt: source.publishedAt,
				policyVersion: policy.version,
				ruleId: rule.id,
				matchedHeading: rule.matchedHeading,
				sectionEvidenceRef: rule.sectionEvidenceRef,
				contentHash: digest(content),
			},
		});
	}
	return result;
}
