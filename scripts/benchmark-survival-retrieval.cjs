/* Real PostgreSQL + E5 benchmark. Gemini selection only when explicitly enabled.
 * Measures retrieval in isolation; it does not claim conversation or answer correctness.
 */
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const root = path.resolve(__dirname, "..");
process.env.TS_NODE_PROJECT = path.join(root, "services/api/tsconfig.json");
require(path.join(root, "services/api/node_modules/ts-node/register/transpile-only"));
require(path.join(root, "services/api/node_modules/dotenv")).config({
	path: path.join(root, ".env"),
	quiet: true,
});
const { ConfigService } = require(path.join(root, "services/api/node_modules/@nestjs/config"));
const { DataSource } = require(path.join(root, "services/api/node_modules/typeorm"));
const load = (relative) => require(path.join(root, "services/api/src/modules", relative));
const { RagConfig } = load("rag/rag.config.ts");
const { RagRepository } = load("rag/rag.repository.ts");
const { RagEmbeddingProvider } = load("rag/rag-embedding.provider.ts");
const { RagRetrievalService } = load("rag/rag-retrieval.service.ts");
const { RagSemanticSelectionProvider } = load("rag/rag-semantic-selection.provider.ts");
const { assessEmergency, emergencySafetyEnabled } = load("ai-answers/emergency-safety-engine.ts");
const { baselineDisposition } = load("ai-answers/emergency-baseline.ts");
const folder = path.join(root, "docs/features/semantic-retrieval");
const suiteIndex = process.argv.indexOf("--suite");
const suitePath =
	suiteIndex >= 0
		? path.resolve(process.argv[suiteIndex + 1])
		: path.join(folder, "benchmark-v1.json");
const suite = JSON.parse(fs.readFileSync(suitePath));
const output = path.join(
	folder,
	`benchmark-${new Date().toISOString().replace(/[:.]/g, "-")}.json`
);
const result = {
	schemaVersion: 1,
	startedAt: new Date().toISOString(),
	scope:
		"Retrieval only; no generated answers. Baseline makes no Gemini calls; explicit semantic selection uses the existing Gemini service.",
	suiteSha256: createHash("sha256").update(fs.readFileSync(suitePath)).digest("hex"),
	requiredCorpusFingerprint: suite.corpusFingerprint,
	cases: [],
	metrics: null,
	errors: [],
};
function save() {
	fs.writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`);
}
result.sourceManifest = [
	"rag/rag-retrieval.service.ts",
	"rag/rag-embedding.provider.ts",
	"rag/rag-context.ts",
	"rag/rag-cross-lingual.ts",
	"rag/rag.repository.ts",
	"rag/rag.config.ts",
	"rag/rag-semantic-selection.provider.ts",
].map((file) => ({
	path: file,
	sha256: createHash("sha256")
		.update(fs.readFileSync(path.join(root, "services/api/src/modules", file)))
		.digest("hex"),
}));
const fingerprint = (data) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
async function main() {
	if (process.env.NODE_ENV === "production") throw Error("Production benchmark is disabled.");
	const databaseUrl = process.env.DATABASE_URL || "postgresql://ctms:ctms@localhost:5432/ctms";
	const embeddingUrl = process.env.KNOWLEDGE_SERVICE_URL || "http://localhost:8001";
	for (const value of [
		databaseUrl,
		embeddingUrl,
		process.env.AI_SERVICE_URL || "http://localhost:8000",
	])
		if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(value).hostname))
			throw Error("Loopback services only.");
	const db = new DataSource({
		type: "postgres",
		url: databaseUrl,
		entities: [],
		synchronize: false,
		migrationsRun: false,
		extra: { connectionTimeoutMillis: 4000, statement_timeout: 5000 },
	});
	try {
		await db.initialize();
		const config = new ConfigService(process.env);
		const settings = new RagConfig(config);
		const repository = new RagRepository(db, settings);
		const embedding = new RagEmbeddingProvider(config);
		const semantic = new RagSemanticSelectionProvider(config);
		const retrieval = new RagRetrievalService(settings, embedding, repository, semantic);
		result.semanticSelectionEnabled = semantic.enabled();
		result.settings = settings.settings();
		const corpusSnapshot = () =>
			db.transaction("REPEATABLE READ", async (manager) => {
				await manager.query("SET TRANSACTION READ ONLY");
				const publications =
					await manager.query(`SELECT d.id AS document_id,d.current_published_version_id,v.id AS version_id,
        v.version_number,v.checksum,v.status,v.metadata,v.rights,v.knowledge_revision,v.published_at,
        s.id AS chunk_set_id,s.configuration,s.config_hash,s.status AS chunk_status,s.chunk_count,s.input_revision,s.source_title,
        s.quality_report FROM survival_documents d
        LEFT JOIN survival_document_versions v ON v.document_id=d.id
        LEFT JOIN knowledge_chunk_publications p ON p.document_id=d.id
        LEFT JOIN knowledge_chunk_sets s ON s.id=p.chunk_set_id AND s.document_version_id=v.id
        ORDER BY d.id,v.id`);
				const chunks =
					await manager.query(`SELECT c.id,c.chunk_set_id,c.chunk_index,c.content,c.metadata,
        md5(COALESCE(e.embedding,c.embedding)::text) AS embedding_fingerprint
        FROM knowledge_chunks c JOIN knowledge_chunk_publications p ON p.chunk_set_id=c.chunk_set_id
        LEFT JOIN knowledge_embeddings e ON e.id=c.embedding_id ORDER BY c.chunk_set_id,c.chunk_index,c.id`);
				return fingerprint({ publications, chunks });
			});
		result.corpusBefore = await corpusSnapshot();
		if (result.corpusBefore !== suite.corpusFingerprint)
			throw Error("Corpus differs from labeled snapshot. Re-review gold before benchmarking.");
		if (!process.argv.includes("--run")) return;
		const [user] = await db.query(
			"SELECT u.id,u.status,ARRAY(SELECT role::text FROM user_roles WHERE user_id=u.id) AS roles FROM users u WHERE u.email=$1",
			["camper@ctms.local"]
		);
		if (!user || user.status !== "active" || !user.roles.includes("camper"))
			throw Error("Existing active Camper account is required.");
		const actor = { userId: user.id, status: user.status, roles: user.roles };
		let searchResult;
		const originalSearch = repository.search.bind(repository);
		repository.search = async (...args) => {
			const actual = await originalSearch(...args);
			searchResult = actual;
			return actual;
		};
		const cases = [
			...suite.groups.flatMap((group) =>
				group.variants.map((query) => ({
					...query,
					intent: group.intent,
					gold: group.gold,
					positive: true,
				}))
			),
			...suite.negativeCases.map((query) => ({ ...query, positive: false, gold: [] })),
		];
		for (const query of cases) {
			if (semantic.enabled() && result.cases.length)
				await new Promise((resolve) => setTimeout(resolve, 7000));
			searchResult = null;
			const record = {
				id: query.id,
				intent: query.intent || null,
				positive: query.positive,
				question: query.question,
				searchQuestion: query.contextQuestion
					? `${query.contextQuestion}\n${query.question}`
					: query.question,
				contextMode: query.contextQuestion
					? "explicit_previous_question_for_retrieval_only"
					: "none",
				expectedGold: query.gold,
			};
			const safety = emergencySafetyEnabled()
				? assessEmergency(query.question)
				: baselineDisposition(query.question);
			if ((safety && typeof safety === "string") || (safety && safety.severity !== "NORMAL")) {
				record.execution = "SAFETY_GATED_NOT_RETRIEVED";
				record.safety = safety;
				result.cases.push(record);
				save();
				continue;
			}
			const start = performance.now();
			try {
				const budget = Math.min(
					13000,
					Math.max(1000, Number(process.env.AI_SURVIVAL_REQUEST_TIMEOUT_MS) || 12000)
				);
				const actual = await retrieval.retrieve(
					actor,
					{ question: record.searchQuestion, locale: query.locale },
					performance.now() + budget,
					false
				);
				record.execution = "EXECUTED";
				record.status = actual.status;
				record.reason = actual.reason || null;
				record.selected = actual.selectedChunks.map((c) => ({
					chunkId: c.chunkId,
					documentVersionId: c.source.documentVersionId,
					score: c.score,
					title: c.source.sourceTitle,
				}));
				record.candidates = (searchResult?.candidates || []).map((c) => ({
					chunkId: c.chunkId,
					documentVersionId: c.source.documentVersionId,
					score: c.score,
					title: c.source.sourceTitle,
				}));
				record.metrics = actual.metrics;
				record.contextTokenCount = actual.contextTokenCount;
				const gold = new Set(query.gold.map((g) => `${g.documentVersionId}:${g.chunkId}`));
				const relevant = (c) => gold.has(`${c.documentVersionId}:${c.chunkId}`);
				const calculate = (list) => ({
					recallAt5: list.slice(0, 5).filter(relevant).length / gold.size,
					precisionAt5: list.slice(0, 5).filter(relevant).length / 5,
					precisionReturnedAt5: list.length
						? list.slice(0, 5).filter(relevant).length / Math.min(5, list.length)
						: 0,
					reciprocalRank: list.findIndex(relevant) >= 0 ? 1 / (list.findIndex(relevant) + 1) : 0,
				});
				if (query.positive) {
					record.candidateMetrics = calculate(record.candidates);
					record.selectedMetrics = calculate(record.selected);
				}
			} catch (error) {
				record.execution = "ERROR";
				record.failure =
					typeof error.getResponse === "function"
						? error.getResponse()
						: { name: error.name, code: error.code || error.cause?.code || null };
			}
			record.durationMs = Math.round(performance.now() - start);
			result.cases.push(record);
			save();
			console.log(
				`${query.id}: ${record.status || record.execution}, ${record.reason || ""}, ${record.durationMs}ms`
			);
		}
		result.corpusAfter = await corpusSnapshot();
		result.corpusUnchanged = result.corpusAfter === result.corpusBefore;
		const positives = result.cases.filter((c) => c.positive && c.execution === "EXECUTED");
		const negatives = result.cases.filter((c) => !c.positive && c.execution === "EXECUTED");
		const mean = (values) =>
			values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
		const timing = result.cases
			.filter((c) => c.durationMs !== undefined)
			.map((c) => c.durationMs)
			.sort((a, b) => a - b);
		result.metrics = {
			paraphraseGroups: suite.groups.map((group) => {
				const executed = positives.filter((c) => c.intent === group.intent);
				return {
					intent: group.intent,
					planned: group.variants.length,
					executed: executed.length,
					judgedGoldHitRate: mean(executed.map((c) => (c.selectedMetrics.recallAt5 > 0 ? 1 : 0))),
					allVariantsHit:
						executed.length === group.variants.length &&
						executed.every((c) => c.selectedMetrics.recallAt5 > 0),
				};
			}),
			executedPositive: positives.length,
			executedNegative: negatives.length,
			errors: result.cases.filter((c) => c.execution === "ERROR").length,
			safetyGated: result.cases.filter((c) => c.execution === "SAFETY_GATED_NOT_RETRIEVED").length,
			candidateRecallAt5: mean(positives.map((c) => c.candidateMetrics.recallAt5)),
			candidateMRR: mean(positives.map((c) => c.candidateMetrics.reciprocalRank)),
			selectedRecallAt5: mean(positives.map((c) => c.selectedMetrics.recallAt5)),
			selectedPrecisionAt5: mean(positives.map((c) => c.selectedMetrics.precisionAt5)),
			selectedPrecisionReturnedAt5: mean(
				positives.map((c) => c.selectedMetrics.precisionReturnedAt5)
			),
			selectedMRR: mean(positives.map((c) => c.selectedMetrics.reciprocalRank)),
			judgedGoldMissRate: mean(positives.map((c) => (c.selectedMetrics.recallAt5 === 0 ? 1 : 0))),
			negativeSelectionRate: mean(negatives.map((c) => (c.selected.length ? 1 : 0))),
			falsePositiveRate: null,
			falsePositiveNote:
				"Any selected adjacent evidence is not automatically a false positive; review support for the requested detail.",
			p50RetrievalMs: timing.length ? timing[Math.ceil(timing.length * 0.5) - 1] : null,
			p95RetrievalMs: timing.length ? timing[Math.ceil(timing.length * 0.95) - 1] : null,
			geminiCalls: semantic.enabled() ? null : 0,
			semanticSelectionOutcomes: result.cases.reduce((counts, c) => {
				const status = c.metrics?.semanticSelectionStatus || "NOT_USED";
				counts[status] = (counts[status] || 0) + 1;
				return counts;
			}, {}),
			groundedAnswerSuccessRate: null,
			citationCorrectness: null,
			claimLevelGrounding: null,
		};
	} finally {
		if (db.isInitialized) await db.destroy();
	}
}
main()
	.catch((error) => {
		result.errors.push({ message: error.message, code: error.code || error.cause?.code || null });
		process.exitCode = 1;
	})
	.finally(() => {
		result.finishedAt = new Date().toISOString();
		save();
		console.log(`Evidence: ${path.relative(root, output)}`);
	});
