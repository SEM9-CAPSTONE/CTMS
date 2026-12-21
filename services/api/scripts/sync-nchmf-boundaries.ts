import "dotenv/config";
import { ConfigService } from "@nestjs/config";
import { NchmfBoundaryCacheService } from "../src/modules/route-safety/nchmf-boundary-cache.service";
import { NchmfSafetyService, nchmfFailure } from "../src/modules/route-safety/nchmf-safety.service";
import db from "../src/shared/database/data-source";

let stage = "DATABASE_INITIALIZE";
async function main() {
	await db.initialize();
	try {
		stage = "CATALOG_SYNC";
		const service = new NchmfSafetyService(new ConfigService(), new NchmfBoundaryCacheService(db));
		const result = await service.syncBoundaryCatalog();
		process.stdout.write(`${JSON.stringify(result)}\n`);
	} finally {
		await db.destroy();
	}
}

main().catch((error: unknown) => {
	process.stderr.write(
		`NCHMF catalog sync incomplete; stage=${stage} reason=${nchmfFailure(error)}; previously synchronized boundaries remain available within the freshness limit.\n`
	);
	process.exitCode = 1;
});
