/* Real local services only. No application fixtures, prototypes, mocks or seed writes. */
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID, createHash } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const root = path.resolve(__dirname, "..");
const { Client } = require(path.join(root, "services/api/node_modules/pg"));
const dotenv = require(path.join(root, "services/api/node_modules/dotenv"));
const env = { ...dotenv.parse(fs.readFileSync(path.join(root, ".env"))), ...process.env };
const suitePath = path.join(root, "docs/features/phase-1.1/conversation-scenarios.json");
const suite = JSON.parse(fs.readFileSync(suitePath));
const run = process.argv.includes("--run");
const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
const dir = path.join(root, "docs/features/phase-1.1/runs", timestamp);
fs.mkdirSync(dir, { recursive: true });
function localUrl(value) {
	const url = new URL(value);
	if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
		throw new Error("This runner accepts loopback destinations only.");
	}
	return url;
}
const base = localUrl(env.PHASE11_API_BASE_URL || "http://localhost:3000/api").href.replace(
	/\/$/,
	""
);
const dbUrl = localUrl(env.DATABASE_URL || "postgresql://ctms:ctms@localhost:5432/ctms");
const knowledge = localUrl(env.KNOWLEDGE_SERVICE_URL || "http://127.0.0.1:8001").href.replace(
	/\/$/,
	""
);
const ai = localUrl(env.AI_SERVICE_URL || "http://localhost:8000").href.replace(/\/$/, "");
const result = {
	schemaVersion: 1,
	startedAt: new Date().toISOString(),
	evidenceScope: "Node -> real NestJS HTTP and local PostgreSQL. NOT Flutter full E2E.",
	head: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
	suiteSha256: createHash("sha256").update(fs.readFileSync(suitePath)).digest("hex"),
	configuredFlags: Object.fromEntries(
		["AI_CHAT_CONTEXT_ENABLED", "AI_CHAT_GENERAL_ENABLED"].map((k) => [k, env[k] || null])
	),
	runtimeFlagsVerified: false,
	preflight: [],
	cases: [],
	recommendation: "NO_GO_PENDING_VALIDATION",
};
function save() {
	fs.writeFileSync(path.join(dir, "results.json"), `${JSON.stringify(result, null, 2)}\n`);
}
function errorCode(e) {
	return e.cause?.code || e.code || e.name;
}
async function request(url, options = {}, timeout = 15000) {
	const start = performance.now();
	try {
		const response = await fetch(url, {
			...options,
			redirect: "error",
			signal: AbortSignal.timeout(timeout),
		});
		const text = await response.text();
		let body;
		try {
			body = JSON.parse(text);
		} catch {
			body = { nonJson: true };
		}
		return { httpStatus: response.status, latencyMs: Math.round(performance.now() - start), body };
	} catch (e) {
		return {
			httpStatus: null,
			latencyMs: Math.round(performance.now() - start),
			error: errorCode(e),
		};
	}
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function main() {
	if (env.NODE_ENV === "production") throw new Error("Production execution is disabled.");
	for (const [name, url] of [
		["nest", `${base}/health`],
		["python-ai", `${ai}/health`],
		["e5-service", `${knowledge}/health`],
	]) {
		const probe = await request(url, {}, 4000);
		result.preflight.push({ name, ...probe });
	}
	const db = new Client({
		connectionString: dbUrl.href,
		connectionTimeoutMillis: 3000,
		statement_timeout: 3000,
	});
	let connected = false;
	try {
		try {
			await db.connect();
			connected = true;
			result.migrations = (
				await db.query(
					"SELECT name FROM migrations WHERE name IN ('CreateOnlineChatTurns1799500000000','AddGeneralChatRating1799600000000') ORDER BY name"
				)
			).rows;
			result.chatColumns = (
				await db.query(
					"SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='ai_chat_turns' ORDER BY ordinal_position"
				)
			).rows;
			result.corpus = (
				await db.query(`SELECT v.id AS version_id,v.version_number,v.status,v.metadata->>'sourceTitle' AS title,
      (d.current_published_version_id=v.id) AS current_publication,
      v.rights->>'internalRagUseAllowed' AS internal_rag_allowed,s.status AS chunk_status,s.chunk_count
      FROM survival_document_versions v JOIN survival_documents d ON d.id=v.document_id
      LEFT JOIN knowledge_chunk_publications p ON p.document_id=d.id
      LEFT JOIN knowledge_chunk_sets s ON s.id=p.chunk_set_id AND s.document_version_id=v.id
      WHERE v.status IN ('PUBLISHED','ARCHIVED') ORDER BY v.id LIMIT 100`)
			).rows;
			result.preflight.push({ name: "postgres", status: "CONNECTED_READ_ONLY_QUERIES" });
		} catch (e) {
			result.preflight.push({ name: "postgres", error: errorCode(e) });
		}
		save();
		if (!run) {
			if (
				!connected ||
				result.preflight.some(
					(p) => p.error || (p.httpStatus !== undefined && p.httpStatus !== 200)
				)
			)
				process.exitCode = 1;
			return;
		}
		if (
			!connected ||
			result.migrations?.length !== 2 ||
			!result.chatColumns?.some((c) => c.column_name === "general_rating")
		) {
			throw new Error("Database or required migration preflight failed; no chat requests sent.");
		}
		if (result.preflight.some((p) => p.httpStatus !== undefined && p.httpStatus !== 200)) {
			throw new Error("Service health preflight failed; no chat requests sent.");
		}
		let token = env.PHASE11_ACCESS_TOKEN;
		if (!token && env.PHASE11_CAMPER_PASSWORD) {
			const login = await request(`${base}/auth/login`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					identifier: "camper@ctms.local",
					password: env.PHASE11_CAMPER_PASSWORD,
				}),
			});
			token = login.httpStatus === 200 ? login.body?.accessToken : null;
			if (!token)
				throw new Error(
					`Camper login failed (${login.httpStatus || login.error}); response and credentials not saved.`
				);
		}
		if (!token)
			throw new Error(
				"Set PHASE11_CAMPER_PASSWORD for the existing camper account, or PHASE11_ACCESS_TOKEN."
			);
		const sessions = new Map();
		const failedSessions = new Set();
		const selected = process.argv.find((a) => a.startsWith("--case="))?.slice(7);
		for (const scenario of suite.cases.filter((c) => !selected || c.id === selected)) {
			if (scenario.session && failedSessions.has(scenario.session)) {
				result.cases.push({ ...scenario, execution: "BLOCKED_PREVIOUS_TURN", actualRoute: null });
				save();
				continue;
			}
			const requestId = randomUUID();
			const response = await request(`${base}/ai/chat/v2`, {
				method: "POST",
				headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
				body: JSON.stringify({
					requestId,
					question: scenario.question,
					locale: scenario.locale || "vi",
					...(sessions.has(scenario.session)
						? { conversationId: sessions.get(scenario.session) }
						: {}),
				}),
			});
			const record = {
				...scenario,
				requestId,
				...response,
				execution: response.httpStatus === null ? "TRANSPORT_FAILED" : "EXECUTED",
				actualRoute: null,
				routeVerdict: "UNVERIFIED_REQUIRES_CORRELATED_NEST_TELEMETRY",
				naturalness: "PENDING_HUMAN_REVIEW",
				providerCallCount: null,
			};
			if (record.body?.emergencyContext) record.body.emergencyContext = undefined;
			if (scenario.expectedStatuses)
				record.statusVerdict = scenario.expectedStatuses.includes(response.body?.status)
					? "MATCH"
					: "MISMATCH";
			if (scenario.session) {
				if (response.body?.conversationId && response.httpStatus === 200)
					sessions.set(scenario.session, response.body.conversationId);
				else failedSessions.add(scenario.session);
			}
			if (response.body?.answerId) {
				record.sourceResponse = await request(
					`${base}/ai/answers/${response.body.answerId}/sources`,
					{ headers: { Authorization: `Bearer ${token}` } }
				);
				record.storedGeneration =
					(
						await db.query(
							"SELECT generation,retrieved_evidence,cited_chunk_ids FROM ai_answers WHERE request_id=$1 AND id=$2",
							[requestId, response.body.answerId]
						)
					).rows[0] || null;
			}
			result.cases.push(record);
			save();
			console.log(
				`${scenario.id}: HTTP ${response.httpStatus || response.error} ${response.body?.status || ""}, ${response.latencyMs}ms; route pending telemetry`
			);
			// <= 2 ordinary cold survival turns/minute; shared quota remains enforced by the real service.
			// No load or retry amplification. Each timer is less than 60 seconds.
			await sleep(35000);
		}
		const httpCases = result.cases.filter((c) => c.execution === "EXECUTED");
		const latency = httpCases.map((c) => c.latencyMs).sort((a, b) => a - b);
		const percentile = (p) => (latency.length ? latency[Math.ceil(latency.length * p) - 1] : null);
		result.metrics = {
			executedHttpCases: httpCases.length,
			transportFailures: result.cases.filter((c) => c.execution === "TRANSPORT_FAILED").length,
			httpErrorCount: httpCases.filter((c) => c.httpStatus >= 400).length,
			statusCounts: httpCases.reduce((counts, c) => {
				const key = c.body?.status || `HTTP_${c.httpStatus}`;
				counts[key] = (counts[key] || 0) + 1;
				return counts;
			}, {}),
			p50HttpMs: percentile(0.5),
			p95HttpMs: percentile(0.95),
			routingAccuracy: null,
			fullFlutterE2ePassRate: null,
		};
	} finally {
		if (connected) await db.end();
	}
}
main()
	.catch((e) => {
		result.failure = e.message;
		process.exitCode = 1;
	})
	.finally(() => {
		result.finishedAt = new Date().toISOString();
		save();
		console.log(`Evidence: ${path.relative(root, path.join(dir, "results.json"))}`);
	});
