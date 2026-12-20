import type { MigrationInterface, QueryRunner } from "typeorm";

export class SpatialIncidentResolution1800800000000 implements MigrationInterface {
	async up(runner: QueryRunner) {
		// Append-only access notices: do not rewrite previously signed records.
		await runner.query(`ALTER TABLE route_access_decisions
          ADD COLUMN spatial_precision text CHECK (spatial_precision IN ('VERIFIED_POINT','VERIFIED_SEGMENT','VERIFIED_AREA','APPROXIMATE_AREA','UNRESOLVED')),
          ADD COLUMN spatial_reference_url text`);
	}
	async down(runner: QueryRunner) {
		await runner.query(
			"ALTER TABLE route_access_decisions DROP COLUMN spatial_reference_url, DROP COLUMN spatial_precision"
		);
	}
}
