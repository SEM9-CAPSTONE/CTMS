import { API_ENDPOINTS, httpClient } from "../../../core/api";
import { toast } from "../../../shared/components/Toast";

/** The Host takes charge of a Porter's report; only the Porter can settle it (BR-500). */
export const rescueReportService = {
	acknowledge: (tripId: string, incidentId: string): Promise<unknown> =>
		httpClient.patch(API_ENDPOINTS.TRIPS.INCIDENT_STATUS(tripId, incidentId), {
			status: "investigating",
		}),
};

/** Acknowledges a report and tells the Host the result; the caller then reloads its list. */
export async function acknowledgeRescueReport(tripId: string, incidentId: string): Promise<void> {
	try {
		await rescueReportService.acknowledge(tripId, incidentId);
		toast.success("Đã tiếp nhận yêu cầu cứu trợ");
	} catch {
		toast.error("Chưa tiếp nhận được. Yêu cầu có thể đã được xử lý, vui lòng kiểm tra lại.");
	}
}
