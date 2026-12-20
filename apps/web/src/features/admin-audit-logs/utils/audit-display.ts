const internalIdPattern = /\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b/gi;

const sensitiveHealthAuditKeys = new Set([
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

export function displayAuditText(value: string): string {
	return value
		.replace(/Dữ liệu mẫu CTMS-\d+ để thử trên giao diện\./g, "")
		.replace(internalIdPattern, "[tham chiếu nội bộ]")
		.trim();
}

/** Presentation only: the original audit snapshots remain unchanged. */
export function displayAuditSnapshot(snapshot: Record<string, unknown>): string {
	return JSON.stringify(
		snapshot,
		(key: string, value: unknown) => {
			if (/^(id|.*Id|.*Ids|.*_id|.*_ids)$/.test(key)) return undefined;
			if (sensitiveHealthAuditKeys.has(key.toLowerCase())) return "[ĐÃ ẨN DỮ LIỆU NHẠY CẢM]";
			return typeof value === "string" ? displayAuditText(value) || undefined : value;
		},
		2
	);
}
