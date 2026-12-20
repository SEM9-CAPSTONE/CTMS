"""Source-bound spatial claims. Never pass search snippets to this parser or Gemini.

The caller must first validate the incident extraction against authorized content.
Only narrow explicit forms are supported; unsupported language remains unresolved.
"""
import hashlib
import os
import re
from datetime import date as calendar_date
from urllib.parse import urlsplit

from app.incident_discovery import build_evidence_index, location_parts


def limit(name, default, maximum):
    try:
        return max(0, min(maximum, int(os.getenv(name, str(default)))))
    except ValueError:
        return default


KM = r"\bkm\s*(\d{1,5})(?:\s*\+\s*(\d{1,3}))?(?![\w+]|\s*\+)"
PAIR = re.compile(r"(?:vĩ độ|latitude|lat)\s*[:=]\s*(\d{1,2}\.\d+)\s*[,;]\s*(?:kinh độ|longitude|lon|lng)\s*[:=]\s*(\d{1,3}\.\d+)", re.I)
REVERSE_PAIR = re.compile(r"(?:kinh độ|longitude|lon|lng)\s*[:=]\s*(\d{1,3}\.\d+)\s*[,;]\s*(?:vĩ độ|latitude|lat)\s*[:=]\s*(\d{1,2}\.\d+)", re.I)
CRS = re.compile(r"\b(?:WGS\s*84|EPSG\s*:\s*4326)\b", re.I)
OTHER_CRS = re.compile(r"\b(?:VN[- ]?2000|EPSG\s*:\s*(?!4326\b)\d+)\b", re.I)


def chainage(value):
    match = re.fullmatch(KM, value or "", re.I)
    return int(match[1]) * 1000 + int(match[2] or 0) if match else None


def chainages(text):
    return {int(m[1]) * 1000 + int(m[2] or 0) for m in re.finditer(KM, text, re.I)}


def spatial_evidence(url, content, facts):
    index = build_evidence_index(content, url)
    quotes = facts.get("supportingEvidence", {})
    fields = {}

    def claim(field, value, quote):
        # IDs refer to immutable source offsets. No quotation is persisted.
        if not quote or quote not in content:
            return
        start = content.find(quote)
        if content.find(quote, start + 1) != -1:
            return
        ids = [s["id"] for s in index.values() if s["start"] < start + len(quote) and s["end"] > start]
        if ids and len(ids) <= 4:
            fields[field] = {"value": value, "evidenceReferences": ids}

    road, place = facts.get("affectedRoadOrTrail"), facts.get("location")
    if road:
        claim("roadReference", road, quotes.get("affectedRoadOrTrail"))
    if place:
        start = chainage(place)
        span = re.fullmatch(rf"(?:từ\s+)?({KM})\s*(?:đến|–|-)\s*({KM})", place, re.I)
        location_quote = quotes.get("location") or ""
        tied_road = road and road in location_quote and (facts.get("incidentType") or "") in location_quote and bool(facts.get("incidentType"))
        if start is not None and tied_road and chainages(location_quote) == {start}:
            claim("chainage", {"fromMeters": start}, quotes.get("location"))
        elif span and tied_road:
            a, b = chainage(span[1]), chainage(span[4])
            if a is not None and b is not None and a < b and chainages(location_quote) == {a, b}:
                claim("chainage", {"fromMeters": a, "toMeters": b}, quotes.get("location"))
        elif facts.get("spatialPrecision") == "named_place" and re.search(r"(?:tại|ở)\s+" + re.escape(place), location_quote, re.I) and not re.search(r"(?:gần|cách|lân cận|khu vực)\s+" + re.escape(place), location_quote, re.I):
            claim("landmark", place, quotes.get("location"))
        elif (tied_road and place != road and start is None and not span
              and (place.lower().startswith("đoạn ") or re.search(r"đoạn\s+" + re.escape(place), location_quote, re.I))):
            claim("roadSection", place, quotes.get("location"))
            endpoints = re.fullmatch(r"(?:đoạn\s+)?từ\s+(.{2,100}?)\s+đến\s+(.{2,100})", place, re.I)
            if endpoints:
                claim("sectionEndpoints", {"start": endpoints[1], "end": endpoints[2]}, quotes.get("location"))

    # A pair in a document is NOT necessarily the incident position. Require an
    # explicit incident-coordinate statement with the validated road/place and
    # datum in the same segment. Competing pairs remain ambiguous unless
    # the source explicitly distinguishes another road marker.
    def coordinate_pairs(text):
        return ({(float(m[2]), float(m[1])) for m in PAIR.finditer(text)}
                | {(float(m[1]), float(m[2])) for m in REVERSE_PAIR.finditer(text)})

    marker = chainage(place)
    eligible_segments = [s for s in index.values()
                         if marker is None or not chainages(s["text"]) or marker in chainages(s["text"])]
    pairs = set().union(*(coordinate_pairs(s["text"]) for s in eligible_segments))
    conflict = len(pairs) > 1
    if len(pairs) == 1:
        lon, lat = next(iter(pairs))
        for segment in eligible_segments:
            text = segment["text"]
            if not (102 <= lon <= 110 and 8 <= lat <= 24 and CRS.search(text) and not OTHER_CRS.search(text)
                    and (PAIR.search(text) or REVERSE_PAIR.search(text))):
                continue
            if not ((road or place) and all(v in text for v in (road, place) if v) and facts.get("incidentType")
                    and facts["incidentType"] in text):
                continue
            if place and (marker := chainage(place)) is not None and chainages(text) != {marker}:
                continue
            if not re.search(r"tọa độ\s+(?:của\s+)?(?:điểm|vị trí)\s+" + re.escape(facts["incidentType"]) + r"[^.;]{0,100}(?:vĩ độ|latitude|lat|kinh độ|longitude|lon|lng)\s*[:=]", text, re.I):
                continue
            if re.search(r"\b(?:ước tính|giả định|dự kiến|không phải|chưa xác định)\b", text, re.I):
                continue
            claim("coordinates", {"longitude": lon, "latitude": lat, "crs": "EPSG:4326"}, text)
            break
    # Explicitly scoped approximate area only; never a provider search bbox.
    if place and re.search(r"khu vực\s+" + re.escape(place), quotes.get("location") or "", re.I):
        claim("approximateArea", place, quotes.get("location"))
    return {"version": 1, "status": "CONFLICT" if conflict else "EVIDENCE_VALIDATED" if fields else "INSUFFICIENT",
            "fields": fields}


def followup_plans(candidates, facts, primary, aliases=(), *, as_of=None):
    """Rank search targets independently of the UI source list.

    A target groups search effort only, never incident identity or evidence.
    Repeated URLs/domains and multi-marker articles must not monopolize calls.
    """
    by_url = {}
    for fact in facts:
        by_url.setdefault(fact["sourceUrl"], []).append(fact)
    as_of = as_of or calendar_date.today()
    groups = {}
    for candidate in candidates:
        if not (candidate.get("physicalSearchSignal") or candidate.get("accessSearchSignal")):
            continue
        source = candidate["sourceUrl"]
        scopes = candidate.get("searchScopes") or [primary]
        scope = primary if primary in scopes else scopes[0]
        # Validated facts must never be attributed to another lexical marker in the article.
        markers = set(candidate.get("mentionedChainageMeters") or [])
        targets = []
        known_markers = set()
        for fact in by_url.get(source, []):
            spatial = fact.get("spatialEvidence", {})
            fields = spatial.get("fields", {})
            verified_chainage = fields.get("chainage", {}).get("value", {})
            fact_marker = verified_chainage.get("fromMeters", chainage(fact.get("location")))
            known_markers.add(fact_marker)
            # A validated point has no spatial gap for this incident; no search needed.
            if spatial.get("status") != "CONFLICT" and fields.get("coordinates"):
                continue
            targets.append((fact_marker, fact))
        targets.extend((marker, {}) for marker in sorted(markers - known_markers))
        if not by_url.get(source) and not markers:
            targets.append((None, {}))
        for marker, local_fact in targets:
            # Different validated dates/roads remain separate query targets. Unvalidated
            # reports are grouped by scope and marker only, without assigning them a date.
            context = (local_fact.get("affectedRoadOrTrail"), local_fact.get("eventDate"),
                       local_fact.get("location"),
                       local_fact.get("spatialEvidence", {}).get("fields", {}).get("chainage", {}).get("value", {}).get("toMeters"))
            key = (scope, marker, *context)
            target_key = hashlib.sha256(repr(key).encode()).hexdigest()[:20]
            groups.setdefault(key, {"targetKey": target_key, "members": []})["members"].append((candidate, local_fact))

    def domain(candidate):
        return (urlsplit(candidate["sourceUrl"]).hostname or "").removeprefix("www.")

    def recent(candidate):
        # Search intent is a ranking hint only, never an observed event date.
        return ("RECENT_ACCESS_STATUS" in candidate.get("searchIntents", [])
                and (not candidate.get("sourcePublishedDate") or recent_publication(candidate)))

    def recent_publication(candidate):
        # Publication metadata helps prioritize search, not determine when an incident occurred.
        try:
            age = (as_of - calendar_date.fromisoformat((candidate.get("sourcePublishedDate") or "")[:10])).days
        except (ValueError, TypeError):
            return False
        return 0 <= age <= 30

    def verified_active(fact):
        return (fact.get("temporalStatus") == "RECENT_REPORTED_STATUS_REVIEW"
                and fact.get("currentStatus") != "RESOLVED" and fact.get("accessRestriction") != "OPEN")

    def member_rank(member):
        c, f = member
        return (bool(f), verified_active(f), recent_publication(c), recent(c),
                len(c.get("mentionedChainageMeters") or []) == 1,
                c.get("geographicStatus") == "LOCATION_CANDIDATE_REVIEW",
                c.get("sourcePublishedDate") or "", c.get("sourcePriority") == "GOVERNMENT_DOMAIN_REVIEW")

    def group_rank(item):
        (scope, marker, *_), group = item
        members = group["members"]
        # Count domains rather than search hits, and discount articles with many markers.
        recent_domains = {domain(c) for c, _ in members if recent(c) and len(c.get("mentionedChainageMeters") or []) <= 1}
        recent_publication_domains = {domain(c) for c, _ in members if recent_publication(c) and len(c.get("mentionedChainageMeters") or []) <= 1}
        specific_domains = {domain(c) for c, _ in members if len(c.get("mentionedChainageMeters") or []) == 1}
        return (any(verified_active(f) for _, f in members), len(recent_publication_domains), len(recent_domains),
                marker is not None, len(specific_domains), any(bool(f) for _, f in members),
                len({domain(c) for c, _ in members}), scope == primary,
                max(member_rank(m) for m in members))

    planned = []
    for (scope, marker, *_), group in sorted(groups.items(), key=group_rank, reverse=True):
        candidate, fact = max(group["members"], key=member_rank)
        name, areas = location_parts(scope)
        km = f"Km{marker // 1000}+{marker % 1000:03d}" if marker is not None else None
        interval = fact.get("spatialEvidence", {}).get("fields", {}).get("chainage", {}).get("value", {})
        if km and isinstance(interval.get("toMeters"), int):
            end = interval["toMeters"]
            km += f" đến Km{end // 1000}+{end % 1000:03d}"
        date = fact.get("eventDate")
        identity = hashlib.sha256(repr((candidate["sourceUrl"], marker, date,
                                       fact.get("incidentId"), fact.get("affectedRoadOrTrail"),
                                       fact.get("location"))).encode()).hexdigest()[:20]
        incident = fact.get("incidentType") or next(iter(candidate.get("incidentSearchTerms") or []), None) or ("sự cố đường" if candidate.get("physicalSearchSignal") else "hạn chế đi lại")
        label = " ".join(dict.fromkeys(v for v in [name, *areas[:1], fact.get("affectedRoadOrTrail"),
                                                   km or fact.get("location"), date, incident] if v))
        for intent, suffix in (("SPATIAL_COORDINATES", "tọa độ vị trí GPS"), ("SPATIAL_REFERENCE", "lý trình mốc đường vị trí sự cố")):
            query = label[:350-len(suffix)-1] + " " + suffix
            planned.append({"intent": intent, "query": query, "time_range": None,
                            "searchScope": scope, "aliases": list(aliases) if scope == primary else [],
                            "leadId": identity, "targetKey": group["targetKey"],
                            "targetChainageMeters": marker, "validatedContext": bool(fact)})
    return sorted(planned, key=lambda p: p["intent"] != "SPATIAL_COORDINATES")
