"""Read-only live endpoint diagnostics; no production integration or credentials in output.
Run with Python 3.10+; no third-party dependencies. Locations are CLI inputs.
"""
import argparse
import concurrent.futures
import datetime as dt
import json
import os
import re
import socket
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from xml.etree import ElementTree

KEYS = ("MAPTILER_API_KEY", "GEMINI_API_KEY", "AI_SURVIVAL_MODEL", "TAVILY_API_KEY", "BRAVE_SEARCH_API_KEY", "BRAVE_API_KEY")

def config(file):
    result = {}
    if file and Path(file).is_file():
        for line in Path(file).read_text(encoding="utf-8-sig").splitlines():
            name, sep, value = line.partition("=")
            if sep and name.strip() in KEYS:
                result[name.strip()] = value.strip().strip("'").strip('"')
    return {k: os.environ.get(k, result.get(k, "")) for k in KEYS}

def emit(row):
    print(json.dumps(row, ensure_ascii=True), flush=True)

def endpoint(base, **params):
    return base + "?" + urllib.parse.urlencode(params)

def normalize(location):
    text = unicodedata.normalize("NFD", location.replace("\u0111", "d").replace("\u0110", "D"))
    return " ".join("".join(c for c in text if c.isascii() and (c.isalnum() or c.isspace())).split())

def summarize(kind, body):
    # Keep only small structural evidence, never full publisher content or credentials.
    if kind == "html":
        m = re.search(rb"<title[^>]*>(.*?)</title>", body, re.I | re.S)
        return None, {"title": m.group(1).decode("utf-8", "replace")[:120] if m else None}, []
    if kind == "capabilities":
        root = ElementTree.fromstring(body)
        names = [e.text for e in root.findall(".//{*}FeatureType/{*}Name")]
        return len(names), {"root": root.tag, "layers": names[:5]}, []
    obj = json.loads(body)
    if kind == "routing":
        legs = obj.get("route", {}).get("legs", [])
        valid = [x for x in legs if isinstance(x.get("geometry"), str) and x["geometry"]]
        return len(valid), {"legs": len(legs), "geometryType": "encoded polyline" if valid else None}, []
    if kind == "model":
        methods = obj.get("supportedGenerationMethods", [])
        return int("generateContent" in methods), {"methods": methods}, []
    keys = {
        "geocode": ("features", ("place_name", "center"), ("place_name", "center")),
        "wfs": ("features", ("id", "geometry"), ("id",)),
        "osm": ("elements", ("type", "id"), ("type", "id")),
        "overpass": ("elements", ("type", "id", "geometry"), ("type", "id", "tags")),
        "gdelt": ("articles", ("url", "title"), ("url", "seendate", "domain", "language")),
        "tavily": ("results", ("url",), ("url", "published_date")),
        "extract": ("results", ("url", "raw_content"), ("url",)),
        "warnings": (None, ("commune_id", "thoigian", "ngay_capnhat", "nguycosatlo", "nguycoluquet"), ("commune_id", "thoigian", "ngay_capnhat", "nguycosatlo", "nguycoluquet")),
        "events": (None, ("id", "lon", "lat", "name_vn"), ("id", "lon", "lat", "name_vn", "time_start", "da_ketthuc")),
        "brave": ("results", ("url", "title"), ("url", "age", "page_age")),
    }
    if kind == "brave":
        obj = obj.get("web", {})
    key, required, fields = keys[kind]
    rows = obj[key] if key else obj
    if not isinstance(rows, list):
        raise ValueError("expected record list")
    valid = []
    for row in rows:
        if not isinstance(row, dict) or any(row.get(k) is None or row.get(k) == "" for k in required):
            continue
        if kind == "events":
            try:
                if not (102 <= float(row["lon"]) <= 110 and 8 <= float(row["lat"]) <= 24):
                    continue
            except (ValueError, TypeError):
                continue
        if kind == "wfs" and row["geometry"].get("type") not in ("Polygon", "MultiPolygon"):
            continue
        valid.append(row)
    dates = sorted({str(r[k]) for r in valid for k in ("seendate", "published_date", "page_age", "time_start", "ngay_capnhat") if r.get(k)})
    sample = {k: valid[0][k] for k in fields if k in valid[0]} if valid else None
    return len(valid), {"returned": len(rows), "sample": sample}, dates[:3] + dates[-3:] if len(dates) > 6 else dates

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def test(item, secrets):
    name, url, kind, method, body, headers, auth, location = item
    safe_url = url
    for secret in secrets:
        if secret:
            safe_url = safe_url.replace(secret, "<redacted>").replace(urllib.parse.quote_plus(secret), "<redacted>")
    row = {"id": name, "location": location, "method": method, "endpoint": safe_url, "auth": auth,
           "observedAt": dt.datetime.now(dt.timezone.utc).isoformat(), "http": None, "format": None,
           "usableRecords": None, "sourceDates": [], "sample": None}
    host = urllib.parse.urlsplit(url).hostname
    start = time.monotonic()
    try:
        row["dns"] = sorted({x[4][0] for x in socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)})
    except OSError as exc:
        row["dns"] = []; row["dnsError"] = f"{type(exc).__name__}: {exc}"
    row["dnsMs"] = round((time.monotonic()-start)*1000)
    start = time.monotonic()
    request = urllib.request.Request(url, data=body, headers={"User-Agent": "CTMS-read-only-provider-verification/1.0", **headers}, method=method)
    try:
        with urllib.request.build_opener(NoRedirect()).open(request, timeout=12) as resp:
            row["http"] = resp.status
            row["format"] = resp.headers.get("Content-Type")
            data = resp.read(5_000_001)
            if len(data) > 5_000_000:
                raise ValueError("response exceeds diagnostic size limit")
            n, sample, dates = summarize(kind, data)
            row.update(usableRecords=n, sample=sample, sourceDates=dates,
                       result="PARTIALLY_VERIFIED" if n is None or n > 0 else "NO_RELEVANT_DATA")
    except urllib.error.HTTPError as exc:
        row.update(http=exc.code, format=exc.headers.get("Content-Type"), result="AUTH_REQUIRED" if exc.code in (401,403) and auth != "none" else "PARTIALLY_VERIFIED", error=f"HTTP {exc.code}")
    except (urllib.error.URLError, OSError) as exc:
        reason = getattr(exc, "reason", exc)
        row.update(result="NETWORK_BLOCKED", error=f"{type(reason).__name__}: {reason}")
    except (ValueError, KeyError, TypeError, AttributeError, ElementTree.ParseError) as exc:
        row.update(result="PARTIALLY_VERIFIED", error=f"response validation: {type(exc).__name__}")
    row["ms"] = round((time.monotonic()-start)*1000)
    # Redact secrets even if an upstream response inadvertently echoes one.
    serialized = json.dumps(row, ensure_ascii=True)
    for secret in secrets:
        if secret:
            serialized = serialized.replace(secret, "<redacted>").replace(urllib.parse.quote_plus(secret), "<redacted>")
    emit(json.loads(serialized))

def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("locations", nargs="+")
    p.add_argument("--env-file", default=".env")
    p.add_argument("--confirm-free-search", action="store_true", help="Only after verifying existing free credits")
    args = p.parse_args()
    env = config(args.env_file)
    emit({"id":"configuration", "keyPresent": {k: bool(v) for k,v in env.items() if k != "AI_SURVIVAL_MODEL"}, "model": env["AI_SURVIVAL_MODEL"], "freeSearchConfirmed":args.confirm_free_search})
    items = []
    def add(name, url, kind, method="GET", body=None, headers=None, auth="none", location=None):
        items.append((name,url,kind,method,body,headers or {},auth,location))
    def post(name,url,kind,payload,auth="none",headers=None,location=None):
        add(name,url,kind,"POST",json.dumps(payload).encode(),{"Content-Type":"application/json",**(headers or {})},auth,location)
    now = dt.datetime.now(dt.timezone(dt.timedelta(hours=7)))
    mt = "https://api.maptiler.com"
    for loc in args.locations:
        add("maptiler-geocoding",endpoint(mt+"/geocoding/"+urllib.parse.quote(loc,safe="")+".json",country="vn",language="vi",key=env["MAPTILER_API_KEY"]), "geocode",auth="key (configured)" if env["MAPTILER_API_KEY"] else "key absent",location=loc)
    post("maptiler-pedestrian",endpoint(mt+"/routing/v1/directions",key=env["MAPTILER_API_KEY"]),"routing",{"profile":"pedestrian","locations":[{"lon":105.851488,"lat":21.027923,"waypoint":True},{"lon":105.854805,"lat":21.03094,"waypoint":True}]},auth="key (configured)" if env["MAPTILER_API_KEY"] else "key absent",location="Hanoi diagnostic")
    add("osm","https://api.openstreetmap.org/api/0.6/map.json?bbox=107.83,16.18,107.86,16.21","osm")
    add("overpass",endpoint("https://overpass.private.coffee/api/interpreter",data='[out:json][timeout:12];way(around:500,16.19,107.84)[highway~"^(path|footway|track|steps)$"];out geom 50;'),"overpass")
    add("nchmf-site","https://nchmf.gov.vn/","html")
    add("nchmf-warning","https://luquetsatlo.nchmf.gov.vn/LayerMapBox/getDSCanhbaoSLLQ","warnings","POST",urllib.parse.urlencode({"date":now.strftime("%Y-%m-%d %H:00:00"),"sogiodubao":6}).encode(),{"Content-Type":"application/x-www-form-urlencoded"})
    wfs="https://geosllq.vndss.com/geoserversllq/ows"
    add("wfs-capabilities",endpoint(wfs,service="WFS",version="2.0.0",request="GetCapabilities"),"capabilities")
    add("wfs-features",endpoint(wfs,service="WFS",version="2.0.0",request="GetFeature",typeNames="cwrs_sllq:bgmap_commune",outputFormat="application/json",srsName="CRS:84",bbox="107.83,16.18,107.86,16.21,CRS:84",count=1000),"wfs")
    for year in (now.year, now.year-1):
        add("vndms",endpoint("https://vndms.gov.vn/EventDisaster/Searching",year=year,keyword=""),"events")
    for domain in ("chinhphu.vn","drvn.gov.vn","kiemlam.org.vn","vnforest.gov.vn","v2.pcccr.vn","hue.gov.vn","vqgnuichua.vn"):
        add("official-website","https://"+domain+"/","html")
    if env["AI_SURVIVAL_MODEL"]:
        add("gemini-model","https://generativelanguage.googleapis.com/v1beta/models/"+urllib.parse.quote(env["AI_SURVIVAL_MODEL"],safe=""),"model",headers={"x-goog-api-key":env["GEMINI_API_KEY"]} if env["GEMINI_API_KEY"] else {},auth="key")
    # Distinct public control and API requests; never send new provider credentials without confirmation.
    add("network-control","https://example.com/","html")
    secrets=[env[k] for k in KEYS if k!="AI_SURVIVAL_MODEL"]
    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
        list(pool.map(lambda i:test(i,secrets),items))
    token=env["TAVILY_API_KEY"] if args.confirm_free_search else ""
    brave= (env["BRAVE_SEARCH_API_KEY"] or env["BRAVE_API_KEY"]) if args.confirm_free_search else ""
    items.clear()
    for loc in args.locations:
        query=f'"{normalize(loc)}" (landslide OR flood OR closure OR road OR bridge OR trail OR reopening OR repair OR restriction) sourcelang:vietnamese'
        add("gdelt",endpoint("https://api.gdeltproject.org/api/v2/doc/doc",query=query,mode="artlist",format="json",maxrecords=10,timespan="3m"),"gdelt",location=loc)
    terms=" sạt lở đường cầu cấm rừng trekking khắc phục mở lại"
    for loc in args.locations if token else args.locations[:1]:
        post("tavily-search","https://api.tavily.com/search","tavily",{"query":loc+terms,"search_depth":"basic","max_results":5,"include_raw_content":False},auth="bearer" if token else "bearer withheld/absent",headers={"Authorization":"Bearer "+token} if token else {},location=loc)
    # Probe authentication/format only; no publisher extraction without authorization.
    post("tavily-extract-auth","https://api.tavily.com/extract","extract",{"urls":["https://example.com/"],"extract_depth":"basic"},auth="bearer intentionally omitted")
    for loc in args.locations if brave else args.locations[:1]:
        add("brave-search",endpoint("https://api.search.brave.com/res/v1/web/search",q=loc+terms,country="ALL",search_lang="vi",count=5),"brave",headers={"X-Subscription-Token":brave} if brave else {},auth="subscription token" if brave else "token withheld/absent",location=loc)
    for i in items:
        test(i,secrets)
        if i[0]=="gdelt":
            time.sleep(5)

if __name__ == "__main__":
    main()
