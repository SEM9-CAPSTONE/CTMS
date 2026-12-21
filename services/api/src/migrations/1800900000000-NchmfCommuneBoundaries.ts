import type { MigrationInterface, QueryRunner } from "typeorm";

export class NchmfCommuneBoundaries1800900000000 implements MigrationInterface {
	async up(runner: QueryRunner) {
		await runner.query(`CREATE TABLE nchmf_commune_boundaries (
			provider_key text NOT NULL,
			commune_id bigint NOT NULL CHECK (commune_id > 0),
			geom geometry(MultiPolygon,4326) NOT NULL,
			geometry_revision text NOT NULL,
			synchronized_at timestamptz NOT NULL,
			PRIMARY KEY (provider_key, commune_id),
			CHECK (NOT ST_IsEmpty(geom) AND ST_IsValid(geom))
		)`);
		await runner.query(
			"CREATE INDEX nchmf_commune_boundaries_geom_idx ON nchmf_commune_boundaries USING GIST (geom)"
		);
	}
	async down(runner: QueryRunner) {
		await runner.query("DROP TABLE nchmf_commune_boundaries");
	}
}
