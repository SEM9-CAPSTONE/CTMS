import policy from "./emergency-baseline-policy.json";
import { currentSafetyReview } from "./emergency-policy-review";

export const baselineVersion = policy.version;
export const baselineProtocolId = "emergency-baseline-escalation";

function plain(text: string) {
	return text.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/đ/gu, "d");
}

/** Pending rules may withhold inference. Only a current approval permits escalation copy. */
export function baselineDisposition(question: string): "EMERGENCY" | "HOLD" | null {
	const clauses = plain(question).split(
		/[.!?;,\n。！？；，]+|\b(?:but|however|nhung|tuy nhien)\b|\b(?:and (?=now\b)|va (?=bay gio\b))/u
	);
	let hold = false;
	for (const clause of clauses) {
		const words = ` ${clause.replace(/[^a-z0-9]+/gu, " ").trim()} `;
		const contains = (phrases: string[]) => phrases.some((phrase) => words.includes(` ${phrase} `));
		if (contains(policy.personalized)) hold = true;
		const nonActive =
			policy.nonActive.some((phrase) => words.startsWith(` ${phrase} `)) ||
			contains(["yesterday", "hom qua", "da het"]);
		if (nonActive && !contains(policy.current)) {
			if (contains(policy.contextual) && /\b(?:not sure if|khong ro|khong chac)\b/u.test(words))
				hold = true;
			continue;
		}
		const affirmative = (phrases: string[]) =>
			phrases.some((phrase) => {
				const match = ` ${phrase} `;
				for (let at = words.indexOf(match); at >= 0; at = words.indexOf(match, at + 1)) {
					const before = words.slice(0, at).trimEnd();
					if (!policy.negation.some((negative) => before.endsWith(` ${negative}`))) return true;
				}
				return false;
			});
		if (affirmative(policy.critical)) return "EMERGENCY";
		if (affirmative(policy.contextual)) {
			if (contains(policy.current)) return "EMERGENCY";
			hold = true;
		}
	}
	return hold ? "HOLD" : null;
}

export function approvedBaselineProtocol(locale: string, now = Date.now()) {
	if (!currentSafetyReview(policy.review, now) || !policy.review.evaluationReference) return null;
	const copy = locale.split("-")[0] === "en" ? policy.locales.en : policy.locales.vi;
	return { id: baselineProtocolId, version: 1, ...copy };
}
