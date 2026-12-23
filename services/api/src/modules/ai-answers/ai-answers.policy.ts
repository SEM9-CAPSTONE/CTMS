import {
	BadRequestException,
	ForbiddenException,
	ServiceUnavailableException,
} from "@nestjs/common";
import type { AuthenticatedUser } from "../auth/jwt.strategy";
import { contextBlocks } from "../rag/rag-context";
import { MAX_CONTEXT_BLOCKS, RAG_LOCALE_PATTERN, type RagResult } from "../rag/rag.types";
import { UserRole, UserStatus } from "../users/entities/user.entity";
import { answerSafetyV3, medicalSafetyPattern } from "./ai-answer-safety-v1";
import {
	AI_PROMPT_VERSION,
	CONVERSATIONAL_AI_PROMPT_VERSION,
	GENERATION_REFUSAL_REASONS,
	type GenerationResult,
	LEGACY_AI_PROMPT_VERSION,
	MAX_AI_PAYLOAD_BYTES,
	MAX_GENERATED_ANSWER_CHARS,
	PREVIOUS_AI_PROMPT_VERSION,
} from "./ai-answers.types";
import { MODEL_IDENTIFIER, parseProviderInferenceTrace } from "./ai-inference-trace";
import { publisherEvidenceText } from "./ai-publisher-evidence";
import { stripPdfFigureArtifacts } from "./grounded-answer-format";

const MAX_CITED_CHUNKS = 5;

export function invalidQuery() {
	return new BadRequestException({ code: "AI_INVALID_QUESTION" });
}

export function ensureCamper(actor: AuthenticatedUser) {
	const allowed = actor.roles.includes(UserRole.CAMPER) || actor.roles.includes(UserRole.PORTER);
	if (actor.status !== UserStatus.ACTIVE || !allowed) {
		throw new ForbiddenException({ code: "AI_FORBIDDEN" });
	}
}

export function aiUnavailable(code = "AI_UNAVAILABLE") {
	return new ServiceUnavailableException({ code });
}

export function generationInput(
	rag: Extract<RagResult, { status: "GROUNDED" }>,
	question: string,
	locale: string
) {
	const { selectedChunks, context, contextTokenCount, retrievalConfigVersion } = rag;
	const blocks = contextBlocks(selectedChunks);
	if (
		!selectedChunks.length ||
		selectedChunks.length > MAX_CONTEXT_BLOCKS ||
		new Set(selectedChunks.map(({ chunkId }) => chunkId)).size !== selectedChunks.length ||
		blocks.length !== selectedChunks.length ||
		context !== `[${blocks.join(",")}]` ||
		!Number.isInteger(contextTokenCount) ||
		contextTokenCount < 1 ||
		!retrievalConfigVersion ||
		retrievalConfigVersion.length > 100 ||
		!rag.retrievalSettings.locales.includes(locale) ||
		selectedChunks.some(
			({ source, locations }) =>
				!RAG_LOCALE_PATTERN.test(source.locale) ||
				!rag.retrievalSettings.sourceLocales.includes(source.locale) ||
				!locations.length
		)
	)
		throw aiUnavailable("RETRIEVAL_UNAVAILABLE");
	const evidence = selectedChunks.map(({ chunkId, source, headings, content, publisherUrl }) => {
		const projectedContent = publisherEvidenceText(content, publisherUrl);
		const cleanedContent = stripPdfFigureArtifacts(projectedContent) || projectedContent;
		const cleanedHeadings = headings
			.filter((heading) => !content.split(/\r?\n/u).some((line) => line.trim() === heading.trim()))
			.map((heading) => {
				const projected = publisherEvidenceText(heading, publisherUrl);
				return stripPdfFigureArtifacts(projected) || projected;
			})
			.filter((heading) => heading.trim().length > 0);
		return {
			chunkId,
			locale: source.locale,
			headings: cleanedHeadings,
			content: cleanedContent,
		};
	});
	if (evidence.some(({ content }) => !content.trim())) return null;
	const body = JSON.stringify({ question, locale, evidence });
	return Buffer.byteLength(body) <= MAX_AI_PAYLOAD_BYTES ? body : null;
}

export function parseGeneration(value: unknown): GenerationResult {
	if (!value || typeof value !== "object") throw aiUnavailable();
	const result = value as Record<string, unknown>;
	if (result.status === "INSUFFICIENT_CONTEXT") {
		if (Object.keys(result).length === 1) return { status: result.status };
		if (Object.keys(result).length === 2 && result.reason === "GENERATION_TOKEN_BUDGET")
			return { status: result.status, reason: result.reason };
		throw aiUnavailable();
	}
	if (result.status === "REFUSED") {
		if (Object.keys(result).length === 1) return { status: result.status };
		const reason = GENERATION_REFUSAL_REASONS.find((value) => value === result.reason);
		if (reason && Object.keys(result).length === 2) return { status: result.status, reason };
		throw aiUnavailable();
	}
	const { answerText, usedEvidenceIds, provider, model, promptVersion } = result;
	if (
		result.status !== "ANSWERED" ||
		Object.keys(result).length !== 7 ||
		typeof answerText !== "string" ||
		!answerText.trim() ||
		answerText.length > MAX_GENERATED_ANSWER_CHARS ||
		answerText.includes("\0") ||
		!Array.isArray(usedEvidenceIds) ||
		usedEvidenceIds.length < 1 ||
		usedEvidenceIds.length > MAX_CITED_CHUNKS ||
		new Set(usedEvidenceIds).size !== usedEvidenceIds.length ||
		!usedEvidenceIds.every(
			(id): id is string =>
				typeof id === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)
		) ||
		(provider !== "openai" && provider !== "gemini" && provider !== "groq") ||
		typeof model !== "string" ||
		!MODEL_IDENTIFIER.test(model) ||
		(promptVersion !== AI_PROMPT_VERSION &&
			promptVersion !== CONVERSATIONAL_AI_PROMPT_VERSION &&
			promptVersion !== PREVIOUS_AI_PROMPT_VERSION &&
			promptVersion !== LEGACY_AI_PROMPT_VERSION)
	)
		throw aiUnavailable();
	const trace = parseProviderInferenceTrace(result.trace, provider);
	if (!trace) throw aiUnavailable();
	return { status: "ANSWERED", answerText, usedEvidenceIds, provider, model, promptVersion, trace };
}

export function groundedAnswer(
	generation: Extract<GenerationResult, { status: "ANSWERED" }>,
	chunks: Extract<RagResult, { status: "GROUNDED" }>["selectedChunks"],
	locale: string,
	onRejected?: (
		reason: "MEDICAL_SAFETY_REJECTED" | "CITATION_REJECTED" | "ANSWER_SAFETY_REJECTED"
	) => void
) {
	const byId = new Map(chunks.map((chunk) => [chunk.chunkId, chunk]));
	const cited = generation.usedEvidenceIds.map((id) => {
		const chunk = byId.get(id);
		if (!chunk) {
			onRejected?.("CITATION_REJECTED");
			throw aiUnavailable();
		}
		return chunk;
	});
	const excerpts = cited.map(({ content, publisherUrl }) =>
		publisherEvidenceText(content, publisherUrl)
	);
	const normalize = (text: string) =>
		text.normalize(answerSafetyV3.normalization).replace(answerSafetyV3.whitespace, " ");
	const sourceHasLink = [
		...excerpts,
		...cited.flatMap(({ headings, publisherUrl }) =>
			headings.map((heading) => publisherEvidenceText(heading, publisherUrl))
		),
	].some((text) => answerSafetyV3.hasExternalLink(text));
	const answer = answerSafetyV3.apply(generation.answerText, excerpts, locale);
	if (answer !== null && !sourceHasLink) return { answer, cited };
	onRejected?.(
		[generation.answerText, ...excerpts].some((text) => medicalSafetyPattern.test(normalize(text)))
			? "MEDICAL_SAFETY_REJECTED"
			: sourceHasLink || excerpts.some((text) => answerSafetyV3.unsafeExcerpt.test(normalize(text)))
				? "CITATION_REJECTED"
				: "ANSWER_SAFETY_REJECTED"
	);
	return null;
}
