import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
	Equals,
	IsBoolean,
	IsEnum,
	IsISO8601,
	IsOptional,
	IsString,
	IsUUID,
	MaxLength,
} from "class-validator";
import { CheckpointType } from "../../trekking-routes/entities/checkpoint.entity";
import { EarlyLeaveDto } from "./early-leave.dto";
import { JourneyStopDto } from "./member-journey-stop.dto";
import { TripIdParamDto } from "./trip-id-param.dto";

export enum DeviceLossReason {
	LOST = "lost",
	DAMAGED = "damaged",
	OUT_OF_BATTERY = "out_of_battery",
	/** The phone works but cannot obtain a position. */
	NO_GPS = "no_gps",
}

export class ReportDeviceLossDto {
	@ApiProperty({ format: "uuid", description: "Client-generated id; resending it is idempotent" })
	@IsUUID()
	id!: string;

	@ApiProperty({ format: "uuid" })
	@IsUUID()
	memberId!: string;

	@ApiProperty({ enum: DeviceLossReason })
	@IsEnum(DeviceLossReason)
	reason!: DeviceLossReason;

	@ApiPropertyOptional({ maxLength: 500 })
	@IsOptional()
	@IsString()
	@MaxLength(500)
	note?: string;

	@ApiProperty({ description: "The Porter has met the member in person" })
	@Equals(true)
	verifiedInPerson!: true;

	@ApiPropertyOptional({ format: "date-time", description: "Defaults to the server time" })
	@IsOptional()
	@IsISO8601({ strict: true })
	reportedAt?: string;

	@ApiPropertyOptional({ default: false })
	@IsOptional()
	@IsBoolean()
	capturedOffline?: boolean;
}

export class DeviceLossParamDto extends TripIdParamDto {
	@ApiProperty({ format: "uuid" })
	@IsUUID()
	lossId!: string;
}

export class DeviceLossDto {
	@ApiProperty({ format: "uuid" })
	id!: string;

	@ApiProperty({ format: "uuid" })
	memberId!: string;

	@ApiProperty({ enum: DeviceLossReason })
	reason!: DeviceLossReason;

	@ApiProperty({ type: String, nullable: true })
	note!: string | null;

	@ApiProperty({ type: String, format: "date-time" })
	reportedAt!: Date;

	@ApiProperty({ type: String, nullable: true })
	reportedByName!: string | null;

	@ApiProperty({ type: String, format: "date-time", nullable: true })
	recoveredAt!: Date | null;
}

export type MemberArrivalSource = "automatic" | "porter_group" | "porter_proxy";

export class GroupMemberArrivalDto {
	@ApiProperty({ format: "uuid" })
	checkpointId!: string;

	@ApiProperty({ enum: ["automatic", "porter_group", "porter_proxy"] })
	source!: MemberArrivalSource;

	@ApiProperty({ type: String, format: "date-time" })
	arrivedAt!: Date;

	@ApiProperty({ type: String, nullable: true, description: "Porter who confirmed the arrival" })
	confirmedByName!: string | null;

	@ApiProperty({ description: "Whether a location was captured with the arrival" })
	hasLocation!: boolean;
}

export class GroupMemberDto {
	@ApiProperty({ format: "uuid" })
	memberId!: string;

	@ApiProperty({ type: String, nullable: true })
	displayName!: string | null;

	@ApiProperty({ enum: ["registered", "joined", "left"] })
	memberStatus!: "registered" | "joined" | "left";

	@ApiProperty({ type: DeviceLossDto, nullable: true, description: "The open report, if any" })
	deviceLoss!: DeviceLossDto | null;

	@ApiProperty({
		type: JourneyStopDto,
		nullable: true,
		description: "Set while waiting for rescue or after handover; later checkpoints do not apply",
	})
	journeyStop!: JourneyStopDto | null;

	@ApiProperty({
		type: EarlyLeaveDto,
		nullable: true,
		description: "A request to leave that awaits the Porter, or was approved (BR-501)",
	})
	earlyLeave!: EarlyLeaveDto | null;

	@ApiProperty({ type: [GroupMemberArrivalDto] })
	arrivals!: GroupMemberArrivalDto[];
}

export class GroupCheckpointDto {
	@ApiProperty({ format: "uuid" })
	checkpointId!: string;

	@ApiProperty()
	name!: string;

	@ApiProperty({ enum: CheckpointType })
	type!: CheckpointType;

	@ApiProperty()
	routePosition!: number;
}

export class TripGroupStatusDto {
	@ApiProperty({ format: "uuid" })
	tripId!: string;

	@ApiProperty()
	status!: string;

	@ApiProperty({ description: "SOS alerts that are not cancelled or closed" })
	openSosCount!: number;

	@ApiProperty({ type: [GroupCheckpointDto] })
	checkpoints!: GroupCheckpointDto[];

	@ApiProperty({ type: [GroupMemberDto] })
	members!: GroupMemberDto[];
}
