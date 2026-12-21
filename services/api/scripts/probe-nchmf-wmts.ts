import "dotenv/config";
import {
	NCHMF_WMTS_URL,
	decodeNchmfTile,
	nchmfTileUrl,
	readNchmfTile,
	routeTiles,
} from "../src/modules/route-safety/nchmf-wmts";

// Read-only diagnostic: no database writes and no synthetic hazard geometry.
async function main() {
	const args = process.argv
		.slice(2)
		.filter((arg) => arg !== "--")
		.map(Number);
	const bbox = args.slice(0, 4);
	const ids = args.slice(4);
	const tiles = routeTiles(bbox);
	if (!tiles.length || !ids.length || ids.some((id) => !Number.isSafeInteger(id) || id <= 0))
		throw new Error("Usage: west south east north communeId [communeId ...]");
	const matched = new Set<number>();
	let failed = 0;
	let incomplete = 0;
	for (const tile of tiles) {
		try {
			const bytes = await readNchmfTile(
				nchmfTileUrl(process.env.ROUTE_SAFETY_NCHMF_WMTS_URL?.trim() || NCHMF_WMTS_URL, tile),
				AbortSignal.timeout(8000)
			);
			const { fragments, complete } = await decodeNchmfTile(bytes, tile, new Set(ids));
			if (!complete) incomplete++;
			for (const f of fragments) matched.add(f.id);
			process.stdout.write(
				`${JSON.stringify({ tile, bytes: bytes.length, complete, matchedFragments: fragments.length, matchedIds: [...new Set(fragments.map((f) => f.id))] })}\n`
			);
		} catch (error) {
			failed++;
			const reason =
				error instanceof Error && /^WMTS_[A-Z0-9_]+$/.test(error.message)
					? error.message
					: "WMTS_NETWORK_OR_DECODE";
			process.stdout.write(`${JSON.stringify({ tile, reason })}\n`);
		}
	}
	process.stdout.write(
		`${JSON.stringify({ requestedTiles: tiles.length, failedTiles: failed, incompleteTiles: incomplete, matchedIds: [...matched] })}\n`
	);
	if (failed || incomplete || !matched.size) process.exitCode = 1;
}
main().catch(() => {
	process.stderr.write(
		"NCHMF WMTS probe failed; provide a bounded bbox and positive warning commune IDs.\n"
	);
	process.exitCode = 1;
});
