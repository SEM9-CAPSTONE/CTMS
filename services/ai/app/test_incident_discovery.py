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
    validate_extraction, temporal_access_validation, ExtractionValidationError, distinct_incident_evidence,
    search_road_tokens,
)
from app.incident_discovery_api import authorized_source_scopes, authorized_sources, authorized_tavily_extract, discover, router, search_lookup_allowed
from fastapi import FastAPI

URL = "https://example.com/independent"
PLACE = "Đèo Sao Bạc|Hải Vân Giả"
PHYSICAL = "Ngày 12/12/2026, đường mòn Đèo Sao Bạc tại tỉnh Hải Vân Giả vẫn bị sạt lở."
COMMERCIAL = "Tại Đèo Sao Bạc, tỉnh Hải Vân Giả, tổ chức tour khi chưa được cấp phép là trái phép."
REOPENED = "Ngày 13/12/2026, đường mòn Đèo Sao Bạc tại tỉnh Hải Vân Giả đã mở lại cho khách."
OLD = "Ngày 12/01/2024, đường mòn Đèo Sao Bạc tại tỉnh Hải Vân Giả vẫn bị sạt lở."


def extractor_for(values):
    async def extract(client, url, content, confirmed, *, authorized, output_tokens=4096):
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
    async def test_chat_web_search_returns_only_dated_public_article_metadata(self):
        from app.incident_discovery_api import ChatWebSearchRequest, chat_web_search

        today = dt.datetime.now(dt.timezone(dt.timedelta(hours=7))).date()
        source = {
            "url": "https://example.com/bach-ma",
            "title": "Báo cáo sạt lở ở Bạch Mã",
            "published_date": today.isoformat(),
            "content": "Provider snippet should never become an answer or a citation.",
        }
        rows = [
            source, source,
            {**source, "url": "https://example.com/old", "published_date": "2025-10-12"},
            {**source, "url": "https://example.com/undated", "published_date": None},
            {**source, "url": "https://facebook.com/posts/1"},
            {**source, "url": "http://localhost/internal"},
        ]
        mock_request = AsyncMock(return_value=({}, httpx.Response(200, json={"results": rows})))
        with patch.dict(os.environ, {"TAVILY_API_KEY": "fixture"}), patch(
            "app.incident_discovery_api.request", mock_request
        ):
            result = await chat_web_search(ChatWebSearchRequest(
                question="Tin sạt lở Bạch Mã hôm nay", window="TODAY",
            ))
        self.assertEqual(result, {"sources": [{
            "url": source["url"], "title": source["title"], "publishedDate": today.isoformat(),
        }]})
        sent = mock_request.await_args.kwargs["json"]
        self.assertFalse(sent["include_raw_content"])
        self.assertFalse(sent["include_answer"])
        self.assertEqual(mock_request.await_count, 1)

    def test_incident_recording_dates_preserve_precision_and_require_incident_context(self):
        from app.incident_discovery import incident_recording_dates
        fact = {"incidentType": "sạt lở", "location": "Km12"}
        self.assertEqual(incident_recording_dates("Sạt lở Km12 xảy ra vào tháng 10 năm 2025.", fact),
                         {"recordedOccurrenceDate": "2025-10"})
        self.assertEqual(incident_recording_dates("Sạt lở Km12 lần đầu được ghi nhận ngày 01/10/2025.", fact),
                         {"initialReportDate": "2025-10-01"})
        self.assertEqual(incident_recording_dates("Sạt lở Km13 xảy ra vào năm 2025. Sạt lở Km12 cập nhật ngày 01/10/2026.", fact), {})

    async def test_uncapped_lookup_and_separate_reference_page(self):
        scope = "Vườn quốc gia Mây Xanh|Tỉnh Sơn Nam"
        road = "đường lên đỉnh Mây Xanh"
        old = [{"url": f"https://archive.gov.vn/{i}", "title": "Mây Xanh Sơn Nam sạt lở Km13"} for i in range(8)]
        reference = {"url": "https://park.example/route", "title": road,
                     "content": "Tỉnh Sơn Nam. Tuyến nối từ Quốc lộ 8 lên đỉnh Mây Xanh."}
        lead = {"url": "https://news.example/local", "title": "Đường dẫn lên đỉnh Mây Xanh",
                "content": "Sạt lở tại vị trí Km7+200. Tỉnh Sơn Nam."}
        async def handler(req):
            items = [reference] if json.loads(req.content).get("time_range") else old + [lead]
            return httpx.Response(200, json={"results": items})
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            result = await discover(client, scope, "fixture-key", {}, spatial_calls=0)
        self.assertNotIn(lead["url"], [c["sourceUrl"] for c in result["candidates"]])
        self.assertEqual(result["searchRoadLookups"][0]["searchRoadTokens"],
                         [dict(scope=scope, road=road, meters=7200, incidentType="sạt lở")])
        self.assertEqual(result["searchCalibrationTokens"], [
            dict(scope=scope, road=road, name="Quốc lộ 8", meters=0, sourceUrl=reference["url"], basis="APPROACH_JUNCTION")])
        self.assertEqual(result["validatedExtractions"], [])
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            queued = await discover(client, scope, "fixture-key", {}, defer_spatial=True, continuation_secret="fixture")
            self.assertEqual(queued["searchRoadLookups"], result["searchRoadLookups"])
            denied = {item["url"]: {"allowDisplayFacts": False} for item in (lead, reference)}
            with patch("app.incident_discovery_api.source_manifest", return_value=denied):
                resumed = await discover(client, scope, "fixture-key", {}, spatial_calls=0,
                                         continuation_token=queued["continuationToken"], continuation_secret="fixture")
            self.assertEqual(resumed["searchRoadLookups"], [])
            self.assertEqual(resumed["searchCalibrationTokens"], [])

    def test_search_road_tokens_are_references_only(self):
        scope = "Đồi Mây|Tỉnh Lam Sơn"
        text = "Đồi Mây, Lam Sơn ghi nhận sạt lở tại Km12+900 trên đường Suối Mây."
        self.assertEqual(search_road_tokens({"content": text}, scope), [
            {"scope": scope, "road": "đường Suối Mây", "meters": 12900, "incidentType": "sạt lở"}
        ])
        self.assertEqual(search_road_tokens({"content": text.replace("sạt lở", "nguy cơ sạt lở")}, scope), [])
        self.assertEqual(search_road_tokens({"content": text.replace("Km12+900", "Km12+9000")}, scope), [])

    def test_title_road_and_single_marker_caption_are_lookup_keys(self):
        scope = "Rừng Mây Tím|Lam Vu"
        row = {"title": "Đường lên đỉnh Rừng Mây Tím, tỉnh Lam Vu", "content": "Điểm sạt lở trên Km12+00 làm hư hỏng mặt đường."}
        self.assertEqual(search_road_tokens(row, scope), [{"scope": scope, "road": "Đường lên đỉnh Rừng Mây Tím", "meters": 12000, "incidentType": "sạt lở"}])
        self.assertEqual(search_road_tokens({**row, "content": row["content"] + " Mốc Km13."}, scope), [])

    async def test_search_only_keeps_calibration_from_nonincident_results(self):
        scope = "Rừng Mây Tím|Lam Vu"
        road = "đường Rừng Mây Tím"
        report = f"Tỉnh Lam Vu, {road} sạt lở tại Km3+500."
        description = f"{road}, tỉnh Lam Vu, có điểm đầu từ Cổng Rừng, điểm cuối là Đài Quan Sát, chiều dài 4 km."
        async def handler(req):
            self.assertEqual(req.url.path, "/search")
            return httpx.Response(200, json={"results": [
                {"url": "https://example.com/incident", "title": report, "content": report},
                {"url": "https://example.org/reference", "title": "Thông tin đường", "content": description},
                {"url": "https://example.net/reference", "title": "Thông tin đường", "content": description},
                {"url": "https://example.edu/wrong", "title": "Thông tin đường", "content": description.replace("Lam Vu", "Nơi Khác")},
            ]})
        with patch.dict(os.environ, {"ROUTE_DISCOVERY_AUTHORIZED_SOURCE_SCOPES": "[]", "ROUTE_DISCOVERY_AUTHORIZED_CONTENT_FILE": ""}):
            async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
                result = await discover(client, scope, "fixture-key", {}, spatial_calls=0)
        self.assertEqual(result["validatedExtractions"], [])
        self.assertEqual(len(result["searchCalibrationTokens"]), 4)
        self.assertEqual({t["meters"] for t in result["searchCalibrationTokens"]}, {0, 4000})
        self.assertEqual({t["sourceUrl"] for t in result["searchCalibrationTokens"]}, {"https://example.org/reference", "https://example.net/reference"})
        self.assertNotIn(description, json.dumps(result, ensure_ascii=False))
        self.assertTrue(all("evidenceReferences" not in t for t in result["searchCalibrationTokens"]))

    def test_source_scopes_require_explicit_rights_and_match_path_boundaries(self):
        rule = {"origin": "https://example.com", "pathPrefix": "/news",
                "permissionRef": "synthetic publisher license",
                "allowExtraction": True, "allowDisplayFacts": True, "allowTavilyExtract": True}
        denied = {**rule, "pathPrefix": "/news/restricted", "allowExtraction": False}
        with patch.dict(os.environ, {"ROUTE_DISCOVERY_AUTHORIZED_SOURCE_SCOPES": json.dumps([rule, denied])}):
            scopes = authorized_source_scopes()
            self.assertEqual(len(scopes), 2)
            self.assertTrue(authorized_tavily_extract("https://example.com/news/new-article", {}, scopes))
            for url in ("https://other.example.com/news/new-article",
                        "https://example.com.evil.test/news/new-article",
                        "https://example.com/newsroom/new-article",
                        "https://example.com/news/restricted/article",
                        "https://example.com/news/%2e%2e/private",
                        "https://example.com/news/../private"):
                self.assertFalse(authorized_tavily_extract(url, {}, scopes))
            article = "https://example.com/news/new-article"
            self.assertFalse(authorized_tavily_extract(article, {article: {"allowExtraction": False}}, scopes))
            self.assertTrue(search_lookup_allowed("https://example.org/other/article", {}, scopes))
            self.assertFalse(search_lookup_allowed("https://example.com/news/restricted/article", {}, scopes))
            self.assertFalse(search_lookup_allowed(article, {article: {"allowDisplayFacts": False}}, scopes))
        for invalid in ([{**rule, "origin": "https://*.example.com"}],
                        [{**rule, "permissionRef": ""}],
                        [{**rule, "pathPrefix": "/news/../"}]):
            with patch.dict(os.environ, {"ROUTE_DISCOVERY_AUTHORIZED_SOURCE_SCOPES": json.dumps(invalid)}):
                self.assertEqual(authorized_source_scopes(), [])
        with patch.dict(os.environ, {"ROUTE_DISCOVERY_AUTHORIZED_SOURCE_SCOPES": json.dumps([{**rule, "validUntil": "2000-01-01"}])}):
            self.assertFalse(authorized_tavily_extract("https://example.com/news/new-article", {}))

    async def test_scoped_grant_extracts_new_article_without_url_manifest_entry(self):
        source = "https://example.com/news/new-article"
        denied = "https://example.com/other/new-article"
        rule = {"origin": "https://example.com", "pathPrefix": "/news",
                "permissionRef": "synthetic publisher license",
                "allowExtraction": True, "allowDisplayFacts": True, "allowTavilyExtract": True}
        calls = []
        def handler(req):
            if req.url.path.endswith("/extract"):
                urls = json.loads(req.content)["urls"]
                calls.extend(urls)
                return httpx.Response(200, json={"results": [{"url": source, "raw_content": PHYSICAL}]})
            return httpx.Response(200, json={"results": [
                {"url": source, "title": PHYSICAL}, {"url": denied, "title": PHYSICAL},
            ]})
        place_name, administration = PLACE.split("|")
        extractor = extractor_for({"location": place_name, "administrativeArea": administration,
                                   "incidentType": "sạt lở", "physicalCondition": "bị sạt lở",
                                   "currentStatus": "PERSISTING", "statusObservedDate": "2026-12-12"})
        with patch.dict(os.environ, {"ROUTE_DISCOVERY_AUTHORIZED_SOURCE_SCOPES": json.dumps([rule])}), \
             patch("app.incident_discovery_api.source_manifest", return_value={}):
            async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
                result = await discover(client, PLACE, "fixture-key", {}, confirmed=True,
                                        extractor=extractor, spatial_calls=0, allow_provider_extract=True)
        self.assertEqual(calls, [source])
        self.assertTrue(result["validatedExtractions"], [
            (c["sourceUrl"], c["extractionStatus"]) for c in result["candidates"]
        ])
        self.assertEqual(result["validatedExtractions"][0]["sourceUrl"], source)
        self.assertEqual(len(result["validatedExtractions"][0]["sourcePermissionId"]), 64)
        self.assertEqual(next(c for c in result["candidates"] if c["sourceUrl"] == denied)["extractionStatus"],
                         "NO_AUTHORIZED_CONTENT")
        self.assertNotIn(PHYSICAL, json.dumps(result, ensure_ascii=False))

    async def test_parent_sources_do_not_displace_other_categories(self):
        place = "Đỉnh Vân Hạc|Tỉnh Ngọc Sơn|Rừng Ánh Bạc"
        def handler(req):
            query = json.loads(req.content)["query"]
            if "tour trekking" in query:
                rows = [{"url": f"https://example.com/tour-{i}", "title": "Rừng Ánh Bạc tỉnh Ngọc Sơn: cấm tổ chức tour trái phép"} for i in range(10)]
                rows[9]["url"] = "https://example.gov.vn/notice"
            elif "Rừng Ánh Bạc" in query:
                rows = [{"url": "https://example.com/landslide", "title": "Rừng Ánh Bạc tỉnh Ngọc Sơn sạt lở Km12"}]
            elif "mở lại" in query:
                rows = [{"url": "https://example.com/reopen", "title": "Đỉnh Vân Hạc tỉnh Ngọc Sơn đã mở lại đường"}]
            elif "đóng đường" in query:
                rows = [{"url": "https://example.com/access", "title": "Đỉnh Vân Hạc tỉnh Ngọc Sơn đóng đường"}]
            else:
                rows = []
            return httpx.Response(200, json={"results": rows})
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            result = await discover(client, place, "fixture-key", {})
        self.assertEqual(result["parentAreaStatus"], "RESOLVED")
        self.assertEqual(len(result["candidates"]), 8)
        self.assertEqual(result["candidates"][0]["sourceUrl"], "https://example.gov.vn/notice")
        for signal in ("physicalSearchSignal", "accessSearchSignal", "commercialCandidate", "reopeningSearchSignal"):
            self.assertTrue(any(c[signal] for c in result["candidates"]))
        physical = next(c for c in result["candidates"] if c["physicalSearchSignal"])
        self.assertEqual(physical["mentionedChainageMeters"], [12000])
        self.assertEqual(physical["spatialApplicability"], "UNRESOLVED")
        self.assertEqual(result["validatedExtractions"], [])

    def test_parent_scope_has_its_own_physical_incident_query(self):
        primary = "Trail name|Region name"
        parent = "Park name|Region name"
        plans = query_plan(primary, area_scope=parent)
        self.assertEqual(plans[0]["searchScope"], primary)
        physical = next(p for p in plans if p["intent"] == "PARENT_PHYSICAL_INCIDENT")
        self.assertEqual(physical["searchScope"], parent)
        self.assertIn('Park name', physical["query"])
        self.assertNotIn('Trail name', physical["query"])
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
        self.assertIn('Hải Vân Giả', query_plan(scope)[0]["query"])
        unrelated = await self.run_case(content.replace("Hải Vân Giả", "tỉnh Mây Hồng"), extractor, authorized=False, location=scope)
        self.assertEqual(unrelated["candidates"], [])
        extractor.assert_not_awaited()

    async def test_irrelevant_and_ambiguous_and_negative(self):
        extractor = AsyncMock()
        for content, location, expected in [
            (PHYSICAL.replace("Hải Vân Giả", "Mây Hồng"), PLACE, "FILTERED_RESULTS"),
            ("Đèo Sao Bạc tại tỉnh Hải Vân Giả có cảnh đẹp.", PLACE, "FILTERED_RESULTS"),
            (PHYSICAL, "Đèo Sao Bạc", "LOCATION_UNCONFIRMED"),
        ]:
            result = await self.run_case(content, extractor, location=location)
            self.assertEqual(result["status"], expected)
            self.assertEqual(result["candidates"], [])
        extractor.assert_not_awaited()

    async def test_discovery_retains_separate_or_missing_administration_without_geographic_proof(self):
        for content, geographic in [
            ("Đèo Sao Bạc sạt lở. Địa bàn tỉnh Hải Vân Giả.", "ADMIN_CONTEXT_SEPARATE"),
            ("Đèo Sao Bạc sạt lở tại Km3.", "ADMIN_CONTEXT_UNRESOLVED"),
        ]:
            extractor = AsyncMock()
            result = await self.run_case(content, extractor, authorized=False)
            self.assertEqual(result["status"], "AVAILABLE")
            self.assertEqual(result["candidates"][0]["geographicStatus"], geographic)
            self.assertEqual(result["candidates"][0]["spatialApplicability"], "UNRESOLVED")
            self.assertEqual(result["validatedExtractions"], [])
            extractor.assert_not_awaited()

    async def test_runtime_diagnostics_url_and_filter_counts_and_no_snippets(self):
        diagnostics = []
        rows = [
            {"url": URL + "?utm_source=tracking", "title": "Đèo Sao Bạc sạt lở"},
            {"url": URL + "?id=42", "title": "Đèo Sao Bạc sạt lở"},
            {"url": URL + "?token=secret", "title": "Đèo Sao Bạc sạt lở"},
            {"url": URL, "title": "Đèo Sao Bạc sạt lở"},
            {"url": URL + "-wrong", "title": "Đèo Sao Bạc tỉnh Mây Hồng sạt lở"},
            {"url": URL + "-scenic", "title": "Đèo Sao Bạc có cảnh đẹp"},
        ]
        async with httpx.AsyncClient(transport=httpx.MockTransport(lambda _: httpx.Response(200, json={"results": rows}))) as client:
            result = await discover(client, PLACE, "fixture-key", {}, confirmed=False, diagnostics=diagnostics.append)
        self.assertEqual({c["sourceUrl"] for c in result["candidates"]}, {URL, URL + "?id=42"})
        self.assertEqual(len([d for d in diagnostics if not d["intent"].startswith("SPATIAL_")]), 5)
        self.assertEqual(result["spatialFollowup"]["completed"], 2)
        for d in diagnostics:
            self.assertEqual((d["rawResultCount"], d["afterUrlFilter"], d["acceptedCount"], d["rejectedCount"]), (6,5,2,4))
            self.assertEqual(d["attempts"][0]["http"], 200)
            self.assertNotIn("token=secret", str(d))
            self.assertNotIn("Đèo Sao Bạc tỉnh Mây Hồng sạt lở", str(d))

    async def test_fallback_is_bounded_unicode_preserved_and_zero_distinguished(self):
        queries = []
        async def response(req):
            queries.append(json.loads(req.content)["query"])
            return httpx.Response(200, json={"results": []})
        async with httpx.AsyncClient(transport=httpx.MockTransport(response)) as client:
            result = await discover(client, PLACE, "fixture-key", {}, diagnostics=lambda _: None)
        self.assertEqual(result["status"], "NO_RAW_RESULTS")
        self.assertEqual(len(queries), 7)
        self.assertIn("Đèo Sao Bạc", queries[0])
        self.assertTrue(any("landslide" in query for query in queries))
        self.assertEqual(result["searchCounts"]["completed"], 7)

    async def test_historical_and_reopening_leads_do_not_assert_current_access(self):
        rows = [{"url": URL + "-old", "title": "Đèo Sao Bạc đóng đường", "published_date": "2024-01-12"},
                {"url": URL + "-new", "title": "Đèo Sao Bạc mở lại đường", "published_date": "2026-12-13"}]
        async with httpx.AsyncClient(transport=httpx.MockTransport(lambda _: httpx.Response(200, json={"results": rows}))) as client:
            result = await discover(client, PLACE, "fixture-key", {})
        self.assertEqual(len(result["candidates"]), 2)
        self.assertTrue(all(c["verificationStatus"] == "UNVERIFIED" for c in result["candidates"]))
        self.assertEqual(result["validatedExtractions"], [])

    async def test_provider_unavailable(self):
        extractor = AsyncMock()
        result = await self.run_case(PHYSICAL, extractor, status=403)
        self.assertEqual(result["status"], "UNAVAILABLE")
        extractor.assert_not_awaited()

    async def test_partial_search_preserves_successful_source(self):
        diagnostics = []
        def handler(req):
            query = json.loads(req.content)["query"]
            if query.endswith("sạt lở đường"):
                return httpx.Response(200, json={"results": [{"url": URL, "title": PHYSICAL}]})
            return httpx.Response(503)
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            result = await discover(client, PLACE, "fixture-key", {}, diagnostics=diagnostics.append)
        self.assertEqual(result["status"], "PARTIAL")
        self.assertEqual(result["searchCoverage"], "INCOMPLETE")
        self.assertEqual(result["searchCounts"]["completed"], 1)
        self.assertEqual([c["sourceUrl"] for c in result["candidates"]], [URL])
        self.assertEqual(len([d for d in diagnostics if not d["intent"].startswith("SPATIAL_")]), 5)
        self.assertEqual(result["spatialFollowup"]["status"], "INCOMPLETE")
        self.assertEqual(result["validatedExtractions"], [])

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

    async def test_native_multi_incident_schema_independent_validation(self):
        road = "đường mòn Đèo Sao Bắc"
        lines = [f"sạt lở tại Km{marker} trên {road}, tỉnh Hải Vân Giả." for marker in ("12+00", "12+900")]
        content = "\n".join(lines)
        index = build_evidence_index(content, URL)
        items = []
        for marker, span in zip(("12+00", "12+900"), index):
            values = {"incidentType": "sạt lở", "location": "Km" + marker,
                      "affectedRoadOrTrail": road, "administrativeArea": "Hải Vân Giả"}
            items.append({**{f: values.get(f) for f in MODEL_FIELDS},
                          "sourceUrl": URL, "evidenceReferences": {
                              f: [span] if f in values else [] for f in MODEL_FIELDS}})
        invalid = {**items[0], "location": "Km99"}
        calls = []
        def handler(req):
            calls.append(req.url.path)
            if req.url.path.endswith(":countTokens"):
                return httpx.Response(200, json={"totalTokens": 400})
            schema = json.loads(req.content)["generationConfig"]["responseSchema"]
            self.assertEqual(schema["required"], ["incidents"])
            self.assertEqual(schema["properties"]["incidents"]["maxItems"], 3)
            self.assertEqual(set(schema["properties"]["incidents"]["items"]["properties"]["evidenceReferences"]["required"]), set(MODEL_FIELDS))
            return httpx.Response(200, json={"candidates": [{"finishReason": "STOP", "content": {
                "parts": [{"text": json.dumps({"incidents": [*items, invalid]}, ensure_ascii=False)}]}}]})
        with patch.dict(os.environ, {"AI_SURVIVAL_PROVIDER": "gemini", "AI_SURVIVAL_MODEL": "gemini-3.5-flash-lite",
                                      "GEMINI_API_KEY": "fixture-only", "AI_SURVIVAL_LLM_TIMEOUT_MS": "10000",
                                      "GEMINI_QUOTA_REDIS_URL": "", "AI_SURVIVAL_TOKEN_COUNT_CACHE_ENABLED": "false"}):
            result = await gemini_extract(None, URL, content, True, authorized=True, multiple=True,
                                          transport=httpx.MockTransport(handler))
        self.assertEqual(len(calls), 2)
        self.assertEqual(result["validationDecision"], "ACCEPTED")
        self.assertEqual(result["rejectedIncidentCount"], 1)
        self.assertEqual([item["extracted"]["location"] for item in result["incidents"]], ["Km12+00", "Km12+900"])

    def test_multi_incident_rejects_status_borrowed_from_other_event_anchor(self):
        first = {"extracted": {"location": "Km12+00", "currentStatus": "PERSISTING"},
                 "evidenceReferences": {"location": ["A"], "currentStatus": ["B"]}}
        second = {"extracted": {"location": "Km12+900", "currentStatus": "PERSISTING"},
                  "evidenceReferences": {"location": ["B"], "currentStatus": ["B"]}}
        self.assertEqual(distinct_incident_evidence([first, second]), [second])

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
