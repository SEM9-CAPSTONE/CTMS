"""Source-bound spatial claims. Only search_calibration_tokens handles Search input.

The caller must first validate the incident extraction against authorized content.
Only narrow explicit forms are supported; unsupported language remains unresolved.
"""
import hashlib
import os
import re
from datetime import date as calendar_date, datetime, timedelta, timezone
from urllib.parse import urlsplit

from app.incident_discovery import (
    DATE_FIELDS, MODEL_FIELDS, PERSIST, ExtractionValidationError, build_evidence_index,
    date_role_supported, evidence_context, evidence_dates, has_phrase, location_parts, resolve_evidence_references,
    search_name, temporal_access_validation, validate_extraction, scope_phrase,
)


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


def documented_chainage_origins(url, content, road, scope):
    """Explicit Km0 relationships only, from authorized original content.

    A named gate/feature must be independently located on this road by OSM.
    Neither an itinerary start nor a search result's AI summary is an anchor.
    """
    if not isinstance(road, str) or not road.strip():
        return []
    name, areas = location_parts(scope)
    if not areas or not scope_phrase(content, areas[0]):
        return []
    road_literal = re.escape(road)
    km0 = r"\bKm\s*0(?:\s*\+\s*0{1,3})?(?![\w+]|\s*\+)"
    landmark = r"(?P<origin>[^,;:.!?()\n]{3,120}?)"
    patterns = (
        rf"{km0}\s+(?:của\s+|trên\s+)?{road_literal}\s+(?:là|tại|ở|đặt tại|nằm tại)\s+{landmark}",
        rf"{road_literal}\s+(?:có\s+)?{km0}\s+(?:là|tại|ở|đặt tại|nằm tại)\s+{landmark}",
        rf"{road_literal}\s+(?:bắt đầu tại|bắt đầu từ|có điểm đầu tại)\s+{landmark}\s*\(\s*{km0}\s*\)",
    )
    claims = []
    for segment in build_evidence_index(content, url).values():
        sentence = segment["text"]
        if (evidence_context(content, sentence).strip() != sentence
                or not scope_phrase(sentence, name) and not scope_phrase(sentence, areas[0])
                or chainages(sentence) != {0}
                or re.search(r"\b(?:không|chưa|giả định|ước tính|khoảng|gần|dự kiến|có thể|nếu|not|near|approximately)\b", sentence, re.I)):
            continue
        for pattern in patterns:
            match = re.search(pattern + r"(?=\s*[,;.!?]|\s*$)", sentence, re.I)
            if not match:
                continue
            origin = match["origin"].strip()
            if not re.match(r"(?:cổng|trạm|cầu|ngã ba|ngã tư|điểm|bến|đèo|gate|bridge|junction)\s+\S", origin, re.I):
                continue
            claims.append({"value": {"name": origin, "road": road, "sourceUrl": url, "meters": 0},
                           "evidenceReferences": [segment["id"]]})
    return claims


def _road_anchor_mentions(url, content, road, scope, *, search_only=False):
    """Lexical road/landmark relationships; callers assign separate trust levels.

    A documented complete road and length can suggest a zero/end pair, but is not
    surveyed chainage. Explicit nonzero landmark markers can calibrate a subinterval.
    Retain separate source IDs so different incidents never share event facts.
    """
    name, areas = location_parts(scope)
    if not road or not areas or not scope_phrase(content, areas[0]):
        return []
    literal = re.escape(road)
    landmark = r"(?P<place>[^,;:.!?()\n]{3,100}?)"
    explicit = re.compile(rf"{KM}\s+(?:của\s+|trên\s+)?{literal}\s+(?:là|tại|ở|đặt tại|nằm tại)\s+{landmark}(?=\s*[,;.!?]|\s*$)", re.I)
    endpoints = re.compile(
        rf"{literal}[^.;]{{0,80}}?\bđiểm đầu\s+(?:là\s+|tại\s+|từ\s+|ở\s+)?(?P<start>[^,;.!?]{{3,100}}?)\s*,\s*"
        r"điểm cuối\s+(?:là\s+|tại\s+|ở\s+)?(?P<end>[^,;.!?]{3,100}?)\s*,[^.;]{0,180}?"
        r"(?:chiều dài|dài)\s+(?P<length>\d{1,3}(?:[.,]\d{1,3})?)\s*km\b", re.I)
    claims = []
    def add(segment, place, meters, basis):
        place = place.strip()
        if not 3 <= len(place) <= 100 or not 0 <= meters <= 999999:
            return
        value = {"name": place, "road": road, "meters": meters, "sourceUrl": url, "basis": basis}
        item = {"value": value, "evidenceReferences": [segment["id"]]}
        if item not in claims:
            claims.append(item)

    for segment in build_evidence_index(content, url).values():
        text = segment["text"]
        if (evidence_context(content, text).strip() != text
                or not (scope_phrase(text, name) or (search_only and scope_phrase(text, search_name(name))))
                or (search_only and not scope_phrase(text, areas[0]))
                or re.search(r"\b(?:không|chưa|giả định|dự kiến|tương lai|nắn tuyến|not|proposed)\b", text, re.I)):
            continue
        for match in explicit.finditer(text):
            meters = int(match[1]) * 1000 + int(match[2] or 0)
            if chainages(text) == {meters} and not re.search(r"\b(?:khoảng|gần|ước tính)\b", text, re.I):
                add(segment, match["place"], meters, "EXPLICIT_MARKER")
        if chainages(text):
            continue
        for match in endpoints.finditer(text):
            length = round(float(match["length"].replace(",", ".")) * 1000)
            if length > 0 and match["start"].strip() != match["end"].strip():
                add(segment, match["start"], 0, "DOCUMENTED_ENDPOINT_LENGTH")
                add(segment, match["end"], length, "DOCUMENTED_ENDPOINT_LENGTH")
    return claims if search_only else claims[:12]


def documented_road_anchors(url, content, road, scope):
    """Evidence claims only for authorized original content."""
    return _road_anchor_mentions(url, content, road, scope)


def search_calibration_tokens(url, content, road, scope):
    """Unverified factual lookup keys, never evidence IDs, excerpts or incident facts."""
    name, areas = location_parts(scope)
    if not road or not areas or not scope_phrase(content, areas[0]) or not scope_phrase(content, name):
        return []
    word = r"[A-ZÀ-ÝĐĂƠƯẠ-Ỹ][^\W\d_]*"
    admin = rf"(?i:\btỉnh|\bthành phố) ({word}(?: {word}){{0,3}})"
    if any(not scope_phrase(m[1], areas[0]) for m in re.finditer(admin, content)):
        return []
    tokens = [{**claim["value"], "scope": scope}
              for claim in _road_anchor_mentions(url, content, road, scope, search_only=True)]
    # Search-only grammar. Never treat an arbitrary distance along a trip as
    # official chainage. Require a named road and a directed, bounded relation.
    sentences = re.split(r"(?<=[.!?])\s+|\n+|\[\.\.\.\]", content)
    place = rf"(?:(?i:cổng|đỉnh|ngã ba|trung tâm|văn phòng|cầu) )?{word}(?: {word}){{0,6}}"
    length = r"(?P<length>\d{1,3}(?:[.,]\d{1,3})?)\s*km\b"
    def add(label, meters, basis):
        value = dict(scope=scope, sourceUrl=url, road=road, name=label, meters=meters, basis=basis)
        if 3 <= len(label) <= 100 and 0 <= meters <= 999999 and value not in tokens:
            tokens.append(value)

    # A connection identifies an approach to look up, never an official Km0.
    summit = re.fullmatch(r"đường (?:dẫn )?lên đỉnh (.+)", road, re.I)
    if summit and scope_phrase(summit[1], name):
        junction = re.compile(
            rf"\b(?:nối (?:từ )?|bắt đầu từ |từ )((?:quốc lộ|QL|tỉnh lộ|ĐT)\s*\.?\s*\d{{1,4}}[a-z]?)"
            rf"\s+(?:đến|tới|lên|với)\s+(?:đỉnh (?:núi )?){re.escape(summit[1])}\b", re.I)
        for sentence in sentences:
            if re.search(r"\b(?:không|chưa|dự kiến|đề xuất|nắn tuyến|cao tốc)\b", sentence, re.I):
                continue
            for match in junction.finditer(sentence):
                add(match[1], 0, "APPROACH_JUNCTION")
    for i, sentence in enumerate(sentences):
        if not scope_phrase(sentence, road):
            continue
        text = " ".join(sentences[i:i+3])[:650]
        context = " ".join(sentences[max(0, i-2):i+3])
        if not scope_phrase(context, areas[0]) or not scope_phrase(context, name):
            continue
        if re.search(r"\b(?:không|chưa|dự kiến|đề xuất|giả định|nắn tuyến|khoảng|gần|ước tính|hơn)\b", text, re.I):
            continue
        remainder = re.sub(re.escape(road), "", text, flags=re.I)
        if re.search(r"\b(?:đường|QL\s*\d|tỉnh lộ|quốc lộ|hành trình|chuyến đi|đoạn từ)\b", remainder, re.I):
            continue
        marker = re.search(rf"\b({place})\s+(?i:nằm tại|ở|tại|ứng với)\s+(?i:{KM})", text)
        if marker and len(chainages(text)) == 1:
            add(marker[1], int(marker[2])*1000 + int(marker[3] or 0), "EXPLICIT_MARKER")
        offset = re.search(rf"\b({place}) (?i:cách (?:mốc )?Km0 (?:theo lý trình )?){length}", text)
        if offset and chainages(text) == {0}:
            add(offset[1], round(float(offset["length"].replace(",", "."))*1000), "ORIGIN_DISTANCE")
        pair = re.search(rf"(?i:\b(?:bắt đầu từ|điểm đầu tại|nối từ|từ)) ({place}) (?i:đến|tới) ({place})(?=[,.;]|\s+(?i:dài|có chiều dài)|$)", text)
        lengths = list(re.finditer(rf"\b(?:chiều dài|dài)(?: là)? {length}", text, re.I))
        if pair and pair[1] != pair[2] and len(lengths) == 1 and not chainages(text):
            meters = round(float(lengths[0]["length"].replace(",", "."))*1000)
            if meters:
                add(pair[1], 0, "DOCUMENTED_ENDPOINT_LENGTH")
                add(pair[2], meters, "DOCUMENTED_ENDPOINT_LENGTH")
        # A distance between landmarks needs a known starting chainage and
        # direction. Do not infer either from the order of two place names.
        relative = re.search(
            rf"\b({place}) (?i:tại) (?i:{KM})[,.] (?i:đi tiếp) {length} "
            rf"(?i:theo chiều tăng lý trình đến) ({place})(?=[,.;]|$)", text)
        if relative and len(chainages(text)) == 1:
            start = int(relative[2])*1000 + int(relative[3] or 0)
            add(relative[5], start + round(float(relative["length"].replace(",", "."))*1000), "ORIGIN_DISTANCE")
    return tokens


def deterministic_spatial_extract(url, content, scope):
    """Parse explicit physical incident statements in authorized original text.

    Return the same evidence-index contract as Gemini, with no guessed values.
    Complex, conditional, multi-event and ambiguous statements are left to the
    semantic extractor. A parsed incident is still a report, not an access decision.
    """
    name, areas = location_parts(scope)
    if not areas:
        return []
    index = build_evidence_index(content, url)

    def literal(text, value):
        match = re.search(r"(?<!\w)" + re.escape(value) + r"(?!\w)", text, re.I)
        return match.group() if match else None

    # Only explicit named roads or numbered road references, not generic "road",
    # the destination centroid or the route currently drawn by the Host.
    proper = r"[A-ZÀ-ỸĐ][^\W\d_]*\b(?:[ \t]+[A-ZÀ-ỸĐ][^\W\d_]*\b){0,5}"
    road_pattern = re.compile(
        r"\b(?:(?i:quốc lộ|tỉnh lộ|đường tỉnh|QL|ĐT)\s*\d{1,4}[A-Za-z]?\b|"
        r"(?i:đường(?:\s+(?:mòn|tuần tra|lên đỉnh|lên))?|đèo)\s+" + proper + r")",
    )
    hazard_pattern = re.compile(r"\b(?:sạt lở(?: đất)?|sập cầu|đứt đường|sập đường|lũ quét|landslide)\b", re.I)
    excluded = re.compile(r"\b(?:không|chưa|nguy cơ|có thể|dự kiến|giả định|nếu|đề phòng|"
                          r"đã khắc phục|đã sửa xong|mở lại|thông tuyến|cảnh báo|diễn tập|"
                          r"gần|cách|lân cận|khoảng|ước tính|potential|risk|not|near)\b", re.I)
    accepted = []
    for segment in index.values():
        text, ref = segment["text"], segment["id"]
        # A 500-character evidence chunk can be a clipped sentence. Never
        # interpret an isolated fragment after dropping its qualifiers.
        if evidence_context(content, text).strip() != text:
            continue
        # All geographic and incident anchors must be explicit in the same sentence.
        # Do not link a road from one event to a marker in another event.
        destination = literal(text, name) or literal(text, search_name(name))
        if not destination and len(areas) == 2:
            destination = literal(text, areas[1]) or literal(text, search_name(areas[1]))
        admin = literal(text, areas[0]) or literal(text, search_name(areas[0]))
        hazards = list(hazard_pattern.finditer(text))
        if (not destination or not admin or len(hazards) != 1 or excluded.search(text)
                or not re.search(r"\b(?:xảy ra|bị|ghi nhận|điểm sạt lở|sạt lở tại|sạt lở ở|landslide at)\b", text, re.I)):
            continue
        hazard = hazards[0].group()
        markers = list(re.finditer(KM, text, re.I))
        roads = list(road_pattern.finditer(text))
        road = text[roads[0].start():roads[0].end()] if len(roads) == 1 else None
        location = None
        if markers:
            if not road or len(markers) > 2:
                continue
            first = markers[0]
            # Require a direct location statement, not merely a marker elsewhere
            # in a sentence describing the approach, a checkpoint or a detour.
            if first.start() > hazards[0].end():
                between_hazard = text[hazards[0].end():first.start()]
                if not re.fullmatch(r"[^;,]{0,80}\b(?:tại|ở|đoạn|at)\s*", between_hazard, re.I):
                    continue
            else:
                between_hazard = text[markers[-1].end():hazards[0].start()]
                if not re.fullmatch(r"[^;,]{0,80}\b(?:bị|xảy ra|ghi nhận)\s*", between_hazard, re.I):
                    continue
            if len(markers) == 1:
                location = markers[0].group()
            else:
                between = text[markers[0].end():markers[1].start()]
                if not re.fullmatch(r"\s*(?:đến|–|-)\s*", between, re.I):
                    continue
                location = text[markers[0].start():markers[1].end()]
        else:
            # Specific named landmark only; a park/administrative area name is
            # not a point. Coordinates can also use an explicit named road.
            if re.match(r"(?:đỉnh|thác|cầu|đèo|hang|hồ|trạm|cổng)\s+", destination, re.I) and re.search(
                    r"(?:tại|ở)\s+" + re.escape(destination) + r"(?!\w)", text, re.I):
                location = destination
            elif road and (PAIR.search(text) or REVERSE_PAIR.search(text)) and CRS.search(text):
                location = road
            else:
                continue
        model = {field: None for field in MODEL_FIELDS}
        model.update(sourceUrl=url, incidentType=hazard, location=location,
                     administrativeArea=admin, affectedRoadOrTrail=road)
        if has_phrase(text, PERSIST):
            model["currentStatus"] = "PERSISTING"
        for field in DATE_FIELDS:
            dates = [value for value in evidence_dates(text) if date_role_supported(field, value, text)]
            if len(dates) == 1:
                model[field] = dates[0]
        model["evidenceReferences"] = {f: [ref] if model[f] is not None else [] for f in MODEL_FIELDS}
        try:
            resolved, references = resolve_evidence_references(model, url, content, index)
            facts = validate_extraction(resolved, url, content)
        except ExtractionValidationError:
            continue
        spatial = spatial_evidence(url, content, facts)
        if not any(key in spatial["fields"] for key in ("chainage", "coordinates", "landmark", "roadSection")):
            continue
        accepted.append({"extracted": facts, "evidenceReferences": references,
                         "accessValidation": temporal_access_validation(facts, datetime.now(timezone(timedelta(hours=7))).date())})
        if len(accepted) == 3:
            break
    return accepted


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
        elif (facts.get("spatialPrecision") == "named_place" or (place != road and re.match(r"(?:đỉnh|thác|cầu|đèo|hang|hồ|trạm|cổng)\s+", place, re.I))) and re.search(r"(?:tại|ở)\s+" + re.escape(place), location_quote, re.I) and not re.search(r"(?:gần|cách|lân cận|khu vực)\s+" + re.escape(place), location_quote, re.I):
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
        # A road token improves the search query only. It is not an extracted
        # incident fact and does not transfer event identity or access status.
        roads = {t["road"].casefold(): t["road"] for c, _ in group["members"] for t in c.get("searchRoadTokens", [])
                 if t.get("scope") == scope and t.get("meters") == marker and t.get("road")}
        road_hint = next(iter(roads.values())) if len(roads) == 1 else None
        label = " ".join(dict.fromkeys(v for v in [name, *areas[:1], fact.get("affectedRoadOrTrail") or road_hint,
                                                   km or fact.get("location"), date, incident] if v))
        for intent, suffix in (("SPATIAL_COORDINATES", "tọa độ vị trí GPS"), ("SPATIAL_REFERENCE", "lý trình mốc đường vị trí sự cố")):
            query = label[:350-len(suffix)-1] + " " + suffix
            origin_search = (intent == "SPATIAL_REFERENCE" and km
                             and ((interval and fact.get("affectedRoadOrTrail")) or road_hint)
                             and not fact.get("spatialEvidence", {}).get("fields", {}).get("chainageOrigin"))
            if origin_search:
                reference = fact.get("affectedRoadOrTrail") or road_hint
                terms = "Km0 lý trình điểm đầu chiều dài" if interval else "từ đến dài"
                query = " ".join([f'"{reference}"', *map(search_name, areas[:1]), terms])[:350]
                if not interval and re.match(r"đường lên đỉnh ", reference, re.I):
                    query = " ".join([f'"{search_name(name)}"', '"quốc lộ"', "lên đỉnh", *map(search_name, areas[:1])])[:350]
            elif intent == "SPATIAL_REFERENCE" and km and not fact and not road_hint:
                marker_label = km.removesuffix("+000")
                query = " ".join([f'"{search_name(name)}"', incident, f'"{marker_label}"', *map(search_name, areas[:1]), "lý trình"])[:350]
            planned.append({"intent": intent, "query": query, "time_range": None,
                            "searchScope": scope, "aliases": list(aliases) if scope == primary else [],
                            "chainageOriginSearch": bool(origin_search),
                            "referenceRoad": (fact.get("affectedRoadOrTrail") or road_hint) if origin_search else None,
                            "leadId": identity, "targetKey": group["targetKey"],
                            "targetChainageMeters": marker, "validatedContext": bool(fact)})
    return sorted(planned, key=lambda p: p["intent"] != "SPATIAL_COORDINATES")
