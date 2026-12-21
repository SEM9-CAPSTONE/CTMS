import { expect, it } from "vitest";
import type { SpatialIncident } from "../../route-safety/types";
import { spatialIncidentFeatures } from "./SpatialIncidentLayer";
const point: SpatialIncident = {
	id: "1",
	precision: "VERIFIED_POINT",
	applicability: "CONFIRMED_INTERSECTION",
	category: "PHYSICAL",
	effect: "BLOCKED",
	geometry: { type: "Point", coordinates: [105, 21] },
	blockedGeometry: {
		type: "LineString",
		coordinates: [
			[105, 21],
			[105.001, 21],
		],
	},
	reason: "Đường hư hỏng",
	sourceUrl: "https://example.invalid",
};
it("renders verified location, red blocked edge and alternative without inventing markers", () => {
	const features = spatialIncidentFeatures(
		[
			point,
			{ ...point, id: "2", precision: "UNRESOLVED" },
			{ ...point, id: "3", category: "COMMERCIAL" },
			{ ...point, id: "4", applicability: "POTENTIAL_APPLICABILITY", effect: "UNVERIFIED" },
		],
		[
			[105, 21],
			[105.002, 21],
		]
	).features;
	expect(features.filter((f) => f.properties.kind === "blocked")).toHaveLength(1);
	expect(
		features.filter((f) => f.properties.kind === "hazard").map((f) => f.properties.id)
	).toEqual(["1", "3", "4"]);
	expect(features.filter((f) => f.properties.kind === "alternative")).toHaveLength(1);
});

it("does not render an advisory search boundary as a map feature", () => {
	const features = spatialIncidentFeatures([
		{
			...point,
			id: "area",
			category: "INFORMATION",
			precision: "APPROXIMATE_AREA",
			effect: "UNVERIFIED",
			applicability: "UNRESOLVED_SCOPE",
			geometry: {
				type: "Polygon",
				coordinates: [
					[
						[105, 21],
						[105.01, 21],
						[105.01, 21.01],
						[105, 21],
					],
				],
			},
		},
	]).features;
	expect(features).toEqual([]);
});

it("renders an origin-chainage estimate as an approximate point, never a fabricated area", () => {
	const features = spatialIncidentFeatures([
		{
			...point,
			precision: "ESTIMATED_POINT",
			accuracyKind: "ORIGIN_CHAINAGE",
			geometryRole: "REFERENCE_COVERAGE",
			applicability: "POTENTIAL_APPLICABILITY",
			effect: "UNVERIFIED",
		},
	]).features;
	expect(features).toHaveLength(1);
	expect(features[0]).toMatchObject({
		geometry: point.geometry,
		properties: { kind: "hazard", approximate: true },
	});
});

it("marks only an evidenced approximate area without rendering a blocked edge", () => {
	const features = spatialIncidentFeatures([
		{
			...point,
			precision: "APPROXIMATE_AREA",
			effect: "UNVERIFIED",
			geometry: {
				type: "Polygon",
				coordinates: [
					[
						[105, 21],
						[105.01, 21],
						[105.01, 21.01],
						[105, 21],
					],
				],
			},
		},
	]).features;
	expect(features).toHaveLength(1);
	expect(features[0].properties).toMatchObject({ kind: "hazard", approximate: true });
});
