"""Bounded, opt-in discovery. Results are advisory, never route/trip decisions."""
import asyncio
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.incident_discovery import (
    exact_phrase, geographic_relevance, gemini_extract, location_parts,
    public_url, query_plan, search, scope_phrase,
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


async def discover(client, location, key, authorized, *, confirmed=False, extractor=gemini_extract):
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
    primary = name + "|" + areas[0]
    parent = areas[1] + "|" + areas[0] if len(areas) == 2 else primary
    plans = query_plan(primary, area_scope=parent)
    try:
        async with asyncio.timeout(9):
            for plan in plans:
                report = await search(client, "tavily", key, plan["searchScope"], True, plan=plan, strict_links=True)
                if report.get("status") in ("PARTIALLY_VERIFIED", "NO_RELEVANT_DATA"):
                    completed += 1
                    for hit in report.get("sample", []):
                        url = hit["url"]
                        if url.startswith("https://") and public_url(url) == url:
                            candidate = hits.setdefault(url, {"sourceUrl": url, "sourceDomain": urlsplit(url).hostname,
                                                 "verificationStatus": "UNVERIFIED",
                                                 "extractionStatus": "NO_AUTHORIZED_CONTENT",
                                                 "commercialCandidate": False,
                                                 "physicalSearchSignal": False, "mentionedChainageMeters": []})
                            candidate["commercialCandidate"] |= bool(hit.get("commercialRestrictionCandidate"))
                            candidate["physicalSearchSignal"] |= bool(hit.get("physicalSearchSignal"))
                            candidate["mentionedChainageMeters"] = sorted(set(candidate["mentionedChainageMeters"] + hit.get("mentionedChainageMeters", [])))[:3]
    except (TimeoutError, httpx.HTTPError):
        pass
    result["candidates"] = list(hits.values())[:6]
    result["status"] = ("AVAILABLE" if completed == len(plans) else "PARTIAL") if hits else (
        "NO_RELEVANT_DATA" if completed == len(plans) else "UNAVAILABLE")
    # Bounded shared budget; prioritize material commercial signals as well as physical reports.
    attempted = 0
    deadline = asyncio.get_running_loop().time() + 25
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


@router.post("/route-incident-discovery", dependencies=[Depends(require_token)])
async def route_incident_discovery(payload: DiscoveryRequest):
    if not enabled():
        raise HTTPException(status_code=404)
    async with httpx.AsyncClient(timeout=4, follow_redirects=False, trust_env=False) as client:
        return await discover(client, payload.location, os.getenv("TAVILY_API_KEY"), authorized_sources(),
                              confirmed=os.getenv("ROUTE_DISCOVERY_GEMINI_CONFIRMED", "").lower() == "true")
