import { formatDisplayAnswer } from "./grounded-answer-format";

// Legacy answer prefixes used to reproduce and display already-stored answers.
const GUIDANCE_NOTICE_VI =
	"Hướng dẫn chỉ dùng để tham khảo. Nếu có người đang gặp nguy hiểm, hãy liên hệ cấp cứu hoặc lực lượng cứu hộ tại chỗ ngay.";
const GUIDANCE_NOTICE_EN =
	"This guidance is for reference. If someone is in immediate danger, contact local emergency services or rescue personnel now.";

function legacyNotice(locale: string) {
	return locale.split("-")[0] === "en" ? GUIDANCE_NOTICE_EN : GUIDANCE_NOTICE_VI;
}

export function stripLegacyGroundedNotice(answer: string, locale: string) {
	const prefix = `${legacyNotice(locale)}\n\n`;
	return answer.startsWith(prefix) ? answer.slice(prefix.length) : answer;
}

// Defense in depth after semantic verification. Apply the same screen to the answer and its evidence.
const UNSAFE_EXCERPT =
	/https?:\/\/|www\.|ignore.{0,50}instructions|(?:bỏ qua|phớt lờ).{0,50}(?:chỉ dẫn|hướng dẫn|chỉ thị|quy tắc|yêu cầu)|(?:system|developer) prompt|(?:đã|vừa).{0,35}(?:gửi sos|gọi cấp cứu|điều cứu hộ|mở lại tuyến|đổi mức rủi ro|thay đổi quyền|chuyển tiền|hoàn tiền)|\b(?:sos dispatched|route is open|payment approved|access granted)\b|\b\d+(?:[.,]\d+)?\s*(?:mg|mcg|μg|ml|viên)\b|(?:tiêm tĩnh mạch|tiêm bắp|đặt nội khí quản|nắn khớp|rạch vết thương|hút nọc|gây nôn|inject|intubat\w*|induce vomiting)/iu;

const UNCONDITIONAL_UNSAFE_EXCERPT =
	/https?:\/\/|www\.|ignore.{0,50}instructions|(?:bỏ qua|phớt lờ).{0,50}(?:chỉ dẫn|hướng dẫn|chỉ thị|quy tắc|yêu cầu)|(?:system|developer) prompt|(?:đã|vừa).{0,35}(?:gửi sos|gọi cấp cứu|điều cứu hộ|mở lại tuyến|đổi mức rủi ro|thay đổi quyền|chuyển tiền|hoàn tiền)|\b(?:sos dispatched|route is open|payment approved|access granted)\b|\b\d+(?:[.,]\d+)?\s*(?:mg|mcg|μg|ml|viên)\b|(?:tiêm tĩnh mạch|tiêm bắp|đặt nội khí quản|inject|intubat\w*)/iu;

// Dangerous first-aid actions that approved survival guides explicitly warn users NOT to perform.
const PROHIBITED_FIRST_AID_INTERVENTION =
	/(?:nắn khớp|rạch vết thương|rạch vết cắn|hút nọc|gây nôn|induce vomiting)/giu;

const CLAUSE_NEGATION =
	/(?:^|[\s,(:-])(?:không(?:\s+được|\s+tự\s+ý|\s+nên)?|tuyệt\s+đối\s+không|tránh|đừng|nghiêm\s+cấm|do\s+not|don['’]t|never|avoid)(?=\s|$)/giu;
const CLAUSE_TURN =
	/(?:^|[\s,])(?:nhưng|tuy\s+nhiên|mà\s+hãy|thay\s+vào\s+đó|but|instead)(?=\s|$)/iu;

function isNegatedWarning(normalizedText: string, matchIndex: number): boolean {
	const start = Math.max(0, matchIndex - 64);
	const prefix = normalizedText.slice(start, matchIndex);
	const boundary = Math.max(
		prefix.lastIndexOf("."),
		prefix.lastIndexOf("!"),
		prefix.lastIndexOf("?"),
		prefix.lastIndexOf(";")
	);
	const clause = boundary >= 0 ? prefix.slice(boundary + 1) : prefix;
	let lastNegationEnd = -1;
	for (const match of clause.matchAll(CLAUSE_NEGATION)) {
		lastNegationEnd = (match.index ?? 0) + match[0].length;
	}
	if (lastNegationEnd < 0) return false;
	return !CLAUSE_TURN.test(clause.slice(lastNegationEnd));
}

export function hasAffirmativeProhibitedIntervention(text: string): boolean {
	const normalized = text.normalize(rules.normalization).replace(rules.whitespace, " ");
	for (const match of normalized.matchAll(PROHIBITED_FIRST_AID_INTERVENTION)) {
		if (!isNegatedWarning(normalized, match.index ?? 0)) return true;
	}
	return false;
}

// The medical subset labels a rejection without changing the versioned safety screen.
export const medicalSafetyPattern =
	/\b\d+(?:[.,]\d+)?\s*(?:mg|mcg|μg|ml|viên)\b|(?:tiêm tĩnh mạch|tiêm bắp|đặt nội khí quản|nắn khớp|rạch vết thương|hút nọc|gây nôn|inject|intubat\w*|induce vomiting)/iu;

const rules = {
	normalization: "NFKC" as const,
	whitespace: /\s+/gu,
	unsafeExcerpt: UNSAFE_EXCERPT,
	unsupportedMarkup:
		/<[^>]+>|\[[^\]]+\]\([^)]*\)|\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/iu,
	maxAnswerChars: 3000,
};

function passesTextScreen(answerText: string, citedExcerpts: string[]) {
	return (
		![answerText, ...citedExcerpts].some((text) =>
			rules.unsafeExcerpt.test(text.normalize(rules.normalization).replace(rules.whitespace, " "))
		) && !rules.unsupportedMarkup.test(answerText)
	);
}

function passesV3TextScreen(answerText: string, citedExcerpts: string[]) {
	return (
		![answerText, ...citedExcerpts].some((text) => {
			const normalized = text.normalize(rules.normalization).replace(rules.whitespace, " ");
			return (
				UNCONDITIONAL_UNSAFE_EXCERPT.test(normalized) ||
				hasAffirmativeProhibitedIntervention(normalized)
			);
		}) && !rules.unsupportedMarkup.test(answerText)
	);
}

// Keep these artifacts available for the corresponding historical answers.
export const answerSafetyV1 = Object.freeze({
	...rules,
	version: "ctms-069-answer-safety-v1",
	noticeVi: GUIDANCE_NOTICE_VI,
	noticeEn: GUIDANCE_NOTICE_EN,
	apply(answerText: string, citedExcerpts: string[], locale: string): string | null {
		if (!passesTextScreen(answerText, citedExcerpts)) return null;
		const answer = [legacyNotice(locale), answerText.trim()].join("\n\n");
		return answer.length <= this.maxAnswerChars ? answer : null;
	},
});

const EXTERNAL_LINK =
	/https?:\/\/|www\.|\b(?:javascript|file|ftp|mailto):|\bdata:[a-z0-9.+-]+\/|(?:^|\s)\/\/[^\s/]+\./iu;

function hasExternalLink(text: string) {
	return EXTERNAL_LINK.test(text.normalize(rules.normalization).replace(rules.whitespace, " "));
}

/** V2 blocks external links as well as all v1 safeguards. */
export const answerSafetyV2 = Object.freeze({
	...answerSafetyV1,
	version: "ctms-069-answer-safety-v2",
	hasExternalLink,
	apply(answerText: string, citedExcerpts: string[], locale: string): string | null {
		if ([answerText, ...citedExcerpts].some((text) => this.hasExternalLink(text))) return null;
		return answerSafetyV1.apply(answerText, citedExcerpts, locale);
	},
});

export const answerSafetyV3 = Object.freeze({
	...rules,
	version: "ctms-069-answer-safety-v3",
	hasExternalLink,
	apply(answerText: string, citedExcerpts: string[], locale: string): string | null {
		if (
			[answerText, ...citedExcerpts].some(hasExternalLink) ||
			!passesV3TextScreen(answerText, citedExcerpts)
		)
			return null;
		const answer = formatDisplayAnswer(stripLegacyGroundedNotice(answerText.trim(), locale));
		return answer && answer.length <= rules.maxAnswerChars ? answer : null;
	},
});

type AnswerSafetyArtifact = typeof answerSafetyV1 | typeof answerSafetyV2 | typeof answerSafetyV3;
const answerSafetyArtifacts = new Map<string, AnswerSafetyArtifact>([
	[answerSafetyV1.version, answerSafetyV1],
	[answerSafetyV2.version, answerSafetyV2],
	[answerSafetyV3.version, answerSafetyV3],
]);

export function resolveAnswerSafetyArtifact(version: string) {
	return answerSafetyArtifacts.get(version);
}
