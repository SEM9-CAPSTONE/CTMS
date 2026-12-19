"""Bounded, opt-in discovery. Results are advisory, never route/trip decisions."""
import asyncio
import json
import os
import time
from pathlib import Path
from urllib.parse import urlsplit

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.incident_discovery import (
    exact_phrase, geographic_relevance, gemini_extract, location_parts,
    discovery_url, public_url, query_plan, search, scope_phrase,
)
from app.survival_answers import require_token

router = APIRouter()


def enabled():
    return os.getenv("ROUTE_INCIDENT_DISCOVERY_ENABLED", "") == "true"


def authorized_sources():
    """Operator-managed local manifest, not a crawler or a host upload.
    Each entry must explicitly authorize extraction and display of derived facts.
    Missing/malformed policy fails closed; never send search excerpts to Gemini.
    """
    path = os.getenv("ROUTE_DISCOVERY_AUTHORIZED_CONTENT_FILE")
    if not path:
        return {}
    try:
        with Path(path).open(encoding="utf-8") as stream:
            data = json.loads(stream.read(262145))
        return {
            url: entry["content"] for url, entry in data.items()
            if isinstance(entry, dict) and public_url(url) == url and url.startswith("https://")
            and entry.get("allowExtraction") is True and entry.get("allowDisplayFacts") is True
            and isinstance(entry.get("permissionRef"), str) and entry["permissionRef"].strip()
            and isinstance(entry.get("content"), str) and len(entry["content"].encode("utf-8")) <= 18000
        }
    except (OSError, ValueError, TypeError, AttributeError):
        return {}


def empty(status):
    return {"status": status, "candidates": [], "validatedExtractions": []}


def select_discovery_candidates(candidates, limit=8):
    """Reserve one slot per evidenced category, then fill by quality. Query intent is not evidence."""
    def rank(c):
        return (c.get("sourcePriority") != "GOVERNMENT_DOMAIN_REVIEW",
                {"LOCATION_CANDIDATE_REVIEW": 0, "ADMIN_CONTEXT_SEPARATE": 1}.get(c.get("geographicStatus"), 2),
                not bool(c.get("mentionedChainageMeters")),
                -(int((c.get("sourcePublishedDate") or "0000-00-00")[:10].replace("-", ""))))
    ranked = sorted(candidates, key=rank)
    selected = []
    for category in ("physicalSearchSignal", "accessSearchSignal", "commercialCandidate", "reopeningSearchSignal"):
        if any(c.get(category) for c in selected):
            continue
        match = next((c for c in ranked if c.get(category)), None)
        if match and len(selected) < limit:
            selected.append(match)
    selected.extend(c for c in ranked if c not in selected)
    return sorted(selected[:limit], key=rank)


async def discover(client, location, key, authorized, *, confirmed=False, extractor=gemini_extract,
                   aliases=(), diagnostics=None):
    try:
        name, areas = location_parts(location)
    except ValueError:
        return empty("LOCATION_UNCONFIRMED")
    if not areas or len(areas) > 2 or exact_phrase(name, areas[0]):
        return empty("LOCATION_UNCONFIRMED")
    if not key:
        return empty("UNAVAILABLE")
    result = empty("UNAVAILABLE")
    hits = {}
    completed = 0
    raw_count = 0
    primary = name + "|" + areas[0]
    parent = areas[1] + "|" + areas[0] if len(areas) == 2 else primary
    aliases = tuple(dict.fromkeys(a.strip() for a in aliases if isinstance(a, str) and 3 <= len(a.strip()) <= 120 and "|" not in a))[:5]
    plans = query_plan(primary, area_scope=parent, aliases=aliases)
    deadline = asyncio.get_running_loop().time() + 12
    semaphore = asyncio.Semaphore(3)

    async def execute(plan):
        start = time.monotonic()
        report = {"status": "SEARCH_BUDGET_EXHAUSTED", "attempts": []}
        try:
            async with asyncio.timeout_at(deadline):
                async with semaphore:
                    report = await search(client, "tavily", key, plan["searchScope"], True, plan=plan, strict_links=True)
        except (TimeoutError, httpx.HTTPError):
            pass
        if diagnostics is not None:
            diagnostics({"scope": plan["searchScope"], "intent": plan["intent"], "query": plan["query"],
                         "status": report["status"], "elapsedMs": round((time.monotonic()-start)*1000),
                         "attempts": report.get("attempts", []), "rawResultCount": None, "afterUrlFilter": None,
                         "acceptedCount": None, "rejectedCount": None, "decisions": [], **report.get("filterDiagnostics", {})})
        return report

    def collect(reports):
        nonlocal completed, raw_count
        for report in reports:
            if report.get("status") not in ("PARTIALLY_VERIFIED", "NO_RELEVANT_DATA"):
                continue
            completed += 1
            raw_count += report.get("returnedRecords", 0)
            for hit in report.get("sample", []):
                url = hit["url"]
                if discovery_url(url)[0] != url:
                    continue
                candidate = hits.setdefault(url, {"sourceUrl": url, "sourceDomain": urlsplit(url).hostname,
                                    "verificationStatus": "UNVERIFIED", "spatialApplicability": "UNRESOLVED",
                                    "geographicStatus": hit["geographicStatus"], "sourcePublishedDate": hit.get("publishedDate"),
                                    "extractionStatus": "NO_AUTHORIZED_CONTENT", "commercialCandidate": False,
                                    "physicalSearchSignal": False, "accessSearchSignal": False, "reopeningSearchSignal": False,
                                    "sourcePriority": hit.get("sourcePriority"), "mentionedChainageMeters": [], "searchIntents": [], "searchScopes": []})
                if hit["geographicStatus"] == "LOCATION_CANDIDATE_REVIEW":
                    candidate["geographicStatus"] = hit["geographicStatus"]
                elif candidate["geographicStatus"] == "ADMIN_CONTEXT_UNRESOLVED" and hit["geographicStatus"] == "ADMIN_CONTEXT_SEPARATE":
                    candidate["geographicStatus"] = hit["geographicStatus"]
                if report.get("intent") not in candidate["searchIntents"]:
                    candidate["searchIntents"].append(report.get("intent"))
                scope = report.get("areaScope") or report.get("location")
                if scope and scope not in candidate["searchScopes"]:
                    candidate["searchScopes"].append(scope)
                if not candidate["sourcePublishedDate"]:
                    candidate["sourcePublishedDate"] = hit.get("publishedDate")
                candidate["commercialCandidate"] |= bool(hit.get("commercialRestrictionCandidate"))
                for signal in ("physicalSearchSignal", "accessSearchSignal", "reopeningSearchSignal"):
                    candidate[signal] |= bool(hit.get(signal))
                candidate["mentionedChainageMeters"] = sorted(set(candidate["mentionedChainageMeters"] + hit.get("mentionedChainageMeters", [])))[:3]

    reports = await asyncio.gather(*(execute(plan) for plan in plans))
    collect(reports)
    # Only retry discovery on actual completed searches, never on provider/quota failure alone.
    if not hits and completed and not any(r.get("status") in ("RATE_LIMITED", "AUTH_REQUIRED", "QUOTA_OR_PLAN_BLOCKED") for r in reports) and asyncio.get_running_loop().time() < deadline:
        fallback = query_plan(primary, aliases=aliases, fallback=True)
        plans.extend(fallback)
        collect(await asyncio.gather(*(execute(plan) for plan in fallback)))
    result["candidates"] = select_discovery_candidates(hits.values())
    result["parentAreaStatus"] = "RESOLVED" if len(areas) == 2 else "UNRESOLVED"
    result["searchCoverage"] = "COMPLETE" if completed == len(plans) else "INCOMPLETE"
    result["discoveryVersion"] = 3
    result["candidateRankingVersion"] = 1
    result["searchCounts"] = {"planned": len(plans), "completed": completed, "rawResults": raw_count,
                              "uniqueCandidates": len(hits)}
    result["status"] = ("AVAILABLE" if completed == len(plans) else "PARTIAL") if hits else (
        "UNAVAILABLE" if not completed else "PARTIAL" if completed != len(plans) else
        "FILTERED_RESULTS" if raw_count else "NO_RAW_RESULTS")
    # Bounded shared budget; prioritize material commercial signals as well as physical reports.
    attempted = 0
    deadline = asyncio.get_running_loop().time() + 20
    for candidate in sorted(result["candidates"], key=lambda c: not c.get("commercialCandidate")):
        url = candidate["sourceUrl"]
        content = authorized.get(url)
        if not content:
            continue
        if not any(geographic_relevance({"url": url, "title": "", "content": content}, scope) == "LOCATION_CANDIDATE_REVIEW" for scope in (primary, parent)):
            candidate["extractionStatus"] = "SOURCE_SCOPE_UNVERIFIED"
            continue
        if not confirmed or attempted >= 2 or asyncio.get_running_loop().time() >= deadline:
            candidate["extractionStatus"] = "NOT_RUN"
            continue
        attempted += 1
        try:
            async with asyncio.timeout_at(deadline):
                extraction = await extractor(client, url, content, confirmed, authorized=True)
        except (TimeoutError, httpx.HTTPError):
            candidate["extractionStatus"] = "UNAVAILABLE"
            continue
        decision = extraction.get("validationDecision")
        if decision != "ACCEPTED":
            candidate["extractionStatus"] = "REJECTED" if decision == "REJECTED" else "UNAVAILABLE"
            continue
        facts = extraction["extracted"]
        # Require the extracted place/trail AND administration to match the selected scope;
        # do not use search relevance alone to establish applicability.
        if not (any(scope_phrase(facts.get(f) or "", target) for f in ("location", "affectedRoadOrTrail") for target in (name, areas[1] if len(areas) == 2 else name))
                and scope_phrase(facts.get("administrativeArea") or "", areas[0])):
            candidate["extractionStatus"] = "SOURCE_SCOPE_UNVERIFIED"
            continue
        if not any(facts.get(f) for f in ("incidentType", "physicalCondition", "accessRestriction", "commercialRestriction")):
            candidate["extractionStatus"] = "NO_RELEVANT_FACTS"
            continue
        candidate["extractionStatus"] = "EVIDENCE_VALIDATED"
        # Do not return source content, rejected candidates, or provider diagnostics.
        result["validatedExtractions"].append({
            "sourceUrl": url, "verificationStatus": "EVIDENCE_VALIDATED",
            "temporalStatus": extraction["accessValidation"]["temporalStatus"],
            **{f: facts.get(f) for f in ("incidentType", "physicalCondition", "accessRestriction",
                                       "commercialRestriction", "restrictionScope", "statusObservedDate",
                                       "location", "administrativeArea", "affectedRoadOrTrail", "spatialPrecision",
                                       "effectiveDate", "effectiveUntil", "currentStatus")},
        })
    return result


class DiscoveryRequest(BaseModel):
    location: str = Field(min_length=3, max_length=300)
    aliases: list[str] = Field(default_factory=list, max_length=10)


@router.post("/route-incident-discovery", dependencies=[Depends(require_token)])
async def route_incident_discovery(payload: DiscoveryRequest):
    if not enabled():
        raise HTTPException(status_code=404)
    async with httpx.AsyncClient(timeout=4, follow_redirects=False, trust_env=False) as client:
        return await discover(client, payload.location, os.getenv("TAVILY_API_KEY"), authorized_sources(),
                              confirmed=os.getenv("ROUTE_DISCOVERY_GEMINI_CONFIRMED", "").lower() == "true", aliases=payload.aliases)


async def diagnostic_run(scopes):
    """Operator-only live diagnostic using the exact production discover() path; no extraction."""
    from dotenv import load_dotenv
    parents = Path(__file__).resolve().parents
    if len(parents) > 3:
        load_dotenv(parents[3] / ".env")
    load_dotenv()
    async with httpx.AsyncClient(timeout=4, follow_redirects=False, trust_env=False) as client:
        for scope in scopes:
            queries = []
            result = await discover(client, scope, os.getenv("TAVILY_API_KEY"), {}, confirmed=False, diagnostics=queries.append)
            print(json.dumps({"scope": scope, "queries": queries, "result": result}, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description="Run bounded live incident discovery without publisher content or Gemini calls")
    parser.add_argument("scopes", nargs="+", help="Confirmed place|administration[|parent] search scopes")
    asyncio.run(diagnostic_run(parser.parse_args().scopes))
