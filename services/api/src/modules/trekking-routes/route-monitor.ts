import { Inject, Injectable, Logger } from "@nestjs/common";
import { DataSource } from "typeorm";
import { digest } from "../route-safety/eligibility";
import {
	discoveryEnabled,
	refreshBoundRoute,
	resumeIncidentInvestigations,
} from "../route-safety/incident-discovery";
import { type NoticePolicy, collectNotices } from "../route-safety/official-access";
import { RouteSafetyService } from "../route-safety/route-safety.service";
import type { GeoLineString } from "./entities/trekking-route.entity";
import { surveyMatch } from "./survey-catalog";
import { graph, matchNetwork, sharedTrailNetwork } from "./trail-network";

@Injectable()
export class RouteMonitor {
	private timer?: NodeJS.Timeout;
	private running = false;
	private logger = new Logger(RouteMonitor.name);
	private network = sharedTrailNetwork;
	constructor(
		@Inject(DataSource) private db: DataSource,
		@Inject(RouteSafetyService) private safety: RouteSafetyService
	) {}
	onModuleInit() {
		if (
			(process.env.ROUTE_MONITOR_ENABLED !== "true" && !discoveryEnabled()) ||
			process.env.NODE_ENV === "test"
		)
			return;
		this.timer = setInterval(() => void this.tick(), 60000);
		this.timer.unref();
	}
	onModuleDestroy() {
		clearInterval(this.timer);
	}
	async tick() {
		if (this.running) return;
		this.running = true;
		try {
			if (discoveryEnabled())
				await resumeIncidentInvestigations(this.db).catch(() =>
					this.logger.warn("Incident investigations unavailable")
				);
			if (process.env.ROUTE_MONITOR_ENABLED !== "true") return;
			const jobs = await this.db.query(`WITH chosen AS (
 SELECT r.id,r.host_id,ST_AsGeoJSON(r.route_geom::geometry)::json AS line, r.name
 FROM trekking_routes r LEFT JOIN route_monitor_state s ON s.route_id=r.id
 WHERE r.status IN ('active','pending_approval','draft') AND r.route_geom IS NOT NULL AND
 (s.route_id IS NULL OR s.next_check<=now() OR (s.updated_at<r.updated_at AND s.updated_at<now()-interval '1 minute'))
 ORDER BY EXISTS(SELECT 1 FROM trips t WHERE t.route_id=r.id AND t.status='ongoing') DESC, EXISTS(SELECT 1 FROM trips t WHERE t.route_id=r.id AND t.status='published' AND t.starts_at BETWEEN now() AND now()+interval '7 days') DESC,r.status='active' DESC,s.next_check NULLS FIRST LIMIT 1 FOR UPDATE OF r SKIP LOCKED),
 claim AS (INSERT INTO route_monitor_state(route_id,updated_at,next_check) SELECT id,now(),now()+interval '15 minutes' FROM chosen ON CONFLICT(route_id) DO UPDATE SET updated_at=now(),next_check=excluded.next_check RETURNING route_id)
 SELECT chosen.* FROM chosen JOIN claim ON route_id=id`);
			for (const r of jobs) {
				const line: GeoLineString = r.line;
				const hash = digest(line.coordinates);
				try {
					const match = await surveyMatch(line);
					if (match) {
						const e = match.evidence;
						await this.db.query(
							`INSERT INTO route_evidence_assertions(route_id,geometry_hash,first_edge,last_edge,kind,source_type,source_ref,permission_ref,method,activity,observed_at,valid_from,valid_until,verified_at)
 SELECT id,$2,1,$3,'SURVEY','CATALOG',$4,$5,'SURVEY_VALIDATED','COMMERCIAL_TREKKING',$6,$6,$7,now() FROM trekking_routes WHERE id=$1 AND ST_AsGeoJSON(route_geom::geometry)::jsonb=$8::jsonb AND $7::timestamptz>now() AND NOT EXISTS(SELECT FROM route_evidence_assertions WHERE route_id=$1 AND geometry_hash=$2 AND kind='SURVEY' AND source_ref=$4)`,
							[
								r.id,
								hash,
								e.last,
								`${e.ref} ${e.revision}`,
								`${match.permission} ${match.review}`,
								new Date(e.validFrom),
								new Date(e.validUntil),
								JSON.stringify(line),
							]
						);
					}
				} catch {
					this.logger.warn("Survey catalog unavailable or invalid");
				}
				const permission = process.env.ROUTE_OSM_REUSE_POLICY?.trim();
				if (permission && line.coordinates.length >= 2)
					try {
						const center = line.coordinates[Math.floor(line.coordinates.length / 2)];
						const elements = await this.network.read(center);
						const ways = matchNetwork(graph(elements, r.name, center), line);
						if (ways)
							await this.db.query(
								`INSERT INTO route_evidence_assertions(route_id,geometry_hash,first_edge,last_edge,kind,source_type,source_ref,permission_ref,method,activity,observed_at,valid_from,valid_until,verified_at)
 SELECT id,$2,1,$3,'NETWORK','OSM',$4,$5,'NETWORK_VALIDATED','COMMERCIAL_TREKKING',$6,now(),$6::timestamptz+interval '24 hours',now()
 FROM trekking_routes WHERE id=$1 AND ST_AsGeoJSON(route_geom::geometry)::jsonb=$7::jsonb AND $6::timestamptz+interval '24 hours'>now()
 AND NOT EXISTS(SELECT 1 FROM route_evidence_assertions WHERE route_id=$1 AND geometry_hash=$2 AND kind='NETWORK' AND source_ref=$4 AND valid_until>now()+interval '2 hours' AND revoked_at IS NULL)`,
								[
									r.id,
									hash,
									line.coordinates.length - 1,
									`OSM ways ${ways.join(",")}`,
									permission,
									new Date(elements.stamp),
									JSON.stringify(line),
								]
							);
					} catch {
						this.logger.warn("Network evidence unavailable");
					}
				const policies: NoticePolicy[] = JSON.parse(process.env.ROUTE_ACCESS_POLICIES || "[]");
				for (const p of policies.filter((x) => x.feedUrl)) {
					const [due] = await this.db.query(
						`INSERT INTO route_feed_checks(source,next_check) SELECT $1,now()+interval '1 hour' WHERE ST_Intersects(ST_GeomFromGeoJSON($2::text)::geography,ST_GeomFromGeoJSON($3::text)::geography)
 ON CONFLICT(source) DO UPDATE SET next_check=excluded.next_check WHERE route_feed_checks.next_check<=now() RETURNING source`,
						[digest([p.feedUrl, p.scopeName]), JSON.stringify(p.boundary), JSON.stringify(line)]
					);
					if (due)
						try {
							await collectNotices(this.db, p);
						} catch {
							this.logger.warn("Official feed unavailable or invalid");
						}
				}
				if (discoveryEnabled()) {
					try {
						await this.db.query("DELETE FROM route_incident_selections WHERE expires_at<=now()");
						await refreshBoundRoute(this.db, r.id, line);
					} catch {
						this.logger.warn("Incident discovery refresh incomplete");
					}
				}
				const result = await this.safety.analyze(r.host_id, { routeId: r.id, geometry: line });
				const risk =
					result.eligibility?.findings.filter((f) =>
						[
							"HAZARD",
							"BLOCKED",
							"IMPASSABLE",
							"HOLD",
							"RESTRICTED",
							"PERMIT_REQUIRED",
							"EVIDENCE_INVALID",
							"NOTICE",
							"PERMIT_GATE_HELD",
							"INCIDENT_UNVERIFIED",
							"COMMERCIAL_DISCOVERY_HOLD",
							"COMMERCIAL_CONFIRMED",
						].includes(f.code)
					) ?? [];
				const trips = await this.db.query(
					`SELECT t.id,d.revision,d.effect,CASE WHEN a.payload::jsonb->>'claim'='PERMIT' THEN EXISTS(
SELECT 1 FROM route_evidence_assertions e WHERE e.kind='PERMIT' AND e.route_id=t.route_id AND e.host_id=$2 AND e.geometry_hash=$3 AND e.activity='COMMERCIAL_TREKKING' AND e.method='OFFICIAL_SIGNED' AND e.requirement=d.revision AND e.first_edge=1 AND e.last_edge=ST_NPoints(r.route_geom::geometry)-1 AND e.verified_at<=now() AND e.revoked_at IS NULL AND e.valid_from<=t.starts_at AND e.valid_until>t.ends_at AND NOT EXISTS(SELECT FROM route_evidence_assertions n WHERE n.supersedes=e.revision AND n.verified_at<=now() AND n.valid_from<=t.ends_at)) END AS permit_covers_dates
FROM trips t JOIN trekking_routes r ON t.route_id=r.id CROSS JOIN LATERAL (SELECT * FROM ctms_route_access(r.route_geom,t.starts_at,t.ends_at) UNION ALL SELECT * FROM ctms_trip_commercial_access(r.route_geom,t.starts_at,t.ends_at)) d JOIN route_access_decisions a ON a.revision=d.revision
WHERE t.route_id=$1 AND t.status IN ('published','pending_approval') AND t.starts_at>now() ORDER BY t.id,d.revision`,
					[r.id, r.host_id, hash]
				);
				const hasAlert = !!(risk.length || trips.length);
				const revision = digest([hash, risk, trips, result.incident]);
				await this.db.transaction(async (tx) => {
					const [state] = await tx.query(
						"SELECT revision,has_alert FROM route_monitor_state WHERE route_id=$1 FOR UPDATE",
						[r.id]
					);
					if (!state) return;
					if (state.revision !== revision && (hasAlert || state.has_alert))
						await tx.query(
							`INSERT INTO in_app_notifications(recipient_id,trekking_route_id,event_type,source_key,occurred_at)
 SELECT u.id,r.id,'trekking_route.access_changed',$2,now() FROM trekking_routes r JOIN users u ON u.id=r.host_id OR u.role='admin'
 WHERE r.id=$1 AND u.status='active' AND r.status IN ('active','pending_approval') AND ST_AsGeoJSON(r.route_geom::geometry)::jsonb=$3::jsonb ON CONFLICT(source_key,recipient_id) DO NOTHING`,
							[r.id, `access:${r.id}:${digest([state.revision, revision])}`, JSON.stringify(line)]
						);
					await tx.query(
						`UPDATE route_monitor_state SET revision=$2,has_alert=$3,next_check=now()+CASE WHEN EXISTS(SELECT 1 FROM trips WHERE route_id=$1 AND status='ongoing') THEN interval '15 minutes' WHEN EXISTS(SELECT 1 FROM trips WHERE route_id=$1 AND status='published' AND starts_at BETWEEN now() AND now()+interval '7 days') THEN interval '1 hour' ELSE interval '12 hours' END WHERE route_id=$1 AND EXISTS(SELECT 1 FROM trekking_routes WHERE id=$1 AND ST_AsGeoJSON(route_geom::geometry)::jsonb=$4::jsonb)`,
						[r.id, revision, hasAlert, JSON.stringify(line)]
					);
				});
			}
		} catch {
			this.logger.warn("Scoped route assessment incomplete");
		} finally {
			this.running = false;
		}
	}
}
