/** `GET /trips/:tripId/group-status` (BR-498): assigned Porter or owning Host. */
export type DeviceLossReason = "lost" | "damaged" | "out_of_battery" | "no_gps";

export const DEVICE_LOSS_LABELS: Record<DeviceLossReason, string> = {
	lost: "Mất điện thoại",
	damaged: "Điện thoại hỏng",
	out_of_battery: "Hết pin",
	no_gps: "Không bắt được GPS",
};

export interface DeviceLoss {
	id: string;
	memberId: string;
	reason: DeviceLossReason;
	note: string | null;
	reportedAt: string;
	reportedByName: string | null;
}

/** A member who cannot continue (BR-500). */
export interface JourneyStop {
	id: string;
	status: "waiting" | "handed_over";
	stoppedAt: string;
	reportedByName: string | null;
	resolvedAt: string | null;
	receiverName: string | null;
}

/** A Camper's request to leave by choice, and exactly what they committed to (BR-501). */
export interface EarlyLeave {
	id: string;
	status: "pending" | "approved";
	reason: string;
	emergencyPhone: string;
	commitment: { version: string; items: Array<{ code: string; text: string }> };
	committedAt: string;
	resolvedAt: string | null;
	resolvedByName: string | null;
}

export interface GroupMember {
	memberId: string;
	displayName: string | null;
	memberStatus: "registered" | "joined" | "left";
	deviceLoss: DeviceLoss | null;
	journeyStop: JourneyStop | null;
	earlyLeave: EarlyLeave | null;
	arrivals: Array<{
		checkpointId: string;
		source: "automatic" | "porter_group" | "porter_proxy";
		arrivedAt: string;
	}>;
}

export interface TripGroupStatus {
	tripId: string;
	status: string;
	openSosCount: number;
	members: GroupMember[];
}
