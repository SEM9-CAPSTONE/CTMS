"""Read-only provider verification. Run in the existing CTMS AI environment.
No GDELT requests, no production integration, no raw publisher content persisted.
"""
import argparse
import asyncio
import datetime as dt
import email.utils
import hashlib
import json
import math
import os
import re
import sys
import time
import unicodedata
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
from xml.etree import ElementTree

import httpx
from dotenv import load_dotenv

SEARCH = "https://api.tavily.com/search"
EXTRACT = "https://api.tavily.com/extract"
BRAVE = "https://api.search.brave.com/res/v1/web/search"
SITES = ("https://chinhphu.vn/", "https://drvn.gov.vn/", "https://kiemlam.org.vn/",
         "https://vnforest.gov.vn/", "https://v2.pcccr.vn/", "https://hue.gov.vn/",
         "https://vqgnuichua.vn/")
RSS = "https://congbao.chinhphu.vn/cac-van-ban-moi-ban-hanh.rss"
SCRIPT = globals().get("__file__", "")
ROOT = (Path(SCRIPT).resolve().parents[1] if SCRIPT and not SCRIPT.startswith("<") else Path.cwd())
sys.path.insert(0, str(ROOT / "services" / "ai"))
from app.incident_discovery import *  # Re-export shared pilot helpers for the diagnostic CLI.


async def official(client, url, kind, method="GET", **kwargs):
    row, res = await request(client, method, url, retries=0, **kwargs)
    row.update(provider="official", serviceType=kind, usableRecords=None, requestParameters=kwargs.get("params") or kwargs.get("data"))
    if res is None or not res.is_success:
        return row
    try:
        if kind == "website":
            row.update(status="PARTIALLY_VERIFIED", sample={"html": "html" in res.headers.get("content-type", "").lower()},
                       note="Website access only; no public API verified")
        elif kind == "rss":
            root = ElementTree.fromstring(res.content)
            items = root.findall("./channel/item") if root.tag == "rss" else root.findall("{*}entry") if root.tag.endswith("feed") else None
            if items is None:
                raise ValueError("Not RSS or Atom")
            dates = [x.findtext("pubDate") or x.findtext("{*}updated") for x in items]
            row.update(status="PARTIALLY_VERIFIED" if items else "NO_RELEVANT_DATA", usableRecords=len(items),
                       sample={"root": root.tag, "publicationDates": [d for d in dates if d][:5]},
                       note="RSS terms restricted to individuals/non-profit; CTMS use not cleared")
        else:
            data = res.json()
            if kind == "wfs":
                records = data["features"]
                if not isinstance(records, list):
                    raise ValueError("Not a feature list")
                usable = [r for r in records if isinstance(r, dict) and (r.get("geometry") or {}).get("type") in ("Polygon", "MultiPolygon")]
                sample = {"geometryTypes": sorted({r["geometry"]["type"] for r in usable})}
            else:
                if not isinstance(data, list):
                    raise ValueError("Not a list")
                fields = ("commune_id", "thoigian", "ngay_capnhat", "nguycosatlo", "nguycoluquet") if kind == "nchmf" else ("id", "name_vn", "lon", "lat")
                usable = [r for r in data if isinstance(r, dict) and all(r.get(f) not in (None, "") for f in fields)]
                if kind == "vndms":
                    def valid_coord(r):
                        try:
                            return 102 <= float(r["lon"]) <= 110 and 8 <= float(r["lat"]) <= 24
                        except (ValueError, TypeError):
                            return False
                    usable = [r for r in usable if valid_coord(r)]
                sample = {"fields": list(fields), "dates": [r.get("ngay_capnhat" if kind == "nchmf" else "time_start") for r in usable[:3]]}
            row.update(status="PARTIALLY_VERIFIED" if usable else "NO_RELEVANT_DATA", returnedRecords=len( data["features"] if kind == "wfs" else data),
                       usableRecords=len(usable), sample=sample, rights="USAGE_RIGHTS_UNCONFIRMED")
    except (KeyError, ValueError, TypeError, AttributeError, ElementTree.ParseError):
        row["status"] = "INVALID_RESPONSE"
    return row


async def review_route_context(client, base, token, query, choose, reports):
    """Read-only operator pilot over existing Location Resolution and Route Safety.
    Selection is explicit; report text never creates spatial assertions or edits gates.
    """
    result = {"location": "UNVERIFIED", "routeAccess": "UNVERIFIED", "tripCommercialDecision": "HOLD",
              "commercialBlocksRouteGeometrySave": False, "reportedRestrictions": [
                  r["extracted"]["commercialRestriction"] for r in reports
                  if r.get("extracted", {}).get("commercialRestriction")]}
    async def post(path, payload):
        response = await client.post(base + path, json=payload, headers={"Authorization": "Bearer " + token})
        response.raise_for_status()
        data = response.json()
        if not isinstance(data, dict):
            raise ValueError("Invalid API contract")
        return data
    try:
        resolved = await post("/trekking-routes/locations/resolve", {"query": query})
        result["location"] = resolved["state"]
        items = resolved.get("items", [])
        if resolved["state"] not in ("LOCATION_AMBIGUOUS", "SELECTION_REQUIRED") or not items:
            return result
        selected = choose("location", items)
        if type(selected) is not int or not 0 <= selected < len(items):
            return result
        place = items[selected]
        suggestions = await post("/trekking-routes/suggestions", {"token": place["token"]})
        if suggestions.get("location") != "LOCATION_CONFIRMED":
            return result
        result["location"] = "LOCATION_CONFIRMED"
        result["locationLabel"] = place["label"]
        routes = suggestions.get("items", [])
        result["routeDiscovery"] = suggestions.get("state")
        if not routes:
            return result
        selected = choose("route", routes)
        if type(selected) is not int or not 0 <= selected < len(routes):
            return result
        route = routes[selected]
        analysis = await post("/route-safety/analyze", {"geometry": route["geometry"]})
        eligibility = analysis["eligibility"]
        result["existingRouteSafety"] = {
            "designStatus": eligibility["designStatus"], "operationStatus": eligibility["operationStatus"],
            "existingGate": eligibility["existingGate"], "coverage": analysis["coverage"],
        }
    except (httpx.HTTPError, ValueError, KeyError, TypeError, IndexError):
        result["reviewStatus"] = "UNVERIFIED"
    return result


def operator_choose(kind, items):
    print("Chọn địa danh:" if kind == "location" else "Chọn tuyến:", file=sys.stderr)
    for i, item in enumerate(items):
        print(f"{i+1}. {item.get('label') or item.get('name') or 'Chưa có tên'}", file=sys.stderr)
    try:
        print("Nhập số (0 để bỏ qua): ", file=sys.stderr, end="", flush=True)
        return int(input()) - 1
    except (EOFError, ValueError):
        return -1


async def local_content_pilot(args):
    # Operator explicitly attests the URL and local file are independently authored or authorized.
    if args.env_file:
        # Explicit operator selection takes precedence over stale shell credentials.
        load_dotenv(args.env_file, override=True)
    else:
        load_dotenv(ROOT / ".env", override=False)
    reports = []
    for url, filename in args.authorized_content:
        content = Path(filename).read_bytes()
        if not content or len(content) > 18000:
            raise ValueError("Authorized content must be 1–18000 UTF-8 bytes; no truncation")
        row = await gemini_extract(None, url, content.decode("utf-8"), args.confirm_free_gemini,
                                   authorized=True, include_rejected_candidate=True)
        row["locationCandidates"] = [
            {"query": query, "status": geographic_relevance({"url": url, "content": content.decode("utf-8")}, query)}
            for query in args.locations]
        reports.append(row)
    result = {"checks": reports, "routeAccess": "UNVERIFIED", "tripCommercialDecision": "HOLD"}
    if args.review_local_api:
        # Only loopback is allowed: the operator's Host token is never sent to another machine.
        token = os.getenv("CTMS_PILOT_HOST_TOKEN")
        if not token:
            result["reviews"] = [{"reviewStatus": "HOST_TOKEN_REQUIRED", "routeAccess": "UNVERIFIED"}]
        else:
            async with httpx.AsyncClient(timeout=180, trust_env=False, follow_redirects=False) as client:
                result["reviews"] = [await review_route_context(client, args.review_local_api, token, q.split("|")[0],
                                     operator_choose, reports) for q in args.locations]
    serialized = json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False)
    for name in (*SECRET_NAMES, "CTMS_PILOT_HOST_TOKEN"):
        if os.getenv(name):
            serialized = serialized.replace(os.environ[name], "<redacted>")
    print(serialized.encode("utf-8", errors="backslashreplace").decode("utf-8"))


async def main(args):
    if args.env_file:
        load_dotenv(args.env_file, override=False)
    else:
        load_dotenv(ROOT / ".env", override=False)
    tavily, brave = os.getenv("TAVILY_API_KEY"), os.getenv("BRAVE_SEARCH_API_KEY") or os.getenv("BRAVE_API_KEY")
    report = {"timestamp": dt.datetime.now(dt.timezone.utc).isoformat(), "locations": args.locations,
              "credentialsPresent": {"tavily": bool(tavily), "brave": bool(brave), "gemini": bool(os.getenv("GEMINI_API_KEY"))},
              "gdelt": {"status": "NO_GO_PRIMARY", "source": "user-reported dev evidence", "connectivity": True, "emptyBachMa": True, "rateLimited": 5, "observedRequests": 6},
              "knownIncidentBenchmarks": args.known_incident, "checks": []}
    checks = report["checks"]
    async with httpx.AsyncClient(timeout=25, follow_redirects=False, headers={"User-Agent": "CTMS-provider-verification/1.0"}) as client:
        providers = () if args.extract_only else (("tavily", tavily, args.confirm_free_tavily), ("brave", brave, args.confirm_free_brave))
        for provider, key, confirmed in providers:
            if provider not in (args.provider or ["tavily"]):
                continue
            stop = None
            cases = [(loc, None) for loc in args.locations] + [tuple(case) for case in args.known_incident]
            for location, known_query in cases:
                area_scope = dict(args.area_scope).get(location)
                plans = query_plan(location, known_query, area_scope) if provider == "tavily" else [None]
                for plan in plans:
                    if stop:
                        checks.append({**skipped(provider, SEARCH if provider == "tavily" else BRAVE, stop, location),
                                       "intent": plan["intent"] if plan else None})
                        continue
                    row = await search(client, provider, key, location, confirmed, known_query, plan)
                    checks.append(row)
                    if row["status"] in ("RATE_LIMITED", "AUTH_REQUIRED", "FREE_QUOTA_UNCONFIRMED", "QUOTA_OR_PLAN_BLOCKED", "HTTP_ERROR", "INVALID_RESPONSE"):
                        stop = "NOT_RUN_AFTER_" + row["status"]
                        continue
                    await asyncio.sleep(2)
        if args.official:
            for url in SITES:
                checks.append(await official(client, url, "website"))
            checks.append(await official(client, RSS, "rss"))
            now = dt.datetime.now(dt.timezone(dt.timedelta(hours=7)))
            checks.append(await official(client, "https://luquetsatlo.nchmf.gov.vn/LayerMapBox/getDSCanhbaoSLLQ", "nchmf", "POST", data={"date": now.strftime("%Y-%m-%d %H:00:00"), "sogiodubao": 6}))
            for year in (now.year, now.year-1):
                checks.append(await official(client, "https://vndms.gov.vn/EventDisaster/Searching", "vndms", params={"year": year, "keyword": ""}))
            checks.append(await official(client, "https://geosllq.vndss.com/geoserversllq/ows", "wfs", params={"service":"WFS", "version":"2.0.0", "request":"GetFeature","typeNames":"cwrs_sllq:bgmap_commune","outputFormat":"application/json","srsName":"CRS:84","bbox":"107.83,16.18,107.86,16.21,CRS:84","count":1000}))
        if not args.authorized_url:
            checks.append(skipped("tavily-extract", EXTRACT, "NO_AUTHORIZED_URL"))
            checks.append(skipped("gemini", "existing CTMS completion", "NO_AUTHORIZED_CONTENT"))
        elif not tavily or not args.confirm_free_tavily:
            checks.append(skipped("tavily-extract", EXTRACT, "AUTH_REQUIRED" if not tavily else "FREE_QUOTA_UNCONFIRMED"))
            checks.append(skipped("gemini", "existing CTMS completion", "NO_AUTHORIZED_CONTENT"))
        else:
            urls = list(dict.fromkeys(args.authorized_url))
            row, res = await request(client, "POST", EXTRACT, headers={"Authorization":"Bearer "+tavily},
                                     json={"urls": urls, "extract_depth": "basic", "format": "text", "include_published_date": True})
            row.update(provider="tavily-extract", usableRecords=None, authorizedUrls=urls)
            checks.append(row)
            if res is not None and res.is_success:
                try:
                    data = res.json()
                    records = data["results"]
                    if not isinstance(records, list):
                        raise ValueError("Invalid results")
                    valid = [r for r in records if isinstance(r, dict) and r.get("url") in urls and isinstance(r.get("raw_content"), str) and r["raw_content"].strip()]
                    row.update(status="PARTIALLY_VERIFIED" if valid else "NO_RELEVANT_DATA", usableRecords=len(valid),
                               sample=[{"url":public_url(r["url"]), "textLength":len(r["raw_content"]), "publishedDate":r.get("published_date")} for r in valid],
                               failedCount=len(data.get("failed_results", [])))
                    for r in valid:
                        checks.append(await gemini_extract(client, r["url"], r["raw_content"], args.confirm_free_gemini, authorized=True))
                    if not valid:
                        checks.append(skipped("gemini", "existing CTMS completion", "NO_AUTHORIZED_CONTENT"))
                except (KeyError, ValueError, TypeError, AttributeError):
                    row["status"] = "INVALID_RESPONSE"
                    checks.append(skipped("gemini", "existing CTMS completion", "NO_AUTHORIZED_CONTENT"))
            else:
                checks.append(skipped("gemini", "existing CTMS completion", "NO_AUTHORIZED_CONTENT"))
    report["possibleDuplicateIncidents"] = incident_review_groups([row["extracted"] for row in checks if "extracted" in row])
    serialized = json.dumps(report, ensure_ascii=True, indent=2, allow_nan=False)
    for name in SECRET_NAMES:
        secret = os.getenv(name)
        if secret:
            serialized = serialized.replace(secret, "<redacted>")
    print(serialized)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("locations", nargs="+", help="Destination or destination|province")
    p.add_argument("--env-file")
    p.add_argument("--confirm-free-tavily", action="store_true")
    p.add_argument("--confirm-free-brave", action="store_true")
    p.add_argument("--confirm-free-gemini", action="store_true")
    p.add_argument("--official", action="store_true")
    p.add_argument("--provider", choices=("tavily", "brave"), action="append", help="Restrict discovery providers; default Tavily only")
    p.add_argument("--extract-only", action="store_true", help="Skip discovery; test only explicitly authorized URLs")
    p.add_argument("--authorized-content", action="append", nargs=2, default=[], metavar=("URL", "UTF8_FILE"),
                   help="Local independently authored or authorized text; skips ALL discovery and extraction providers")
    p.add_argument("--review-local-api", choices=("http://localhost:3000/api", "http://127.0.0.1:3000/api"),
                   help="Optional read-only Host review via local CTMS API; reads CTMS_PILOT_HOST_TOKEN")
    p.add_argument("--authorized-url", action="append", default=[], help="Exact HTTPS URL; operator confirms rights to retrieve, process with Gemini and retain evidence")
    p.add_argument("--known-incident", nargs=2, metavar=("DESTINATION", "QUERY"), action="append", default=[], help="Additional targeted benchmark supplied at runtime")
    p.add_argument("--area-scope", nargs=2, metavar=("DESTINATION", "AREA|ADMIN"), action="append", default=[],
                   help="Confirmed parent area and administration for commercial-permission discovery")
    args = p.parse_args()
    if len(args.authorized_url) > 5 or any(not u.startswith("https://") or public_url(u) != u for u in args.authorized_url):
        p.error("Provide at most five authorized HTTPS URLs without credentials, query or fragment")
    if args.authorized_content:
        if args.authorized_url or args.official or len(args.authorized_content) > 5 or any(
                not url.startswith("https://") or public_url(url) != url for url, _ in args.authorized_content):
            p.error("Use at most five authorized local content files with exact HTTPS source URLs; no other providers")
        asyncio.run(local_content_pilot(args))
        sys.exit(0)
    if args.review_local_api:
        p.error("--review-local-api requires --authorized-content")
    if args.extract_only and not args.authorized_url:
        p.error("--extract-only requires --authorized-url")
    asyncio.run(main(args))
