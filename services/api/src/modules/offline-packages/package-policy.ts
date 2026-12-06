import { createHash } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { ChunkSetStatus } from "../knowledge-chunks/knowledge-chunks.types";
import { isSafetyGeometry } from "../route-safety/safety-input";
import { publishedSourceIssue } from "../survival-documents/source-policy";
import { isCanonicalLineStringCoordinates } from "../trekking-routes/validators/line-string.validator";
import { WaypointType } from "../trips/entities/trip-waypoint.entity";
import { TripStatus, TripType } from "../trips/entities/trip.entity";
import { GUIDANCE_CLASSIFIER_VERSION, matchesTopicWords } from "./guidance-topic-discovery";
import {
	type ApprovedGuidanceUnit,
	MAX_ITEMS,
	type NormalizedPackageHazard,
	PACKAGE_POLICY_VERSION,
	type PackageCore,
	PackageFailure,
	PackageReason,
	type PackageSafetyInputs,
	type TripSafetyContext,
} from "./offline-packages.types";
import { packageCoverageMatrix, requiredPackageTopics } from "./package-coverage";

export function canonical(value: unknown): string {
	function ordered(input: unknown): unknown {
		if (input === null || typeof input === "string" || typeof input === "boolean") return input;
		if (typeof input === "number" && Number.isFinite(input)) return input;
		if (input instanceof Date) return input.toISOString();
		if (Array.isArray(input)) return input.map(ordered);
		if (typeof input === "object" && input !== null)
			return Object.fromEntries(
				Object.entries(input)
					.filter(([, v]) => v !== undefined)
					.sort(([a], [b]) => a.localeCompare(b, "en"))
					.map(([k, v]) => [k, ordered(v)])
			);
		throw new PackageFailure([PackageReason.CORE_INCOMPLETE]);
	}
	return JSON.stringify(ordered(value));
}
export function digest(value: string | Buffer): string {
	return createHash("sha256").update(value).digest("hex");
}
export function sourceFingerprint(input: PackageSafetyInputs): string {
	const { revision: _revision, guidanceIssues: _guidanceIssues, feeds, ...semantic } = input;
	const sorted = <T>(items: T[]): T[] =>
		[...items].sort((a, b) => canonical(a).localeCompare(canonical(b), "en"));
	return digest(
		canonical({
			...semantic,
			conditionEvidence: sorted(
				input.conditionEvidence.map((condition) => ({
					...condition,
					evidenceRef: condition.evidenceRef?.startsWith("trip-weather:")
						? condition.evidenceRef.split(":").slice(0, 2).join(":")
						: condition.evidenceRef,
				}))
			),
			hazards: sorted(input.hazards.map(({ fetchedAt: _fetched, ...hazard }) => hazard)),
			informationalWarnings: input.informationalWarnings?.length
				? sorted(
						input.informationalWarnings.map(
							({ fetchedAt: _fetched, sourceVersion: _version, ...warning }) => warning
						)
					)
				: undefined,
			guidance: sorted(
				input.guidance.map((unit) =>
					unit.publication
						? {
								id: unit.id,
								topic: unit.topic,
								content: unit.content,
								applicableConditions: unit.applicableConditions,
								excludedConditions: unit.excludedConditions,
								documentId: unit.source.documentId,
								documentVersion: unit.source.versionNumber,
								documentChecksum: unit.source.checksum,
								pageRefs: [
									...new Set(unit.pageRefs.map((ref) => `${ref.page}:${ref.itemRef}`)),
								].sort(),
								metadata: {
									sourceTitle: unit.source.metadata.sourceTitle,
									locale: unit.source.metadata.locale,
									classification: unit.source.metadata.classification,
									attribution: unit.source.metadata.attribution,
									sourceUrl: unit.source.metadata.sourceUrl,
									licenseType: unit.source.metadata.licenseType,
									licenseUrl: unit.source.metadata.licenseUrl,
									adaptationDisclaimer: unit.source.metadata.adaptationDisclaimer,
								},
								rights: {
									status: unit.source.rights?.rightsReviewStatus,
									offlineText: unit.source.rights?.offlineTextRedistributionAllowed,
									medical: unit.source.rights?.medicalContentReviewStatus,
									translation: unit.source.rights?.translationAllowed,
								},
								complete: unit.complete,
								containsPersonalData: unit.containsPersonalData,
							}
						: unit
				)
			),
			blockers: [...input.blockers].sort(),
			feeds: sorted(feeds.map(({ checkedAt: _checkedAt, dataTime: _dataTime, ...feed }) => feed)),
		})
	);
}
export function generationKey(coreFingerprint: string, sources: string): string {
	return digest(canonical({ coreFingerprint, sources, policy: PACKAGE_POLICY_VERSION }));
}
/** Artifact identity uses selected inputs. The adapter revision still fences exact provenance. */
export function selectedSourceFingerprint(
	input: PackageSafetyInputs,
	guidance: ApprovedGuidanceUnit[],
	hazards: NormalizedPackageHazard[]
): string {
	if (!input.policy?.topicRules?.length && !input.policy?.guidanceRules?.length)
		return sourceFingerprint({ ...input, guidance, hazards });
	return sourceFingerprint({
		...input,
		guidance,
		hazards: hazards.map((hazard) =>
			hazard.sourceType === "GOVERNMENT" ? { ...hazard, sourceVersion: hazard.sourceId } : hazard
		),
		feeds: input.feeds.map((feed) =>
			feed.sourceType === "GOVERNMENT" && ["AVAILABLE", "EMPTY"].includes(feed.status)
				? { ...feed, sourceVersion: feed.sourceId, validUntil: null, status: "AVAILABLE" }
				: feed
		),
	});
}
const validTime = (value: string | null): value is string =>
	!!value && Number.isFinite(Date.parse(value));
const current = (from: string, until: string, now: number): boolean =>
	validTime(from) && validTime(until) && Date.parse(from) <= now && Date.parse(until) > now;

@Injectable()
export class TripSafetyContextResolver {
	resolve(core: PackageCore, input: PackageSafetyInputs): TripSafetyContext {
		const codes = new Set([
			...(input.policy?.requiredConditions ?? []),
			...(input.policy?.conditionTopics.map((rule) => rule.condition) ?? []),
			...input.guidance.flatMap((unit) => [
				...unit.applicableConditions,
				...unit.excludedConditions,
			]),
		]);
		codes.add(TripType.DAY_TRIP);
		codes.add(TripType.OVERNIGHT);
		return {
			tripId: core.tripId,
			routeId: core.routeId,
			routeFingerprint: digest(canonical(core.geometry)),
			startsAt: core.startsAt,
			endsAt: core.endsAt,
			tripType: core.tripType,
			policyVersion: PACKAGE_POLICY_VERSION,
			conditions: [...codes].sort().map((code) => {
				if (code === TripType.DAY_TRIP || code === TripType.OVERNIGHT)
					return {
						code,
						state:
							code === core.tripType
								? "CONFIRMED"
								: core.tripType === TripType.DAY_TRIP || core.tripType === TripType.OVERNIGHT
									? "NOT_APPLICABLE"
									: "UNKNOWN",
						evidenceRef:
							core.tripType === TripType.DAY_TRIP || core.tripType === TripType.OVERNIGHT
								? `trip:${core.tripId}:trip_type`
								: null,
					};
				const evidence = input.conditionEvidence.filter(
					(condition) => condition.code === code && condition.evidenceRef
				);
				return evidence.length === 1
					? { code, state: evidence[0].state, evidenceRef: evidence[0].evidenceRef }
					: { code, state: "UNKNOWN", evidenceRef: null };
			}),
		};
	}
}

@Injectable()
export class EligibleHazardResolver {
	resolve(
		input: PackageSafetyInputs,
		context: TripSafetyContext,
		now: number
	): NormalizedPackageHazard[] {
		return input.hazards
			.filter((hazard) => {
				if (
					!hazard.id ||
					!hazard.sourceVersion ||
					!hazard.sourceReference ||
					!hazard.geometryRole ||
					!isSafetyGeometry(hazard.geometry) ||
					hazard.lifecycle !== "ACTIVE" ||
					!current(hazard.validFrom, hazard.validUntil, now)
				)
					return false;
				const feed = input.feeds.find(
					(source) =>
						source.sourceId === hazard.sourceId &&
						source.sourceType === hazard.sourceType &&
						source.sourceVersion === hazard.sourceVersion
				);
				if (
					!feed ||
					feed.status !== "AVAILABLE" ||
					!validTime(feed.checkedAt) ||
					Date.parse(feed.checkedAt) > now ||
					!validTime(feed.validUntil) ||
					Date.parse(feed.validUntil) <= now
				)
					return false;
				const match = hazard.match;
				if (
					match.routeFingerprint !== context.routeFingerprint ||
					!Number.isFinite(match.distanceMeters) ||
					match.distanceMeters < 0 ||
					!Number.isFinite(match.proximityMeters) ||
					match.proximityMeters < 0
				)
					return false;
				if (
					hazard.sourceType === "GOVERNMENT" || hazard.geometry.type === "Point"
						? match.distanceMeters > match.proximityMeters
						: !match.intersects
				)
					return false;
				switch (hazard.sourceType) {
					case "GOVERNMENT":
						return hazard.verification === "SOURCE_PROVIDED";
					case "FIELD_VERIFIED": {
						const decision = hazard.hostDecision;
						return (
							hazard.verification === "VERIFIED" &&
							!!decision &&
							decision.status === "APPROVED" &&
							decision.authorized === true &&
							!!decision.id &&
							!!decision.version &&
							!!decision.reportId &&
							!!decision.verifiedByHostId &&
							!!decision.evidenceRef &&
							validTime(decision.verifiedAt) &&
							Date.parse(decision.verifiedAt) <= now
						);
					}
					default:
						return false;
				}
			})
			.sort((a, b) => a.id.localeCompare(b.id, "en"));
	}
}

@Injectable()
export class ApprovedGuidanceSelector {
	select(
		input: PackageSafetyInputs,
		context: TripSafetyContext,
		now: number,
		hazards: NormalizedPackageHazard[] = []
	): ApprovedGuidanceUnit[] {
		const states = new Map(
			context.conditions.map((condition) => [condition.code, condition.state])
		);
		const topics = input.policy && requiredPackageTopics(input.policy, context, hazards);
		const seen = new Set<string>();
		return input.guidance
			.filter((unit) => {
				if (
					!unit.id ||
					!unit.topic ||
					!unit.source.id ||
					!unit.source.documentId ||
					!unit.chunkSet.id ||
					!/^[a-f0-9]{64}$/.test(unit.source.checksum)
				)
					return false;
				const publication = unit.publication;
				if (publication && (!topics?.has(unit.topic) || unit.containsPersonalData)) return false;
				const configuredTopic = input.policy?.topicRules?.find((rule) => rule.topic === unit.topic);
				const classified =
					!!publication?.matchedHeading &&
					configuredTopic?.topic === publication.ruleId &&
					(configuredTopic.headings.includes(publication.matchedHeading) ||
						(publication.classificationVersion === GUIDANCE_CLASSIFIER_VERSION &&
							matchesTopicWords(
								publication.topicEvidence === "SEMANTIC"
									? unit.content
									: publication.matchedHeading,
								configuredTopic
							))) &&
					!unit.applicableConditions.length &&
					!unit.excludedConditions.length;
				const publishedAuthority =
					!!publication &&
					publication.documentVersionId === unit.source.id &&
					publication.publishedBy === unit.source.publishedBy &&
					publication.publishedAt === unit.source.publishedAt &&
					validTime(publication.publishedAt) &&
					Date.parse(publication.publishedAt) <= now &&
					publication.policyVersion === input.policy?.version &&
					publication.contentHash === digest(unit.content) &&
					(classified ||
						!!input.policy?.guidanceRules?.some(
							(rule) =>
								rule.id === publication.ruleId &&
								rule.sectionEvidenceRef === publication.sectionEvidenceRef &&
								rule.topic === unit.topic &&
								(!rule.documentId || rule.documentId === unit.source.documentId) &&
								rule.classification === unit.source.metadata.classification &&
								canonical(rule.applicableConditions) === canonical(unit.applicableConditions) &&
								canonical(rule.excludedConditions) === canonical(unit.excludedConditions)
						));
				const approval = unit.approval;
				const legacyAuthority =
					!!approval &&
					approval.status === "APPROVED" &&
					!!approval.id &&
					!!approval.version &&
					!!approval.approvedBy &&
					!!approval.taxonomyVersion &&
					validTime(approval.approvedAt) &&
					Date.parse(approval.approvedAt) <= now;
				if (!unit.complete || !unit.content.trim() || !(publishedAuthority || legacyAuthority))
					return false;
				if (publishedSourceIssue(unit.source, unit.currentPublishedVersionId, "OFFLINE_TEXT"))
					return false;
				if (
					unit.chunkSet.status !== ChunkSetStatus.READY ||
					unit.chunkSet.id !== unit.currentChunkSetId ||
					unit.chunkSet.documentVersionId !== unit.source.id ||
					unit.chunkSet.sourceChecksum !== unit.source.checksum
				)
					return false;
				if (
					!unit.chunkIds.length ||
					new Set(unit.chunkIds).size !== unit.chunkIds.length ||
					!unit.chunkIds.every((id) =>
						unit.pageRefs.some(
							(page) =>
								page.chunkId === id &&
								Number.isSafeInteger(page.page) &&
								page.page > 0 &&
								!!page.itemRef
						)
					)
				)
					return false;
				if (!unit.applicableConditions.every((condition) => states.get(condition) === "CONFIRMED"))
					return false;
				// Unknown exclusions cannot establish safe applicability.
				if (
					!unit.excludedConditions.every((condition) => states.get(condition) === "NOT_APPLICABLE")
				)
					return false;
				return true;
			})
			.sort((a, b) => a.id.localeCompare(b.id, "en"))
			.filter((unit) => {
				const key = canonical([unit.topic, unit.content]);
				if (seen.has(key)) return false;
				seen.add(key);
				return true;
			});
	}
}

@Injectable()
export class PackageEligibilityValidator {
	/** Available content is usable without satisfying a universal topic/provider checklist. */
	validateAvailable(
		core: PackageCore,
		input: PackageSafetyInputs,
		context: TripSafetyContext,
		hazards: NormalizedPackageHazard[],
		guidance: ApprovedGuidanceUnit[],
		now: number
	): PackageReason[] {
		try {
			this.validate(core, input, context, hazards, guidance, now);
			return [];
		} catch (error) {
			if (!(error instanceof PackageFailure)) throw error;
			const nonBlocking = new Set<PackageReason>([
				PackageReason.CONTEXT_UNKNOWN,
				PackageReason.HAZARD_FEED_UNAVAILABLE,
				PackageReason.HAZARD_FEED_STALE,
				PackageReason.HAZARD_FEED_INVALID,
				PackageReason.VERIFIED_ZONE_VALIDITY_MISSING,
				PackageReason.GUIDANCE_COVERAGE_INCOMPLETE,
				PackageReason.GUIDANCE_TOPIC_MISSING,
				PackageReason.GUIDANCE_CONTENT_UNSUPPORTED,
				PackageReason.GUIDANCE_PROCEDURE_INCOMPLETE,
				PackageReason.GUIDANCE_SOURCE_INELIGIBLE,
				PackageReason.GUIDANCE_APPROVAL_UNAVAILABLE,
			]);
			const blockers = error.reasons.filter((reason) => !nonBlocking.has(reason));
			if (blockers.length) throw new PackageFailure(blockers, error.retryable);
			// A topic checklist cannot prove that an available-content package is missing data.
			return error.reasons.filter((reason) => !reason.startsWith("GUIDANCE_"));
		}
	}
	validate(
		core: PackageCore,
		input: PackageSafetyInputs,
		context: TripSafetyContext,
		hazards: NormalizedPackageHazard[],
		guidance: ApprovedGuidanceUnit[],
		now: number
	): void {
		const reasons = new Set(input.blockers);
		const coreIssues: string[] = [];
		const missingTopics: string[] = [];
		const requiredFeeds: NonNullable<PackageFailure["diagnostics"]>["requiredFeeds"] = [];
		if (core.status !== TripStatus.PUBLISHED) reasons.add(PackageReason.TRIP_NOT_PUBLISHED);
		if (
			!core.geometry ||
			core.geometry.type !== "LineString" ||
			!isCanonicalLineStringCoordinates(core.geometry.coordinates) ||
			core.geometry.coordinates.length > MAX_ITEMS ||
			new Set(core.geometry.coordinates.map((point) => point.join(","))).size < 2 ||
			!validTime(core.startsAt) ||
			!validTime(core.endsAt) ||
			Date.parse(core.endsAt) <= Date.parse(core.startsAt)
		) {
			coreIssues.push("INVALID_ROUTE_GEOMETRY_OR_TRIP_TIME");
			reasons.add(PackageReason.CORE_INCOMPLETE);
		}
		if (
			core.checkpoints.length > MAX_ITEMS ||
			core.waypoints.length > MAX_ITEMS ||
			input.hazards.length > MAX_ITEMS ||
			(input.informationalWarnings?.length ?? 0) > MAX_ITEMS ||
			input.guidance.length > MAX_ITEMS
		)
			reasons.add(PackageReason.PACKAGE_TOO_LARGE);
		const checkpointIds = new Set(core.checkpoints.map((point) => point.id));
		const waypointIds = new Set(core.waypoints.map((point) => point.id));
		if (
			!core.tripId ||
			!core.routeId ||
			checkpointIds.size !== core.checkpoints.length ||
			waypointIds.size !== core.waypoints.length ||
			core.checkpoints.some(
				(point) =>
					!point.id ||
					point.routeId !== core.routeId ||
					point.location?.type !== "Point" ||
					!isSafetyGeometry(point.location) ||
					!Number.isFinite(point.radiusMeters) ||
					point.radiusMeters <= 0 ||
					!Number.isFinite(point.routePosition) ||
					!Number.isSafeInteger(point.expectedArrivalOffset) ||
					point.expectedArrivalOffset < 0
			) ||
			core.waypoints.some(
				(point) =>
					!point.id ||
					point.location?.type !== "Point" ||
					!isSafetyGeometry(point.location) ||
					!validTime(point.plannedAt) ||
					!Number.isSafeInteger(point.dayNumber) ||
					point.dayNumber < 1 ||
					!Number.isSafeInteger(point.sequenceOrder) ||
					point.sequenceOrder < 0 ||
					(point.durationMinutes !== null &&
						(!Number.isSafeInteger(point.durationMinutes) || point.durationMinutes < 0)) ||
					(!!point.checkpointId && !checkpointIds.has(point.checkpointId))
			)
		) {
			coreIssues.push("INVALID_CHECKPOINT_OR_WAYPOINT_DATA");
			reasons.add(PackageReason.CORE_INCOMPLETE);
		}
		if (
			[WaypointType.START, WaypointType.FINISH].some(
				(type) => core.waypoints.filter((point) => point.type === type).length !== 1
			)
		) {
			coreIssues.push("START_OR_FINISH_COUNT_INVALID");
			reasons.add(PackageReason.CORE_INCOMPLETE);
		}
		const policy = input.policy;
		if (
			!policy ||
			!policy.version ||
			!policy.baselineTopics.length ||
			!policy.requiredGovernmentSources.length
		)
			reasons.add(PackageReason.GUIDANCE_POLICY_UNAVAILABLE);
		if (policy) {
			if (
				(policy.requireCheckpoints && !core.checkpoints.length) ||
				policy.requiredWaypointTypes.some(
					(type) => !core.waypoints.some((point) => point.type === type)
				)
			) {
				if (policy.requireCheckpoints && !core.checkpoints.length)
					coreIssues.push("ROUTE_CHECKPOINTS_REQUIRED");
				if (
					policy.requiredWaypointTypes.some(
						(type) => !core.waypoints.some((point) => point.type === type)
					)
				)
					coreIssues.push("REQUIRED_WAYPOINT_TYPE_MISSING");
				reasons.add(PackageReason.CORE_INCOMPLETE);
			}
			if (
				policy.requiredConditions.some(
					(code) =>
						!context.conditions.some(
							(condition) => condition.code === code && condition.state !== "UNKNOWN"
						)
				)
			)
				reasons.add(PackageReason.CONTEXT_UNKNOWN);
			for (const sourceId of policy.requiredGovernmentSources) {
				const feeds = input.feeds.filter(
					(feed) => feed.sourceId === sourceId && feed.sourceType === "GOVERNMENT"
				);
				const feed = feeds[0];
				requiredFeeds.push({
					sourceId,
					status: feeds.length > 1 ? "INVALID" : (feed?.status ?? "MISSING"),
				});
				if (feeds.length > 1 || feed?.status === "INVALID") {
					reasons.add(PackageReason.HAZARD_FEED_INVALID);
					continue;
				}
				if (feed?.status === "STALE") {
					reasons.add(PackageReason.HAZARD_FEED_STALE);
					continue;
				}
				if (!feed || !["AVAILABLE", "EMPTY"].includes(feed.status)) {
					reasons.add(PackageReason.HAZARD_FEED_UNAVAILABLE);
					continue;
				}
				if (
					!feed.sourceVersion ||
					!feed.sourceReference ||
					!validTime(feed.checkedAt) ||
					Date.parse(feed.checkedAt) > now
				)
					reasons.add(PackageReason.HAZARD_FEED_INVALID);
				if (!validTime(feed.validUntil) || Date.parse(feed.validUntil) <= now)
					reasons.add(PackageReason.HAZARD_FEED_STALE);
				// Any ACTIVE matched record that fails provenance/verification cannot disappear as 'no alert'.
				const active = input.hazards.filter(
					(hazard) =>
						hazard.sourceId === sourceId &&
						hazard.sourceType === "GOVERNMENT" &&
						hazard.lifecycle === "ACTIVE"
				);
				if (
					(feed.status === "EMPTY" && active.length > 0) ||
					active.some((hazard) => !hazards.includes(hazard))
				)
					reasons.add(PackageReason.HAZARD_FEED_INVALID);
			}
			for (const row of packageCoverageMatrix(policy, context, hazards, guidance)) {
				if (row.coverage !== "MISSING") continue;
				missingTopics.push(row.topic);
				reasons.add(PackageReason.GUIDANCE_COVERAGE_INCOMPLETE);
				const issues = input.guidanceIssues?.filter((issue) => issue.topic === row.topic) ?? [];
				if (!issues.length) reasons.add(PackageReason.GUIDANCE_TOPIC_MISSING);
				for (const issue of issues) reasons.add(issue.reason);
			}
		}
		if (
			hazards.some((hazard) => hazard.containsPersonalData) ||
			input.informationalWarnings?.some((warning) => warning.containsPersonalData) ||
			guidance.some((unit) => unit.containsPersonalData)
		)
			reasons.add(PackageReason.PERSONAL_DATA_FORBIDDEN);
		if (reasons.size)
			throw new PackageFailure([...reasons].sort(), false, {
				missingTopics,
				requiredFeeds,
				coreIssues,
			});
	}
}
