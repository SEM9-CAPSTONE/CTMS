import { createHash } from "node:crypto";
import type { GeoLineString } from "../trekking-routes/entities/trekking-route.entity";
import type { LiveSafetySource } from "./live-safety.types";
import { SAFETY_FEATURE_LIMIT } from "./route-safety.policy";
import type { SafetyCandidate } from "./route-safety.types";
type Status = "ELIGIBLE" | "WARNING" | "UNVERIFIED" | "BLOCKED";
type Decision = { revision: string; effect: string; reason: string; claim?: string };
type Dimension =
	| "geometry"
	| "authenticity"
	| "traversability"
	| "feasibility"
	| "safety"
	| "legal"
	| "permit"
	| "freshness"
	| "coverage";
// Internal only. No client DTO accepts these assertions.
export type Assertion = {
	kind:
		| "SURVEY"
		| "NETWORK"
		| "FIELD"
		| "IMPASSABLE"
		| "CROSSING"
		| "COMMERCIAL_ACCESS"
		| "TERRAIN"
		| "PERMIT";
	ref: string;
	revision: string;
	geometryHash: string;
	first: number;
	last: number;
	verified: boolean;
	validFrom: number;
	validUntil: number;
	host?: string;
	requirement?: string;
};
export const digest = (value: unknown) =>
	createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function assess(
	line: GeoLineString,
	host: string,
	access: Decision[],
	features: SafetyCandidate[],
	sources: LiveSafetySource[],
	evidence: Assertion[] = [],
	start = Date.now(),
	end = start,
	terrain?: import("./terrain.types").TerrainResult,
	declared?: { minutes: number; difficulty: string },
	incident?: import("./incident-discovery").IncidentReport,
	commercial: Decision[] = [],
	fieldIncidents?: import("../incidents/field-incident-reconciliation").PersistentFieldIncident[]
) {
	const geometryHash = digest(line.coordinates);
	const count = line.coordinates.length - 1;
	const findings: {
		dimension: Dimension;
		status: Status;
		code: string;
		message: string;
		first?: number;
		last?: number;
		ref?: string;
	}[] = [];
	const add = (
		dimension: Dimension,
		status: Status,
		code: string,
		message: string,
		first?: number,
		last?: number,
		ref?: string
	) => findings.push({ dimension, status, code, message, first, last, ref });
	const valid = evidence.filter(
		(e) =>
			e.verified &&
			e.ref &&
			e.revision &&
			e.geometryHash === geometryHash &&
			e.validFrom <= start &&
			e.validUntil > end &&
			end >= start &&
			Number.isInteger(e.first) &&
			Number.isInteger(e.last) &&
			e.first >= 1 &&
			e.first <= e.last &&
			e.last <= count
	);
	if (valid.length !== evidence.length)
		add(
			"freshness",
			"UNVERIFIED",
			"EVIDENCE_INVALID",
			"Cập nhật bằng chứng đúng tuyến và còn hiệu lực."
		);
	const covers = (kind: Assertion["kind"], i: number) =>
		valid.some((e) => e.kind === kind && e.first <= i && e.last >= i);
	let gap = 0;
	let meters = 0;
	for (let i = 1; i <= count; i++) {
		const [x, y] = line.coordinates[i - 1];
		const [a, b] = line.coordinates[i];
		const rad = Math.PI / 180;
		const distance =
			12742000 *
			Math.asin(
				Math.min(
					1,
					Math.sqrt(
						Math.sin(((b - y) * rad) / 2) ** 2 +
							Math.cos(y * rad) * Math.cos(b * rad) * Math.sin(((a - x) * rad) / 2) ** 2
					)
				)
			);
		meters += distance;
		if (!distance)
			add("geometry", "UNVERIFIED", "DUPLICATE", "Kiểm tra hai điểm trùng nhau.", i, i);
		const known = covers("SURVEY", i) || covers("FIELD", i) || covers("NETWORK", i);
		if (!known && !gap) gap = i;
		if (gap && (known || i === count)) {
			const last = known ? i - 1 : i;
			add(
				"authenticity",
				"UNVERIFIED",
				"NO_TRACE",
				"Bổ sung dấu vết khảo sát hoặc bằng chứng thực địa.",
				gap,
				last
			);
			add(
				"traversability",
				"UNVERIFIED",
				"NO_PATH_PROOF",
				"Chưa xác minh đường đi liên tục.",
				gap,
				last
			);
			gap = 0;
		}
	}
	for (const e of valid)
		if (e.kind === "IMPASSABLE")
			add(
				"traversability",
				"BLOCKED",
				"IMPASSABLE",
				"Đoạn đường đã xác nhận không thể đi qua.",
				e.first,
				e.last,
				e.ref
			);
	const full = (kind: Assertion["kind"]) =>
		valid.some((e) => e.kind === kind && e.first === 1 && e.last === count);
	if (terrain && declared && declared.minutes < terrain.minimumMinutes)
		add(
			"feasibility",
			"UNVERIFIED",
			"DURATION_SHORT",
			`Tăng thời lượng dự kiến lên ít nhất ${terrain.minimumMinutes} phút theo địa hình.`
		);
	if (
		terrain?.status === "READY" &&
		declared?.difficulty === "easy" &&
		terrain.legs.some((leg) => leg.terrain === "HARD")
	)
		add(
			"feasibility",
			"WARNING",
			"DIFFICULTY_REVIEW",
			"Tuyến có đoạn khó. Kiểm tra lại mức độ đã chọn."
		);
	if (!full("TERRAIN") && !(terrain?.status === "READY" && terrain.estimateBasis === "TCVN"))
		add(
			"feasibility",
			"UNVERIFIED",
			"TERRAIN_UNKNOWN",
			"Đối chiếu độ dốc, địa hình và thời lượng dự kiến."
		);
	if (!full("COMMERCIAL_ACCESS"))
		add(
			"legal",
			"UNVERIFIED",
			"COMMERCIAL_UNKNOWN",
			"Cần xác minh quyền tổ chức chuyến tại khu vực này."
		);
	if (incident) {
		if (
			incident.searchCoverage === "INCOMPLETE" ||
			(incident.status !== "AVAILABLE" && incident.status !== "NO_RELEVANT_DATA")
		)
			add(
				"coverage",
				"UNVERIFIED",
				"INCIDENT_COVERAGE",
				"Chưa đủ thông tin sự cố từ nguồn bên ngoài."
			);
		for (const source of incident.candidates)
			add(
				"safety",
				"WARNING",
				"INCIDENT_UNVERIFIED",
				"Có thông tin sự cố hoặc hạn chế tại địa điểm; chưa xác minh phạm vi áp dụng.",
				undefined,
				undefined,
				source.sourceUrl
			);
		if (
			incident.validatedExtractions.some((f) => f.commercialRestriction) ||
			incident.candidates.some((c) => c.commercialCandidate)
		)
			add(
				"legal",
				"UNVERIFIED",
				"COMMERCIAL_DISCOVERY_HOLD",
				"Cần xác minh phạm vi và điều kiện tổ chức chuyến."
			);
	}
	for (const d of commercial)
		add(
			"legal",
			d.effect === "BLOCKED" ? "BLOCKED" : "UNVERIFIED",
			"COMMERCIAL_CONFIRMED",
			d.reason,
			undefined,
			undefined,
			d.revision
		);
	for (const d of access) {
		if (d.claim === "OBSTRUCTION" && d.effect === "BLOCKED")
			add("traversability", "BLOCKED", "IMPASSABLE", d.reason, undefined, undefined, d.revision);
		else if (d.effect === "WARN_ONLY")
			add("safety", "WARNING", "NOTICE", d.reason, undefined, undefined, d.revision);
		else if (d.claim === "PERMIT" && d.effect === "RESTRICTED") {
			if (
				!valid.some(
					(e) =>
						e.kind === "PERMIT" &&
						e.host === host &&
						e.requirement === d.revision &&
						e.first === 1 &&
						e.last === count
				)
			)
				add(
					"permit",
					"UNVERIFIED",
					"PERMIT_REQUIRED",
					"Cần giấy phép đúng chủ chuyến và thời hạn.",
					undefined,
					undefined,
					d.revision
				);
			else
				add(
					"legal",
					"UNVERIFIED",
					"PERMIT_GATE_HELD",
					"Đã có bằng chứng giấy phép. Hạn chế hiện hành vẫn còn hiệu lực.",
					undefined,
					undefined,
					d.revision
				);
		} else
			add(
				"legal",
				d.effect === "BLOCKED" ? "BLOCKED" : "UNVERIFIED",
				d.effect,
				d.reason,
				undefined,
				undefined,
				d.revision
			);
	}
	for (const f of features) {
		if (!f.intersects) continue;
		if (f.sourceType === "RESOURCE") {
			if (f.hazardType.startsWith("water_") && !["Point", "MultiPoint"].includes(f.geometry.type)) {
				const edges = f.crossingEdges;
				if (!edges?.length || edges.length > 100)
					add(
						"safety",
						"UNVERIFIED",
						"WATER_UNKNOWN",
						"Cần xác định các điểm vượt nguồn nước.",
						undefined,
						undefined,
						f.id
					);
				else
					for (const i of edges)
						if (!covers("CROSSING", i))
							add(
								"safety",
								"UNVERIFIED",
								"WATER_CROSSING",
								"Tuyến giao nguồn nước. Kiểm tra cầu hoặc điểm vượt được phép.",
								i,
								i,
								f.id
							);
			}
		} else if (f.lifecycleStatus === "ACTIVE")
			add("safety", "WARNING", "HAZARD", f.description, undefined, undefined, f.id);
		else if (f.lifecycleStatus === "STALE")
			add(
				"freshness",
				"UNVERIFIED",
				"STALE",
				"Cần cập nhật thông tin nguy hiểm.",
				undefined,
				undefined,
				f.id
			);
	}
	for (const field of fieldIncidents ?? []) {
		if (field.verificationStatus === "FIELD_OBSERVATION") {
			// A reporter position is never incident geometry or authority to restrict access.
			add(
				"safety",
				"WARNING",
				"FIELD_OBSERVATION_UNCONFIRMED",
				field.reason,
				undefined,
				undefined,
				field.id
			);
		} else if (
			field.applicability === "CONFIRMED_INTERSECTION" &&
			!features.some(
				(feature) =>
					feature.sourceType === "ADMIN_VERIFIED" &&
					feature.sourceReference === field.sourceReference &&
					feature.intersects
			)
		) {
			// Existing Admin-published zones are warnings, not newly inferred closures.
			add(
				"safety",
				"WARNING",
				"FIELD_ZONE_APPLICABLE",
				field.reason,
				undefined,
				undefined,
				field.id
			);
		}
	}
	if (features.length > SAFETY_FEATURE_LIMIT)
		add("coverage", "UNVERIFIED", "TRUNCATED", "Dữ liệu vượt giới hạn hiển thị.");
	if (
		!["OSM", "NCHMF", "VNDMS"].every((s) =>
			sources.some(
				(v) =>
					v.source === s &&
					["LIVE", "EMPTY"].includes(v.status) &&
					(!v.validUntil || Date.parse(v.validUntil) > end)
			)
		)
	)
		add("coverage", "UNVERIFIED", "PARTIAL", "Chưa đủ dữ liệu từ các nguồn theo dõi.");
	const worst = (rows: typeof findings): Status =>
		(["BLOCKED", "UNVERIFIED", "WARNING"] as const).find((s) => rows.some((r) => r.status === s)) ??
		"ELIGIBLE";
	const status = worst(findings);
	const designFindings = findings.filter(
		(f) =>
			f.code !== "COMMERCIAL_CONFIRMED" &&
			(f.status === "BLOCKED" ||
				!(
					f.dimension === "permit" ||
					f.code === "COMMERCIAL_UNKNOWN" ||
					f.code === "COMMERCIAL_DISCOVERY_HOLD" ||
					f.code === "PERMIT_GATE_HELD"
				))
	);
	return {
		designStatus: worst(designFindings),
		operationStatus: status,
		mode: "ADVISORY",
		policy: "phase12-v1",
		geometryHash,
		revision: digest([
			"phase12-v1",
			geometryHash,
			host,
			access,
			evidence,
			sources,
			findings,
			terrain,
			declared,
		]),
		terrain: terrain && {
			minimumMinutes: terrain.minimumMinutes,
			ascentMeters: terrain.ascentMeters,
			descentMeters: terrain.descentMeters,
			maxSlopePercent: terrain.maxSlopePercent,
			spacing: terrain.sampleSpacingMeters,
			basis: terrain.estimateBasis,
		},
		meters: Math.round(meters),
		status,
		findings,
		dimensions: Object.fromEntries(
			[
				"geometry",
				"authenticity",
				"traversability",
				"feasibility",
				"safety",
				"legal",
				"permit",
				"freshness",
				"coverage",
			].map((k) => [k, worst(findings.filter((f) => f.dimension === k))])
		),
		evidence: valid.map((e) => ({
			ref: e.ref,
			revision: e.revision,
			kind: e.kind,
			first: e.first,
			last: e.last,
		})),
		existingGate: access.some((d) => d.effect !== "WARN_ONLY") ? "HOLD" : "NO_RECORDED_RESTRICTION",
	};
}
