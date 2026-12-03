import { createHash, createHmac } from "node:crypto";
import { Injectable, type OnModuleDestroy } from "@nestjs/common";
// biome-ignore lint/style/useImportType: Nest injection
import { ConfigService } from "@nestjs/config";
import Redis from "ioredis";
import type { RagEvidenceRef } from "../rag/rag.types";
import { answerSafetyV3 } from "./ai-answer-safety-v1";
import { parseGeneration } from "./ai-answers.policy";
import { AI_PROMPT_VERSION, type GenerationResult } from "./ai-answers.types";

// Full-question patterns admit only general instructional intents. The entire
// question remains part of the key; these patterns never make two questions equivalent.
const PUBLIC_QUESTIONS = {
	en: /^(?:(?:according to (?:the )?(?:first aid (?:guide|leaflet)|hse (?:first aid )?leaflet),? )?(?:does|can) (?:the )?(?:hse )?(?:first aid (?:at work )?(?:guide|leaflet|guidance)|(?:guide|leaflet) on first aid at work) (?:replace|substitute for) (?:effective |formal )?(?:first aid )?training|what (?:should|must) (?:i|a hiker) (?:share with|tell|send to) (?:my|a|their) trusted contact before (?:a (?:hike|hiking trip|trek)|hiking)|what (?:should|must) (?:a first aider|first aiders) do before approaching (?:a casualty|an injured person))\??$/iu,
	vi: /^(?:(?:tài liệu|hướng dẫn) sơ cứu(?: nơi làm việc| tại nơi làm việc| cơ bản)? có (?:thể )?thay thế (?:việc )?(?:đào tạo|tập huấn|huấn luyện) sơ cứu không|trước khi đi (?:bộ đường dài|rừng|trekking|leo núi),? (?:tôi |người đi )?(?:nên|cần) (?:báo cho|chia sẻ với) (?:người thân|người nhà|người liên hệ) (?:những )?thông tin gì(?: về chuyến đi)?|(?:người sơ cứu )?cần làm gì trước khi tiếp cận (?:người bị nạn|nạn nhân))\??$/iu,
};
const GENERAL_SCENE_ASSESSMENT = {
	en: /^what does (?:basic )?first aid(?: at work)? (?:say|recommend) about assessing the (?:scene|situation) before (?:helping|giving first aid)\??$/iu,
	vi: /^(?:theo (?:tài liệu|hướng dẫn) sơ cứu,? )?cần (?:chuẩn bị ra sao để )?đánh giá tình huống(?: và làm khu vực an toàn)? trước khi (?:giúp người bị nạn|sơ cứu)\??$/iu,
};

export function cacheableQuestion(question: string, locale: string) {
	const normalized = question.normalize("NFC").replace(/\s+/gu, " ").trim();
	const language = locale.split("-")[0];
	return (language === "vi" || language === "en") &&
		(PUBLIC_QUESTIONS[language].test(normalized) ||
			GENERAL_SCENE_ASSESSMENT[language].test(normalized))
		? normalized
		: undefined;
}

type Verified = Extract<GenerationResult, { status: "ANSWERED" }>;
type Work = { promise: Promise<GenerationResult>; abort: AbortController; waiters: number };

@Injectable()
export class VerifiedAnswerCache implements OnModuleDestroy {
	private readonly redis?: Redis;
	private readonly signatureKey?: string;
	private readonly model?: string;
	private readonly active = new Map<string, Work>();

	constructor(config: ConfigService) {
		const url = config.get<string>("REDIS_URL");
		const secret = config.get<string>("JWT_SECRET");
		const model = config.get<string>("AI_SURVIVAL_MODEL")?.trim();
		if (
			config.get("AI_SURVIVAL_VERIFIED_CACHE_ENABLED") === "true" &&
			config.get("AI_SURVIVAL_PROVIDER") === "gemini" &&
			model &&
			url &&
			secret
		) {
			this.model = model;
			this.signatureKey = secret;
			this.redis = new Redis(url, {
				lazyConnect: true,
				connectTimeout: 250,
				commandTimeout: 125,
				maxRetriesPerRequest: 0,
				retryStrategy: () => 1000,
			});
			this.redis.on("error", () => undefined);
		}
	}

	key(
		body: string,
		evidence: RagEvidenceRef[],
		retrievalVersion: string,
		emergencyVersion: string
	) {
		if (!this.redis) return;
		const fingerprint = createHash("sha256")
			.update(
				JSON.stringify([
					body,
					evidence,
					retrievalVersion,
					AI_PROMPT_VERSION,
					answerSafetyV3.version,
					emergencyVersion,
					this.model,
				])
			)
			.digest("hex");
		return `ctms:ai:verified:v1:${fingerprint}`;
	}

	private sign(key: string, value: string) {
		return createHmac("sha256", this.signatureKey ?? "")
			.update(key)
			.update("\0")
			.update(value)
			.digest("hex");
	}

	async read(key: string): Promise<Verified | undefined> {
		try {
			const raw = await this.redis?.get(key);
			if (!raw || raw.length > 8192 || this.sign(key, raw.slice(65)) !== raw.slice(0, 64)) return;
			const result = parseGeneration(JSON.parse(raw.slice(65)));
			if (result.status === "ANSWERED" && this.matches(result)) return result;
		} catch {
			// A missing or unavailable cache is a miss.
		}
	}

	async remember(key: string, answer: Verified) {
		if (!this.matches(answer)) return;
		try {
			const value = JSON.stringify(answer);
			await this.redis?.set(key, `${this.sign(key, value)}:${value}`, "EX", 300);
		} catch {
			// Cache failure must not change an already verified answer.
		}
	}

	private matches(answer: Verified) {
		return (
			answer.provider === "gemini" &&
			answer.promptVersion === AI_PROMPT_VERSION &&
			answer.model === this.model &&
			answer.trace.requestedModel === this.model &&
			answer.trace.verificationModel === this.model
		);
	}

	coalesce(
		key: string,
		signal: AbortSignal,
		start: (signal: AbortSignal) => Promise<GenerationResult>
	) {
		if (signal.aborted) return Promise.reject(signal.reason);
		let work = this.active.get(key);
		if (!work || work.abort.signal.aborted) {
			if (this.active.size >= 128) return start(signal);
			const abort = new AbortController();
			const created: Work = {
				abort,
				waiters: 0,
				promise: Promise.resolve().then(() => start(abort.signal)),
			};
			this.active.set(key, created);
			work = created;
			const remove = () => {
				if (this.active.get(key) === created) this.active.delete(key);
			};
			void created.promise.then(remove, remove);
		}
		const joined = work;
		joined.waiters++;
		return new Promise<GenerationResult>((resolve, reject) => {
			const leave = () => {
				signal.removeEventListener("abort", cancel);
				if (--joined.waiters === 0 && this.active.get(key) === joined) joined.abort.abort();
			};
			const cancel = () => {
				leave();
				reject(signal.reason);
			};
			signal.addEventListener("abort", cancel, { once: true });
			void joined.promise.then(
				(answer) => {
					if (!signal.aborted) {
						leave();
						resolve(answer);
					}
				},
				(error: unknown) => {
					if (!signal.aborted) {
						leave();
						reject(error);
					}
				}
			);
		});
	}

	onModuleDestroy() {
		this.redis?.disconnect();
	}
}
