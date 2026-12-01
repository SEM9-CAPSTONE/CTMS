import { Injectable } from "@nestjs/common";
import type { EntityManager } from "typeorm";
import type { StoredKnowledgeChunk } from "../knowledge-chunks/knowledge-chunks.types";
import type { LiveSafetySnapshot } from "../route-safety/live-safety.types";
import { VERIFIED_DANGER_ZONES_CTE } from "../route-safety/verified-danger-zones.sql";
import { type SourceVersion, VERSION_SELECT } from "../survival-documents/survival-documents.types";
import { loadOfflineCoveragePolicy } from "./coverage-policy-v1";
import {
	OfflineSafetySources,
	type PackageCore,
	PackageReason,
	type PackageSafetyInputs,
} from "./offline-packages.types";
// biome-ignore lint/style/useImportType: Nest injection
import { PackageHazardCollector } from "./package-hazard-collector";
import { canonical, digest } from "./package-policy";
import { publishedGuidance } from "./published-guidance";

@Injectable()
export class PublishedOfflineSafetySources extends OfflineSafetySources {
	constructor(private readonly collector: PackageHazardCollector) {
		super();
	}
	async prepare(tripId: string): Promise<void> {
		await this.collector.collect(tripId);
	}
	async refreshDue(): Promise<void> {
		await this.collector.refreshDue();
	}
	async read(
		manager: EntityManager,
		core: PackageCore,
		lock: boolean
	): Promise<PackageSafetyInputs> {
		if (lock) {
			// Match PackageCoreReader's short final table fence. Conflicts with all
			// writers, including inserts, cleanup and publication pointer changes.
			await manager.query(`LOCK TABLE survival_documents,
				survival_document_versions, knowledge_chunk_publications, knowledge_chunk_sets,
				knowledge_chunks, offline_package_hazard_snapshots IN SHARE MODE NOWAIT`);
			await manager.query("SELECT id FROM survival_documents ORDER BY id FOR SHARE");
		}
		const policy = loadOfflineCoveragePolicy();
		const sets: {
			id: string;
			document_id: string;
			document_version_id: string;
			checksum: string;
			source_version: number;
			locale: string;
			chunk_count: number;
		}[] = await manager.query(`
			SELECT s.* FROM knowledge_chunk_publications p
			JOIN knowledge_chunk_sets s ON s.id=p.chunk_set_id AND s.document_id=p.document_id
			JOIN survival_documents d ON d.id=p.document_id
			WHERE s.status='READY' AND d.current_published_version_id=s.document_version_id
			AND s.quality_report->>'status'='PASSED'
			AND s.quality_report->'issues'='[]'::jsonb
			AND s.quality_report->'integrity'->>'complete'='true'
			ORDER BY d.id`);
		const guidance: PackageSafetyInputs["guidance"] = [];
		if (policy) {
			for (const set of sets) {
				const [source]: SourceVersion[] = await manager.query(
					`${VERSION_SELECT} WHERE id=$1 AND document_id=$2`,
					[set.document_version_id, set.document_id]
				);
				if (!source) continue;
				const chunks: StoredKnowledgeChunk[] = await manager.query(
					"SELECT * FROM knowledge_chunks WHERE chunk_set_id=$1 ORDER BY chunk_index",
					[set.id]
				);
				guidance.push(...publishedGuidance(source, set, chunks, policy));
			}
		}
		const route = digest(canonical(core.geometry));
		const snapshots: { source_id: string; snapshot: LiveSafetySnapshot }[] = await manager.query(
			`SELECT source_id,snapshot FROM offline_package_hazard_snapshots
			 WHERE route_fingerprint=$1 AND ($2::text[] IS NULL OR source_id=ANY($2))
			 ORDER BY source_id`,
			[route, policy?.requiredGovernmentSources ?? null]
		);
		const feeds: PackageSafetyInputs["feeds"] = snapshots.map(({ source_id, snapshot }) => ({
			sourceId: source_id,
			sourceType: "GOVERNMENT",
			sourceVersion: digest(
				canonical({
					source: { ...snapshot.source, checkedAt: undefined },
					candidates: snapshot.candidates.map(
						({ fetchedAt: _fetched, updatedAt: _updated, ...item }) => item
					),
				})
			),
			sourceReference: source_id,
			status:
				snapshot.source.status === "LIVE"
					? "AVAILABLE"
					: snapshot.source.status === "DISABLED"
						? "UNAVAILABLE"
						: snapshot.source.status,
			checkedAt: snapshot.source.checkedAt,
			validUntil: snapshot.source.validUntil,
		}));
		const hazards: PackageSafetyInputs["hazards"] = [];
		const blockers: PackageReason[] = [];
		if (policy?.requireVerifiedDangerZones) {
			if (lock)
				await manager.query(`LOCK TABLE danger_zone_proposals, hotspot_corrective_actions,
				potential_safety_hotspots, route_danger_zones IN SHARE MODE NOWAIT`);
			const verified: unknown[] = await manager.query(
				`WITH ${VERIFIED_DANGER_ZONES_CTE},
				 route AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($1),4326)::geography AS geom)
				 SELECT v.id FROM verified_zones v CROSS JOIN route r
				 WHERE ST_DWithin(v.geom, r.geom, COALESCE(v.radius_m,0)) LIMIT 1`,
				[JSON.stringify(core.geometry)]
			);
			// Map verification has no package validity contract yet.
			if (verified.length) blockers.push(PackageReason.HAZARD_FEED_INVALID);
		}
		for (const { source_id, snapshot } of snapshots) {
			const feed = feeds.find((value) => value.sourceId === source_id);
			if (!feed) continue;
			if (snapshot.source.source !== source_id) {
				blockers.push(PackageReason.HAZARD_FEED_INVALID);
				continue;
			}
			for (const candidate of snapshot.candidates) {
				if (candidate.sourceType !== "OFFICIAL_CURRENT") continue;
				if (!candidate.validFrom || !candidate.validUntil) {
					if (candidate.lifecycleStatus === "ACTIVE")
						blockers.push(PackageReason.HAZARD_FEED_INVALID);
					continue;
				}
				const [match]: { intersects: boolean; distance: number }[] = await manager.query(
					`SELECT ST_Intersects(r,g) AS intersects,ST_Distance(r::geography,g::geography) AS distance
					FROM (SELECT ST_SetSRID(ST_GeomFromGeoJSON($1),4326) r,
						ST_SetSRID(ST_GeomFromGeoJSON($2),4326) g) shapes`,
					[JSON.stringify(core.geometry), JSON.stringify(candidate.geometry)]
				);
				// Current package area policy requires an actual intersection.
				if (!match?.intersects) continue;
				hazards.push({
					id: candidate.id,
					sourceType: "GOVERNMENT",
					sourceId: source_id,
					sourceVersion: feed.sourceVersion,
					sourceReference: candidate.sourceReference,
					geometry: candidate.geometry,
					geometryRole: candidate.geometryRole,
					accuracyMeters: candidate.accuracyMeters,
					hazardType: candidate.hazardType,
					severity: candidate.severity,
					issuedAt: candidate.issuedAt,
					observedAt: candidate.observedAt,
					validFrom: candidate.validFrom,
					validUntil: candidate.validUntil,
					lifecycle: candidate.lifecycleStatus === "ACTIVE" ? "ACTIVE" : "EXPIRED",
					verification: candidate.verificationStatus,
					match: {
						routeFingerprint: route,
						intersects: match.intersects,
						distanceMeters: match.distance,
						proximityMeters: 0,
					},
					containsPersonalData: false,
				});
			}
		}
		if (
			!policy ||
			policy.requiredGovernmentSources.some((id) => !feeds.some((feed) => feed.sourceId === id))
		)
			blockers.push(PackageReason.HAZARD_FEED_UNAVAILABLE);
		if (
			policy &&
			feeds.some(
				(feed) =>
					policy.requiredGovernmentSources.includes(feed.sourceId) &&
					["AVAILABLE", "EMPTY"].includes(feed.status) &&
					(!feed.validUntil || !Number.isFinite(Date.parse(feed.validUntil)))
			)
		)
			blockers.push(PackageReason.HAZARD_FEED_STALE);
		if (!policy) blockers.push(PackageReason.GUIDANCE_POLICY_UNAVAILABLE);
		return {
			revision: digest(canonical({ policy, guidance, snapshots })),
			policy,
			guidance,
			conditionEvidence: [],
			feeds,
			hazards,
			blockers,
		};
	}
}
