import type { DataSource } from "typeorm";
import { type Element, TrailReadError } from "../trekking-routes/trail-network";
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
it("uses source-backed nonzero anchors and cached mapped geometry only as advisory coverage", async () => {
	const from = { name: "Gate Alpha", position: [105, 21] };
	const to = { name: "Station Beta", position: [105.01, 21] };
	const anchor = (name: string, meters: number) =>
		claim({
			name,
			meters,
			road: alignment.name,
			basis: "EXPLICIT_MARKER" as const,
			sourceUrl: "https://example.invalid/road-markers",
		});
	const fact = {
		...spatialFact,
		spatialEvidence: {
			...spatialFact.spatialEvidence,
			fields: {
				roadReference: claim(alignment.name),
				chainage: claim({ fromMeters: 3500 }),
				roadCalibrationAnchors: [anchor(from.name, 3000), anchor(to.name, 4000)],
			},
		},
	};
	query
		.mockResolvedValueOnce([{ valid: true, length: 1040 }])
		.mockResolvedValueOnce([{ intersects: true, nearby: true }]);
	const [result] = await resolveDiscoverySpatial(
		db,
		alignment.geometry,
		spatialScope,
		[fact],
		spatialBbox,
		undefined,
		undefined,
		[{ source: "MAPTILER", from, to, geometry: alignment.geometry }]
	);
	expect(result).toMatchObject({
		precision: "ESTIMATED_POINT",
		geometryRole: "REFERENCE_COVERAGE",
		accuracyKind: "ROUTE_CALIBRATED_CHAINAGE",
		effect: "UNVERIFIED",
		applicability: "POTENTIAL_APPLICABILITY",
		geometry: { type: "Point", coordinates: [105.005, 21] },
	});
	expect(result.blockedGeometry).toBeUndefined();
	const [unmatched] = await resolveDiscoverySpatial(
		db,
		alignment.geometry,
		spatialScope,
		[fact],
		spatialBbox,
		undefined,
		undefined,
		[
			{
				source: "MAPTILER",
				from: { ...from, name: "Other Gate" },
				to,
				geometry: alignment.geometry,
			},
		]
	);
	expect(unmatched.precision).toBe("UNRESOLVED");
});
it("maps search-only calibration with corroborated anchors and cached geometry, without extraction or OSM", async () => {
	const lead = {
		sourceUrl: "https://incident.example/report",
		physicalSearchSignal: true,
		searchRoadTokens: [{ scope: spatialScope, road: alignment.name, meters: 3500 }],
	};
	const from = { name: "Gate Alpha", position: [105, 21] };
	const to = { name: "Station Beta", position: [105.01, 21] };
	const routes = [{ source: "MAPTILER", from, to, geometry: alignment.geometry }];
	const anchors = ["https://first.example/road", "https://second.example/road"].flatMap(
		(sourceUrl) => [
			{
				name: from.name,
				meters: 3000,
				road: alignment.name,
				scope: spatialScope,
				sourceUrl,
				basis: "EXPLICIT_MARKER" as const,
			},
			{
				name: to.name,
				meters: 4000,
				road: alignment.name,
				scope: spatialScope,
				sourceUrl,
				basis: "EXPLICIT_MARKER" as const,
			},
		]
	);
	query.mockResolvedValue([{ valid: true, length: 1040, nearby: true }]);
	const resolve = (tokens: typeof anchors) =>
		resolveDiscoverySearchReferences(
			db,
			alignment.geometry,
			spatialScope,
			[lead],
			spatialBbox,
			undefined,
			undefined,
			routes,
			tokens
		);
	const [result] = await resolve(anchors);
	expect(result).toMatchObject({
		geometry: point,
		accuracyKind: "SEARCH_CALIBRATED_CHAINAGE",
		precision: "ESTIMATED_POINT",
		geometryRole: "REFERENCE_COVERAGE",
		effect: "UNVERIFIED",
		verificationStatus: "UNVERIFIED",
		lifecycleStatus: "UNKNOWN",
	});
	expect(result.blockedGeometry).toBeUndefined();
	expect(result.referenceUrls).toEqual(
		expect.arrayContaining([lead.sourceUrl, anchors[0].sourceUrl, anchors[2].sourceUrl])
	);
	expect(await resolve(anchors.slice(0, 2))).toEqual([]);
	expect(await resolve(anchors.map((a) => ({ ...a, scope: "Other place|Other region" })))).toEqual(
		[]
	);
	expect(await resolve([...anchors, { ...anchors[0], meters: 3100 }])).toEqual([]);
	query.mockResolvedValue([{ valid: true, length: 1040, nearby: false }]);
	expect(await resolve(anchors)).toEqual([]);
});

it("measures a connected approach only through shared provider vertices in either direction", async () => {
	const road = "đường lên đỉnh Mây Xanh";
	const scope = "Mây Xanh|Sơn Nam";
	const tokens = ["one", "two"].map((host) => ({
		road,
		scope,
		sourceUrl: `https://${host}.example/road`,
		name: "Quốc lộ 8",
		meters: 0,
		basis: "APPROACH_JUNCTION" as const,
	}));
	const points: [number, number][] = [
		[105, 21],
		[105.002, 21],
		[105.004, 21],
		[105.006, 21],
	];
	const elements: Element[] = [
		...points.map(([lon, lat], i) => ({ type: "node", id: i + 1, lon, lat })),
		{ type: "way", id: 10, nodes: [5, 1], tags: { highway: "trunk", ref: "QL.8" } },
		{ type: "way", id: 11, nodes: [2, 1], tags: { highway: "tertiary", name: "Mây Xanh" } },
		{ type: "way", id: 12, nodes: [4, 3, 2], tags: { highway: "service" } },
	];
	const resolve = (coordinates = points.slice(1), claims = tokens, source = "MAPTILER") => {
		const geometry = { type: "LineString" as const, coordinates };
		return resolveDiscoverySearchReferences(
			db,
			geometry,
			scope,
			[
				{
					sourceUrl: "https://news.example/a",
					physicalSearchSignal: true,
					searchRoadTokens: [{ scope, road, meters: 500 }],
				},
			],
			spatialBbox,
			async () => elements,
			[],
			[{ geometry, source }],
			claims
		);
	};
	query.mockImplementation(async (sql: string) =>
		sql.includes("ST_DumpSegments") ? [{ geometry: point }] : [{ nearby: true }]
	);
	for (const coords of [points.slice(1), points.slice(1).reverse()]) {
		expect(await resolve(coords)).toMatchObject([
			{
				geometry: point,
				effect: "UNVERIFIED",
				lifecycleStatus: "UNKNOWN",
				precision: "ESTIMATED_POINT",
			},
		]);
	}
	const args = query.mock.calls.find(([sql]) => sql.includes("ST_DumpSegments"))?.[1];
	expect(JSON.parse(args[0]).coordinates).toEqual(points);
	expect(JSON.parse(args[1]).coordinates).toEqual(points.slice(0, 2));
	expect(await resolve(points.slice(1, 3))).toEqual([]);
	expect(await resolve(undefined, tokens.slice(0, 1))).toEqual([]);
	expect(await resolve(undefined, tokens, "CTMS")).toEqual([]);
	expect(
		await resolve(undefined, [...tokens, ...tokens.map((t) => ({ ...t, name: "QL9" }))])
	).toEqual([]);
	elements.push({ type: "way", id: 13, nodes: [2, 6], tags: { highway: "service" } });
	expect(await resolve()).toEqual([]);
});

it("maps even a single explicit search road token only with independent chainage evidence", async () => {
	const tokens = [
		{ scope: spatialScope, road: alignment.name, meters: 9000, incidentType: "sạt lở" },
	];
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
		title: "Báo cáo sạt lở",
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
				throw new TrailReadError("INCOMPLETE", "HTTP_502");
			},
			diagnostics
		)
	).toEqual([]);
	expect(diagnostics).toMatchObject([
		{
			status: "OSM_UNAVAILABLE",
			providerFailure: "HTTP_502",
			providerPrimaryFailure: "INCOMPLETE",
			providerFallbackFailure: "HTTP_502",
		},
	]);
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
it("reuses a previously mapped chainage during a provider failure only near the selected route", async () => {
	const candidate = {
		sourceUrl: "https://example.invalid/a",
		physicalSearchSignal: true,
		searchRoadTokens: [{ scope: spatialScope, road: alignment.name, meters: 9000 }],
	};
	const stored = new Map<string, string>();
	const cache = {
		get: jest.fn(async (key: string) => stored.get(key) ?? null),
		set: jest.fn(async (key: string, value: string) => stored.set(key, value)),
		del: jest.fn(async (key: string) => Number(stored.delete(key))),
	};
	const diagnostics: import("./spatial-incident").SearchReferenceDiagnostic[] = [];
	const read = jest.fn().mockResolvedValue([
		{ type: "node", id: 1, lon: 105.005, lat: 21, tags: { highway: "milestone", ref: "Km9" } },
		{ type: "node", id: 2, lon: 105.01, lat: 21 },
		{ type: "way", id: 10, nodes: [1, 2], tags: { highway: "track", name: alignment.name } },
	]);
	const resolve = (candidates = [candidate]) =>
		resolveDiscoverySearchReferences(
			db,
			alignment.geometry,
			spatialScope,
			candidates,
			spatialBbox,
			read,
			diagnostics,
			[],
			[],
			cache
		);
	query.mockResolvedValue([{ nearby: true }]);
	await expect(resolve()).resolves.toMatchObject([{ geometry: point }]);
	expect(cache.set).toHaveBeenCalledWith(expect.any(String), expect.any(String), "EX", 604800);
	expect(cache.get).not.toHaveBeenCalled();

	read.mockRejectedValue(new TrailReadError("OVERPASS_TIMEOUT", "HTTP_502"));
	await expect(resolve()).resolves.toMatchObject([
		{
			geometry: point,
			precision: "ESTIMATED_POINT",
			verificationStatus: "UNVERIFIED",
			applicability: "POTENTIAL_APPLICABILITY",
			reason: expect.stringContaining("dữ liệu định vị đã lưu"),
		},
	]);
	expect(diagnostics.at(-1)).toMatchObject({
		status: "CACHED_REFERENCE",
		providerFailure: "HTTP_502",
	});
	expect(cache.set).toHaveBeenCalledTimes(1);
	await expect(resolve([])).resolves.toEqual([]);
	query.mockResolvedValue([{ nearby: false }]);
	await expect(resolve()).resolves.toEqual([]);
	expect(diagnostics.at(-1)?.status).toBe("OUTSIDE_CORRIDOR");

	read.mockResolvedValue([]);
	await expect(resolve()).resolves.toEqual([]);
	expect(stored.size).toBe(0);
	read.mockRejectedValue(new TrailReadError("OVERPASS_TIMEOUT", "HTTP_502"));
	await expect(resolve()).resolves.toEqual([]);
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
