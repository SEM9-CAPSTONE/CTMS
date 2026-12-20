import { ApiProperty } from "@nestjs/swagger";
import type { AuditLog } from "../entities/audit-log.entity";

export class AuditLogItemDto {
	@ApiProperty({ format: "uuid" })
	id!: string;

	@ApiProperty({ format: "uuid", nullable: true })
	actorId!: string | null;

	@ApiProperty({ type: String, nullable: true })
	actorName!: string | null;

	@ApiProperty()
	action!: string;

	@ApiProperty()
	targetType!: string;

	@ApiProperty({ format: "uuid" })
	targetId!: string;

	@ApiProperty({ type: "object", additionalProperties: true, nullable: true })
	before!: Record<string, unknown> | null;

	@ApiProperty({ type: "object", additionalProperties: true, nullable: true })
	after!: Record<string, unknown> | null;

	@ApiProperty({ type: String, nullable: true })
	reason!: string | null;

	@ApiProperty()
	createdAt!: Date;
}

export class AuditLogsPaginationDto {
	@ApiProperty()
	page!: number;

	@ApiProperty()
	limit!: number;

	@ApiProperty()
	total!: number;

	@ApiProperty()
	totalPages!: number;
}

export class PaginatedAuditLogsResponseDto {
	@ApiProperty({ type: [AuditLogItemDto] })
	items!: AuditLogItemDto[];

	@ApiProperty({ type: AuditLogsPaginationDto })
	pagination!: AuditLogsPaginationDto;
}

const SENSITIVE_KEY_SUBSTRINGS = [
	"password",
	"passwordhash",
	"password_hash",
	"code",
	"codehash",
	"code_hash",
	"token",
	"tokenhash",
	"token_hash",
	"refreshtoken",
	"refresh_token",
	"accesstoken",
	"access_token",
];

const SENSITIVE_EXACT_KEYS = new Set([
	"bloodtype",
	"blood_type",
	"physicalfitnesslevel",
	"physical_fitness_level",
	"allergies",
	"medicalconditions",
	"medical_conditions",
	"medication",
	"emergencynotes",
	"emergency_notes",
	"dietaryrestrictions",
	"dietary_restrictions",
	"activityprofile",
	"activity_profile",
	"activitynotes",
	"activity_notes",
	"emergencycontacts",
	"emergency_contacts",
]);

function maskValue(value: unknown): unknown {
	if (Array.isArray(value)) {
		return value.map((item) => maskValue(item));
	}
	if (typeof value === "object" && value !== null) {
		return maskSensitiveFields(value as Record<string, unknown>);
	}
	return value;
}

export function maskSensitiveFields(
	obj: Record<string, unknown> | null
): Record<string, unknown> | null {
	if (!obj) return null;

	const sanitized: Record<string, unknown> = { ...obj };
	for (const key of Object.keys(sanitized)) {
		const lowerKey = key.toLowerCase();
		if (
			SENSITIVE_EXACT_KEYS.has(lowerKey) ||
			SENSITIVE_KEY_SUBSTRINGS.some((sKey) => lowerKey.includes(sKey))
		) {
			sanitized[key] = "[MASKED]";
		} else if (typeof sanitized[key] === "object" && sanitized[key] !== null) {
			sanitized[key] = maskValue(sanitized[key]);
		}
	}
	return sanitized;
}

export function toAuditLogItem(log: AuditLog, actorName: string | null = null): AuditLogItemDto {
	return {
		id: log.id,
		actorId: log.actorId,
		actorName,
		action: log.action,
		targetType: log.targetType,
		targetId: log.targetId,
		before: maskSensitiveFields(log.before),
		after: maskSensitiveFields(log.after),
		reason: log.reason,
		createdAt: log.createdAt,
	};
}
