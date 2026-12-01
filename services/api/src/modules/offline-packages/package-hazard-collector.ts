import { Injectable } from "@nestjs/common";
// biome-ignore lint/style/useImportType: Nest injection
import { DataSource } from "typeorm";
// biome-ignore lint/style/useImportType: Nest injection
import { NchmfSafetyService } from "../route-safety/nchmf-safety.service";
// biome-ignore lint/style/useImportType: Nest injection
import { VndmsSafetyService } from "../route-safety/vndms-safety.service";
import { loadOfflineCoveragePolicy } from "./coverage-policy-v1";
import { PackageCoreReader } from "./package-core.reader";
import { canonical, digest } from "./package-policy";

@Injectable()
export class PackageHazardCollector {
	constructor(
		private readonly db: DataSource,
		private readonly nchmf: NchmfSafetyService,
		private readonly vndms: VndmsSafetyService
	) {}

	async refreshDue(): Promise<void> {
		if (!loadOfflineCoveragePolicy()) return;
		// A route-scoped check is separate from generation attempts. The durable
		// due time bounds external requests across workers and process restarts.
		const [claim]: { trip_id: string }[] = await this.db.query(`
			WITH due AS (
				SELECT t.route_id,min(t.id::text)::uuid AS trip_id
				FROM trips t LEFT JOIN offline_package_hazard_refresh r ON r.route_id=t.route_id
				WHERE t.status='published' AND t.ends_at>clock_timestamp()
				AND (r.next_check_at IS NULL OR r.next_check_at<=clock_timestamp())
				AND EXISTS (
					SELECT 1 FROM offline_package_jobs j WHERE j.trip_id=t.id
					AND (j.status='READY' OR (j.status='BLOCKED' AND
						j.reason_codes ?| ARRAY['HAZARD_FEED_UNAVAILABLE','HAZARD_FEED_STALE','HAZARD_FEED_INVALID']))
				)
				GROUP BY t.route_id,r.next_check_at ORDER BY r.next_check_at NULLS FIRST,t.route_id LIMIT 1
			), claimed AS (
				INSERT INTO offline_package_hazard_refresh(route_id,next_check_at)
				SELECT route_id,clock_timestamp()+interval '15 minutes' FROM due
				ON CONFLICT(route_id) DO UPDATE SET next_check_at=EXCLUDED.next_check_at
				WHERE offline_package_hazard_refresh.next_check_at<=clock_timestamp()
				RETURNING route_id
			) SELECT due.trip_id FROM due JOIN claimed USING(route_id)`);
		if (claim) await this.collect(claim.trip_id);
	}

	async collect(tripId: string): Promise<void> {
		const policy = loadOfflineCoveragePolicy();
		if (!policy) return;
		const core = await new PackageCoreReader().read(this.db.manager, tripId);
		if (core.status !== "published") return;
		const route = digest(canonical(core.geometry));
		for (const sourceId of [...new Set(policy.requiredGovernmentSources)].sort()) {
			// Unsupported providers stay unavailable. No request occurs in a package transaction.
			const snapshot =
				sourceId === "NCHMF"
					? await this.nchmf.collect(core.geometry)
					: sourceId === "VNDMS"
						? await this.vndms.collect()
						: null;
			if (!snapshot) continue;
			await this.db.query(
				`INSERT INTO offline_package_hazard_snapshots(route_fingerprint,source_id,snapshot)
				VALUES($1,$2,$3::jsonb) ON CONFLICT(route_fingerprint,source_id)
				DO UPDATE SET snapshot=EXCLUDED.snapshot
				WHERE (offline_package_hazard_snapshots.snapshot->'source'->>'checkedAt')::timestamptz
				<= (EXCLUDED.snapshot->'source'->>'checkedAt')::timestamptz`,
				[route, sourceId, JSON.stringify({ ...snapshot, routeGeometry: core.geometry })]
			);
		}
	}
}
