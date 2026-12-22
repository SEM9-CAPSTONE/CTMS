"""Build optional, read-only OSM road references for TrailNetwork. Requires pyosmium.

Usage from repo root: python scripts/build-osm-road-index.py path/to/region.osm.pbf
The PBF must carry its original replication timestamp. No network or database access.
"""
import argparse
import hashlib
import json
import tempfile
from collections import OrderedDict
from datetime import datetime
from pathlib import Path

import osmium


def build(source, output):
    roads = osmium.FileProcessor(str(source)).with_locations("sparse_mem_array")
    stamp = roads.header.get("osmosis_replication_timestamp")
    if not stamp or not datetime.fromisoformat(stamp.replace("Z", "+00:00")).tzinfo:
        raise ValueError("A timestamped OSM extract is required")
    output.mkdir(parents=True, exist_ok=True)
    folder = Path(tempfile.mkdtemp(dir=output, prefix="roads-"))
    fields = ("highway", "area", "ref", "name", "name:vi", "name:en", "official_name", "alt_name")
    markers = {}
    files = OrderedDict()
    count = 0
    try:
        for obj in roads.with_filter(osmium.filter.KeyFilter("highway")):
            if obj.is_node() and obj.tags.get("highway") == "milestone":
                markers[obj.id] = dict(obj.tags)
            if not obj.is_way() or len(obj.nodes) < 2:
                continue
            tags = {k: obj.tags[k] for k in fields if k in obj.tags}
            points, tiles = [], set()
            for node in obj.nodes:
                if not node.location.valid():
                    raise ValueError(f"Missing node on highway {obj.id}")
                x, y = node.location.lon, node.location.lat
                points.append([node.ref, x, y, markers.get(node.ref)])
                tiles.add((int(x * 10), int(y * 10)))
            # Include complete ways in every touched tile so the junction and
            # its continuation still share node IDs across tile boundaries.
            row = (json.dumps([obj.id, tags, points], separators=(",", ":")) + "\n").encode()
            for tile in tiles:
                if tile not in files:
                    if len(files) >= 64:
                        files.popitem(last=False)[1].close()
                    files[tile] = (folder / f"{tile[0]}_{tile[1]}").open("ab")
                files.move_to_end(tile)
                files[tile].write(row)
            count += 1
    finally:
        for handle in files.values():
            handle.close()
    checksums = {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in folder.iterdir()}
    manifest = dict(version=1, folder=folder.name, timestamp=stamp, tiles=checksums)
    staging = folder / "manifest.json"
    staging.write_text(json.dumps(manifest), encoding="utf8")
    staging.replace(output / "manifest.json")
    print(f"{count} OSM ways, {len(checksums)} tiles, source timestamp {stamp}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--output", type=Path, default=Path("artifacts/osm-offline/road-index"))
    args = parser.parse_args()
    build(args.source, args.output)
