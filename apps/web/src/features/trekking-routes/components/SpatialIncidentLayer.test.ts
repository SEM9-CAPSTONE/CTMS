import { expect, it } from "vitest";
import type { SpatialIncident } from "../../route-safety/types";
import { incidentPopupDetails, spatialIncidentFeatures } from "./SpatialIncidentLayer";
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
it("shows the reported type and marks estimated locations", () => {
	const incident: SpatialIncident = {
		...point,
		precision: "ESTIMATED_POINT",
		locationLabel: "Km12",
		title: "Báo cáo sạt lở",
	};
	expect(incidentPopupDetails(incident)).toMatchObject({
		location: "Km12 (ước tính)",
		title: "Báo cáo sạt lở",
	});
	expect(incidentPopupDetails({ ...incident, title: undefined }).title).toBe(
		"Chưa xác định loại sự cố"
	);
});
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
	).toEqual(["1", "4"]);
	expect(
		features.filter((f) => f.properties.kind === "access").map((f) => f.properties.id)
	).toEqual(["3"]);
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

it.each(["ORIGIN_CHAINAGE", "ROUTE_CALIBRATED_CHAINAGE", "SEARCH_CALIBRATED_CHAINAGE"])(
	"renders a %s estimate as an approximate point, never a fabricated area",
	(accuracyKind) => {
		const features = spatialIncidentFeatures([
			{
				...point,
				precision: "ESTIMATED_POINT",
				accuracyKind,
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
	}
);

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
