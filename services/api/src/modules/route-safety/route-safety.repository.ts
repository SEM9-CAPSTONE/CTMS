import { Injectable } from "@nestjs/common";
// biome-ignore lint/style/useImportType: Nest injection metadata
import { DataSource, type EntityManager } from "typeorm";
import type { GeoLineString } from "../trekking-routes/entities/trekking-route.entity";
import {
	LATEST_REVIEW_AUDIT_JOIN,
	ROUTE_REVIEW_OUTCOME_EXPRESSION,
} from "../trekking-routes/repositories/trekking-routes.repository";
import type { VerifiedZonesQueryDto } from "./dto/verified-zones-query.dto";
import { SAFETY_FEATURE_LIMIT } from "./route-safety.policy";
import type { SafetyCandidate } from "./route-safety.types";
import {
	VERIFIED_DANGER_ZONES_CTE,
	VERIFIED_DANGER_ZONE_COLUMNS,
} from "./verified-danger-zones.sql";

const routeGeography = "ST_SetSRID(ST_GeomFromGeoJSON($1),4326)::geography";
const candidateGeography = "ST_SetSRID(ST_GeomFromGeoJSON((v->'geometry')::text),4326)::geography";
const nearRoute = (geometry: string, meters: string) => `ST_DWithin(${geometry},r.geom,${meters})`;

/** Uses the same WGS84 geography, meter threshold and boundary rule as Route Safety. */
export async function matchLiveRouteWarnings(
	manager: EntityManager,
	geometry: GeoLineString,
	proximity: number,
	candidates: SafetyCandidate[]
): Promise<Array<{ index: number; intersects: boolean; distanceMeters: number | null }>> {
	if (!candidates.length) return [];
	return manager.query(
		`WITH route AS (SELECT ${routeGeography} AS geom),
		 candidates AS (
		  SELECT ordinality::int-1 AS index,${candidateGeography} AS geom
		  FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS points(v,ordinality)
		 ), checked AS (
		  SELECT c.index,c.geom,ST_IsValid(c.geom::geometry) AS valid FROM candidates c
		 )
		 SELECT c.index,CASE WHEN c.valid THEN ST_Intersects(c.geom,r.geom) ELSE false END AS intersects,
		  CASE WHEN c.valid THEN ST_Distance(c.geom,r.geom) END AS "distanceMeters"
		 FROM checked c CROSS JOIN route r WHERE CASE WHEN c.valid THEN ${nearRoute("c.geom", "$3")} ELSE true END
		 ORDER BY c.index`,
		[
			JSON.stringify(geometry),
			JSON.stringify(candidates.map(({ geometry }) => ({ geometry }))),
			proximity,
		]
	);
}

@Injectable()
export class RouteSafetyRepository {
	constructor(private readonly db: DataSource) {}

	async findOwner(routeId: string): Promise<string | null> {
		const rows: Array<{ hostId: string }> = await this.db.query(
			`SELECT host_id AS "hostId" FROM trekking_routes WHERE id = $1`,
			[routeId]
		);
		return rows[0]?.hostId ?? null;
	}

	async findRouteForReview(
		routeId: string
	): Promise<{ hostId: string; geometry: GeoLineString } | null> {
		const rows: Array<{ hostId: string; geometry: GeoLineString }> = await this.db.query(
			`SELECT route.host_id AS "hostId", ST_AsGeoJSON(route.route_geom::geometry)::json AS geometry
			FROM trekking_routes route
			${LATEST_REVIEW_AUDIT_JOIN}
			WHERE route.id = $1 AND (${ROUTE_REVIEW_OUTCOME_EXPRESSION}) IS NOT NULL`,
			[routeId]
		);
		return rows[0] ?? null;
	}

	async candidates(
		hostId: string,
		routeId: string | undefined,
		geometry: GeoLineString,
		proximity: number,
		live: SafetyCandidate[] = [],
		excludeStoredCurrent = false,
		review = false
	): Promise<SafetyCandidate[]> {
		// Saved zones may inform another route owned by this Host; incidents retain their Trip scope.
		// Geographies and the matching GiST indexes keep distance thresholds in meters.
		return this.db.query(
			`
		WITH ${VERIFIED_DANGER_ZONES_CTE}, route AS (SELECT ${routeGeography} AS geom),
		live_records AS (
		 SELECT v, ${candidateGeography} AS geom
		 FROM jsonb_array_elements($6::jsonb) AS v
		),
		candidates AS (
		 SELECT 'external:' || s.id AS id, s.source_type AS "sourceType", s.source,
		 s.source_reference AS "sourceReference", s.hazard_type AS "hazardType", s.severity, NULL::text AS "routeName",
		 s.geom, s.geometry_role AS "geometryRole", s.description,
		 s.observed_at AS "observedAt", s.issued_at AS "issuedAt", s.fetched_at AS "fetchedAt",
		 s.valid_from AS "validFrom", s.valid_until AS "validUntil", s.updated_at AS "updatedAt",
		 s.lifecycle_status AS "lifecycleStatus", s.verification_status AS "verificationStatus",
		 s.accuracy_meters AS "accuracyMeters", NULL::float8 AS "radiusMeters", NULL::jsonb AS "labelPoint"
		 FROM external_safety_features s CROSS JOIN route r
		 WHERE (NOT $7::boolean OR s.source_type <> 'OFFICIAL_CURRENT')
		 AND ST_DWithin(s.geom,r.geom,$4)
		 UNION ALL
		 SELECT s.v->>'id', s.v->>'sourceType', s.v->>'source', s.v->>'sourceReference',
		 s.v->>'hazardType', s.v->>'severity', NULL::text, s.geom, s.v->>'geometryRole', s.v->>'description',
		 (s.v->>'observedAt')::timestamptz, (s.v->>'issuedAt')::timestamptz,
		 (s.v->>'fetchedAt')::timestamptz, (s.v->>'validFrom')::timestamptz,
		 (s.v->>'validUntil')::timestamptz, (s.v->>'updatedAt')::timestamptz,
		 s.v->>'lifecycleStatus', s.v->>'verificationStatus', NULL::float8, NULL::float8, NULL::jsonb
		 FROM live_records s CROSS JOIN route r
		 WHERE ${nearRoute("s.geom", "$4")}
		 UNION ALL
		 SELECT 'host:' || z.id, 'HOST_DEFINED', 'CTMS', z.id::text, 'host_defined',
		 upper(z.severity::text), t.name, z.geom, 'host_defined_area', z.description,
		 z.created_at, NULL, NULL, NULL, NULL, z.updated_at,
		 'ACTIVE', 'UNVERIFIED', NULL::float8, z.radius_m, NULL::jsonb
		 FROM route_danger_zones z JOIN trekking_routes t ON t.id=z.route_id CROSS JOIN route r
		 WHERE t.host_id=$2 AND (NOT $8::boolean OR z.route_id=$3)
		 AND NOT EXISTS(SELECT 1 FROM verified_zones v WHERE v.id=z.id) AND
		 ((GeometryType(z.geom::geometry)='POINT' AND ST_DWithin(z.geom,r.geom,$4+COALESCE(z.radius_m,0)))
		 OR (GeometryType(z.geom::geometry)<>'POINT' AND ST_DWithin(z.geom,r.geom,$4)))
		 UNION ALL
		 SELECT ${VERIFIED_DANGER_ZONE_COLUMNS} FROM verified_zones v CROSS JOIN route r
		 WHERE ST_DWithin(v.geom,r.geom,$4+COALESCE(v.radius_m,0))
		 UNION ALL
		 SELECT 'incident:' || i.id, 'FIELD_OBSERVATION', 'CTMS', i.id::text, i.category::text,
		 CASE WHEN i.severity::text='critical' THEN 'VERY_HIGH' ELSE upper(i.severity::text) END, NULL::text,
		 i.location, 'field_observation', i.description, i.occurred_at, NULL, i.received_at,
		 NULL, NULL, i.received_at,
		 CASE WHEN i.status::text IN ('resolved','closed') THEN 'RESOLVED' ELSE 'ACTIVE' END,
		 'UNVERIFIED', i.location_accuracy_meters, NULL::float8, NULL::jsonb
		 FROM trip_incidents i JOIN trips t ON t.id=i.trip_id CROSS JOIN route r
		 WHERE NOT $8::boolean AND t.host_id=$2 AND ($3::uuid IS NULL OR t.route_id=$3)
		 AND i.location IS NOT NULL AND ST_DWithin(i.location,r.geom,$4)
		)
		SELECT c.id,c."sourceType",c.source,c."sourceReference",c."hazardType",c.severity,c."routeName",
		 ST_AsGeoJSON(c.geom::geometry)::json AS geometry,c."geometryRole",c.description,
		 c."observedAt",c."issuedAt",c."fetchedAt",c."validFrom",c."validUntil",c."updatedAt",
		 c."lifecycleStatus",c."verificationStatus",c."accuracyMeters",c."radiusMeters",c."labelPoint",
		 ST_Distance(c.geom,r.geom) AS "distanceMeters",ST_Intersects(c.geom,r.geom) AS intersects
		FROM candidates c CROSS JOIN route r
		WHERE c."sourceType" <> 'RESOURCE' OR (
		 GeometryType(c.geom::geometry) IN ('POINT', 'LINESTRING')
		 AND c."hazardType" NOT IN ('water_water', 'water_surface', 'water_lake', 'water_reservoir')
		)
		ORDER BY ST_Distance(c.geom,r.geom), c.id LIMIT $5
		`,
			[
				JSON.stringify(geometry),
				hostId,
				routeId ?? null,
				proximity,
				SAFETY_FEATURE_LIMIT + 1,
				JSON.stringify(live),
				excludeStoredCurrent,
				review,
			]
		);
	}

	/** Public safety facts only: no Route owner, review reason, evidence or member data. */
	async verifiedZones(bounds: VerifiedZonesQueryDto): Promise<SafetyCandidate[]> {
		return this.db.query(
			`WITH ${VERIFIED_DANGER_ZONES_CTE}, viewport AS (
			 SELECT ST_MakeEnvelope($1,$2,$3,$4,4326) AS geom
			), candidates AS (
			 SELECT ${VERIFIED_DANGER_ZONE_COLUMNS} FROM verified_zones v CROSS JOIN viewport b
			 WHERE ST_Intersects(v.geom::geometry,b.geom)
			) SELECT id,"sourceType",source,"sourceReference","hazardType",severity,"routeName",
			 ST_AsGeoJSON(geom::geometry)::jsonb AS geometry,"geometryRole",description,"observedAt","issuedAt",
			 "fetchedAt","validFrom","validUntil","updatedAt","lifecycleStatus","verificationStatus",
			 "accuracyMeters","radiusMeters","labelPoint",0::float8 AS "distanceMeters",false AS intersects
			 FROM candidates ORDER BY "issuedAt" DESC,id LIMIT $5`,
			[bounds.west, bounds.south, bounds.east, bounds.north, SAFETY_FEATURE_LIMIT + 1]
		);
	}
}
