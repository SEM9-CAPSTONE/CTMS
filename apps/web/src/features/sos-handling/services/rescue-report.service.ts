import { API_ENDPOINTS, httpClient } from "../../../core/api";

/** The Host takes charge of a Porter's report; only the Porter can settle it (BR-500). */
export const rescueReportService = {
	acknowledge: (tripId: string, incidentId: string): Promise<unknown> =>
		httpClient.patch(API_ENDPOINTS.TRIPS.INCIDENT_STATUS(tripId, incidentId), {
			status: "investigating",
		}),
};
