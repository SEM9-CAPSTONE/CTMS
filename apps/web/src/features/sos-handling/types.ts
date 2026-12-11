export type SosStatus = "active" | "acknowledged" | "cancelled" | "closed";
export type EmergencyType = "medical" | "injury" | "lost" | "natural_hazard" | "other";

export interface SosLocation {
	latitude: number;
	longitude: number;
	accuracyMeters?: number | null;
	capturedAt?: string;
}

export interface SosAlertItem {
	id: string;
	tripId: string;
	tripTitle?: string | null;
	senderId: string;
	senderName?: string | null;
	senderEmail?: string | null;
	emergencyType: EmergencyType;
	location: SosLocation | null;
	batteryLevel: number | null;
	eventTime: string;
	status: SosStatus;
	cancelledBy: string | null;
	cancelledAt: string | null;
	cancellationReason: string | null;
	acknowledgedBy: string | null;
	acknowledgedByName?: string | null;
	acknowledgedAt: string | null;
	closedBy: string | null;
	closedByName?: string | null;
	closedAt: string | null;
	resolutionNote: string | null;
	receivedAt: string;
	createdAt: string;
	updatedAt: string;
	/** `porter_report`: an injured or ill member reported by a Porter (BR-500). */
	source?: "sos" | "porter_report";
	/** The person who needs help; differs from the sender for a Porter's report. */
	affectedName?: string | null;
	incidentId?: string;
	severity?: "low" | "medium" | "high" | "critical";
	description?: string;
}

export interface HostSosListResponse {
	items: SosAlertItem[];
	total: number;
	page: number;
	limit: number;
}

export interface HostSosFilterParams {
	status?: SosStatus | "all";
	tripId?: string;
	search?: string;
	page?: number;
	limit?: number;
}
