import type { MigrationInterface, QueryRunner } from "typeorm";
export class RouteEvidence1800500000000 implements MigrationInterface {
	async up(q: QueryRunner) {
		await q.query(`CREATE TABLE route_evidence_assertions (
 revision bigint generated always as identity primary key,
 route_id uuid not null references trekking_routes(id),
 geometry_hash varchar(64) not null check(geometry_hash ~ '^[0-9a-f]{64}$'),
 first_edge int not null check(first_edge>=1),
 last_edge int not null check(last_edge between first_edge and 9999),
 kind text not null check(kind in ('NETWORK','FIELD','SURVEY','TERRAIN','CROSSING','COMMERCIAL_ACCESS','PERMIT','IMPASSABLE')),
 source_type text not null, source_ref text not null check(btrim(source_ref)<>''),
 permission_ref text not null check(btrim(permission_ref)<>''),
 method text not null, limitations text, observed_at timestamptz, published_at timestamptz,
 activity text not null, host_id uuid references users(id),
 requirement bigint references route_access_decisions(revision),
 valid_from timestamptz not null, valid_until timestamptz not null check(valid_until>valid_from),
 verified_at timestamptz, revoked_at timestamptz,
 supersedes bigint unique references route_evidence_assertions(revision),
 check(kind<>'PERMIT' or (host_id is not null and requirement is not null))
 );
 CREATE INDEX route_evidence_lookup ON route_evidence_assertions(route_id,geometry_hash) WHERE revoked_at IS NULL;`);
	}
	async down(q: QueryRunner) {
		await q.query("DROP TABLE route_evidence_assertions");
	}
}
