import { ApiProperty } from "@nestjs/swagger";
import {
	ArrayUnique,
	Equals,
	IsArray,
	IsString,
	IsUUID,
	Matches,
	MaxLength,
} from "class-validator";
import { TripIdParamDto } from "./trip-id-param.dto";

export type EarlyLeaveStatus = "pending" | "approved" | "declined" | "withdrawn";

/** Why a Camper cannot ask to leave right now; also the 409 code when they try. */
export enum EarlyLeaveBlock {
	TRIP_NOT_ONGOING = "TRIP_NOT_ONGOING",
	NOT_CHECKED_IN = "MEMBER_NOT_CHECKED_IN",
	ALREADY_LEFT = "MEMBER_ALREADY_LEFT",
	AWAITING_RESCUE = "MEMBER_AWAITING_RESCUE",
	SOS_OPEN = "MEMBER_SOS_OPEN",
	PENDING = "EARLY_LEAVE_PENDING",
}

export class RequestEarlyLeaveDto {
	@ApiProperty({ format: "uuid", description: "Client-generated id; resending it is idempotent" })
	@IsUUID()
	id!: string;

	@ApiProperty({ maxLength: 500 })
	@IsString()
	@Matches(/\S/)
	@MaxLength(500)
	reason!: string;

	@ApiProperty({ description: "A relative's phone number", example: "0905123456" })
	@IsString()
	@Matches(/^(0|\+84)\d{9,10}$/)
	emergencyPhone!: string;

	@ApiProperty({ description: "Version of the commitment the Camper read" })
	@IsString()
	@MaxLength(20)
	commitmentVersion!: string;

	@ApiProperty({ type: [String], description: "Codes of the accepted items; all are required" })
	@IsArray()
	@ArrayUnique()
	@IsString({ each: true })
	acceptedItems!: string[];
}

export class ApproveEarlyLeaveDto {
	@ApiProperty({ description: "The Porter has met the member in person" })
	@Equals(true)
	metInPerson!: true;
}

export class DeclineEarlyLeaveDto {
	@ApiProperty({ maxLength: 500 })
	@IsString()
	@Matches(/\S/)
	@MaxLength(500)
	reason!: string;
}

export class EarlyLeaveParamDto extends TripIdParamDto {
	@ApiProperty({ format: "uuid" })
	@IsUUID()
	requestId!: string;
}

export class CommitmentItemDto {
	@ApiProperty()
	code!: string;

	@ApiProperty()
	text!: string;
}

export class EarlyLeaveCommitmentDto {
	@ApiProperty()
	version!: string;

	@ApiProperty({ type: [CommitmentItemDto] })
	items!: CommitmentItemDto[];
}

export class EarlyLeaveDto {
	@ApiProperty({ format: "uuid" })
	id!: string;

	@ApiProperty({ format: "uuid" })
	memberId!: string;

	@ApiProperty({ enum: ["pending", "approved", "declined", "withdrawn"] })
	status!: EarlyLeaveStatus;

	@ApiProperty()
	reason!: string;

	@ApiProperty()
	emergencyPhone!: string;

	@ApiProperty({ type: EarlyLeaveCommitmentDto, description: "Exactly what the Camper accepted" })
	commitment!: EarlyLeaveCommitmentDto;

	@ApiProperty({ type: String, format: "date-time" })
	committedAt!: Date;

	@ApiProperty({ type: String, format: "date-time", nullable: true })
	resolvedAt!: Date | null;

	@ApiProperty({ type: String, nullable: true })
	resolvedByName!: string | null;

	@ApiProperty({ type: String, nullable: true })
	declineReason!: string | null;
}

export class EarlyLeaveContextDto {
	@ApiProperty({ enum: EarlyLeaveBlock, nullable: true, description: "Null when they may ask" })
	blockedReason!: EarlyLeaveBlock | null;

	@ApiProperty({ type: EarlyLeaveCommitmentDto, description: "The commitment to accept now" })
	commitment!: EarlyLeaveCommitmentDto;

	@ApiProperty({ type: EarlyLeaveDto, nullable: true, description: "The Camper's latest request" })
	request!: EarlyLeaveDto | null;
}
