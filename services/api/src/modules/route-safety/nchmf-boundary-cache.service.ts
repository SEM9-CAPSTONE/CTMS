import { createHash } from "node:crypto";
import { Injectable } from "@nestjs/common";
// biome-ignore lint/style/useImportType: Nest injection metadata
import { DataSource } from "typeorm";
import { objectRecord } from "./nchmf-http";
import { NCHMF } from "./nchmf-safety.policy";
import { nchmfCommuneId } from "./nchmf-warning";
import type { SafetyGeometry } from "./route-safety.types";
import { isSafetyGeometry } from "./safety-input";

export const NCHMF_BOUNDARY_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export interface CommuneBoundary {
	id: number;
	geometry: Extract<SafetyGeometry, { type: "Polygon" | "MultiPolygon" }>;
}

export function boundaryProviderKey(warningsUrl: URL, boundariesUrl: URL): string {
	return createHash("sha256")
		.update(
			JSON.stringify([
				"nchmf-commune-v1",
				warningsUrl.href,
				boundariesUrl.href,
				NCHMF.boundaryLayer,
			])
		)
		.digest("hex");
}

export function parseCommuneBoundary(raw: unknown): CommuneBoundary | undefined {
	try {
		const feature = objectRecord(raw);
		const id = nchmfCommuneId(objectRecord(feature.properties).gid);
		const geometry = feature.geometry;
		if (
			!id ||
			!isSafetyGeometry(geometry) ||
			(geometry.type !== "Polygon" && geometry.type !== "MultiPolygon")
		)
			return;
		return { id, geometry };
	} catch {
		return undefined;
	}
}

@Injectable()
export class NchmfBoundaryCacheService {
	constructor(private readonly db: DataSource) {}

	async store(
		providerKey: string,
		boundaries: CommuneBoundary[],
		synchronizedAt: string
	): Promise<number> {
		// Reject duplicate identities instead of selecting one arbitrary polygon.
		const counts = new Map<number, number>();
		for (const b of boundaries) counts.set(b.id, (counts.get(b.id) ?? 0) + 1);
		const unique = boundaries.filter((b) => counts.get(b.id) === 1);
		if (!unique.length) return 0;
		const rows: Array<{ commune_id: string }> = await this.db.query(
			`WITH input AS (
			 SELECT id, ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON(geometry::text),4326)) AS geom
			 FROM jsonb_to_recordset($2::jsonb) AS x(id bigint,geometry jsonb)
			), valid AS (
			 SELECT * FROM input WHERE NOT ST_IsEmpty(geom) AND ST_IsValid(geom)
			)
			INSERT INTO nchmf_commune_boundaries(provider_key,commune_id,geom,geometry_revision,synchronized_at)
			SELECT $1,id,geom,md5(ST_AsEWKB(geom)),$3::timestamptz FROM valid
			ON CONFLICT(provider_key,commune_id) DO UPDATE SET geom=EXCLUDED.geom,
			geometry_revision=EXCLUDED.geometry_revision,synchronized_at=EXCLUDED.synchronized_at
			WHERE nchmf_commune_boundaries.synchronized_at <= EXCLUDED.synchronized_at
			RETURNING commune_id`,
			[providerKey, JSON.stringify(unique), synchronizedAt]
		);
		return rows.length;
	}

	async nearby(
		providerKey: string,
		ids: number[],
		bbox: number[],
		now: number
	): Promise<CommuneBoundary[]> {
		if (!ids.length) return [];
		const rows: Array<{ id: unknown; geometry: unknown }> = await this.db.query(
			`SELECT commune_id AS id,ST_AsGeoJSON(geom,9)::jsonb AS geometry
			 FROM nchmf_commune_boundaries
			 WHERE provider_key=$1 AND commune_id=ANY($2::bigint[])
			 AND synchronized_at >= $3::timestamptz AND synchronized_at <= $4::timestamptz
			 AND geom && ST_MakeEnvelope($5,$6,$7,$8,4326)
			 ORDER BY commune_id LIMIT $9`,
			[
				providerKey,
				ids,
				new Date(now - NCHMF_BOUNDARY_MAX_AGE_MS).toISOString(),
				new Date(now).toISOString(),
				...bbox,
				NCHMF.maxBoundaries,
			]
		);
		return rows.flatMap((row) => {
			const boundary = parseCommuneBoundary({
				properties: { gid: row.id },
				geometry: row.geometry,
			});
			return boundary ? [boundary] : [];
		});
	}
}
