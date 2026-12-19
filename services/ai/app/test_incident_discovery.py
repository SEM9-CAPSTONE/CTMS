import datetime as dt
import json
import os
import tempfile
from pathlib import Path
from functools import partial
import unittest
from unittest.mock import AsyncMock, patch

import httpx

from app.incident_discovery import (
    MODEL_FIELDS, build_evidence_index, gemini_extract, query_plan, resolve_evidence_references,
    validate_extraction, temporal_access_validation, ExtractionValidationError,
)
from app.incident_discovery_api import authorized_sources, discover, router
from fastapi import FastAPI

URL = "https://example.com/independent"
PLACE = "Đèo Sao Bạc|Hải Vân Giả"
PHYSICAL = "Ngày 12/12/2026, đường mòn Đèo Sao Bạc tại tỉnh Hải Vân Giả vẫn bị sạt lở."
COMMERCIAL = "Tại Đèo Sao Bạc, tỉnh Hải Vân Giả, tổ chức tour khi chưa được cấp phép là trái phép."
REOPENED = "Ngày 13/12/2026, đường mòn Đèo Sao Bạc tại tỉnh Hải Vân Giả đã mở lại cho khách."
OLD = "Ngày 12/01/2024, đường mòn Đèo Sao Bạc tại tỉnh Hải Vân Giả vẫn bị sạt lở."


def extractor_for(values):
    async def extract(client, url, content, confirmed, *, authorized):
        assert confirmed and authorized
        index = build_evidence_index(content, url)
        refs = {field: [next(iter(index))] if field in values else [] for field in MODEL_FIELDS}
        candidate = {field: values.get(field) for field in MODEL_FIELDS}
        candidate.update(sourceUrl=url, evidenceReferences=refs)
        try:
            resolved, _ = resolve_evidence_references(candidate, url, content, index)
            parsed = validate_extraction(resolved, url, content)
        except ExtractionValidationError:
            return {"validationDecision": "REJECTED", "rejectedCandidate": candidate}
        return {"validationDecision": "ACCEPTED", "extracted": parsed,
                "accessValidation": temporal_access_validation(parsed, dt.date(2026, 12, 19))}
    return AsyncMock(side_effect=extract)


class DiscoveryTests(unittest.IsolatedAsyncioTestCase):
    def test_parent_scope_has_its_own_physical_incident_query(self):
        primary = "Trail name|Region name"
        parent = "Park name|Region name"
        plans = query_plan(primary, area_scope=parent)
        self.assertEqual(plans[0]["searchScope"], primary)
        physical = next(p for p in plans if p["intent"] == "PARENT_PHYSICAL_INCIDENT")
        self.assertEqual(physical["searchScope"], parent)
        self.assertIn('"Park name"', physical["query"])
        self.assertNotIn('"Trail name"', physical["query"])
        self.assertFalse(any(p["intent"] == "PARENT_PHYSICAL_INCIDENT"
                             for p in query_plan(primary, area_scope=primary)))

    async def run_case(self, content, extractor, *, authorized=True, status=200, location=PLACE):
        async def response(request):
            self.assertEqual(request.url.host, "api.tavily.com")
            return httpx.Response(status, json={"results": [{"url": URL, "title": "Thông báo", "content": content}]})
        async with httpx.AsyncClient(transport=httpx.MockTransport(response)) as client:
            return await discover(client, location, "fixture-key", {URL: content} if authorized else {},
                                  confirmed=True, extractor=extractor)

    async def test_broader_independent_accepted_reports(self):
        base = {"location": "Đèo Sao Bạc", "administrativeArea": "Hải Vân Giả"}
        for content, facts, date_status in [
            (PHYSICAL, {"incidentType": "sạt lở", "physicalCondition": "bị sạt lở", "currentStatus": "PERSISTING",
                        "statusObservedDate": "2026-12-12"}, "RECENT_REPORTED_STATUS_REVIEW"),
            (COMMERCIAL, {"commercialRestriction": "CONDITIONAL", "restrictionScope": "tỉnh Hải Vân Giả"}, "STATUS_DATE_UNKNOWN"),
            (REOPENED, {"accessRestriction": "OPEN", "currentStatus": "RESOLVED", "statusObservedDate": "2026-12-13"},
             "RECENT_REPORTED_STATUS_REVIEW"),
            (OLD, {"incidentType": "sạt lở", "statusObservedDate": "2024-01-12"}, "HISTORICAL_REPORT"),
        ]:
            with self.subTest(content=content):
                extractor = extractor_for({**base, **facts})
                result = await self.run_case(content, extractor)
                self.assertEqual(result["candidates"][0]["verificationStatus"], "UNVERIFIED")
                self.assertEqual(result["validatedExtractions"][0]["temporalStatus"], date_status)
                self.assertNotIn("supportingEvidence", str(result))
                extractor.assert_awaited_once()

    async def test_rejected_candidate_retains_link_only(self):
        extractor = extractor_for({"location": "Đèo Sao Bạc", "administrativeArea": "Hải Vân Giả",
                                   "commercialRestriction": "PROHIBITED"})
        result = await self.run_case(COMMERCIAL, extractor)
        self.assertEqual(result["candidates"][0]["extractionStatus"], "REJECTED")
        self.assertEqual(result["validatedExtractions"], [])
        self.assertNotIn("PROHIBITED", str(result))

    async def test_unauthorized_never_extracted(self):
        extractor = AsyncMock()
        result = await self.run_case(PHYSICAL, extractor, authorized=False)
        self.assertEqual(result["candidates"][0]["extractionStatus"], "NO_AUTHORIZED_CONTENT")
        self.assertEqual(result["validatedExtractions"], [])
        self.assertNotIn(PHYSICAL, str(result))
        extractor.assert_not_awaited()

    async def test_canonical_place_type_and_administrative_prefix_do_not_hide_search_leads(self):
        extractor = AsyncMock()
        scope = "Vườn quốc gia Sao Bạc|Thành phố Hải Vân Giả"
        content = "Tại Sao Bạc, Hải Vân Giả, đường bị sạt lở tại Km9+250."
        result = await self.run_case(content, extractor, authorized=False, location=scope)
        self.assertEqual(result["status"], "AVAILABLE")
        self.assertEqual(result["candidates"][0]["mentionedChainageMeters"], [9250])
        self.assertTrue(result["candidates"][0]["physicalSearchSignal"])
        self.assertEqual(result["validatedExtractions"], [])
        self.assertNotIn(content, str(result))
        self.assertEqual(query_plan(scope)[0]["searchScope"], scope)
        self.assertIn('"Hải Vân Giả"', query_plan(scope)[0]["query"])
        unrelated = await self.run_case(content.replace("Hải Vân Giả", "Mây Hồng"), extractor, authorized=False, location=scope)
        self.assertEqual(unrelated["candidates"], [])
        extractor.assert_not_awaited()

    async def test_irrelevant_and_ambiguous_and_negative(self):
        extractor = AsyncMock()
        for content, location, expected in [
            (PHYSICAL.replace("Hải Vân Giả", "Mây Hồng"), PLACE, "NO_RELEVANT_DATA"),
            ("Đèo Sao Bạc tại tỉnh Hải Vân Giả có cảnh đẹp.", PLACE, "NO_RELEVANT_DATA"),
            (PHYSICAL, "Đèo Sao Bạc", "LOCATION_UNCONFIRMED"),
        ]:
            result = await self.run_case(content, extractor, location=location)
            self.assertEqual(result["status"], expected)
            self.assertEqual(result["candidates"], [])
        extractor.assert_not_awaited()

    async def test_provider_unavailable(self):
        extractor = AsyncMock()
        result = await self.run_case(PHYSICAL, extractor, status=403)
        self.assertEqual(result["status"], "UNAVAILABLE")
        extractor.assert_not_awaited()

    async def test_extraction_unavailable_retains_candidate(self):
        result = await self.run_case(PHYSICAL, AsyncMock(return_value={"validationDecision": "NOT_RUN"}))
        self.assertEqual(result["candidates"][0]["extractionStatus"], "UNAVAILABLE")
        self.assertEqual(result["validatedExtractions"], [])

    async def test_search_to_native_adapter_with_original_source_index(self):
        index = build_evidence_index(PHYSICAL, URL)
        values = {"incidentType": "sạt lở", "location": "Đèo Sao Bạc",
                  "administrativeArea": "Hải Vân Giả", "statusObservedDate": "2026-12-12"}
        candidate = {field: values.get(field) for field in MODEL_FIELDS}
        candidate.update(sourceUrl=URL, evidenceReferences={
            field: [next(iter(index))] if field in values else [] for field in MODEL_FIELDS})
        calls = []
        def handler(req):
            calls.append(req.url.path)
            data = json.loads(req.content)
            if req.url.path.endswith(":countTokens"):
                return httpx.Response(200, json={"totalTokens": 350})
            self.assertEqual(data["generationConfig"]["responseMimeType"], "application/json")
            self.assertEqual(set(data["generationConfig"]["responseSchema"]["properties"]["evidenceReferences"]["required"]),
                             set(MODEL_FIELDS))
            self.assertEqual(json.loads(data["contents"][0]["parts"][0]["text"])["segments"][0]["text"], PHYSICAL)
            return httpx.Response(200, json={"candidates": [{"finishReason": "STOP", "content": {
                "parts": [{"text": json.dumps(candidate, ensure_ascii=False)}]}}]})
        with patch.dict(os.environ, {"AI_SURVIVAL_PROVIDER": "gemini", "AI_SURVIVAL_MODEL": "gemini-3.5-flash-lite",
                                      "GEMINI_API_KEY": "fixture-only", "AI_SURVIVAL_LLM_TIMEOUT_MS": "10000",
                                      "GEMINI_QUOTA_REDIS_URL": "", "AI_SURVIVAL_TOKEN_COUNT_CACHE_ENABLED": "false"}):
            result = await self.run_case(PHYSICAL, partial(gemini_extract, transport=httpx.MockTransport(handler)))
        self.assertEqual(len(calls), 2)
        self.assertEqual(result["validatedExtractions"][0]["incidentType"], "sạt lở")
        self.assertEqual(result["candidates"][0]["verificationStatus"], "UNVERIFIED")

    async def test_rights_manifest_requires_explicit_extraction_and_display_permission(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "fixture-rights.json"
            path.write_text(json.dumps({
                URL: {"content": PHYSICAL, "permissionRef": "independent fixture",
                      "allowExtraction": True, "allowDisplayFacts": True},
                URL + "-no-display": {"content": PHYSICAL, "permissionRef": "independent fixture",
                                    "allowExtraction": True, "allowDisplayFacts": False},
                URL + "-no-proof": {"content": PHYSICAL, "permissionRef": "",
                                  "allowExtraction": True, "allowDisplayFacts": True},
            }), encoding="utf-8")
            with patch.dict(os.environ, {"ROUTE_DISCOVERY_AUTHORIZED_CONTENT_FILE": str(path)}):
                self.assertEqual(authorized_sources(), {URL: PHYSICAL})
                path.write_text("not JSON", encoding="utf-8")
                self.assertEqual(authorized_sources(), {})

    async def test_internal_endpoint_flag_and_auth(self):
        app = FastAPI()
        app.include_router(router)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            with patch.dict(os.environ, {"AI_SURVIVAL_SERVICE_TOKEN": "fixture-token",
                                         "ROUTE_INCIDENT_DISCOVERY_ENABLED": "false"}):
                response = await client.post("/route-incident-discovery", json={"location": PLACE})
                self.assertEqual(response.status_code, 401)
                response = await client.post("/route-incident-discovery", json={"location": PLACE},
                                             headers={"x-ctms-survival-token": "fixture-token"})
                self.assertEqual(response.status_code, 404)
            with patch.dict(os.environ, {"AI_SURVIVAL_SERVICE_TOKEN": "fixture-token",
                                         "ROUTE_INCIDENT_DISCOVERY_ENABLED": "true", "TAVILY_API_KEY": ""}):
                response = await client.post("/route-incident-discovery", json={"location": PLACE},
                                             headers={"x-ctms-survival-token": "fixture-token"})
                self.assertEqual(response.json(), {"status": "UNAVAILABLE", "candidates": [], "validatedExtractions": []})
