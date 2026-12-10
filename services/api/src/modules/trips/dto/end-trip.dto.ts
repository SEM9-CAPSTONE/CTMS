import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
	ArrayUnique,
	IsArray,
	IsEnum,
	IsOptional,
	IsString,
	IsUUID,
	Matches,
	MaxLength,
	ValidateIf,
	ValidateNested,
} from "class-validator";

export enum MemberEndOutcome {
	SAFE = "safe",
	LEFT_EARLY = "left_early",
	/** Registered but never checked in; not allowed for a joined member. */
	ABSENT = "absent",
}

export class MemberEndCheckDto {
	@ApiProperty({ format: "uuid" })
	@IsUUID()
	memberId!: string;

	@ApiProperty({ enum: MemberEndOutcome })
	@IsEnum(MemberEndOutcome)
	outcome!: MemberEndOutcome;

	@ApiPropertyOptional({ maxLength: 500, description: "Required unless the member is safe" })
	@ValidateIf((check: MemberEndCheckDto) => check.outcome !== MemberEndOutcome.SAFE)
	@IsString()
	@Matches(/\S/)
	@MaxLength(500)
	reason?: string;
}

export class EndTripDto {
	@ApiPropertyOptional({ type: [MemberEndCheckDto] })
	@IsOptional()
	@IsArray()
	@ArrayUnique((check: MemberEndCheckDto) => check?.memberId)
	@ValidateNested({ each: true })
	@Type(() => MemberEndCheckDto)
	members?: MemberEndCheckDto[];
}
