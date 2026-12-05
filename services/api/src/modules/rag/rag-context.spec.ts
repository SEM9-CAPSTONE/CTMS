import { ConfigService } from "@nestjs/config";
import {
	MAP_READING_PASSAGES,
	MAP_READING_QUESTION,
} from "../../../test/support/trip-planning-retrieval-fixture";
import { hasEvidenceBody, selectRagChunks } from "./rag-context";
import { crossLingualRankingSignal } from "./rag-cross-lingual";
import { RagConfig } from "./rag.config";
import type { RagChunk } from "./rag.types";

const settings = new RagConfig(new ConfigService({ RAG_MIN_SCORE: "0.8" })).settings();
const passage = (content: string, score = 0.85) =>
	({
		chunkId: "passage",
		content,
		score,
		headings: [],
		locations: [],
		source: { documentId: "document", chunkSetId: "set", locale: "en" },
	}) as unknown as RagChunk;

describe("bounded semantic ranking", () => {
	it("retains an unknown paraphrase without finite alias corroboration", () => {
		const evidence = passage("Stay with your group and discuss your route before departure.");
		expect(
			selectRagChunks(
				{ question: "Mọi người thống nhất hành trình ra sao?", locale: "vi" },
				[evidence],
				settings
			)
		).toEqual([evidence]);
	});
	it("keeps similarity floors and configured locales as hard gates", () => {
		const evidence = passage(
			"Carry a map and compass before leaving camp.",
			settings.crossLingualMinScore - 0.001
		);
		const disallowed = { ...evidence, score: 1, source: { ...evidence.source, locale: "fr" } };
		expect(
			selectRagChunks(
				{ question: "Đọc bản đồ ra sao?", locale: "vi" },
				[evidence, disallowed],
				settings
			)
		).toEqual([]);
	});
	it.each([
		"Consider the following:",
		"National Park Service",
		"U.S. Department of the Interior",
		"Where will you go?\nWhen will you return?",
		"Nguồn thử nghiệm 0",
	])("rejects a label or unanswered form: %s", (content) => {
		expect(hasEvidenceBody(passage(content))).toBe(false);
	});
	it("keeps the PostgreSQL integration passages eligible under the real evidence-body gate", () => {
		const evidence = MAP_READING_PASSAGES.map((content, index) => ({
			...passage(content, index === 0 ? 1 : 0),
			source: { ...passage(content).source, locale: "vi" },
		}));
		for (const chunk of evidence) expect(hasEvidenceBody(chunk)).toBe(true);
		expect(
			selectRagChunks({ question: MAP_READING_QUESTION, locale: "vi" }, evidence, settings)
		).toEqual([evidence[0]]);
	});
	it("does not treat a matching heading as passage corroboration", () => {
		const signal = crossLingualRankingSignal("Bản đồ và la bàn", "vi");
		expect(signal("Check the weather before leaving.", "en")).toBe(0);
		expect(signal("Read the map and compass before leaving.", "en")).toBeGreaterThan(
			signal("Carry a map on every hike.", "en")
		);
	});
	it("normalizes accents on both sides without adding aliases", () => {
		const content = "Read the map and compass before leaving.";
		expect(crossLingualRankingSignal("ban do va la ban", "vi")(content, "en")).toBe(
			crossLingualRankingSignal("bản đồ và la bàn", "vi")(content, "en")
		);
	});
	it.each([
		["Cách giữ đủ nước khi đi bộ đường dài?", "vi"],
		["Lam sao de phong mat nuoc khi leo nui?", "vi"],
		["How can I avoid dehydration on a hike?", "en"],
	])("ranks direct hydration evidence above unrelated first aid for %s", (question, locale) => {
		const unrelated = passage("Check for a response before assessing the injured person.", 0.91);
		const hydration = {
			...passage("On the trail, stay hydrated and carry enough drinking water.", 0.83),
			chunkId: "hydration",
		};
		expect(selectRagChunks({ question, locale }, [unrelated, hydration], settings)).toEqual([
			hydration,
			unrelated,
		]);
	});
	it("recognizes extra water in a packing list without ranking water for burns", () => {
		const signal = crossLingualRankingSignal("Chuẩn bị gì để tránh mất nước khi đi rừng?", "vi");
		expect(signal("Check your essential gear and pack extra water.", "en")).toBeGreaterThan(0);
		expect(signal("Cool the burn under running water.", "en")).toBe(0);
	});
});
