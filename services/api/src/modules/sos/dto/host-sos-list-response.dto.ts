import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { SosAlertResponseDto, SosLocationResponseDto } from "./sos-alert-response.dto";

export class RescueLocationResponseDto extends SosLocationResponseDto {
	@ApiPropertyOptional({ type: Number, nullable: true })
	accuracyMeters?: number | null;

	@ApiPropertyOptional({ format: "date-time" })
	capturedAt?: string;
}

/**
 * Someone who needs rescue: either an SOS alert, or an injured or ill member a Porter reported
 * (BR-500). A Porter's report stays `active` or `acknowledged` until the Porter hands the member
 * over or records that they recovered; the Host cannot close it.
 */
export class HostRescueItemDto extends SosAlertResponseDto {
	@ApiProperty({ enum: ["sos", "porter_report"] })
	source!: "sos" | "porter_report";

	@ApiProperty({ type: String, nullable: true, description: "The person who needs help" })
	affectedName!: string | null;

	@ApiPropertyOptional({ type: RescueLocationResponseDto, nullable: true })
	declare location: RescueLocationResponseDto | null;

	@ApiPropertyOptional({ format: "uuid", description: "Porter report: the incident to handle" })
	incidentId?: string;

	@ApiPropertyOptional({ enum: ["low", "medium", "high", "critical"] })
	severity?: "low" | "medium" | "high" | "critical";

	@ApiPropertyOptional()
	description?: string;
}

export class HostSosListResponseDto {
	@ApiProperty({ type: [HostRescueItemDto] })
	items!: HostRescueItemDto[];

	@ApiProperty({ example: 4 })
	total!: number;

	@ApiProperty({ example: 1 })
	page!: number;

	@ApiProperty({ example: 10 })
	limit!: number;
}
