import type { DataSource } from "typeorm";
import type { GeoLineString } from "./entities/trekking-route.entity";
import { findReroute } from "./local-rerouting";
import { type Element, graph } from "./trail-network";
const xy: GeoLineString["coordinates"] = [
	[105, 21],
	[105.001, 21],
	[105.002, 21],
	[105.003, 21],
	[105.004, 21],
	[105.0025, 21.001],
];
const nodes: Element[] = xy.map(([lon, lat], i) => ({ type: "node", id: i + 1, lon, lat }));
const way = (id: number, ids: number[], foot = "yes"): Element => ({
	type: "way",
	id,
	nodes: ids,
	tags: { highway: "path", foot },
});
const original: GeoLineString = { type: "LineString", coordinates: xy.slice(0, 5) };
const query = jest.fn();
const db = { query } as unknown as DataSource;
beforeEach(() => query.mockReset().mockResolvedValue([{ meters: 650 }]));
it("replaces only blocked edges using exact connections and retains required waypoints", async () => {
	const g = graph([...nodes, way(10, [1, 2, 3, 4, 5]), way(11, [3, 6, 4])], "", xy[2], true);
	const blocked = g.edges.findIndex((e) => e.a === 3 && e.b === 4);
	const route = await findReroute(db, g, original, [2], new Set([blocked]), [xy[1], xy[3]]);
	expect(route?.mode).toBe("LOCAL");
	expect(route?.geometry.coordinates).toEqual([xy[0], xy[1], xy[2], xy[5], xy[3], xy[4]]);
	expect(route?.waypoints).toEqual([xy[0], xy[1], xy[2], xy[3], xy[4]]);
	expect(JSON.parse(query.mock.calls[0][1][0])).toEqual(route?.geometry);
});
it("falls back to full route only with exact endpoints and retained waypoints", async () => {
	const g = graph([...nodes, way(11, [1, 6, 5])], "", xy[2], true);
	expect((await findReroute(db, g, original, [2], new Set(), []))?.mode).toBe("FULL");
	expect(await findReroute(db, g, original, [2], new Set(), [xy[2]])).toBeUndefined();
});
it("rejects prohibited network paths, missing connection, and failed whole-route checks", async () => {
	const denied = graph(
		[...nodes, way(10, [1, 2, 3, 4, 5]), way(11, [3, 6, 4], "no")],
		"",
		xy[2],
		true
	);
	expect(await findReroute(db, denied, original, [2], new Set([2]), [])).toBeUndefined();
	const g = graph([...nodes, way(10, [1, 2, 3, 4, 5]), way(11, [3, 6, 4])], "", xy[2], true);
	query.mockResolvedValue([]);
	expect(await findReroute(db, g, original, [2], new Set([2]), [])).toBeUndefined();
	expect(await findReroute(db, g, original, [2], new Set([2]), [[105.0022, 21]])).toBeUndefined();
});
