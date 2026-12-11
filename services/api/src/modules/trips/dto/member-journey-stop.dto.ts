import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
	IsBoolean,
	IsEnum,
	IsISO8601,
	IsOptional,
	IsString,
	IsUUID,
	Matches,
	MaxLength,
} from "class-validator";
import { TripIdParamDto } from "./trip-id-param.dto";

export enum JourneyStopReceiver {
	HOST = "host",
	MEDICAL = "medical",
	RESCUE = "rescue",
	FAMILY = "family",
}

export type JourneyStopStatus = "waiting" | "handed_over" | "resumed";

export class StopMemberJourneyDto {
	@ApiProperty({ format: "uuid", description: "Client-generated id; resending it is idempotent" })
	@IsUUID()
	id!: string;

	@ApiProperty({
		format: "uuid",
		description: "Injury or illness incident of this Trip that names the member",
	})
	@IsUUID()
	incidentId!: string;

	@ApiPropertyOptional({ format: "date-time", description: "Defaults to the server time" })
	@IsOptional()
	@IsISO8601({ strict: true })
	stoppedAt?: string;

	@ApiPropertyOptional({ default: false })
	@IsOptional()
	@IsBoolean()
	capturedOffline?: boolean;
}

export class HandOverMemberDto {
	@ApiProperty({ enum: JourneyStopReceiver })
	@IsEnum(JourneyStopReceiver)
	receiverType!: JourneyStopReceiver;

	@ApiProperty({ maxLength: 150, description: "Person or unit that took over the member" })
	@IsString()
	@Matches(/\S/)
	@MaxLength(150)
	receiverName!: string;

	@ApiPropertyOptional({ maxLength: 500 })
	@IsOptional()
	@IsString()
	@MaxLength(500)
	note?: string;

	@ApiPropertyOptional({ format: "date-time", description: "Defaults to the server time" })
	@IsOptional()
	@IsISO8601({ strict: true })
	handedOverAt?: string;
}

export class JourneyStopParamDto extends TripIdParamDto {
	@ApiProperty({ format: "uuid" })
	@IsUUID()
	stopId!: string;
}

export class JourneyStopDto {
	@ApiProperty({ format: "uuid" })
	id!: string;

	@ApiProperty({ format: "uuid" })
	memberId!: string;

	@ApiProperty({ format: "uuid" })
	incidentId!: string;

	@ApiProperty({ enum: ["waiting", "handed_over", "resumed"] })
	status!: JourneyStopStatus;

	@ApiProperty({ type: String, format: "date-time" })
	stoppedAt!: Date;

	@ApiProperty({ type: String, nullable: true })
	reportedByName!: string | null;

	@ApiProperty({ type: String, format: "date-time", nullable: true })
	resolvedAt!: Date | null;

	@ApiProperty({ enum: JourneyStopReceiver, nullable: true })
	receiverType!: JourneyStopReceiver | null;

	@ApiProperty({ type: String, nullable: true })
	receiverName!: string | null;

	@ApiProperty({ type: String, nullable: true })
	note!: string | null;
}
