import type { EntityManager } from "typeorm";
import type { RouteScopedSafetySnapshot } from "../route-safety/live-safety.types";
import { matchLiveRouteWarnings } from "../route-safety/route-safety.repository";
import type { SafetyCandidate } from "../route-safety/route-safety.types";
import { isSafetyGeometry } from "../route-safety/safety-input";
import {
	type HazardFeed,
	type InformationalPackageWarning,
	type NormalizedPackageHazard,
	type PackageCore,
	PackageReason,
} from "./offline-packages.types";
import { canonical, digest } from "./package-policy";

export interface StoredGovernmentSnapshot {
	source_id: string;
	snapshot: RouteScopedSafetySnapshot;
}

function feedStatus(
	row: StoredGovernmentSnapshot,
	core: PackageCore,
	proximity: number,
	now: number
): HazardFeed["status"] {
	const { source } = row.snapshot;
	const checked = Date.parse(source.checkedAt);
	if (source.source !== row.source_id || !Number.isFinite(checked) || checked > now)
		return "INVALID";
	if (source.status === "DISABLED") return "UNAVAILABLE";
	if (source.status === "PARTIAL" || source.status === "UNAVAILABLE") return source.status;
	if (!source.validUntil || Date.parse(source.validUntil) <= now) return "STALE";
	if (!Number.isFinite(Date.parse(source.validUntil))) return "INVALID";
	if (
		!row.snapshot.routeGeometry ||
		canonical(row.snapshot.routeGeometry) !== canonical(core.geometry) ||
		row.snapshot.proximityMeters !== proximity
	)
		return "INVALID";
	return source.status === "LIVE" ? "AVAILABLE" : "EMPTY";
}

export async function readGovernmentEvidence(
	manager: EntityManager,
	core: PackageCore,
	rows: StoredGovernmentSnapshot[],
	proximity: number,
	now: number
) {
	const feeds: HazardFeed[] = [];
	const hazards: NormalizedPackageHazard[] = [];
	const informationalWarnings: InformationalPackageWarning[] = [];
	const blockers = new Set<PackageReason>();
	const routeFingerprint = digest(canonical(core.geometry));
	for (const row of rows) {
		const { source_id: sourceId, snapshot } = row;
		const sourceVersion = digest(
			canonical({
				source: { ...snapshot.source, checkedAt: undefined },
				candidates: snapshot.candidates.map(({ fetchedAt: _fetched, ...candidate }) => candidate),
			})
		);
		const feed: HazardFeed = {
			sourceId,
			sourceType: "GOVERNMENT",
			sourceVersion,
			sourceReference: sourceId,
			providerStatus: snapshot.source.status,
			status: feedStatus(row, core, proximity, now),
			proximityMeters: snapshot.proximityMeters,
			checkedAt: snapshot.source.checkedAt,
			dataTime: snapshot.source.dataTime,
			validUntil: snapshot.source.validUntil,
		};
		feeds.push(feed);
		if (snapshot.source.source !== sourceId) continue;

		const candidates = new Map<string, SafetyCandidate>();
		for (const candidate of snapshot.candidates) {
			if (!["OFFICIAL_CURRENT", "BASE_HISTORICAL"].includes(candidate.sourceType)) continue;
			if (
				candidate.source !== sourceId ||
				!candidate.id ||
				!candidate.sourceReference ||
				!candidate.hazardType ||
				!candidate.geometryRole ||
				!isSafetyGeometry(candidate.geometry)
			) {
				if (candidate.lifecycleStatus === "ACTIVE") blockers.add(PackageReason.HAZARD_FEED_INVALID);
				continue;
			}
			const previous = candidates.get(candidate.id);
			if (previous) {
				if (canonical(previous) !== canonical(candidate))
					blockers.add(PackageReason.HAZARD_FEED_INVALID);
				continue;
			}
			candidates.set(candidate.id, candidate);
		}
		const warnings = [...candidates.values()];
		for (const { index, intersects, distanceMeters } of await matchLiveRouteWarnings(
			manager,
			core.geometry,
			proximity,
			warnings
		)) {
			const warning = warnings[index];
			if (distanceMeters === null) {
				if (warning.lifecycleStatus === "ACTIVE") blockers.add(PackageReason.HAZARD_FEED_INVALID);
				continue;
			}
			const { validFrom, validUntil } = warning;
			const from = validFrom ? Date.parse(validFrom) : Number.NaN;
			const until = validUntil ? Date.parse(validUntil) : Number.NaN;
			const validWindow = Number.isFinite(from) && Number.isFinite(until) && from < until;
			const active =
				warning.sourceType === "OFFICIAL_CURRENT" && warning.lifecycleStatus === "ACTIVE";
			const limitations: InformationalPackageWarning["limitations"] = [];
			if (feed.status !== "AVAILABLE") limitations.push("PROVIDER_COVERAGE_INCOMPLETE");
			if (warning.geometryRole === "representative_event_location")
				limitations.push("AFFECTED_AREA_UNKNOWN");
			if (!validWindow) limitations.push("VALIDITY_UNKNOWN");
			if (!active || (validWindow && (from > now || until <= now))) limitations.push("NOT_CURRENT");
			if (warning.verificationStatus !== "SOURCE_PROVIDED")
				limitations.push("PROVENANCE_UNVERIFIED");
			const evidence: Omit<
				InformationalPackageWarning,
				"validFrom" | "validUntil" | "providerLifecycle" | "limitations"
			> = {
				id: warning.id,
				providerId: warning.providerId,
				providerSeverity: warning.providerSeverity,
				sourceType: "GOVERNMENT",
				sourceId,
				sourceVersion,
				sourceReference: warning.sourceReference,
				geometry: warning.geometry,
				geometryRole: warning.geometryRole,
				accuracyMeters: warning.accuracyMeters,
				hazardType: warning.hazardType,
				severity: warning.severity,
				issuedAt: warning.issuedAt,
				observedAt: warning.observedAt,
				fetchedAt: warning.fetchedAt,
				providerUpdatedAt: warning.updatedAt,
				providerStatus: snapshot.source.status,
				verification: warning.verificationStatus,
				match: { routeFingerprint, intersects, distanceMeters, proximityMeters: proximity },
				containsPersonalData: false,
			};
			if (!limitations.length && validFrom && validUntil) {
				hazards.push({ ...evidence, validFrom, validUntil, lifecycle: "ACTIVE" });
			} else {
				informationalWarnings.push({
					...evidence,
					validFrom,
					validUntil,
					providerLifecycle: warning.lifecycleStatus,
					limitations,
				});
				if (
					active &&
					(feed.status === "AVAILABLE" || feed.status === "EMPTY") &&
					(feed.status === "EMPTY" || limitations.some((issue) => issue !== "NOT_CURRENT"))
				)
					blockers.add(PackageReason.HAZARD_FEED_INVALID);
			}
		}
	}
	return { feeds, hazards, informationalWarnings, blockers: [...blockers] };
}
