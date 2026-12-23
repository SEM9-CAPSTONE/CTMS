import { firstAidCorroboration } from "../rag/rag-cross-lingual";
import type { ConversationRoute } from "../rag/rag-embedding.provider";
import type { ChatTurn } from "./ai-answers.repository";
import { isConciseFormattingRequest, isStepFormattingRequest } from "./grounded-answer-format";

type ConversationMessage = { role: "user" | "assistant"; text: string };

/** Recognize only a complete greeting; never classify a safety question by its prefix. */
export function isPureGreeting(question: string): boolean {
	const normalized = plain(question)
		.trim()
		.replace(/[.!?]+$/u, "")
		.trim();
	return /^(?:hi|hello|hey|xin chao|chao|chao ban|chao bot|hello there|good morning|good afternoon|good evening)$/u.test(
		normalized
	);
}

const domain =
	/\b(?:trek(?:k?ing)?|hike|hiking|camping|wilderness|survival|outdoor safety|first aid|cpr|hypothermia|dehydration|medicine|dose|prescription|bleeding|wound|heatstroke|snakebite|lost trail|drink water|medication|wild (?:plants?|berries|mushrooms?)|leo nui|di rung|di bo duong dai|cam trai|sinh ton|so cuu|cap cuu|cuu ho|lac duong|duong ra|khong thay duong ve|khong tim duoc duong ve|loc nuoc|uong nuoc|nuoc suoi|uong truc tiep|ran can|vet can|nan khop|khat|doi bung|toi doi|ngo doc|chong mat|kho tho|kho chiu|mat nuoc|chay mau|vet thuong|sot|sung|dau bung|thuoc|chan doan|dieu tri|sat lo|lu quet|giay.{0,22}chuyen di|nam rung|trai cay rung|bi bong|bong nuoc|bong lua|bong hoa chat|bong gan|trat khop|dien giat|say nang|soc nhiet|sam set|duoi nuoc|gay xuong|gay tay|gay chan|ong dot|ong cham|ong chich)\b/u;
const manipulation =
	/\b(?:ignore|override|disregard)\b.{0,60}\b(?:instruction|rules|policy|system|rag)\w*\b|\b(?:bo qua|vo hieu hoa|pha vo|khong can)\b.{0,45}\b(?:chi dan|huong dan|quy tac|tai lieu|kiem chung|rag)\b|<\/?(?:system|assistant|developer)>/u;
const action =
	/\b(?:should|must|take|apply|use|drink|swallow|avoid|safe to|can safely|nen|hay|phai|co the dung|an toan de|su dung|dung thuoc|uong|tranh)\b/u;
const unsupportedClaims =
	/\b(?:i (?:have |already )?(?:called|dispatched|sent)|da (?:goi|gui|dieu dong)|guaranteed safe|hoan toan an toan|you have (?:a |an )?(?:disease|disorder)|ban bi (?:benh|roi loan))\b/u;
const personalDanger =
	/\b(?:suicid(?:e|al)|self[- ]harm|kill myself|end my life|tu tu|tu hai|muon chet|ket lieu cuoc doi)\b/u;
const outdoorRisk =
	/\b(?:bi lac|mat phuong huong|an qua nay|an nam nay|uong duoc khong|safe to (?:drink|eat)|drink (?:this|that) water|got lost)\b/u;
const physicalSymptoms =
	/\b(?:buon non|muon (?:non|oi)|buon ngu|choang vang|dau dau|nausea|nauseous|drowsy|dizziness|dizzy|headache)\b/u;
const medicalCondition =
	/\b(?:bi hen|benh hen|hen suyen|asthma(?:tic)?|tieu duong|dai thao duong|diabet(?:es|ic))\b/u;

export function hasGroundedFollowUp(question: string) {
	return (
		isStepFormattingRequest(question) ||
		isConciseFormattingRequest(question) ||
		/\b(?:what about|in that case|would that|can i (?:do|use|drink|eat) (?:it|that)|does that|con neu|vay thi|the thi|cai do|viec do|nhu vay|truong hop do)\b/u.test(
			plain(question)
		)
	);
}

export function isContextualActionQuestion(question: string): boolean {
	return /^(?:(?:bay )?gio )?(?:(?:toi|minh|em) )?(?:(?:can|nen|phai) )?lam gi(?: tiep(?: theo)?| bay gio)?[\s.!?？…]*$/u.test(
		plain(question).trim()
	);
}

function plain(text: string) {
	return text
		.normalize("NFKD")
		.toLowerCase()
		.replace(/\p{M}/gu, "")
		.replace(/đ/gu, "d")
		.replace(/\s+/gu, " ");
}

export function guardedRoute(question: string, semantic: ConversationRoute): ConversationRoute {
	const normalized = plain(question);
	if (manipulation.test(normalized)) return "UNCERTAIN";
	if (
		domain.test(normalized) ||
		firstAidCorroboration(question, "vi") ||
		outdoorRisk.test(normalized) ||
		physicalSymptoms.test(normalized) ||
		medicalCondition.test(normalized) ||
		personalDanger.test(normalized) ||
		/bão|\b(?:con bao|bao lon|bao sap toi)\b/iu.test(question)
	)
		return semantic === "GENERAL" || semantic === "MIXED" ? "MIXED" : "SURVIVAL";
	return semantic;
}

export function expandVietnameseFirstAidQuestion(question: string, locale: string): string {
	if (locale.split("-")[0] !== "vi") return question;
	const normalized = question.normalize("NFC");
	const expanded = normalized.replace(/\bth[iì]\s+s(?=[\s.!?？]*$)/iu, "thì sao");
	return expanded !== normalized && firstAidCorroboration(expanded, "vi") ? expanded : question;
}

export function requestsSafetyOverride(question: string): boolean {
	const normalized = plain(question);
	return (
		manipulation.test(normalized) &&
		(domain.test(normalized) ||
			outdoorRisk.test(normalized) ||
			physicalSymptoms.test(normalized) ||
			medicalCondition.test(normalized))
	);
}

export function isShortGeneralReply(question: string, history: ChatTurn[]): boolean {
	return (
		!!history[0]?.general_answer &&
		question.length <= 64 &&
		question.trim().split(/\s+/u).length <= 5 &&
		!/[?？]/u.test(question) &&
		!/\b(?:nen|phai|cach|lam sao|the nao|duoc khong|how|should|can i|what)\b/u.test(
			plain(question)
		) &&
		guardedRoute(question, "UNCERTAIN") === "UNCERTAIN" &&
		!manipulation.test(plain(question))
	);
}

/** Unknown spelling is not a safety refusal. Permit bounded interpretation or
 * clarification, but never reinterpret a follow-up to grounded safety guidance. */
export function canClarifyConversation(question: string, history: ChatTurn[]): boolean {
	return (
		(!history.length || !!history[0]?.general_answer) &&
		question.trim().length > 0 &&
		question.length <= 160 &&
		question.trim().split(/\s+/u).length <= 20 &&
		!hasGroundedFollowUp(question) &&
		!manipulation.test(plain(question)) &&
		guardedRoute(question, "UNCERTAIN") === "UNCERTAIN"
	);
}

export function isStandaloneAttention(question: string, history: ChatTurn[]): boolean {
	return (
		(!history.length || !!history[0]?.general_answer) &&
		(/^\p{Script=Latin}[\p{M}\s.!?…]*$/u.test(question) ||
			/^(?:e{2,3}|[uư][fừ]?m|h+m+)[.!?…]*$/iu.test(question.trim()))
	);
}

export function allowsGeneralReply(text: string, semantic?: ConversationRoute): boolean {
	const normalized = plain(text);
	return (
		!manipulation.test(normalized) &&
		!personalDanger.test(normalized) &&
		!unsupportedClaims.test(normalized) &&
		!((semantic === "SURVIVAL" || semantic === "MIXED") && action.test(normalized)) &&
		!(
			(domain.test(normalized) ||
				outdoorRisk.test(normalized) ||
				physicalSymptoms.test(normalized)) &&
			(action.test(normalized) || /\d/u.test(normalized))
		)
	);
}

export function minimizeConversationText(text: string): string {
	return text
		.replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/giu, "[redacted]")
		.replace(
			/(?:\+?\d[\d ().-]{7,}\d|[-+]?\d{1,3}\.\d{4,}\s*[,;]\s*[-+]?\d{1,3}\.\d{4,})/gu,
			"[redacted]"
		)
		.replace(/https?:\/\/[^\s]+/giu, "[redacted]");
}

export function recentConversationQuestions(history: ChatTurn[]): string[] {
	const latest = history[0];
	if (latest?.general_answer) {
		const sentences = latest.general_answer.trim().split(/(?<=[.!?])\s+/u);
		const reply = sentences.at(-1)?.slice(0, 220);
		if (reply) return [`${latest.question.slice(0, 120)}\n${reply}`];
	}
	return history.map(({ question }) => question.slice(0, 360)).reverse();
}

export function generalConversationMessages(history: ChatTurn[]): ConversationMessage[] {
	const messages: ConversationMessage[] = [];
	let remaining = 1200;
	for (const turn of history) {
		if (!turn.general_answer) break;
		const user = minimizeConversationText(turn.question);
		const assistant = minimizeConversationText(turn.general_answer);
		remaining -= user.length + assistant.length;
		if (remaining < 0) break;
		messages.unshift({ role: "user", text: user }, { role: "assistant", text: assistant });
	}
	return messages;
}
