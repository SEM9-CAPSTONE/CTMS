"""Read-only OSM extract feasibility probe. Requires pyosmium (`pip install osmium`).

Does not import into CTMS, infer hazard geometry or modify the input PBF.
"""

import argparse
import collections
import difflib
import heapq
import json
import math
import re
import sys
import unicodedata

import osmium


ROAD_TAGS = ("name", "official_name", "name:vi", "name:en", "alt_name", "ref")


def distance_metres(a, b):
    lon1, lat1 = map(math.radians, a)
    lon2, lat2 = map(math.radians, b)
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 2 * 6371008.8 * math.asin(min(1.0, math.sqrt(h)))


def road_key(value):
    value = "".join(c for c in unicodedata.normalize("NFD", value.lower())
                    if unicodedata.category(c) != "Mn").replace("đ", "d")
    value = " ".join(value.split())
    numbered = re.fullmatch(r"(?:duong )?(ql|quoc lo|dt|tl|tinh lo|duong tinh)\s*(\d{1,4}[a-z]?)", value)
    if numbered:
        return ("ql" if numbered[1] in ("ql", "quoc lo") else "dt") + numbered[2]
    return re.sub(r"^duong\s+", "", value)


def marker_metres(tags):
    values = set()
    for value in (tags.get("ref", ""), tags.get("name", "")):
        match = re.fullmatch(r"km\s*(\d{1,5})(?:\s*\+\s*(\d{1,3}))?", value.strip(), re.I)
        if match:
            values.add(int(match[1]) * 1000 + int(match[2] or 0))
    distance = re.fullmatch(r"(\d{1,5})(?:\.(\d{1,3}))?(?:\s*km)?", tags.get("distance", "").strip(), re.I)
    if distance and tags.get("distance:unit", "km").lower() == "km":
        values.add(int(distance[1]) * 1000 + int((distance[2] or "").ljust(3, "0")))
    return next(iter(values)) if len(values) == 1 else None


class Nodes(osmium.SimpleHandler):
    def __init__(self, bbox):
        super().__init__()
        self.bbox = bbox
        self.ids = {}
        self.markers = {}
        self.places = {}

    def node(self, node):
        if not node.location.valid():
            return
        w, s, e, n = self.bbox
        if w <= node.location.lon <= e and s <= node.location.lat <= n:
            self.ids[node.id] = (node.location.lon, node.location.lat)
            if node.tags.get("highway") == "milestone":
                self.markers[node.id] = marker_metres({tag.k: tag.v for tag in node.tags})
            tags = {tag.k: tag.v for tag in node.tags}
            if any(tags.get(key) for key in ("entrance", "tourism", "information", "natural", "historic", "amenity", "man_made")) or tags.get("highway") == "trailhead":
                names = sorted({tags[key] for key in ("name", "name:vi", "name:en", "official_name", "alt_name") if tags.get(key)})
                if names or tags.get("entrance") or tags.get("highway") == "trailhead":
                    self.places[node.id] = {"osmNode": node.id, "names": names, "position": self.ids[node.id],
                                            "tags": {k: tags[k] for k in ("entrance", "tourism", "information", "natural", "historic", "amenity", "man_made", "highway") if k in tags}}


class Roads(osmium.SimpleHandler):
    def __init__(self, nodes, road):
        super().__init__()
        self.nodes = nodes
        self.key = road_key(road)
        self.names = collections.Counter()
        self.ways = 0
        self.matched_ways = 0
        self.matched_markers = set()
        self.details = []
        self.graph = collections.defaultdict(dict)

    def way(self, way):
        if not way.tags.get("highway") or way.tags.get("area") == "yes":
            return
        refs = [node.ref for node in way.nodes]
        if not any(ref in self.nodes.ids for ref in refs):
            return
        self.ways += 1
        # Geometry-only experiment. This is not permission or traversability evidence.
        if way.tags.get("highway") in {"primary", "secondary", "tertiary", "unclassified", "residential", "service", "track", "path", "footway", "pedestrian", "steps", "living_street"}:
            for a, b in zip(refs, refs[1:]):
                if a != b and a in self.nodes.ids and b in self.nodes.ids:
                    length = distance_metres(self.nodes.ids[a], self.nodes.ids[b])
                    if length > 0:
                        self.graph[a][b] = length
                        self.graph[b][a] = length
        names = {name.strip() for key in ROAD_TAGS for name in way.tags.get(key, "").split(";") if name.strip()}
        self.names.update(names)
        if any(road_key(name) == self.key for name in names):
            self.matched_ways += 1
            self.matched_markers.update(ref for ref in refs if ref in self.nodes.markers)
            points = [self.nodes.ids.get(ref) for ref in refs]
            length = sum(distance_metres(a, b) for a, b in zip(points, points[1:]) if a is not None and b is not None)
            self.details.append({
                "osmWay": way.id, "url": f"https://www.openstreetmap.org/way/{way.id}",
                "names": sorted(names), "highway": way.tags.get("highway"),
                "nodeCount": len(refs), "missingNodesOutsideBounds": sum(p is None for p in points),
                "knownLengthMeters": round(length), "completeWayInBounds": all(p is not None for p in points),
                "start": points[0] if points else None, "end": points[-1] if points else None,
            })


def shortest_length(graph, starts, ends, direct=math.inf):
    distances = dict(starts)
    queue = [(distance, node) for node, distance in distances.items()]
    heapq.heapify(queue)
    best = direct
    while queue:
        distance, node = heapq.heappop(queue)
        if distance != distances[node] or distance >= best:
            continue
        if node in ends:
            best = min(best, distance + ends[node])
        for neighbour, length in graph[node].items():
            trial = distance + length
            if trial < distances.get(neighbour, math.inf) and trial < best:
                distances[neighbour] = trial
                heapq.heappush(queue, (trial, neighbour))
    return best


def alignment_result(result, distance, metres):
    if not math.isfinite(distance):
        return {**result, "status": "DISCONNECTED"}
    return {**result, "status": "CANDIDATE_ALIGNMENT_ONLY", "candidateLengthMeters": round(distance),
            "offsetWithinCandidate": metres <= distance,
            "note": "Shortest geometry-only connection; not an established road chainage, permitted route, or incident location."}


def coordinate_alignment_probe(nodes, roads, origin, destination, metres):
    # Independent coordinates supplied by the caller; no geocoding or inference here.
    # Fixed conservative tolerance for this experiment, not a production policy.
    def snap(point):
        matches = []
        scale = math.cos(math.radians(point[1]))
        for a, neighbours in roads.graph.items():
            for b, length in neighbours.items():
                if a >= b:
                    continue
                p, q = nodes.ids[a], nodes.ids[b]
                x, y = (q[0] - p[0]) * scale, q[1] - p[1]
                denominator = x*x + y*y
                if denominator == 0:
                    continue
                t = max(0., min(1., ((point[0]-p[0])*scale*x + (point[1]-p[1])*y) / denominator))
                projected = (p[0] + t*(q[0]-p[0]), p[1] + t*(q[1]-p[1]))
                gap = distance_metres(point, projected)
                if gap <= 50:
                    matches.append((gap, a, b, t, length, projected))
        if not matches:
            return None, "NO_EDGE_WITHIN_50M"
        matches.sort()
        best = matches[0]
        # A fork/parallel road with similarly close but different projections is ambiguous.
        if any(m[0] <= best[0] + 5 and distance_metres(m[5], best[5]) > 10 for m in matches[1:]):
            return None, "AMBIGUOUS_NEARBY_EDGES"
        return best, "SNAPPED"

    a, a_status = snap(origin)
    b, b_status = snap(destination)
    def describe(match, status):
        return {"status": status, **({"distanceMeters": round(match[0], 2), "projectedPosition": match[5],
                                       "edgeNodeIds": [match[1], match[2]]} if match else {})}
    result = {"anchorMode": "CALLER_COORDINATES", "originSnap": describe(a, a_status),
              "destinationSnap": describe(b, b_status)}
    if not a or not b:
        return {**result, "status": "ANCHOR_UNRESOLVED"}
    _, u, v, t, length, _ = a
    _, x, y, s, end_length, _ = b
    direct = abs(t-s)*length if (u, v) == (x, y) else math.inf
    distance = shortest_length(roads.graph, {u: t*length, v: (1-t)*length},
                               {x: s*end_length, y: (1-s)*end_length}, direct)
    return alignment_result(result, distance, metres)


def alignment_probe(nodes, roads, origin, destination, metres):
    def candidates(name):
        return [p for p in nodes.places.values() if any(road_key(n) == road_key(name) for n in p["names"])]

    def suggestions(name):
        key = road_key(name)
        ranked = []
        for place in nodes.places.values():
            score = max((difflib.SequenceMatcher(None, key, road_key(n)).ratio() for n in place["names"]), default=0)
            if score >= .5:
                ranked.append((score, place))
        return [{**place, "nameSimilarity": round(score, 3)} for score, place in sorted(ranked, key=lambda item: (-item[0], item[1]["osmNode"]))[:8]]

    start, end = candidates(origin), candidates(destination)
    result = {"originCandidates": start[:20], "destinationCandidates": end[:20],
              "originMatchCount": len(start), "destinationMatchCount": len(end)}
    if len(start) != 1 or len(end) != 1:
        if not start:
            result["originNameLeads"] = suggestions(origin)
        if not end:
            result["destinationNameLeads"] = suggestions(destination)
        return {**result, "status": "ANCHOR_UNRESOLVED"}
    a, b = start[0]["osmNode"], end[0]["osmNode"]
    # Do not snap unrelated map features onto a road; report missing graph anchors.
    if a not in roads.graph or b not in roads.graph or a == b:
        return {**result, "status": "ANCHOR_NOT_ON_NETWORK"}
    return alignment_result(result, shortest_length(roads.graph, {a: 0.}, {b: 0.}), metres)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pbf")
    parser.add_argument("bbox", nargs=4, type=float, metavar="BOUND")
    parser.add_argument("metres", type=int)
    parser.add_argument("road")
    parser.add_argument("--origin", help="Exact independently obtained OSM place name")
    parser.add_argument("--destination", help="Exact independently obtained OSM place name")
    parser.add_argument("--origin-point", nargs=2, type=float, metavar=("LON", "LAT"))
    parser.add_argument("--destination-point", nargs=2, type=float, metavar=("LON", "LAT"))
    args = parser.parse_args()
    if bool(args.origin) != bool(args.destination):
        parser.error("Provide both --origin and --destination")
    if bool(args.origin_point) != bool(args.destination_point) or (args.origin and args.origin_point):
        parser.error("Provide both coordinate anchors, or both named anchors, not mixed")
    w, s, e, n = args.bbox
    if not (102 <= w < e <= 110 and 8 <= s < n <= 24 and e-w <= .5 and n-s <= .5 and 0 <= args.metres <= 999999 and road_key(args.road)):
        parser.error("Invalid Vietnam bounds, chainage or road name")
    if args.origin_point and not all(w <= lon <= e and s <= lat <= n for lon, lat in (args.origin_point, args.destination_point)):
        parser.error("Coordinate anchors must lie inside the bounds")
    nodes = Nodes(args.bbox)
    nodes.apply_file(args.pbf)
    roads = Roads(nodes, args.road)
    roads.apply_file(args.pbf)
    exact = sorted(ref for ref in roads.matched_markers if nodes.markers[ref] == args.metres)
    status = ("NO_DATA_IN_BOUNDS" if not nodes.ids else "ROAD_NOT_MAPPED" if not roads.matched_ways else
              "UNIQUE_MARKER_CANDIDATE" if len(exact) == 1 else "AMBIGUOUS_MARKERS" if exact else "NEEDS_CHAINAGE_RESOLUTION")
    print(json.dumps({
        "status": status, "road": args.road, "meters": args.metres,
        "nodesInBounds": len(nodes.ids), "highwayWays": roads.ways,
        "matchedWays": roads.matched_ways, "milestonesInBounds": len(nodes.markers),
        "matchedRoadMilestones": [{"osmNode": ref, "meters": nodes.markers[ref]} for ref in sorted(roads.matched_markers)][:100],
        "exactMarkerCandidateIds": exact[:100], "nearbyRoadNames": sorted(roads.names)[:100],
        "matchedWayDetails": roads.details[:100],
        "nearbyPlaces": sorted(nodes.places.values(), key=lambda p: (not bool(p["tags"].get("entrance") or p["tags"].get("information") or p["tags"].get("tourism") in ("attraction", "viewpoint") or p["tags"].get("natural") == "peak"), p["osmNode"]))[:100],
        **({"alignmentProbe": alignment_probe(nodes, roads, args.origin, args.destination, args.metres)} if args.origin else {}),
        **({"alignmentProbe": coordinate_alignment_probe(nodes, roads, args.origin_point, args.destination_point, args.metres)} if args.origin_point else {}),
        "note": "OSM reference candidates only; not verified incident locations or current conditions.",
    }, ensure_ascii=False))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
