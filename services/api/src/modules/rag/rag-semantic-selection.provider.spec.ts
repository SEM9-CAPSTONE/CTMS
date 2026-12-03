import { ConfigService } from "@nestjs/config";
import {
	RagSemanticSelectionProvider,
	SEMANTIC_SELECTION_VERSION,
	parseSemanticSelection,
	semanticCandidatePool,
	semanticSelectionPayload,
} from "./rag-semantic-selection.provider";
import { RagConfig } from "./rag.config";
import type { RagChunk } from "./rag.types";

const settings = new RagConfig(new ConfigService({ RAG_MIN_SCORE: "0.8" })).settings();
const query = { question: "An independently phrased question", locale: "vi" };
function candidate(id: string, score = 0.82, locale = "en"): RagChunk {
	return {
		chunkId: id,
		chunkIndex: 0,
		score,
		headings: ["A heading"],
		content: "A complete passage with information and explicit conditions for the reader.",
		locations: [{ page: 1, itemRef: id }],
		source: {
			documentId: id,
			documentVersionId: `version-${id}`,
			sourceVersion: 1,
			checksum: "x",
			chunkSetId: id,
			locale,
			sourceTitle: "A source",
			classification: "FIRST_AID",
			embeddingModel: "e5",
			embeddingRevision: "rev",
			embeddingDimensions: 384,
			pipelineVersion: "pipeline",
			configHash: "hash",
		},
	} as RagChunk;
}

it("defaults off and cannot activate under production", () => {
	expect(new RagSemanticSelectionProvider(new ConfigService()).enabled()).toBe(false);
	const previous = process.env.NODE_ENV;
	process.env.NODE_ENV = "production";
	try {
		expect(
			new RagSemanticSelectionProvider(
				new ConfigService({ RAG_SEMANTIC_SELECTION_ENABLED: "true" })
			).enabled()
		).toBe(false);
	} finally {
		process.env.NODE_ENV = previous;
	}
});

it("preserves original per-language floors and supported locales before inference", () => {
	const eligible = candidate("cross", 0.75);
	const sameLanguage = candidate("same", 0.79, "vi");
	expect(
		semanticCandidatePool(
			query,
			[candidate("low", 0.739), eligible, sameLanguage, candidate("unsupported", 0.99, "fr")],
			settings
		)
	).toEqual([eligible]);
});

it("deduplicates exact version/chunk identity and excludes heading-only summaries", () => {
	const chunk = candidate("one");
	expect(
		semanticCandidatePool(
			query,
			[chunk, { ...chunk }, { ...candidate("heading"), content: "Some general heading" }],
			settings
		)
	).toEqual([chunk]);
});

it("bounds a multilingual pool payload and keeps summaries separate from full original bodies", () => {
	const pool = Array.from({ length: 128 }, (_, i) => ({
		...candidate(String(i)),
		content: "Một đoạn nguyên bản rất dài cần giữ toàn bộ điều kiện. ".repeat(80),
	}));
	const payload = semanticSelectionPayload(query, pool, 5);
	expect(payload).not.toBeNull();
	expect(Buffer.byteLength(payload as string)).toBeLessThanOrEqual(16384);
	expect(JSON.parse(payload as string).candidates).toHaveLength(128);
	expect(pool[0].content.length).toBeGreaterThan(1000);
});

it.each([[0, 0], [-1], [4], [0.5], ["0"]])(
	"rejects fabricated or duplicate selection indices %j",
	(...indices) => {
		expect(() =>
			parseSemanticSelection(
				{ version: SEMANTIC_SELECTION_VERSION, model: "gemini-3.1-flash-lite", indices },
				[candidate("one")],
				settings
			)
		).toThrow();
	}
);

it("returns only original chunk objects in model-ranked order and enforces source cap", () => {
	const pool = [candidate("one"), candidate("two"), candidate("three"), candidate("four")];
	const selected = parseSemanticSelection(
		{ version: SEMANTIC_SELECTION_VERSION, model: "gemini-3.1-flash-lite", indices: [3, 0, 1, 2] },
		pool,
		settings
	);
	expect(selected).toEqual([pool[3], pool[0], pool[1]]);
	expect(selected[0]).toBe(pool[3]);
});

it("forwards cancellation and remaining-time budget without a retry", async () => {
	const abort = new AbortController();
	const fetch = jest.spyOn(global, "fetch").mockImplementation(async (_url, options) => {
		expect(options?.signal).toBeDefined();
		expect((options?.headers as Record<string, string>)["X-CTMS-Inference-Budget-Ms"]).toBe("950");
		throw new DOMException("Aborted", "AbortError");
	});
	try {
		const provider = new RagSemanticSelectionProvider(
			new ConfigService({ AI_SURVIVAL_SERVICE_TOKEN: "unit-token" })
		);
		abort.abort();
		await expect(
			provider.select(query, [candidate("one")], settings, 1000, abort.signal)
		).rejects.toThrow();
		expect(fetch).toHaveBeenCalledTimes(1);
	} finally {
		fetch.mockRestore();
	}
});
