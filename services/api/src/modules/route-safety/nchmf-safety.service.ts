import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
// biome-ignore lint/style/useImportType: Nest injection metadata
import { ConfigService } from "@nestjs/config";
import type { GeoLineString } from "../trekking-routes/entities/trekking-route.entity";
import {
	NchmfBoundaryCacheService,
	boundaryProviderKey,
	parseCommuneBoundary,
} from "./nchmf-boundary-cache.service";
import { objectRecord, providerUrl, readProviderJson } from "./nchmf-http";
import { NCHMF, nchmfHour } from "./nchmf-safety.policy";
import type { LiveSafetySnapshot } from "./nchmf-safety.types";
import { nchmfCommuneId, parseNchmfWarningSnapshot, warningCandidates } from "./nchmf-warning";
import { NchmfWmtsService } from "./nchmf-wmts";
import { routeEnvelope } from "./route-context.policy";
import { configuredNumber, routeSafetyProximity } from "./route-safety.policy";
import type { SafetyGeometry } from "./route-safety.types";
import { isSafetyGeometry } from "./safety-input";

@Injectable()
export class NchmfSafetyService {
	private readonly logger = new Logger(NchmfSafetyService.name);
	private warningsInFlight?: Promise<ReturnType<typeof parseNchmfWarningSnapshot>>;

	constructor(
		private readonly config: ConfigService,
		@Optional()
		@Inject(NchmfBoundaryCacheService)
		private readonly boundaryCache?: NchmfBoundaryCacheService,
		@Optional() @Inject(NchmfWmtsService) private readonly wmts?: NchmfWmtsService
	) {}

	async collect(geometry: GeoLineString): Promise<LiveSafetySnapshot> {
		const source: LiveSafetySnapshot["source"] = {
			source: "NCHMF",
			status: "UNAVAILABLE",
			checkedAt: new Date().toISOString(),
			dataTime: null,
			validUntil: null,
		};
		if (this.config.get<string>("ROUTE_SAFETY_LIVE_ENABLED") === "false") {
			return { source: { ...source, status: "DISABLED" }, candidates: [] };
		}
		let stage = "WARNINGS";
		const started = Date.now();
		try {
			const timeout = configuredNumber(
				this.config.get<string>("ROUTE_SAFETY_LIVE_TIMEOUT_MS"),
				NCHMF.timeoutMs,
				1000,
				30000
			);
			const { warnings, rejected } = await this.currentWarnings(AbortSignal.timeout(timeout));
			if (!warnings.length) return { source: { ...source, status: "EMPTY" }, candidates: [] };
			stage = "BOUNDARIES";
			// The shared warning request may have consumed most of its deadline.
			// Give WFS its own bounded request budget instead of reusing that signal.
			const signal = AbortSignal.timeout(timeout);
			const proximity = routeSafetyProximity(
				this.config.get<string>("ROUTE_SAFETY_PROXIMITY_METERS")
			);
			const bbox = routeEnvelope(geometry, proximity);
			const warnedIds = warnings.filter((w) => w.landslide || w.flashFlood).map((w) => w.communeId);
			const providerKey = this.boundaryKey();
			const reference = providerUrl(
				this.config.get<string>("ROUTE_SAFETY_NCHMF_BASE_URL") ?? NCHMF.baseUrl
			).origin;
			const byCommune = new Map(warnings.map((warning) => [warning.communeId, warning]));
			let remote: Awaited<ReturnType<NchmfSafetyService["fetchBoundaries"]>>;
			try {
				remote = await this.fetchBoundaries(bbox, warnedIds, signal);
			} catch (error) {
				if (!warnedIds.length) throw error;
				const cached =
					(await this.boundaryCache
						?.nearby(providerKey, warnedIds, bbox, Date.now())
						.catch(() => [])) ?? [];
				const usableCache = cached.filter(
					(b) => byCommune.has(b.id) && overlapsRouteEnvelope(b.geometry, bbox)
				);
				const coverage = (await this.wmts
					?.collect(bbox, warnedIds, AbortSignal.timeout(Math.min(timeout, 8000)))
					.catch((failure) => {
						this.logger.warn(`NCHMF WMTS fallback failed reason=${nchmfFailure(failure)}`);
						return { boundaries: [], complete: false };
					})) ?? { boundaries: [], complete: false };
				const tiles = coverage.boundaries.filter(
					(b) => warnedIds.includes(b.id) && overlapsRouteEnvelope(b.geometry, bbox)
				);
				const tileIds = new Set(tiles.map((b) => b.id));
				// A complete scoped tile scan need not contain warnings elsewhere in Vietnam.
				// If a known cached local commune is absent, retain it and downgrade coverage.
				const complete =
					coverage.complete && rejected === 0 && usableCache.every((b) => tileIds.has(b.id));
				const fallbackCache = complete ? [] : usableCache;
				const cachedIds = new Set(fallbackCache.map((b) => b.id));
				if (Date.parse(warnings[0].validUntil) <= Date.now())
					throw new Error("NCHMF snapshot is not current");
				const candidates = fallbackCache.flatMap(({ id, geometry }) => {
					const warning = byCommune.get(id);
					return warning && overlapsRouteEnvelope(geometry, bbox)
						? warningCandidates(warning, geometry, new Date(Date.now()).toISOString(), reference)
						: [];
				});
				for (const { id, geometry } of tiles) {
					const warning = byCommune.get(id);
					if (!warning || cachedIds.has(id)) continue;
					candidates.push(
						...warningCandidates(
							warning,
							geometry,
							new Date(Date.now()).toISOString(),
							reference
						).map((c) => ({
							...c,
							description: `${c.description} Ranh giới tham khảo từ lớp bản đồ NCHMF, có thể chỉ bao phủ phần khu vực đã tải.`,
						}))
					);
				}
				if (!candidates.length && !complete) throw error;
				const status = complete ? (candidates.length ? "LIVE" : "EMPTY") : "PARTIAL";
				// LIVE refers to the queried route scope, not a complete administrative catalog.
				this.logger.warn(
					`NCHMF collection: mode=${coverage.complete || tiles.length ? "WMTS" : "BOUNDARY_CACHE"} reason=${nchmfFailure(error)} cached=${fallbackCache.length} tileCommunes=${tiles.length} candidates=${candidates.length} status=${status}`
				);
				return {
					source: {
						...source,
						status,
						dataTime: warnings[0].dataTime,
						validUntil: warnings[0].validUntil,
					},
					candidates,
				};
			}
			const { collection, mode } = remote;
			const matched = wfsCount(collection.numberMatched);
			const unknownMatched = collection.numberMatched === "unknown";
			const fetchedAt = new Date(Date.now()).toISOString();
			const boundaries = collection.features.flatMap((raw) => {
				const boundary = parseCommuneBoundary(raw);
				return boundary ? [boundary] : [];
			});
			if (this.boundaryCache && boundaries.length) {
				try {
					await this.boundaryCache.store(providerKey, boundaries, fetchedAt);
				} catch {
					this.logger.warn("NCHMF boundary cache write failed; continuing with live geometry");
				}
			}
			let invalidBoundaries = 0;
			let validBoundaries = 0;
			const resolvedIds = new Set<number>();
			const candidates = collection.features.flatMap((raw: unknown) => {
				try {
					const feature = objectRecord(raw);
					const properties = objectRecord(feature.properties);
					const id = nchmfCommuneId(properties.gid);
					if (id === undefined) throw new Error("Invalid NCHMF commune identity");
					const warning = byCommune.get(id);
					if (!warning) {
						validBoundaries++;
						return [];
					}
					if (
						!isSafetyGeometry(feature.geometry) ||
						!["Polygon", "MultiPolygon"].includes(feature.geometry.type)
					)
						throw new Error("Invalid NCHMF administrative geometry");
					validBoundaries++;
					resolvedIds.add(id);
					// ID-based requests can return communes elsewhere in Vietnam.
					// Keep only polygons whose real bounding envelope overlaps this route's
					// envelope. PostGIS still decides exact route proximity/applicability.
					if (mode === "COMMUNE_IDS" && !overlapsRouteEnvelope(feature.geometry, bbox)) return [];
					return warningCandidates(warning, feature.geometry, fetchedAt, reference);
				} catch {
					invalidBoundaries++;
					return [];
				}
			});
			if (invalidBoundaries && !validBoundaries)
				throw new Error("Invalid NCHMF administrative geometry");
			if (Date.parse(warnings[0].validUntil) <= Date.now())
				throw new Error("NCHMF snapshot is not current");
			const partial =
				rejected > 0 ||
				invalidBoundaries > 0 ||
				(mode === "COMMUNE_IDS" && warnedIds.some((id) => !resolvedIds.has(id))) ||
				unknownMatched ||
				(matched ?? 0) > collection.features.length;
			if (partial)
				this.logger.warn(
					`NCHMF partial collection: rejectedWarnings=${rejected} invalidBoundaries=${invalidBoundaries} matched=${matched ?? "unknown"} returned=${collection.features.length}`
				);
			this.logger.debug(
				`NCHMF collection: mode=${mode} warnings=${warnings.length} boundaries=${collection.features.length} candidates=${candidates.length} status=${partial ? "PARTIAL" : "LIVE"}`
			);
			return {
				source: {
					...source,
					status: partial ? "PARTIAL" : "LIVE",
					dataTime: warnings[0].dataTime,
					validUntil: warnings[0].validUntil,
				},
				candidates,
			};
		} catch (error) {
			// No stale warning cache is substituted for a failed live request.
			this.logger.warn(
				`NCHMF live collection failed; stage=${stage} reason=${nchmfFailure(error)} elapsedMs=${Date.now() - started}; current external warnings are unavailable`
			);
			return { source, candidates: [] };
		}
	}

	private boundaryKey(): string {
		return boundaryProviderKey(
			providerUrl(this.config.get<string>("ROUTE_SAFETY_NCHMF_BASE_URL") ?? NCHMF.baseUrl),
			providerUrl(
				this.config.get<string>("ROUTE_SAFETY_NCHMF_BOUNDARIES_URL") ?? NCHMF.boundariesUrl
			)
		);
	}

	/** Operator-triggered initial/periodic catalog sync. Never invent or seed geometry. */
	async syncBoundaryCatalog(): Promise<{ synchronized: number; total: number }> {
		if (!this.boundaryCache) throw new Error("NCHMF boundary cache is not configured");
		if (this.config.get<string>("ROUTE_SAFETY_LIVE_ENABLED") === "false")
			throw new Error("NCHMF live collection is disabled");
		const providerKey = this.boundaryKey();
		const base = providerUrl(
			this.config.get<string>("ROUTE_SAFETY_NCHMF_BOUNDARIES_URL") ?? NCHMF.boundariesUrl
		);
		const pageSize = 100;
		const deadline = AbortSignal.timeout(10 * 60 * 1000);
		let total: number | undefined;
		let offset = 0;
		let lastId = 0;
		let synchronized = 0;
		let stage = "WFS_FETCH";
		try {
			while (total === undefined || offset < total) {
				stage = "WFS_FETCH";
				const url = new URL(base);
				for (const [key, value] of Object.entries({
					service: "WFS",
					version: "2.0.0",
					request: "GetFeature",
					typeNames: NCHMF.boundaryLayer,
					outputFormat: "application/json",
					srsName: "CRS:84",
					count: String(pageSize),
					startIndex: String(offset),
					sortBy: "gid A",
				}))
					url.searchParams.set(key, value);
				url.searchParams.delete("bbox");
				url.searchParams.delete("CQL_FILTER");
				const signal = AbortSignal.any([deadline, AbortSignal.timeout(NCHMF.timeoutMs)]);
				const collection = objectRecord(await readProviderJson(url, { signal }, true));
				stage = "CATALOG_VALIDATION";
				this.validateBoundaryCollection(collection);
				const matched = wfsCount(collection.numberMatched);
				if (
					matched === undefined ||
					matched > NCHMF.maxWarningRows ||
					(total !== undefined && matched !== total) ||
					!collection.features.length ||
					collection.features.length > pageSize ||
					offset + collection.features.length > matched
				)
					throw new Error("Incomplete NCHMF boundary catalog");
				total = matched;
				const boundaries = collection.features.map((raw) => {
					const boundary = parseCommuneBoundary(raw);
					if (!boundary || boundary.id <= lastId)
						throw new Error("Invalid or unordered NCHMF catalog identity");
					lastId = boundary.id;
					return boundary;
				});
				stage = "CACHE_WRITE";
				const stored = await this.boundaryCache.store(
					providerKey,
					boundaries,
					new Date(Date.now()).toISOString()
				);
				if (stored !== boundaries.length)
					throw new Error("Not all NCHMF boundary geometries were stored");
				synchronized += stored;
				offset += boundaries.length;
			}
			return { synchronized, total };
		} catch (error) {
			this.logger.warn(
				`NCHMF catalog sync failed; stage=${stage} offset=${offset} synchronized=${synchronized} reason=${nchmfFailure(error)}`
			);
			throw error;
		}
	}

	private validateBoundaryCollection(
		collection: Record<string, unknown>
	): asserts collection is Record<string, unknown> & { features: unknown[] } {
		const matched = wfsCount(collection.numberMatched);
		if (
			collection.type !== "FeatureCollection" ||
			!Array.isArray(collection.features) ||
			collection.features.length > NCHMF.maxBoundaries ||
			(collection.numberMatched !== "unknown" &&
				(matched === undefined || matched < collection.features.length)) ||
			wfsCount(collection.numberReturned) !== collection.features.length
		)
			throw new Error("Invalid NCHMF boundaries");
	}

	private async fetchBoundaries(bbox: number[], ids: number[], signal: AbortSignal) {
		const base = providerUrl(
			this.config.get<string>("ROUTE_SAFETY_NCHMF_BOUNDARIES_URL") ?? NCHMF.boundariesUrl
		);
		const read = async (mode: "BBOX" | "BBOX_URN" | "COMMUNE_IDS") => {
			const url = new URL(base);
			const crs = mode === "BBOX_URN" ? "urn:ogc:def:crs:OGC:1.3:CRS84" : "CRS:84";
			for (const [key, value] of Object.entries({
				service: "WFS",
				version: "2.0.0",
				request: "GetFeature",
				typeNames: NCHMF.boundaryLayer,
				outputFormat: "application/json",
				srsName: crs,
				count: String(NCHMF.maxBoundaries),
			}))
				url.searchParams.set(key, value);
			url.searchParams.delete("bbox");
			url.searchParams.delete("CQL_FILTER");
			if (mode === "COMMUNE_IDS") url.searchParams.set("CQL_FILTER", `gid IN (${ids.join(",")})`);
			else url.searchParams.set("bbox", `${bbox.join(",")},${crs}`);
			const collection = objectRecord(await readProviderJson(url, { signal }, true));
			this.validateBoundaryCollection(collection);
			return { collection, mode };
		};
		try {
			return await read("BBOX");
		} catch (error) {
			if (!isBoundaryBadRequest(error) || signal.aborted) throw error;
			this.logger.warn(`NCHMF WFS fallback: mode=BBOX reason=${nchmfFailure(error)}`);
		}
		try {
			return await read("BBOX_URN");
		} catch (error) {
			// The IDs originate exclusively from validated current official warnings.
			// Keep the fallback bounded; never silently sample only some warning IDs.
			if (
				!isBoundaryBadRequest(error) ||
				signal.aborted ||
				!ids.length ||
				ids.length > 100 ||
				ids.some((id) => !Number.isSafeInteger(id) || id <= 0)
			)
				throw error;
			this.logger.warn(`NCHMF WFS fallback: mode=BBOX_URN reason=${nchmfFailure(error)}`);
		}
		return read("COMMUNE_IDS");
	}

	private async currentWarnings(signal: AbortSignal) {
		// Share only an active network request. The next analysis fetches upstream again.
		if (this.warningsInFlight) return this.warningsInFlight;
		const promise = this.fetchWarnings(signal);
		this.warningsInFlight = promise;
		try {
			return await promise;
		} finally {
			if (this.warningsInFlight === promise) this.warningsInFlight = undefined;
		}
	}

	private async fetchWarnings(signal: AbortSignal) {
		const now = Date.now();
		const baseUrl = providerUrl(
			this.config.get<string>("ROUTE_SAFETY_NCHMF_BASE_URL") ?? NCHMF.baseUrl
		);
		const url = new URL(NCHMF.warningsPath, baseUrl);
		for (let offset = 0; offset <= NCHMF.lookbackHours; offset++) {
			const body = new URLSearchParams({
				sogiodubao: String(NCHMF.forecastHours),
				date: nchmfHour(now - offset * NCHMF.hourMs),
			});
			const snapshot = parseNchmfWarningSnapshot(
				await readProviderJson(url, { method: "POST", body, signal }),
				Date.now()
			);
			const rows = snapshot.warnings;
			if (rows.length) {
				if (rows.some((row) => row.dataTime !== rows[0].dataTime))
					throw new Error("Mixed NCHMF snapshot");
				return snapshot;
			}
		}
		return { warnings: [], rejected: 0 };
	}
}

function wfsCount(value: unknown): number | undefined {
	const count = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
	return typeof count === "number" && Number.isSafeInteger(count) && count >= 0 ? count : undefined;
}

function isBoundaryBadRequest(error: unknown): boolean {
	const e = error as { status?: number; wfsException?: string } | undefined;
	return e?.status === 400 && !e.wfsException?.includes(":UPSTREAM_DB_AUTH");
}

function overlapsRouteEnvelope(geometry: SafetyGeometry, bbox: number[]): boolean {
	if (geometry.type !== "Polygon" && geometry.type !== "MultiPolygon") return false;
	const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
	return polygons.some((polygon) => {
		let west = Number.POSITIVE_INFINITY;
		let east = Number.NEGATIVE_INFINITY;
		let south = Number.POSITIVE_INFINITY;
		let north = Number.NEGATIVE_INFINITY;
		for (const ring of polygon)
			for (const [lon, lat] of ring) {
				west = Math.min(west, lon);
				east = Math.max(east, lon);
				south = Math.min(south, lat);
				north = Math.max(north, lat);
			}
		return west <= bbox[2] && east >= bbox[0] && south <= bbox[3] && north >= bbox[1];
	});
}

export function nchmfFailure(error: unknown): string {
	const e = error as
		| {
				status?: number;
				kind?: string;
				name?: string;
				message?: string;
				wfsException?: string;
				code?: string;
				cause?: { code?: string };
		  }
		| undefined;
	if (e?.name === "TimeoutError" || e?.name === "AbortError") return "TIMEOUT";
	if (
		e?.kind &&
		["HTML", "EMPTY_BODY", "MALFORMED_JSON", "XML", "QUERY_ERROR", "MARKUP"].includes(e.kind)
	)
		return e.kind;
	if (typeof e?.status === "number" && e.status >= 300 && e.status <= 599)
		return `HTTP_${e.status}${e.wfsException ? `:${e.wfsException}` : ""}`;
	if (
		e?.code &&
		[
			"28P01",
			"42P01",
			"3D000",
			"42501",
			"23514",
			"08006",
			"ECONNREFUSED",
			"ENOTFOUND",
			"ETIMEDOUT",
		].includes(e.code)
	)
		return `LOCAL_DB_${e.code}`;
	if (
		e?.cause?.code &&
		[
			"ENOTFOUND",
			"EAI_AGAIN",
			"ECONNRESET",
			"ETIMEDOUT",
			"UND_ERR_CONNECT_TIMEOUT",
			"CERT_HAS_EXPIRED",
			"UNABLE_TO_VERIFY_LEAF_SIGNATURE",
		].includes(e.cause.code)
	)
		return e.cause.code;
	if (
		e?.message &&
		[
			"Invalid NCHMF boundaries",
			"Invalid NCHMF warning list",
			"Invalid NCHMF commune identity",
			"Invalid NCHMF timestamp",
			"Invalid NCHMF issue time or horizon",
			"NCHMF snapshot is not current",
			"Unknown NCHMF severity",
			"Mixed NCHMF snapshot",
			"NCHMF returned mixed snapshots",
			"Invalid NCHMF administrative geometry",
			"NCHMF response exceeds limit",
			"Invalid NCHMF record",
			"Incomplete NCHMF boundary catalog",
			"Invalid or unordered NCHMF catalog identity",
			"Not all NCHMF boundary geometries were stored",
			"NCHMF boundary cache is not configured",
			"NCHMF live collection is disabled",
		].includes(e.message)
	)
		return e.message;
	return "NETWORK_OR_SCHEMA_ERROR";
}
