/* Frozen real E5 scores + published corpus. Ranking only, never E2E evidence. */
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
process.env.TS_NODE_PROJECT = path.join(root, "services/api/tsconfig.json");
require(path.join(root, "services/api/node_modules/ts-node/register/transpile-only"));
const { selectRagChunks } = require(path.join(root, "services/api/src/modules/rag/rag-context.ts"));
const [corpusPath, benchmarkPath, outputPath] = process.argv.slice(2);
if (!outputPath)
	throw Error(
		"Usage: node scripts/replay-survival-ranking.cjs corpus.json benchmark.json output.json"
	);
const corpus = JSON.parse(fs.readFileSync(corpusPath));
const benchmark = JSON.parse(fs.readFileSync(benchmarkPath));
if (corpus.fingerprint !== benchmark.corpusBefore) throw Error("Corpus mismatch");
const chunks = new Map(corpus.chunks.map((chunk) => [chunk.id, chunk]));
const suite = JSON.parse(
	fs.readFileSync(path.join(root, "docs/features/semantic-retrieval/benchmark-v1.json"))
);
const locales = new Map(
	[...suite.groups.flatMap((group) => group.variants), ...suite.negativeCases].map((query) => [
		query.id,
		query.locale,
	])
);
const cases = benchmark.cases.map((entry) => {
	const candidates = entry.candidates.map((candidate) => {
		const body = chunks.get(candidate.chunkId);
		if (!body) throw Error(`Missing chunk ${candidate.chunkId}`);
		const publication = corpus.publications.find((item) => item.chunk_set_id === body.chunk_set_id);
		return {
			chunkId: body.id,
			content: body.content,
			score: candidate.score,
			headings: body.metadata.headings || [],
			locations: (body.metadata.locations || []).map((location) => ({
				itemRef: location.item_ref,
			})),
			source: {
				documentId: publication.document_id,
				documentVersionId: publication.version_id,
				chunkSetId: body.chunk_set_id,
				locale: publication.metadata.locale,
			},
		};
	});
	const selected = selectRagChunks(
		{ question: entry.searchQuestion, locale: locales.get(entry.id) },
		candidates,
		benchmark.settings
	);
	const gold = entry.expectedGold.map((item) => (typeof item === "string" ? item : item.chunkId));
	return {
		id: entry.id,
		positive: entry.positive,
		question: entry.searchQuestion,
		gold,
		hit: selected.some((item) => gold.includes(item.chunkId)),
		selected,
	};
});
const result = {
	scope: "Frozen ranking only, before token budgeting and revalidation; no Gemini or final answers",
	corpusFingerprint: corpus.fingerprint,
	positiveHit: cases.filter((item) => item.positive && item.hit).length,
	positiveCount: cases.filter((item) => item.positive).length,
	negativeSelected: cases.filter((item) => !item.positive && item.selected.length).length,
	cases,
};
fs.writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`);
console.log(
	JSON.stringify({
		positiveHit: result.positiveHit,
		positiveCount: result.positiveCount,
		negativeSelected: result.negativeSelected,
		evidence: outputPath,
	})
);
