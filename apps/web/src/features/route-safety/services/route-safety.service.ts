import { API_ENDPOINTS, httpClient } from "../../../core/api";
import type { GeoJsonLineString } from "../../trekking-routes/types";
import type {
	MapSafetyBounds,
	RouteSafetyResult,
	SafetyProvider,
	VerifiedZoneCollection,
} from "../types";

async function traceWater(
	source: SafetyProvider | undefined,
	signal: AbortSignal | undefined,
	request: () => Promise<RouteSafetyResult>
) {
	if (!import.meta.env.DEV || source !== "OSM") return request();
	const start = performance.now();
	const elapsed = () => Math.round(performance.now() - start);
	console.info("[CTMS OSM] START");
	try {
		const result = await request();
		const water = result.sources?.find((item) => item.source === "OSM");
		console.info("[CTMS OSM]", {
			status: water?.status ?? "MISSING_SOURCE",
			waterFeatures: result.features?.features?.filter(
				(f) => f.properties.sourceType === "RESOURCE"
			).length,
			crossingFindings: result.eligibility?.findings.filter((f) => f.code === "WATER_CROSSING")
				.length,
			ms: elapsed(),
		});
		return result;
	} catch (error) {
		console.info("[CTMS OSM]", signal?.aborted ? "CANCELLED" : "API_ERROR", elapsed());
		throw error;
	}
}

export const routeSafetyService = {
	review: (routeId: string, source: SafetyProvider, signal?: AbortSignal) =>
		traceWater(source, signal, () =>
			httpClient.get<RouteSafetyResult>(
				API_ENDPOINTS.ROUTE_SAFETY.REVIEW(routeId),
				{ source },
				{ signal }
			)
		),
	verifiedZones: (bounds: MapSafetyBounds, signal?: AbortSignal): Promise<VerifiedZoneCollection> =>
		httpClient.get<VerifiedZoneCollection>(
			API_ENDPOINTS.ROUTE_SAFETY.VERIFIED_ZONES,
			{ ...bounds },
			{ signal }
		),
	analyze: (
		geometry: GeoJsonLineString,
		routeId?: string,
		signal?: AbortSignal,
		source?: SafetyProvider
	): Promise<RouteSafetyResult> =>
		traceWater(source, signal, () =>
			httpClient.post<RouteSafetyResult>(
				API_ENDPOINTS.ROUTE_SAFETY.ANALYZE,
				{ geometry, ...(routeId ? { routeId } : {}), ...(source ? { source } : {}) },
				{ signal }
			)
		),
};
