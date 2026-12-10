/** `GET /trips/:tripId/group-status` (BR-498): assigned Porter or owning Host. */
export type DeviceLossReason = "lost" | "damaged" | "out_of_battery";

export const DEVICE_LOSS_LABELS: Record<DeviceLossReason, string> = {
	lost: "Mất điện thoại",
	damaged: "Điện thoại hỏng",
	out_of_battery: "Hết pin",
};

export interface DeviceLoss {
	id: string;
	memberId: string;
	reason: DeviceLossReason;
	note: string | null;
	reportedAt: string;
	reportedByName: string | null;
}

export interface GroupMember {
	memberId: string;
	displayName: string | null;
	memberStatus: "registered" | "joined" | "left";
	deviceLoss: DeviceLoss | null;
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
