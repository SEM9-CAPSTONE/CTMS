import type {
	ApprovedGuidanceUnit,
	NormalizedPackageHazard,
	PackageCoveragePolicy,
	TripSafetyContext,
} from "./offline-packages.types";

export function requiredPackageTopics(
	policy: PackageCoveragePolicy,
	context: TripSafetyContext,
	hazards: NormalizedPackageHazard[]
) {
	const required = new Map(policy.baselineTopics.map((topic) => [topic, ["baseline"]]));
	for (const rule of policy.conditionTopics) {
		if (
			context.conditions.some(
				(value) => value.code === rule.condition && value.state === "CONFIRMED"
			)
		)
			required.set(rule.topic, [
				...(required.get(rule.topic) ?? []),
				`condition:${rule.condition}`,
			]);
	}
	for (const rule of policy.hazardTopics) {
		if (hazards.some((value) => value.hazardType === rule.hazardType))
			required.set(rule.topic, [...(required.get(rule.topic) ?? []), `hazard:${rule.hazardType}`]);
	}
	return required;
}

export function packageCoverageMatrix(
	policy: PackageCoveragePolicy,
	context: TripSafetyContext,
	hazards: NormalizedPackageHazard[],
	eligible: ApprovedGuidanceUnit[]
) {
	const required = requiredPackageTopics(policy, context, hazards);
	return [...required]
		.sort(([a], [b]) => a.localeCompare(b, "en"))
		.map(([topic, triggers]) => {
			const matches = eligible.filter((unit) => unit.topic === topic);
			return {
				topic,
				triggers,
				coverage: matches.length ? "COVERED" : "MISSING",
				sources: matches.map((unit) => ({
					documentId: unit.source.documentId,
					title: unit.source.metadata.sourceTitle,
					documentVersionId: unit.source.id,
					versionNumber: unit.source.versionNumber,
					chunkSetId: unit.chunkSet.id,
					pageRefs: unit.pageRefs,
					complete: unit.complete,
					offlineDistributionAllowed: unit.source.rights.offlineTextRedistributionAllowed === true,
				})),
			};
		});
}
