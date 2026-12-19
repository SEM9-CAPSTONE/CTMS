import type { GeoLineString } from "../trekking-routes/entities/trekking-route.entity";
import { type Assertion, assess, digest } from "./eligibility";
import type { LiveSafetySource } from "./live-safety.types";
import type { SafetyCandidate } from "./route-safety.types";
const line: GeoLineString = {
	type: "LineString",
	coordinates: [
		[105, 21],
		[105.001, 21],
		[105.002, 21],
	],
};
const proof = (kind: Assertion["kind"]): Assertion => ({
	kind,
	ref: "synthetic",
	revision: "1",
	geometryHash: digest(line.coordinates),
	verified: true,
	first: 1,
	last: 2,
	validFrom: 0,
	validUntil: 100,
});
const sources = ["OSM", "NCHMF", "VNDMS"].map((source) => ({
	source,
	status: "LIVE",
})) as LiveSafetySource[];
const baseline = [proof("FIELD"), proof("TERRAIN"), proof("COMMERCIAL_ACCESS")];
it("keeps missing commercial rights separate from design without clearing a prohibition", () => {
	const evidence = [proof("FIELD"), proof("TERRAIN")];
	expect(assess(line, "owner", [], [], sources, evidence, 10, 20)).toMatchObject({
		designStatus: "ELIGIBLE",
		operationStatus: "UNVERIFIED",
	});
	expect(
		assess(
			line,
			"owner",
			[{ effect: "BLOCKED", reason: "closed", revision: "1" }],
			[],
			sources,
			evidence,
			10,
			20
		)
	).toMatchObject({ designStatus: "BLOCKED", operationStatus: "BLOCKED", existingGate: "HOLD" });
});
const permit = { effect: "RESTRICTED", claim: "PERMIT", revision: "2", reason: "permit" };
const run = (extra: Assertion[], access = [permit], features: SafetyCandidate[] = []) =>
	assess(line, "owner", access, features, sources, [...baseline, ...extra], 10, 20);
it("accepts verified field alternatives without mapped edges or mandatory upload", () =>
	expect(run([], []).status).toBe("ELIGIBLE"));
it("identifies the unsupported edge", () =>
	expect(
		assess(line, "owner", [], [], [], [{ ...proof("NETWORK"), last: 1 }], 10, 20).findings[0]
	).toMatchObject({ first: 2, last: 2 }));
it("never offsets an impassable segment or closure", () => {
	expect(run([proof("IMPASSABLE")]).status).toBe("BLOCKED");
	expect(run([], [{ ...permit, effect: "BLOCKED" }]).status).toBe("BLOCKED");
});
it("keeps an active access guard even with synthetic matching permit", () => {
	const p = { ...proof("PERMIT"), host: "owner", requirement: "2" };
	expect(run([p]).existingGate).toBe("HOLD");
	for (const changes of [
		{ host: "other" },
		{ verified: false },
		{ validUntil: 19 },
		{ geometryHash: "old" },
		{ requirement: "3" },
	])
		expect(run([{ ...p, ...changes }]).dimensions.permit).toBe("UNVERIFIED");
});
it("distinguishes water intersections, historical events and forecasts", () => {
	const water = {
		sourceType: "RESOURCE",
		intersects: true,
		hazardType: "water_river",
		geometry: line,
	} as SafetyCandidate;
	expect(run([], [], [water]).status).toBe("UNVERIFIED");
	expect(run([], [], [{ ...water, intersects: false }]).status).toBe("ELIGIBLE");
	expect(
		run([], [], [{ ...water, sourceType: "OFFICIAL_CURRENT", lifecycleStatus: "ACTIVE" }]).status
	).toBe("WARNING");
	expect(
		run([], [], [{ ...water, sourceType: "BASE_HISTORICAL", lifecycleStatus: "HISTORICAL" }]).status
	).toBe("ELIGIBLE");
});
it("uses the existing minimum and difficult legs rather than an invented speed", () => {
	const terrain = {
		status: "READY",
		minimumMinutes: 240,
		estimateBasis: "TCVN",
		legs: [{ terrain: "HARD" }],
	} as import("./terrain.types").TerrainResult;
	const r = assess(line, "owner", [], [], sources, baseline, 10, 20, terrain, {
		minutes: 60,
		difficulty: "easy",
	});
	expect(r.findings.map((f) => f.code)).toEqual(["DURATION_SHORT", "DIFFICULTY_REVIEW"]);
});
it("a crossing on one edge cannot clear another", () => {
	const river = {
		sourceType: "RESOURCE",
		intersects: true,
		hazardType: "water_stream",
		geometry: line,
		crossingEdges: [1, 2],
	} as SafetyCandidate;
	const r = run([{ ...proof("CROSSING"), last: 1 }], [], [river]);
	expect(r.findings).toMatchObject([{ first: 2, last: 2, code: "WATER_CROSSING" }]);
});
it("missing provider and stale observations cannot authorize a route", () => {
	expect(assess(line, "owner", [], [], [], baseline, 10, 20).status).toBe("UNVERIFIED");
	expect(run([{ ...proof("SURVEY"), validUntil: 15 }], []).dimensions.freshness).toBe("UNVERIFIED");
});

it("keeps a confirmed commercial prohibition out of route design while blocking operation", () => {
	const result = assess(
		line,
		"owner",
		[],
		[],
		sources,
		baseline,
		10,
		20,
		undefined,
		undefined,
		undefined,
		[{ revision: "commercial", effect: "BLOCKED", reason: "confirmed commercial prohibition" }]
	);
	expect(result).toMatchObject({
		designStatus: "ELIGIBLE",
		operationStatus: "BLOCKED",
		existingGate: "NO_RECORDED_RESTRICTION",
	});
});
it("keeps discovery warnings and incomplete commercial applicability separate from physical gates", () => {
	const report = {
		status: "PARTIAL",
		candidates: [{ sourceUrl: "https://example.com/notice", commercialCandidate: true }],
		validatedExtractions: [],
	};
	const result = assess(
		line,
		"owner",
		[],
		[],
		sources,
		baseline,
		10,
		20,
		undefined,
		undefined,
		report
	);
	expect(result.findings.map((f) => f.code)).toEqual(
		expect.arrayContaining([
			"INCIDENT_UNVERIFIED",
			"INCIDENT_COVERAGE",
			"COMMERCIAL_DISCOVERY_HOLD",
		])
	);
	expect(result.existingGate).toBe("NO_RECORDED_RESTRICTION");
	expect(result.designStatus).not.toBe("BLOCKED");
	expect(result.operationStatus).toBe("UNVERIFIED");
});
it("blocks a verified physical obstruction as traversability rather than commercial access", () => {
	const result = assess(
		line,
		"owner",
		[
			{
				claim: "OBSTRUCTION",
				revision: "verified",
				effect: "BLOCKED",
				reason: "confirmed obstruction",
			},
		],
		[],
		sources,
		baseline,
		10,
		20
	);
	expect(result.findings).toEqual(
		expect.arrayContaining([
			expect.objectContaining({
				dimension: "traversability",
				status: "BLOCKED",
				code: "IMPASSABLE",
			}),
		])
	);
	expect(result.designStatus).toBe("BLOCKED");
});
