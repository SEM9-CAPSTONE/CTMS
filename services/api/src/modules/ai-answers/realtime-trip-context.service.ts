import { Injectable } from "@nestjs/common";
// biome-ignore lint/style/useImportType: Nest injection
import { DataSource } from "typeorm";
import { VERIFIED_DANGER_ZONES_CTE } from "../route-safety/verified-danger-zones.sql";
import { SafetyEventType } from "../safety-events/safety-events.enums";
import {
	type AmbiguousTripCandidate,
	type AuthorizedActiveTrip,
	type CompletedCheckpointSummary,
	LOCATION_STALE_MS,
	REALTIME_SOURCE_TIMEOUT_MS,
	type RealtimeAlertsSlice,
	type RealtimeBroadcastSummary,
	type RealtimeCheckpointProgressSlice,
	type RealtimeDangerZoneSummary,
	type RealtimeIncidentSummary,
	type RealtimeLocationSlice,
	type RealtimeParticipantRole,
	type RealtimeRouteStatus,
	type RealtimeSosSummary,
	type RealtimeTripContext,
	type RealtimeWeatherSlice,
	UPCOMING_CHECKIN_WINDOW_HOURS,
	WEATHER_STALE_MS,
	classifyFreshness,
} from "./realtime-trip-context.types";

const MAX_TEXT_LENGTH = 280;

const TRIP_SELECTION_STOP_WORDS = new Set([
	"chuyen",
	"di",
	"tuyen",
	"duong",
	"cung",
	"hanh",
	"trinh",
	"dang",
	"tham",
	"gia",
	"dien",
	"ra",
	"hien",
	"tai",
	"toi",
	"minh",
	"cua",
	"nay",
	"nao",
	"thoi",
	"tiet",
	"vi",
	"tri",
	"canh",
	"bao",
	"su",
	"co",
	"diem",
	"dung",
	"tiep",
	"theo",
	"lich",
	"check",
	"in",
	"on",
	"going",
	"ongoing",
	"trip",
	"route",
	"trail",
	"trekking",
	"cho",
	"xem",
	"hoi",
	"ve",
	"thong",
	"tin",
	"chi",
	"nhung",
	"cac",
	"ten",
	"gi",
]);

function normalizeTripSelectionText(value: string): string {
	return value
		.normalize("NFD")
		.replace(/\p{M}/gu, "")
		.replace(/đ/giu, "d")
		.toLowerCase()
		.replace(/[^a-z0-9]+/gu, " ")
		.trim();
}

export function matchUniqueTripCandidate<T extends { title: string; routeName: string }>(
	candidates: T[],
	selectionHint: string
): T | undefined {
	if (candidates.length < 2) return candidates[0];
	const normHint = normalizeTripSelectionText(selectionHint);
	if (normHint.length < 2) return undefined;
	const paddedHint = ` ${normHint} `;

	// 1. Direct normalized title or routeName substring match.
	const directMatches = candidates.filter((candidate) => {
		const normTitle = normalizeTripSelectionText(candidate.title);
		const normRoute = normalizeTripSelectionText(candidate.routeName);
		return (
			(normTitle.length >= 3 && paddedHint.includes(` ${normTitle} `)) ||
			(normRoute.length >= 3 && paddedHint.includes(` ${normRoute} `))
		);
	});
	if (directMatches.length === 1) return directMatches[0];

	// 2. Title segment match (e.g. "Trekking Sơn Trà" from "Trekking Sơn Trà – Hành trình ven biển").
	const titleSegmentMatches = candidates.filter((candidate) => {
		const segments = candidate.title
			.split(/[–—\-:|()]/u)
			.map((segment) => normalizeTripSelectionText(segment))
			.filter((segment) => segment.split(" ").length >= 2 && segment.length >= 4);
		return segments.some((segment) => paddedHint.includes(` ${segment} `));
	});
	if (titleSegmentMatches.length === 1) return titleSegmentMatches[0];

	// 3. Token overlap prioritizing title matches and distinctive tokens.
	const hintTokens = new Set(
		normHint
			.split(" ")
			.filter((token) => token.length >= 2 && !TRIP_SELECTION_STOP_WORDS.has(token))
	);
	if (!hintTokens.size) return undefined;

	const titleTokenSets = candidates.map(
		(candidate) =>
			new Set(
				normalizeTripSelectionText(candidate.title)
					.split(" ")
					.filter((token) => token.length >= 2 && !TRIP_SELECTION_STOP_WORDS.has(token))
			)
	);
	const allTokenSets = candidates.map(
		(candidate) =>
			new Set(
				`${normalizeTripSelectionText(candidate.title)} ${normalizeTripSelectionText(candidate.routeName)}`
					.split(" ")
					.filter((token) => token.length >= 2 && !TRIP_SELECTION_STOP_WORDS.has(token))
			)
	);

	const scored = candidates
		.map((candidate, index) => {
			let distinctiveTitleHits = 0;
			let titleHits = 0;
			for (const token of titleTokenSets[index]) {
				if (!hintTokens.has(token)) continue;
				titleHits++;
				const inOtherTitle = titleTokenSets.some(
					(other, otherIndex) => otherIndex !== index && other.has(token)
				);
				if (!inOtherTitle) distinctiveTitleHits++;
			}
			let distinctiveAllHits = 0;
			let totalHits = 0;
			for (const token of allTokenSets[index]) {
				if (!hintTokens.has(token)) continue;
				totalHits++;
				const appearsElsewhere = allTokenSets.some(
					(other, otherIndex) => otherIndex !== index && other.has(token)
				);
				if (!appearsElsewhere) distinctiveAllHits++;
			}
			return { candidate, distinctiveTitleHits, titleHits, distinctiveAllHits, totalHits };
		})
		.filter((entry) => entry.distinctiveTitleHits > 0 || entry.distinctiveAllHits > 0)
		.sort(
			(a, b) =>
				b.distinctiveAllHits - a.distinctiveAllHits ||
				b.distinctiveTitleHits - a.distinctiveTitleHits ||
				b.titleHits - a.titleHits ||
				b.totalHits - a.totalHits
		);

	if (scored.length === 1) return scored[0].candidate;
	if (
		scored.length > 1 &&
		(scored[0].distinctiveAllHits > scored[1].distinctiveAllHits ||
			scored[0].distinctiveTitleHits > scored[1].distinctiveTitleHits)
	) {
		return scored[0].candidate;
	}
	return undefined;
}

interface TripForecastRow {
	riskLevel: string | null;
	compositeScore: number | null;
	worstReading: {
		rainfallMm?: number;
		windKph?: number;
		temperatureC?: number;
		visibilityM?: number;
		thunderstorm?: boolean;
	} | null;
	forecastFrom: string | Date | null;
	forecastTo: string | Date | null;
	checkedAt: string | Date | null;
	adviceText: string | null;
}

interface RouteWeatherRow {
	riskLevel: string | null;
	compositeScore: number | null;
	observedAt: string | Date | null;
	createdAt: string | Date | null;
	rainfallMm: number | null;
	windKph: number | null;
	temperatureC: number | null;
	visibilityM: number | null;
	thunderstorm: boolean | null;
}

interface GpsLogRow {
	latitude: number;
	longitude: number;
	accuracyMeters: number | null;
	altitudeMeters: number | null;
	batteryLevel: number | null;
	eventTime: string | Date;
}

interface SafetyEventRow {
	eventType: string;
	eventTime: string | Date;
	distanceToRouteMeters: number | null;
}

interface RouteCheckpointRow {
	id: string;
	name: string;
	type: string;
	instructions: string | null;
	nearbyWaterOrShelter: boolean;
	latitude?: number | string | null;
	longitude?: number | string | null;
}

interface CheckpointArrivalRow {
	checkpointId: string;
	arrivedAt: string | Date;
	source: "automatic" | "porter_confirmed";
}

interface BroadcastRow {
	alertType: string;
	content: string;
	createdAt: string | Date;
}

interface IncidentRow {
	category: string;
	severity: string;
	status: string;
	description: string;
	occurredAt: string | Date;
}

interface SosRow {
	emergencyType: string;
	status: string;
	eventTime: string | Date;
}

interface DangerZoneRow {
	hazardType: string;
	severity: string;
	description: string;
	updatedAt: string | Date | null;
}

function toIso(value: string | Date | null | undefined): string | null {
	if (!value) return null;
	const date = value instanceof Date ? value : new Date(value);
	return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function truncateText(value: string | null | undefined, max = MAX_TEXT_LENGTH): string {
	if (!value) return "";
	const normalized = value.replace(/\s+/gu, " ").trim();
	return normalized.length <= max ? normalized : `${normalized.slice(0, max - 1)}…`;
}

function toNullableNumber(value: unknown): number | null {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string" && value.trim()) {
		const parsed = Number(value);
		return Number.isFinite(parsed) ? parsed : null;
	}
	return null;
}

function deriveRouteStatus(eventType: string | null | undefined): RealtimeRouteStatus {
	switch (eventType) {
		case SafetyEventType.OFF_ROUTE:
			return "OFF_ROUTE";
		case SafetyEventType.GPS_DEGRADED:
			return "GPS_DEGRADED";
		case SafetyEventType.ON_ROUTE_RECOVERED:
		case SafetyEventType.GPS_RESTORED:
			return "ON_ROUTE";
		default:
			return "UNKNOWN";
	}
}

async function withSourceTimeout<T>(
	task: () => Promise<T>,
	timeoutMs: number,
	fallback: T
): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			task().catch(() => fallback),
			new Promise<T>((resolve) => {
				timer = setTimeout(() => resolve(fallback), timeoutMs);
			}),
		]);
	} finally {
		if (timer) clearTimeout(timer);
	}
}

/**
 * Server-owned, read-only aggregator for the 5 realtime AI context sources:
 * trip participation, weather/risk, caller's own GPS & route deviation,
 * checkpoint arrival progress, and active safety alerts.
 *
 * Access control is enforced before reading any realtime source; failure or
 * timeout of one source degrades only that slice to `UNAVAILABLE`.
 */
@Injectable()
export class RealtimeTripContextService {
	constructor(private readonly db: DataSource) {}

	async resolve(
		userId: string,
		options?: { now?: Date; sourceTimeoutMs?: number; selectionHint?: string }
	): Promise<RealtimeTripContext> {
		const now = options?.now ?? new Date();
		const nowMs = now.getTime();
		const fetchedAt = now.toISOString();
		const timeoutMs = options?.sourceTimeoutMs ?? REALTIME_SOURCE_TIMEOUT_MS;

		const authorized = await this.resolveAuthorizedTrip(userId, fetchedAt, options?.selectionHint);
		if (authorized.status !== "ACTIVE") {
			return authorized.status === "AMBIGUOUS"
				? {
						status: "AMBIGUOUS",
						fetchedAt,
						...(authorized.candidateTrips?.length
							? { candidateTrips: authorized.candidateTrips }
							: {}),
					}
				: { status: "NONE", fetchedAt };
		}

		const { trip } = authorized;
		const [weather, location, checkpoints, alerts] = await Promise.all([
			withSourceTimeout(
				() => this.loadWeather(trip.id, trip.routeId, nowMs),
				timeoutMs,
				this.unavailableWeather()
			),
			withSourceTimeout(
				() => this.loadLocation(trip.id, userId, nowMs),
				timeoutMs,
				this.unavailableLocation()
			),
			withSourceTimeout(
				() => this.loadCheckpointProgress(trip.id, trip.routeId, userId, trip.participantRole),
				timeoutMs,
				this.unavailableCheckpoints()
			),
			withSourceTimeout(
				() => this.loadAlerts(trip.id, trip.routeId, userId, trip.participantRole, fetchedAt),
				timeoutMs,
				this.unavailableAlerts(fetchedAt)
			),
		]);

		return {
			status: "ACTIVE",
			fetchedAt,
			trip,
			weather,
			location,
			checkpoints,
			alerts,
		};
	}

	async resolveSelectedTrip(
		userId: string,
		selectionHint: string,
		options?: { now?: Date; sourceTimeoutMs?: number }
	): Promise<RealtimeTripContext> {
		return this.resolve(userId, { ...options, selectionHint });
	}

	private async resolveAuthorizedTrip(
		userId: string,
		fetchedAt: string,
		selectionHint?: string
	): Promise<
		| { status: "NONE" }
		| { status: "AMBIGUOUS"; candidateTrips?: AmbiguousTripCandidate[] }
		| { status: "ACTIVE"; trip: AuthorizedActiveTrip }
	> {
		const trips: AuthorizedActiveTrip[] = await this.db.query(
			`WITH candidates AS (
			 SELECT t.*,
			   EXISTS (SELECT 1 FROM booking_members m JOIN bookings b ON b.id=m.booking_id
			     WHERE b.trip_id=t.id AND m.user_id=$1
			       AND b.status IN ('confirmed','completed') AND m.member_status='joined'
			       AND m.left_at IS NULL) AS joined,
			   CASE
			     WHEN t.host_id=$1 THEN 'host'
			     WHEN EXISTS (SELECT 1 FROM trip_porters p
			       WHERE p.trip_id=t.id AND p.porter_id=$1 AND p.status='assigned') THEN 'porter'
			     ELSE 'camper'
			   END AS participant_role
			 FROM trips t
			 WHERE t.status='ongoing' AND (
			   t.host_id=$1 OR EXISTS (SELECT 1 FROM trip_porters p
			     WHERE p.trip_id=t.id AND p.porter_id=$1 AND p.status='assigned')
			   OR EXISTS (SELECT 1 FROM booking_members m JOIN bookings b ON b.id=m.booking_id
			     WHERE b.trip_id=t.id AND m.user_id=$1
			       AND b.status IN ('confirmed','completed')
			       AND m.member_status IN ('registered','joined') AND m.left_at IS NULL)
			 )
			 ORDER BY joined DESC, t.starts_at DESC, t.id LIMIT 5
			)
			SELECT t.id, t.route_id AS "routeId", t.participant_role AS "participantRole",
			 t.title, t.starts_at AS "startsAt", t.ends_at AS "endsAt",
			 t.meeting_at AS "meetingAt", u.full_name AS "hostName", r.name AS "routeName",
			 r.length_meters AS "lengthMeters", t.joined,
			 (SELECT count(*)::int FROM trip_waypoints WHERE trip_id=t.id) AS "waypointCount",
			 COALESCE((SELECT jsonb_agg(jsonb_build_object(
			   'name', w.name, 'day', w.day_number, 'plannedAt', w.planned_at)
			   ORDER BY w.day_number,w.sequence_order,w.id)
			   FROM (SELECT * FROM trip_waypoints WHERE trip_id=t.id
			     ORDER BY day_number,sequence_order,id LIMIT 30) w), '[]'::jsonb) AS waypoints
			FROM candidates t JOIN trekking_routes r ON r.id=t.route_id
			JOIN users u ON u.id=t.host_id ORDER BY t.joined DESC,t.starts_at DESC,t.id`,
			[userId]
		);
		const confirmed = trips.filter((trip) => trip.joined);
		const pool = confirmed.length > 0 ? confirmed : trips;
		const ongoingTrip =
			pool.length === 1
				? pool[0]
				: selectionHint
					? matchUniqueTripCandidate(pool, selectionHint)
					: undefined;
		if (ongoingTrip) {
			return {
				status: "ACTIVE",
				trip: {
					...(JSON.parse(JSON.stringify(ongoingTrip)) as AuthorizedActiveTrip),
					tripPhase: "ongoing",
				},
			};
		}
		if (trips.length > 1) {
			return {
				status: "AMBIGUOUS",
				candidateTrips: pool.map(({ id, title, routeName }) => ({ id, title, routeName })),
			};
		}

		// No ongoing trip: check for an authorized upcoming published trip within the 24h check-in window.
		const upcomingTrips: AuthorizedActiveTrip[] = await this.db
			.query(
				`WITH upcoming_checkin_candidates AS (
				 SELECT t.*,
				   EXISTS (SELECT 1 FROM booking_members m JOIN bookings b ON b.id=m.booking_id
				     WHERE b.trip_id=t.id AND m.user_id=$1
				       AND b.status IN ('confirmed','completed') AND m.member_status='joined'
				       AND m.left_at IS NULL) AS joined,
				   CASE
				     WHEN t.host_id=$1 THEN 'host'
				     WHEN EXISTS (SELECT 1 FROM trip_porters p
				       WHERE p.trip_id=t.id AND p.porter_id=$1 AND p.status='assigned') THEN 'porter'
				     ELSE 'camper'
				   END AS participant_role
				 FROM trips t
				 WHERE t.status='published'
				   AND COALESCE(t.meeting_at, t.starts_at) >= ($2::timestamptz - interval '2 hours')
				   AND COALESCE(t.meeting_at, t.starts_at) <= ($2::timestamptz + make_interval(hours => $3))
				   AND (
				     t.host_id=$1 OR EXISTS (SELECT 1 FROM trip_porters p
				       WHERE p.trip_id=t.id AND p.porter_id=$1 AND p.status='assigned')
				     OR EXISTS (SELECT 1 FROM booking_members m JOIN bookings b ON b.id=m.booking_id
				       WHERE b.trip_id=t.id AND m.user_id=$1
				         AND b.status IN ('confirmed','completed')
				         AND m.member_status IN ('registered','joined') AND m.left_at IS NULL)
				   )
				 ORDER BY COALESCE(t.meeting_at, t.starts_at) ASC, t.id LIMIT 5
				)
				SELECT t.id, t.route_id AS "routeId", t.participant_role AS "participantRole",
				 t.title, t.starts_at AS "startsAt", t.ends_at AS "endsAt",
				 t.meeting_at AS "meetingAt", u.full_name AS "hostName", r.name AS "routeName",
				 r.length_meters AS "lengthMeters", t.joined,
				 (SELECT count(*)::int FROM trip_waypoints WHERE trip_id=t.id) AS "waypointCount",
				 COALESCE((SELECT jsonb_agg(jsonb_build_object(
				   'name', w.name, 'day', w.day_number, 'plannedAt', w.planned_at)
				   ORDER BY w.day_number,w.sequence_order,w.id)
				   FROM (SELECT * FROM trip_waypoints WHERE trip_id=t.id
				     ORDER BY day_number,sequence_order,id LIMIT 30) w), '[]'::jsonb) AS waypoints
				FROM upcoming_checkin_candidates t JOIN trekking_routes r ON r.id=t.route_id
				JOIN users u ON u.id=t.host_id ORDER BY COALESCE(t.meeting_at, t.starts_at) ASC, t.id`,
				[userId, fetchedAt, UPCOMING_CHECKIN_WINDOW_HOURS]
			)
			.catch(() => []);
		const upcomingConfirmed = upcomingTrips.filter((trip) => trip.joined);
		const upcomingPool = upcomingConfirmed.length > 0 ? upcomingConfirmed : upcomingTrips;
		const upcomingTrip =
			upcomingPool.length === 1
				? upcomingPool[0]
				: selectionHint
					? matchUniqueTripCandidate(upcomingPool, selectionHint)
					: undefined;
		if (!upcomingTrip) {
			return upcomingTrips.length
				? {
						status: "AMBIGUOUS",
						candidateTrips: upcomingPool.map(({ id, title, routeName }) => ({
							id,
							title,
							routeName,
						})),
					}
				: { status: "NONE" };
		}
		return {
			status: "ACTIVE",
			trip: {
				...(JSON.parse(JSON.stringify(upcomingTrip)) as AuthorizedActiveTrip),
				tripPhase: "upcoming_checkin",
			},
		};
	}

	private async loadWeather(
		tripId: string,
		routeId: string,
		nowMs: number
	): Promise<RealtimeWeatherSlice> {
		const forecastRows: TripForecastRow[] = await this.db.query(
			`SELECT risk_level::text AS "riskLevel", composite_score AS "compositeScore",
			 worst_reading AS "worstReading", forecast_from AS "forecastFrom",
			 forecast_to AS "forecastTo", checked_at AS "checkedAt", advice_text AS "adviceText"
			 FROM trip_weather_forecasts
			 WHERE trip_id = $1 AND status = 'available'
			 ORDER BY checked_at DESC, created_at DESC LIMIT 1`,
			[tripId]
		);
		const forecast = forecastRows[0];
		if (forecast) {
			const freshness = classifyFreshness(forecast.checkedAt, nowMs, WEATHER_STALE_MS);
			const reading = forecast.worstReading ?? {};
			return {
				...freshness,
				source: "trip_forecast",
				riskLevel: forecast.riskLevel,
				compositeScore: toNullableNumber(forecast.compositeScore),
				rainfallMm: toNullableNumber(reading.rainfallMm),
				windKph: toNullableNumber(reading.windKph),
				temperatureC: toNullableNumber(reading.temperatureC),
				visibilityM: toNullableNumber(reading.visibilityM),
				thunderstorm: typeof reading.thunderstorm === "boolean" ? reading.thunderstorm : null,
				forecastFrom: toIso(forecast.forecastFrom),
				forecastTo: toIso(forecast.forecastTo),
				adviceText: forecast.adviceText ? truncateText(forecast.adviceText) : null,
			};
		}

		const routeRows: RouteWeatherRow[] = await this.db.query(
			`SELECT wra.risk_level::text AS "riskLevel", wra.composite_score AS "compositeScore",
			 ws.observed_at AS "observedAt", wra.created_at AS "createdAt",
			 ws.rainfall_mm AS "rainfallMm", ws.wind_kph AS "windKph",
			 ws.temperature_c AS "temperatureC", ws.visibility_m AS "visibilityM",
			 ws.thunderstorm AS "thunderstorm"
			 FROM weather_risk_assessments wra
			 JOIN weather_snapshots ws ON ws.id = wra.snapshot_id
			 WHERE wra.route_id = $1 AND ws.status = 'success'
			 ORDER BY wra.created_at DESC LIMIT 1`,
			[routeId]
		);
		const assessment = routeRows[0];
		if (!assessment) {
			return this.missingWeather();
		}
		const freshness = classifyFreshness(
			assessment.observedAt ?? assessment.createdAt,
			nowMs,
			WEATHER_STALE_MS
		);
		return {
			...freshness,
			source: "route_assessment",
			riskLevel: assessment.riskLevel,
			compositeScore: toNullableNumber(assessment.compositeScore),
			rainfallMm: toNullableNumber(assessment.rainfallMm),
			windKph: toNullableNumber(assessment.windKph),
			temperatureC: toNullableNumber(assessment.temperatureC),
			visibilityM: toNullableNumber(assessment.visibilityM),
			thunderstorm: typeof assessment.thunderstorm === "boolean" ? assessment.thunderstorm : null,
			forecastFrom: null,
			forecastTo: null,
			adviceText: null,
		};
	}

	/** Strictly scoped to the authenticated caller's own GPS logs and safety events. */
	private async loadLocation(
		tripId: string,
		userId: string,
		nowMs: number
	): Promise<RealtimeLocationSlice> {
		const [gpsRows, safetyRows]: [GpsLogRow[], SafetyEventRow[]] = await Promise.all([
			this.db.query(
				`SELECT ST_Y(location::geometry) AS latitude, ST_X(location::geometry) AS longitude,
				 accuracy_meters AS "accuracyMeters", altitude_meters AS "altitudeMeters",
				 battery_level AS "batteryLevel", event_time AS "eventTime"
				 FROM gps_logs
				 WHERE trip_id = $1 AND user_id = $2
				 ORDER BY event_time DESC, received_at DESC LIMIT 1`,
				[tripId, userId]
			),
			this.db.query(
				`SELECT event_type::text AS "eventType", event_time AS "eventTime",
				 distance_to_route_meters AS "distanceToRouteMeters"
				 FROM safety_events
				 WHERE trip_id = $1 AND user_id = $2
				 ORDER BY event_time DESC, received_at DESC LIMIT 1`,
				[tripId, userId]
			),
		]);

		const latestGps = gpsRows[0];
		const latestEvent = safetyRows[0];
		const routeStatus = deriveRouteStatus(latestEvent?.eventType);
		const safetyEventAt = toIso(latestEvent?.eventTime);
		const distanceToRouteMeters = toNullableNumber(latestEvent?.distanceToRouteMeters);

		if (!latestGps) {
			return {
				freshness: "MISSING",
				observedAt: null,
				ageMinutes: null,
				latitude: null,
				longitude: null,
				accuracyMeters: null,
				altitudeMeters: null,
				batteryLevel: null,
				routeStatus,
				distanceToRouteMeters,
				safetyEventAt,
			};
		}

		const freshness = classifyFreshness(latestGps.eventTime, nowMs, LOCATION_STALE_MS);
		return {
			...freshness,
			latitude: toNullableNumber(latestGps.latitude),
			longitude: toNullableNumber(latestGps.longitude),
			accuracyMeters: toNullableNumber(latestGps.accuracyMeters),
			altitudeMeters: toNullableNumber(latestGps.altitudeMeters),
			batteryLevel: toNullableNumber(latestGps.batteryLevel),
			routeStatus: routeStatus === "UNKNOWN" ? "ON_ROUTE" : routeStatus,
			distanceToRouteMeters,
			safetyEventAt,
		};
	}

	private async loadCheckpointProgress(
		tripId: string,
		routeId: string,
		userId: string,
		participantRole: RealtimeParticipantRole
	): Promise<RealtimeCheckpointProgressSlice> {
		const [checkpoints, automaticVisits, porterVisits]: [
			RouteCheckpointRow[],
			CheckpointArrivalRow[],
			CheckpointArrivalRow[],
		] = await Promise.all([
			this.db.query(
				`SELECT id, name, type::text AS type, instructions,
				 nearby_water_or_shelter AS "nearbyWaterOrShelter",
				 ST_Y(location::geometry) AS latitude, ST_X(location::geometry) AS longitude
				 FROM checkpoints
				 WHERE route_id = $1
				 ORDER BY route_position ASC, expected_arrival_offset ASC, id ASC`,
				[routeId]
			),
			this.db.query(
				`SELECT checkpoint_id AS "checkpointId", event_time AS "arrivedAt",
				 'automatic'::text AS source
				 FROM automatic_checkpoint_visits
				 WHERE trip_id = $1 AND user_id = $2`,
				[tripId, userId]
			),
			participantRole === "camper"
				? this.db.query(
						`SELECT cv.checkpoint_id AS "checkpointId", cv.arrived_at AS "arrivedAt",
						 'porter_confirmed'::text AS source
						 FROM checkpoint_visits cv
						 JOIN booking_members bm ON bm.id = cv.member_id
						 WHERE cv.trip_id = $1 AND bm.user_id = $2`,
						[tripId, userId]
					)
				: this.db.query(
						`SELECT checkpoint_id AS "checkpointId", MAX(arrived_at) AS "arrivedAt",
						 'porter_confirmed'::text AS source
						 FROM checkpoint_visits
						 WHERE trip_id = $1
						 GROUP BY checkpoint_id`,
						[tripId]
					),
		]);

		if (!checkpoints.length) {
			return {
				freshness: "MISSING",
				observedAt: null,
				totalCheckpoints: 0,
				completedCount: 0,
				completedCheckpoints: [],
				lastCompletedCheckpoint: null,
				nextCheckpoint: null,
			};
		}

		// Merge automatic and porter-confirmed visits, keeping the most authoritative/latest timestamp per checkpoint.
		const visitsByCheckpoint = new Map<
			string,
			{ arrivedAt: string; source: "automatic" | "porter_confirmed" }
		>();
		for (const visit of [...automaticVisits, ...porterVisits]) {
			const iso = toIso(visit.arrivedAt);
			if (!iso) continue;
			const existing = visitsByCheckpoint.get(visit.checkpointId);
			if (!existing || iso > existing.arrivedAt) {
				visitsByCheckpoint.set(visit.checkpointId, { arrivedAt: iso, source: visit.source });
			}
		}

		const completedCheckpoints: CompletedCheckpointSummary[] = [];
		let nextCheckpoint: RealtimeCheckpointProgressSlice["nextCheckpoint"] = null;

		for (const cp of checkpoints) {
			const visit = visitsByCheckpoint.get(cp.id);
			if (visit) {
				completedCheckpoints.push({
					name: cp.name,
					type: cp.type,
					arrivedAt: visit.arrivedAt,
					source: visit.source,
				});
			} else if (!nextCheckpoint) {
				nextCheckpoint = {
					name: cp.name,
					type: cp.type,
					nearbyWaterOrShelter: Boolean(cp.nearbyWaterOrShelter),
					instructions: cp.instructions ? truncateText(cp.instructions, 200) : null,
					latitude: toNullableNumber(cp.latitude),
					longitude: toNullableNumber(cp.longitude),
				};
			}
		}

		const lastCompletedCheckpoint = completedCheckpoints.reduce<CompletedCheckpointSummary | null>(
			(latest, item) => (!latest || item.arrivedAt > latest.arrivedAt ? item : latest),
			null
		);

		return {
			freshness: "FRESH",
			observedAt: lastCompletedCheckpoint?.arrivedAt ?? null,
			totalCheckpoints: checkpoints.length,
			completedCount: completedCheckpoints.length,
			completedCheckpoints,
			lastCompletedCheckpoint,
			nextCheckpoint,
		};
	}

	private async loadAlerts(
		tripId: string,
		routeId: string,
		userId: string,
		participantRole: RealtimeParticipantRole,
		checkedAt: string
	): Promise<RealtimeAlertsSlice> {
		const [broadcastRows, incidentRows, sosRows, dangerZoneRows]: [
			BroadcastRow[],
			IncidentRow[],
			SosRow[],
			DangerZoneRow[],
		] = await Promise.all([
			participantRole === "host"
				? this.db.query(
						`SELECT alert_type::text AS "alertType", content, created_at AS "createdAt"
						 FROM emergency_broadcasts
						 WHERE trip_id = $1
						 ORDER BY created_at DESC LIMIT 5`,
						[tripId]
					)
				: this.db.query(
						`SELECT b.alert_type::text AS "alertType", b.content, b.created_at AS "createdAt"
						 FROM emergency_broadcasts b
						 JOIN emergency_broadcast_recipients r
						   ON r.broadcast_id = b.id AND r.user_id = $2
						 WHERE b.trip_id = $1
						 ORDER BY b.created_at DESC LIMIT 5`,
						[tripId, userId]
					),
			this.db.query(
				`SELECT category::text AS category, severity::text AS severity,
				 status::text AS status, description, occurred_at AS "occurredAt"
				 FROM trip_incidents
				 WHERE trip_id = $1 AND status IN ('open', 'investigating')
				 ORDER BY occurred_at DESC LIMIT 5`,
				[tripId]
			),
			participantRole === "camper"
				? this.db.query(
						`SELECT emergency_type::text AS "emergencyType", status::text AS status,
						 event_time AS "eventTime"
						 FROM sos_alerts
						 WHERE trip_id = $1 AND sender_id = $2 AND status IN ('active', 'acknowledged')
						 ORDER BY event_time DESC LIMIT 5`,
						[tripId, userId]
					)
				: this.db.query(
						`SELECT emergency_type::text AS "emergencyType", status::text AS status,
						 event_time AS "eventTime"
						 FROM sos_alerts
						 WHERE trip_id = $1 AND status IN ('active', 'acknowledged')
						 ORDER BY event_time DESC LIMIT 5`,
						[tripId]
					),
			this.db.query(
				`WITH ${VERIFIED_DANGER_ZONES_CTE}
				 SELECT COALESCE(v.approved_hazard_type, 'verified_danger_zone') AS "hazardType",
				 upper(v.severity::text) AS severity, v.description, v.updated_at AS "updatedAt"
				 FROM verified_zones v
				 WHERE v.route_id = $1
				 ORDER BY v.updated_at DESC NULLS LAST LIMIT 5`,
				[routeId]
			),
		]);

		const broadcasts: RealtimeBroadcastSummary[] = broadcastRows
			.map((row) => ({
				alertType: row.alertType,
				content: truncateText(row.content),
				createdAt: toIso(row.createdAt) ?? checkedAt,
			}))
			.filter((item) => item.content.length > 0);

		const openIncidents: RealtimeIncidentSummary[] = incidentRows.map((row) => ({
			category: row.category,
			severity: row.severity,
			status: row.status,
			description: truncateText(row.description),
			occurredAt: toIso(row.occurredAt) ?? checkedAt,
		}));

		const activeSos: RealtimeSosSummary[] = sosRows.map((row) => ({
			emergencyType: row.emergencyType,
			status: row.status,
			eventTime: toIso(row.eventTime) ?? checkedAt,
			scope: participantRole === "camper" ? "self" : "trip",
		}));

		const dangerZones: RealtimeDangerZoneSummary[] = dangerZoneRows.map((row) => ({
			hazardType: row.hazardType,
			severity: row.severity,
			description: truncateText(row.description),
			updatedAt: toIso(row.updatedAt),
		}));

		return {
			freshness: "FRESH",
			checkedAt,
			activeCount: broadcasts.length + openIncidents.length + activeSos.length + dangerZones.length,
			broadcasts,
			openIncidents,
			activeSos,
			dangerZones,
		};
	}

	private missingWeather(): RealtimeWeatherSlice {
		return {
			freshness: "MISSING",
			observedAt: null,
			ageMinutes: null,
			source: null,
			riskLevel: null,
			compositeScore: null,
			rainfallMm: null,
			windKph: null,
			temperatureC: null,
			visibilityM: null,
			thunderstorm: null,
			forecastFrom: null,
			forecastTo: null,
			adviceText: null,
		};
	}

	private unavailableWeather(): RealtimeWeatherSlice {
		return { ...this.missingWeather(), freshness: "UNAVAILABLE" };
	}

	private unavailableLocation(): RealtimeLocationSlice {
		return {
			freshness: "UNAVAILABLE",
			observedAt: null,
			ageMinutes: null,
			latitude: null,
			longitude: null,
			accuracyMeters: null,
			altitudeMeters: null,
			batteryLevel: null,
			routeStatus: "UNKNOWN",
			distanceToRouteMeters: null,
			safetyEventAt: null,
		};
	}

	private unavailableCheckpoints(): RealtimeCheckpointProgressSlice {
		return {
			freshness: "UNAVAILABLE",
			observedAt: null,
			totalCheckpoints: 0,
			completedCount: 0,
			completedCheckpoints: [],
			lastCompletedCheckpoint: null,
			nextCheckpoint: null,
		};
	}

	private unavailableAlerts(checkedAt: string): RealtimeAlertsSlice {
		return {
			freshness: "UNAVAILABLE",
			checkedAt,
			activeCount: 0,
			broadcasts: [],
			openIncidents: [],
			activeSos: [],
			dangerZones: [],
		};
	}
}
