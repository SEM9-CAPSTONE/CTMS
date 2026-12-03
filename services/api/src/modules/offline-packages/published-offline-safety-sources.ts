import { Injectable } from "@nestjs/common";
import type { EntityManager } from "typeorm";
import type { StoredKnowledgeChunk } from "../knowledge-chunks/knowledge-chunks.types";
import { VERIFIED_DANGER_ZONES_CTE } from "../route-safety/verified-danger-zones.sql";
import { publishedSourceIssue } from "../survival-documents/source-policy";
import { type SourceVersion, VERSION_SELECT } from "../survival-documents/survival-documents.types";
import { loadOfflineCoveragePolicy } from "./coverage-policy-v1";
import { GUIDANCE_CLASSIFIER_VERSION } from "./guidance-topic-discovery";
import {
	type GuidanceCoverageIssue,
	OfflineSafetySources,
	type PackageCore,
	PackageReason,
	type PackageSafetyInputs,
} from "./offline-packages.types";
import {
	type StoredGovernmentSnapshot,
	readGovernmentEvidence,
} from "./package-government-evidence";
// biome-ignore lint/style/useImportType: Nest injection
import { PackageHazardCollector } from "./package-hazard-collector";
import { canonical, digest } from "./package-policy";
import { publishedTripConditions } from "./package-trip-conditions";
import { publishedGuidance } from "./published-guidance";

@Injectable()
export class PublishedOfflineSafetySources extends OfflineSafetySources {
	private readonly catalog = new Map<
		string,
		{
			key: string;
			guidance: PackageSafetyInputs["guidance"];
			issues: GuidanceCoverageIssue[];
		}
	>();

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
				knowledge_chunks, knowledge_embeddings, offline_package_hazard_snapshots,
				trip_weather_forecasts, weather_risk_rules IN SHARE MODE NOWAIT`);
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
			content_stamp: string;
		}[] = await manager.query(`
			SELECT s.*, stamp.content_stamp FROM knowledge_chunk_publications p
			JOIN knowledge_chunk_sets s ON s.id=p.chunk_set_id AND s.document_id=p.document_id
			JOIN survival_documents d ON d.id=p.document_id
			CROSS JOIN LATERAL (
				SELECT md5(COALESCE(string_agg(c.id::text || ':' || c.xmin::text || ':' ||
					COALESCE(e.xmin::text,''), ',' ORDER BY c.chunk_index),'')) AS content_stamp
				FROM knowledge_chunks c LEFT JOIN knowledge_embeddings e ON e.id=c.embedding_id
				WHERE c.chunk_set_id=s.id
			) stamp
			WHERE s.status='READY' AND d.current_published_version_id=s.document_version_id
			AND s.quality_report->>'status'='PASSED'
			AND s.quality_report->'issues'='[]'::jsonb
			AND s.quality_report->'integrity'->>'complete'='true'
			ORDER BY d.id`);
		const guidance: PackageSafetyInputs["guidance"] = [];
		const guidanceIssues: GuidanceCoverageIssue[] = [];
		if (policy) {
			for (const set of sets) {
				const [source]: SourceVersion[] = await manager.query(
					`${VERSION_SELECT} WHERE id=$1 AND document_id=$2`,
					[set.document_version_id, set.document_id]
				);
				if (!source) continue;
				// Check current source restrictions even on a hit. The stamp covers in-place repair,
				// and the set ID separates ordinary ingestion replacements.
				const key = digest(
					canonical({
						source,
						set,
						policy: policy.configurationSha256,
						classifier: GUIDANCE_CLASSIFIER_VERSION,
						eligibility: publishedSourceIssue(source, set.document_version_id, "OFFLINE_TEXT"),
					})
				);
				const cached = this.catalog.get(source.documentId);
				if (cached?.key === key) {
					guidance.push(...cached.guidance);
					guidanceIssues.push(...cached.issues);
					continue;
				}
				const chunks: StoredKnowledgeChunk[] = await manager.query(
					`SELECT c.*,COALESCE(e.embedding,c.embedding) AS embedding
					FROM knowledge_chunks c LEFT JOIN knowledge_embeddings e ON e.id=c.embedding_id
					WHERE c.chunk_set_id=$1 ORDER BY c.chunk_index`,
					[set.id]
				);
				const issues: GuidanceCoverageIssue[] = [];
				const units = publishedGuidance(source, set, chunks, policy, issues, true);
				this.catalog.delete(source.documentId);
				this.catalog.set(source.documentId, { key, guidance: units, issues });
				if (this.catalog.size > 256) {
					const first = this.catalog.keys().next().value;
					if (first) this.catalog.delete(first);
				}
				guidance.push(...units);
				guidanceIssues.push(...issues);
			}
		}
		const route = digest(canonical(core.geometry));
		const snapshots: StoredGovernmentSnapshot[] = await manager.query(
			`SELECT source_id,snapshot FROM offline_package_hazard_snapshots
			 WHERE route_fingerprint=$1 AND ($2::text[] IS NULL OR source_id=ANY($2))
			 ORDER BY source_id`,
			[route, policy?.requiredGovernmentSources ?? null]
		);
		const evidence = await readGovernmentEvidence(
			manager,
			core,
			snapshots,
			this.collector.proximityMeters,
			Date.now()
		);
		const { blockers } = evidence;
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
			if (verified.length)
				blockers.push(
					PackageReason.HAZARD_FEED_INVALID,
					PackageReason.VERIFIED_ZONE_VALIDITY_MISSING
				);
		}
		if (
			policy?.requiredGovernmentSources.some(
				(id) => !evidence.feeds.some((feed) => feed.sourceId === id)
			)
		)
			blockers.push(PackageReason.HAZARD_FEED_UNAVAILABLE);
		if (!policy) blockers.push(PackageReason.GUIDANCE_POLICY_UNAVAILABLE);
		const conditionEvidence = await publishedTripConditions(manager, core, Date.now());
		return {
			revision: digest(canonical({ policy, guidance, snapshots, conditionEvidence })),
			policy,
			guidance,
			guidanceIssues,
			conditionEvidence,
			...evidence,
		};
	}
}
