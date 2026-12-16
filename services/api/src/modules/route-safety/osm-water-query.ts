import { setTimeout as delay } from "node:timers/promises";
import type { ConfigService } from "@nestjs/config";
import { objectRecord, providerUrl, readProviderJson } from "./nchmf-http";
import { readMapWaterData } from "./osm-map-query";
import { ROUTE_CONTEXT } from "./route-context.policy";

const PROVIDER_HEADERS = {
	"User-Agent": "CTMS/0.1 (trekking route safety; nearby water mapping)",
	Accept: "application/json",
};

export async function waterData(
	config: ConfigService,
	envelope: number[],
	signal: AbortSignal
): Promise<Record<string, unknown>> {
	const [west, south, east, north] = envelope;
	const bbox = `(${south},${west},${north},${east})`;
	const selectors = [
		'node["natural"="spring"]',
		'node["amenity"~"^(drinking_water|water_point)$"]',
		'node["man_made"="water_well"]',
		'way["waterway"~"^(stream|river)$"]',
	];
	const url = providerUrl(
		config.get<string>("ROUTE_SAFETY_OVERPASS_URL") ?? ROUTE_CONTEXT.overpassUrl
	);
	const data = `[out:json][timeout:5];(${selectors.map((s) => `${s}${bbox};`).join("")});out meta geom ${ROUTE_CONTEXT.maxWaterRecords + 1};`;
	url.searchParams.set("data", data);
	const small = (east - west) * (north - south) <= ROUTE_CONTEXT.maxMapEnvelopeArea;
	const init: RequestInit = { headers: PROVIDER_HEADERS };
	if (!small) {
		init.method = "POST";
		init.body = new URLSearchParams({ data });
		url.searchParams.delete("data");
	}
	const overpass = async (requestSignal: AbortSignal) => {
		let raw: unknown;
		try {
			raw = await readProviderJson(url, { ...init, signal: requestSignal });
		} catch (error) {
			const backup = config.get<string>("ROUTE_SAFETY_OVERPASS_FALLBACK_URL")?.trim();
			const failure = error as { kind?: string; status?: number };
			if (
				!backup ||
				requestSignal.aborted ||
				(failure?.kind !== "HTML" && ![502, 503, 504].includes(failure?.status ?? 0))
			)
				throw error;
			const target = providerUrl(backup);
			if (target.origin === url.origin) throw error;
			// Only forward the spatial query, never the primary server's URL parameters.
			raw = await readProviderJson(target, {
				method: "POST",
				headers: PROVIDER_HEADERS,
				body: new URLSearchParams({
					data,
				}),
				signal: requestSignal,
			}).catch((secondary) => {
				throw new AggregateError([error, secondary], "OVERPASS_PAIR");
			});
		}
		const response = objectRecord(raw);
		if (!Array.isArray(response.elements)) throw new Error("OVERPASS_SCHEMA");
		if (response.remark && response.elements.length === 0) {
			const remark = String(response.remark);
			if (/timed out|timeout/i.test(remark)) throw new Error("OVERPASS_TIMEOUT");
			if (/out of memory/i.test(remark)) throw new Error("OVERPASS_MEMORY");
			throw new Error("OVERPASS_REMARK");
		}
		return response;
	};
	if (small) {
		const controller = new AbortController();
		const requestSignal = AbortSignal.any([signal, controller.signal]);
		try {
			const mapUrl = providerUrl(
				config.get<string>("ROUTE_SAFETY_OSM_MAP_URL") ?? ROUTE_CONTEXT.osmMapUrl
			);
			// Avoid waiting for a slow primary server before trying the second public reader.
			// Fast map responses cancel the delayed request before it starts; the first success cancels its peer.
			return await Promise.any([
				readMapWaterData(
					mapUrl,
					envelope,
					AbortSignal.any([requestSignal, AbortSignal.timeout(ROUTE_CONTEXT.overpassTimeoutMs)]),
					PROVIDER_HEADERS
				),
				delay(ROUTE_CONTEXT.waterHedgeDelayMs, undefined, { signal: requestSignal }).then(() =>
					overpass(requestSignal)
				),
			]);
		} finally {
			controller.abort();
		}
	}
	return overpass(signal);
}
