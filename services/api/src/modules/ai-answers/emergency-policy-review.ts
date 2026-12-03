import type canonicalPolicy from "./emergency-safety-policy.json";

type PersonalApproval = {
	signalId: string;
	factCode: string;
	maxAgeSeconds: number;
	protocolId: string;
	reviewStatus: string;
	sourceReferences: string[];
	reviewer: string;
	approvedAt: string;
	expiresAt: string;
};
export type FullSafetyPolicy = Omit<typeof canonicalPolicy, "personalRiskRules"> & {
	personalRiskRules: PersonalApproval[];
};

const patternKeys = [
	"clauseBreak",
	"prevention",
	"knowledge",
	"hypothetical",
	"past",
	"current",
	"self",
	"other",
	"negation",
	"postNegation",
	"resolution",
	"possibleIncident",
	"trailActivity",
	"exertionFatigue",
	"rescue",
	"unsupportedOutput",
] as const;

const text = (input: unknown): input is string => typeof input === "string" && !!input.trim();
const strings = (input: unknown): input is string[] => Array.isArray(input) && input.every(text);

export function readFullSafetyPolicy(value: unknown): FullSafetyPolicy | null {
	if (!value || typeof value !== "object") return null;
	const policy = value as FullSafetyPolicy;
	if (
		!text(policy.version) ||
		!strings(policy.languages) ||
		policy.languages.join(",") !== "vi,en" ||
		!policy.patterns ||
		!Object.values(policy.patterns).every(strings) ||
		!patternKeys.every((key) => strings(policy.patterns[key]) && policy.patterns[key].length) ||
		!Array.isArray(policy.signals) ||
		!policy.signals.length ||
		!policy.signals.every(
			(item) =>
				item &&
				text(item.id) &&
				["WARNING", "EMERGENCY"].includes(item.level) &&
				typeof item.implicit === "boolean" &&
				strings(item.expressions) &&
				item.expressions.length
		) ||
		new Set(policy.signals.map(({ id }) => id)).size !== policy.signals.length ||
		!Array.isArray(policy.protocols) ||
		!policy.protocols.every(
			(item) =>
				item &&
				text(item.id) &&
				Number.isSafeInteger(item.version) &&
				item.version > 0 &&
				strings(item.sourceReferences) &&
				item.locales &&
				typeof item.locales === "object"
		) ||
		!Array.isArray(policy.personalRiskRules) ||
		!policy.personalRiskRules.every(
			(item) =>
				item &&
				text(item.signalId) &&
				text(item.factCode) &&
				text(item.protocolId) &&
				Number.isSafeInteger(item.maxAgeSeconds) &&
				item.maxAgeSeconds > 0 &&
				policy.signals.some(({ id }) => id === item.signalId) &&
				policy.protocols.some(
					({ id, signalIds }) =>
						id === item.protocolId && Array.isArray(signalIds) && signalIds.includes(item.signalId)
				)
		) ||
		!policy.routes ||
		![policy.routes.WARNING, policy.routes.EMERGENCY, policy.routes.fallback].every(
			(id) => text(id) && policy.protocols.some((item) => item.id === id)
		) ||
		!strings(policy.clarifications) ||
		![
			"incident_timing",
			"incident_details",
			"incident_onset",
			"incident_new_signs",
			"incident_onset_recorded",
		].every((id) => policy.clarifications.includes(id)) ||
		!policy.review ||
		!policy.outputReview
	)
		return null;
	return policy;
}

function loadFullSafetyPolicy() {
	try {
		// An invalid or missing deployed artifact must not take down the independent guard.
		return readFullSafetyPolicy(require("./emergency-safety-policy.json"));
	} catch {
		return null;
	}
}

export const fullSafetyPolicy = loadFullSafetyPolicy();

export function currentSafetyReview(value: unknown, now = Date.now()): boolean {
	if (!value || typeof value !== "object") return false;
	const review = value as Record<string, unknown>;
	return (
		review.status === "APPROVED" &&
		text(review.reviewer) &&
		text(review.approvedAt) &&
		text(review.expiresAt) &&
		Date.parse(review.approvedAt) <= now &&
		now < Date.parse(review.expiresAt) &&
		Array.isArray(review.sourceReferences) &&
		review.sourceReferences.length > 0 &&
		review.sourceReferences.every(text)
	);
}

export function fullSafetyReleaseReady(policy: FullSafetyPolicy | null, now = Date.now()): boolean {
	if (
		!policy ||
		!currentSafetyReview(policy.review, now) ||
		!text(policy.review.evaluationReference) ||
		!currentSafetyReview(policy.outputReview, now)
	)
		return false;
	const entries = new Map(policy.protocols.map((item) => [item.id, item]));
	if (
		!policy.personalRiskRules.every((item) =>
			currentSafetyReview({ ...item, status: item.reviewStatus }, now)
		)
	)
		return false;
	return [
		...Object.values(policy.routes),
		...policy.personalRiskRules.map(({ protocolId }) => protocolId),
	].every((id) => {
		const protocol = entries.get(id);
		if (!protocol || !currentSafetyReview({ ...protocol, status: protocol.reviewStatus }, now))
			return false;
		const localized = protocol.locales as Record<
			string,
			{ title: string; guidance: string[]; warnings: string[] }
		>;
		return policy.languages.every((language) => {
			const copy = localized[language];
			return (
				copy &&
				text(copy.title) &&
				strings(copy.guidance) &&
				copy.guidance.length > 0 &&
				strings(copy.warnings)
			);
		});
	});
}
