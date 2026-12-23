import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { roadReferenceMatches } from "../route-safety/road-reference-name";
import type { Element } from "./trail-network";

type Tags = Record<string, string>;
type Vertex = [number, number, number, Tags | null];
type Way = [number, Tags, Vertex[]];

export function roadIndexDirectory() {
	return (
		process.env.ROUTE_OSM_ROAD_INDEX?.trim() ??
		(process.env.NODE_ENV === "production" || process.env.NODE_ENV === "test"
			? undefined
			: resolve(__dirname, "../../../../../artifacts/osm-offline/road-index"))
	);
}

/** Read only road-reference geometry. Never expose this subset as a walking
 * network or as evidence about access, hazards or passability. */
export async function indexedRoads(
	directory: string,
	bounds: number[],
	roads: string[],
	approaches: string[],
	maxAgeMs = 86400000
) {
	const manifest = join(directory, "manifest.json");
	if ((await stat(manifest)).size > 1024 * 1024) return;
	const { version, folder, timestamp, tiles } = JSON.parse(await readFile(manifest, "utf8"));
	const stamp = Date.parse(timestamp);
	if (
		version !== 1 ||
		!/^roads-[a-z0-9_-]+$/.test(folder) ||
		!Number.isFinite(stamp) ||
		stamp > Date.now() ||
		Date.now() - stamp >= maxAgeMs
	)
		return;
	const loaded = new Set<string>();
	const ways = new Map<number, Way>();
	let remaining = 16 * 1024 * 1024;
	const load = async (tile: string) => {
		if (loaded.has(tile) || !Object.hasOwn(tiles, tile)) return;
		loaded.add(tile);
		const file = join(directory, folder, tile);
		if (loaded.size > 64 || (await stat(file)).size > remaining) throw Error("INCOMPLETE");
		const data = await readFile(file);
		remaining -= data.length;
		if (createHash("sha256").update(data).digest("hex") !== tiles[tile]) throw Error("INCOMPLETE");
		for (const row of data.toString("utf8").split("\n")) {
			if (!row) continue;
			const way: Way = JSON.parse(row);
			ways.set(way[0], way);
		}
	};
	const [west, south, east, north] = bounds;
	for (let x = Math.floor(west * 10); x <= Math.floor(east * 10); x++) {
		for (let y = Math.floor(south * 10); y <= Math.floor(north * 10); y++) await load(`${x}_${y}`);
	}
	const names = [...roads, ...approaches];
	const named = [...ways.values()].filter(
		([, tags, vertices]) =>
			tags.area !== "yes" &&
			names.some((name) => roadReferenceMatches(tags, name)) &&
			vertices.some(([, x, y]) => x >= west && x <= east && y >= south && y <= north)
	);
	if (
		!roads.every((road) =>
			named.some(
				([, tags]) =>
					roadReferenceMatches(tags, road) ||
					approaches.some(
						(name) =>
							road.toLowerCase() === `đường lên đỉnh ${name}`.toLowerCase() &&
							roadReferenceMatches(tags, name)
					)
			)
		)
	)
		return;

	// The junction may be outside the itinerary window. Load the tiles of both
	// endpoints before checking adjacent ways, never infer a link by proximity.
	const joins = new Set<number>();
	for (const [, tags, vertices] of named) {
		if (!approaches.some((name) => roadReferenceMatches(tags, name))) continue;
		for (const [id, x, y] of [vertices[0], vertices[vertices.length - 1]]) {
			joins.add(id);
			await load(`${Math.floor(x * 10)}_${Math.floor(y * 10)}`);
		}
	}
	const nodes = new Map<number, Element>();
	const elements: Element[] = [];
	const selected = new Set(named.map(([id]) => id));
	for (const [id, tags, vertices] of ways.values()) {
		if (!selected.has(id) && !vertices.some(([node]) => joins.has(node))) continue;
		elements.push({ type: "way", id, tags, nodes: vertices.map(([node]) => node) });
		for (const [node, lon, lat, marker] of vertices) {
			nodes.set(node, { type: "node", id: node, lon, lat, tags: marker ?? {} });
		}
	}
	return { stamp, elements: [...elements, ...nodes.values()] };
}
