/* Calls the real local HTTP endpoint and snapshots the same PostgreSQL corpus.
 * No seed, migration, application algorithm change or direct Gemini request.
 */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const root = path.resolve(__dirname, "..");
const { Client } = require(path.join(root, "services/api/node_modules/pg"));
const dotenv = require(path.join(root, "services/api/node_modules/dotenv"));
const env = { ...dotenv.parse(fs.readFileSync(path.join(root, ".env"))), ...process.env };
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const output = path.join(root, "docs/features/semantic-retrieval", `capture-${stamp}`);
fs.mkdirSync(output, { recursive: true });
let queries = [
	{ id: "A", question: "nếu gặp người bị nạn trên đường thì làm s" },
	{ id: "B", question: "Gặp người bị thương trên đường trek thì việc đầu tiên mình nên làm là gì" },
];
let suite;
if (process.argv.includes("--benchmark")) {
	suite = JSON.parse(
		fs.readFileSync(path.join(root, "docs/features/semantic-retrieval/benchmark-v1.json"))
	);
	const heldout = JSON.parse(
		fs.readFileSync(path.join(root, "docs/features/semantic-retrieval/benchmark-heldout-mvp.json"))
	);
	queries = [suite, heldout].flatMap((data) => [
		...data.groups.flatMap((group) =>
			group.variants.map((query) => ({ ...query, positive: true, expectedGold: group.gold }))
		),
		...data.negativeCases.map((query) => ({ ...query, positive: false, expectedGold: [] })),
	]);
}
const report = {
	schemaVersion: 1,
	startedAt: new Date().toISOString(),
	head: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
	scope:
		"Fresh real local HTTP requests plus read-only corpus snapshots; correlate requestId with preload traces.",
	existingRequestIds: [],
	requests: [],
	errors: [],
	limitations: [
		"Fresh requests are not historical request traces.",
		"Raw Python -> Gemini HTTP statuses, request counts, billed tokens and verifier JSON need correlated Python provider telemetry.",
	],
};
report.sourceManifest = [
	"services/api/src/modules/rag/rag-retrieval.service.ts",
	"services/api/src/modules/rag/rag-embedding.provider.ts",
	"services/api/src/modules/rag/rag-context.ts",
	"services/api/src/modules/rag/rag-cross-lingual.ts",
	"services/api/src/modules/rag/rag.repository.ts",
	"services/api/src/modules/ai-answers/conversation-routing.ts",
	"services/api/src/modules/ai-answers/ai-answers.service.ts",
	"services/ai/app/knowledge_ingestion.py",
	"services/ai/app/survival_answers.py",
	"services/ai/app/survival_prompt_v5.py",
].map((file) => ({
	path: file,
	sha256: crypto
		.createHash("sha256")
		.update(fs.readFileSync(path.join(root, file)))
		.digest("hex"),
}));
function save() {
	fs.writeFileSync(path.join(output, "capture.json"), `${JSON.stringify(report, null, 2)}\n`);
}
function local(value) {
	const url = new URL(value);
	if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
		throw new Error("This diagnostic accepts local loopback URLs only.");
	return url;
}
function code(error) {
	return error.code || error.cause?.code || error.name;
}
async function http(url, options = {}, timeoutMs = 15000) {
	const started = performance.now();
	try {
		const response = await fetch(url, {
			...options,
			redirect: "error",
			signal: AbortSignal.timeout(timeoutMs),
		});
		const text = await response.text();
		let body;
		try {
			body = JSON.parse(text);
		} catch {
			body = { nonJson: true };
		}
		if (body?.emergencyContext) body.emergencyContext = undefined;
		return { status: response.status, durationMs: Math.round(performance.now() - started), body };
	} catch (error) {
		return {
			status: null,
			error: code(error),
			durationMs: Math.round(performance.now() - started),
		};
	}
}
async function main() {
	if (env.NODE_ENV === "production") throw new Error("Production capture is disabled.");
	const api = local(env.SEMANTIC_TRACE_API_URL || "http://localhost:3000/api").href.replace(
		/\/$/,
		""
	);
	const db = new Client({
		connectionString: local(env.DATABASE_URL || "postgresql://ctms:ctms@localhost:5432/ctms").href,
		connectionTimeoutMillis: 4000,
		statement_timeout: 5000,
	});
	const snapshot = async (label) => {
		await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
		try {
			const publications = (
				await db.query(`SELECT d.id AS document_id,d.current_published_version_id,v.id AS version_id,
        v.version_number,v.checksum,v.status,v.metadata,v.rights,v.knowledge_revision,v.published_at,
        s.id AS chunk_set_id,s.configuration,s.config_hash,s.status AS chunk_status,s.chunk_count,s.input_revision,s.source_title,
        s.quality_report FROM survival_documents d
        LEFT JOIN survival_document_versions v ON v.document_id=d.id
        LEFT JOIN knowledge_chunk_publications p ON p.document_id=d.id
        LEFT JOIN knowledge_chunk_sets s ON s.id=p.chunk_set_id AND s.document_version_id=v.id
        ORDER BY d.id,v.id`)
			).rows;
			const chunks = (
				await db.query(`SELECT c.id,c.chunk_set_id,c.chunk_index,c.content,c.metadata,
        md5(COALESCE(e.embedding,c.embedding)::text) AS embedding_fingerprint
        FROM knowledge_chunks c JOIN knowledge_chunk_publications p ON p.chunk_set_id=c.chunk_set_id
        LEFT JOIN knowledge_embeddings e ON e.id=c.embedding_id ORDER BY c.chunk_set_id,c.chunk_index,c.id`)
			).rows;
			const fingerprint = crypto
				.createHash("sha256")
				.update(JSON.stringify({ publications, chunks }))
				.digest("hex");
			fs.writeFileSync(
				path.join(output, `corpus-${label}.json`),
				`${JSON.stringify({ fingerprint, publications, chunks }, null, 2)}\n`
			);
			await db.query("COMMIT");
			return { fingerprint, publications: publications.length, chunks: chunks.length };
		} catch (error) {
			await db.query("ROLLBACK");
			throw error;
		}
	};
	let connected = false;
	try {
		report.health = await http(`${api}/health`, {}, 4000);
		try {
			await db.connect();
			connected = true;
			report.corpusBefore = await snapshot("before");
		} catch (error) {
			report.errors.push({ stage: "postgres", error: code(error) });
		}
		if (connected) {
			report.historicalAnswers = (
				await db.query(
					`SELECT a.request_id,a.id AS answer_id,a.question,a.answer,a.retrieved_evidence,
        a.cited_chunk_ids,a.generation,a.retrieval_config_version,a.created_at
        FROM ai_answers a JOIN users u ON u.id=a.user_id
        WHERE u.email=$1 AND a.question=ANY($2::text[]) ORDER BY a.created_at DESC LIMIT 10`,
					["camper@ctms.local", queries.map((q) => q.question)]
				)
			).rows;
		}
		save();
		if (!process.argv.includes("--run")) {
			if (report.health.status !== 200 || !report.corpusBefore) process.exitCode = 1;
			return;
		}
		if (report.health.status !== 200 || !report.corpusBefore)
			throw new Error("Preflight failed. No chat generation requested.");
		if (suite && report.corpusBefore.fingerprint !== suite.corpusFingerprint)
			throw new Error("Corpus changed; review labels before running the benchmark.");
		let token = env.SEMANTIC_TRACE_ACCESS_TOKEN;
		if (!token && env.SEMANTIC_TRACE_CAMPER_PASSWORD) {
			const login = await http(`${api}/auth/login`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					identifier: "camper@ctms.local",
					password: env.SEMANTIC_TRACE_CAMPER_PASSWORD,
				}),
			});
			token = login.status === 200 ? login.body?.accessToken : null;
			if (!token)
				throw new Error(
					`Camper login failed (${login.status || login.error}); credentials and login response omitted.`
				);
		}
		if (!token)
			throw new Error(
				"Set SEMANTIC_TRACE_CAMPER_PASSWORD for the existing Camper, or SEMANTIC_TRACE_ACCESS_TOKEN."
			);
		for (const [index, query] of queries.entries()) {
			if (index) await new Promise((resolve) => setTimeout(resolve, 35000));
			const requestId = crypto.randomUUID();
			// Explicit context tests do not assert controller multi-turn memory coverage.
			const question = query.contextQuestion
				? `${query.contextQuestion}\n${query.question}`
				: query.question;
			const payload = { requestId, question, locale: query.locale || "vi" };
			const result = await http(`${api}/ai/chat/v2`, {
				method: "POST",
				headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
				body: JSON.stringify(payload),
			});
			report.requests.push({ ...query, requestId, freshConversation: true, ...result });
			save();
			console.log(
				`${query.id}: ${requestId}, HTTP ${result.status || result.error}, ${result.body?.status || ""}, ${result.durationMs}ms`
			);
			// Independent fresh conversations isolate paraphrase effects from history.
			// No retry amplification; 35s between A and B protects shared quota.
		}
		// Read actual persisted evidence/generation verdicts; missing rows are left missing.
		report.generatedAnswers = (
			await db.query(
				`SELECT a.request_id,a.question,a.answer,a.retrieved_evidence,a.cited_chunk_ids,
			 a.generation,a.retrieval_config_version FROM ai_answers a JOIN users u ON u.id=a.user_id
			 WHERE u.email=$1 AND a.request_id::text=ANY($2::text[])`,
				["camper@ctms.local", report.requests.map((request) => request.requestId)]
			)
		).rows;
		report.corpusAfter = await snapshot("after");
		report.corpusUnchanged = report.corpusBefore.fingerprint === report.corpusAfter.fingerprint;
	} finally {
		await db.end().catch(() => {});
	}
}
main()
	.catch((error) => {
		report.errors.push({ stage: "capture", message: error.message, error: code(error) });
		process.exitCode = 1;
	})
	.finally(() => {
		report.finishedAt = new Date().toISOString();
		save();
		console.log(`Evidence: ${path.relative(root, output)}`);
	});
