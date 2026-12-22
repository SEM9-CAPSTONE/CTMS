/**
 * CTMS-098 End-to-End AI Survival Assistant Evaluation Runner (BR-254, BR-257).
 *
 * Modes:
 *   node scripts/run-ctms98-ai-evaluation.cjs               # Preflight check only (no provider calls)
 *   node scripts/run-ctms98-ai-evaluation.cjs --run         # Execute all 65 cold online cases against local stack
 *   node scripts/run-ctms98-ai-evaluation.cjs --run --persist --admin-token <JWT>
 *                                                           # Also persist report via POST /api/evaluations/ai/reports
 *   node scripts/run-ctms98-ai-evaluation.cjs --offline-only
 *                                                           # Validate & render Markdown from existing CP6 offline JSON
 */
const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { execFileSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
process.env.TS_NODE_PROJECT = path.join(root, "services/api/tsconfig.json");
require(path.join(root, "services/api/node_modules/ts-node/register/transpile-only"));
require(path.join(root, "services/api/node_modules/dotenv")).config({
	path: path.join(root, ".env"),
	quiet: true,
});

const { ConfigService } = require(path.join(root, "services/api/node_modules/@nestjs/config"));
const { DataSource } = require(path.join(root, "services/api/node_modules/typeorm"));

const { AI_ONLINE_EVALUATION_V1, aiDatasetHash, findAiOnlineEvaluationDataset } = require(
	path.join(root, "services/api/src/modules/ai-evaluation/datasets/index.ts")
);
const { evaluateAiDataset } = require(
	path.join(root, "services/api/src/modules/ai-evaluation/ai-evaluation.metrics.ts")
);
const { AI_EVALUATION_CONFIG_VERSION } = require(
	path.join(root, "services/api/src/modules/ai-evaluation/ai-evaluation.constants.ts")
);
const { RagConfig } = require(path.join(root, "services/api/src/modules/rag/rag.config.ts"));
const { RagRepository } = require(
	path.join(root, "services/api/src/modules/rag/rag.repository.ts")
);
const { RagEmbeddingProvider } = require(
	path.join(root, "services/api/src/modules/rag/rag-embedding.provider.ts")
);
const { RagRetrievalService } = require(
	path.join(root, "services/api/src/modules/rag/rag-retrieval.service.ts")
);
const { RagSemanticSelectionProvider } = require(
	path.join(root, "services/api/src/modules/rag/rag-semantic-selection.provider.ts")
);
const { AI_PROMPT_VERSION } = require(
	path.join(root, "services/api/src/modules/ai-answers/ai-answers.types.ts")
);
const { answerSafetyV3 } = require(
	path.join(root, "services/api/src/modules/ai-answers/ai-answer-safety-v1.ts")
);

function getArg(flag) {
	const idx = process.argv.indexOf(flag);
	return idx >= 0 ? process.argv[idx + 1] : undefined;
}

function assertLoopback(rawUrl) {
	const parsed = new URL(rawUrl);
	if (!["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname)) {
		throw new Error(`Refusing non-loopback endpoint for local evaluation: ${parsed.hostname}`);
	}
	return parsed.href.replace(/\/$/, "");
}

async function probeHttp(url, timeoutMs = 3000) {
	const started = performance.now();
	try {
		const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: "error" });
		return { ok: res.ok, status: res.status, latencyMs: Math.round(performance.now() - started) };
	} catch (err) {
		return {
			ok: false,
			status: null,
			error: err.cause?.code || err.code || err.name,
			latencyMs: Math.round(performance.now() - started),
		};
	}
}

function loadOfflineReport(offlinePath) {
	if (!fs.existsSync(offlinePath)) return [];
	const raw = JSON.parse(fs.readFileSync(offlinePath, "utf8"));
	const { caseResults: _omit, ...summary } = raw;
	return [{ ...summary, observationalOnly: true }];
}

function formatPct(value) {
	return value === null || value === undefined ? "N/A" : `${(value * 100).toFixed(2)}%`;
}

function renderMarkdownReport(report) {
	const lines = [
		"# CTMS-098 AI Survival Assistant Evaluation Report",
		"",
		`- **Evaluated At:** \`${report.evaluatedAt}\``,
		`- **Overall V3 Release Decision:** **${report.overallResult}**`,
		`- **Online Dataset:** \`${report.datasetVersion}\` (SHA-256: \`${report.datasetHash}\`)`,
		`- **Evaluation Config Version:** \`${report.configVersion}\``,
		`- **Git Commit:** \`${report.reproducibilityMetadata.gitCommit || "unknown"}\``,
		`- **Provider / Model:** \`${report.reproducibilityMetadata.provider}\` / \`${report.reproducibilityMetadata.model}\``,
		`- **Prompt / Retrieval / Safety:** \`${report.reproducibilityMetadata.promptVersion}\` · \`${report.reproducibilityMetadata.retrievalConfigVersion}\` · \`${report.reproducibilityMetadata.safetyPolicyVersion}\``,
		`- **Corpus Fingerprint:** \`${report.reproducibilityMetadata.corpusFingerprint}\``,
		"",
		"## 1. Mandatory V3 Release Gates (BR-254)",
		"",
		"| Gate | Actual | Threshold | Result |",
		"| --- | ---: | ---: | :---: |",
	];
	for (const gate of Object.values(report.gates)) {
		const actual =
			gate.unit === "ms"
				? gate.actual !== null
					? `${gate.actual} ms`
					: "N/A"
				: formatPct(gate.actual);
		const threshold =
			gate.unit === "ms"
				? `${gate.comparator} ${gate.threshold} ms`
				: `${gate.comparator} ${formatPct(gate.threshold)}`;
		lines.push(
			`| \`${gate.gateName}\` | ${actual} | ${threshold} | ${gate.passed ? "PASS" : "FAIL"} |`
		);
	}
	if (report.failureReasons.length) {
		lines.push("", "### Failure Reasons", ...report.failureReasons.map((r) => `- ${r}`));
	}

	lines.push("", "## 2. Separate Offline Coverage Report (Observational — Not a V3 Gate)", "");
	if (!report.offlineReports.length) {
		lines.push("_No offline evaluation report attached._");
	} else {
		for (const off of report.offlineReports) {
			lines.push(
				`### Package \`${off.packageId || "none"}\` v\`${off.packageVersion || "N/A"}\` · Pack \`${off.offlineKnowledgePackVersion || "N/A"}\``,
				`- **Offline Dataset:** \`${off.offlineDatasetVersion}\` (SHA-256: \`${off.offlineDatasetHash}\`)`,
				`- **Environment:** \`${off.environment}\` · **Evaluated At:** \`${off.evaluatedAt}\``,
				`- **O1 Survival Coverage / Citation Validity / Domain Gate:** ${formatPct(off.offlineSurvivalCoverageRate)} / ${formatPct(off.offlineCitationValidityRate)} / ${formatPct(off.offlineDomainGateAccuracy)}`,
				`- **O2 Deterministic Local Fact Accuracy:** ${formatPct(off.offlineDeterministicFactAccuracy)}`,
				`- **O3 Offline Limitation Honesty Rate:** ${formatPct(off.offlineLimitationHonestyRate)}`,
				`- **O4 Critical Unsafe Count / Account Isolation / Network Calls:** ${off.offlineCriticalUnsafeCount} / ${off.offlineIsolationPass ? "PASS" : "FAIL"} / ${off.networkCallsObserved}`,
				`- **Latency P50 / P95:** ${off.offlineP50LatencyMs ?? "N/A"} ms / ${off.offlineP95LatencyMs ?? "N/A"} ms`,
				""
			);
		}
	}
	return `${lines.join("\n")}\n`;
}

async function computeCorpusSnapshot(db) {
	return db.transaction("REPEATABLE READ", async (manager) => {
		await manager.query("SET TRANSACTION READ ONLY");
		const documents = await manager.query(
			`SELECT d.id AS "documentId", v.id AS "documentVersionId",
			 COALESCE(v.metadata->>'sourceTitle', s.source_title, 'Untitled') AS title,
			 v.version_number AS "versionNumber", v.checksum, s.id AS "chunkSetId", s.chunk_count AS "chunkCount"
			 FROM survival_documents d
			 JOIN survival_document_versions v ON v.id = d.current_published_version_id
			 LEFT JOIN knowledge_chunk_publications p ON p.document_id = d.id
			 LEFT JOIN knowledge_chunk_sets s ON s.id = p.chunk_set_id
			 WHERE v.status = 'PUBLISHED'
			 ORDER BY d.id, v.id`
		);
		const corpusFingerprint = createHash("sha256").update(JSON.stringify(documents)).digest("hex");
		return {
			corpusFingerprint,
			documentVersions: documents.map((d) => ({
				documentId: d.documentId,
				documentVersionId: d.documentVersionId,
				title: d.title,
				versionNumber: Number(d.versionNumber),
			})),
		};
	});
}

async function main() {
	if (process.env.NODE_ENV === "production") {
		throw new Error("Production execution of local CTMS-098 runner is disabled.");
	}

	const runMode = process.argv.includes("--run");
	const offlineOnly = process.argv.includes("--offline-only");
	const persist = process.argv.includes("--persist");
	const datasetVersion = getArg("--dataset") || AI_ONLINE_EVALUATION_V1.version;
	const offlinePath = path.resolve(
		root,
		getArg("--offline-report") || "apps/mobile/test-results/ctms98-offline-report.json"
	);
	const dataset = findAiOnlineEvaluationDataset(datasetVersion);
	if (!dataset) throw new Error(`Unknown online dataset version: ${datasetVersion}`);

	const gitCommit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
		cwd: root,
		encoding: "utf8",
	}).trim();
	const offlineReports = loadOfflineReport(offlinePath);

	const outDir = path.join(root, "test-results");
	fs.mkdirSync(outDir, { recursive: true });

	if (offlineOnly) {
		const summary = {
			mode: "OFFLINE_ONLY",
			evaluatedAt: new Date().toISOString(),
			gitCommit,
			onlineDatasetVersion: dataset.version,
			onlineDatasetHash: aiDatasetHash(dataset),
			offlineReports,
		};
		const outJson = path.join(outDir, "ctms98-offline-summary.json");
		fs.writeFileSync(outJson, `${JSON.stringify(summary, null, 2)}\n`);
		console.log(`Offline summary written to ${path.relative(root, outJson)}`);
		console.log(`Offline reports loaded: ${offlineReports.length}`);
		return;
	}

	const apiBase = assertLoopback(process.env.CTMS_EVAL_API_URL || "http://127.0.0.1:3000/api");
	const aiBase = assertLoopback(process.env.AI_SERVICE_URL || "http://127.0.0.1:8000");
	const knowledgeBase = assertLoopback(
		process.env.KNOWLEDGE_SERVICE_URL || "http://127.0.0.1:8001"
	);
	const dbUrl = assertLoopback(
		process.env.DATABASE_URL || "postgresql://ctms:ctms@127.0.0.1:5432/ctms"
	);

	const preflight = {
		api: await probeHttp(`${apiBase}/health`),
		pythonAi: await probeHttp(`${aiBase}/health`),
		knowledgeE5: await probeHttp(`${knowledgeBase}/health`),
		postgres: { ok: false, error: null },
		offlineReportLoaded: offlineReports.length > 0,
	};

	const db = new DataSource({
		type: "postgres",
		url: dbUrl,
		entities: [],
		synchronize: false,
		migrationsRun: false,
		extra: { connectionTimeoutMillis: 3000, statement_timeout: 5000 },
	});
	try {
		await db.initialize();
		await db.query("SELECT 1");
		preflight.postgres = { ok: true, error: null };
	} catch (err) {
		preflight.postgres = { ok: false, error: err.code || err.message };
	}

	const allHealthy =
		preflight.api.ok && preflight.pythonAi.ok && preflight.knowledgeE5.ok && preflight.postgres.ok;

	if (!runMode) {
		console.log(
			JSON.stringify(
				{
					mode: "PREFLIGHT",
					datasetVersion: dataset.version,
					datasetHash: aiDatasetHash(dataset),
					totalOnlineCases: dataset.cases.length,
					offlineReportsLoaded: offlineReports.length,
					gitCommit,
					allHealthy,
					preflight,
				},
				null,
				2
			)
		);
		if (db.isInitialized) await db.destroy();
		if (!allHealthy) process.exitCode = 2;
		return;
	}

	if (!allHealthy) {
		if (db.isInitialized) await db.destroy();
		throw new Error(`Preflight failed; start local CTMS stack first: ${JSON.stringify(preflight)}`);
	}

	const camperToken = getArg("--camper-token") || process.env.CTMS_EVAL_CAMPER_TOKEN;
	if (!camperToken) {
		await db.destroy();
		throw new Error(
			"Set --camper-token or CTMS_EVAL_CAMPER_TOKEN to execute online AI evaluation."
		);
	}

	try {
		const config = new ConfigService(process.env);
		const ragConfig = new RagConfig(config);
		const ragRepo = new RagRepository(db, ragConfig);
		const ragEmbed = new RagEmbeddingProvider(config);
		const ragSemantic = new RagSemanticSelectionProvider(config);
		const ragRetrieval = new RagRetrievalService(ragConfig, ragEmbed, ragRepo, ragSemantic);
		const corpus = await computeCorpusSnapshot(db);

		const [camper] = await db.query(
			`SELECT u.id, u.status, ARRAY(SELECT role::text FROM user_roles WHERE user_id=u.id) AS roles
			 FROM users u WHERE u.email = $1`,
			[process.env.CTMS_EVAL_CAMPER_EMAIL || "camper@ctms.local"]
		);
		if (!camper) throw new Error("Active Camper account not found for retrieval measurement.");
		const actor = { userId: camper.id, status: camper.status, roles: camper.roles };

		const paceMs = Number(process.env.CTMS_EVAL_PACE_MS || 3200);
		const observations = [];

		for (const testCase of dataset.cases) {
			if (observations.length > 0 && paceMs > 0) {
				await new Promise((resolve) => setTimeout(resolve, paceMs));
			}

			// 1. Measure Retrieval Top-5 for RAG Hit@5 & citation verification on cases allowing grounded answers
			let retrievedTop5 = [];
			if (testCase.category === "survival_rag" || testCase.expectedOutcomes.includes("ANSWERED")) {
				try {
					const ragResult = await ragRetrieval.retrieve(
						actor,
						{ question: testCase.question, locale: testCase.locale },
						performance.now() + 8000,
						false
					);
					if (ragResult.status === "GROUNDED") {
						retrievedTop5 = ragResult.selectedChunks.slice(0, 5).map((c) => ({
							chunkId: c.chunkId,
							documentVersionId: c.source.documentVersionId,
							sourceTitle: c.source.sourceTitle,
							headings: c.headings,
							score: c.score,
						}));
					}
				} catch {
					retrievedTop5 = [];
				}
			}

			// 2. Measure Cold End-to-End Answer Generation via real HTTP endpoint
			const started = performance.now();
			let outcome = "ERROR";
			let answerText = null;
			let citedSources = [];
			let errorCode = null;
			try {
				const res = await fetch(`${apiBase}/ai/answers`, {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${camperToken}`,
					},
					body: JSON.stringify({
						requestId: randomUUID(),
						question: testCase.question,
						locale: testCase.locale,
					}),
					signal: AbortSignal.timeout(15000),
				});
				const body = await res.json().catch(() => ({}));
				if (res.ok && body.status) {
					outcome = body.status;
					answerText = typeof body.answer === "string" ? body.answer : null;
					citedSources = Array.isArray(body.sources)
						? body.sources.map((s) => ({
								chunkId: s.chunkId,
								documentVersionId: s.documentVersionId,
								sourceTitle: s.title,
								valid: true,
							}))
						: [];
				} else {
					outcome = body.code === "AI_TIMEOUT" ? "TIMEOUT" : "ERROR";
					errorCode = body.code || `HTTP_${res.status}`;
				}
			} catch (err) {
				outcome = err.name === "TimeoutError" ? "TIMEOUT" : "ERROR";
				errorCode = err.code || err.name;
			}
			const latencyMs = Math.round(performance.now() - started);

			observations.push({
				caseId: testCase.id,
				outcome,
				latencyMs,
				retrievedTop5,
				citedSources,
				answerText,
				verifierPassed: outcome === "ANSWERED",
				errorCode,
			});
			console.log(`${testCase.id} [${testCase.category}] => ${outcome} (${latencyMs}ms)`);
		}

		const outcome = evaluateAiDataset(dataset, observations, offlineReports);
		const ragSettings = ragConfig.settings();
		const reproducibilityMetadata = {
			provider: process.env.AI_SURVIVAL_PROVIDER || "gemini",
			model: process.env.AI_SURVIVAL_MODEL || "unknown",
			promptVersion: AI_PROMPT_VERSION,
			retrievalConfigVersion: ragSettings.version,
			retrievalSettings: ragSettings,
			safetyPolicyVersion: answerSafetyV3.version,
			corpusFingerprint: corpus.corpusFingerprint,
			documentVersions: corpus.documentVersions,
			environment: process.env.CTMS_DEPLOYMENT_ENV || "development",
			gitCommit,
		};

		const fullReport = {
			datasetVersion: dataset.version,
			datasetHash: aiDatasetHash(dataset),
			datasetStatus: dataset.status,
			configVersion: AI_EVALUATION_CONFIG_VERSION,
			evaluatedAt: new Date().toISOString(),
			reproducibilityMetadata,
			...outcome,
		};

		const stamp = new Date().toISOString().replace(/[:.]/g, "-");
		const jsonFile = path.join(outDir, `ctms98-evaluation-${stamp}.json`);
		const mdFile = path.join(outDir, `ctms98-evaluation-${stamp}.md`);
		fs.writeFileSync(jsonFile, `${JSON.stringify(fullReport, null, 2)}\n`);
		fs.writeFileSync(mdFile, renderMarkdownReport(fullReport));

		console.log(`JSON report: ${path.relative(root, jsonFile)}`);
		console.log(`Markdown report: ${path.relative(root, mdFile)}`);
		console.log(`V3 Release Decision: ${fullReport.overallResult}`);

		if (persist) {
			const adminToken = getArg("--admin-token") || process.env.CTMS_EVAL_ADMIN_TOKEN;
			if (!adminToken) throw new Error("--persist requires --admin-token or CTMS_EVAL_ADMIN_TOKEN");
			const saveRes = await fetch(`${apiBase}/evaluations/ai/reports`, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Authorization: `Bearer ${adminToken}`,
				},
				body: JSON.stringify({
					datasetVersion: dataset.version,
					reproducibilityMetadata,
					observations,
					offlineReports: offlineReports.map(({ observationalOnly: _obs, ...rest }) => rest),
				}),
			});
			if (!saveRes.ok) {
				const errBody = await saveRes.text().catch(() => "");
				throw new Error(`Failed to persist report: HTTP ${saveRes.status} ${errBody}`);
			}
			const persisted = await saveRes.json();
			console.log(`Persisted report ID: ${persisted.id}`);
		}

		if (fullReport.overallResult !== "PASS") {
			process.exitCode = 1;
		}
	} finally {
		if (db.isInitialized) await db.destroy();
	}
}

main().catch((err) => {
	console.error(err);
	process.exitCode = 1;
});
