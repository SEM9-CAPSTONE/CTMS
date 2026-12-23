import { joinIncidentContinuation } from "./emergency-baseline";
import {
	type FullSafetyPolicy,
	currentSafetyReview,
	fullSafetyReleaseReady,
	fullSafetyPolicy as policy,
} from "./emergency-policy-review";

export type EmergencyIntent =
	| "KNOWLEDGE_QUERY"
	| "PREVENTION_QUERY"
	| "ACTIVE_INCIDENT"
	| "THIRD_PARTY_INCIDENT"
	| "EMERGENCY_REQUEST"
	| "UNCERTAIN_INTENT";
export type EmergencySeverity = "NORMAL" | "WARNING" | "EMERGENCY";
export type AssessmentCompleteness = "SUFFICIENT" | "INCOMPLETE" | "AMBIGUOUS";
type AffectedPerson = "SELF" | "OTHER_PERSON" | "UNKNOWN";
type TemporalContext = "CURRENT" | "PAST" | "HYPOTHETICAL" | "UNKNOWN";
export type EmergencyAssessment = {
	intent: EmergencyIntent;
	severity: EmergencySeverity;
	completeness: AssessmentCompleteness;
	affectedPerson: AffectedPerson;
	temporalContext: TemporalContext;
	matchedSignalIds: string[];
	reasonCodes: string[];
	protocolId: string | null;
	clarificationId: string | null;
	policyVersion: string;
};

type Match = { start: number; end: number };
type Phrase = { exact: string[]; plain: string[] };
type Finding = {
	severity: EmergencySeverity;
	intent: EmergencyIntent;
	person: AffectedPerson;
	time: TemporalContext;
	signalIds: string[];
	reasons: string[];
};

function canonicalWord(word: string) {
	return word.replace(
		// biome-ignore lint/suspicious/noMisleadingCharacterClass: sort decomposed Vietnamese marks individually.
		/([a-zđ])([\u0300-\u036f]+)/gu,
		(_, letter: string, marks: string) => letter + Array.from(marks).sort().join("")
	);
}

function tokens(text: string) {
	const normalized = Array.from(text, (char) =>
		/[\u00a0-\u024f\u1e00-\u1eff\u2000-\u206f\ufb00-\ufb06\uff00-\uffef]/u.test(char)
			? char.toLowerCase().normalize("NFKD")
			: char
	)
		.join("")
		.toLowerCase();
	// biome-ignore lint/suspicious/noMisleadingCharacterClass: include decomposed tone marks in each token.
	return (normalized.match(/[a-z0-9đ\u0300-\u036f]+/gu) ?? []).map(canonicalWord);
}

function plainWord(word: string) {
	// biome-ignore lint/suspicious/noMisleadingCharacterClass: fold only configured combining marks.
	return word.replace(/[\u0300-\u036f]/gu, "").replace(/đ/gu, "d");
}

function compile(expressions: string[]): Phrase[] {
	return expressions.map((expression) => {
		const exact = tokens(expression);
		return { exact, plain: exact.map(plainWord) };
	});
}

function matchesAt(words: string[], phrase: Phrase, at: number) {
	if (at < 0 || at + phrase.exact.length > words.length) return false;
	return phrase.exact.every(
		(token, index) => token === words[at + index] || phrase.plain[index] === words[at + index]
	);
}

const negativeClarification = compile(["không", "không có", "no"]);
const positiveClarification = compile(["có", "yes"]);
const currentClarification = compile([
	"đang xảy ra",
	"đang bị",
	"vừa mới",
	"mới bị",
	"vừa bị",
	"just now",
	"just happened",
	"happening now",
]);
const relativeOnset =
	/^(?:(?:moi|khoang|tam|cach day|about)\s+){0,2}[1-9]\d{0,3}\s*(?:phut|p|min(?:utes?|s)?|gio|g|hours?|h)(?:\s+(?:truoc|ago|roi|thoi)){0,2}$/u;
const exactReply = (words: string[], phrases: Phrase[]) =>
	phrases.some((phrase) => phrase.exact.length === words.length && matchesAt(words, phrase, 0));

function find(words: string[], phrases: Phrase[]): Match[] {
	const matches: Match[] = [];
	for (let at = 0; at < words.length; at++) {
		for (const phrase of phrases) {
			if (matchesAt(words, phrase, at)) {
				matches.push({ start: at, end: at + phrase.exact.length });
			}
		}
	}
	return matches;
}

type Pattern = keyof FullSafetyPolicy["patterns"];
const patterns = Object.fromEntries(
	Object.entries(policy?.patterns ?? {}).map(([key, expressions]) => [key, compile(expressions)])
) as Record<Pattern, Phrase[]>;
const signals = (policy?.signals ?? []).map((signal) => ({
	...signal,
	phrases: compile(signal.expressions),
}));
const has = (words: string[], pattern: Pattern) =>
	words.some((_, index) => patterns[pattern]?.some((phrase) => matchesAt(words, phrase, index)));

function clauses(question: string) {
	return joinIncidentContinuation(question)
		.split(/[.!?;,\n。！？；，]+/u)
		.flatMap((part) => {
			const words = tokens(part);
			const result: string[][] = [];
			let from = 0;
			for (let at = 0; at < words.length; at++) {
				const boundary = patterns.clauseBreak?.find((phrase) => matchesAt(words, phrase, at));
				if (!boundary) continue;
				result.push(words.slice(from, at));
				// A transition such as "and now" carries temporal information forward.
				from = at + 1;
				at += boundary.exact.length - 1;
			}
			result.push(words.slice(from));
			return result.filter((value) => value.length > 0);
		});
}

function positive(words: string[], match: Match) {
	const before = words.slice(0, match.start);
	const after = words.slice(match.end);
	return (
		!patterns.negation.some((phrase) =>
			matchesAt(before, phrase, before.length - phrase.exact.length)
		) && !patterns.postNegation.some((phrase) => matchesAt(after, phrase, 0))
	);
}

function trailActivityInProgress(words: string[]) {
	return (
		has(words, "current") &&
		!has(words, "hypothetical") &&
		!has(words, "knowledge") &&
		!has(words, "prevention") &&
		find(words, patterns.trailActivity).some((match) => positive(words, match))
	);
}

type IncidentContext = Pick<Finding, "person" | "time">;

function evaluate(words: string[], onTrail = false, incident?: IncidentContext): Finding {
	const reportedPerson = has(words, "other")
		? "OTHER_PERSON"
		: has(words, "self")
			? "SELF"
			: "UNKNOWN";
	const prevention = has(words, "prevention");
	const knowledge = has(words, "knowledge");
	const hypothetical = has(words, "hypothetical");
	const past = has(words, "past");
	const inherit =
		incident?.time === "CURRENT" &&
		!past &&
		!hypothetical &&
		!knowledge &&
		!prevention &&
		(reportedPerson === "UNKNOWN" || reportedPerson === incident.person);
	const person = reportedPerson === "UNKNOWN" && inherit ? incident.person : reportedPerson;
	const fatigue = onTrail && !past && !hypothetical ? find(words, patterns.exertionFatigue) : [];
	const recentFatigue = fatigue.filter(
		(match) =>
			!fatigue.some((other) => other.end === match.end && other.start < match.start) &&
			positive(words, match)
	);
	const current = has(words, "current") || recentFatigue.length > 0 || inherit;
	const time = hypothetical
		? "HYPOTHETICAL"
		: past && !current
			? "PAST"
			: current
				? "CURRENT"
				: "UNKNOWN";
	const rescue = find(words, patterns.rescue).some((match) => positive(words, match));
	const possible = [
		...find(words, patterns.possibleIncident).filter((match) => positive(words, match)),
		...recentFatigue,
	];
	const reported = signals
		.map((signal) => ({
			signal,
			matches: find(words, signal.phrases).filter((match) => positive(words, match)),
		}))
		.filter(({ matches }) => matches.length > 0);
	const present = reported.map(({ signal }) => signal);
	const groundedIncident =
		(person !== "UNKNOWN" || current) && !hypothetical && !(past && !current);
	const eligibleKnowledge = prevention || knowledge || hypothetical;
	const firstIncident = Math.min(
		...possible.map(({ start }) => start),
		...reported.flatMap(({ matches }) => matches.map(({ start }) => start))
	);
	const firstLearning = Math.min(
		...find(words, [...patterns.knowledge, ...patterns.prevention]).map(({ start }) => start)
	);
	const hasPersonalReport =
		groundedIncident &&
		firstIncident !== Number.POSITIVE_INFINITY &&
		(!eligibleKnowledge || (current && (firstIncident < firstLearning || !prevention)));
	const live = !hypothetical && !(past && !current) && (!eligibleKnowledge || hasPersonalReport);
	const serious =
		live &&
		present.some(
			(signal) => signal.level === "EMERGENCY" && (hasPersonalReport || signal.implicit)
		);
	const severity =
		live && (rescue || serious)
			? "EMERGENCY"
			: live && (present.length > 0 || possible.length > 0)
				? "WARNING"
				: "NORMAL";
	const intent =
		severity === "EMERGENCY" && rescue
			? "EMERGENCY_REQUEST"
			: severity !== "NORMAL" && person === "OTHER_PERSON"
				? "THIRD_PARTY_INCIDENT"
				: severity !== "NORMAL" && (groundedIncident || serious)
					? "ACTIVE_INCIDENT"
					: prevention
						? "PREVENTION_QUERY"
						: knowledge || hypothetical
							? "KNOWLEDGE_QUERY"
							: "UNCERTAIN_INTENT";
	return {
		severity,
		intent,
		person,
		time:
			severity === "EMERGENCY" || (severity === "WARNING" && groundedIncident) ? "CURRENT" : time,
		signalIds: severity === "NORMAL" ? [] : present.map((signal) => signal.id),
		reasons: [
			severity === "EMERGENCY"
				? rescue
					? "RESCUE_REQUEST"
					: "SERIOUS_SIGNAL"
				: severity === "WARNING"
					? "POSSIBLE_INCIDENT"
					: "STANDARD_FLOW",
		],
	};
}

const rank: Record<EmergencySeverity, number> = { NORMAL: 0, WARNING: 1, EMERGENCY: 2 };

// Keep this whole-message match in sync with the offline engine. Never expand
// a short negation across a second clause or treat a question as reassurance.
export function standaloneIncidentDenial(question: string) {
	const match =
		/^(?:tôi|toi|mình|minh|em)\s+(?:không|khong|ko|k)\s+(?:bị|bi)\s+(thương|thuong|tai\s+(?:nạn|nan))[.!]*$/u.exec(
			question.normalize("NFC").trim().toLowerCase()
		);
	if (!match) return null;
	return match[1].startsWith("tai") ? "accident" : "injury";
}

export function assessEmergency(
	question: string,
	previous?: EmergencyAssessment
): EmergencyAssessment {
	const parts = clauses(
		standaloneIncidentDenial(question) ? question.replace(/\b(?:ko|k)\b/iu, "không") : question
	);
	const onTrail = parts.some(trailActivityInProgress);
	let incident: IncidentContext | undefined =
		previous && previous.severity !== "NORMAL" && previous.temporalContext === "CURRENT"
			? { person: previous.affectedPerson, time: "CURRENT" }
			: undefined;
	const findings = parts.map((words) => {
		const finding = evaluate(words, onTrail, incident);
		// A live symptom/injury report supplies the omitted subject in the next clause.
		// Knowledge, past, hypothetical, negated and unrelated clauses clear this scope.
		incident = finding.severity !== "NORMAL" && finding.time === "CURRENT" ? finding : undefined;
		return finding;
	});
	const base = findings.reduce<Finding>(
		(best, item) =>
			rank[item.severity] > rank[best.severity] ||
			(item.severity === best.severity &&
				((item.intent === "EMERGENCY_REQUEST" && best.intent !== "EMERGENCY_REQUEST") ||
					(best.intent === "UNCERTAIN_INTENT" && item.intent !== "UNCERTAIN_INTENT") ||
					(best.time === "UNKNOWN" && item.time !== "UNKNOWN" && best.intent === item.intent) ||
					(best.person === "UNKNOWN" &&
						item.person !== "UNKNOWN" &&
						best.intent === item.intent &&
						best.time === item.time)))
				? item
				: best,
		{
			severity: "NORMAL",
			intent: "UNCERTAIN_INTENT",
			person: "UNKNOWN",
			time: "UNKNOWN",
			signalIds: [],
			reasons: ["STANDARD_FLOW"],
		}
	);
	const words = tokens(question);
	const independentQuestion =
		base.severity === "NORMAL" &&
		(has(words, "knowledge") ||
			has(words, "prevention") ||
			(/\b(?:mai|tomorrow|chuyen di|next trip)\b/u.test(words.map(plainWord).join(" ")) &&
				/\b(?:can|nen|lam gi|chuan bi|what|how|prepare|bring)\b/u.test(
					words.map(plainWord).join(" ")
				)));
	if (
		previous?.severity === "WARNING" &&
		independentQuestion &&
		!signals.some(
			(signal) => signal.level === "EMERGENCY" && previous.matchedSignalIds.includes(signal.id)
		)
	)
		return assessEmergency(question);
	const resolved =
		base.severity !== "EMERGENCY" &&
		words.length > 0 &&
		patterns.resolution.some(
			(phrase) => phrase.exact.length === words.length && matchesAt(words, phrase, 0)
		);
	// A resolution reply uses only its own person and timing, without the closed incident.
	const context = resolved ? evaluate(words, onTrail) : base;
	const active = previous && previous.severity !== "NORMAL" && !resolved ? previous : undefined;
	const keep =
		active &&
		(rank[active.severity] > rank[base.severity] ||
			(active.severity === "WARNING" &&
				base.severity === "WARNING" &&
				(context.person === "UNKNOWN" || context.person === active.affectedPerson)));
	const person = keep
		? active.affectedPerson
		: context.person === "UNKNOWN" && active
			? active.affectedPerson
			: context.person;
	const confirmedCurrent =
		keep &&
		active.severity === "WARNING" &&
		active.clarificationId === "incident_timing" &&
		exactReply(words, currentClarification);
	const recordedOnset =
		keep &&
		active.severity === "WARNING" &&
		active.clarificationId === "incident_onset" &&
		(relativeOnset.test(words.map(plainWord).join(" ")) || exactReply(words, currentClarification));
	const confirmedSerious =
		(confirmedCurrent || recordedOnset) &&
		signals.some(
			(signal) => signal.level === "EMERGENCY" && active.matchedSignalIds.includes(signal.id)
		);
	const severity = confirmedSerious
		? "EMERGENCY"
		: keep
			? active.severity
			: resolved
				? "NORMAL"
				: base.severity;
	const time =
		confirmedCurrent || recordedOnset ? "CURRENT" : keep ? active.temporalContext : context.time;
	const intent =
		confirmedCurrent || confirmedSerious
			? person === "OTHER_PERSON"
				? "THIRD_PARTY_INCIDENT"
				: "ACTIVE_INCIDENT"
			: keep
				? active.intent
				: base.intent;
	const followUp = recordedOnset
		? "incident_onset_recorded"
		: confirmedCurrent
			? "incident_details"
			: keep &&
					active.severity === "WARNING" &&
					active.clarificationId === "incident_new_signs" &&
					base.severity === "WARNING"
				? "incident_onset"
				: keep && active.severity === "WARNING" && active.clarificationId === "incident_details"
					? exactReply(words, negativeClarification)
						? "incident_onset"
						: exactReply(words, positiveClarification)
							? "incident_new_signs"
							: null
					: null;
	const reasons = resolved
		? ["INCIDENT_CONTEXT_UPDATED"]
		: [
				...(confirmedSerious ? ["SERIOUS_SIGNAL"] : []),
				...(keep ? [] : base.reasons),
				...(active ? ["UNRESOLVED_INCIDENT"] : []),
				...(followUp ? ["CLARIFICATION_ANSWER_RECEIVED"] : []),
			];
	const matchedSignalIds = resolved
		? []
		: [
				...new Set([
					...(active?.matchedSignalIds ?? []),
					...findings.flatMap((item) => item.signalIds),
				]),
			];
	return {
		intent,
		severity,
		completeness:
			severity === "NORMAL"
				? "SUFFICIENT"
				: severity === "WARNING"
					? time === "UNKNOWN"
						? "AMBIGUOUS"
						: "INCOMPLETE"
					: person === "UNKNOWN"
						? "INCOMPLETE"
						: "SUFFICIENT",
		affectedPerson: person,
		temporalContext: time,
		matchedSignalIds,
		reasonCodes: reasons,
		protocolId: severity === "NORMAL" ? null : (policy?.routes[severity] ?? null),
		clarificationId:
			severity !== "WARNING"
				? null
				: (followUp ??
					(keep ? active.clarificationId : null) ??
					(time === "UNKNOWN" ? "incident_timing" : "incident_details")),
		policyVersion: policy?.version ?? "unavailable",
	};
}

type LocalizedProtocol = { title: string; guidance: string[]; warnings: string[] };

/** Ordinary symptoms use grounded conversation; urgent or ambiguous danger keeps safety priority. */
export function requiresUrgentSafetyResponse(assessment: EmergencyAssessment): boolean {
	return (
		assessment.severity === "EMERGENCY" ||
		(assessment.severity === "WARNING" &&
			signals.some(
				(signal) => signal.level === "EMERGENCY" && assessment.matchedSignalIds.includes(signal.id)
			))
	);
}

// Recheck the current utterance so retained/mixed-person signals cannot select
// a protocol using the authenticated Camper's profile.
export function personalWarningSignals(question: string): ReadonlySet<string> {
	const parts = clauses(question);
	if (parts.some((words) => has(words, "other"))) return new Set();
	return new Set(
		parts
			.map((words) => evaluate(words))
			.flatMap((finding) =>
				finding.person === "SELF" && finding.time === "CURRENT" && finding.severity === "WARNING"
					? finding.signalIds
					: []
			)
	);
}

export function safetyProtocolReference(severity: EmergencySeverity) {
	return severity === "NORMAL" ? null : (policy?.routes[severity] ?? null);
}

type PolicyProtocol = FullSafetyPolicy["protocols"][number] & {
	locales: Record<string, LocalizedProtocol>;
};
const protocolEntries: readonly PolicyProtocol[] = policy?.protocols ?? [];

export function approvedSafetyProtocol(id: string | null, locale: string) {
	const protocol = protocolEntries.find(
		(entry) => entry.id === id && entry.reviewStatus === "APPROVED"
	);
	if (!protocol || !currentSafetyReview({ ...protocol, status: protocol.reviewStatus }))
		return null;
	const copy = protocol.locales[locale.split("-")[0]] ?? protocol.locales.vi;
	return copy ? { id: protocol.id, version: protocol.version, ...copy } : null;
}

export const fullEmergencyPolicyAvailable = policy !== null;
export const emergencySafetyReleaseApproved = fullSafetyReleaseReady(policy);

export function emergencySafetyAvailability(
	env = process.env,
	safetyPolicy = policy,
	now = Date.now()
) {
	const configured = env.CTMS_DEPLOYMENT_ENV;
	const deploymentEnvironment =
		configured === "development" || configured === "test" || configured === "production"
			? configured
			: configured === undefined
				? "unconfigured"
				: "invalid";
	const preview = env.AI_EMERGENCY_SAFETY_PREVIEW_ENABLED;
	const validPreview = preview === undefined || preview === "false" || preview === "true";
	const validEnvironment =
		deploymentEnvironment !== "unconfigured" && deploymentEnvironment !== "invalid";
	const safetyPreviewEligible =
		validPreview &&
		preview === "true" &&
		(deploymentEnvironment === "development" || deploymentEnvironment === "test");
	const fullSafetyReleaseReadyNow = fullSafetyReleaseReady(safetyPolicy, now);
	return {
		deploymentEnvironment,
		safetyPreviewEligible,
		fullPolicyAvailable: safetyPolicy !== null,
		fullSafetyReleaseReady: fullSafetyReleaseReadyNow,
		safetyEnabled:
			validEnvironment &&
			validPreview &&
			safetyPolicy !== null &&
			(fullSafetyReleaseReadyNow || safetyPreviewEligible),
	};
}

export const emergencySafetyEnabled = () => emergencySafetyAvailability().safetyEnabled;

export function blocksEmergencyConflictingOutput(answer: string) {
	return clauses(answer).some((words) => has(words, "unsupportedOutput"));
}

export function emergencySafetyFallback(locale: string) {
	return approvedSafetyProtocol(policy?.routes.fallback ?? null, locale);
}
