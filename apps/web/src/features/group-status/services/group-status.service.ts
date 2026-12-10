import { API_ENDPOINTS, httpClient } from "../../../core/api";
import type { TripGroupStatus } from "../types";

export const groupStatusService = {
	get: (tripId: string): Promise<TripGroupStatus> =>
		httpClient.get<TripGroupStatus>(API_ENDPOINTS.TRIPS.GROUP_STATUS(tripId)),
};
