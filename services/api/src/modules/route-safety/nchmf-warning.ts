import { objectRecord } from "./nchmf-http";
import { NCHMF, NCHMF_SEVERITY, nchmfDate } from "./nchmf-safety.policy";
import type { NchmfWarning } from "./nchmf-safety.types";
import { SEVERITY_ORDER } from "./route-safety.policy";
import type { SafetyCandidate, SafetyGeometry, SafetySeverity } from "./route-safety.types";

const severity = (value: unknown): SafetySeverity | null => {
	if (value == null || value === "") return null;
	const result = NCHMF_SEVERITY[String(value)];
	if (!result) throw new Error("Unknown NCHMF severity");
	return result;
};

export function nchmfCommuneId(value: unknown): number | undefined {
	const id = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
	return typeof id === "number" && Number.isSafeInteger(id) && id > 0 ? id : undefined;
}

function parseWarning(raw: unknown, now: number): NchmfWarning {
	const row = objectRecord(raw);
	const communeId = nchmfCommuneId(row.commune_id);
	if (communeId === undefined) throw new Error("Invalid NCHMF commune identity");
	const dataTime = nchmfDate(row.thoigian);
	const issuedAt = nchmfDate(row.ngay_capnhat);
	if (
		(row.sogiodubao !== NCHMF.forecastHours && row.sogiodubao !== String(NCHMF.forecastHours)) ||
		Date.parse(issuedAt) > now
	) {
		throw new Error("Invalid NCHMF issue time or horizon");
	}
	const validUntil = new Date(
		Date.parse(dataTime) + NCHMF.forecastHours * NCHMF.hourMs
	).toISOString();
	if (Date.parse(dataTime) > now || Date.parse(validUntil) <= now)
		throw new Error("NCHMF snapshot is not current");
	return {
		communeId,
		name: [row.commune_name, row.district_name, row.provinceName]
			.filter((part): part is string => typeof part === "string")
			.join(", ")
			.slice(0, 500),
		dataTime,
		issuedAt,
		validUntil,
		landslide: severity(row.nguycosatlo),
		flashFlood: severity(row.nguycoluquet),
	};
}

export function parseNchmfWarningSnapshot(value: unknown, now: number) {
	if (!Array.isArray(value) || value.length > NCHMF.maxWarningRows) {
		throw new Error("Invalid NCHMF warning list");
	}
	const warnings = new Map<number, NchmfWarning>();
	let rejected = 0;
	let firstError: unknown;
	for (const raw of value) {
		let warning: NchmfWarning;
		try {
			warning = parseWarning(raw, now);
		} catch (error) {
			rejected++;
			firstError ??= error;
			continue;
		}
		// The public feed repeats old commune IDs for their new administrative mappings.
		const previous = warnings.get(warning.communeId);
		if (previous && previous.dataTime !== warning.dataTime) {
			throw new Error("NCHMF returned mixed snapshots");
		}
		if (previous) {
			for (const key of ["landslide", "flashFlood"] as const) {
				if (
					SEVERITY_ORDER[previous[key] ?? "UNKNOWN"] > SEVERITY_ORDER[warning[key] ?? "UNKNOWN"]
				) {
					warning[key] = previous[key];
				}
			}
		}
		warnings.set(warning.communeId, warning);
	}
	if (rejected && !warnings.size) throw firstError;
	return { warnings: [...warnings.values()], rejected };
}

export function parseNchmfWarnings(value: unknown, now: number): NchmfWarning[] {
	const snapshot = parseNchmfWarningSnapshot(value, now);
	if (snapshot.rejected) throw new Error("Invalid NCHMF warning list");
	return snapshot.warnings;
}

export function warningCandidates(
	warning: NchmfWarning,
	geometry: SafetyGeometry,
	fetchedAt: string,
	sourceReference: string
): SafetyCandidate[] {
	return (
		[
			["landslide", warning.landslide, "Sạt lở đất"],
			["flash_flood", warning.flashFlood, "Lũ quét"],
		] as const
	).flatMap(([hazardType, level, label]) =>
		level
			? [
					{
						id: `live:NCHMF:${warning.communeId}:${hazardType}`,
						providerId: String(warning.communeId),
						sourceType: "OFFICIAL_CURRENT" as const,
						source: "NCHMF",
						sourceReference,
						hazardType,
						severity: level,
						geometry,
						geometryRole: "administrative_warning_area",
						description: `${label}: ${warning.name}. Phạm vi cảnh báo theo địa giới hành chính, không phải vị trí sự cố được xác nhận.`,
						observedAt: warning.dataTime,
						issuedAt: warning.issuedAt,
						fetchedAt,
						validFrom: warning.dataTime,
						validUntil: warning.validUntil,
						updatedAt: warning.issuedAt,
						lifecycleStatus: "ACTIVE" as const,
						verificationStatus: "SOURCE_PROVIDED" as const,
						accuracyMeters: null,
						distanceMeters: 0,
						intersects: false,
						radiusMeters: null,
					},
				]
			: []
	);
}
