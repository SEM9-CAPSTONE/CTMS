import { createHash } from "node:crypto";
import { Inject, Optional } from "@nestjs/common";
import {
	ForbiddenException,
	Injectable,
	NotFoundException,
	UnprocessableEntityException,
} from "@nestjs/common";
// biome-ignore lint/style/useImportType: Nest injection metadata
import { ConfigService } from "@nestjs/config";
import { surveyMatch } from "../trekking-routes/survey-catalog";
import { graph, matchNetwork, sharedTrailNetwork } from "../trekking-routes/trail-network";
import { isCanonicalLineStringCoordinates } from "../trekking-routes/validators/line-string.validator";
import type { AnalyzeRouteDto } from "./dto/analyze-route.dto";
import type { VerifiedZonesQueryDto } from "./dto/verified-zones-query.dto";
import { assess, digest } from "./eligibility";
import { discoveryEnabled, unavailableIncident } from "./incident-discovery";
import { SAFETY_PROVIDERS, type SafetyProvider } from "./live-safety.types";
// biome-ignore lint/style/useImportType: Nest injection metadata
import { NchmfSafetyService } from "./nchmf-safety.service";
// biome-ignore lint/style/useImportType: Nest injection metadata
import { OsmWaterService } from "./osm-water.service";
import { ROUTE_DURATION } from "./route-duration.policy";
import {
	SAFETY_DEFAULT_CURRENT_AGE_MINUTES,
	SAFETY_DEFAULT_INCIDENT_AGE_MINUTES,
	SAFETY_FEATURE_LIMIT,
	SAFETY_ROUTE_VERTEX_LIMIT,
	SEVERITY_ORDER,
	configuredNumber,
	routeSafetyProximity,
	safetyLifecycle,
} from "./route-safety.policy";
// biome-ignore lint/style/useImportType: Nest injection metadata
import { RouteSafetyRepository } from "./route-safety.repository";
import type {
	RouteSafetyResult,
	SafetyCandidate,
	SafetyFeature,
	SafetySeverity,
	VerifiedZoneCollection,
} from "./route-safety.types";
import { TerrainCacheService } from "./terrain-cache.service";
// biome-ignore lint/style/useImportType: Nest injection metadata
import { VndmsSafetyService } from "./vndms-safety.service";

@Injectable()
export class RouteSafetyService {
	constructor(
		private readonly repository: RouteSafetyRepository,
		private readonly config: ConfigService,
		private readonly liveSafety: NchmfSafetyService,
		private readonly events: VndmsSafetyService,
		private readonly water: OsmWaterService,
		@Optional() @Inject(TerrainCacheService) private readonly terrainCache?: TerrainCacheService
	) {}

	async analyze(hostId: string, dto: AnalyzeRouteDto): Promise<RouteSafetyResult> {
		if (dto.routeId) {
			const owner = await this.repository.findOwner(dto.routeId);
			if (!owner) throw new NotFoundException("Trekking route not found");
			if (owner !== hostId)
				throw new ForbiddenException("Only the owning Host can analyze this route");
		}
		return this.analyzeGeometry(hostId, dto);
	}

	async analyzeForReview(routeId: string, source?: SafetyProvider): Promise<RouteSafetyResult> {
		const route = await this.repository.findRouteForReview(routeId);
		if (!route) throw new NotFoundException("Trekking route not found");
		return this.analyzeGeometry(route.hostId, { routeId, geometry: route.geometry, source }, true);
	}

	private async analyzeGeometry(
		hostId: string,
		dto: AnalyzeRouteDto,
		review = false
	): Promise<RouteSafetyResult> {
		if (
			dto.geometry?.type !== "LineString" ||
			!isCanonicalLineStringCoordinates(dto.geometry.coordinates) ||
			dto.geometry.coordinates.length > SAFETY_ROUTE_VERTEX_LIMIT ||
			new Set(dto.geometry.coordinates.map((position) => position.join(","))).size < 2
		) {
			throw new UnprocessableEntityException(
				"A non-zero LineString with at most 10000 WGS84 positions is required"
			);
		}
		const proximity = routeSafetyProximity(
			this.config.get<string>("ROUTE_SAFETY_PROXIMITY_METERS")
		);
		const snapshots = await Promise.all(
			SAFETY_PROVIDERS.filter((source) => !dto.source || source === dto.source).map((source) => {
				switch (source) {
					case "NCHMF":
						return this.liveSafety.collect(dto.geometry);
					case "VNDMS":
						return this.events.collect();
					case "OSM":
						return this.water.collect(dto.geometry, proximity);
				}
			})
		);
		const now = new Date();
		const spatialCandidates = await this.repository.candidates(
			hostId,
			dto.routeId,
			dto.geometry,
			proximity,
			snapshots.flatMap((snapshot) => snapshot.candidates),
			true,
			review
		);
		const candidates = spatialCandidates.filter(
			(candidate) =>
				candidate.sourceType !== "RESOURCE" ||
				(!["Polygon", "MultiPolygon"].includes(candidate.geometry.type) &&
					!["water_water", "water_surface", "water_lake", "water_reservoir"].includes(
						candidate.hazardType
					))
		);
		const features = candidates
			.slice(0, SAFETY_FEATURE_LIMIT)
			.map((candidate) => this.toFeature(candidate, now));
		const active = features.filter(
			(feature) =>
				feature.properties.lifecycleStatus === "ACTIVE" &&
				feature.properties.sourceType !== "RESOURCE"
		);
		const fieldIncidents = await this.repository
			.fieldIncidents?.(hostId, dto.routeId, dto.geometry, proximity, review)
			.catch(() => undefined);
		const nearbyFieldAdvisories = (fieldIncidents ?? []).filter(
			(field) =>
				field.verificationStatus === "FIELD_OBSERVATION" &&
				field.lifecycleStatus === "ACTIVE" &&
				field.applicability === "POTENTIAL_APPLICABILITY"
		);
		const riskLevel = [
			...active.map((feature) => feature.properties.severity),
			...nearbyFieldAdvisories.map((field) => field.severity),
		].reduce<SafetySeverity>(
			(level, severity) => (SEVERITY_ORDER[severity] > SEVERITY_ORDER[level] ? severity : level),
			"UNKNOWN"
		);
		const version = createHash("sha256")
			.update(JSON.stringify({ features, fieldIncidents: fieldIncidents ?? null }))
			.digest("hex")
			.slice(0, 24);
		const evidence = dto.routeId
			? ((await this.repository.evidence?.(
					dto.routeId,
					hostId,
					digest(dto.geometry.coordinates)
				)) ?? [])
			: [];
		if (
			process.env.ROUTE_OSM_REUSE_POLICY?.trim() &&
			(!dto.source || dto.source === "OSM") &&
			!evidence.some(
				(e) =>
					e.kind === "NETWORK" &&
					e.verified &&
					e.validFrom <= now.getTime() &&
					e.validUntil > now.getTime()
			)
		) {
			const coords = dto.geometry.coordinates;
			const center = coords[Math.floor(coords.length / 2)];
			try {
				const elements = await sharedTrailNetwork.read(center);
				const ways = matchNetwork(graph(elements, "", center), dto.geometry);
				if (ways && elements.stamp <= now.getTime())
					evidence.push({
						kind: "NETWORK",
						verified: true,
						geometryHash: digest(coords),
						ref: `OSM ways ${ways.join(",")}`,
						revision: digest([ways, elements.stamp]),
						validFrom: elements.stamp,
						validUntil: elements.stamp + 86400000,
						first: 1,
						last: coords.length - 1,
					});
			} catch {
				/* The absence of matching evidence retains NO_TRACE. */
			}
		}
		if (!dto.routeId && process.env.ROUTE_SURVEY_CATALOG) {
			try {
				const match = await surveyMatch(dto.geometry);
				if (match) evidence.push(match.evidence);
			} catch {
				/* no trusted survey evidence */
			}
		}
		const terrain = await this.terrainCache?.get(
			["terrain", ROUTE_DURATION.modelVersion, hostId, digest(dto.geometry.coordinates)].join(":")
		);
		const declared = dto.routeId
			? await this.repository.declaration?.(dto.routeId, hostId, dto.geometry)
			: undefined;
		const accessDecisions = (await this.repository.access?.(dto.geometry)) ?? [];
		const commercial = (await this.repository.commercial?.(dto.geometry)) ?? [];
		const spatialIncidents = await this.repository
			.spatialIncidents?.(dto.geometry)
			.catch(() => undefined);
		const incident = discoveryEnabled()
			? ((dto.routeId
					? await this.repository.incident?.(dto.routeId).catch(() => undefined)
					: undefined) ?? unavailableIncident("LOCATION_UNCONFIRMED"))
			: undefined;
		return {
			liveSource: snapshots.find((snapshot) => snapshot.source.source === "NCHMF")?.source,
			sources: snapshots.map((snapshot) => snapshot.source),
			riskLevel,
			accessDecisions,
			spatialIncidents,
			fieldIncidents,
			incident,
			eligibility: assess(
				dto.geometry,
				hostId,
				accessDecisions,
				spatialCandidates,
				snapshots.map((s) => s.source),
				evidence.length > 500 ? [] : evidence,
				now.getTime(),
				now.getTime(),
				terrain,
				declared,
				incident,
				commercial,
				fieldIncidents
			),
			summary: {
				activeWarnings: active.filter(
					(feature) => feature.properties.sourceType === "OFFICIAL_CURRENT"
				).length,
				nearbyIncidents:
					active.filter((feature) => feature.properties.sourceType === "FIELD_OBSERVATION").length +
					nearbyFieldAdvisories.reduce(
						(total, field) => total + (field.fieldObservationCount ?? 0),
						0
					),
				hostDefinedDangerZones: active.filter(
					(feature) => feature.properties.sourceType === "HOST_DEFINED"
				).length,
				historicalFeatures: features.filter(
					(feature) => feature.properties.lifecycleStatus === "HISTORICAL"
				).length,
			},
			features: { type: "FeatureCollection", features },
			analyzedAt: now.toISOString(),
			dataVersion: version,
			truncated: candidates.length > SAFETY_FEATURE_LIMIT,
			coverage: "PARTIAL",
			proximityMeters: proximity,
		};
	}

	async verifiedZones(bounds: VerifiedZonesQueryDto): Promise<VerifiedZoneCollection> {
		if (bounds.west >= bounds.east || bounds.south >= bounds.north) {
			throw new UnprocessableEntityException({ code: "INVALID_MAP_BOUNDS" });
		}
		const candidates = await this.repository.verifiedZones(bounds);
		const now = new Date();
		return {
			type: "FeatureCollection",
			features: candidates
				.slice(0, SAFETY_FEATURE_LIMIT)
				.map((candidate) => this.toFeature(candidate, now)),
			generatedAt: now.toISOString(),
			truncated: candidates.length > SAFETY_FEATURE_LIMIT,
		};
	}

	private toFeature(candidate: SafetyCandidate, now: Date): SafetyFeature {
		const { id, geometry, ...properties } = candidate;
		for (const key of [
			"observedAt",
			"issuedAt",
			"fetchedAt",
			"validFrom",
			"validUntil",
			"updatedAt",
		] as const) {
			const value = properties[key];
			if (value) properties[key] = new Date(value).toISOString();
		}
		const fieldObservation = candidate.sourceType === "FIELD_OBSERVATION";
		const fallback = fieldObservation
			? SAFETY_DEFAULT_INCIDENT_AGE_MINUTES
			: SAFETY_DEFAULT_CURRENT_AGE_MINUTES;
		const setting = fieldObservation
			? "ROUTE_SAFETY_INCIDENT_AGE_MINUTES"
			: "ROUTE_SAFETY_CURRENT_AGE_MINUTES";
		properties.lifecycleStatus = safetyLifecycle(
			{ ...candidate, ...properties },
			now,
			configuredNumber(this.config.get<string>(setting), fallback, 1, 525600)
		);
		return { type: "Feature", id, geometry, properties };
	}
}
