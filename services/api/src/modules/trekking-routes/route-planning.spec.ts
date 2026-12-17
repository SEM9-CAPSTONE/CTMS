import { generateKeyPairSync, sign } from "node:crypto";
import { type ExecutionContext, type INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { DataSource } from "typeorm";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { type NoticePolicy, normalizeNotice } from "../route-safety/official-access";
import { RouteSafetyService } from "../route-safety/route-safety.service";
import { RoutePlanningController, foldPlace, relevantPlace } from "./route-planning.controller";

describe("owner discovery API with synthetic data", () => {
	let app: INestApplication;
	const query = jest.fn();
	const analyze = jest.fn().mockResolvedValue(undefined);
	const key = process.env.MAPTILER_API_KEY;
	const send = (path: string, body: object, host = "owner") =>
		request(app.getHttpServer()).post(`/trekking-routes/${path}`).set("x-fixture", host).send(body);
	beforeAll(async () => {
		Reflect.deleteProperty(process.env, "MAPTILER_API_KEY");
		const m = await Test.createTestingModule({
			controllers: [RoutePlanningController],
			providers: [
				{ provide: DataSource, useValue: { query } },
				{ provide: RouteSafetyService, useValue: { analyze } },
			],
		})
			.overrideGuard(JwtAuthGuard)
			.useValue({
				canActivate: (c: ExecutionContext) => {
					const r = c.switchToHttp().getRequest();
					r.user = { userId: r.headers["x-fixture"] };
					return true;
				},
			})
			.overrideGuard(RolesGuard)
			.useValue({ canActivate: () => true })
			.compile();
		app = m.createNestApplication();
		app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }));
		await app.init();
	});
	afterAll(async () => {
		if (key) process.env.MAPTILER_API_KEY = key;
		await app.close();
	});
	it.each([false, true])(
		"routes between MapTiler POIs and returns safety coverage and warnings (%s)",
		async (warning) => {
			if (warning)
				analyze.mockResolvedValue({
					coverage: "PARTIAL",
					eligibility: {
						status: "UNVERIFIED",
						designStatus: "UNVERIFIED",
						operationStatus: "UNVERIFIED",
						existingGate: "NO_RECORDED_RESTRICTION",
						findings: [
							{
								code: "NOTICE",
								status: "WARNING",
								dimension: "safety",
								message: "Đường bị hư hỏng",
							},
							{
								code: "PARTIAL",
								status: "UNVERIFIED",
								dimension: "coverage",
								message: "Thiếu dữ liệu",
							},
						],
					},
					accessDecisions: [{ effect: "WARN_ONLY", reason: "Đường bị hư hỏng" }],
					sources: [{ source: "NCHMF", status: "UNAVAILABLE" }],
				});
			process.env.MAPTILER_API_KEY = "fixture";
			const poi = (id: string, name: string, x: number) => ({
				id,
				place_name: `${name}, Việt Nam`,
				center: [x, 21],
				place_type: ["poi"],
				context: [{ country_code: "vn" }],
				relevance: 1,
			});
			const coordinates = [
				[105.01, 21],
				[105.012, 21],
				[105.014, 21],
			];
			const mock = jest
				.spyOn(globalThis, "fetch")
				.mockResolvedValueOnce(
					Response.json({ features: [poi("park", "Vườn quốc gia Rừng Xanh", 105)] })
				)
				.mockImplementation(async (url, init) => {
					if (String(url).includes("/geocoding/"))
						return Response.json({
							features: [
								poi("gate", "Cổng vào Rừng Xanh", 105.01),
								poi("peak", "Đỉnh Rừng Xanh", 105.014),
							],
						});
					if (!String(url).includes("/routing/")) throw Error("unexpected provider");
					expect(JSON.parse(String(init?.body))).toMatchObject({
						profile: "pedestrian",
						locations: [{ lon: 105.01 }, { lon: 105.014 }],
					});
					return Response.json({ route: { legs: [{ geometry: coordinates }] } });
				});
			try {
				query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ meters: 416 }]);
				const { body } = await send("locations/resolve", { query: "Rừng Xanh" }).expect(200);
				const res = await send("suggestions", { token: body.items[0].token }).expect(200);
				expect(res.body).toMatchObject({
					sources: { osm: "NOT_REQUESTED" },
					items: [
						{
							source: "MAPTILER",
							access: "UNKNOWN",
							assessment: "UNVERIFIED",
							geometry: { coordinates },
						},
					],
				});
				if (warning) {
					expect(res.body.items[0]).toMatchObject({
						eligible: true,
						assessmentAvailable: true,
						coverage: "PARTIAL",
						findings: [{ code: "NOTICE" }, { code: "PARTIAL" }],
						warnings: [{ code: "NOTICE", message: "Đường bị hư hỏng" }],
						accessDecisions: [{ effect: "WARN_ONLY" }],
						safetySources: [{ source: "NCHMF", status: "UNAVAILABLE" }],
					});
				} else {
					expect(res.body.items[0]).toMatchObject({
						assessmentAvailable: false,
						coverage: "UNAVAILABLE",
						warnings: [],
						findings: [],
						accessDecisions: [],
						eligible: true,
					});
				}
			} finally {
				analyze.mockReset().mockResolvedValue(undefined);
				mock.mockRestore();
				Reflect.deleteProperty(process.env, "MAPTILER_API_KEY");
				query.mockReset();
			}
		}
	);
	it("rejects invalid search and client-supplied geometry", async () => {
		expect((await send("locations/resolve", { query: "!!!" })).body.items).toEqual([]);
		await send("suggestions", { token: "x", geometry: {} }).expect(400);
		expect(query).not.toHaveBeenCalled();
	});
	it("resolves host routes during provider outage, rejects foreign token and retains variants", async () => {
		const rows = [
			{ id: "1", name: "Núi Chúa phía bắc" },
			{ id: "2", name: "Núi Chúa phía nam" },
		];
		query
			.mockResolvedValueOnce(rows)
			.mockResolvedValueOnce(
				rows.map((r) => ({ ...r, access: r.id === "2" ? "BLOCKED" : "UNKNOWN" }))
			);
		const { body } = await send("locations/resolve", { query: "nui chua" }).expect(200);
		const token = body.items[0].token;
		await send("suggestions", { token }, "other").expect(400);
		const result = await send("suggestions", { token }).expect(200);
		expect(result.body.items.map((i: { eligible: boolean }) => i.eligible)).toEqual([true, false]);
		expect(query.mock.calls.at(-1)[1][0]).toBe("owner");
	});
	it("assesses personal routes without a center and keeps blockers while isolating failed assessments", async () => {
		const geometry = {
			type: "LineString",
			coordinates: [
				[105, 21],
				[105.01, 21],
			],
		};
		const rows = [
			{ id: "1", name: "Đồi Xanh phía bắc", geometry, access: "UNKNOWN" },
			{ id: "2", name: "Đồi Xanh phía nam", geometry, access: "BLOCKED", reason: "Tạm đóng" },
			{ id: "3", name: "Đồi Xanh phía đông", geometry, access: "UNKNOWN" },
		];
		query.mockResolvedValueOnce(rows).mockResolvedValueOnce(rows);
		analyze
			.mockClear()
			.mockResolvedValueOnce({
				coverage: "PARTIAL",
				eligibility: {
					status: "BLOCKED",
					existingGate: "HOLD",
					findings: [{ status: "BLOCKED", message: "Không thể đi qua" }],
				},
				accessDecisions: [{ effect: "BLOCKED", reason: "Không thể đi qua" }],
			})
			.mockRejectedValueOnce(new Error("provider unavailable"))
			.mockRejectedValueOnce(new Error("provider unavailable"));
		try {
			const { body } = await send("locations/resolve", { query: "Đồi Xanh" }).expect(200);
			const result = await send("suggestions", { token: body.items[0].token }).expect(200);
			expect(analyze).toHaveBeenCalledTimes(3);
			expect(analyze).toHaveBeenCalledWith("owner", { routeId: "1", geometry });
			expect(result.body.items).toMatchObject([
				{ eligible: false, assessment: "BLOCKED", coverage: "PARTIAL" },
				{
					eligible: false,
					coverage: "UNAVAILABLE",
					access: "BLOCKED",
					reason: "Tạm đóng",
					accessDecisions: [{ effect: "BLOCKED", reason: "Tạm đóng" }],
				},
				{ eligible: true, assessment: "UNVERIFIED", coverage: "UNAVAILABLE" },
			]);
		} finally {
			analyze.mockReset().mockResolvedValue(undefined);
			query.mockReset();
		}
	});
	it("distinguishes a failed lookup from an empty provider", async () => {
		query.mockResolvedValueOnce([]);
		expect((await send("locations/resolve", { query: "Thất Đại Cổ Thụ" })).body.state).toBe(
			"PROVIDER_UNAVAILABLE"
		);
	});
	it("generates a park itinerary from separate pedestrian ways for an empty owner", async () => {
		process.env.MAPTILER_API_KEY = "fixture";
		const mock = jest
			.spyOn(globalThis, "fetch")
			.mockResolvedValueOnce(
				Response.json({
					features: [
						{
							place_name: "Vườn quốc gia Rừng Xanh, Việt Nam",
							center: [105, 21],
							context: [{ country_code: "vn" }],
							relevance: 1,
						},
					],
				})
			)
			.mockResolvedValueOnce(Response.json({ features: [] }))
			.mockResolvedValueOnce(Response.json({ features: [] }))
			.mockResolvedValueOnce(Response.json({ features: [] }))
			.mockResolvedValueOnce(Response.json({ features: [] }))
			.mockResolvedValueOnce(Response.json({ features: [] }))
			.mockResolvedValueOnce(
				Response.json({
					osm3s: { timestamp_osm_base: new Date().toISOString() },
					elements: [
						{
							type: "node",
							id: 1,
							lon: 105.01,
							lat: 21,
							tags: { entrance: "main", name: "Cổng rừng" },
						},
						{ type: "node", id: 2, lon: 105.02, lat: 21 },
						{
							type: "node",
							id: 3,
							lon: 105.03,
							lat: 21,
							tags: { natural: "peak", name: "Đỉnh Đá" },
						},
						{ type: "way", id: 4, nodes: [1, 2], tags: { highway: "path" } },
						{ type: "way", id: 5, nodes: [2, 3], tags: { highway: "steps" } },
					],
				})
			);
		try {
			query
				.mockResolvedValueOnce([])
				.mockResolvedValueOnce([])
				.mockResolvedValueOnce([{ meters: 2080 }]);
			const { body } = await send("locations/resolve", { query: "Rừng Xanh" }).expect(200);
			expect(body.items[0].center).toEqual([105, 21]);
			const result = await send("suggestions", { token: body.items[0].token }).expect(200);
			expect(result.body.items).toMatchObject([
				{
					source: "OSM",
					assessment: "UNVERIFIED",
					geometry: {
						coordinates: [
							[105.01, 21],
							[105.02, 21],
							[105.03, 21],
						],
					},
				},
			]);
		} finally {
			mock.mockRestore();
			Reflect.deleteProperty(process.env, "MAPTILER_API_KEY");
		}
	});
	it("checks Vietnam context and compound names", () => {
		expect(foldPlace("Tà Năng – Phan Dũng")).toBe("ta nang phan dung");
		const f = { place_name: "Vườn quốc gia Bidoup Núi Bà", center: [108, 12], relevance: 1 };
		expect(relevantPlace(f, "bidoup nui ba")).toBe(false);
		expect(relevantPlace({ ...f, context: [{ country_code: "vn" }] }, "bidoup nui ba")).toBe(true);
	});
});
describe("synthetic signed access notices", () => {
	const { privateKey, publicKey } = generateKeyPairSync("ed25519");
	const p: NoticePolicy = {
		authority: "synthetic",
		origin: "https://example.org",
		publicKey: publicKey.export({ type: "spki", format: "pem" }).toString(),
		permission: "fixture",
		scopeName: "Thất Đại Cổ Thụ",
		freshnessHours: 24,
		boundary: {
			type: "Polygon",
			coordinates: [
				[
					[105, 20],
					[106, 20],
					[106, 21],
					[105, 20],
				],
			],
		},
	};
	const make = (changes: object) => {
		const payload = JSON.stringify({
			authority: p.authority,
			scopeName: p.scopeName,
			notice: "a",
			restrictionKey: "a",
			url: `${p.origin}/a`,
			issuedAt: "2026-12-13T22:00:00Z",
			validFrom: "2026-12-14T00:00:00Z",
			mode: "FOOT",
			claim: "CLOSURE",
			precision: "AREA",
			reasonVi: "Khu vực tạm đóng",
			...changes,
		});
		return { payload, signature: sign(null, Buffer.from(payload), privateKey).toString("base64") };
	};
	const parse = (changes: object) =>
		normalizeNotice(make(changes), [p], Date.parse("2026-12-14T01:00:00Z"));
	it.each([
		[{}, "BLOCKED"],
		[{ claim: "PERMIT" }, "RESTRICTED"],
		[{ precision: "UNRESOLVED" }, "HOLD"],
		[{ claim: "FORECAST" }, "WARN_ONLY"],
		// Phase 0 characterization: physical disruption is still informational even for FOOT.
		[
			{
				claim: "INCIDENT",
				precision: "EXACT",
				geometry: { type: "Point", coordinates: [105.5, 20.2] },
			},
			"WARN_ONLY",
		],
		[{ claim: "INCIDENT", precision: "UNRESOLVED" }, "WARN_ONLY"],
		[{ mode: "VEHICLE" }, "WARN_ONLY"],
		[{ issuedAt: "2025-01-01T00:00:00Z" }, "HOLD"],
		[{ claim: "REOPEN", supersedesNotice: "a" }, "REOPEN"],
	] as const)("applies %j", (input, action) => expect(parse(input).action).toBe(action));
	it("rejects altered source and missing scope", () => {
		expect(() => normalizeNotice({ ...make({}), signature: "wrong" }, [p])).toThrow();
		expect(() => parse({ scopeName: "unrelated" })).toThrow();
		expect(() => parse({ claim: "REOPEN" })).toThrow();
	});
});
