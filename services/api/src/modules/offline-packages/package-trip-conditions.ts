import type { EntityManager } from "typeorm";
import type { TripWeatherWorstReading } from "../weather/entities/trip-weather-forecast.entity";
import { TRIP_FORECAST_MAX_AGE_MS } from "../weather/services/route-registration-risk.service";
import type { ContextCondition, PackageCore } from "./offline-packages.types";

/** Only a confirmed observation of an extreme qualifies. The stored worst hour can't prove absence. */
export async function publishedTripConditions(
	manager: EntityManager,
	core: PackageCore,
	now: number
): Promise<ContextCondition[]> {
	const [forecast]: Array<{
		id: string;
		rule_id: string;
		worst_reading: TripWeatherWorstReading;
		forecast_from: Date;
		forecast_to: Date;
		cold: number;
		heat: number;
	}> = await manager.query(
		`WITH latest AS (
			SELECT * FROM trip_weather_forecasts WHERE trip_id=$1
			ORDER BY checked_at DESC,created_at DESC,id DESC LIMIT 1
		)
		SELECT f.id,f.rule_version_id AS rule_id,f.worst_reading,f.forecast_from,f.forecast_to,
			r.temp_low_yellow AS cold,r.temp_high_yellow AS heat
		FROM latest f JOIN weather_risk_rules r ON r.id=f.rule_version_id
		WHERE f.status='available' AND f.route_id=$2 AND f.trip_starts_at=$3 AND f.trip_ends_at=$4
		AND f.checked_at BETWEEN $5 AND $6 AND f.forecast_from IS NOT NULL AND f.forecast_to >= $6`,
		[
			core.tripId,
			core.routeId,
			core.startsAt,
			core.endsAt,
			new Date(now - TRIP_FORECAST_MAX_AGE_MS).toISOString(),
			new Date(now).toISOString(),
		]
	);
	const measurement = forecast?.worst_reading?.temperatureC;
	const timestamp = Date.parse(forecast?.worst_reading?.temperatureAt ?? "");
	if (
		typeof measurement !== "number" ||
		!Number.isFinite(measurement) ||
		!Number.isFinite(timestamp) ||
		timestamp < Math.max(Date.parse(core.startsAt), now) ||
		timestamp > Date.parse(core.endsAt) ||
		timestamp < forecast.forecast_from.getTime() ||
		timestamp > forecast.forecast_to.getTime()
	)
		return [];
	const evidence = `trip-weather:${forecast.rule_id}:${forecast.id}`;
	if (measurement >= forecast.heat)
		return [{ code: "high_temperature_exposure", state: "CONFIRMED", evidenceRef: evidence }];
	if (measurement <= forecast.cold)
		return [{ code: "cold_exposure", state: "CONFIRMED", evidenceRef: evidence }];
	return [];
}
