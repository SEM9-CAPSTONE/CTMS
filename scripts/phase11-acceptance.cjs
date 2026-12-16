// Run with node --env-file=.env scripts/phase11-acceptance.cjs
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const source = new URL(process.env.DATABASE_URL);
if (
	!["127.0.0.1", "localhost"].includes(source.hostname) ||
	source.search ||
	!["postgresql:", "postgres:"].includes(source.protocol)
) {
	throw new Error("Local PostgreSQL without connection overrides required");
}
// Match the integration suite's IPv4 loopback without changing the application environment.
source.hostname = "127.0.0.1";
const target = new URL(source);
target.pathname = "/ctms_p11_" + Date.now() + "_test";
async function run() {
	const { Client } = require(
		require.resolve("pg", { paths: [path.join(__dirname, "../services/api")] })
	);
	const maintenance = new URL(target);
	maintenance.pathname = "/postgres";
	for (const [stage, url] of [
		["maintenance", maintenance],
		["source", source],
	]) {
		const client = new Client({
			connectionString: url.href,
			connectionTimeoutMillis: 4000,
			options: "-c default_transaction_read_only=on",
		});
		try {
			await client.connect();
			const {
				rows: [row],
			} = await client.query(
				"SELECT rolcreatedb OR rolsuper AS allowed FROM pg_roles WHERE rolname=current_user"
			);
			if (stage === "maintenance" && !row?.allowed) {
				console.error("Database role lacks CREATEDB for the isolated test database.");
				process.exitCode = 1;
				return;
			}
		} catch (error) {
			const codes = (error.errors?.length ? error.errors : [error]).map((e) =>
				/^[A-Z0-9_]+$/.test(e.code || "") ? e.code : "CONNECT_FAILED"
			);
			console.error("PostgreSQL", stage, url.hostname, url.port || 5432, codes.join(", "));
			if (codes.includes("ECONNREFUSED"))
				console.error("Check Docker Desktop and run: docker compose ps postgres");
			if (codes.includes("28P01")) console.error("PostgreSQL rejected the configured credentials.");
			process.exitCode = 1;
			return;
		} finally {
			await client.end();
		}
	}
	console.log("Preflight passed. Target database", target.pathname.slice(1));
	const result = spawnSync(
		process.execPath,
		[
			"node_modules/jest/bin/jest.js",
			"--config",
			"./test/jest-integration.json",
			"--runInBand",
			...(process.argv.includes("--browser-only")
				? ["--detectOpenHandles", "--testNamePattern=real browser isolated handoff"]
				: []),
			...(process.argv.includes("--eligibility-only")
				? ["--detectOpenHandles", "--testNamePattern=Phase 1.2 evidence"]
				: []),
			...(process.argv.includes("--closure-only")
				? ["--detectOpenHandles", "--testNamePattern=serializes closure"]
				: []),
			"phase11.integration-spec",
		],
		{
			cwd: path.join(__dirname, "../services/api"),
			stdio: "inherit",
			env: {
				...process.env,
				NODE_ENV: "test",
				CTMS_BROWSER_CHECK: process.argv.includes("--browser-only") ? "1" : "0",
				P11_SOURCE_URL: source.href,
				TEST_DATABASE_URL: target.href,
				DATABASE_URL: target.href,
			},
		}
	);
	process.exitCode = result.status ?? 1;
}
run().catch(() => {
	console.error("Phase 1.1 runner initialization failed.");
	process.exitCode = 1;
});
