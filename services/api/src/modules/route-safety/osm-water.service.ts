import { Injectable, Logger } from "@nestjs/common";
// biome-ignore lint/style/useImportType: Nest injection metadata
import { ConfigService } from "@nestjs/config";
import type { GeoLineString } from "../trekking-routes/entities/trekking-route.entity";
import type { LiveSafetySnapshot } from "./live-safety.types";
import { objectRecord } from "./nchmf-http";
import { osmWater } from "./osm-water";
import { waterData } from "./osm-water-query";
import { ROUTE_CONTEXT, routeEnvelope, sourceStatus } from "./route-context.policy";
import { configuredNumber } from "./route-safety.policy";

export function waterFailure(error: unknown): string {
	if (error instanceof AggregateError)
		return (error.message === "OVERPASS_PAIR" ? ["primary", "fallback"] : ["map", "overpass"])
			.map((name, i) => `${name}=${waterFailure(error.errors[i])}`)
			.join(" ");
	if (!(error instanceof Error || error instanceof DOMException)) return "UNKNOWN";
	const status = (error as { status?: number }).status;
	const kind = (error as { kind?: string }).kind;
	if (
		kind &&
		["EMPTY_BODY", "MARKUP", "MALFORMED_JSON", "QUERY_ERROR", "HTML", "XML"].includes(kind)
	)
		return `HTTP_${status}_${kind}`;
	if (
		["OVERPASS_SCHEMA", "OVERPASS_TIMEOUT", "OVERPASS_MEMORY", "OVERPASS_REMARK"].includes(
			error.message
		)
	)
		return error.message;
	if (error.message === "Invalid NCHMF record") return "INVALID_OBJECT";
	if (status === 429) return "RATE_LIMITED_429";
	if (status && status >= 300 && status <= 599) return `HTTP_${status}`;
	const code = (error.cause as { code?: string })?.code;
	if (
		code &&
		[
			"ENOTFOUND",
			"EAI_AGAIN",
			"ECONNRESET",
			"ECONNREFUSED",
			"ETIMEDOUT",
			"UND_ERR_CONNECT_TIMEOUT",
		].includes(code)
	)
		return code;
	if (error.name === "TimeoutError") return "TIMEOUT";
	if (error.name === "AbortError") return "ABORTED";
	if (error.message.includes("exceeds limit")) return "RESPONSE_TOO_LARGE";
	if (error.message.startsWith("Provider URL")) return "INVALID_CONFIG";
	if (error instanceof SyntaxError || /^(Invalid|Incomplete)/.test(error.message))
		return "INVALID_RESPONSE";
	return "UNKNOWN";
}

@Injectable()
export class OsmWaterService {
	private readonly requests = new Map<
		string,
		{ until: number; task: Promise<LiveSafetySnapshot> }
	>();
	private readonly logger = new Logger(OsmWaterService.name);
	constructor(private readonly config: ConfigService) {}

	async collect(geometry: GeoLineString, proximity: number): Promise<LiveSafetySnapshot> {
		const source = sourceStatus("OSM");
		const started = Date.now();
		if (this.config.get<string>("ROUTE_SAFETY_WATER_ENABLED") === "false") {
			return { source: { ...source, status: "DISABLED" }, candidates: [] };
		}
		const [west, south, east, north] = routeEnvelope(geometry, proximity);
		if (
			east - west > ROUTE_CONTEXT.maxWaterEnvelopeDegrees ||
			north - south > ROUTE_CONTEXT.maxWaterEnvelopeDegrees
		) {
			return { source: { ...source, status: "PARTIAL" }, candidates: [] };
		}
		const envelope = [west, south, east, north];
		const key = envelope.join(",");
		const now = Date.now();
		for (const [id, entry] of this.requests) if (entry.until <= now) this.requests.delete(id);
		const existing = this.requests.get(key);
		if (existing) return existing.task;
		let cooldown = false;
		const task = this.load(envelope, source, started, () => {
			cooldown = true;
		});
		if (this.requests.size < 64) {
			const entry = { task, until: Number.POSITIVE_INFINITY };
			this.requests.set(key, entry);
			void task.then(
				(result) => {
					if (cooldown && result.source.status === "UNAVAILABLE") entry.until = Date.now() + 30000;
					else if (result.source.status === "LIVE" || result.source.status === "EMPTY")
						entry.until = Date.now() + 120000;
					else this.requests.delete(key);
				},
				() => this.requests.delete(key)
			);
		}
		return task;
	}

	private async load(
		envelope: number[],
		source: LiveSafetySnapshot["source"],
		started: number,
		onGatewayFailure: () => void
	): Promise<LiveSafetySnapshot> {
		try {
			const signal = AbortSignal.timeout(
				configuredNumber(
					this.config.get<string>("ROUTE_SAFETY_CONTEXT_TIMEOUT_MS"),
					ROUTE_CONTEXT.timeoutMs,
					1000,
					30000
				)
			);
			const response = await waterData(this.config, envelope, signal);
			if (!Array.isArray(response.elements)) throw new Error("Invalid Overpass response");
			let partial =
				Boolean(response.remark) || response.elements.length > ROUTE_CONTEXT.maxWaterRecords;
			const candidates = [];
			for (const element of response.elements.slice(0, ROUTE_CONTEXT.maxWaterRecords)) {
				try {
					const resource = osmWater(element, source.checkedAt);
					if (resource) candidates.push(resource);
					else partial = true;
				} catch {
					partial = true;
				}
			}
			const validMetadata =
				response.osm3s && typeof response.osm3s === "object" && !Array.isArray(response.osm3s);
			if (response.osm3s !== undefined && !validMetadata) partial = true;
			const metadata = validMetadata ? objectRecord(response.osm3s) : {};
			const timestamp = metadata.timestamp_osm_base;
			return {
				source: {
					...source,
					status: partial ? "PARTIAL" : candidates.length ? "LIVE" : "EMPTY",
					dataTime:
						typeof timestamp === "string" && Number.isFinite(Date.parse(timestamp))
							? new Date(timestamp).toISOString()
							: null,
				},
				candidates,
			};
		} catch (error) {
			const reason = waterFailure(error);
			if (/HTTP_50[234]\b/.test(reason)) onGatewayFailure();
			this.logger.warn(`OSM water unavailable reason=${reason} ms=${Date.now() - started}`);
			return { source, candidates: [] };
		}
	}
}
