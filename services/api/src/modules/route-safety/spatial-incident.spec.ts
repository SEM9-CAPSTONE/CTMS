import type { DataSource } from "typeorm";
import type { Element } from "../trekking-routes/trail-network";
import {
	geometryPrecision,
	parseChainage,
	parseExplicitCoordinates,
	resolveDiscoverySearchArea,
	resolveDiscoverySearchReferences,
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

it("never returns an area geometry from search bounding boxes", async () => {
	const lead = {
		sourceUrl: "https://example.invalid/lead",
		geographicStatus: "LOCATION_CANDIDATE_REVIEW",
		searchScopes: [`${scope}|Nam Sơn`],
		physicalSearchSignal: true,
	};
	const result = await resolveDiscoverySearchArea(
		db,
		alignment.geometry,
		`${scope}|Nam Sơn`,
		[lead],
		[104.99, 20.99, 105.02, 21.02]
	);
	expect(result).toMatchObject({
		category: "INFORMATION",
		precision: "UNRESOLVED",
		effect: "UNVERIFIED",
	});
	expect(result?.geometry).toBeUndefined();
	expect(query).not.toHaveBeenCalled();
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
				i.precision === "UNRESOLVED" &&
				i.applicability === "UNRESOLVED_SCOPE"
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

const claim = <T>(value: T) => ({ value, evidenceReferences: ["E123456789abc-1"] });
const spatialFact = {
	sourceUrl: "https://example.invalid/authorized",
	location: "Km9",
	affectedRoadOrTrail: alignment.name,
	administrativeArea: alignment.administrativeArea,
	incidentType: "sạt lở",
	eventDate: "2025-10-29",
	temporalStatus: "HISTORICAL_REPORT",
	spatialEvidence: {
		version: 1 as const,
		status: "EVIDENCE_VALIDATED" as const,
		fields: { coordinates: claim({ longitude: 105.005, latitude: 21, crs: "EPSG:4326" }) },
	},
};
const spatialScope = `${scope}|${alignment.administrativeArea}`;
const spatialBbox = [104.99, 20.99, 105.02, 21.02];
it("maps even a single explicit search road token only with independent chainage evidence", async () => {
	const tokens = [{ scope: spatialScope, road: alignment.name, meters: 9000 }];
	const first = {
		sourceUrl: "https://example.invalid/a",
		physicalSearchSignal: true,
		searchRoadTokens: tokens,
	};
	const second = { ...first, sourceUrl: "https://other.invalid/b" };
	const read = jest.fn().mockResolvedValue([
		{ type: "node", id: 1, lon: 105.005, lat: 21, tags: { highway: "milestone", ref: "Km9" } },
		{ type: "node", id: 2, lon: 105.01, lat: 21 },
		{ type: "way", id: 10, nodes: [1, 2], tags: { highway: "track", name: alignment.name } },
	]);
	query.mockResolvedValue([{ nearby: true }]);
	const [single] = await resolveDiscoverySearchReferences(
		db,
		alignment.geometry,
		spatialScope,
		[first],
		spatialBbox,
		read
	);
	expect(read).toHaveBeenCalledWith([alignment.name]);
	expect(single).toMatchObject({
		geometry: point,
		precision: "ESTIMATED_POINT",
		geometryRole: "REFERENCE_COVERAGE",
		verificationStatus: "UNVERIFIED",
		effect: "UNVERIFIED",
		applicability: "POTENTIAL_APPLICABILITY",
	});
	expect(single.blockedGeometry).toBeUndefined();
	expect(single.referenceUrls).toEqual(
		expect.arrayContaining([first.sourceUrl, "https://www.openstreetmap.org/node/1"])
	);
	const aliasLead = {
		...first,
		searchRoadTokens: [{ scope: spatialScope, road: "Quốc lộ 12A", meters: 9000 }],
	};
	const aliasRoad: Element[] = [
		{ type: "node", id: 1, lon: 105.005, lat: 21, tags: { highway: "milestone", ref: "Km9" } },
		{ type: "node", id: 2, lon: 105.01, lat: 21 },
		{ type: "way", id: 10, nodes: [1, 2], tags: { highway: "secondary", ref: "QL12A" } },
	];
	expect(
		await resolveDiscoverySearchReferences(
			db,
			alignment.geometry,
			spatialScope,
			[aliasLead],
			spatialBbox,
			async () => aliasRoad
		)
	).toMatchObject([{ geometry: point, precision: "ESTIMATED_POINT", effect: "UNVERIFIED" }]);
	const conflictingAlias: Element[] = [
		...aliasRoad,
		{ type: "node", id: 3, lon: 105.005, lat: 21.01 },
		{ type: "node", id: 4, lon: 105.01, lat: 21.01 },
		{ type: "way", id: 11, nodes: [3, 4], tags: { highway: "secondary", ref: "QL12A" } },
	];
	expect(
		await resolveDiscoverySearchReferences(
			db,
			alignment.geometry,
			spatialScope,
			[aliasLead],
			spatialBbox,
			async () => conflictingAlias
		)
	).toEqual([]);
	const [incident] = await resolveDiscoverySearchReferences(
		db,
		alignment.geometry,
		spatialScope,
		[first, second],
		spatialBbox,
		read
	);
	expect(incident).toMatchObject({
		geometry: point,
		precision: "ESTIMATED_POINT",
		geometryRole: "REFERENCE_COVERAGE",
		verificationStatus: "UNVERIFIED",
		effect: "UNVERIFIED",
		applicability: "POTENTIAL_APPLICABILITY",
	});
	expect(incident.blockedGeometry).toBeUndefined();
	const roadWithoutMilestone = async (): Promise<Element[]> => [
		{ type: "node", id: 1, lon: 105.005, lat: 21 },
		{ type: "node", id: 2, lon: 105.01, lat: 21 },
		{ type: "way", id: 10, nodes: [1, 2], tags: { highway: "track", name: alignment.name } },
	];
	query.mockResolvedValue([{ valid: true, nearby: true }]);
	const diagnostics: import("./spatial-incident").SearchReferenceDiagnostic[] = [];
	const [singleReference] = await resolveDiscoverySearchReferences(
		db,
		alignment.geometry,
		spatialScope,
		[first],
		spatialBbox,
		roadWithoutMilestone,
		diagnostics
	);
	expect(singleReference).toMatchObject({
		category: "INFORMATION",
		geometryRole: "REFERENCE_COVERAGE",
		effect: "UNVERIFIED",
	});
	expect(singleReference.blockedGeometry).toBeUndefined();
	expect(diagnostics).toMatchObject([
		{ status: "ROAD_REFERENCE_ONLY", mappedWays: 1, mappedMilestones: 0 },
	]);
	diagnostics.length = 0;
	expect(
		await resolveDiscoverySearchReferences(
			db,
			alignment.geometry,
			spatialScope,
			[first],
			spatialBbox,
			async () => [],
			diagnostics
		)
	).toEqual([]);
	expect(diagnostics).toMatchObject([{ status: "ROAD_NOT_MAPPED", mappedWays: 0 }]);
	diagnostics.length = 0;
	expect(
		await resolveDiscoverySearchReferences(
			db,
			alignment.geometry,
			spatialScope,
			[first],
			spatialBbox,
			async () => {
				throw Error("rate limited");
			},
			diagnostics
		)
	).toEqual([]);
	expect(diagnostics).toMatchObject([{ status: "OSM_UNAVAILABLE" }]);
	const [roadReference] = await resolveDiscoverySearchReferences(
		db,
		alignment.geometry,
		spatialScope,
		[first, second],
		spatialBbox,
		roadWithoutMilestone
	);
	expect(roadReference).toMatchObject({
		geometry: { type: "LineString" },
		category: "INFORMATION",
		geometryRole: "REFERENCE_COVERAGE",
		effect: "UNVERIFIED",
	});
	expect(roadReference.blockedGeometry).toBeUndefined();
});
it("estimates from a documented Km0 on a unique named road, never the Host origin", async () => {
	const fact = {
		...spatialFact,
		location: "Km1",
		spatialEvidence: {
			...spatialFact.spatialEvidence,
			fields: {
				roadReference: claim(alignment.name),
				chainage: claim({ fromMeters: 1000 }),
				chainageOrigin: claim({
					name: "Cổng Rừng",
					road: alignment.name,
					meters: 0 as const,
					sourceUrl: "https://example.invalid/road-origin",
				}),
			},
		},
	};
	const elements: Element[] = [
		{ type: "node", id: 1, lon: 105, lat: 21, tags: { name: "Cổng Rừng" } },
		{ type: "node", id: 2, lon: 105.015, lat: 21 },
		{ type: "way", id: 10, nodes: [1, 2], tags: { highway: "track", name: alignment.name } },
	];
	query.mockResolvedValueOnce([{ geometry: point }]).mockResolvedValueOnce([{ intersects: true }]);
	const [result] = await resolveDiscoverySpatial(
		db,
		alignment.geometry,
		spatialScope,
		[fact],
		spatialBbox,
		async () => elements
	);
	expect(result).toMatchObject({
		geometry: point,
		precision: "ESTIMATED_POINT",
		accuracyKind: "ORIGIN_CHAINAGE",
		effect: "UNVERIFIED",
		applicability: "POTENTIAL_APPLICABILITY",
		referenceUrls: ["https://www.openstreetmap.org/node/1", "https://example.invalid/road-origin"],
	});
	expect(result.blockedGeometry).toBeUndefined();
	expect(result.uncertaintyGeometry).toBeUndefined();
	expect(query.mock.calls[0][1].slice(1)).toEqual([1000, 1000]);
	const ambiguous: Element[] = [
		...elements,
		{ type: "node", id: 3, lon: 105.005, lat: 21.01 },
		{ type: "way", id: 11, nodes: [1, 3], tags: { highway: "track", name: alignment.name } },
	];
	const [unresolved] = await resolveDiscoverySpatial(
		db,
		alignment.geometry,
		spatialScope,
		[fact],
		spatialBbox,
		async () => ambiguous
	);
	expect(unresolved.precision).toBe("UNRESOLVED");
});
it("renders a source-backed coordinate as an advisory historical point, not a block", async () => {
	query.mockResolvedValue([{ intersects: true }]);
	const [result] = await resolveDiscoverySpatial(
		db,
		alignment.geometry,
		spatialScope,
		[spatialFact],
		spatialBbox,
		undefined,
		async () => true
	);
	expect(result).toMatchObject({
		geometry: point,
		precision: "VERIFIED_POINT",
		effect: "UNVERIFIED",
		applicability: "POTENTIAL_APPLICABILITY",
		eventDate: "2025-10-29",
		temporalStatus: "HISTORICAL_REPORT",
		referenceUrl: spatialFact.sourceUrl,
	});
	expect(result.blockedGeometry).toBeUndefined();
});
it("does not verify a coordinate from the search bounding box alone", async () => {
	for (const verify of [undefined, async () => false]) {
		const [result] = await resolveDiscoverySpatial(
			db,
			alignment.geometry,
			spatialScope,
			[spatialFact],
			spatialBbox,
			undefined,
			verify
		);
		expect(result.precision).toBe("UNRESOLVED");
		expect(result.geometry).toBeUndefined();
	}
});
it("rejects missing evidence references, unsupported CRS and conflicting coordinates", async () => {
	const invalid = {
		...spatialFact,
		spatialEvidence: {
			...spatialFact.spatialEvidence,
			fields: {
				coordinates: {
					value: { longitude: 105.005, latitude: 21, crs: "EPSG:4326" },
					evidenceReferences: [],
				},
			},
		},
	};
	const different = {
		...spatialFact,
		sourceUrl: "https://example.invalid/conflicting",
		spatialEvidence: {
			...spatialFact.spatialEvidence,
			fields: { coordinates: claim({ longitude: 105.006, latitude: 21, crs: "EPSG:4326" }) },
		},
	};
	const unsupported = {
		...spatialFact,
		spatialEvidence: {
			...spatialFact.spatialEvidence,
			fields: { coordinates: claim({ longitude: 105.005, latitude: 21, crs: "VN-2000" }) },
		},
	};
	for (const facts of [[invalid], [unsupported], [spatialFact, different]]) {
		const result = await resolveDiscoverySpatial(
			db,
			alignment.geometry,
			spatialScope,
			facts,
			spatialBbox,
			undefined,
			async () => true
		);
		expect(result.every((i) => i.precision === "UNRESOLVED" && !i.geometry)).toBe(true);
	}
});
it("does not conflate two dated incidents on adjacent kilometre markers", async () => {
	query.mockResolvedValue([{ intersects: true }]);
	const newer = {
		...spatialFact,
		sourceUrl: "https://example.invalid/new",
		location: "Km9+900",
		eventDate: "2026-10-29",
		spatialEvidence: {
			...spatialFact.spatialEvidence,
			fields: { coordinates: claim({ longitude: 105.006, latitude: 21, crs: "EPSG:4326" }) },
		},
	};
	const result = await resolveDiscoverySpatial(
		db,
		alignment.geometry,
		spatialScope,
		[spatialFact, newer],
		spatialBbox,
		undefined,
		async () => true
	);
	expect(result.map((i) => i.precision)).toEqual(["VERIFIED_POINT", "VERIFIED_POINT"]);
});
it("resolves an evidenced chainage interval only through the calibrated road catalog", async () => {
	const previous = process.env.ROUTE_SPATIAL_REFERENCE_CATALOG;
	process.env.ROUTE_SPATIAL_REFERENCE_CATALOG = JSON.stringify([alignment]);
	try {
		query
			.mockResolvedValueOnce([{ geometry: alignment.geometry }])
			.mockResolvedValueOnce([{ intersects: true }]);
		const [result] = await resolveDiscoverySpatial(
			db,
			alignment.geometry,
			spatialScope,
			[
				{
					...spatialFact,
					spatialEvidence: {
						...spatialFact.spatialEvidence,
						fields: {
							roadReference: claim(alignment.name),
							chainage: claim({ fromMeters: 9000, toMeters: 9500 }),
						},
					},
				},
			],
			spatialBbox,
			undefined,
			async () => true
		);
		expect(result).toMatchObject({
			precision: "VERIFIED_SEGMENT",
			effect: "UNVERIFIED",
			referenceUrl: alignment.sourceUrl,
		});
		expect(query.mock.calls[0][1].slice(1)).toEqual([0.5, 0.75]);
	} finally {
		if (previous === undefined)
			Reflect.deleteProperty(process.env, "ROUTE_SPATIAL_REFERENCE_CATALOG");
		else process.env.ROUTE_SPATIAL_REFERENCE_CATALOG = previous;
	}
});

it("resolves an explicitly identified road section, landmark and approximate area only from matching references", async () => {
	const previous = process.env.ROUTE_SPATIAL_REFERENCE_CATALOG;
	const area = {
		type: "Polygon",
		coordinates: [
			[
				[105, 21],
				[105.01, 21],
				[105.01, 21.01],
				[105, 21],
			],
		],
	};
	const common = {
		scopeName: scope,
		administrativeArea: alignment.administrativeArea,
		permissionRef: alignment.permissionRef,
		sourceUrl: alignment.sourceUrl,
	};
	process.env.ROUTE_SPATIAL_REFERENCE_CATALOG = JSON.stringify([
		{
			...common,
			kind: "ROAD_SECTION",
			name: "đoạn từ Cầu Gỗ đến Cổng Rừng",
			roadRef: alignment.name,
			geometry: alignment.geometry,
		},
		{ ...common, kind: "LANDMARK", name: "Cầu Gỗ", geometry: point },
		{ ...common, kind: "AREA", name: "Rừng Mây Tím", geometry: area },
	]);
	query.mockResolvedValue([{ intersects: true }]);
	try {
		const cases = [
			{
				fields: {
					roadReference: claim(alignment.name),
					roadSection: claim("đoạn từ Cầu Gỗ đến Cổng Rừng"),
				},
				precision: "VERIFIED_SEGMENT",
			},
			{ fields: { landmark: claim("Cầu Gỗ") }, precision: "VERIFIED_POINT" },
			{ fields: { approximateArea: claim("Rừng Mây Tím") }, precision: "APPROXIMATE_AREA" },
		];
		for (const { fields, precision } of cases) {
			const [result] = await resolveDiscoverySpatial(
				db,
				alignment.geometry,
				spatialScope,
				[{ ...spatialFact, spatialEvidence: { ...spatialFact.spatialEvidence, fields } }],
				spatialBbox,
				undefined,
				async () => true
			);
			expect(result).toMatchObject({
				precision,
				effect: "UNVERIFIED",
				referenceUrl: alignment.sourceUrl,
			});
			expect(result.blockedGeometry).toBeUndefined();
		}
	} finally {
		if (previous === undefined)
			Reflect.deleteProperty(process.env, "ROUTE_SPATIAL_REFERENCE_CATALOG");
		else process.env.ROUTE_SPATIAL_REFERENCE_CATALOG = previous;
	}
});
