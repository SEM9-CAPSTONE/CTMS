"""Controlled access claims from Search metadata, with no source excerpts."""
import re
from datetime import date, timedelta
from urllib.parse import unquote, urlsplit

from app.incident_discovery import date_role_supported, evidence_dates, fold, has_phrase


ACTIVITY_TERMS = {
    "SELF_GUIDED_TREK": ("trekking tự phát", "đi bộ tự phát"),
    "UNAUTHORIZED_TOUR": ("tour tự phát", "tour trái phép", "tour chưa được cấp phép"),
    "TOUR_OPERATION": ("tổ chức tham quan", "tổ chức đón khách", "tổ chức tour", "khai thác du lịch"),
    "VISIT": ("tham quan", "đón khách"),
    "TREKKING": ("trekking", "đi bộ", "leo núi"),
    "FOREST_ACCESS": ("vào rừng",),
    "ENTRY": ("đi vào", "vào khu vực", "tiếp cận"),
    "MOTOR_VEHICLES": ("xe cơ giới",),
    "MOTORBIKES": ("xe máy",),
    "CARS": ("ô tô",),
    "TRAFFIC": ("lưu thông", "đóng đường", "giao thông"),
}

# Match names adjacent to a directive. Generic place types can be lower-case,
# while the actual name must be capitalized or an exact search label.
_WORD = r"[A-ZĐÀÁÂÃÈÉÊÌÍÒÓÔÕÙÚĂƯƠẠẢẤẦẨẪẬẮẰẲẴẶẸẺẼỀẾỂỄỆỈỊỌỎỐỒỔỖỘỚỜỞỠỢỤỦỨỪỬỮỰỲỴÝỶỸ][^\W\d_]*"
_PLACE_TYPE = r"(?:(?i:bán đảo|rừng đặc dụng|vườn quốc gia|tuyến|đường|bãi|đỉnh|mũi|ghềnh|cầu) )?"
_PLACE = rf"{_PLACE_TYPE}{_WORD}(?: {_WORD}){{0,8}}"
_NAME = rf"{_PLACE}(?:\s*[-–—]\s*{_PLACE}){{0,4}}"
_ACTIVITY = "|".join(sorted({term for terms in ACTIVITY_TERMS.values() for term in terms},
                            key=lambda term: (-len(term), term)))
_DATE_BOUNDARY = r"(?=\s*(?:[,.;!?)]+|$)|\s+(?i:từ|đến|kể từ|cho đến|để|do)\s)"
_ACTION = (
    r"không (?:nằm|có) trong (?:(?:danh sách|hệ thống) )?(?:các )?tuyến(?:,\s*điểm)? tham quan được phép(?: khai thác,\s*tổ chức đón khách)?"
    r"|không được phép tổ chức tham quan|không được tổ chức tham quan"
    rf"|(?:tạm dừng|tạm ngừng|ngừng|cấm|không được phép|không được|chỉ được phép)\s+"
    rf"(?:hoạt động\s+)?(?:{_ACTIVITY})"
    r"|khuyến cáo không(?: tự ý)? (?:đi vào|tiếp cận|vào khu vực|tham quan)"
    r"|đóng đường|tạm dừng|tạm ngừng|phải xin phép|phải có giấy phép|phải đăng ký"
)
_EXCLUDED = ("đã mở lại", "mở cửa trở lại", "bãi bỏ", "hết hiệu lực", "dự kiến", "đề xuất",
             "không cấm", "không còn cấm", "trừ trường hợp", "ngoại lệ", "kiến nghị")

RESTRICTED_LINK_DOMAINS = ("facebook.com", "fb.watch", "tiktok.com", "youtube.com", "youtu.be",
                           "instagram.com", "x.com", "twitter.com", "zalo.me")
RECENT_REPORT_DAYS = 90


def access_article_link(url):
    parsed = urlsplit(url)
    host = parsed.hostname or ""
    if any(host == domain or host.endswith("." + domain) for domain in RESTRICTED_LINK_DOMAINS):
        return False
    parts = unquote(parsed.path).lower().strip("/").split("/")
    return ((any(parts) or bool(parsed.query))
            and not any(part in {"login", "log-in", "signin", "sign-in", "dang-nhap",
                                 "search", "tim-kiem", "tag", "tags"} for part in parts))


def recent_access_date(value, today):
    return bool(value and (today - timedelta(days=RECENT_REPORT_DAYS)).isoformat()
                <= value <= today.isoformat())


def current_access_report(claim, published, today):
    """Publication recency supports advisory display, never an effective date."""
    start = claim.get("effectiveFrom")
    end = claim.get("effectiveUntil")
    if (start and start > today.isoformat()) or (end and end < today.isoformat()):
        return False
    if end:
        return True
    if claim["restriction"] in ("SUSPENDED", "CLOSED") and not start:
        return False
    return recent_access_date(start or published, today)


def _activity_codes(action):
    if has_phrase(action, ACTIVITY_TERMS["SELF_GUIDED_TREK"]):
        return ["SELF_GUIDED_TREK"]
    if has_phrase(action, ACTIVITY_TERMS["UNAUTHORIZED_TOUR"]):
        return ["UNAUTHORIZED_TOUR"]
    if has_phrase(action, ACTIVITY_TERMS["TOUR_OPERATION"]) or "tuyen diem tham quan duoc phep" in fold(action):
        return ["TOUR_OPERATION"]
    for code in ("MOTOR_VEHICLES", "MOTORBIKES", "CARS", "VISIT", "TREKKING", "FOREST_ACCESS", "ENTRY", "TRAFFIC"):
        if has_phrase(action, ACTIVITY_TERMS[code]):
            return [code]
    return []


def _dates(statement):
    values = {}
    for field, key in (("effectiveDate", "effectiveFrom"), ("effectiveUntil", "effectiveUntil")):
        dates = [day for day in evidence_dates(statement) if date_role_supported(field, day, statement)]
        if len(dates) == 1:
            values[key] = dates[0]
    # Preserve the precision in the report. Never fill a missing year from
    # publication or ingestion metadata.
    for role, key in (("từ|kể từ", "effectiveFrom"), ("đến hết|cho đến", "effectiveUntil")):
        match = re.search(rf"\b(?:{role})\s+(?:(\d{{1,2}}h(?:[0-5]\d)?)\s+)?ngày\s+"
                          r"(0?[1-9]|[12]\d|3[01])/(0?[1-9]|1[0-2])(?:/(\d{4}))?(?![\d/])"
                          r"(?!\s+(?:năm|\d{4}))", statement, re.I)
        if match:
            time, day, month, year = match.groups()
            try:
                parsed = date(int(year or "2000"), int(month), int(day))
            except ValueError:
                continue
            if year:
                values[key] = parsed.isoformat()
            if (not year or time) and (not time or int(time.partition("h")[0]) < 24):
                values[key + "Label"] = f"{time + ' ngày ' if time else ''}{parsed:%d/%m}" + (
                    f"/{year}" if year else "")
    if "effectiveUntil" not in values and has_phrase(statement, ("cho đến khi có thông báo mới", "đến khi có thông báo mới")):
        values["effectiveUntilLabel"] = "khi có thông báo mới"
    return values


def _scope_key(label):
    return re.sub(r"^tuyen ", "", fold(label)).strip()


def _label_pattern(label):
    # A route delimiter can have or omit surrounding whitespace.
    return r"\s*[-–—]\s*".join(re.escape(piece.strip()) for piece in re.split(r"[-–—]", label))


def _report_aliases(text, labels):
    """Accept an alias only when the same source explicitly equates the two names."""
    pairs = re.finditer(rf"(?P<name>{_PLACE})\s*\((?i:còn gọi(?: là)?|còn được gọi là)\s+"
                        rf"(?P<alias>{_PLACE})\s*\)", text)
    keys = {_scope_key(label) for label in labels}
    return {pair[other]: pair[field] for pair in pairs
            for field, other in (("name", "alias"), ("alias", "name"))
            if _scope_key(pair[field]) in keys and _scope_key(pair[other]) not in keys}


def visit_reopening_dates(text, labels, today):
    """Use an explicit start date and the named scope of a reopening notice."""
    openings = {}
    action = r"(?:mở cửa(?: đón khách(?: tham quan)?)? trở lại|mở lại(?: hoạt động)? tham quan|đón khách tham quan trở lại)"
    for statement in re.split(r"(?<=[.!?])\s+|\n+|\[\.\.\.\]", text[:12000]):
        if has_phrase(statement, ("chưa", "không", "dự kiến", "đề xuất", "kiến nghị", "nếu")):
            continue
        start = _dates(statement).get("effectiveFrom")
        if not start or start > today.isoformat():
            continue
        for label in labels:
            if re.search(rf"^\s*(?:(?:từ|kể từ) [^,]{{1,55}},\s*)?(?:riêng\s+)?"
                         rf"{_label_pattern(label)}\s+(?:đã\s+|chính thức\s+)?{action}\b",
                         statement, re.I):
                key = _scope_key(label)
                openings[key] = max(start, openings.get(key, start))
    return openings


def replaced_visit_suspension(claim, published, reopenings):
    start = claim.get("effectiveFrom") or published
    return (claim["restriction"] in ("SUSPENDED", "CLOSED")
            and claim["activities"] == ["VISIT"]
            and bool(start and reopenings.get(_scope_key(claim["scope"]), "") > start))


def reported_access_claims(text, labels):
    """Keep only named, scoped claims. These support display, never enforcement."""
    aliases = _report_aliases(text[:12000], labels)
    query_names = {_scope_key(scope): query_name for scope, query_name in aliases.items()}
    exact = sorted({label.strip() for label in [*labels, *aliases] if 3 <= len(label.strip()) <= 100},
                   key=lambda label: (-len(label), label))
    keys = {_scope_key(label) for label in exact}
    names = "|".join(_label_pattern(re.sub(r"^tuyến\s+", "", label, flags=re.I)) for label in exact)
    name = rf"(?:\b(?i:tuyến\s+)?(?i:{names})\b|(?<!\w){_NAME}\b)" if names else rf"(?<!\w){_NAME}\b"
    target = rf"{name}(?:\s*\((?i:còn gọi(?: là)?|còn được gọi là)\s+{_PLACE}\))?"
    targets = rf"{target}(?:\s*(?:,|(?i:\bvà\b))\s+{target}){{0,3}}"
    before = re.compile(
        rf"(?P<scope>{targets})(?:\s+|\s*\(\s*)"
        rf"(?i:(?:(?:từ trước đến nay|hiện|đang|đã|bị|cũng|là khu vực|là những khu vực|là (?:những |các )?điểm|ở [^,.;]{{3,70}}?)\s+){{0,4}}"
        rf"(?P<action>{_ACTION}))(?=\W|$)"
    )
    after = re.compile(
        rf"(?i:\b(?P<action>{_ACTION})(?:\s+(?:xuống|tại|vào|qua|trên|ở|đến))?)"
        rf"\s+(?P<scope>{targets}){_DATE_BOUNDARY}"
    )
    claims = []
    for statement in re.split(r"(?<=[.!?])\s+|\n+|\[\.\.\.\]", text[:12000]):
        if len(statement) > 650 or has_phrase(statement, _EXCLUDED):
            continue
        for pattern in (before, after):
            for match in pattern.finditer(statement):
                # A search for one endpoint can match the tail of an itinerary,
                # especially when the earlier legs appear in lower case.
                # Treat a dash between names as part of the scope on both sides.
                scope_start, scope_end = match.span("scope")
                if (re.search(r"\w\s*[-–—]\s*$", statement[:scope_start])
                        or re.match(r"\s*[-–—]\s*\w", statement[scope_end:])):
                    continue
                action = match["action"]
                affected = _activity_codes(action)
                if not affected and fold(action) in ("tam dung", "tam ngung") and has_phrase(
                        statement, ("tuyến tham quan", "được phép tham quan", "hoạt động tham quan")):
                    affected = ["VISIT"]
                if not affected and fold(action) not in ("tam dung", "tam ngung"):
                    continue
                if has_phrase(action, ("tạm dừng", "tạm ngừng")):
                    restriction = "SUSPENDED"
                elif has_phrase(action, ("khuyến cáo không",)):
                    restriction = "ADVISORY"
                elif has_phrase(action, ("chỉ được phép", "phải xin phép", "phải có giấy phép", "phải đăng ký")):
                    restriction = "CONDITIONAL"
                elif re.match(r"không (?:nằm|có) trong", action, re.I) or has_phrase(action, ("không được phép tổ chức tham quan", "không được tổ chức tham quan")):
                    restriction = "OUTSIDE_AUTHORIZED_TOURISM"
                    affected = ["TOUR_OPERATION"]
                else:
                    restriction = "PROHIBITED"
                named_scopes = re.split(r"\s*,\s*|\s+và\s+", match["scope"], flags=re.I)
                # A parenthetical at the end of a list modifies only the item
                # it follows, never every earlier itinerary in that list.
                if pattern is before and "(" in statement[match.end("scope"):match.start("action")]:
                    named_scopes = named_scopes[-1:]
                for scope in named_scopes:
                    scope = scope.split("(", 1)[0].strip()
                    if not 3 <= len(scope) <= 120 or fold(scope).startswith("ngoai "):
                        continue
                    if keys and _scope_key(scope) not in keys:
                        continue
                    if not any(ch.isupper() for ch in scope) and not any(fold(scope) == fold(label) for label in exact):
                        continue
                    # Preserve literal proper names, without carrying any sentence text.
                    claim = {"scope": scope, "restriction": restriction, "activities": affected,
                             **_dates(statement)}
                    if query_name := query_names.get(_scope_key(scope)):
                        claim["matchedName"] = query_name
                    if claim not in claims:
                        claims.append(claim)
                    if len(claims) >= 4:
                        return claims
    return claims
