import {
	fictionalPackageCore,
	fictionalPackageSafety,
} from "../../../test/support/offline-package-fixture";
import type { StoredKnowledgeChunk } from "../knowledge-chunks/knowledge-chunks.types";
import { DocumentStatus, RightsStatus } from "../survival-documents/survival-documents.types";
import { TripType } from "../trips/entities/trip.entity";
import { loadOfflineCoveragePolicy } from "./coverage-policy-v1";
import { type GuidanceCoverageIssue, PackageReason } from "./offline-packages.types";
import { ApprovedGuidanceSelector, TripSafetyContextResolver } from "./package-policy";
import { publishedGuidance } from "./published-guidance";

describe("published knowledge guidance", () => {
	const input = () => {
		const safety = fictionalPackageSafety();
		if (!safety.policy) throw new Error("Missing fixture policy");
		safety.policy.guidanceRules = [
			{
				id: "section-rule",
				classification: safety.guidance[0].source.metadata.classification,
				headings: ["Preparation"],
				topic: "trekking",
				applicableConditions: [],
				excludedConditions: [],
			},
		];
		return safety;
	};
	const set = {
		id: "set",
		checksum: "a".repeat(64),
		source_version: 1,
		locale: "en",
		chunk_count: 2,
	};
	function chunks(): StoredKnowledgeChunk[] {
		return ["1. Check supplies.", "2. Keep 250 ml. WARNING: keep the order."].map(
			(content, index) => ({
				id: `chunk-${index}`,
				chunk_set_id: "set",
				document_version_id: "fictional-document-version",
				source_version: 1,
				locale: "en",
				chunk_index: index,
				content,
				embedding_text: content,
				embedding: [],
				metadata: {
					headings: ["Preparation"],
					token_count: 20,
					source_title: "Fictional source",
					locations: [
						{
							page: index + 1,
							item_ref: `#/texts/${index}`,
							bbox: { l: 1, t: 1, r: 10, b: 10, coord_origin: "TOPLEFT" },
						},
					],
				},
			})
		);
	}
	beforeEach(() => {
		process.env.SURVIVAL_KNOWLEDGE_APPROVED_SHA256 = set.checksum;
	});
	it("packages complete relevant READY reference sections without requiring a numbered procedure", () => {
		const safety = input();
		if (!safety.policy) throw new Error("Missing fixture policy");
		const source = safety.guidance[0].source;
		source.metadata = { ...source.metadata, locale: "en", originalLocale: "en" };
		const text = chunks();
		text[0].content = "Preparation includes supplies, route information and weather observations.";
		text[1].content =
			"See page 1 for the original context. WARNING: keep the original source wording.";
		const units = publishedGuidance(source, set, text, safety.policy, [], true);
		expect(units).toHaveLength(1);
		expect(units[0].publication?.kind).toBe("PUBLISHED_REFERENCE");
		expect(units[0].approval).toBeUndefined();
		expect(units[0].chunkIds).toEqual(["chunk-0", "chunk-1"]);
		expect(units[0].content).toContain(text[1].content);
		safety.guidance = units;
		const context = new TripSafetyContextResolver().resolve(fictionalPackageCore(), safety);
		expect(new ApprovedGuidanceSelector().select(safety, context, Date.now())).toHaveLength(1);
		source.status = DocumentStatus.ARCHIVED;
		expect(publishedGuidance(source, set, text, safety.policy, [], true)).toEqual([]);
	});
	afterEach(() => {
		process.env.SURVIVAL_KNOWLEDGE_APPROVED_SHA256 = "";
	});
	it("available reference mode excludes sections unrelated to this Trip", () => {
		const safety = input();
		const policy = loadOfflineCoveragePolicy();
		if (!policy) throw new Error("Missing policy");
		safety.policy = policy;
		const source = safety.guidance[0].source;
		source.metadata = { ...source.metadata, locale: "en", originalLocale: "en" };
		const text = chunks();
		text[0].metadata.headings = ["basic first aid"];
		text[0].content = "General first aid reference text for the trip.";
		text[1].metadata.headings = ["cold exposure"];
		text[1].content = "Cold exposure reference for confirmed cold conditions.";
		safety.guidance = publishedGuidance(source, set, text, policy, [], true);
		const context = new TripSafetyContextResolver().resolve(fictionalPackageCore(), safety);
		const selected = new ApprovedGuidanceSelector().select(safety, context, Date.now());
		expect(selected.map((unit) => unit.topic)).toEqual(["basic_first_aid"]);
		expect(selected[0].content).not.toContain(text[1].content);
	});
	it("derives one complete ordered unit and selects it without a guidance approval", () => {
		const safety = input();
		const source = safety.guidance[0].source;
		Reflect.deleteProperty(source, "rights");
		source.metadata = { ...source.metadata, locale: "en", originalLocale: "en" };
		safety.guidance = publishedGuidance(
			source,
			set,
			chunks(),
			safety.policy ??
				(() => {
					throw new Error("Missing fixture policy");
				})()
		);
		expect(safety.guidance).toHaveLength(1);
		expect(safety.guidance[0].approval).toBeUndefined();
		expect(safety.guidance[0].content).toContain("250 ml. WARNING");
		expect(safety.guidance[0].chunkIds).toEqual(["chunk-0", "chunk-1"]);
		const context = new TripSafetyContextResolver().resolve(fictionalPackageCore(), safety);
		expect(new ApprovedGuidanceSelector().select(safety, context, Date.now())).toHaveLength(1);
		safety.guidance[0].content = "truncated";
		expect(new ApprovedGuidanceSelector().select(safety, context, Date.now())).toEqual([]);
	});
	it("classifies new publications and filters conditional topics using Trip evidence", () => {
		const safety = fictionalPackageSafety();
		const policy = loadOfflineCoveragePolicy();
		if (!policy) throw new Error("Configured policy missing");
		safety.policy = policy;
		const source = { ...safety.guidance[0].source, documentId: "new-publication" };
		source.metadata = { ...source.metadata, locale: "en", originalLocale: "en" };
		const rows = chunks();
		for (const row of rows) row.metadata.headings = ["2. Overnight survival"];
		safety.guidance = publishedGuidance(source, set, rows, policy);
		expect(safety.guidance).toHaveLength(1);
		expect(safety.guidance[0].publication).toMatchObject({
			matchedHeading: "overnight survival",
			policyVersion: policy.version,
		});
		expect(safety.guidance[0].content).toContain("250 ml. WARNING");
		const core = fictionalPackageCore();
		const context = new TripSafetyContextResolver();
		const selector = new ApprovedGuidanceSelector();
		expect(selector.select(safety, context.resolve(core, safety), Date.now())).toEqual([]);
		core.tripType = TripType.OVERNIGHT;
		expect(selector.select(safety, context.resolve(core, safety), Date.now())).toHaveLength(1);
	});
	it("retains actions and warnings in a published Docling list", () => {
		const policy = loadOfflineCoveragePolicy();
		if (!policy) throw new Error("Configured policy missing");
		const source = fictionalPackageSafety().guidance[0].source;
		source.metadata = { ...source.metadata, locale: "en", originalLocale: "en" };
		const rows = chunks();
		for (const row of rows) row.metadata.headings = ["Emergency response"];
		rows[0].content = "- ■ Check the instructions.";
		rows[1].content = "- ■ Follow the posted instructions.\nWARNING: Preserve ordering.";
		expect(publishedGuidance(source, set, rows, policy)[0]?.content).toContain(
			"WARNING: Preserve ordering."
		);
		rows[1].content = "- ■ An overview of instructions.";
		expect(publishedGuidance(source, set, rows, policy)).toEqual([]);
	});
	it("uses existing embeddings to propose a nonmatching section and requires independent topic and procedure evidence", () => {
		const policy = loadOfflineCoveragePolicy();
		if (!policy) throw new Error("Configured policy missing");
		const safety = fictionalPackageSafety();
		const source = safety.guidance[0].source;
		source.metadata = { ...source.metadata, locale: "en", originalLocale: "en" };
		const rows = chunks();
		rows[0].metadata.headings = ["Safety", "Emergency response"];
		rows[0].content = "Index entry";
		rows[1].metadata.headings = ["Safety", "On the trail"];
		rows[1].content =
			"The emergency response sequence follows.\n(a) Check the posted directions.\n(b) Follow the indicated sequence.\nWARNING: Preserve the order.";
		for (const row of rows) row.embedding = [1, 0];
		safety.policy = policy;
		safety.guidance = publishedGuidance(source, set, rows, policy);
		expect(safety.guidance).toHaveLength(1);
		expect(safety.guidance[0].publication?.topicEvidence).toBe("SEMANTIC");
		const context = new TripSafetyContextResolver().resolve(fictionalPackageCore(), safety);
		expect(new ApprovedGuidanceSelector().select(safety, context, Date.now())).toHaveLength(1);
		rows[1].content = rows[1].content.replace("emergency response", "posted");
		expect(publishedGuidance(source, set, rows, policy)).toEqual([]);
	});

	it("joins unlabelled continuation chunks by original item reference", () => {
		const policy = loadOfflineCoveragePolicy();
		if (!policy) throw new Error("Configured policy missing");
		const source = fictionalPackageSafety().guidance[0].source;
		source.metadata = { ...source.metadata, locale: "en", originalLocale: "en" };
		const rows = chunks();
		rows[0].metadata.headings = ["Field instructions for basic first aid"];
		rows[0].content = "* Check the posted directions.";
		rows[1].metadata.headings = [];
		rows[1].metadata.locations[0].item_ref = rows[0].metadata.locations[0].item_ref;
		rows[1].content = "* Follow the posted directions.\nWARNING: Preserve the order.";
		const [section] = publishedGuidance(source, set, rows, policy);
		expect(section.topic).toBe("basic_first_aid");
		expect(section.pageRefs.map((ref) => ref.page)).toEqual([1, 2]);
		expect(section.content).toContain("WARNING:");
	});
	it("reconstructs adjacent flattened numbered headings with their original pages and warnings", () => {
		const policy = loadOfflineCoveragePolicy();
		if (!policy) throw new Error("Configured policy missing");
		const source = fictionalPackageSafety().guidance[0].source;
		source.metadata = { ...source.metadata, locale: "en", originalLocale: "en" };
		source.rights.internalRagUseAllowed = false;
		source.rights.offlineRedistributionAllowed = false;
		const rows = chunks();
		rows[0].metadata.headings = ["Emergency response"];
		rows[0].content = "Follow these steps in order.";
		rows[1].metadata.headings = ["1. Check the area"];
		rows.push({
			...rows[1],
			id: "chunk-2",
			chunk_index: 2,
			content: "Do not continue if the area is unsafe.",
			metadata: { ...rows[1].metadata, headings: ["2. Wait for help"] },
		});
		const candidate = { ...set, chunk_count: rows.length };
		const [guidance] = publishedGuidance(source, candidate, rows, policy);
		expect(guidance?.chunkIds).toEqual(["chunk-0", "chunk-1", "chunk-2"]);
		expect(guidance?.pageRefs.map(({ page }) => page)).toEqual([1, 2, 2]);
		expect(guidance?.content).toContain(rows[2].content);

		rows[2].content = "Call 911 and wait for help.";
		source.rights.offlineTextRedistributionAllowed = false;
		source.rights.internalRagUseAllowed = true;
		source.rights.offlineRedistributionAllowed = true;
		const issues: GuidanceCoverageIssue[] = [];
		expect(publishedGuidance(source, candidate, rows, policy, issues)).toEqual([]);
		expect(issues).toEqual([
			expect.objectContaining({
				topic: "emergency_response",
				reason: PackageReason.GUIDANCE_CONTENT_UNSUPPORTED,
			}),
		]);
	});
	it.each(["heading only", "skipped step", "external instruction", "restricted audience"] as const)(
		"rejects %s under the repository policy",
		(fault) => {
			const safety = fictionalPackageSafety();
			const policy = loadOfflineCoveragePolicy();
			if (!policy) throw new Error("Configured policy missing");
			const source = safety.guidance[0].source;
			source.metadata = { ...source.metadata, locale: "en", originalLocale: "en" };
			const rows = chunks();
			for (const row of rows) row.metadata.headings = ["Emergency response"];
			if (fault === "heading only") rows[0].content = "Introduction";
			if (fault === "skipped step") rows[1].content = "3. Check supplies.";
			if (fault === "external instruction") rows[1].content += " See section 3.";
			if (fault === "restricted audience") rows[1].metadata.headings.push("For children");
			expect(publishedGuidance(source, set, rows, policy)).toEqual([]);
		}
	);
	it.each([
		"draft",
		"withdrawn",
		"restricted source",
		"checksum",
		"missing",
		"split",
		"different document",
	] as const)("excludes %s sources", (fault) => {
		const safety = input();
		const source = safety.guidance[0].source;
		source.metadata = { ...source.metadata, locale: "en", originalLocale: "en" };
		const rows = chunks();
		const candidate = { ...set };
		if (fault === "draft") source.status = DocumentStatus.DRAFT;
		if (fault === "withdrawn") source.status = DocumentStatus.ARCHIVED;
		if (fault === "restricted source") source.rights.rightsReviewStatus = RightsStatus.RESTRICTED;
		if (fault === "different document" && safety.policy?.guidanceRules)
			safety.policy.guidanceRules[0].documentId = "different-document";
		if (fault === "checksum") candidate.checksum = "b".repeat(64);
		if (fault === "missing") rows.pop();
		if (fault === "split") {
			rows[1].metadata.headings = ["Other"];
			rows[1].metadata.locations = rows[0].metadata.locations;
		}
		expect(
			publishedGuidance(
				source,
				candidate,
				rows,
				safety.policy ??
					(() => {
						throw new Error("Missing fixture policy");
					})()
			)
		).toEqual([]);
	});
});
