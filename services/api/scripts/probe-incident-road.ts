import { resolve } from "node:path";
import { config } from "dotenv";
import { roadReferenceMatches } from "../src/modules/route-safety/road-reference-name";
import { resolveOsmIncidentReference } from "../src/modules/route-safety/spatial-incident";
import {
	TrailNetwork,
	TrailReadError,
	discoveryFailure,
} from "../src/modules/trekking-routes/trail-network";

config({ path: resolve(__dirname, "../../../.env") });

async function main() {
	const args = process.argv.slice(2).filter((arg) => arg !== "--");
	const bbox = args.slice(0, 4).map(Number);
	const [w, s, e, n] = bbox;
	const meters = Number(args[4]);
	const road = args.slice(5).join(" ").trim();
	if (
		bbox.length !== 4 ||
		!bbox.every(Number.isFinite) ||
		w >= e ||
		s >= n ||
		!Number.isSafeInteger(meters) ||
		meters < 0 ||
		meters > 999999 ||
		!road
	) {
		throw Error("INVALID_ARGUMENTS");
	}
	const started = Date.now();
	try {
		const elements = await new TrailNetwork().read(
			[(w + e) / 2, (s + n) / 2],
			bbox,
			false,
			false,
			[road],
			true
		);
		const ways = elements.filter(
			(element) =>
				element.type === "way" && element.tags?.highway && roadReferenceMatches(element.tags, road)
		);
		const nodes = new Set(ways.flatMap((way) => way.nodes ?? []));
		const milestones = elements.filter(
			(element) =>
				element.type === "node" && nodes.has(element.id) && element.tags?.highway === "milestone"
		);
		const point = resolveOsmIncidentReference(elements, bbox, {
			sourceUrl: "https://www.openstreetmap.org/",
			affectedRoadOrTrail: road,
			location: `Km${Math.floor(meters / 1000)}+${meters % 1000}`,
		});
		console.log(
			JSON.stringify({
				road,
				meters,
				elements: elements.length,
				mappedWays: ways.length,
				mappedMilestones: milestones.length,
				exactReferenceFound: !!point,
				status: point
					? "MAPPED_MILESTONE"
					: ways.length
						? "NEEDS_CHAINAGE_RESOLUTION"
						: "ROAD_NOT_MAPPED",
				elapsedMs: Date.now() - started,
			})
		);
	} catch (error) {
		console.log(
			JSON.stringify({
				road,
				meters,
				status: "OSM_UNAVAILABLE",
				providerFailure: discoveryFailure(error),
				...(error instanceof TrailReadError
					? { primary: error.primary, fallback: error.fallback }
					: {}),
				elapsedMs: Date.now() - started,
			})
		);
		process.exitCode = 1;
	}
}
main().catch(() => {
	console.error("Usage: west south east north chainageMeters roadName");
	process.exitCode = 1;
});
