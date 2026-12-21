import { ConfigService } from "@nestjs/config";
import {
	type CommuneBoundary,
	type NchmfBoundaryCacheService,
	parseCommuneBoundary,
} from "./nchmf-boundary-cache.service";
import { readProviderJson } from "./nchmf-http";
import { NCHMF, nchmfHour } from "./nchmf-safety.policy";
import { NchmfSafetyService, nchmfFailure } from "./nchmf-safety.service";
import { parseNchmfWarnings } from "./nchmf-warning";
import {
	type NchmfWmtsService,
	extractNchmfTile,
	extractNchmfTileCoverage,
	nchmfTileUrl,
	routeTiles,
	tileEnvelope,
} from "./nchmf-wmts";
import { routeEnvelope } from "./route-context.policy";

const NOW = Date.parse("2026-10-30T07:30:00Z");
const geometry = {
	type: "LineString" as const,
	coordinates: [
		[107.27, 21],
		[107.3, 21.01],
	] as [number, number][],
};
const timestamp = (value: string) => `/Date(${Date.parse(value)})/`;
const warning = (patch: Record<string, unknown> = {}) => ({
	commune_id: 8345,
	commune_name: "Phường Cẩm Bình",
	district_name: "TP.Cẩm Phả",
	provinceName: "Quảng Ninh",
	thoigian: timestamp("2026-10-30T07:00:00Z"),
	ngay_capnhat: timestamp("2026-10-30T07:05:00Z"),
	sogiodubao: 6,
	nguycosatlo: "Cao",
	nguycoluquet: "Trung bình",
	...patch,
});
const boundaries = (matched = 1) => ({
	type: "FeatureCollection",
	numberMatched: matched,
	numberReturned: 1,
	features: [
		{
			type: "Feature",
			properties: { gid: 8345 },
			geometry: {
				type: "Polygon",
				coordinates: [
					[
						[107.26, 20.99],
						[107.31, 20.99],
						[107.31, 21.02],
						[107.26, 20.99],
					],
				],
			},
		},
	],
});
const json = (value: unknown) =>
	new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });

describe("NCHMF live collection", () => {
	let fetchMock: jest.SpyInstance<ReturnType<typeof fetch>, Parameters<typeof fetch>>;
	beforeEach(() => {
		jest.spyOn(Date, "now").mockReturnValue(NOW);
		fetchMock = jest.spyOn(global, "fetch");
	});
	afterEach(() => jest.restoreAllMocks());
	const service = () => new NchmfSafetyService(new ConfigService());
	const enqueue = (rows: unknown = [warning()], regions: unknown = boundaries()) => {
		fetchMock.mockResolvedValueOnce(json(rows)).mockResolvedValueOnce(json(regions));
	};
	it("fetches this hour in Vietnam and maps both hazards to real administrative polygons", async () => {
		enqueue();
		const result = await service().collect(geometry);
		expect(result.source).toMatchObject({
			status: "LIVE",
			dataTime: "2026-10-30T07:00:00.000Z",
			validUntil: "2026-10-30T13:00:00.000Z",
		});
		expect(String(fetchMock.mock.calls[0][1]?.body)).toContain("date=2026-10-30+14%3A00%3A00");
		const url = new URL(String(fetchMock.mock.calls[1][0]));
		expect(url.searchParams.get("srsName")).toBe("CRS:84");
		expect(url.searchParams.get("bbox")).toBe(`${routeEnvelope(geometry, 300).join(",")},CRS:84`);
		expect(result.candidates).toHaveLength(2);
		expect(result.candidates[0]).toMatchObject({
			severity: "HIGH",
			geometryRole: "administrative_warning_area",
			issuedAt: "2026-10-30T07:05:00.000Z",
		});
		expect(result.candidates[0].geometry.type).toBe("Polygon");
	});
	it("does not reuse a completed response on the next analysis", async () => {
		const provider = service();
		enqueue();
		await provider.collect(geometry);
		enqueue([warning({ nguycosatlo: "Rất cao" })]);
		const next = await provider.collect(geometry);
		expect(fetchMock).toHaveBeenCalledTimes(4);
		expect(next.candidates[0].severity).toBe("VERY_HIGH");
	});
	it("retries HTTP 400 with the explicit longitude-latitude CRS identifier", async () => {
		fetchMock.mockResolvedValueOnce(json([warning()]));
		fetchMock.mockResolvedValueOnce(
			new Response('<ows:Exception exceptionCode="InvalidParameterValue" locator="srsName"/>', {
				status: 400,
			})
		);
		fetchMock.mockResolvedValueOnce(json(boundaries()));
		const result = await service().collect(geometry);
		const url = new URL(String(fetchMock.mock.calls[2][0]));
		const crs = "urn:ogc:def:crs:OGC:1.3:CRS84";
		expect(url.searchParams.get("srsName")).toBe(crs);
		expect(url.searchParams.get("bbox")).toBe(`${routeEnvelope(geometry, 300).join(",")},${crs}`);
		expect(result.source.status).toBe("LIVE");
		expect(result.candidates).toHaveLength(2);
	});
	it("resolves source-backed commune IDs when both bbox requests return HTTP 400", async () => {
		fetchMock.mockResolvedValueOnce(json([warning()]));
		fetchMock.mockResolvedValueOnce(new Response(null, { status: 400 }));
		fetchMock.mockResolvedValueOnce(new Response(null, { status: 400 }));
		fetchMock.mockResolvedValueOnce(json(boundaries()));
		const result = await service().collect(geometry);
		const url = new URL(String(fetchMock.mock.calls[3][0]));
		expect(url.searchParams.has("bbox")).toBe(false);
		expect(url.searchParams.get("CQL_FILTER")).toBe("gid IN (8345)");
		expect(result.source.status).toBe("LIVE");
		expect(result.candidates).toHaveLength(2);
	});
	it("does not retry a rate-limited WFS request through alternate query formats", async () => {
		fetchMock.mockResolvedValueOnce(json([warning()]));
		fetchMock.mockResolvedValueOnce(new Response(null, { status: 429 }));
		expect((await service().collect(geometry)).source.status).toBe("UNAVAILABLE");
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});
	const cache = () => ({
		store: jest.fn().mockResolvedValue(1),
		nearby: jest.fn().mockResolvedValue([]),
	});
	const dbAuthFailure = () =>
		new Response(
			'<ows:Exception exceptionCode="NoApplicableCode"><ows:ExceptionText>Unable to obtain connection: FATAL: password authentication failed for user &amp;quot;postgres&amp;quot;</ows:ExceptionText></ows:Exception>',
			{ status: 400 }
		);
	it.each([true, false])(
		"recovers a cold cache with WMTS coverage complete=%s without storing tile polygons",
		async (complete) => {
			const repository = cache();
			const tileBoundary = parseCommuneBoundary(boundaries().features[0]);
			const wmts = {
				collect: jest.fn().mockResolvedValue({ boundaries: [tileBoundary], complete }),
			};
			// Nationwide feed may contain warnings outside the requested tile scope.
			fetchMock
				.mockResolvedValueOnce(json([warning(), warning({ commune_id: 9999 })]))
				.mockResolvedValueOnce(dbAuthFailure());
			const result = await new NchmfSafetyService(
				new ConfigService(),
				repository as unknown as NchmfBoundaryCacheService,
				wmts as unknown as NchmfWmtsService
			).collect(geometry);
			expect(result.source.status).toBe(complete ? "LIVE" : "PARTIAL");
			expect(result.candidates).toHaveLength(2);
			expect(wmts.collect).toHaveBeenCalledWith(
				routeEnvelope(geometry, 300),
				[8345, 9999],
				expect.any(AbortSignal)
			);
			expect(repository.store).not.toHaveBeenCalled();
		}
	);
	it.each([true, false])(
		"treats no matching local polygons with complete=%s conservatively",
		async (complete) => {
			const wmts = { collect: jest.fn().mockResolvedValue({ boundaries: [], complete }) };
			fetchMock.mockResolvedValueOnce(json([warning()])).mockResolvedValueOnce(dbAuthFailure());
			const result = await new NchmfSafetyService(
				new ConfigService(),
				undefined,
				wmts as unknown as NchmfWmtsService
			).collect(geometry);
			expect(result.source.status).toBe(complete ? "EMPTY" : "UNAVAILABLE");
			expect(result.candidates).toEqual([]);
		}
	);
	it("keeps partial status for rejected warning rows even with complete tile coverage", async () => {
		const wmts = {
			collect: jest.fn().mockResolvedValue({
				boundaries: [parseCommuneBoundary(boundaries().features[0])],
				complete: true,
			}),
		};
		fetchMock
			.mockResolvedValueOnce(json([warning(), warning({ commune_id: null })]))
			.mockResolvedValueOnce(dbAuthFailure());
		const result = await new NchmfSafetyService(
			new ConfigService(),
			undefined,
			wmts as unknown as NchmfWmtsService
		).collect(geometry);
		expect(result.source.status).toBe("PARTIAL");
		expect(result.candidates).toHaveLength(2);
	});
	it("keeps a local cached warning missing from the tile layer and reports partial coverage", async () => {
		const repository = cache();
		repository.nearby.mockResolvedValue([parseCommuneBoundary(boundaries().features[0])]);
		const wmts = { collect: jest.fn().mockResolvedValue({ boundaries: [], complete: true }) };
		fetchMock.mockResolvedValueOnce(json([warning()])).mockResolvedValueOnce(dbAuthFailure());
		const result = await new NchmfSafetyService(
			new ConfigService(),
			repository as unknown as NchmfBoundaryCacheService,
			wmts as unknown as NchmfWmtsService
		).collect(geometry);
		expect(result.source.status).toBe("PARTIAL");
		expect(result.candidates).toHaveLength(2);
	});
	it("never requests WMTS without a current warning feed", async () => {
		const wmts = { collect: jest.fn() };
		fetchMock.mockResolvedValueOnce(
			json([warning({ thoigian: timestamp("2026-10-30T00:00:00Z") })])
		);
		const result = await new NchmfSafetyService(
			new ConfigService(),
			undefined,
			wmts as unknown as NchmfWmtsService
		).collect(geometry);
		expect(result.source.status).toBe("UNAVAILABLE");
		expect(wmts.collect).not.toHaveBeenCalled();
	});
	it("requests the observed Web Mercator matrix with correct column and row, bounded to the route", () => {
		const tile = { x: 823, y: 475, z: 10 };
		const [west, south, east, north] = tileEnvelope(tile);
		expect(routeTiles([west + 0.001, south + 0.001, east - 0.001, north - 0.001])).toEqual([tile]);
		expect(routeTiles([100, 8, 110, 23])).toEqual([]);
		const params = nchmfTileUrl("https://example.com/wmts", tile).searchParams;
		expect(params.get("LAYER")).toBe(NCHMF.boundaryLayer);
		expect(params.get("TILEMATRIX")).toBe("EPSG:900913:10");
		expect(params.get("TILECOL")).toBe("823");
		expect(params.get("TILEROW")).toBe("475");
	});
	it("extracts only polygons from the old commune layer with the exact warning gid", () => {
		const tile = { x: 817, y: 450, z: 10 };
		const feature = (id: number, type = 3) => ({
			type,
			properties: { gid: id },
			toGeoJSON: () => ({ ...boundaries().features[0], properties: { gid: id } }),
		});
		const features = [feature(8345), feature(9999), feature(8345, 1)];
		const layers = {
			bgmap_commune: { length: features.length, feature: (i: number) => features[i] },
		};
		const result = extractNchmfTile(layers, tile, new Set([8345]));
		expect(result).toEqual([
			{ ...parseCommuneBoundary(boundaries().features[0]), bbox: tileEnvelope(tile) },
		]);
		expect(extractNchmfTileCoverage(layers, tile, new Set([8345])).complete).toBe(true);
		const mixed = [feature(8345), { ...feature(9999), properties: {} }];
		expect(
			extractNchmfTileCoverage(
				{ bgmap_commune: { length: mixed.length, feature: (i) => mixed[i] } },
				tile,
				new Set([8345])
			)
		).toEqual({ fragments: result, complete: false });
		expect(() =>
			extractNchmfTile({ bgmap_commune2cap: layers.bgmap_commune }, tile, new Set([8345]))
		).toThrow("WMTS_BOUNDARY_LAYER_MISSING");
		expect(() =>
			extractNchmfTile(
				{
					bgmap_commune: {
						length: 1,
						feature: () => ({ ...feature(8345), properties: { xa_id: 8345 } }),
					},
				},
				tile,
				new Set([8345])
			)
		).toThrow("WMTS_GID_MISSING");
	});
	it("persists genuine polygons, then uses only geometry with a fresh higher-severity warning during the upstream database outage", async () => {
		const repository = cache();
		const provider = new NchmfSafetyService(
			new ConfigService(),
			repository as unknown as NchmfBoundaryCacheService
		);
		enqueue();
		await provider.collect(geometry);
		const [key, polygons, synchronizedAt] = repository.store.mock.calls[0];
		expect(polygons).toEqual([parseCommuneBoundary(boundaries().features[0])]);
		expect(synchronizedAt).toBe(new Date(NOW).toISOString());
		repository.nearby.mockResolvedValueOnce(polygons);
		fetchMock
			.mockResolvedValueOnce(json([warning({ nguycosatlo: "Rất cao" })]))
			.mockResolvedValueOnce(dbAuthFailure());
		const result = await provider.collect(geometry);
		expect(fetchMock).toHaveBeenCalledTimes(4);
		expect(repository.nearby).toHaveBeenCalledWith(key, [8345], routeEnvelope(geometry, 300), NOW);
		expect(result.source).toMatchObject({
			status: "PARTIAL",
			dataTime: "2026-10-30T07:00:00.000Z",
		});
		expect(result.candidates[0]).toMatchObject({
			severity: "VERY_HIGH",
			geometry: polygons[0].geometry,
		});
		expect(repository.store).toHaveBeenCalledTimes(1);
	});
	it("does not read cached polygons if the warning feed fails or expires", async () => {
		const repository = cache();
		const provider = new NchmfSafetyService(
			new ConfigService(),
			repository as unknown as NchmfBoundaryCacheService
		);
		fetchMock.mockResolvedValueOnce(
			json([warning({ thoigian: timestamp("2026-10-30T00:00:00Z") })])
		);
		expect((await provider.collect(geometry)).source.status).toBe("UNAVAILABLE");
		expect(repository.nearby).not.toHaveBeenCalled();
	});
	it("fails closed on a cold cache even when there are current warnings", async () => {
		const repository = cache();
		fetchMock.mockResolvedValueOnce(json([warning()])).mockResolvedValueOnce(dbAuthFailure());
		const result = await new NchmfSafetyService(
			new ConfigService(),
			repository as unknown as NchmfBoundaryCacheService
		).collect(geometry);
		expect(result.source.status).toBe("UNAVAILABLE");
		expect(result.candidates).toEqual([]);
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});
	it("never uses a cached polygon for a different commune or outside the route", async () => {
		const repository = cache();
		const boundary = parseCommuneBoundary(boundaries().features[0]) as CommuneBoundary;
		repository.nearby.mockResolvedValueOnce([
			{ ...boundary, id: 9999 },
			{
				...boundary,
				geometry: {
					type: "Polygon",
					coordinates: [
						[
							[108, 22],
							[108.1, 22],
							[108.1, 22.1],
							[108, 22],
						],
					],
				},
			},
		]);
		fetchMock.mockResolvedValueOnce(json([warning()])).mockResolvedValueOnce(dbAuthFailure());
		expect(
			(
				await new NchmfSafetyService(
					new ConfigService(),
					repository as unknown as NchmfBoundaryCacheService
				).collect(geometry)
			).source.status
		).toBe("UNAVAILABLE");
	});
	it("keeps live warnings usable if storing boundaries fails", async () => {
		const repository = cache();
		repository.store.mockRejectedValueOnce(new Error("database unavailable"));
		enqueue();
		expect(
			(
				await new NchmfSafetyService(
					new ConfigService(),
					repository as unknown as NchmfBoundaryCacheService
				).collect(geometry)
			).source.status
		).toBe("LIVE");
	});
	it("synchronizes the catalog using ordered bounded pages and rejects repeated identities", async () => {
		const repository = cache();
		const provider = new NchmfSafetyService(
			new ConfigService(),
			repository as unknown as NchmfBoundaryCacheService
		);
		const page = (id: number) => ({
			...boundaries(2),
			features: [{ ...boundaries().features[0], properties: { gid: id } }],
		});
		fetchMock.mockResolvedValueOnce(json(page(1))).mockResolvedValueOnce(json(page(2)));
		expect(await provider.syncBoundaryCatalog()).toEqual({ synchronized: 2, total: 2 });
		expect(new URL(String(fetchMock.mock.calls[1][0])).searchParams.get("startIndex")).toBe("1");
		fetchMock.mockResolvedValueOnce(json(page(1))).mockResolvedValueOnce(json(page(1)));
		await expect(provider.syncBoundaryCatalog()).rejects.toThrow("unordered");
	});
	it("does not map ID-based fallback polygons outside the route envelope", async () => {
		fetchMock.mockResolvedValueOnce(json([warning()]));
		fetchMock.mockResolvedValueOnce(new Response(null, { status: 400 }));
		fetchMock.mockResolvedValueOnce(new Response(null, { status: 400 }));
		const outside = boundaries();
		outside.features[0].geometry.coordinates = [
			[
				[108, 22],
				[108.1, 22],
				[108.1, 22.1],
				[108, 22],
			],
		];
		fetchMock.mockResolvedValueOnce(json(outside));
		const result = await service().collect(geometry);
		expect(result.source.status).toBe("LIVE");
		expect(result.candidates).toHaveLength(0);
	});
	it("never substitutes the last successful warnings after a network failure", async () => {
		const provider = service();
		enqueue();
		await provider.collect(geometry);
		fetchMock.mockRejectedValueOnce(new Error("timeout"));
		const next = await provider.collect(geometry);
		expect(next.source.status).toBe("UNAVAILABLE");
		expect(next.candidates).toEqual([]);
	});
	it("looks back only two hours for publication delay and reports unavailable data distinctly", async () => {
		for (let i = 0; i < 3; i++) fetchMock.mockResolvedValueOnce(json([]));
		const result = await service().collect(geometry);
		expect(result.source.status).toBe("EMPTY");
		expect(result.source.dataTime).toBeNull();
		expect(fetchMock).toHaveBeenCalledTimes(3);
		expect(String(fetchMock.mock.calls[2][1]?.body)).toContain("12%3A00%3A00");
	});
	it("uses a delayed but still valid source snapshot without changing its timestamp", async () => {
		fetchMock.mockResolvedValueOnce(json([]));
		enqueue([warning({ thoigian: timestamp("2026-10-30T06:00:00Z") })]);
		const result = await service().collect(geometry);
		expect(result.source.dataTime).toBe("2026-10-30T06:00:00.000Z");
		expect(result.source.validUntil).toBe("2026-10-30T12:00:00.000Z");
	});
	it("reports truncation and never claims a complete source check", async () => {
		enqueue([warning()], boundaries(NCHMF.maxBoundaries + 1));
		expect((await service().collect(geometry)).source.status).toBe("PARTIAL");
	});
	it.each([
		["expired", warning({ thoigian: timestamp("2026-10-30T00:00:00Z") })],
		["future", warning({ thoigian: timestamp("2026-10-30T08:00:00Z") })],
		["future issue", warning({ ngay_capnhat: timestamp("2026-10-30T08:00:00Z") })],
		["unknown severity", warning({ nguycosatlo: "new-level" })],
		["missing time", warning({ thoigian: null })],
	])("rejects %s records rather than fabricating current evidence", async (_label, row) => {
		fetchMock.mockResolvedValueOnce(json([row]));
		expect((await service().collect(geometry)).source.status).toBe("UNAVAILABLE");
	});
	it("deduplicates old commune mappings and retains the higher hazard level", () => {
		const rows = parseNchmfWarnings([warning(), warning({ nguycosatlo: "Rất cao" })], NOW);
		expect(rows).toHaveLength(1);
		expect(rows[0].landslide).toBe("VERY_HIGH");
	});
	it("does not contact providers when explicitly disabled", async () => {
		const provider = new NchmfSafetyService(
			new ConfigService({ ROUTE_SAFETY_LIVE_ENABLED: "false" })
		);
		expect((await provider.collect(geometry)).source.status).toBe("DISABLED");
		expect(fetchMock).not.toHaveBeenCalled();
	});
	it("rejects invalid geometry and HTML/login responses", async () => {
		enqueue([warning()], {
			...boundaries(),
			features: [{ properties: { gid: 8345 }, geometry: null }],
		});
		expect((await service().collect(geometry)).source.status).toBe("UNAVAILABLE");
		fetchMock.mockResolvedValueOnce(new Response("<html>login</html>"));
		expect((await service().collect(geometry)).source.status).toBe("UNAVAILABLE");
	});
	it("rejects non-success responses and oversized provider bodies", async () => {
		fetchMock.mockResolvedValueOnce(new Response("down", { status: 503 }));
		expect((await service().collect(geometry)).source.status).toBe("UNAVAILABLE");
		fetchMock.mockResolvedValueOnce(new Response("x".repeat(NCHMF.maxResponseBytes + 1)));
		await expect(readProviderJson(new URL(NCHMF.baseUrl), {})).rejects.toThrow("exceeds limit");
	});
	it("reports bounded upstream and local database failure codes without exposing credentials", () => {
		expect(nchmfFailure({ status: 400, wfsException: "NoApplicableCode:UPSTREAM_DB_AUTH" })).toBe(
			"HTTP_400:NoApplicableCode:UPSTREAM_DB_AUTH"
		);
		expect(nchmfFailure({ code: "42P01", message: "internal database details" })).toBe(
			"LOCAL_DB_42P01"
		);
		expect(nchmfFailure(new Error("internal connection details"))).toBe("NETWORK_OR_SCHEMA_ERROR");
	});
	it("formats midnight without relying on the server timezone", () => {
		expect(nchmfHour(Date.parse("2026-10-29T17:30:00Z"))).toBe("2026-10-30 00:00:00");
	});
});
