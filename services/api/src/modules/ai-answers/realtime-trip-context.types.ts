import type { ActiveTrip } from "./active-trip-context";

export type RealtimeFreshness = "FRESH" | "STALE" | "MISSING" | "UNAVAILABLE";

export type RealtimeParticipantRole = "host" | "porter" | "camper";

export type RealtimeTripPhase = "ongoing" | "upcoming_checkin";

export type RealtimeRouteStatus = "ON_ROUTE" | "OFF_ROUTE" | "GPS_DEGRADED" | "UNKNOWN";

/** Pre-departure check-in window: recognize published trips starting within the next 24 hours. */
export const UPCOMING_CHECKIN_WINDOW_HOURS = 24;

/** GPS readings older than 15 minutes are explicitly flagged stale. */
export const LOCATION_STALE_MS = 15 * 60 * 1000;

/** Matches CTMS-93 6-hour trip weather monitoring cadence. */
export const WEATHER_STALE_MS = 6 * 60 * 60 * 1000;

/** Per-source timeout so one slow query degrades gracefully instead of blocking chat. */
export const REALTIME_SOURCE_TIMEOUT_MS = 400;

export interface AuthorizedActiveTrip extends ActiveTrip {
	routeId: string;
	participantRole: RealtimeParticipantRole;
	tripPhase?: RealtimeTripPhase;
}

export interface RealtimeWeatherSlice {
	freshness: RealtimeFreshness;
	observedAt: string | null;
	ageMinutes: number | null;
	source: "trip_forecast" | "route_assessment" | null;
	riskLevel: string | null;
	compositeScore: number | null;
	rainfallMm: number | null;
	windKph: number | null;
	temperatureC: number | null;
	visibilityM: number | null;
	thunderstorm: boolean | null;
	forecastFrom: string | null;
	forecastTo: string | null;
	adviceText: string | null;
}

export interface RealtimeLocationSlice {
	freshness: RealtimeFreshness;
	observedAt: string | null;
	ageMinutes: number | null;
	latitude: number | null;
	longitude: number | null;
	accuracyMeters: number | null;
	altitudeMeters: number | null;
	batteryLevel: number | null;
	routeStatus: RealtimeRouteStatus;
	distanceToRouteMeters: number | null;
	safetyEventAt: string | null;
}

export interface CompletedCheckpointSummary {
	name: string;
	type: string;
	arrivedAt: string;
	source: "automatic" | "porter_confirmed";
}

export interface NextCheckpointSummary {
	name: string;
	type: string;
	nearbyWaterOrShelter: boolean;
	instructions: string | null;
	latitude?: number | null;
	longitude?: number | null;
}

export interface RealtimeCheckpointProgressSlice {
	freshness: RealtimeFreshness;
	observedAt: string | null;
	totalCheckpoints: number;
	completedCount: number;
	completedCheckpoints: CompletedCheckpointSummary[];
	lastCompletedCheckpoint: CompletedCheckpointSummary | null;
	nextCheckpoint: NextCheckpointSummary | null;
}

export interface RealtimeBroadcastSummary {
	alertType: string;
	content: string;
	createdAt: string;
}

export interface RealtimeIncidentSummary {
	category: string;
	severity: string;
	status: string;
	description: string;
	occurredAt: string;
}

export interface RealtimeSosSummary {
	emergencyType: string;
	status: string;
	eventTime: string;
	scope: "self" | "trip";
}

export interface RealtimeDangerZoneSummary {
	hazardType: string;
	severity: string;
	description: string;
	updatedAt: string | null;
}

export interface RealtimeAlertsSlice {
	freshness: RealtimeFreshness;
	checkedAt: string;
	activeCount: number;
	broadcasts: RealtimeBroadcastSummary[];
	openIncidents: RealtimeIncidentSummary[];
	activeSos: RealtimeSosSummary[];
	dangerZones: RealtimeDangerZoneSummary[];
}

export interface AmbiguousTripCandidate {
	id: string;
	title: string;
	routeName: string;
}

export type RealtimeTripContext =
	| { status: "NONE"; fetchedAt: string }
	| { status: "AMBIGUOUS"; fetchedAt: string; candidateTrips?: AmbiguousTripCandidate[] }
	| {
			status: "ACTIVE";
			fetchedAt: string;
			trip: AuthorizedActiveTrip;
			weather: RealtimeWeatherSlice;
			location: RealtimeLocationSlice;
			checkpoints: RealtimeCheckpointProgressSlice;
			alerts: RealtimeAlertsSlice;
	  };

export type SanitizedRealtimeGenerationContext =
	| { status: "NONE"; fetchedAt: string }
	| { status: "AMBIGUOUS"; fetchedAt: string }
	| {
			status: "ACTIVE";
			fetchedAt: string;
			trip: Omit<ActiveTrip, "id" | "joined">;
			weather: RealtimeWeatherSlice;
			location: RealtimeLocationSlice;
			checkpoints: RealtimeCheckpointProgressSlice;
			alerts: RealtimeAlertsSlice;
	  };

export function classifyFreshness(
	observedAt: string | Date | null | undefined,
	nowMs: number,
	maxAgeMs: number
): {
	freshness: "FRESH" | "STALE" | "MISSING";
	observedAt: string | null;
	ageMinutes: number | null;
} {
	if (!observedAt) {
		return { freshness: "MISSING", observedAt: null, ageMinutes: null };
	}
	const parsed = observedAt instanceof Date ? observedAt : new Date(observedAt);
	const ts = parsed.getTime();
	if (!Number.isFinite(ts)) {
		return { freshness: "MISSING", observedAt: null, ageMinutes: null };
	}
	const ageMs = Math.max(0, nowMs - ts);
	const ageMinutes = Math.floor(ageMs / 60_000);
	return {
		freshness: ageMs > maxAgeMs ? "STALE" : "FRESH",
		observedAt: parsed.toISOString(),
		ageMinutes,
	};
}

export function sanitizeRealtimeContext(
	context: RealtimeTripContext
): SanitizedRealtimeGenerationContext {
	if (context.status !== "ACTIVE") {
		return { status: context.status, fetchedAt: context.fetchedAt };
	}
	const {
		id: _id,
		joined: _joined,
		routeId: _routeId,
		participantRole: _participantRole,
		tripPhase: _tripPhase,
		...trip
	} = context.trip;
	const nextCheckpoint = context.checkpoints.nextCheckpoint
		? {
				name: context.checkpoints.nextCheckpoint.name,
				type: context.checkpoints.nextCheckpoint.type,
				nearbyWaterOrShelter: context.checkpoints.nextCheckpoint.nearbyWaterOrShelter,
				instructions: context.checkpoints.nextCheckpoint.instructions,
			}
		: null;
	return {
		status: "ACTIVE",
		fetchedAt: context.fetchedAt,
		trip: {
			...trip,
			waypoints: trip.waypoints.slice(0, 12),
		},
		weather: context.weather,
		location: context.location,
		checkpoints: {
			...context.checkpoints,
			completedCheckpoints: context.checkpoints.completedCheckpoints.slice(0, 12),
			nextCheckpoint,
		},
		alerts: {
			...context.alerts,
			broadcasts: context.alerts.broadcasts.slice(0, 5),
			openIncidents: context.alerts.openIncidents.slice(0, 5),
			activeSos: context.alerts.activeSos.slice(0, 5),
			dangerZones: context.alerts.dangerZones.slice(0, 5),
		},
	};
}

/** Stable subset for request hashing so identical retries do not trip AI_REQUEST_ID_CONFLICT on clock ticks. */
export function realtimeContextFingerprintInput(context: SanitizedRealtimeGenerationContext) {
	if (context.status !== "ACTIVE") {
		return { status: context.status };
	}
	const { ageMinutes: _wAge, ...weather } = context.weather;
	const { ageMinutes: _lAge, ...location } = context.location;
	const { checkedAt: _checkedAt, ...alerts } = context.alerts;
	return {
		status: "ACTIVE" as const,
		trip: context.trip,
		weather,
		location,
		checkpoints: context.checkpoints,
		alerts,
	};
}
