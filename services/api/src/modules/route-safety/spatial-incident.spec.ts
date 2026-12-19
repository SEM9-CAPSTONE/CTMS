import type { DataSource } from "typeorm";
import {
	geometryPrecision,
	parseChainage,
	parseExplicitCoordinates,
	resolveDiscoverySearchArea,
	resolveDiscoverySpatial,
	resolveOsmIncidentReference,
	resolveSpatialReference,
} from "./spatial-incident";
const query = jest.fn();
const db = { query } as unknown as DataSource;
const alignment = {
	scopeName: "Khu Rừng Xanh",
	administrativeArea: "Nam Sơn",
	name: "Đường Sườn Núi",
	kind: "CHAINAGE" as const,
	roadRef: "XT-01",
	sourceUrl: "https://example.invalid/alignment",
	permissionRef: "Authorized survey",
	geometry: {
		type: "LineString" as const,
		coordinates: [
			[105, 21],
			[105.01, 21],
		] as [number, number][],
	},
	chainage: { startMeters: 8000, endMeters: 10000, linearCalibration: true as const },
};
const scope = alignment.scopeName;
const ref = {
	kind: "CHAINAGE" as const,
	name: alignment.name,
	roadRef: alignment.roadRef,
	fromMeters: 9000,
};
const point = { type: "Point", coordinates: [105.005, 21] };
beforeEach(() => query.mockReset());
it("uses original measured interval, not route length, for point and range", async () => {
	query
		.mockResolvedValueOnce([{ geometry: point }])
		.mockResolvedValueOnce([{ geometry: alignment.geometry }]);
	expect((await resolveSpatialReference(db, scope, ref, undefined, [alignment]))?.precision).toBe(
		"VERIFIED_POINT"
	);
	expect(query.mock.calls[0][1]).toEqual([JSON.stringify(alignment.geometry), 0.5, 0.5]);
	expect(
		(await resolveSpatialReference(db, scope, { ...ref, toMeters: 9500 }, undefined, [alignment]))
			?.precision
	).toBe("VERIFIED_SEGMENT");
	expect(query.mock.calls[1][1].slice(1)).toEqual([0.5, 0.75]);
});

it("plots only the confirmed search area, not a guessed Km point or blocked geometry", async () => {
	const lead = {
		sourceUrl: "https://example.invalid/lead",
		geographicStatus: "LOCATION_CANDIDATE_REVIEW",
		searchScopes: [`${scope}|Nam Sơn`],
		physicalSearchSignal: true,
	};
	const bbox = [104.99, 20.99, 105.02, 21.02];
	query.mockResolvedValue([{ intersects: true }]);
	const result = await resolveDiscoverySearchArea(
		db,
		alignment.geometry,
		`${scope}|Nam Sơn`,
		[lead],
		bbox
	);
	expect(result).toMatchObject({
		category: "INFORMATION",
		precision: "APPROXIMATE_AREA",
		effect: "UNVERIFIED",
		applicability: "UNRESOLVED_SCOPE",
		geometry: { type: "Polygon" },
	});
	expect(result?.blockedGeometry).toBeUndefined();
	for (const candidate of [
		{ ...lead, geographicStatus: "ADMIN_CONTEXT_UNRESOLVED" },
		{ ...lead, searchScopes: ["Other forest|Nam Sơn"] },
		{ ...lead, searchScopes: [...lead.searchScopes, "Other forest|Nam Sơn"] },
		{ ...lead, physicalSearchSignal: false, commercialCandidate: true },
	])
		expect(
			await resolveDiscoverySearchArea(
				db,
				alignment.geometry,
				`${scope}|Nam Sơn`,
				[candidate],
				bbox
			)
		).toBeUndefined();
	expect(
		await resolveDiscoverySearchArea(db, alignment.geometry, `${scope}|Nam Sơn`, [lead])
	).toBeUndefined();
	query.mockResolvedValue([{ intersects: false }]);
	expect(
		await resolveDiscoverySearchArea(db, alignment.geometry, `${scope}|Nam Sơn`, [lead], bbox)
	).toBeUndefined();
});
it("fails closed on ambiguous, unauthorized, out-of-range, or uncalibrated references", async () => {
	expect(
		await resolveSpatialReference(db, scope, ref, undefined, [alignment, alignment])
	).toBeUndefined();
	expect(
		await resolveSpatialReference(db, scope, ref, undefined, [{ ...alignment, permissionRef: "" }])
	).toBeUndefined();
	expect(
		await resolveSpatialReference(db, scope, { ...ref, fromMeters: 12000 }, undefined, [alignment])
	).toBeUndefined();
	expect(
		await resolveSpatialReference(db, scope, ref, undefined, [
			{ ...alignment, chainage: undefined },
		])
	).toBeUndefined();
	expect(
		await resolveSpatialReference(db, "Other area", ref, undefined, [alignment])
	).toBeUndefined();
	expect(query).not.toHaveBeenCalled();
});
it("parses only explicit chainage and coordinate references", () => {
	expect(parseChainage("Km9+250")).toBe(9250);
	expect(parseChainage("9 km từ cổng")).toBeUndefined();
	expect(parseExplicitCoordinates("vĩ độ: 21.005; kinh độ: 105.006")).toEqual({
		type: "Point",
		coordinates: [105.006, 21.005],
	});
	expect(parseExplicitCoordinates("21.005,105.006")).toBeUndefined();
	expect(geometryPrecision()).toBe("UNRESOLVED");
});
it("keeps source-backed geographic hints advisory and separates commercial scope", async () => {
	const line = alignment.geometry;
	query.mockResolvedValue([{ intersects: true }]);
	const report = await resolveDiscoverySpatial(
		db,
		line,
		`${scope}|Nam Sơn`,
		[
			{
				sourceUrl: "https://example.invalid/article",
				location: "Km9",
				affectedRoadOrTrail: alignment.name,
				administrativeArea: "Nam Sơn",
				incidentType: "sạt lở",
				commercialRestriction: "PROHIBITED",
			},
		],
		[104.99, 20.99, 105.02, 21.02]
	);
	expect(report).toHaveLength(2);
	expect(
		report.every(
			(i) =>
				i.effect === "UNVERIFIED" &&
				i.precision === "APPROXIMATE_AREA" &&
				i.applicability === "POTENTIAL_APPLICABILITY"
		)
	).toBe(true);
	expect(report.map((i) => i.category)).toEqual(["PHYSICAL", "COMMERCIAL"]);
	expect(report.every((i) => !i.blockedGeometry)).toBe(true);
});

it("matches only an explicitly tagged milestone on the named road", () => {
	const fact = {
		sourceUrl: "https://example.invalid/article",
		location: "Km9+250",
		affectedRoadOrTrail: "XT-01",
	};
	const data = [
		{ type: "node", id: 1, lon: 105, lat: 21, tags: { highway: "milestone", ref: "Km9+250" } },
		{ type: "way", id: 2, nodes: [1], tags: { ref: "XT-01" } },
	];
	expect(resolveOsmIncidentReference(data, [104.9, 20.9, 105.1, 21.1], fact)?.geometry).toEqual({
		type: "Point",
		coordinates: [105, 21],
	});
	expect(
		resolveOsmIncidentReference(data, [104.9, 20.9, 105.1, 21.1], {
			...fact,
			affectedRoadOrTrail: "Other road",
		})
	).toBeUndefined();
	expect(
		resolveOsmIncidentReference(data, [104.9, 20.9, 105.1, 21.1], { ...fact, location: "Km9+251" })
	).toBeUndefined();
});
