import { createHash } from "node:crypto";
import {
	ForbiddenException,
	Inject,
	Injectable,
	Logger,
	NotFoundException,
	Optional,
	UnprocessableEntityException,
} from "@nestjs/common";
import { evaluateTripBookingEligibility } from "../bookings/trip-booking-eligibility";
import type { TripSummaryResponseDto } from "../trips/dto/trip-response.dto";
// biome-ignore lint/style/useImportType: constructor-injected by NestJS DI, needs design:paramtypes metadata at runtime
import { TripsRepository } from "../trips/repositories/trips.repository";
import { TripWeatherForecastStatus } from "../weather/entities/trip-weather-forecast.entity";
// biome-ignore lint/style/useImportType: constructor-injected by NestJS DI, needs design:paramtypes metadata at runtime
import { RouteRegistrationRiskService } from "../weather/services/route-registration-risk.service";
import { TripWeatherForecastService } from "../weather/services/trip-weather-forecast.service";
import {
	REGION_OPTIONS,
	type ReplaceTripPreferencesDto,
	type TripPreferencesResponseDto,
} from "./dto/trip-preferences.dto";
import type { TripRecommendationExplanationDto } from "./dto/trip-recommendation-explanation.dto";
import type {
	TripRecommendationItemDto,
	TripRecommendationsResponseDto,
} from "./dto/trip-recommendations-response.dto";
import type { RecommendationRunResult } from "./entities/trip-recommendation-run.entity";
import {
	FITNESS_LABELS,
	type TripHealthAssessment,
	assessTripHealth,
	compareTripHealthPriority,
	healthBasis,
} from "./trip-health-assessment";
import { buildExplanation } from "./trip-recommendation-explanation";
import { summarizeRecommendation } from "./trip-recommendation-summary";
import {
	type CandidateFacts,
	type HealthSignal,
	type HistoryProfile,
	InvalidAiRankingError,
	MAX_AI_CANDIDATES,
	MAX_RECOMMENDATIONS,
	RECOMMENDATION_PROMPT_VERSION,
	RECOMMENDATION_RULES_VERSION,
	type RankedCandidate,
	type RecommendationFallbackReason,
	type RecommendationMode,
	type RecommendationReason,
	type RecommendationSignalType,
	type ScoredCandidate,
	type TripPreferences,
	applyAiRanking,
	applyCachedRanking,
	applyHealthFit,
	defaultReasons,
	priceBand,
	scoreCandidates,
	signalFingerprint,
	signalTypeOf,
	summarizeHistory,
} from "./trip-recommendation.policy";
import {
	type AiRecommendationRequest,
	type AiTripExplanationRequest,
	type AiTripExplanationResponse,
	RecommendationAiError,
	// biome-ignore lint/style/useImportType: constructor-injected by NestJS DI, needs design:paramtypes metadata at runtime
	TripRecommendationsProvider,
} from "./trip-recommendations.provider";
// biome-ignore lint/style/useImportType: constructor-injected by NestJS DI, needs design:paramtypes metadata at runtime
import {
	type CandidateRow,
	type ExplanationProfile,
	type ExplanationTripRow,
	TripRecommendationsRepository,
} from "./trip-recommendations.repository";
import { TRIP_REGIONS } from "./trip-regions";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Bounds the final availability re-check to a few small batches. */
const MAX_CONFIRMATION_BATCHES = 4;
const AI_EXPLANATION_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const AI_EXPLANATION_CACHE_MAX_ENTRIES = 500;
const DIFFICULTY_LABELS_VI: Record<string, string> = {
	easy: "Dễ",
	moderate: "Trung bình",
	hard: "Khó",
	expert: "Chuyên gia",
};
const TRIP_TYPE_LABELS_VI: Record<string, string> = {
	day_trip: "Trong ngày",
	overnight: "Qua đêm",
};

function healthConsentRequired(): ForbiddenException {
	return new ForbiddenException({
		code: "HEALTH_CONSENT_REQUIRED",
		message: "Vui lòng vào Hồ sơ sức khỏe và bật chia sẻ thông tin trước khi xem phân tích gợi ý.",
	});
}

@Injectable()
export class TripRecommendationsService {
	private readonly logger = new Logger(TripRecommendationsService.name);
	private readonly pendingRankings = new Map<string, Promise<unknown>>();
	private readonly explanationCache = new Map<
		string,
		{ expiresAt: number; value: AiTripExplanationResponse }
	>();

	constructor(
		private readonly repository: TripRecommendationsRepository,
		private readonly provider: TripRecommendationsProvider,
		private readonly tripsRepository: TripsRepository,
		private readonly weatherRisk: RouteRegistrationRiskService,
		@Optional()
		@Inject(TripWeatherForecastService)
		private readonly tripWeatherForecasts?: TripWeatherForecastService
	) {}

	async getPreferences(userId: string): Promise<TripPreferencesResponseDto> {
		return { ...(await this.repository.findPreferences(userId)), regionOptions: REGION_OPTIONS };
	}

	async replacePreferences(
		userId: string,
		dto: ReplaceTripPreferencesDto
	): Promise<TripPreferencesResponseDto> {
		if (dto.minPrice !== null && dto.maxPrice !== null && dto.minPrice > dto.maxPrice) {
			throw new UnprocessableEntityException({
				statusCode: 422,
				error: "Unprocessable Entity",
				message: [{ field: "minPrice", errors: ["minPrice must not exceed maxPrice"] }],
			});
		}
		const saved = await this.repository.replacePreferences(userId, {
			tripTypes: dto.tripTypes,
			difficulties: dto.difficulties,
			regions: dto.regions,
			minPrice: dto.minPrice,
			maxPrice: dto.maxPrice,
		});
		return { ...saved, regionOptions: REGION_OPTIONS };
	}

	/**
	 * Eligible Trips first (shared booking policy + trip-date weather policy), then the base score,
	 * then the AI order when available. Reading never changes a Trip, a seat or a price, and a
	 * suggestion holds nothing: the booking transaction re-checks everything under its locks.
	 */
	async getRecommendations(
		userId: string,
		options: { regenerate?: boolean } = {}
	): Promise<TripRecommendationsResponseDto> {
		const startedAt = Date.now();
		const now = new Date();
		// The persisted profile is the authority; neither client flags nor a previous run grant consent.
		const initialHealth = await this.repository.findHealthSignal(userId);
		if (!initialHealth) return this.needsHealthConsent();
		const [preferences, historyTrips] = await Promise.all([
			this.repository.findPreferences(userId),
			this.repository.findHistoryTrips(userId),
		]);
		const history = summarizeHistory(historyTrips);
		const signal = signalTypeOf(preferences, history);
		// A consented health profile is sufficient for server-side fitness recommendations.
		// Without non-sensitive preferences/history we do not call the external AI ranker.
		const rows = await this.repository.findCandidateRows(userId);
		const eligible = await this.filterEligible(rows, now);
		const scored = scoreCandidates(eligible, preferences, history, now);
		const shortlist = applyHealthFit(
			scored.map((candidate) => ({ candidate, reasons: defaultReasons(candidate) })),
			initialHealth
		)
			.map((item) => item.candidate)
			.slice(0, MAX_AI_CANDIDATES);

		let mode: RecommendationMode = "rules";
		let fallbackReason: RecommendationFallbackReason | null = null;
		let modelVersion: string | null = null;
		let promptVersion: string | null = null;
		let ranked: RankedCandidate[] | null = null;
		let fingerprint: string | null = null;
		let aiRanking: RecommendationRunResult[] | null = null;
		let reusedRunId: string | null = null;
		let sentToAi = 0;

		if (shortlist.length > 0 && signal !== "none") {
			modelVersion = this.provider.modelVersion();
			if (!modelVersion) {
				fallbackReason = "ai_not_configured";
			} else {
				promptVersion = RECOMMENDATION_PROMPT_VERSION;
				fingerprint = signalFingerprint(preferences, history, {
					provider: "gemini",
					model: modelVersion,
					prompt: promptVersion,
				});
				// Same preferences and history as an earlier AI run: reuse its order, no AI call.
				const reusable = options.regenerate
					? null
					: await this.repository.findReusableAiRun(
							userId,
							fingerprint,
							new Date(now.getTime() - this.provider.cacheTtlMs())
						);
				if (reusable?.aiRanking) {
					ranked = applyCachedRanking(reusable.aiRanking, scored);
					reusedRunId = reusable.id;
					mode = "ai";
				}
			}
			if (modelVersion && !ranked) {
				const codes = new Map(
					shortlist.map((candidate, index) => [`c${String(index + 1).padStart(2, "0")}`, candidate])
				);
				sentToAi = codes.size;
				try {
					const request = this.buildAiRequest(
						modelVersion,
						signal,
						preferences,
						history,
						codes,
						now
					);
					const output = await this.rankOnce(userId, request);
					ranked = applyAiRanking(output, codes, scored);
					const aiCount = (output as { ranking: unknown[] }).ranking.length;
					aiRanking = ranked.slice(0, aiCount).map((item) => ({
						tripId: item.candidate.facts.tripId,
						reasons: item.reasons,
					}));
					mode = "ai";
				} catch (error) {
					fallbackReason =
						error instanceof RecommendationAiError
							? error.reason
							: error instanceof InvalidAiRankingError
								? "ai_invalid_output"
								: "ai_unavailable";
					this.logger.warn(`Trip recommendation AI fallback: ${fallbackReason}`);
				}
			}
		}
		// Health fit is applied last, on the server only: the AI and its cache never see it, so a
		// health profile change shows on the next generation without another AI call.
		const health = await this.repository.findHealthSignal(userId);
		if (!health) return this.needsHealthConsent();
		const ordered = applyHealthFit(
			ranked ?? scored.map((candidate) => ({ candidate, reasons: defaultReasons(candidate) })),
			health
		);
		const items = await this.confirmAvailability(userId, ordered, health);
		// Forecast refreshes can take time. Do not publish a run after consent was revoked meanwhile.
		if (!(await this.repository.findHealthSignal(userId))) return this.needsHealthConsent();
		const latencyMs = Date.now() - startedAt;

		await this.repository.recordRun({
			userId,
			generatedAt: now,
			mode,
			signalType: signal === "none" ? "health_profile" : signal,
			rulesVersion: RECOMMENDATION_RULES_VERSION,
			promptVersion,
			modelVersion: modelVersion ? `gemini/${modelVersion}` : null,
			eligibleCount: eligible.length,
			candidateCount: shortlist.length,
			results: items.map((item) => ({ tripId: item.trip.id, reasons: item.reasons })),
			fallbackReason,
			latencyMs,
			signalFingerprint: fingerprint,
			aiRanking,
			reusedRunId,
		});
		// Structured line for the existing log pipeline: latency and fallback rate per generation.
		this.logger.log(
			JSON.stringify({
				event: "trip_recommendations.generated",
				mode,
				signal,
				fallbackReason,
				healthConsidered: health !== null,
				eligibleCount: eligible.length,
				candidateCount: shortlist.length,
				resultCount: items.length,
				aiCalled: sentToAi > 0,
				reusedAiOrder: reusedRunId !== null,
				latencyMs,
			})
		);
		return { status: "ready", items, generatedAt: now, mode, healthBasis: healthBasis(health) };
	}

	private needsHealthConsent(): TripRecommendationsResponseDto {
		return { status: "needs_health_consent", items: [], generatedAt: new Date(), mode: null };
	}

	/**
	 * "Vì sao gợi ý chuyến này" for a Trip from the Camper's latest generation. Facts are re-read
	 * now, so seats, price and the Camper's current preferences and fitness are what is explained.
	 */
	async getExplanation(
		userId: string,
		tripId: string,
		{ includeAi = true }: { includeAi?: boolean } = {}
	): Promise<TripRecommendationExplanationDto> {
		if (!(await this.repository.findHealthSignal(userId))) throw healthConsentRequired();
		const latest = await this.repository.findLatestRun(userId);
		const shown = latest?.results.find((result) => result.tripId === tripId);
		const trip = shown ? await this.repository.findExplanationTrip(userId, tripId) : null;
		if (!latest || !shown || !trip) {
			throw new NotFoundException("Chuyến đi này không nằm trong gợi ý gần nhất của bạn.");
		}
		const [preferences, historyTrips, profile] = await Promise.all([
			this.repository.findPreferences(userId),
			this.repository.findHistoryTrips(userId),
			this.repository.findExplanationProfile(userId),
		]);
		if (!profile.health) throw healthConsentRequired();
		const now = new Date();
		const history = summarizeHistory(historyTrips);
		const { sections } = buildExplanation({
			trip,
			preferences,
			history,
			profile,
			now,
		});
		const healthAssessment = assessTripHealth(trip, {
			fitnessLevel: profile.health.fitnessLevel,
			activityProfile: profile.health.activityProfile,
			hasMedicalConditions: profile.health.medicalConditions.length > 0,
		});
		const reasons: RecommendationReason[] = shown.reasons.filter(
			(reason) => reason !== "fitness_match"
		);
		if (healthAssessment.status === "suitable") reasons.unshift("fitness_match");
		const model = this.provider.modelVersion();
		const aiInsight =
			includeAi && model
				? await this.generateAiInsight(
						userId,
						model,
						trip,
						preferences,
						history,
						profile,
						healthAssessment,
						now
					)
				: null;
		if (includeAi && model && !(await this.repository.findHealthSignal(userId))) {
			throw healthConsentRequired();
		}
		return {
			healthAssessment,
			tripTitle: trip.title,
			reasons: reasons.slice(0, 2),
			sections,
			summary: summarizeRecommendation(sections, healthAssessment),
			aiInsightAvailable: model !== null,
			aiInsight,
			healthConsidered: profile.health !== null,
			generatedAt: latest.generatedAt,
		};
	}

	private async generateAiInsight(
		userId: string,
		model: string,
		trip: ExplanationTripRow,
		preferences: TripPreferences,
		history: HistoryProfile,
		profile: ExplanationProfile,
		healthAssessment: TripHealthAssessment,
		now: Date
	): Promise<AiTripExplanationResponse | null> {
		if (!profile.health || typeof this.provider.explain !== "function") return null;

		const vnd = (amount: number) => `${new Intl.NumberFormat("vi-VN").format(amount)} đ`;
		const budgetLabel =
			preferences.minPrice !== null && preferences.maxPrice !== null
				? `${vnd(preferences.minPrice)} – ${vnd(preferences.maxPrice)}`
				: preferences.minPrice !== null
					? `Từ ${vnd(preferences.minPrice)}`
					: preferences.maxPrice !== null
						? `Đến ${vnd(preferences.maxPrice)}`
						: null;

		const regionLabel = (code: string | null) =>
			TRIP_REGIONS.find((item) => item.code === code)?.label ?? null;

		// Strictly non-PII and non-medical payload (CTMS-106 BR-266):
		// never sends fullName, email, phone, dateOfBirth, address, userId,
		// raw medicalConditions, medications, allergies, bloodType, emergencyNotes or activityNotes.
		const request: AiTripExplanationRequest = {
			model,
			trip: {
				title: trip.title.slice(0, 200),
				description: trip.description ? trip.description.slice(0, 600) : null,
				tripType: trip.tripType,
				durationNights: trip.durationNights,
				difficulty: trip.difficulty
					? (DIFFICULTY_LABELS_VI[trip.difficulty] ?? trip.difficulty)
					: null,
				regionLabel: regionLabel(trip.region),
				pricePerPerson: trip.pricePerPerson,
				routeLengthKm:
					trip.routeLengthMeters === null
						? null
						: Math.round((trip.routeLengthMeters / 1000) * 10) / 10,
				routeDurationMinutes: trip.routeDurationMinutes,
				daysUntilStart: Math.max(0, Math.floor((trip.startsAt.getTime() - now.getTime()) / DAY_MS)),
			},
			profile: {
				fitnessLevel: FITNESS_LABELS[profile.health.fitnessLevel] ?? profile.health.fitnessLevel,
				comfortableDistanceKm: profile.health.activityProfile?.comfortableDistanceKm ?? null,
				comfortableWalkingMinutes:
					profile.health.activityProfile?.comfortableWalkingMinutes ?? null,
				hasActivityNotes: Boolean(profile.health.activityProfile?.activityNotes?.trim()),
				hasMedicalConditions: profile.health.medicalConditions.length > 0,
				experienceYears: profile.experienceYears,
				preferredTripTypes: preferences.tripTypes.map((t) => TRIP_TYPE_LABELS_VI[t] ?? t),
				preferredDifficulties: preferences.difficulties.map((d) => DIFFICULTY_LABELS_VI[d] ?? d),
				preferredRegions: preferences.regions
					.map((r) => regionLabel(r))
					.filter((label): label is NonNullable<typeof label> => label !== null),
				budgetLabel,
				historyBookingCount: history.bookingCount,
			},
			healthAssessment: {
				status: healthAssessment.status,
				comparisons: healthAssessment.comparisons.slice(0, 10).map((item) => ({
					label: item.label,
					profileValue:
						item.label === "Lưu ý khi vận động"
							? "Có khai báo lưu ý vận động"
							: item.profileValue.slice(0, 200),
					tripValue: item.tripValue.slice(0, 200),
					result: item.result,
				})),
			},
		};

		const cacheKey = createHash("sha256")
			.update(JSON.stringify([userId, request]))
			.digest("hex");
		const cached = this.explanationCache.get(cacheKey);
		if (cached && cached.expiresAt > Date.now()) {
			return cached.value;
		}
		if (cached) {
			this.explanationCache.delete(cacheKey);
		}

		const result = await this.provider.explain(request);
		if (result) {
			if (this.explanationCache.size >= AI_EXPLANATION_CACHE_MAX_ENTRIES) {
				const oldestKey = this.explanationCache.keys().next().value;
				if (oldestKey) this.explanationCache.delete(oldestKey);
			}
			this.explanationCache.set(cacheKey, {
				expiresAt: Date.now() + AI_EXPLANATION_CACHE_TTL_MS,
				value: result,
			});
		}
		return result;
	}

	/** Share only identical in-flight payloads for the same Camper; never reuse another profile. */
	private async rankOnce(userId: string, request: AiRecommendationRequest): Promise<unknown> {
		const key = JSON.stringify([userId, request]);
		const pending = this.pendingRankings.get(key);
		if (pending) return pending;
		const operation = this.provider.rank(request);
		this.pendingRankings.set(key, operation);
		try {
			return await operation;
		} finally {
			this.pendingRankings.delete(key);
		}
	}

	private async filterEligible(rows: CandidateRow[], now: Date): Promise<CandidateFacts[]> {
		const open = rows.filter((row) => evaluateTripBookingEligibility(row, 1, now) === null);
		const weather = await this.weatherRisk.evaluateBookingWeatherForTrips(
			open.map((row) => ({
				id: row.tripId,
				routeId: row.routeId,
				startsAt: row.startsAt,
				endsAt: row.endsAt,
			})),
			undefined,
			now
		);
		return open.filter((row) => weather.get(row.tripId) === "allowed");
	}

	/**
	 * Re-checks the final order against fresh data (seats can go, a Trip can be paused or turn Red
	 * while the AI ranks), refreshing each shortlisted Trip's own-date forecast the way the booking
	 * flow does, and backfills from the next ranked Trips.
	 */
	private async confirmAvailability(
		userId: string,
		ordered: RankedCandidate[],
		health: HealthSignal
	): Promise<TripRecommendationItemDto[]> {
		const accepted: Array<{
			dto: TripRecommendationItemDto;
			facts: CandidateFacts;
		}> = [];
		for (
			let offset = 0, batch = 0;
			offset < ordered.length &&
			accepted.length < MAX_RECOMMENDATIONS &&
			batch < MAX_CONFIRMATION_BATCHES;
			offset += MAX_RECOMMENDATIONS, batch++
		) {
			const slice = ordered.slice(offset, offset + MAX_RECOMMENDATIONS);
			const ids = slice.map((item) => item.candidate.facts.tripId);
			const forecasts = new Map(
				await Promise.all(
					ids.map(
						async (id) =>
							[id, (await this.tripWeatherForecasts?.tryEnsureTripForecast(id)) ?? null] as const
					)
				)
			);
			const fresh = await this.filterEligible(
				await this.repository.findCandidateRows(userId, ids),
				new Date()
			);
			const freshById = new Map(fresh.map((facts) => [facts.tripId, facts]));
			const stillEligible = new Set(freshById.keys());
			const summaries = new Map(
				(
					await this.tripsRepository.findPublishedSummariesByIds(
						ids.filter((id) => stillEligible.has(id))
					)
				).map((summary) => [summary.id, summary])
			);
			for (const item of slice) {
				const summary = summaries.get(item.candidate.facts.tripId);
				if (!summary || accepted.length >= MAX_RECOMMENDATIONS) continue;
				const facts = freshById.get(summary.id) ?? item.candidate.facts;
				const healthAssessment = assessTripHealth(facts, health);
				const reasons: RecommendationReason[] = item.reasons.filter(
					(reason) => reason !== "fitness_match"
				);
				if (healthAssessment.status === "suitable") reasons.unshift("fitness_match");
				accepted.push({
					facts,
					dto: {
						healthAssessment,
						trip: this.withTripDateWeather(summary, forecasts.get(summary.id) ?? null),
						reasons: reasons.slice(0, 2),
					},
				});
			}
		}
		return accepted
			.sort((a, b) =>
				compareTripHealthPriority(
					{ assessment: a.dto.healthAssessment, trip: a.facts },
					{ assessment: b.dto.healthAssessment, trip: b.facts },
					health
				)
			)
			.map((entry) => entry.dto);
	}

	/** Same badge as the search list: the forecast for the Trip's own dates, never Route weather. */
	private withTripDateWeather(
		summary: TripSummaryResponseDto,
		forecast: Awaited<ReturnType<TripWeatherForecastService["tryEnsureTripForecast"]>>
	): TripSummaryResponseDto {
		if (!this.tripWeatherForecasts) return summary;
		return {
			...summary,
			weatherRiskLevel:
				forecast?.status === TripWeatherForecastStatus.AVAILABLE ? forecast.riskLevel : null,
			weatherForecastStatus: forecast?.status ?? "unavailable",
		};
	}

	private buildAiRequest(
		model: string,
		signal: Exclude<RecommendationSignalType, "none" | "health_profile">,
		preferences: TripPreferences,
		history: HistoryProfile,
		codes: ReadonlyMap<string, ScoredCandidate>,
		now: Date
	): AiRecommendationRequest {
		return {
			prompt_version: RECOMMENDATION_PROMPT_VERSION,
			model,
			signal,
			preferences: {
				tripTypes: preferences.tripTypes,
				difficulties: preferences.difficulties,
				regions: preferences.regions,
				hasPriceRange: preferences.minPrice !== null || preferences.maxPrice !== null,
			},
			history: {
				bookingCount: history.bookingCount,
				tripType: history.tripType,
				difficulty: history.difficulty,
				region: history.region,
				priceBand: history.priceBand,
			},
			candidates: [...codes].map(([code, candidate]) => ({
				code,
				tripType: candidate.facts.tripType,
				difficulty: candidate.facts.difficulty,
				region: candidate.facts.region,
				priceBand: priceBand(candidate.facts.pricePerPerson),
				durationNights: candidate.facts.durationNights,
				daysUntilStart: Math.max(
					0,
					Math.floor((candidate.facts.startsAt.getTime() - now.getTime()) / DAY_MS)
				),
				baseScore: candidate.score,
				allowedReasons: candidate.supportedReasons,
			})),
		};
	}
}
