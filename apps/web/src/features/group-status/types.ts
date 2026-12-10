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

export interface GroupMember {
	memberId: string;
	displayName: string | null;
	memberStatus: "registered" | "joined" | "left";
	deviceLoss: DeviceLoss | null;
	journeyStop: JourneyStop | null;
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
