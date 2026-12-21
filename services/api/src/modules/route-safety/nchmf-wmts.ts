import { Injectable, Logger } from "@nestjs/common";
// biome-ignore lint/style/useImportType: Nest injection metadata
import { ConfigService } from "@nestjs/config";
// biome-ignore lint/style/useImportType: Nest injection metadata
import { DataSource } from "typeorm";
import { type CommuneBoundary, parseCommuneBoundary } from "./nchmf-boundary-cache.service";
import { providerUrl } from "./nchmf-http";
import { NCHMF } from "./nchmf-safety.policy";
import { nchmfCommuneId } from "./nchmf-warning";

export const NCHMF_WMTS_URL = "https://geosllq.vndss.com/geoserversllq/gwc/service/wmts";
const ZOOM = 10; // Matrix observed on NCHMF's public map; never assume higher zoom availability.
const MAX_TILES = 16;
const MAX_TILE_BYTES = 2 * 1024 * 1024;
const MAX_FRAGMENTS = 1000;
const FORMAT = "application/vnd.mapbox-vector-tile";
export interface NchmfTile {
	x: number;
	y: number;
	z: number;
}
export type NchmfTileFragment = CommuneBoundary & { bbox: number[] };
type Fragment = NchmfTileFragment;
export interface NchmfWmtsResult {
	boundaries: CommuneBoundary[];
	complete: boolean;
}

type TileResult = { fragments: Fragment[]; complete: boolean };
const incomplete = (): NchmfWmtsResult => ({ boundaries: [], complete: false });

const latitude = (row: number, n: number) =>
	(Math.atan(Math.sinh(Math.PI * (1 - (2 * row) / n))) * 180) / Math.PI;

export function tileEnvelope(tile: NchmfTile): number[] {
	const n = 2 ** tile.z;
	return [
		(tile.x / n) * 360 - 180,
		latitude(tile.y + 1, n),
		((tile.x + 1) / n) * 360 - 180,
		latitude(tile.y, n),
	];
}

export function routeTiles(bbox: number[]): NchmfTile[] {
	const [west, south, east, north] = bbox;
	if (
		bbox.length !== 4 ||
		!bbox.every(Number.isFinite) ||
		west < -180 ||
		east > 180 ||
		west > east ||
		south < -85.05112878 ||
		north > 85.05112878 ||
		south > north
	)
		return [];
	const n = 2 ** ZOOM;
	const clamp = (v: number) => Math.max(0, Math.min(n - 1, Math.floor(v)));
	const x = (lon: number) => clamp(((lon + 180) / 360) * n);
	const y = (lat: number) =>
		clamp(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n);
	const minX = x(west);
	const maxX = x(east);
	const minY = y(north);
	const maxY = y(south);
	if ((maxX - minX + 1) * (maxY - minY + 1) > MAX_TILES) return [];
	const tiles: NchmfTile[] = [];
	for (let col = minX; col <= maxX; col++)
		for (let row = minY; row <= maxY; row++) tiles.push({ x: col, y: row, z: ZOOM });
	return tiles;
}

export function nchmfTileUrl(base: string, tile: NchmfTile): URL {
	const url = providerUrl(base);
	for (const [key, value] of Object.entries({
		REQUEST: "GetTile",
		SERVICE: "WMTS",
		VERSION: "1.0.0",
		LAYER: NCHMF.boundaryLayer,
		STYLE: "",
		TILEMATRIX: `EPSG:900913:${tile.z}`,
		TILEMATRIXSET: "EPSG:900913",
		FORMAT,
		TILECOL: String(tile.x),
		TILEROW: String(tile.y),
	}))
		url.searchParams.set(key, value);
	return url;
}

// Use the maintained MVT decoder already present in the monorepo's lockfile.
// Native dynamic import preserves compatibility with the Nest CommonJS runtime.
export async function decodeNchmfTile(
	bytes: Uint8Array,
	tile: NchmfTile,
	warnedIds: ReadonlySet<number>
): Promise<TileResult> {
	const [{ VectorTile }, { PbfReader }] = await Promise.all([
		import("@mapbox/vector-tile"),
		import("pbf"),
	]);
	const decoded = new VectorTile(new PbfReader(bytes));
	return extractNchmfTileCoverage(decoded.layers, tile, warnedIds);
}

type TileFeature = {
	type: number;
	properties: Record<string, unknown>;
	toGeoJSON(x: number, y: number, z: number): unknown;
};
type TileLayer = { length: number; feature(index: number): TileFeature };
export function extractNchmfTile(
	layers: Record<string, TileLayer>,
	tile: NchmfTile,
	warnedIds: ReadonlySet<number>
): Fragment[] {
	return extractNchmfTileCoverage(layers, tile, warnedIds).fragments;
}

export function extractNchmfTileCoverage(
	layers: Record<string, TileLayer>,
	tile: NchmfTile,
	warnedIds: ReadonlySet<number>
): TileResult {
	const layer = layers[NCHMF.boundaryLayer] ?? layers.bgmap_commune;
	if (!layer) throw new Error("WMTS_BOUNDARY_LAYER_MISSING");
	if (layer.length > 10000) throw new Error("WMTS_FEATURE_LIMIT");
	const fragments: Fragment[] = [];
	let identified = 0;
	let complete = true;
	for (let index = 0; index < layer.length; index++) {
		const feature = layer.feature(index);
		if (feature.type !== 3) continue;
		const id = nchmfCommuneId(feature.properties.gid);
		if (!id) {
			complete = false;
			continue;
		}
		identified++;
		if (!warnedIds.has(id)) continue;
		const boundary = parseCommuneBoundary(feature.toGeoJSON(tile.x, tile.y, tile.z));
		if (boundary && boundary.id === id) fragments.push({ ...boundary, bbox: tileEnvelope(tile) });
		else complete = false;
	}
	if (layer.length && !identified) throw new Error("WMTS_GID_MISSING");
	return { fragments, complete };
}

export async function readNchmfTile(url: URL, signal: AbortSignal): Promise<Uint8Array> {
	const response = await fetch(url, {
		signal,
		redirect: "error",
		cache: "no-store",
		headers: { Accept: FORMAT },
	});
	if (
		!response.ok ||
		response.headers.get("content-type")?.split(";")[0].trim() !== FORMAT ||
		!response.body
	) {
		await response.body?.cancel().catch(() => undefined);
		throw new Error(`WMTS_HTTP_${response.status}`);
	}
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			size += value.length;
			if (size > MAX_TILE_BYTES) throw new Error("WMTS_BYTE_LIMIT");
			chunks.push(value);
		}
	} finally {
		await reader.cancel().catch(() => undefined);
	}
	return Buffer.concat(chunks);
}

// Real tile fragments may overlap in buffer regions. Clip to the tile itself,
// reject invalid inputs, then union by exact old commune gid, never fill gaps.
// Do not write the result to the complete-boundary cache.
export async function mergeNchmfTileFragments(
	db: DataSource,
	fragments: Fragment[]
): Promise<CommuneBoundary[]> {
	return (await mergeNchmfTileCoverage(db, fragments)).boundaries;
}

export async function mergeNchmfTileCoverage(
	db: DataSource,
	fragments: Fragment[]
): Promise<NchmfWmtsResult> {
	if (!fragments.length) return { boundaries: [], complete: true };
	if (fragments.length > MAX_FRAGMENTS) return incomplete();
	const payload = JSON.stringify(fragments);
	if (Buffer.byteLength(payload) > NCHMF.maxResponseBytes) return incomplete();
	const [row]: Array<{ boundaries: Array<{ id: unknown; geometry: unknown }>; complete: boolean }> =
		await db.query(
			`WITH input AS (
	 SELECT id, ST_SetSRID(ST_GeomFromGeoJSON(geometry::text),4326) AS geom, bbox
	 FROM jsonb_to_recordset($1::jsonb) AS x(id bigint,geometry jsonb,bbox jsonb)
	), valid AS MATERIALIZED (SELECT * FROM input WHERE ST_IsValid(geom) AND NOT ST_IsEmpty(geom)),
	 clipped AS (SELECT id,ST_CollectionExtract(ST_Intersection(geom,ST_MakeEnvelope((bbox->>0)::float8,(bbox->>1)::float8,(bbox->>2)::float8,(bbox->>3)::float8,4326)),3) AS geom FROM valid),
	 merged AS (SELECT id, ST_UnaryUnion(ST_Collect(geom)) AS geom FROM clipped WHERE NOT ST_IsEmpty(geom) GROUP BY id)
	 SELECT COALESCE((SELECT jsonb_agg(jsonb_build_object('id',id,'geometry',ST_AsGeoJSON(geom,9)::jsonb)) FROM merged WHERE ST_IsValid(geom) AND NOT ST_IsEmpty(geom)),'[]'::jsonb) AS boundaries,
	 (SELECT count(*) FROM input)=(SELECT count(*) FROM valid)
	 AND NOT EXISTS(SELECT 1 FROM merged WHERE NOT ST_IsValid(geom) OR ST_IsEmpty(geom)) AS complete`,
			[payload]
		);
	if (!row || !Array.isArray(row.boundaries)) return incomplete();
	const boundaries = row.boundaries.flatMap((item) => {
		const b = parseCommuneBoundary({ properties: { gid: item.id }, geometry: item.geometry });
		return b ? [b] : [];
	});
	return {
		boundaries,
		complete: row.complete === true && boundaries.length === row.boundaries.length,
	};
}

@Injectable()
export class NchmfWmtsService {
	private readonly logger = new Logger(NchmfWmtsService.name);
	constructor(
		private readonly config: ConfigService,
		private readonly db: DataSource
	) {}
	async collect(bbox: number[], ids: number[], signal: AbortSignal): Promise<NchmfWmtsResult> {
		if (!ids.length || this.config.get<string>("ROUTE_SAFETY_NCHMF_WMTS_ENABLED") === "false")
			return incomplete();
		// Avoid combining a custom warning/WFS namespace with the default tile dataset.
		const configuredUrl =
			this.config.get<string>("ROUTE_SAFETY_NCHMF_WMTS_URL")?.trim() || undefined;
		if (
			!configuredUrl &&
			(providerUrl(this.config.get<string>("ROUTE_SAFETY_NCHMF_BASE_URL") ?? NCHMF.baseUrl).href !==
				providerUrl(NCHMF.baseUrl).href ||
				providerUrl(
					this.config.get<string>("ROUTE_SAFETY_NCHMF_BOUNDARIES_URL") ?? NCHMF.boundariesUrl
				).href !== providerUrl(NCHMF.boundariesUrl).href)
		)
			return incomplete();
		const tiles = routeTiles(bbox);
		if (!tiles.length) return incomplete();
		const warnedIds = new Set(ids);
		const fragments: Fragment[] = [];
		let failed = 0;
		let completed = 0;
		let incompleteTiles = 0;
		for (let i = 0; i < tiles.length && !signal.aborted; i += 4) {
			const batch = await Promise.allSettled(
				tiles
					.slice(i, i + 4)
					.map(async (tile) =>
						decodeNchmfTile(
							await readNchmfTile(nchmfTileUrl(configuredUrl ?? NCHMF_WMTS_URL, tile), signal),
							tile,
							warnedIds
						)
					)
			);
			for (const result of batch) {
				if (result.status === "fulfilled") {
					completed++;
					if (!result.value.complete) incompleteTiles++;
					fragments.push(...result.value.fragments);
				} else {
					failed++;
					const reason =
						result.reason instanceof Error && /^WMTS_[A-Z0-9_]+$/.test(result.reason.message)
							? result.reason.message
							: "WMTS_NETWORK_OR_DECODE";
					this.logger.debug(`NCHMF WMTS tile failed reason=${reason}`);
				}
			}
			if (fragments.length > MAX_FRAGMENTS) return incomplete();
		}
		const merged = await mergeNchmfTileCoverage(this.db, fragments);
		const boundaries = merged.boundaries.filter((b) => warnedIds.has(b.id));
		const complete =
			completed === tiles.length &&
			incompleteTiles === 0 &&
			merged.complete &&
			boundaries.length === merged.boundaries.length;
		this.logger.debug(
			`NCHMF WMTS tiles=${tiles.length} completed=${completed} failed=${failed} incompleteTiles=${incompleteTiles} matchedFragments=${fragments.length} communes=${boundaries.length} complete=${complete}`
		);
		return { boundaries, complete };
	}
}
