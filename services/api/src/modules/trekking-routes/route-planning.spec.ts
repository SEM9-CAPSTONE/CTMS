import { generateKeyPairSync, sign } from "node:crypto";
import { type ExecutionContext, type INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { DataSource } from "typeorm";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import {
	discoverIncidentCorridor,
	mergeIncidentReports,
	resolveIncidentGeographicScope,
	reverseIncidentScope,
} from "../route-safety/incident-discovery";
import { type NoticePolicy, normalizeNotice } from "../route-safety/official-access";
import { RouteSafetyService } from "../route-safety/route-safety.service";
import { TerrainService } from "../route-safety/terrain.service";
import * as localRerouting from "./local-rerouting";
import {
	RoutePlanningController,
	foldPlace,
	incidentDiscoveryScope,
	relevantPlace,
} from "./route-planning.controller";

it("uses provider municipality as an administrative parent and rejects uncertain municipality relationships", async () => {
	const region = { id: "region.1", text: "Ngọc Sơn", country_code: "vn" };
	const municipality = { id: "municipality.1", text: "Xã Ánh Bạc" };
	const place = { text: "Đỉnh Vân Hạc", center: [105, 21], context: [region] };
	expect(
		incidentDiscoveryScope({
			...place,
			context: [region, municipality, { id: "place.1", text: "Làng Mây" }],
		})
	).toBe("Đỉnh Vân Hạc|Ngọc Sơn|Xã Ánh Bạc");
	expect(
		incidentDiscoveryScope({
			...place,
			context: [region, municipality, { id: "municipality.2", text: "Xã Mây Hồng" }],
		})
	).toBe("Đỉnh Vân Hạc|Ngọc Sơn");
	const old = process.env.MAPTILER_API_KEY;
	process.env.MAPTILER_API_KEY = "fixture";
	const response = () => Response.json({ features: [{ ...municipality, context: [region] }] });
	const fetchMock = jest.spyOn(globalThis, "fetch").mockImplementation(async () => response());
	try {
		expect(await resolveIncidentGeographicScope({ query: jest.fn() }, place)).toBe(
			"Đỉnh Vân Hạc|Ngọc Sơn|Xã Ánh Bạc"
		);
		fetchMock.mockResolvedValueOnce(
			Response.json({ features: [{ id: "address.1", context: [region, municipality] }] })
		);
		expect(
			await reverseIncidentScope([
				[105, 21],
				[105.01, 21],
				[105.02, 21],
			])
		).toBe("Xã Ánh Bạc|Ngọc Sơn");
		fetchMock.mockResolvedValueOnce(
			Response.json({
				features: [{ id: "municipality.2", text: "Xã Mây Hồng", context: [region] }],
			})
		);
		expect(
			await reverseIncidentScope([
				[105, 21],
				[105.01, 21],
				[105.02, 21],
			])
		).toBeUndefined();
	} finally {
		fetchMock.mockRestore();
		if (old === undefined) Reflect.deleteProperty(process.env, "MAPTILER_API_KEY");
		else process.env.MAPTILER_API_KEY = old;
	}
});

it("enriches a previously unseen place using same-region reverse context, not arbitrary parent names", async () => {
	const old = process.env.MAPTILER_API_KEY;
	process.env.MAPTILER_API_KEY = "fixture";
	const place = {
		text: "Đỉnh Vân Hạc",
		center: [105, 21],
		context: [{ id: "region.1", text: "Ngọc Sơn" }],
	};
	const db = { query: jest.fn() };
	const fetchMock = jest.spyOn(globalThis, "fetch");
	try {
		const reverse = (region: string, districts: string[]) =>
			Response.json({
				features: [
					{
						context: [
							{ country_code: "vn" },
							{ id: "region.1", text: region },
							...districts.map((text, i) => ({ id: `district.${i}`, text })),
						],
					},
				],
			});
		fetchMock.mockResolvedValueOnce(reverse("Ngọc Sơn", ["Rừng Ánh Bạc"]));
		expect(await resolveIncidentGeographicScope(db, place)).toBe(
			"Đỉnh Vân Hạc|Ngọc Sơn|Rừng Ánh Bạc"
		);
		fetchMock.mockResolvedValueOnce(reverse("Ngọc Sơn", ["Rừng Ánh Bạc", "Đồi Mây Tím"]));
		expect(await resolveIncidentGeographicScope(db, place)).toBe("Đỉnh Vân Hạc|Ngọc Sơn");
		fetchMock.mockResolvedValueOnce(reverse("Mây Hồng", ["Rừng Ánh Bạc"]));
		expect(await resolveIncidentGeographicScope(db, place)).toBe("Đỉnh Vân Hạc|Ngọc Sơn");
		fetchMock.mockRejectedValueOnce(new Error("Unavailable"));
		expect(await resolveIncidentGeographicScope(db, place)).toBe("Đỉnh Vân Hạc|Ngọc Sơn");
	} finally {
		fetchMock.mockRestore();
		if (old === undefined) Reflect.deleteProperty(process.env, "MAPTILER_API_KEY");
		else process.env.MAPTILER_API_KEY = old;
	}
});

it("retains area leads when corridor discovery is incomplete without confirming applicability", () => {
	const lead = {
		sourceUrl: "https://example.com/lead",
		geographicStatus: "ADMIN_CONTEXT_UNRESOLVED",
		spatialApplicability: "UNRESOLVED",
	};
	const result = mergeIncidentReports(
		{ status: "AVAILABLE", candidates: [lead], validatedExtractions: [] },
		{ status: "LOCATION_UNCONFIRMED", candidates: [], validatedExtractions: [] }
	);
	expect(result).toMatchObject({
		status: "PARTIAL",
		searchCoverage: "INCOMPLETE",
		candidates: [lead],
		validatedExtractions: [],
	});
});

describe("owner discovery API with synthetic data", () => {
	let app: INestApplication;
	const query = jest.fn();
	const analyze = jest.fn().mockResolvedValue(undefined);
	const terrain = jest.fn().mockResolvedValue(undefined);
	const key = process.env.MAPTILER_API_KEY;
	const send = (path: string, body: object, host = "owner") =>
		request(app.getHttpServer()).post(`/trekking-routes/${path}`).set("x-fixture", host).send(body);
	it("locates Ghềnh Bàng and Hục Lỡ for map reference when the geocoder has no result", async () => {
		const fetchMock = jest
			.spyOn(globalThis, "fetch")
			.mockImplementation(async () => Response.json({ features: [] }));
		try {
			query.mockResolvedValue([]);
			for (const name of ["Ghềnh Bàng", "Hục Lỡ, Sơn Trà"]) {
				const { body } = await send("locations/resolve", { query: name }).expect(200);
				expect(body.items[0]).toMatchObject({
					canonicalName: "Ghềnh Bàng",
					center: [108.31163, 16.11243],
					referenceOnly: true,
					mapOnly: true,
				});
				await send("suggestions", { token: body.items[0].token }).expect(400);
			}
		} finally {
			fetchMock.mockRestore();
			query.mockReset();
		}
	});
	it("issues an owner-bound review token for a specific restriction without inventing map geometry", async () => {
		const saved = { ...process.env };
		process.env.ROUTE_INCIDENT_DISCOVERY_ENABLED = "true";
		process.env.AI_SURVIVAL_SERVICE_TOKEN = "fixture-token";
		const sourceUrl = "https://example.com/notice";
		const fetchMock = jest.spyOn(globalThis, "fetch").mockResolvedValueOnce(
			Response.json({
				status: "COMPLETE",
				findings: [
					{
						sourceUrl,
						status: "SEARCH_LEAD",
						reportedRestrictions: [
							{ scope: "Hục Gió", matchedName: "Ghềnh Mây", restriction: "PROHIBITED" },
						],
					},
				],
			})
		);
		query.mockResolvedValueOnce([{ id: "hold-token" }]);
		try {
			const { body } = await send("access-discovery", { query: "Ghềnh Mây" }).expect(200);
			expect(body).toMatchObject({ accessReviewToken: "hold-token", mappedRestrictions: [] });
			expect(query).toHaveBeenCalledWith(expect.stringContaining("route_access_review_leads"), [
				"owner",
				"ghềnh mây",
				"Hục Gió",
				sourceUrl,
			]);
		} finally {
			fetchMock.mockRestore();
			query.mockReset();
			process.env = saved;
		}
	});
	it("passes an automatically enriched scope through an owner-confirmed selection to AI", async () => {
		const saved = { ...process.env };
		process.env.MAPTILER_API_KEY = "fixture";
		process.env.ROUTE_INCIDENT_DISCOVERY_ENABLED = "true";
		process.env.AI_SURVIVAL_SERVICE_TOKEN = "fixture-token";
		const context = [{ country_code: "vn" }, { id: "region.1", text: "Ngọc Sơn" }];
		const fetchMock = jest.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
			if (String(url).includes("route-incident-discovery"))
				return Response.json({ status: "AVAILABLE", candidates: [], validatedExtractions: [] });
			if (String(url).includes("105,21"))
				return Response.json({
					features: [{ context: [...context, { id: "district.1", text: "Rừng Ánh Bạc" }] }],
				});
			return Response.json({
				features: [
					{
						id: "poi.1",
						place_type: ["poi"],
						text: "Đỉnh Vân Hạc",
						place_name: "Đỉnh Vân Hạc, Ngọc Sơn, Việt Nam",
						center: [105, 21],
						relevance: 1,
						context,
					},
				],
			});
		});
		try {
			query.mockResolvedValue([]);
			const resolved = await send("locations/resolve", { query: "Đỉnh Vân Hạc" }).expect(200);
			const token = resolved.body.items[0].token;
			expect(resolved.body.items[0].incidentDiscoveryAvailable).toBe(true);
			await send("incident-discovery", { token }).expect(200);
			// Simulate a storage outage so the exact same confirmed scope reaches the AI fallback.
			query.mockRejectedValueOnce(new Error("fixture storage unavailable"));
			await send("incident-discovery", { token }).expect(200);
			expect(fetchMock).toHaveBeenCalledWith(
				expect.stringContaining("/route-incident-discovery"),
				expect.objectContaining({
					body: JSON.stringify({
						location: "Đỉnh Vân Hạc|Ngọc Sơn|Rừng Ánh Bạc",
						spatialFollowupCalls: 0,
						deferSpatial: true,
					}),
				})
			);
		} finally {
			query.mockReset();
			fetchMock.mockRestore();
			for (const key of [
				"MAPTILER_API_KEY",
				"ROUTE_INCIDENT_DISCOVERY_ENABLED",
				"AI_SURVIVAL_SERVICE_TOKEN",
			]) {
				if (saved[key] === undefined) Reflect.deleteProperty(process.env, key);
				else process.env[key] = saved[key];
			}
		}
	});
	beforeAll(async () => {
		Reflect.deleteProperty(process.env, "MAPTILER_API_KEY");
		const m = await Test.createTestingModule({
			controllers: [RoutePlanningController],
			providers: [
				{ provide: DataSource, useValue: { query } },
				{ provide: RouteSafetyService, useValue: { analyze } },
				{ provide: TerrainService, useValue: { analyze: terrain } },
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
	it("incident discovery is opt-in and requires the owner-confirmed location scope", async () => {
		expect(
			incidentDiscoveryScope({ place_name: "Đèo Sao Bạc, Việt Nam", context: [] })
		).toBeUndefined();
		expect(
			incidentDiscoveryScope({
				place_name: "Đèo Sao Bạc, Hải Vân Giả, Việt Nam",
				context: [{ id: "region.123", text: "Hải Vân Giả" }],
			})
		).toBe("Đèo Sao Bạc|Hải Vân Giả");
		expect(
			incidentDiscoveryScope({
				place_name: "Đèo Sao Bạc",
				context: [
					{ id: "region.123", text: "Hải Vân Giả" },
					{ id: "region.456", text: "Mây Hồng" },
				],
			})
		).toBeUndefined();
		const saved = { ...process.env };
		const fetchMock = jest.spyOn(global, "fetch");
		try {
			Reflect.deleteProperty(process.env, "ROUTE_INCIDENT_DISCOVERY_ENABLED");
			const token = "11111111-1111-4111-8111-111111111111";
			expect((await send("incident-discovery", { token })).body.status).toBe("DISABLED");
			expect(fetchMock).not.toHaveBeenCalled();
			process.env.ROUTE_INCIDENT_DISCOVERY_ENABLED = "true";
			process.env.AI_SURVIVAL_SERVICE_TOKEN = "fixture-token";
			const controller = app.get(RoutePlanningController);
			const selections = (
				controller as unknown as {
					selections: Map<string, unknown>;
				}
			).selections;
			selections.set(token, {
				host: "owner",
				until: Date.now() + 300000,
				place: {
					source: "MAP",
					label: "Đèo Sao Bạc",
					ids: [],
					discoveryScope: "Đèo Sao Bạc|Hải Vân Giả",
				},
			});
			expect((await send("incident-discovery", { token }, "other")).body.status).toBe(
				"LOCATION_UNCONFIRMED"
			);
			expect(fetchMock).not.toHaveBeenCalled();
			const advisory = {
				status: "AVAILABLE",
				candidates: [{ sourceUrl: "https://example.com/report" }],
				validatedExtractions: [],
			};
			fetchMock.mockResolvedValueOnce(
				new Response(
					JSON.stringify({
						...advisory,
						continuationToken: "opaque-internal",
						spatialFollowup: { status: "QUEUED", planned: 0, completed: 0 },
					})
				)
			);
			expect((await send("incident-discovery", { token })).body).toEqual({
				...advisory,
				investigation: { status: "FAILED" },
				searchCoverage: "INCOMPLETE",
				spatialFollowup: { status: "INCOMPLETE", planned: 0, completed: 0 },
			});
			expect(fetchMock).toHaveBeenCalledWith(
				expect.stringContaining("/route-incident-discovery"),
				expect.objectContaining({
					body: JSON.stringify({
						location: "Đèo Sao Bạc|Hải Vân Giả",
						spatialFollowupCalls: 0,
						deferSpatial: true,
					}),
				})
			);
			fetchMock.mockRejectedValueOnce(new Error("unavailable"));
			expect((await send("incident-discovery", { token })).body.status).toBe("UNAVAILABLE");
		} finally {
			fetchMock.mockRestore();
			for (const key of ["ROUTE_INCIDENT_DISCOVERY_ENABLED", "AI_SURVIVAL_SERVICE_TOKEN"]) {
				if (saved[key] === undefined) Reflect.deleteProperty(process.env, key);
				else process.env[key] = saved[key];
			}
		}
	});
	it("assesses only the geometry of an owner-confirmed route suggestion", async () => {
		const previous = process.env.ROUTE_INCIDENT_DISCOVERY_ENABLED;
		process.env.ROUTE_INCIDENT_DISCOVERY_ENABLED = "true";
		const token = "11111111-1111-4111-8111-111111111112";
		const geometry = {
			type: "LineString",
			coordinates: [
				[105, 21],
				[105.01, 21],
			],
		};
		const controller = app.get(RoutePlanningController) as unknown as {
			routeContexts: Map<string, unknown>;
		};
		controller.routeContexts.set(token, {
			host: "owner",
			until: Date.now() + 300000,
			scope: "Rừng Xanh|Nam Sơn",
			routes: [{ id: "candidate", geometry }],
		});
		try {
			await send("incident-route-context", { token, routeId: "candidate" }, "other").expect(400);
			await send("incident-route-context", { token, routeId: "unknown" }).expect(400);
			await send("incident-route-context", { token, routeId: "candidate", geometry }).expect(400);
			const response = await send("incident-route-context", { token, routeId: "candidate" }).expect(
				200
			);
			expect(response.body).toMatchObject({ routeId: "candidate", applicability: "UNVERIFIED" });
			expect(analyze).toHaveBeenLastCalledWith("owner", { geometry });
		} finally {
			if (previous === undefined)
				Reflect.deleteProperty(process.env, "ROUTE_INCIDENT_DISCOVERY_ENABLED");
			else process.env.ROUTE_INCIDENT_DISCOVERY_ENABLED = previous;
		}
	});
	it("offers a revalidated local alternative only for an applicable physical or pedestrian block", async () => {
		const previous = process.env.ROUTE_INCIDENT_DISCOVERY_ENABLED;
		process.env.ROUTE_INCIDENT_DISCOVERY_ENABLED = "true";
		const token = "11111111-1111-4111-8111-111111111113";
		const geometry = {
			type: "LineString" as const,
			coordinates: [
				[105, 21],
				[105.001, 21],
				[105.002, 21],
			] as [number, number][],
		};
		const alternate = {
			type: "LineString" as const,
			coordinates: [
				[105, 21],
				[105.001, 21.001],
				[105.002, 21],
			] as [number, number][],
		};
		const controller = app.get(RoutePlanningController) as unknown as {
			routeContexts: Map<string, unknown>;
		};
		controller.routeContexts.set(token, {
			host: "owner",
			until: Date.now() + 300000,
			routes: [
				{
					id: "candidate",
					name: "Đường rừng",
					geometry,
					source: "MAPTILER",
					waypoints: [geometry.coordinates[0], geometry.coordinates[2]],
				},
			],
		});
		const reroute = jest.spyOn(localRerouting, "rerouteBlockedRoute").mockResolvedValue({
			geometry: alternate,
			mode: "LOCAL",
			lengthMeters: 500,
			replacement: alternate,
			waypoints: [geometry.coordinates[0], geometry.coordinates[2]],
		});
		const safe = {
			coverage: "PARTIAL",
			eligibility: {
				designStatus: "UNVERIFIED",
				existingGate: "NO_RECORDED_RESTRICTION",
				findings: [],
			},
			accessDecisions: [],
		};
		try {
			terrain.mockResolvedValue({
				status: "READY",
				estimatedMinutes: 40,
				ascentMeters: 30,
				descentMeters: 20,
			});
			analyze.mockResolvedValueOnce({
				...safe,
				spatialIncidents: [
					{ category: "COMMERCIAL", effect: "BLOCKED", applicability: "CONFIRMED_INTERSECTION" },
				],
			});
			const commercial = await send("incident-route-context", {
				token,
				routeId: "candidate",
			}).expect(200);
			expect(commercial.body.rerouteStatus).toBe("NOT_REQUIRED");
			expect(reroute).not.toHaveBeenCalled();
			analyze
				.mockResolvedValueOnce({
					...safe,
					eligibility: { ...safe.eligibility, designStatus: "BLOCKED", existingGate: "HOLD" },
					spatialIncidents: [
						{ category: "PHYSICAL", effect: "BLOCKED", applicability: "CONFIRMED_INTERSECTION" },
					],
				})
				.mockResolvedValueOnce(safe);
			const physical = await send("incident-route-context", { token, routeId: "candidate" }).expect(
				200
			);
			expect(physical.body).toMatchObject({
				rerouteStatus: "LOCAL_ALTERNATIVE",
				routeAssessment: { blocked: true },
				alternative: {
					geometry: alternate,
					expectedDurationMinutes: 40,
					eligible: true,
					lengthMeters: 500,
				},
			});
			expect(analyze).toHaveBeenLastCalledWith("owner", { geometry: alternate });
			analyze
				.mockResolvedValueOnce({
					...safe,
					spatialIncidents: [
						{ category: "PHYSICAL", effect: "BLOCKED", applicability: "CONFIRMED_INTERSECTION" },
					],
				})
				.mockResolvedValueOnce({
					...safe,
					eligibility: { ...safe.eligibility, designStatus: "BLOCKED" },
				});
			const rejected = await send("incident-route-context", { token, routeId: "candidate" }).expect(
				200
			);
			expect(rejected.body.rerouteStatus).toBe("NO_VERIFIED_ALTERNATIVE");
			expect(rejected.body.alternative).toBeUndefined();
		} finally {
			reroute.mockRestore();
			analyze.mockReset().mockResolvedValue(undefined);
			terrain.mockReset().mockResolvedValue(undefined);
			if (previous === undefined)
				Reflect.deleteProperty(process.env, "ROUTE_INCIDENT_DISCOVERY_ENABLED");
			else process.env.ROUTE_INCIDENT_DISCOVERY_ENABLED = previous;
		}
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
				properties: { aliases: [name] },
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
				expect(body.items[0]).toMatchObject({
					locationId: "park",
					aliases: ["Vườn quốc gia Rừng Xanh"],
					administrativeContext: [{ country_code: "vn" }],
				});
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
			.mockResolvedValueOnce([
				...rows.map((r) => ({
					...r,
					geometry: {
						type: "LineString",
						coordinates: [
							[105, 21],
							[105.01, 21],
						],
					},
					access: r.id === "2" ? "BLOCKED" : "UNKNOWN",
				})),
				{ id: "3", name: "Invalid geometry fixture", access: "UNKNOWN" },
			])
			.mockResolvedValue([]);
		const { body } = await send("locations/resolve", { query: "nui chua" }).expect(200);
		const token = body.items[0].token;
		await send("suggestions", { token }, "other").expect(400);
		const result = await send("suggestions", { token }).expect(200);
		expect(result.body.items.map((i: { eligible: boolean }) => i.eligible)).toEqual([true, false]);
		expect(query).toHaveBeenCalledWith(expect.stringContaining("id=ANY($2::uuid[])"), [
			"owner",
			["1", "2"],
			null,
			null,
		]);
		query.mockReset();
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
			.mockImplementation(async (url) => {
				if (!new URL(String(url)).searchParams.has("data")) return Response.json({ features: [] });
				return Response.json({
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
				});
			});
		try {
			query
				.mockResolvedValueOnce([])
				.mockResolvedValueOnce([])
				.mockResolvedValueOnce([{ meters: 2080 }])
				.mockResolvedValue([]);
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
			query.mockReset();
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

it("uses resolved endpoint and corridor scopes without searching the confirmed parent again", async () => {
	const old = process.env.MAPTILER_API_KEY;
	process.env.MAPTILER_API_KEY = "fixture";
	const fetchMock = jest.spyOn(globalThis, "fetch").mockResolvedValue(
		Response.json({
			features: [
				{
					context: [
						{ country_code: "vn" },
						{ id: "region.1", text: "Nam Sơn" },
						{ id: "district.1", text: "Rừng Xanh" },
					],
				},
			],
		})
	);
	// Response bodies may only be consumed once.
	fetchMock.mockImplementation(async () =>
		Response.json({
			features: [
				{
					context: [
						{ country_code: "vn" },
						{ id: "region.1", text: "Nam Sơn" },
						{ id: "district.1", text: "Rừng Xanh" },
					],
				},
			],
		})
	);
	const query = jest
		.fn()
		.mockImplementation(async (sql: string) =>
			sql.startsWith("SELECT")
				? [{ report: { status: "NO_RELEVANT_DATA", candidates: [], validatedExtractions: [] } }]
				: []
		);
	try {
		const report = await discoverIncidentCorridor(
			{ query } as unknown as DataSource,
			[
				[105, 21],
				[105.01, 21],
				[105.02, 21],
			],
			"Vườn quốc gia Rừng Xanh|Nam Sơn|Rừng Xanh",
			{ origin: "Cổng rừng", destination: "Thác Bạc" }
		);
		expect(report.status).toBe("NO_RELEVANT_DATA");
		const scopes = query.mock.calls
			.filter(([sql]) => sql.startsWith("INSERT"))
			.map(([, params]) => params[0]);
		expect(scopes).toEqual(["Thác Bạc|Nam Sơn", "Cổng rừng|Nam Sơn"]);
		expect(fetchMock).toHaveBeenCalledTimes(3);
	} finally {
		fetchMock.mockRestore();
		if (old === undefined) Reflect.deleteProperty(process.env, "MAPTILER_API_KEY");
		else process.env.MAPTILER_API_KEY = old;
	}
});
