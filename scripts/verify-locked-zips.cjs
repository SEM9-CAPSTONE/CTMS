// Run from repository root with the same storage root as the local API.
const { Client } = require(
	require.resolve("pg", { paths: [require("node:path").resolve("services/api")] })
);
const { createReadStream } = require("node:fs");
const { realpath } = require("node:fs/promises");
const { resolve, dirname } = require("node:path");
const { createHash } = require("node:crypto");
async function main() {
	const url = new URL(process.env.DATABASE_URL);
	if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || url.search)
		throw Error("LOCAL_DATABASE_REQUIRED");
	const db = new Client({ connectionString: url.href, connectionTimeoutMillis: 3000 });
	try {
		await db.connect();
		await db.query("BEGIN READ ONLY");
		const { rows } = await db.query(
			`SELECT DISTINCT p.artifact_key,p.sha256,p.size_bytes FROM offline_package_departures d JOIN offline_packages p ON p.id=d.package_id AND p.trip_id=d.trip_id WHERE d.locked_at IS NOT NULL ORDER BY p.artifact_key`
		);
		if (!rows.length) throw Error("NO_LOCKED_PACKAGES");
		const root = await realpath(
			resolve(
				"services/api",
				process.env.OFFLINE_PACKAGE_STORAGE_ROOT || ".private-offline-packages"
			)
		).catch((e) => {
			if (e.code === "ENOENT") throw Error("STORAGE_ROOT_MISSING");
			throw e;
		});
		const snapshot = createHash("sha256");
		for (const row of rows) {
			if (!/^[a-f0-9]{64}$/.test(row.sha256) || row.artifact_key !== row.sha256 + ".zip")
				throw Error("Invalid key");
			const file = await realpath(resolve(root, row.artifact_key));
			if (dirname(file) !== root) throw Error("Invalid path");
			const hash = createHash("sha256");
			let size = 0;
			for await (const bytes of createReadStream(file)) {
				hash.update(bytes);
				size += bytes.length;
			}
			if (hash.digest("hex") !== row.sha256 || size !== Number(row.size_bytes)) {
				console.error("FAIL checksum or size");
				process.exitCode = 1;
				return;
			}
			snapshot.update(row.sha256);
		}
		console.log(
			JSON.stringify({ result: "PASS", artifacts: rows.length, snapshot: snapshot.digest("hex") })
		);
	} finally {
		await db.end();
	}
}
main().catch((e) => {
	const known = ["LOCAL_DATABASE_REQUIRED", "NO_LOCKED_PACKAGES", "STORAGE_ROOT_MISSING", "Invalid key", "Invalid path"];
	console.error("BLOCKED", known.includes(e.message) ? e.message : e.code === "ENOENT" ? "LOCKED_ZIP_MISSING" : e.code || "UNKNOWN");
	process.exitCode = 2;
});
