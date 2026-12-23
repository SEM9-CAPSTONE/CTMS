import { createHash, randomUUID } from "node:crypto";
import { Inject, Optional } from "@nestjs/common";
import {
	BadRequestException,
	Body,
	Controller,
	HttpCode,
	HttpException,
	Post,
	Req,
	UseGuards,
} from "@nestjs/common";
import { IsBoolean, IsOptional, IsString, IsUUID, MaxLength } from "class-validator";
import Redis from "ioredis";
import { DataSource } from "typeorm";
import { Roles } from "../auth/decorators/roles.decorator";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import {
	readPersistentFieldIncidents,
	readRouteFieldReconciliation,
} from "../incidents/field-incident-reconciliation";
import {
	discoverIncidentCorridor,
	fallbackIncidentReport,
	incidentDiscoveryScope,
	mergeIncidentReports,
	refreshIncidentScope,
	registerIncidentSelection,
	resolveIncidentGeographicScope,
	verifyIncidentCoordinateContext,
} from "../route-safety/incident-discovery";
import { ROUTE_CONTEXT } from "../route-safety/route-context.policy";
import { estimateRouteDuration } from "../route-safety/route-duration.policy";
import { RouteSafetyService } from "../route-safety/route-safety.service";
import type { RouteSafetyResult } from "../route-safety/route-safety.types";
import { isSafetyGeometry } from "../route-safety/safety-input";
import {
	type SearchReferenceDiagnostic,
	resolveDiscoverySearchArea,
	resolveDiscoverySearchReferences,
	resolveDiscoverySpatial,
} from "../route-safety/spatial-incident";
import { terrainDistance } from "../route-safety/terrain.policy";
import { TerrainService } from "../route-safety/terrain.service";
import { UserRole } from "../users/entities/user.entity";
import { rerouteBlockedRoute } from "./local-rerouting";
import {
	discoverItineraryReferences,
	internal,
	resolveLocationFeatures,
} from "./location-resolution";
import { discoverLandmarks, screenLandmarks } from "./maptiler-trails";
import { surveySuggestions } from "./survey-catalog";
import { TrailReadError, discoveryFailure, sharedTrailNetwork } from "./trail-network";

class Search {
	@IsString() @MaxLength(120) query!: string;
	@IsOptional() @IsBoolean() explicit?: boolean;
	@IsOptional() @IsBoolean() automaticFallback?: boolean;
}
class Selection {
	@IsUUID() token!: string;
}
class SuggestionSelection extends Selection {
	@IsOptional() @IsBoolean() progressive?: boolean;
}
class RouteSelection extends Selection {
	@IsString() @MaxLength(128) routeId!: string;
}
class AccessSearch extends Search {
	@IsOptional() @IsUUID() token?: string;
	@IsOptional() @IsString() @MaxLength(128) routeId?: string;
}
type Actor = { user: { userId: string } };
type Place = {
	locationId?: string;
	canonicalName?: string;
	aliases?: string[];
	administrativeContext?: Feature["context"];
	bbox?: number[];
	label: string;
	source: "CTMS" | "MAP";
	center?: number[];
	ids: string[];
	discoveryScope?: string;
	provider?: string;
	featureTypes?: string[];
	provenance?: unknown;
	regionalMatch?: boolean;
	referenceOnly?: boolean;
};
type Feature = {
	id?: string;
	properties?: { aliases?: string[] };
	bbox?: number[];
	place_name?: string;
	text?: string;
	relevance?: number;
	center?: number[];
	context?: { country_code?: string; short_code?: string; id?: string; text?: string }[];
};
export const foldPlace = (s: string) =>
	s
		.normalize("NFD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replace(/\u0111/g, "d")
		.replace(/[^a-z0-9]+/g, " ")
		.trim();
const matches = (s: string, q: string) => ` ${foldPlace(s)} `.includes(` ${q} `);
const genericLocationInput =
	/^(?:vuon(?: quoc(?: gia)?)?|khu(?: bao(?: ton(?: thien(?: nhien)?)?)?)?|ban dao|bai bien|rung(?: dac dung)?|nui|dinh|thac|suoi|mui|deo|hang dong|duong mon|cung trekking)$/;
export function relevantPlace(
	f: Feature,
	q: string
): f is Feature & { place_name: string; center: number[] } {
	return (
		typeof f?.place_name === "string" &&
		f.place_name.length <= 300 &&
		matches(f.place_name, q) &&
		typeof f.relevance === "number" &&
		f.relevance >= 0.8 &&
		Array.isArray(f.context) &&
		f.context.some((c) => String(c?.country_code || c?.short_code).toLowerCase() === "vn") &&
		Array.isArray(f.center) &&
		f.center.length === 2 &&
		f.center.every(Number.isFinite) &&
		f.center[0] >= 102 &&
		f.center[0] <= 110 &&
		f.center[1] >= 8 &&
		f.center[1] <= 24
	);
}
const incidentDiscoveryEnabled = () => process.env.ROUTE_INCIDENT_DISCOVERY_ENABLED === "true";
export { incidentDiscoveryScope };
const eligible = `host_id=$1 AND status='active' AND ST_IsValid(route_geom::geometry) AND ST_NPoints(route_geom::geometry) BETWEEN 2 AND 10000 AND ST_Length(route_geom)>0 AND ST_CoveredBy(route_geom::geometry,ST_MakeEnvelope(102,8,110,24,4326))`;
@Controller("trekking-routes")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.HOST)
export class RoutePlanningController {
	private readonly selections = new Map<string, { host: string; place: Place; until: number }>();
	private readonly limits = new Map<string, { count: number; until: number }>();
	private readonly routeContexts = new Map<
		string,
		{
			host: string;
			until: number;
			scope?: string;
			aliases?: string[];
			bbox?: number[];
			center?: number[];
			routes: {
				id: string;
				geometry: { type: "LineString"; coordinates: [number, number][] };
				source?: string;
				name?: string;
				waypoints?: [number, number][];
				from?: { name: string; position?: [number, number] };
				to?: { name: string; position?: [number, number] };
			}[];
		}
	>();
	private readonly pendingSuggestions = new Map<
		string,
		{
			until: number;
			partial?: {
				context: unknown;
				sources: Record<string, string>;
				label: string;
				location: string;
				incidentRouteContextAvailable: boolean;
				discovery: string;
				state: string;
				items: unknown[];
			};
			value?: Awaited<ReturnType<RoutePlanningController["computeSuggestions"]>>;
			task?: ReturnType<RoutePlanningController["computeSuggestions"]>;
		}
	>();
	constructor(
		@Inject(DataSource) private readonly db: DataSource,
		@Optional() @Inject(TerrainService) private terrain?: TerrainService,
		@Optional() @Inject(RouteSafetyService) private safety?: RouteSafetyService
	) {}
	private network = sharedTrailNetwork;
	private redis = process.env.REDIS_URL
		? new Redis(process.env.REDIS_URL, {
				lazyConnect: true,
				connectTimeout: 1000,
				maxRetriesPerRequest: 0,
				retryStrategy: () => null,
			}).on("error", () => {})
		: undefined;
	onModuleInit() {
		this.network.useStore(this.redis);
	}
	onModuleDestroy() {
		this.network.useStore(undefined);
		this.redis?.disconnect();
	}
	private async check(host: string) {
		if (this.redis) {
			const count = await this.redis
				.eval(
					"local n=redis.call('incr',KEYS[1]); if n==1 then redis.call('expire',KEYS[1],60) end; return n",
					1,
					`planning:rate:${host}`
				)
				.catch(() => null);
			if (count !== null && Number(count) > 40)
				throw new HttpException("Vui lòng thử lại sau.", 429);
		}
		const now = Date.now();
		for (const [key, v] of this.selections) if (v.until <= now) this.selections.delete(key);
		for (const [key, v] of this.routeContexts) if (v.until <= now) this.routeContexts.delete(key);
		for (const [key, v] of this.limits) if (v.until <= now) this.limits.delete(key);
		for (const [key, v] of this.pendingSuggestions)
			if (v.until <= now) this.pendingSuggestions.delete(key);
		const limit = this.limits.get(host) ?? { count: 0, until: now + 60000 };
		this.limits.set(host, limit);
		if (++limit.count > 40)
			throw new HttpException(
				{ code: "RATE_LIMITED", message: "Bạn tìm kiếm quá nhanh. Vui lòng thử lại sau." },
				429
			);
	}
	@Post("locations/resolve")
	@HttpCode(200)
	async resolve(@Req() req: Actor, @Body() body: Search) {
		const host = req.user.userId;
		await this.check(host);
		const text = body.query.normalize("NFC").trim().replace(/\s+/g, " ");
		const q = foldPlace(text);
		const nationalParks = q === "vuon quoc gia";
		if (q.length < 3 || !/[a-z]/.test(q) || (!nationalParks && genericLocationInput.test(q)))
			return { state: "LOCATION_NOT_FOUND", items: [] };
		const [owned, resolved] = await Promise.all([
			nationalParks
				? []
				: this.db.query<{ id: string; name: string }[]>(
						`SELECT id,name FROM trekking_routes WHERE ${eligible} ORDER BY updated_at DESC,id`,
						[host]
					),
			resolveLocationFeatures(text, this.redis, {
				nationalParks,
				allowNominatim: body.explicit === true,
				allowWebHints: body.explicit === true || body.automaticFallback === true,
			}),
		]);
		const routes = owned
			.filter((r) => matches(r.name, q))
			.sort((a, b) => Number(foldPlace(b.name) === q) - Number(foldPlace(a.name) === q));
		const places: Place[] = [];
		if (routes.length)
			places.push({
				label: routes[0].name,
				locationId: routes.length === 1 ? routes[0].id : undefined,
				canonicalName: routes[0].name,
				source: "CTMS",
				ids: routes.slice(0, 20).map((r) => r.id),
			});
		const provider = resolved.provider;
		for (const f of resolved.features.slice(0, 6)) {
			places.push({
				label: f.place_name,
				locationId: f.id,
				canonicalName: f.text || f.place_name,
				aliases: f.properties?.aliases ?? [],
				administrativeContext: f.context,
				center: f.center,
				bbox: f.bbox,
				source: "MAP",
				provider: f.provider,
				featureTypes: f.place_type,
				regionalMatch: f.regionalMatch,
				provenance: { provider: f.provider, sourceUrl: f.sourceUrl },
				ids: [],
			});
		}
		if (
			!resolved.features.length &&
			/^(?:ghenh bang(?: huc lo)?|huc lo)(?: (?:ban dao )?son tra)?(?: da nang)?(?: viet nam)?$/.test(
				q
			)
		) {
			places.push({
				label: "Ghềnh Bàng (Hục Lỡ), Sơn Trà, Đà Nẵng",
				canonicalName: "Ghềnh Bàng",
				aliases: ["Hục Lỡ"],
				center: [108.31163, 16.11243],
				source: "MAP",
				provider: "REFERENCE",
				provenance: { sourceUrl: "https://vietlume.com/map?place=ghenh-bang" },
				referenceOnly: true,
				ids: [],
			});
		}
		const items = await Promise.all(
			places.map(async (place) => {
				if (incidentDiscoveryEnabled() && place.source === "MAP" && !place.referenceOnly) {
					place.discoveryScope = await resolveIncidentGeographicScope(this.db, {
						text: place.canonicalName === place.label ? undefined : place.canonicalName,
						place_name: place.label,
						center: place.center,
						context: place.administrativeContext,
					});
				}
				if (this.selections.size >= 3000) {
					const oldest = this.selections.keys().next();
					if (!oldest.done) this.selections.delete(oldest.value);
				}
				const token = randomUUID();
				this.selections.set(token, { host, place, until: Date.now() + 300000 });
				if (incidentDiscoveryEnabled() && place.discoveryScope)
					await registerIncidentSelection(this.db, token, host, place.discoveryScope).catch(
						() => undefined
					);
				await this.redis
					?.set(`planning:place:${token}`, JSON.stringify({ host, place }), "EX", 300)
					.catch(() => null);
				return {
					token,
					bbox: place.bbox,
					center: place.center,
					label: place.label,
					locationId: place.locationId,
					canonicalName: place.canonicalName,
					aliases: place.aliases,
					administrativeContext: place.administrativeContext,
					source: place.source,
					provider: place.provider,
					regionalMatch: place.regionalMatch,
					referenceOnly: place.referenceOnly,
					mapOnly:
						place.source === "MAP" &&
						(!!place.referenceOnly ||
							!!place.regionalMatch ||
							(!!place.featureTypes?.length &&
								place.featureTypes.every((type) =>
									[
										"country",
										"region",
										"subregion",
										"district",
										"municipality",
										"place",
										"locality",
										"neighbourhood",
									].includes(type)
								))),
					provenance: place.provenance,
					...(incidentDiscoveryEnabled()
						? { incidentDiscoveryAvailable: !!place.discoveryScope }
						: {}),
				};
			})
		);
		return {
			provider,
			state:
				items.length > 1
					? "LOCATION_AMBIGUOUS"
					: items.length
						? "SELECTION_REQUIRED"
						: ["AVAILABLE", "EMPTY"].includes(provider)
							? "LOCATION_NOT_FOUND"
							: "PROVIDER_UNAVAILABLE",
			items,
		};
	}
	private accessSearches = new Map<
		string,
		{
			until: number;
			report: Promise<{
				status: string;
				findings: {
					sourceUrl: string;
					status: string;
					scope?: string;
					restriction?: string;
					matchesQueryScope?: boolean;
					reportedRestrictions?: { scope: string; restriction: string; matchedName?: string }[];
				}[];
			}>;
		}
	>();

	@Post("access-discovery")
	@HttpCode(200)
	async discoverAccess(@Req() req: Actor, @Body() body: AccessSearch) {
		const empty = { status: "UNAVAILABLE", findings: [] };
		if (!incidentDiscoveryEnabled())
			return { ...empty, status: "DISABLED", mappedRestrictions: [] };
		const host = req.user.userId;
		await this.check(host);
		const query = body.query.normalize("NFC").trim().replace(/\s+/g, " ");
		const foldedQuery = foldPlace(query);
		if (foldedQuery.length < 3 || (!body.token && genericLocationInput.test(foldedQuery)))
			return { ...empty, status: "EMPTY", mappedRestrictions: [] };
		const local = body.token ? this.selections.get(body.token) : undefined;
		const selection =
			local && local.until > Date.now()
				? local
				: body.token
					? await this.redis
							?.get(`planning:place:${body.token}`)
							.then((value) =>
								value ? (JSON.parse(value) as { host: string; place: Place }) : undefined
							)
							.catch(() => undefined)
					: undefined;
		const place = selection?.host === host ? selection.place : undefined;
		const localRoutes = body.token ? this.routeContexts.get(body.token) : undefined;
		const cached =
			place && body.token && body.routeId
				? (localRoutes ??
					(await this.redis
						?.get(`planning:incident-routes:${body.token}`)
						.then((value) => (value ? (JSON.parse(value) as typeof localRoutes) : undefined))
						.catch(() => undefined)))
				: undefined;
		const itinerary =
			cached?.host === host && cached.until > Date.now()
				? cached.routes.find((route) => route.id === body.routeId)
				: undefined;
		const [canonical, ...parent] = place?.discoveryScope?.split("|") ?? [];
		const labels = [place?.canonicalName, canonical, ...(place?.aliases ?? [])];
		const context = [
			...parent,
			...(place?.administrativeContext ?? [])
				.filter((item) => item.id !== "country.vn")
				.map((item) => item.text),
			itinerary?.from?.name,
			itinerary?.to?.name,
		];
		const values = (items: (string | undefined)[]) =>
			[
				...new Set(
					items.filter((item): item is string => !!item && item.length >= 3 && item.length <= 120)
				),
			].slice(0, 10);
		const request = { query, labels: values(labels), context: values(context) };
		const cacheKey = JSON.stringify([
			query.toLocaleLowerCase("vi"),
			request.labels,
			request.context,
		]);
		let lookup = this.accessSearches.get(cacheKey);
		if (!lookup || lookup.until <= Date.now()) {
			if (this.accessSearches.size >= 256) {
				const oldest = this.accessSearches.keys().next().value;
				if (oldest !== undefined) this.accessSearches.delete(oldest);
			}
			const report: NonNullable<typeof lookup>["report"] = internal(
				"/route-access-discovery",
				request,
				empty
			);
			lookup = { until: Date.now() + 180000, report };
			this.accessSearches.set(cacheKey, lookup);
			void report.then((result) => {
				if (result.status === "UNAVAILABLE" && this.accessSearches.get(cacheKey)?.report === report)
					this.accessSearches.delete(cacheKey);
			});
		}
		// Read current, mapped decisions intersecting the confirmed point or route.
		// Search results never supply locations or enter the enforcement tables.
		const geometry =
			itinerary?.geometry ??
			(place?.center && !place.referenceOnly
				? { type: "Point", coordinates: place.center }
				: undefined);
		const mapped = isSafetyGeometry(geometry)
			? this.db
					.query(
						`SELECT 'access:' || d.revision::text AS id,
				CASE ST_Dimension(d.scope::geometry) WHEN 0 THEN 'VERIFIED_POINT' WHEN 1 THEN 'VERIFIED_SEGMENT' ELSE 'VERIFIED_AREA' END AS precision,
				'POTENTIAL_APPLICABILITY' AS applicability,
				CASE WHEN d.payload::jsonb->>'claim'='COMMERCIAL_PROHIBITION' THEN 'COMMERCIAL' ELSE 'PEDESTRIAN' END AS category,
				d.action AS effect, d.reason_vi AS reason, d.authority, d.mode,
				d.scope_name AS "locationLabel", d.evidence_url AS "sourceUrl",
				d.valid_from AS "effectiveFrom", d.valid_until AS "effectiveUntil",
				ST_AsGeoJSON(d.scope::geometry,15)::json AS geometry
			FROM route_access_decisions d
			WHERE d.action IN ('BLOCKED','RESTRICTED') AND d.valid_from<=now()
				AND (d.valid_until IS NULL OR d.valid_until>now())
				AND COALESCE(d.spatial_precision,'') IN ('VERIFIED_POINT','VERIFIED_SEGMENT','VERIFIED_AREA')
				AND d.payload::jsonb->>'claim' IN ('CLOSURE','PERMIT','GUIDE','COMMERCIAL_PROHIBITION')
				AND ST_Intersects(d.scope,ST_SetSRID(ST_GeomFromGeoJSON($1::text),4326)::geography)
				AND NOT EXISTS(SELECT 1 FROM route_access_decisions r WHERE r.supersedes=d.revision AND r.valid_from<=now())
			ORDER BY d.revision DESC LIMIT 12`,
						[JSON.stringify(geometry)]
					)
					.catch(() => [])
			: Promise.resolve([]);
		const [report, mappedRestrictions] = await Promise.all([lookup.report, mapped]);
		const holdKinds = ["PROHIBITED", "CLOSED", "SUSPENDED", "OUTSIDE_AUTHORIZED_TOURISM"];
		for (const finding of report.findings) {
			const claim = finding.reportedRestrictions?.find((item) =>
				holdKinds.includes(item.restriction)
			);
			const scope =
				claim?.scope ??
				(finding.status === "DOCUMENTED" &&
				finding.matchesQueryScope &&
				holdKinds.includes(finding.restriction ?? "")
					? finding.scope
					: undefined);
			if (!scope || !finding.sourceUrl) continue;
			const [{ id: accessReviewToken }] = await this.db.query<{ id: string }[]>(
				`INSERT INTO route_access_review_leads(host_id,query_name,scope_name,source_url)
VALUES ($1,$2,$3,$4)
ON CONFLICT (host_id,query_name,scope_name,source_url)
DO UPDATE SET recorded_at=now() RETURNING id`,
				[host, (claim?.matchedName ?? query).toLocaleLowerCase("vi"), scope, finding.sourceUrl]
			);
			return { ...report, mappedRestrictions, accessReviewToken };
		}
		return { ...report, mappedRestrictions };
	}

	@Post("incident-discovery")
	@HttpCode(200)
	async incidentDiscovery(@Req() req: Actor, @Body() body: Selection) {
		const empty = (status: string) => ({ status, candidates: [], validatedExtractions: [] });
		if (!incidentDiscoveryEnabled()) return empty("DISABLED");
		const host = req.user.userId;
		await this.check(host);
		const local = this.selections.get(body.token);
		const cached = local
			? null
			: await this.redis?.get(`planning:place:${body.token}`).catch(() => null);
		const selection =
			local ?? (cached ? (JSON.parse(cached) as { host: string; place: Place }) : undefined);
		if (!selection || selection.host !== host || !selection.place.discoveryScope)
			return empty("LOCATION_UNCONFIRMED");
		try {
			await registerIncidentSelection(this.db, body.token, host, selection.place.discoveryScope);
			return await refreshIncidentScope(
				this.db,
				selection.place.discoveryScope,
				selection.place.aliases
			);
		} catch {
			// Provider metadata remains advisory if storage is unavailable.
			return fallbackIncidentReport(selection.place.discoveryScope, selection.place.aliases);
		}
	}
	@Post("incident-route-context")
	@HttpCode(200)
	async incidentRouteContext(@Req() req: Actor, @Body() body: RouteSelection) {
		if (!incidentDiscoveryEnabled())
			return { status: "DISABLED", candidates: [], validatedExtractions: [] };
		const host = req.user.userId;
		await this.check(host);
		const cached =
			this.routeContexts.get(body.token) ??
			(await this.redis
				?.get(`planning:incident-routes:${body.token}`)
				.then((raw) => (raw ? JSON.parse(raw) : undefined))
				.catch(() => undefined));
		const route =
			cached?.host === host && cached.until > Date.now()
				? cached.routes.find((r: { id: string }) => r.id === body.routeId)
				: undefined;
		if (!route) throw new BadRequestException({ code: "LOCATION_UNCONFIRMED" });
		const [report, assessment, areaReport] = await Promise.all([
			discoverIncidentCorridor(this.db, route.geometry.coordinates, cached.scope, {
				origin: route.from?.name,
				destination: route.to?.name,
			}),
			this.safety
				?.analyze(host, {
					geometry: route.geometry,
					...(route.source === "CTMS" ? { routeId: route.id } : {}),
				})
				.catch(() => undefined),
			cached.scope
				? refreshIncidentScope(this.db, cached.scope, cached.aliases).catch(() => undefined)
				: undefined,
		]);
		const official = assessment?.spatialIncidents ?? [];
		const mergedReport = mergeIncidentReports(areaReport, report);
		const facts = mergedReport.validatedExtractions;
		// This extent is exclusively a provider query window, not incident geometry.
		// A geocoded POI often has no usable bbox; search the actual selected route.
		const routePositions: [number, number][] = route.geometry.coordinates;
		const referenceBounds =
			cached.center && routePositions.length >= 2
				? [
						Math.max(102, Math.min(cached.center[0], ...routePositions.map((p) => p[0])) - 0.005),
						Math.max(8, Math.min(cached.center[1], ...routePositions.map((p) => p[1])) - 0.005),
						Math.min(110, Math.max(cached.center[0], ...routePositions.map((p) => p[0])) + 0.005),
						Math.min(24, Math.max(cached.center[1], ...routePositions.map((p) => p[1])) + 0.005),
					]
				: undefined;
		const searchReferenceBounds =
			referenceBounds &&
			referenceBounds[2] - referenceBounds[0] <= 0.5 &&
			referenceBounds[3] - referenceBounds[1] <= 0.5
				? referenceBounds
				: cached.bbox;
		const fieldIncidents =
			assessment?.fieldIncidents ??
			(await readPersistentFieldIncidents(this.db, route.geometry, {
				hostId: host,
				...(route.source === "CTMS" ? { routeId: route.id } : {}),
			}).catch(() => []));
		if (route.source === "CTMS" && facts.length)
			mergedReport.fieldReconciliations = await readRouteFieldReconciliation(
				this.db,
				route.id,
				facts,
				host
			).catch(() => []);
		const advisory = await resolveDiscoverySpatial(
			this.db,
			route.geometry,
			cached.scope,
			facts,
			cached.bbox,
			process.env.ROUTE_OSM_REUSE_POLICY?.trim() && cached.center && cached.bbox
				? (roads) => this.network.read(cached.center, cached.bbox, false, false, roads)
				: undefined,
			verifyIncidentCoordinateContext,
			cached.routes
		);
		const searchArea = await resolveDiscoverySearchArea(
			this.db,
			route.geometry,
			cached.scope,
			mergedReport.candidates.filter(
				(c) => !advisory.some((a) => a.sourceUrl === c.sourceUrl && a.geometry)
			),
			cached.bbox
		);
		const spatialReferenceDiagnostics: SearchReferenceDiagnostic[] = [];
		const searchReferences = await resolveDiscoverySearchReferences(
			this.db,
			route.geometry,
			cached.scope,
			[...(mergedReport.searchRoadLookups ?? []), ...mergedReport.candidates].filter(
				(c) => !advisory.some((a) => a.sourceUrl === c.sourceUrl && a.geometry)
			),
			searchReferenceBounds,
			process.env.ROUTE_OSM_REUSE_POLICY?.trim() && cached.center && searchReferenceBounds
				? (roads, approaches) =>
						this.network.read(
							cached.center,
							searchReferenceBounds,
							false,
							false,
							roads,
							true,
							approaches
						)
				: undefined,
			spatialReferenceDiagnostics,
			cached.routes,
			mergedReport.searchCalibrationOverflow ? [] : (mergedReport.searchCalibrationTokens ?? []),
			this.redis
		);
		const spatialIncidents = [
			...official,
			...searchReferences,
			...(searchArea ? [searchArea] : []),
			...advisory.filter(
				(a) => !official.some((o) => o.sourceUrl === a.sourceUrl && o.category === a.category)
			),
		];
		type Replacement = NonNullable<Awaited<ReturnType<typeof rerouteBlockedRoute>>>;
		type Point = Replacement["waypoints"][number];
		type Endpoint = { name: string; position?: Point };
		type Eligibility = NonNullable<RouteSafetyResult["eligibility"]>;
		let alternative:
			| {
					id: string;
					geometry: Replacement["geometry"];
					source: "OSM";
					name: string;
					from?: Endpoint;
					to?: Endpoint;
					alternative: true;
					rerouteMode: Replacement["mode"];
					replacement: Replacement["replacement"];
					drawing: { mode: "manual"; waypoints: Point[] };
					lengthMeters: number;
					expectedDurationMinutes: number;
					minimumDurationMinutes: number;
					estimatedDurationMinutes: number;
					ascent: number | null;
					descent: number | null;
					eligible: true;
					access: "UNKNOWN";
					assessmentAvailable: true;
					coverage: RouteSafetyResult["coverage"];
					findings: Eligibility["findings"];
					accessDecisions: RouteSafetyResult["accessDecisions"];
					designStatus: Eligibility["designStatus"];
					operationStatus: Eligibility["operationStatus"];
					spatialIncidents: NonNullable<RouteSafetyResult["spatialIncidents"]>;
			  }
			| undefined;
		let rerouteStatus = "NOT_REQUIRED";
		if (
			official.some(
				(i) =>
					i.effect === "BLOCKED" &&
					i.applicability === "CONFIRMED_INTERSECTION" &&
					["PHYSICAL", "PEDESTRIAN"].includes(i.category)
			)
		) {
			rerouteStatus = "NO_VERIFIED_ALTERNATIVE";
			try {
				const waypoints = [...(route.waypoints ?? [])];
				if (route.source === "CTMS") {
					const rows = await this.db.query(
						"SELECT ST_AsGeoJSON(location::geometry,15)::json AS location FROM checkpoints WHERE route_id=$1 ORDER BY route_position",
						[route.id]
					);
					for (const row of rows) waypoints.push(row.location.coordinates);
				}
				const replacement = await rerouteBlockedRoute(
					this.db,
					this.network,
					route.geometry,
					waypoints
				);
				if (replacement) {
					const terrain = await this.terrain
						?.analyze(host, replacement.geometry)
						.catch(() => undefined);
					const review = await this.safety?.analyze(host, { geometry: replacement.geometry });
					const e = review?.eligibility;
					if (
						e &&
						(e.designStatus ?? e.status) !== "BLOCKED" &&
						e.existingGate !== "HOLD" &&
						Array.isArray(review?.accessDecisions) &&
						!review.accessDecisions.some((d) => d.effect !== "WARN_ONLY") &&
						terrain?.status === "READY"
					) {
						const id = createHash("sha256")
							.update(JSON.stringify(replacement.geometry))
							.digest("hex");
						alternative = {
							id,
							geometry: replacement.geometry,
							source: "OSM",
							name: route.name ?? "Đường thay thế",
							from: route.from,
							to: route.to,
							alternative: true,
							rerouteMode: replacement.mode,
							replacement: replacement.replacement,
							drawing: { mode: "manual", waypoints: replacement.waypoints },
							lengthMeters: replacement.lengthMeters,
							expectedDurationMinutes: terrain.estimatedMinutes,
							minimumDurationMinutes: terrain.minimumMinutes,
							estimatedDurationMinutes: terrain.estimatedMinutes,
							ascent: terrain.ascentMeters,
							descent: terrain.descentMeters,
							eligible: true,
							access: "UNKNOWN",
							assessmentAvailable: true,
							coverage: review.coverage,
							findings: e.findings,
							accessDecisions: review.accessDecisions,
							designStatus: e.designStatus,
							operationStatus: e.operationStatus,
							spatialIncidents: review.spatialIncidents ?? [],
						};
						if (
							!cached.routes.some((r: { id: string }) => r.id === id) &&
							cached.routes.length < 30
						) {
							cached.routes.push({ ...alternative, waypoints });
							this.routeContexts.set(body.token, cached);
							await this.redis
								?.set(
									`planning:incident-routes:${body.token}`,
									JSON.stringify(cached),
									"EX",
									Math.max(1, Math.ceil((cached.until - Date.now()) / 1000))
								)
								.catch(() => null);
						}
						rerouteStatus = replacement.mode === "LOCAL" ? "LOCAL_ALTERNATIVE" : "FULL_ALTERNATIVE";
					}
				}
			} catch {
				/* no verified alternative; preserve original draft */
			}
		}
		const eligibility = assessment?.eligibility;
		return {
			...mergedReport,
			fieldIncidents,
			spatialIncidents,
			spatialReferenceDiagnostics,
			rerouteStatus,
			alternative,
			routeId: route.id,
			discoveryApplicability: "UNVERIFIED",
			applicability: official.some((i) => i.applicability === "CONFIRMED_INTERSECTION")
				? "CONFIRMED_INTERSECTION"
				: spatialIncidents.some((i) => i.applicability === "POTENTIAL_APPLICABILITY")
					? "POTENTIAL_APPLICABILITY"
					: "UNVERIFIED",
			routeAssessment: assessment
				? {
						coverage: assessment.coverage,
						findings: eligibility?.findings ?? [],
						accessDecisions: assessment.accessDecisions ?? [],
						blocked:
							(eligibility?.designStatus ?? eligibility?.status) === "BLOCKED" ||
							eligibility?.existingGate === "HOLD" ||
							assessment.accessDecisions?.some((d) =>
								["BLOCKED", "RESTRICTED", "HOLD"].includes(d.effect)
							) === true,
					}
				: undefined,
		};
	}
	@Post("suggestions")
	@HttpCode(200)
	async suggestions(@Req() req: Actor, @Body() body: SuggestionSelection) {
		const host = req.user.userId;
		const key = `${host}:${body.token}`;
		const existing = this.pendingSuggestions.get(key);
		if (!existing || existing.until <= Date.now()) await this.check(host);
		const local = this.selections.get(body.token);
		const cached = local
			? null
			: await this.redis?.get(`planning:place:${body.token}`).catch(() => null);
		const selection =
			local ?? (cached ? (JSON.parse(cached) as { host: string; place: Place }) : undefined);
		if (!selection || selection.host !== host)
			throw new BadRequestException({
				code: "LOCATION_UNCONFIRMED",
				message: "Vui lòng chọn lại địa điểm.",
			});
		if (selection.place.referenceOnly)
			throw new BadRequestException("Vị trí tham khảo chưa dùng được để tạo tuyến tự động.");
		let job = this.pendingSuggestions.get(key);
		if (!job) {
			job = { until: Date.now() + 120000 };
			this.pendingSuggestions.set(key, job);
			const entry = job;
			entry.task = this.computeSuggestions(host, body, selection, (partial) => {
				entry.partial = partial;
			})
				.then((value) => {
					entry.value = value;
					entry.until = Date.now() + 30000;
					return value;
				})
				.catch((error) => {
					// Failed work must not poison later requests.
					if (this.pendingSuggestions.get(key) === entry) this.pendingSuggestions.delete(key);
					throw error;
				});
			void entry.task.catch(() => undefined);
		}
		if (body.progressive && !job.value) {
			return {
				...(job.partial ?? {
					label: selection.place.label,
					items: [],
					sources: {},
					discovery: "DISCOVERING",
					state: "DISCOVERING",
					location: "LOCATION_CONFIRMED",
					incidentRouteContextAvailable: false,
					context: undefined,
				}),
				analysisStatus: "PENDING" as const,
			};
		}
		return { ...(job.value ?? (await job.task)), analysisStatus: "COMPLETE" as const };
	}

	private async computeSuggestions(
		host: string,
		body: Selection,
		selection: { host: string; place: Place },
		publish: (partial: {
			context: unknown;
			sources: Record<string, string>;
			label: string;
			location: string;
			incidentRouteContextAvailable: boolean;
			discovery: string;
			state: string;
			items: unknown[];
		}) => void
	) {
		const { ids, center, label } = selection.place;
		const rows = ids.length
			? await this.db.query(
					`SELECT id,name,description,difficulty,expected_duration_minutes AS "expectedDurationMinutes",
 ST_AsGeoJSON(ST_StartPoint(route_geom::geometry))::json AS start,ST_AsGeoJSON(ST_EndPoint(route_geom::geometry))::json AS finish,ST_AsGeoJSON(route_geom::geometry,15)::json geometry,route_drawing AS drawing,ST_Length(route_geom) AS "lengthMeters",updated_at AS "updatedAt",
 COALESCE(d.effect,'UNKNOWN') access,d.reason,d.revision
 FROM trekking_routes LEFT JOIN LATERAL (SELECT * FROM ctms_route_access(route_geom,now(),now()+interval '1 microsecond') WHERE effect<>'WARN_ONLY' LIMIT 1) d ON true
 WHERE ${eligible} AND id=ANY($2::uuid[])
 AND ($3::float8 IS NULL OR ST_DWithin(route_geom,ST_SetSRID(ST_Point($3::float8,$4::float8),4326)::geography,15000))
 ORDER BY (d.effect IS NULL) DESC,array_position($2::uuid[],id) LIMIT 20`,
					[host, ids, center?.[0] ?? null, center?.[1] ?? null]
				)
			: [];
		const seen = new Set<string>();
		const items = rows
			.filter((r: { geometry: unknown; name: string }) => {
				if (!isSafetyGeometry(r.geometry) || r.geometry.type !== "LineString") return false;
				const key = JSON.stringify([r.name, r.geometry]);
				if (seen.has(key)) return false;
				seen.add(key);
				return true;
			})
			.map((r: { access: string }) => ({
				...r,
				source: "CTMS",
				completeness: "SAVED_LINE",
				destination: label,
				eligible: r.access === "UNKNOWN",
			}));
		let context: unknown;
		const sources: Record<string, string> = {};
		let discovery = "PERSONAL";
		if (center) {
			discovery = "SOURCE_NOT_AUTHORIZED";
			if (process.env.ROUTE_SURVEY_CATALOG) {
				try {
					const surveys = await surveySuggestions(this.db, label, center);
					items.push(...surveys);
					sources.survey = surveys.length ? "AVAILABLE" : "EMPTY";
					discovery = surveys.length ? "CANDIDATES" : "INSUFFICIENT_ROUTE_DATA";
				} catch {
					sources.survey = "PROVIDER_UNAVAILABLE";
					discovery = "PROVIDER_UNAVAILABLE";
				}
			}
			const place = selection.place;
			const [, administrativeArea, parentArea] = (place.discoveryScope ?? "").split("|");
			// The geocoder bbox of a point landmark is not an access corridor.
			const confirmedArea =
				place.bbox &&
				place.bbox[2] - place.bbox[0] >= 0.01 &&
				place.bbox[3] - place.bbox[1] >= 0.01 &&
				place.bbox[2] - place.bbox[0] <= 0.5 &&
				place.bbox[3] - place.bbox[1] <= 0.5
					? place.bbox
					: undefined;
			const referenceBounds = confirmedArea ?? [
				Math.max(102, center[0] - 0.18),
				Math.max(8, center[1] - 0.17),
				Math.min(110, center[0] + 0.18),
				Math.min(24, center[1] + 0.17),
			];
			// A named park can be returned as a point by a geocoder. Search nearby
			// mapped places without treating that search window as a park boundary.
			const namedArea =
				/^(vuon quoc gia|khu bao ton|cong vien|rung quoc gia|national park|nature reserve)\b/.test(
					foldPlace(place.canonicalName ?? label)
				);
			const poiBounds = confirmedArea ?? (namedArea ? referenceBounds : undefined);
			const readMappedPoints = (bounds: number[]) =>
				process.env.ROUTE_OSM_REUSE_POLICY?.trim()
					? this.network
							.discoverPoints(center, bounds)
							.then((points) => {
								sources.osmPoints = points.length ? "AVAILABLE" : "EMPTY";
								return points;
							})
							.catch((error) => {
								sources.osmPoints = discoveryFailure(error);
								return [];
							})
					: Promise.resolve([]);
			const mappedPoints = poiBounds ? readMappedPoints(poiBounds) : Promise.resolve([]);
			// A point destination can have a mapped trailhead even without an area bbox.
			// Query only if the geocoder and source-backed references found no start.
			const pointAccessBounds = [
				Math.max(102, center[0] - 0.08),
				Math.max(8, center[1] - 0.08),
				Math.min(110, center[0] + 0.08),
				Math.min(24, center[1] + 0.08),
			];
			const references = discoverItineraryReferences(label, this.redis)
				.then(async (report) => {
					sources.itineraries = report.status;
					const candidates = [...report.references]
						.sort((a, b) => Number(a.role === "LANDMARK") - Number(b.role === "LANDMARK"))
						.slice(0, 6);
					const referenceOptions = (reference: (typeof candidates)[number]) => {
						const roadOnly =
							reference.role === "ORIGIN" &&
							/^(duong|street|road|quoc lo|tinh lo) /.test(foldPlace(reference.name));
						return { center, bbox: referenceBounds, landmarkOnly: !roadOnly, roadOnly };
					};
					const resolved = await Promise.all(
						candidates.map(async (reference) => {
							const result = await resolveLocationFeatures(reference.name, this.redis, {
								...referenceOptions(reference),
								allowWebHints: false,
							}).catch(() => undefined);
							if (!result || result.features.length !== 1) return undefined;
							return {
								feature: result.features[0],
								role: reference.role,
								sourceUrl: reference.sourceUrl,
								evidenceId: reference.evidenceId,
							};
						})
					);
					// Only one additional geocoding fallback per discovery; the existing
					// resolver enforces the Nominatim usage policy and rate limit.
					const missingOrigin = resolved.some((r) => r?.role === "ORIGIN")
						? -1
						: candidates.findIndex((r, i) => !resolved[i] && r.role === "ORIGIN");
					const missing =
						missingOrigin >= 0
							? missingOrigin
							: candidates.findIndex((r, i) => !resolved[i] && r.role !== "ORIGIN");
					if (missing >= 0) {
						const ref = candidates[missing];
						const fallback = await resolveLocationFeatures(ref.name, this.redis, {
							...referenceOptions(ref),
							allowWebHints: false,
							allowNominatim: true,
						}).catch(() => undefined);
						if (fallback?.features.length === 1)
							resolved[missing] = {
								feature: fallback.features[0],
								role: ref.role,
								sourceUrl: ref.sourceUrl,
								evidenceId: ref.evidenceId,
							};
					}
					return resolved.filter((v): v is NonNullable<typeof v> => !!v);
				})
				.catch(() => {
					sources.itineraries = "PROVIDER_UNAVAILABLE";
					return [];
				});
			const landmarks = await discoverLandmarks({
				center,
				label,
				bbox: place.bbox,
				parentArea,
				administrativeArea,
				references,
				mappedPoints,
				findPointAccess: !poiBounds ? () => readMappedPoints(pointAccessBounds) : undefined,
				findRoadAccess: async () => {
					// Use only a road explicitly present in the geocoder's confirmed address.
					// Do not use an administrative centroid or invent a road origin.
					const road = place.label
						.split(",")
						.slice(1)
						.map((part) => part.trim())
						.find((part) => /^(duong|street|road|quoc lo|tinh lo) /.test(foldPlace(part)));
					if (!road) return [];
					const result = await resolveLocationFeatures(road, this.redis, {
						center,
						bbox: pointAccessBounds,
						roadOnly: true,
						allowNominatim: true,
					});
					sources.roadAccess = result.provider;
					return result.features.length === 1 ? result.features : [];
				},
				selected:
					place.locationId && place.canonicalName && place.featureTypes
						? { id: place.locationId, name: place.canonicalName, types: place.featureTypes }
						: undefined,
			});
			sources.maptiler = landmarks.state;
			if (landmarks.errors.length) sources.maptilerDetails = landmarks.errors.join(",");
			if (landmarks.points.length)
				context = {
					points: landmarks.points,
					edges: [],
					counts: {
						starts: landmarks.points.filter((p) => p.start).length,
						ends: landmarks.points.filter((p) => !p.start).length,
					},
				};
			let routed = false;
			try {
				const generated = await screenLandmarks(this.db, landmarks);
				items.push(...generated);
				routed = generated.some((g) => g.eligible);
				if (!generated.length && landmarks.routes.length) sources.maptiler = "INVALID_GEOMETRY";
			} catch {
				sources.maptiler = "SPATIAL_ERROR";
			}
			// OSM POIs already participate in the bounded MapTiler routing batch.
			// Do not download a second, full road graph merely because other POIs
			// were not part of that batch. Reserve it for routing failure.
			if (routed) {
				discovery = "CANDIDATES";
				sources.osm = "NOT_REQUESTED";
			} else {
				const publicReader =
					(process.env.ROUTE_SAFETY_OVERPASS_URL || ROUTE_CONTEXT.overpassUrl) ===
					ROUTE_CONTEXT.overpassUrl;
				if (
					process.env.ROUTE_OSM_REUSE_POLICY?.trim() ||
					(publicReader && process.env.ROUTE_OSM_REUSE_POLICY === undefined)
				) {
					try {
						const result = await this.network.discover(this.db, center, label);
						items.push(...result.items);
						if ("context" in result && result.context)
							context = {
								...result.context,
								points: [...result.context.points, ...landmarks.points],
							};
						discovery = result.state;
					} catch (error) {
						const reason =
							error instanceof TrailReadError ? error.message : discoveryFailure(error);
						if (error instanceof TrailReadError) {
							sources.primary = error.primary;
							if (error.fallback) sources.fallback = error.fallback;
						} else if (reason.startsWith("SPATIAL_")) sources.postgis = reason;
						else sources.failure = reason;
						discovery = [
							"RATE_LIMITED",
							"INCOMPLETE",
							"OVERPASS_HTML",
							"OVERPASS_GATEWAY",
							"OVERPASS_TIMEOUT",
							"SPATIAL_ERROR",
							"SPATIAL_TIMEOUT",
						].includes(reason)
							? reason
							: "PROVIDER_UNAVAILABLE";
					}
				}
				sources.osm = sources.postgis ? "NETWORK_LOADED" : discovery;
				if (routed) discovery = "CANDIDATES";
				if (discovery === "SOURCE_NOT_AUTHORIZED" && landmarks.state !== "NOT_CONFIGURED")
					discovery = landmarks.state;
			}
			// These are independently resolved references, not a verified itinerary or ordered path.
			const resolvedReferences = await references;
			if (resolvedReferences.length) {
				context = {
					...(context && typeof context === "object" ? context : {}),
					itineraryReferences: resolvedReferences.map(
						({ feature, role, sourceUrl, evidenceId }) => ({
							name: feature.text,
							position: feature.center,
							locationId: feature.id,
							provider: feature.provider,
							role,
							sourceUrl,
							evidenceId,
						})
					),
				};
			}
		}
		const restricted = items.find(
			(x: { source: string; access: string }) => x.source === "CTMS" && x.access === "BLOCKED"
		);
		if (restricted && !incidentDiscoveryEnabled() && process.env.ROUTE_OSM_REUSE_POLICY?.trim()) {
			try {
				const coords = restricted.geometry.coordinates;
				const detours = await this.network.discover(
					this.db,
					coords[Math.floor(coords.length / 2)],
					restricted.name,
					restricted.geometry
				);
				const fresh = detours.items.filter(
					(d) => !items.some((i: { id: string }) => i.id === d.id)
				);
				items.push(...fresh);
				if (!detours.items.length) discovery = "NO_VALID_ALTERNATIVE";
			} catch {
				discovery = "PROVIDER_UNAVAILABLE";
			}
		}
		if (center) {
			// Keep blocked originals visible without dropping their usable detours.
			const previews = items.filter((item: { eligible: boolean }) => item.eligible).slice(0, 6);
			const blocked = items
				.filter((item: { eligible: boolean }) => !item.eligible)
				.slice(0, 6 - previews.length);
			items.splice(0, items.length, ...previews, ...blocked);
		}
		if (incidentDiscoveryEnabled() && items.length) {
			const snapshot = {
				host,
				until: Date.now() + 300000,
				scope: selection.place.discoveryScope,
				aliases: selection.place.aliases,
				bbox: selection.place.bbox,
				center: selection.place.center,
				routes: items.map(
					(item: {
						id: string;
						geometry: { type: "LineString"; coordinates: [number, number][] };
						source?: string;
						name?: string;
						drawing?: { waypoints?: [number, number][] };
						from?: { name: string; position?: [number, number] };
						to?: { name: string; position?: [number, number] };
					}) => ({
						id: item.id,
						geometry: item.geometry,
						source: item.source,
						name: item.name,
						waypoints: item.drawing?.waypoints,
						from: item.from,
						to: item.to,
					})
				),
			};
			if (this.routeContexts.size >= 3000) {
				const oldest = this.routeContexts.keys().next();
				if (!oldest.done) this.routeContexts.delete(oldest.value);
			}
			this.routeContexts.set(body.token, snapshot);
			await this.redis
				?.set(`planning:incident-routes:${body.token}`, JSON.stringify(snapshot), "EX", 300)
				.catch(() => null);
		}
		// Personal matches without a geocoded center still need the same safety assessment.
		const reviewed = new Set<unknown>();
		const reviewItem = async (item: (typeof items)[number]) => {
			const [terrain, assessment] = await Promise.all([
				this.terrain?.analyze(host, item.geometry).catch(() => undefined),
				this.safety
					?.analyze(host, {
						geometry: item.geometry,
						...(item.source === "CTMS" ? { routeId: item.id } : {}),
					})
					.catch(() => undefined),
			]);
			const fieldIncidents =
				assessment?.fieldIncidents ??
				(await readPersistentFieldIncidents(this.db, item.geometry, {
					hostId: host,
					...(item.source === "CTMS" ? { routeId: item.id } : {}),
				}).catch(() => []));
			// Use the same geodesic distance as TerrainService for its distance-only
			// fallback, rather than the displayed PostGIS route length.
			const coordinates: [number, number][] = item.geometry.coordinates;
			const durationDistance = coordinates.reduce(
				(sum, point, index) =>
					index === 0 ? sum : sum + terrainDistance(coordinates[index - 1], point),
				0
			);
			const durationEstimate =
				terrain ??
				estimateRouteDuration(
					[
						{
							distanceMeters: durationDistance,
							terrain: "UNKNOWN",
						},
					],
					null,
					null
				);
			const minimum = durationEstimate.minimumMinutes;
			const estimated = durationEstimate.estimatedMinutes;
			const saved = item.source === "CTMS" ? Number(item.expectedDurationMinutes) : null;
			const eligibility = assessment?.eligibility;
			const findings = eligibility?.findings ?? [];
			// Keep a restriction already found by screening if detailed analysis fails.
			const accessDecisions =
				assessment?.accessDecisions ??
				(item.access !== "UNKNOWN" && item.reason
					? [
							{
								effect: item.access,
								reason: item.reason,
								...(item.revision ? { revision: item.revision } : {}),
							},
						]
					: []);
			Object.assign(item, {
				assessmentAvailable: Boolean(eligibility),
				// PARTIAL is the existing engine's coverage contract, not an all-clear.
				coverage: assessment?.coverage ?? "UNAVAILABLE",
				safetySources: assessment?.sources ?? [],
				spatialIncidents: assessment?.spatialIncidents,
				fieldIncidents,
				findings,
				warnings: findings.filter((finding) => finding.status === "WARNING"),
				accessDecisions,
				safetySummary: assessment?.summary,
				assessedAt: assessment?.analyzedAt,
				designStatus: eligibility?.designStatus ?? "UNVERIFIED",
				operationStatus: eligibility?.operationStatus ?? "UNVERIFIED",
				terrainStatus: terrain?.status ?? "UNAVAILABLE",
				assessment: eligibility?.status ?? "UNVERIFIED",
				eligible:
					item.eligible &&
					(eligibility?.designStatus ?? eligibility?.status) !== "BLOCKED" &&
					eligibility?.existingGate !== "HOLD" &&
					!accessDecisions.some((decision) =>
						["BLOCKED", "RESTRICTED", "HOLD"].includes(decision.effect)
					),
				ascent: terrain?.ascentMeters,
				descent: terrain?.descentMeters,
				grade: terrain?.legs.some((l) => l.terrain === "HARD")
					? "Khó"
					: terrain?.legs.length && terrain.legs.every((l) => l.terrain !== "UNKNOWN")
						? terrain.legs.some((l) => l.terrain === "MODERATE")
							? "Trung bình"
							: "Dễ"
						: null,
				expectedDurationMinutes:
					saved !== null && Number.isSafeInteger(saved) && saved >= minimum
						? saved
						: Math.max(minimum, estimated),
				estimatedDurationMinutes: estimated,
				minimumDurationMinutes: minimum,
				durationEstimateBasis: durationEstimate.estimateBasis,
			});
			reviewed.add(item);
			publish({
				context,
				sources,
				label,
				location: "LOCATION_CONFIRMED",
				incidentRouteContextAvailable: incidentDiscoveryEnabled() && items.length > 0,
				discovery,
				state: "CANDIDATES",
				items: items.filter((candidate: unknown) => reviewed.has(candidate)),
			});
		};
		for (let offset = 0; offset < items.length; offset += 3)
			await Promise.all(items.slice(offset, offset + 3).map(reviewItem));
		return {
			context,
			sources,
			label,
			location: "LOCATION_CONFIRMED",
			incidentRouteContextAvailable: incidentDiscoveryEnabled() && items.length > 0,
			discovery,
			state: items.length
				? "CANDIDATES"
				: discovery === "RATE_LIMITED" || discovery === "NO_VALID_ALTERNATIVE"
					? discovery
					: discovery.startsWith("OVERPASS_") ||
							discovery.startsWith("SPATIAL_") ||
							discovery === "PROVIDER_UNAVAILABLE" ||
							discovery === "INCOMPLETE"
						? "PROVIDER_UNAVAILABLE"
						: "INSUFFICIENT_ROUTE_DATA",
			items,
		};
	}
}
