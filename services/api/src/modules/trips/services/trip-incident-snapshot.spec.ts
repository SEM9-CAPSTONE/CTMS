import type { DataSource } from "typeorm";
import type { PorterOperationalRoute } from "../dto/porter-trip-operations-response.dto";
import { readTripIncidentSnapshot } from "./trip-incident-snapshot";
import { TripRouteMapService } from "./trip-route-map.service";

const route = {
	id: "route",
	geometry: {
		type: "LineString",
		coordinates: [
			[106, 16],
			[106.01, 16.01],
		],
	},
} as PorterOperationalRoute;
const sourceUrl = "https://example.com/incident";
const originalFlag = process.env.ROUTE_INCIDENT_DISCOVERY_ENABLED;
beforeEach(() => {
	process.env.ROUTE_INCIDENT_DISCOVERY_ENABLED = "true";
});
afterEach(() => {
	// biome-ignore lint/performance/noDelete: assigning undefined to process.env creates the string "undefined".
	if (originalFlag === undefined) delete process.env.ROUTE_INCIDENT_DISCOVERY_ENABLED;
	else process.env.ROUTE_INCIDENT_DISCOVERY_ENABLED = originalFlag;
});

describe("CTMS-52 permission-scoped trip incident advisory", () => {
	it("does not read discovery data for an unauthorized booking", async () => {
		const query = jest.fn().mockResolvedValue([]);
		await expect(
			new TripRouteMapService({ query } as unknown as DataSource).getBookedTripMap("member", "trip")
		).rejects.toThrow();
		expect(query).toHaveBeenCalledTimes(1);
	});
	it("returns only unresolved metadata, deduplicated by category and source", async () => {
		const candidate = {
			sourceUrl,
			physicalSearchSignal: true,
			commercialCandidate: true,
			reporterId: "private",
			geometry: { type: "Point", coordinates: [106, 16] },
			photoUrl: "private",
		};
		const query = jest
			.fn()
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([
				{
					checkedAt: new Date(Date.now() - 1000),
					nextCheck: new Date(Date.now() + 60_000),
					status: "AVAILABLE",
					candidates: [
						candidate,
						candidate,
						{ sourceUrl: "javascript:alert(1)" },
						{ sourceUrl: "https://example.com/?token=private" },
					],
				},
			])
			.mockResolvedValueOnce([]);
		const snapshot = await readTripIncidentSnapshot({ query } as unknown as DataSource, route);
		expect(snapshot?.status).toBe("CURRENT");
		expect(snapshot?.incidents.map((i) => i.category)).toEqual(["PHYSICAL", "COMMERCIAL"]);
		expect(
			snapshot?.incidents.every(
				(i) => i.precision === "UNRESOLVED" && i.applicability === "UNRESOLVED_SCOPE"
			)
		).toBe(true);
		expect(JSON.stringify(snapshot)).not.toMatch(/private|geometry|photoUrl|reporterId/);
		expect(query.mock.calls[0][0]).toContain("published_field_zones");
		expect(query.mock.calls[1][0]).toContain("ST_AsGeoJSON(r.route_geom)::jsonb=$2::jsonb");
		expect(query.mock.calls[1][1]).toEqual([route.id, JSON.stringify(route.geometry)]);
	});
	it("retains warnings as stale when the cache refresh is partial", async () => {
		const query = jest
			.fn()
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([
				{
					checkedAt: new Date(Date.now() - 1000),
					nextCheck: new Date(Date.now() + 60_000),
					status: "PARTIAL",
					candidates: [{ sourceUrl }],
				},
			])
			.mockResolvedValueOnce([]);
		const snapshot = await readTripIncidentSnapshot({ query } as unknown as DataSource, route);
		expect(snapshot).toMatchObject({ status: "STALE", incidents: [{ sourceUrl }] });
	});
	it("includes only resolver-supported spatial geometry and never turns it into a closure", async () => {
		const original = process.env.ROUTE_SPATIAL_REFERENCE_CATALOG;
		const geometry = { type: "Point", coordinates: [106, 16] };
		process.env.ROUTE_SPATIAL_REFERENCE_CATALOG = JSON.stringify([
			{
				scopeName: "Khu Rừng Lam",
				administrativeArea: "Nam Sơn",
				name: "Cầu Mây",
				kind: "LANDMARK",
				geometry,
				sourceUrl: "https://example.com/survey",
				permissionRef: "Independent fixture",
			},
		]);
		try {
			const query = jest
				.fn()
				.mockResolvedValueOnce([])
				.mockResolvedValueOnce([
					{
						checkedAt: new Date(Date.now() - 1000),
						nextCheck: new Date(Date.now() + 60_000),
						status: "AVAILABLE",
						scope: "Khu Rừng Lam|Nam Sơn",
						candidates: [{ sourceUrl, physicalSearchSignal: true }],
						facts: [
							{
								sourceUrl,
								incidentId: "incident-1",
								location: "Cầu Mây",
								administrativeArea: "Nam Sơn",
								incidentType: "sạt lở",
								spatialEvidence: {
									version: 1,
									status: "EVIDENCE_VALIDATED",
									fields: {
										landmark: { value: "Cầu Mây", evidenceReferences: ["Eabcdef123456-1"] },
									},
								},
							},
						],
					},
				])
				.mockResolvedValueOnce([])
				.mockResolvedValueOnce([{ intersects: true, nearby: true }]);
			const snapshot = await readTripIncidentSnapshot({ query } as unknown as DataSource, route);
			expect(snapshot?.incidents).toHaveLength(1);
			expect(snapshot?.incidents[0]).toMatchObject({
				incidentId: "incident-1",
				precision: "VERIFIED_POINT",
				applicability: "POTENTIAL_APPLICABILITY",
				geometry,
				sourceUrl,
			});
			expect(snapshot?.incidents[0]).not.toHaveProperty("blockedGeometry");
		} finally {
			// biome-ignore lint/performance/noDelete: preserve absent environment variable.
			if (original === undefined) delete process.env.ROUTE_SPATIAL_REFERENCE_CATALOG;
			else process.env.ROUTE_SPATIAL_REFERENCE_CATALOG = original;
		}
	});
	it("displays the existing official decision independently of absent external discovery", async () => {
		const query = jest
			.fn()
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([{ checkedAt: null, candidates: null }])
			.mockResolvedValueOnce([
				{
					sourceUrl,
					category: "COMMERCIAL",
					precision: "VERIFIED_AREA",
					applicability: "CONFIRMED_INTERSECTION",
					effect: "BLOCKED",
					reason: "Existing official decision",
				},
			]);
		const snapshot = await readTripIncidentSnapshot({ query } as unknown as DataSource, route);
		expect(snapshot?.status).toBe("UNAVAILABLE");
		expect(snapshot?.incidents).toMatchObject([
			{ category: "COMMERCIAL", verificationStatus: "OFFICIAL_DECISION", sourceUrl },
		]);
	});
	it("does not label an in-flight investigation as a current completed lookup", async () => {
		const query = jest
			.fn()
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([
				{
					checkedAt: new Date(),
					nextCheck: new Date(Date.now() + 60_000),
					status: "AVAILABLE",
					investigation: "RUNNING",
					candidates: [{ sourceUrl }],
				},
			])
			.mockResolvedValueOnce([]);
		expect(await readTripIncidentSnapshot({ query } as unknown as DataSource, route)).toMatchObject(
			{ status: "STALE", incidents: [{ sourceUrl }] }
		);
	});
	it("fails closed as unavailable when the database fails or geometry changed", async () => {
		const query = jest.fn().mockRejectedValue(new Error("database"));
		expect(await readTripIncidentSnapshot({ query } as unknown as DataSource, route)).toMatchObject(
			{
				status: "UNAVAILABLE",
				asOf: null,
				incidents: [],
				fieldStatus: "UNAVAILABLE",
				fieldAsOf: null,
			}
		);
		const changed = jest.fn().mockResolvedValue([]);
		expect(
			await readTripIncidentSnapshot({ query: changed } as unknown as DataSource, route)
		).toMatchObject({
			status: "UNAVAILABLE",
			asOf: null,
			incidents: [],
			fieldStatus: "CURRENT",
			fieldIncidents: [],
		});
	});
	it("disables external discovery but retains Admin-published field zones independently", async () => {
		process.env.ROUTE_INCIDENT_DISCOVERY_ENABLED = "false";
		const query = jest.fn().mockResolvedValueOnce([
			{
				id: "published-zone",
				hazardType: "slippery_or_landslide",
				severity: "HIGH",
				observedAt: new Date(),
				reviewedAt: new Date(),
				geometry: { type: "Point", coordinates: [106, 16] },
				radiusMeters: 10,
				intersects: true,
			},
		]);
		expect(await readTripIncidentSnapshot({ query } as unknown as DataSource, route)).toMatchObject(
			{
				status: "UNAVAILABLE",
				incidents: [],
				fieldStatus: "CURRENT",
				fieldIncidents: [
					{
						id: "field-zone:published-zone",
						verificationStatus: "ADMIN_VERIFIED",
						geometryRole: "ADMIN_VERIFIED_ZONE",
					},
				],
			}
		);
		expect(query).toHaveBeenCalledTimes(1);
		expect(query.mock.calls[0][0]).toContain("published_field_zones");
	});
});
