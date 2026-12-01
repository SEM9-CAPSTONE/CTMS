import { SAFETY_PROVIDERS } from "../route-safety/live-safety.types";
import { WaypointType } from "../trips/entities/trip-waypoint.entity";
import { TripType } from "../trips/entities/trip.entity";
import type { PackageCoveragePolicy } from "./offline-packages.types";
import { canonical, digest } from "./package-policy";

/** This configuration expresses coverage requirements, never observations about a Trip. */
export const OFFLINE_COVERAGE_V1 = {
	version: "offline-coverage-v1",
	baselineTopics: [
		"emergency_response",
		"basic_first_aid",
		"bleeding_and_wounds",
		"musculoskeletal_injury",
		"hydration_and_exhaustion",
		"lost_person_response",
		"severe_weather_safety",
	],
	conditionTopics: [
		{ condition: TripType.OVERNIGHT, topic: "overnight_survival" },
		{ condition: "steep_terrain_or_fall_exposure", topic: "fall_and_trauma" },
		{ condition: "water_crossing", topic: "water_crossing_safety" },
		{ condition: "water_activity", topic: "drowning_response" },
		{ condition: "high_temperature_exposure", topic: "heat_illness" },
		{ condition: "cold_exposure", topic: "cold_exposure" },
		{ condition: "altitude_exposure", topic: "altitude_illness" },
		{ condition: "dangerous_animal_exposure", topic: "animal_bites_and_stings" },
	],
	// Trip type is part of the published itinerary. The remaining conditions
	// add guidance when confirmed by authoritative evidence; UNKNOWN is retained.
	requiredConditions: [TripType.OVERNIGHT],
	hazardTopics: [
		{ hazardType: "landslide", topic: "landslide_safety" },
		{ hazardType: "flash_flood", topic: "flash_flood_safety" },
		{ hazardType: "flood", topic: "flood_safety" },
		{ hazardType: "wildfire", topic: "wildfire_safety" },
		{ hazardType: "lightning", topic: "lightning_safety" },
		{ hazardType: "falling_rock", topic: "falling_rock_safety" },
		{ hazardType: "dangerous_animal", topic: "animal_bites_and_stings" },
	],
	requiredGovernmentSources: ["NCHMF", "VNDMS"],
	requireCheckpoints: true,
	requireVerifiedDangerZones: true,
	requiredWaypointTypes: [WaypointType.START, WaypointType.FINISH],
	topicRules: [
		{ topic: "emergency_response", headings: ["emergency response", "ứng phó khẩn cấp"] },
		{ topic: "basic_first_aid", headings: ["basic first aid", "sơ cứu cơ bản"] },
		{ topic: "bleeding_and_wounds", headings: ["bleeding and wounds", "chảy máu và vết thương"] },
		{
			topic: "musculoskeletal_injury",
			headings: ["musculoskeletal injuries", "chấn thương cơ xương khớp"],
		},
		{
			topic: "hydration_and_exhaustion",
			headings: ["hydration and exhaustion", "mất nước và kiệt sức"],
		},
		{
			topic: "lost_person_response",
			headings: [
				"lost person response",
				"what to do if you get lost",
				"ứng phó khi có người đi lạc",
			],
		},
		{
			topic: "severe_weather_safety",
			headings: ["severe weather safety", "an toàn khi thời tiết cực đoan"],
		},
		{ topic: "overnight_survival", headings: ["overnight survival", "sinh tồn qua đêm"] },
		{ topic: "fall_and_trauma", headings: ["falls and trauma", "ngã và chấn thương"] },
		{
			topic: "water_crossing_safety",
			headings: ["water crossing safety", "an toàn khi vượt suối"],
		},
		{ topic: "drowning_response", headings: ["drowning response", "ứng phó đuối nước"] },
		{ topic: "heat_illness", headings: ["heat illness", "bệnh do nóng"] },
		{ topic: "cold_exposure", headings: ["cold exposure", "phơi nhiễm lạnh"] },
		{ topic: "altitude_illness", headings: ["altitude illness", "bệnh độ cao"] },
		{
			topic: "animal_bites_and_stings",
			headings: ["animal bites and stings", "động vật cắn và đốt"],
		},
		{ topic: "landslide_safety", headings: ["landslide safety", "an toàn khi sạt lở đất"] },
		{ topic: "flash_flood_safety", headings: ["flash flood safety", "an toàn khi lũ quét"] },
		{ topic: "flood_safety", headings: ["flood safety", "an toàn khi lũ lụt"] },
		{ topic: "wildfire_safety", headings: ["wildfire safety", "an toàn khi cháy rừng"] },
		{ topic: "lightning_safety", headings: ["lightning safety", "an toàn khi có sét"] },
		{ topic: "falling_rock_safety", headings: ["falling rock safety", "an toàn khi đá rơi"] },
	],
} satisfies PackageCoveragePolicyDefinition;

type PackageCoveragePolicyDefinition = Omit<
	PackageCoveragePolicy,
	"approvalId" | "configurationSha256" | "guidanceRules"
> & { topicRules: NonNullable<PackageCoveragePolicy["topicRules"]> };

export function normalizeTopicHeading(value: string): string {
	return value
		.normalize("NFC")
		.toLocaleLowerCase("vi")
		.replace(/^\s*\d+(?:\.\d+)*[.)]?\s+/, "")
		.trim()
		.replace(/[:\s]+$/, "")
		.replace(/\s+/g, " ");
}

function uniqueNonempty(values: readonly string[]): boolean {
	return (
		values.length > 0 &&
		new Set(values).size === values.length &&
		values.every((value) => typeof value === "string" && !!value.trim())
	);
}

export function loadOfflineCoveragePolicy(
	definition: PackageCoveragePolicyDefinition | null = OFFLINE_COVERAGE_V1
): PackageCoveragePolicy | null {
	if (
		!definition ||
		definition.version !== OFFLINE_COVERAGE_V1.version ||
		!Array.isArray(definition.conditionTopics) ||
		!definition.conditionTopics.every((rule) => !!rule) ||
		!Array.isArray(definition.requiredConditions) ||
		!Array.isArray(definition.hazardTopics) ||
		!definition.hazardTopics.every((rule) => !!rule) ||
		!Array.isArray(definition.baselineTopics) ||
		!Array.isArray(definition.requiredGovernmentSources) ||
		!Array.isArray(definition.requiredWaypointTypes) ||
		!Array.isArray(definition.topicRules) ||
		!definition.topicRules.every(
			(rule) =>
				rule &&
				Array.isArray(rule.headings) &&
				rule.headings.every((heading: unknown) => typeof heading === "string")
		)
	)
		return null;
	const conditionCodes = definition.conditionTopics.map((rule) => rule.condition);
	const requiredTopics = new Set([
		...definition.baselineTopics,
		...definition.conditionTopics.map((rule) => rule.topic),
		...definition.hazardTopics.map((rule) => rule.topic),
	]);
	const classifiedTopics = definition.topicRules.map((rule) => rule.topic);
	const topicRules = definition.topicRules.map((rule) => ({
		topic: rule.topic,
		headings: rule.headings.map(normalizeTopicHeading),
	}));
	if (
		!uniqueNonempty(definition.requiredGovernmentSources) ||
		!OFFLINE_COVERAGE_V1.requiredGovernmentSources.every((id) =>
			definition.requiredGovernmentSources.includes(id)
		) ||
		!definition.requiredGovernmentSources.every((id) =>
			SAFETY_PROVIDERS.some((provider) => provider !== "OSM" && provider === id)
		) ||
		!uniqueNonempty(definition.baselineTopics) ||
		!OFFLINE_COVERAGE_V1.baselineTopics.every((topic) =>
			definition.baselineTopics.includes(topic)
		) ||
		!uniqueNonempty(conditionCodes) ||
		!uniqueNonempty(definition.requiredConditions) ||
		!OFFLINE_COVERAGE_V1.requiredConditions.every((condition) =>
			definition.requiredConditions.includes(condition)
		) ||
		!definition.requiredConditions.every((condition) => conditionCodes.includes(condition)) ||
		!uniqueNonempty(definition.hazardTopics.map((rule) => rule.hazardType)) ||
		!OFFLINE_COVERAGE_V1.conditionTopics.every((rule) =>
			definition.conditionTopics.some(
				(other) => other.condition === rule.condition && other.topic === rule.topic
			)
		) ||
		!OFFLINE_COVERAGE_V1.hazardTopics.every((rule) =>
			definition.hazardTopics.some(
				(other) => other.hazardType === rule.hazardType && other.topic === rule.topic
			)
		) ||
		definition.requireCheckpoints !== true ||
		definition.requireVerifiedDangerZones !== true ||
		!uniqueNonempty(definition.requiredWaypointTypes) ||
		!definition.requiredWaypointTypes.every((type) => Object.values(WaypointType).includes(type)) ||
		!OFFLINE_COVERAGE_V1.requiredWaypointTypes.every((type) =>
			definition.requiredWaypointTypes.includes(type)
		) ||
		!uniqueNonempty(classifiedTopics) ||
		classifiedTopics.length !== requiredTopics.size ||
		!classifiedTopics.every((topic) => requiredTopics.has(topic)) ||
		!uniqueNonempty(topicRules.flatMap((rule) => rule.headings)) ||
		definition.topicRules.some((rule) => !rule.headings.length)
	)
		return null;
	return {
		...definition,
		topicRules,
		configurationSha256: digest(canonical(definition)),
	};
}
