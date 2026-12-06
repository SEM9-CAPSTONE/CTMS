import type { EntityManager } from "typeorm";
import type { LiveSafetySource } from "../route-safety/live-safety.types";
import type { SafetyGeometry } from "../route-safety/route-safety.types";
import type { SourceVersion } from "../survival-documents/survival-documents.types";
import type { CheckpointType } from "../trekking-routes/entities/checkpoint.entity";
import type { GeoLineString } from "../trekking-routes/entities/trekking-route.entity";
import type { WaypointType } from "../trips/entities/trip-waypoint.entity";
import type { GeoPoint, TripStatus, TripType } from "../trips/entities/trip.entity";

export const PACKAGE_SCHEMA_VERSION = 1;
export const PACKAGE_POLICY_VERSION = "ctms052-v3-available-content";
export const MAX_PACKAGE_BYTES = 20 * 1024 * 1024;
export const MAX_ITEMS = 10_000;
export const MAX_ATTEMPTS = 3;
export const LEASE_SECONDS = 120;
export const POLL_MS = 5000;
export enum PackageJobStatus {
	PENDING = "PENDING",
	GENERATING = "GENERATING",
	READY = "READY",
	BLOCKED = "BLOCKED",
	RETRYABLE_FAILED = "RETRYABLE_FAILED",
	FAILED = "FAILED",
}
export enum PackageReason {
	TRIP_NOT_PUBLISHED = "TRIP_NOT_PUBLISHED",
	CORE_INCOMPLETE = "CORE_INCOMPLETE",
	HAZARD_FEED_UNAVAILABLE = "HAZARD_FEED_UNAVAILABLE",
	HAZARD_FEED_STALE = "HAZARD_FEED_STALE",
	HAZARD_FEED_INVALID = "HAZARD_FEED_INVALID",
	VERIFIED_ZONE_VALIDITY_MISSING = "VERIFIED_ZONE_VALIDITY_MISSING",
	GUIDANCE_APPROVAL_UNAVAILABLE = "GUIDANCE_APPROVAL_UNAVAILABLE",
	GUIDANCE_POLICY_UNAVAILABLE = "GUIDANCE_POLICY_UNAVAILABLE",
	GUIDANCE_COVERAGE_INCOMPLETE = "GUIDANCE_COVERAGE_INCOMPLETE",
	GUIDANCE_TOPIC_MISSING = "GUIDANCE_TOPIC_MISSING",
	GUIDANCE_CONTENT_UNSUPPORTED = "GUIDANCE_CONTENT_UNSUPPORTED",
	GUIDANCE_PROCEDURE_INCOMPLETE = "GUIDANCE_PROCEDURE_INCOMPLETE",
	GUIDANCE_SOURCE_INELIGIBLE = "GUIDANCE_SOURCE_INELIGIBLE",
	CONTEXT_UNKNOWN = "CONTEXT_UNKNOWN",
	PERSONAL_DATA_FORBIDDEN = "PERSONAL_DATA_FORBIDDEN",
	SOURCE_CHANGED = "SOURCE_CHANGED",
	VERSION_CONFLICT = "VERSION_CONFLICT",
	LEASE_LOST = "LEASE_LOST",
	ARTIFACT_INVALID = "ARTIFACT_INVALID",
	PACKAGE_TOO_LARGE = "PACKAGE_TOO_LARGE",
	GENERATION_FAILED = "GENERATION_FAILED",
}
export class PackageFailure extends Error {
	constructor(
		readonly reasons: PackageReason[],
		readonly retryable = false,
		readonly diagnostics?: {
			coreIssues?: string[];
			missingTopics: string[];
			requiredFeeds: Array<{ sourceId: string; status: HazardFeed["status"] | "MISSING" }>;
		}
	) {
		super(reasons.join(","));
	}
}
export function hasRetryableHazardOutage(reasons: PackageReason[]): boolean {
	return (
		reasons.length > 0 &&
		reasons.every(
			(reason) =>
				reason === PackageReason.HAZARD_FEED_UNAVAILABLE ||
				reason === PackageReason.HAZARD_FEED_STALE
		)
	);
}
export interface PackageCheckpoint {
	id: string;
	routeId: string;
	name: string;
	type: CheckpointType;
	location: GeoPoint;
	radiusMeters: number;
	expectedArrivalOffset: number;
	instructions: string;
	routePosition: number;
}
export interface PackageWaypoint {
	id: string;
	checkpointId: string | null;
	type: WaypointType;
	name: string;
	location: GeoPoint;
	dayNumber: number;
	sequenceOrder: number;
	plannedAt: string | null;
	durationMinutes: number | null;
}
export interface PackageCore {
	tripId: string;
	status: TripStatus;
	tripType: TripType;
	startsAt: string;
	endsAt: string;
	routeId: string;
	geometry: GeoLineString;
	checkpoints: PackageCheckpoint[];
	waypoints: PackageWaypoint[];
}
export type ConditionState = "CONFIRMED" | "NOT_APPLICABLE" | "UNKNOWN";
export interface ContextCondition {
	code: string;
	state: ConditionState;
	evidenceRef: string | null;
}
export interface TripSafetyContext {
	tripId: string;
	routeId: string;
	routeFingerprint: string;
	tripType: TripType;
	startsAt: string;
	endsAt: string;
	conditions: ContextCondition[];
	policyVersion: string;
}
export interface HazardFeed {
	sourceId: string;
	sourceType: "GOVERNMENT" | "FIELD_VERIFIED";
	sourceVersion: string;
	sourceReference: string;
	status: "AVAILABLE" | "EMPTY" | "UNAVAILABLE" | "PARTIAL" | "STALE" | "INVALID";
	providerStatus?: LiveSafetySource["status"];
	proximityMeters?: number;
	checkedAt: string;
	dataTime?: string | null;
	validUntil: string | null;
}
export interface NormalizedPackageHazard {
	id: string;
	providerId?: string;
	providerSeverity?: string | null;
	sourceType: "GOVERNMENT" | "FIELD_VERIFIED" | "HOST_DEFINED" | "FIELD_OBSERVATION";
	sourceId: string;
	sourceVersion: string;
	sourceReference: string;
	geometry: SafetyGeometry;
	geometryRole: string;
	accuracyMeters: number | null;
	hazardType: string;
	severity: string;
	issuedAt: string | null;
	observedAt: string | null;
	fetchedAt?: string | null;
	providerUpdatedAt?: string;
	providerStatus?: LiveSafetySource["status"];
	validFrom: string;
	validUntil: string;
	lifecycle: "ACTIVE" | "EXPIRED" | "RESOLVED" | "REVOKED";
	verification: "SOURCE_PROVIDED" | "VERIFIED" | "UNVERIFIED" | "REJECTED" | "REVOKED";
	// Supplied by upstream PostGIS matching, never inferred from a bounding box here.
	match: {
		routeFingerprint: string;
		intersects: boolean;
		distanceMeters: number;
		proximityMeters: number;
	};
	hostDecision?: {
		reportId: string;
		id: string;
		version: string;
		status: "APPROVED" | "REJECTED" | "REVOKED";
		verifiedByHostId: string;
		authorized: boolean;
		verifiedAt: string;
		evidenceRef: string;
	};
	containsPersonalData: boolean;
}
export interface InformationalPackageWarning
	extends Omit<NormalizedPackageHazard, "validFrom" | "validUntil" | "lifecycle" | "hostDecision"> {
	validFrom: string | null;
	validUntil: string | null;
	providerLifecycle: import("../route-safety/route-safety.types").SafetyLifecycle;
	limitations: Array<
		| "PROVIDER_COVERAGE_INCOMPLETE"
		| "AFFECTED_AREA_UNKNOWN"
		| "VALIDITY_UNKNOWN"
		| "NOT_CURRENT"
		| "PROVENANCE_UNVERIFIED"
	>;
}
export interface ApprovedGuidanceUnit {
	id: string;
	topic: string;
	applicableConditions: string[];
	excludedConditions: string[];
	approval?: {
		id: string;
		version: string;
		approvedBy: string;
		approvedAt: string;
		taxonomyVersion: string;
		status: "APPROVED" | "REVOKED";
	};
	publication?: {
		kind?: "PUBLISHED_REFERENCE";
		documentVersionId: string;
		publishedBy: string;
		publishedAt: string;
		policyVersion: string;
		ruleId: string;
		matchedHeading?: string;
		classificationVersion?: string;
		topicEvidence?: "HEADING" | "SEMANTIC";
		sectionEvidenceRef?: string;
		contentHash: string;
	};
	source: SourceVersion;
	currentPublishedVersionId: string;
	currentChunkSetId: string;
	chunkSet: { id: string; documentVersionId: string; sourceChecksum: string; status: string };
	chunkIds: string[];
	pageRefs: { chunkId: string; page: number; itemRef: string }[];
	content: string;
	complete: boolean;
	containsPersonalData: boolean;
}
export interface PackageCoveragePolicy {
	version: string;
	/** Historical schema 1 packages may still contain policy approval metadata. */
	approvalId?: string;
	configurationSha256?: string;
	requiredGovernmentSources: string[];
	baselineTopics: string[];
	conditionTopics: { condition: string; topic: string }[];
	hazardTopics: { hazardType: string; topic: string }[];
	requiredConditions: string[];
	requireCheckpoints: boolean;
	requireVerifiedDangerZones?: boolean;
	topicRules?: { topic: string; headings: readonly string[] }[];
	requiredWaypointTypes: WaypointType[];
	/** Versioned policy rules apply to source sections across Trips. */
	guidanceRules?: {
		id: string;
		documentId?: string;
		sectionEvidenceRef?: string;
		classification: string;
		headings: string[];
		topic: string;
		applicableConditions: string[];
		excludedConditions: string[];
	}[];
}
export interface GuidanceCoverageIssue {
	topic: string;
	sourceTitle?: string;
	documentVersionId?: string;
	versionNumber?: number;
	chunkSetId?: string;
	pageRefs?: ApprovedGuidanceUnit["pageRefs"];
	sourceEligibilityIssue?: string;
	reason:
		| PackageReason.GUIDANCE_CONTENT_UNSUPPORTED
		| PackageReason.GUIDANCE_PROCEDURE_INCOMPLETE
		| PackageReason.GUIDANCE_SOURCE_INELIGIBLE;
}

export interface PackageSafetyInputs {
	// Immutable revision covering source insert/delete, publication/rights/decision and policy changes.
	revision: string;
	policy: PackageCoveragePolicy | null;
	conditionEvidence: ContextCondition[];
	feeds: HazardFeed[];
	hazards: NormalizedPackageHazard[];
	informationalWarnings?: InformationalPackageWarning[];
	guidance: ApprovedGuidanceUnit[];
	guidanceIssues?: GuidanceCoverageIssue[];
	blockers: PackageReason[];
}
/**
 * Upstream DB-only port. Resolve publication, set and chunks in the caller's snapshot.
 * With lock=true, lock source document rows in ID order before reading chunk rows,
 * and fence scope revisions and approval changes. Returned guidance is a value snapshot.
 * Durable approvals that still resolve live chunks must restrict deletion through FKs.
 */
export abstract class OfflineSafetySources {
	/** External collection finishes before the caller opens its package snapshot. */
	async prepare(_tripId: string): Promise<void> {}
	async refreshDue(): Promise<void> {}
	abstract read(
		manager: EntityManager,
		core: PackageCore,
		lock: boolean
	): Promise<PackageSafetyInputs>;
}
export interface PackageJob {
	id: string;
	trip_id: string;
	request_key: string;
	status: PackageJobStatus;
	attempts: number;
	lease_token: string | null;
	lease_until: Date | null;
	created_at: Date;
	generation_started_at: Date | null;
	reason_codes: PackageReason[];
	package_id: string | null;
}
export interface PackageManifest {
	schemaVersion: number;
	tripId: string;
	packageVersion: number;
	generatedAt: string;
	route: { routeId: string; fingerprint: string };
	snapshots: { core: string; sources: string };
	policy: {
		generator: string;
		coverage: string;
		approvalId?: string;
		configurationSha256?: string;
	};
	context: TripSafetyContext;
	hazardSourceSummary: (HazardFeed & {
		outcome: "ACTIVE_ALERTS" | "NO_ACTIVE_ALERT" | "UNKNOWN";
	})[];
	guidance: {
		unitId: string;
		documentVersionId: string;
		chunkSetId: string;
		chunkIds: string[];
		approvalVersion?: string;
		publication?: Omit<NonNullable<ApprovedGuidanceUnit["publication"]>, "publishedBy">;
	}[];
	files: { path: string; sha256: string; sizeBytes: number }[];
}
export interface PackageMetadata {
	id: string;
	trip_id: string;
	package_version: number;
	generation_key: string;
	schema_version: number;
	manifest: PackageManifest;
	sha256: string;
	size_bytes: number;
	artifact_key: string;
	generated_at: Date;
}
export interface PackageSnapshot {
	core: PackageCore;
	safety: PackageSafetyInputs;
	coreFingerprint: string;
	sourceFingerprint: string;
	nextVersion: number;
}
/** CTMS-053 transport metadata; storage references and internal provenance stay private. */
export interface ReadyPackageMetadata {
	id: string;
	tripId: string;
	packageVersion: number;
	generationKey: string;
	schemaVersion: number;
	sha256: string;
	sizeBytes: number;
	generatedAt: string;
	contentType: "application/zip";
}
