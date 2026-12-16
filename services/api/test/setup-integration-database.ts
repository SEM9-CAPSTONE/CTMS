import { Client } from "pg";

const DEFAULT_TEST_DATABASE_URL = "postgresql://ctms:ctms@127.0.0.1:5432/ctms_test";

function quoteIdentifier(value: string): string {
	return `"${value.replace(/"/g, '""')}"`;
}

export default async function setupIntegrationDatabase(): Promise<void> {
	const databaseUrl = process.env.TEST_DATABASE_URL ?? DEFAULT_TEST_DATABASE_URL;
	const url = new URL(databaseUrl);
	const databaseName = url.pathname.replace(/^\//, "");

	if (!databaseName.endsWith("_test")) {
		throw new Error(
			`Refusing to prepare integration database "${databaseName}". Use a database name ending with "_test".`
		);
	}

	const maintenanceUrl = new URL(databaseUrl);
	maintenanceUrl.pathname = "/postgres";

	const client = new Client({ connectionString: maintenanceUrl.toString() });
	let stage = "connect";
	try {
		await client.connect();
		stage = "lookup";
		const existing = await client.query<{ datname: string }>(
			"SELECT datname FROM pg_database WHERE datname = $1",
			[databaseName]
		);

		if (existing.rowCount === 0) {
			stage = "create";
			await client.query(`CREATE DATABASE ${quoteIdentifier(databaseName)}`);
		}
	} catch (error) {
		if (!databaseName.startsWith("ctms_p11_")) throw error;
		const errors = error instanceof AggregateError ? error.errors : [error];
		const codes = errors.map((entry) => {
			const code = (entry as { code?: string } | null)?.code;
			return code && /^[A-Z0-9_]+$/.test(code) ? code : "UNKNOWN";
		});
		throw new Error(`Phase 1.1 PostgreSQL ${stage} failed (${codes.join(", ")})`);
	} finally {
		await client.end();
	}
}
