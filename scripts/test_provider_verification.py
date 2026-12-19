"""Offline tests of the diagnostics, not provider or deployed runtime evidence."""
import importlib.util
import datetime as dt
import json
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

import httpx


def load(name):
    path = Path(__file__).with_name(name + ".py")
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


probe = load("probe-incident-search")
runtime = load("verify-route-safety-runtime")


def referenced_fixture(result, url, content):
    """Test-only conversion of a deliberately authored valid quote fixture."""
    index = probe.build_evidence_index(content, url)
    refs = {f: [] for f in probe.MODEL_FIELDS}
    for field in probe.MODEL_FIELDS:
        quote = result["supportingEvidence"][field]
        if quote is None:
            continue
        matches = [span["id"] for span in index.values() if quote in span["text"]]
        if not matches:
            raise AssertionError(f"Fixture quote not in a source segment: {field}")
        refs[field] = matches[0:1]
    return {**{f: result[f] for f in (*probe.MODEL_FIELDS, "sourceUrl")}, "evidenceReferences": refs}


class ProviderTests(unittest.IsolatedAsyncioTestCase):
    async def test_missing_key_makes_no_request(self):
        client = AsyncMock()
        row = await probe.search(client, "tavily", None, "Tà Cú", True)
        self.assertEqual(row["status"], "AUTH_REQUIRED")
        client.request.assert_not_called()

    async def test_free_confirmation_required(self):
        client = AsyncMock()
        row = await probe.search(client, "brave", "dummy", "Núi Bà Đen", False)
        self.assertEqual(row["status"], "FREE_QUOTA_UNCONFIRMED")
        client.request.assert_not_called()

    async def test_bounded_retry_and_no_content_retention_for_brave(self):
        requests = []
        def handler(req):
            requests.append(req)
            if len(requests) == 1:
                return httpx.Response(429, headers={"Retry-After": "2"})
            return httpx.Response(200, json={"web": {"results": [{"title": "Tà Cú sạt lở", "url": "https://example.com/a", "description":"Đường bị sạt lở"}]}})
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            with patch.object(probe.asyncio, "sleep", new=AsyncMock()):
                row = await probe.search(client, "brave", "dummy", "Tà Cú", True)
        self.assertEqual(row["usableIncidentCandidates"], 1)
        self.assertEqual([r["http"] for r in row["attempts"]], [429, 200])
        self.assertNotIn("example.com", str(row))
        self.assertNotIn("dummy", str(row))

    async def test_long_retry_after_respected(self):
        def handler(req):
            return httpx.Response(429, headers={"Retry-After": "60"})
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            row, _ = await probe.request(client, "GET", probe.BRAVE)
        self.assertEqual(len(row["attempts"]), 1)
        self.assertEqual(row["status"], "RATE_LIMITED")

    async def test_candidates_are_not_all_results(self):
        rows = [{"title":"Bạch Mã sạt lở", "url":"https://example.com/a?private=foo", "content":"Đường hư hỏng"},
                {"title":"Bạch Mã tham quan", "url":"https://example.com/b"},
                {"title":"Tà Cú sạt lở", "url":"https://example.com/c"}]
        returned, valid, hits = probe.candidates({"results":rows}, "tavily", "Bach Ma|Hue")
        self.assertEqual((returned, valid, len(hits)), (3, 3, 1))
        self.assertEqual(hits[0]["url"], "https://example.com/a")

    async def test_http_200_empty_is_not_verified(self):
        async with httpx.AsyncClient(transport=httpx.MockTransport(lambda req: httpx.Response(200, json={"results":[]}))) as client:
            row = await probe.search(client, "tavily", "dummy", "Bạch Mã", True)
        self.assertEqual(row["status"], "NO_RELEVANT_DATA")

    async def test_official_website_not_api(self):
        async with httpx.AsyncClient(transport=httpx.MockTransport(lambda req: httpx.Response(200, headers={"content-type":"text/html"}, text="<html/>"))) as client:
            row = await probe.official(client, "https://example.com/", "website")
        self.assertEqual(row["status"], "PARTIALLY_VERIFIED")
        self.assertIsNone(row["usableRecords"])

    async def test_non_json_returns_invalid_response(self):
        async with httpx.AsyncClient(transport=httpx.MockTransport(lambda req: httpx.Response(200, text="<html/>"))) as client:
            row = await probe.search(client, "tavily", "dummy", "Bạch Mã", True)
        self.assertEqual(row["status"], "INVALID_RESPONSE")

    def test_gemini_requires_exact_evidence_and_no_coordinates(self):
        url = "https://example.com/article"
        result = {f:None for f in probe.FIELDS}
        result.update(sourceUrl=url, supportingEvidence={f:None for f in probe.FIELDS})
        self.assertEqual(probe.validate_extraction(result, url, "Đường hư hỏng"), result)
        result["physicalCondition"] = "hư hỏng"
        result["supportingEvidence"]["physicalCondition"] = "Đường hư hỏng"
        probe.validate_extraction(result, url, "Đường hư hỏng")
        result["supportingEvidence"]["physicalCondition"] = "not present"
        with self.assertRaises(ValueError):
            probe.validate_extraction(result, url, "Đường hư hỏng")
        result["coordinates"] = [0, 0]
        with self.assertRaises(ValueError):
            probe.validate_extraction(result, url, "Đường hư hỏng")


class RuntimeTests(unittest.TestCase):
    def route(self):
        warning = {"status":"WARNING", "message":"Đường hư hỏng", "code":"NOTICE"}
        return {"name":"Bạch Mã", "eligible":True, "assessmentAvailable":True, "coverage":"PARTIAL",
                "assessedAt":"2026-12-17", "assessment":"WARNING", "designStatus":"UNVERIFIED",
                "operationStatus":"UNVERIFIED", "findings":[warning], "warnings":[warning],
                "accessDecisions":[], "safetySources":[]}

    def test_selectable_warning(self):
        row, observed = runtime.inspect_route(self.route())
        self.assertEqual(row["status"], "PASS")
        self.assertIn("selectable_warning", observed)
        self.assertIn("incomplete", observed)

    def test_blocked_route_must_not_be_eligible(self):
        item = self.route()
        item["accessDecisions"] = [{"effect":"BLOCKED", "reason":"Đóng đường"}]
        row, observed = runtime.inspect_route(item)
        self.assertEqual(row["status"], "FAIL")
        self.assertIn("blocked", observed)
        item["eligible"] = False
        self.assertEqual(runtime.inspect_route(item)[0]["status"], "PASS")

    def test_old_contract_fails(self):
        self.assertEqual(runtime.inspect_route({"name":"Bạch Mã", "eligible":True})[0]["status"], "FAIL")

    def test_unavailable_separate_from_partial(self):
        item = self.route()
        item["assessmentAvailable"] = False
        self.assertEqual(runtime.inspect_route(item)[0]["status"], "FAIL")
        item.update(coverage="UNAVAILABLE", assessment="UNVERIFIED", warnings=[], findings=[])
        row, observed = runtime.inspect_route(item)
        self.assertEqual(row["status"], "PASS")
        self.assertIn("unavailable", observed)


class PilotTests(unittest.IsolatedAsyncioTestCase):
    # Independently authored fictional documents, never deployed or used as real incidents.
    DESTINATION = "Đồi Mây Tím|Tỉnh Lam Vũ"
    URL = "https://example.com/notice-a"
    CONTENT = ("Ngày 15/12/2026, đường mòn Đồi Mây Tím ở tỉnh Lam Vũ vẫn bị sạt lở. "
               "Sự cố xảy ra ngày 10/12/2026 tại đoạn Cầu Gỗ. "
               "Thông báo đóng đường từ ngày 15/12/2026 đến ngày 20/12/2026. "
               "Dự kiến mở lại vào ngày 21/12/2026.")

    def extraction(self):
        result = {f:None for f in probe.FIELDS}
        result.update(sourceUrl=self.URL, supportingEvidence={f:None for f in probe.FIELDS})
        evidence = {
            "incidentType": ("sạt lở", "vẫn bị sạt lở"),
            "location": ("Đồi Mây Tím", "đường mòn Đồi Mây Tím"),
            "administrativeArea": ("Lam Vũ", "tỉnh Lam Vũ"),
            "affectedRoadOrTrail": ("đoạn Cầu Gỗ", "tại đoạn Cầu Gỗ"),
            "eventDate": ("2026-12-10", "Sự cố xảy ra ngày 10/12/2026"),
            "effectiveDate": ("2026-12-15", "từ ngày 15/12/2026"),
            "effectiveUntil": ("2026-12-20", "đến ngày 20/12/2026"),
            "statusObservedDate": ("2026-12-15", "Ngày 15/12/2026, đường mòn Đồi Mây Tím ở tỉnh Lam Vũ vẫn bị sạt lở"),
            "currentStatus": ("PERSISTING", "vẫn bị sạt lở"),
            "accessRestriction": ("CLOSED", "Thông báo đóng đường"),
            "spatialPrecision": ("named_road_or_trail", "đoạn Cầu Gỗ"),
        }
        for field, (value, quote) in evidence.items():
            result[field] = value
            result["supportingEvidence"][field] = quote
        return result

    def test_dynamic_queries_separate_history_and_recent_status(self):
        plans = probe.query_plan(self.DESTINATION)
        self.assertEqual([p["time_range"] for p in plans], [None, None, "month", None])
        self.assertTrue(all('Đồi Mây Tím' in p["query"] and 'Lam Vũ' in p["query"] for p in plans))
        self.assertNotIn("Bạch Mã", str(plans))

    def test_parent_area_permission_query_is_independent_of_route_name(self):
        plans = probe.query_plan(self.DESTINATION, area_scope="Rừng Hạc Vàng|Tỉnh Lam Vũ")
        self.assertEqual(len(plans), 6)
        self.assertEqual(plans[-1]["intent"], "AREA_COMMERCIAL_RESTRICTION")
        self.assertIsNone(plans[-1]["time_range"])
        self.assertNotIn("Đồi Mây Tím", plans[-1]["query"])

    async def test_tavily_area_search_request_and_hold(self):
        plan = probe.query_plan(self.DESTINATION, area_scope="Rừng Hạc Vàng|Tỉnh Lam Vũ")[-1]
        def handler(req):
            body = json.loads(req.content)
            self.assertEqual(body["query"], plan["query"])
            self.assertEqual(body["search_depth"], "basic")
            self.assertFalse(body["include_raw_content"])
            self.assertNotIn("time_range", body)
            return httpx.Response(200, json={"results":[
                {"url":"https://example.gov.vn/notice","title":"Tỉnh Lam Vũ: tour Rừng Hạc Vàng chưa được cấp phép"},
            ]})
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            row = await probe.search(client, "tavily", "fixture-only", self.DESTINATION, True, plan=plan)
        self.assertEqual(row["tripCommercialDecision"], "HOLD")
        self.assertFalse(row["commercialBlocksRouteGeometrySave"])
        self.assertEqual(row["usableIncidentCandidates"], 1)
        self.assertEqual(row["routeAccess"], "UNVERIFIED")

    def test_official_area_candidate_prioritized_but_not_verified(self):
        rows = [
            {"url":"https://example.com/tour", "title":"Rừng Hạc Vàng tỉnh Lam Vũ tour mở lại", "score":0.99},
            {"url":"https://example.gov.vn/notice", "title":"Rừng Hạc Vàng tỉnh Lam Vũ tour chưa được cấp phép", "score":0.2},
        ]
        _, _, hits, _ = probe.pilot_candidates({"results":rows}, "Rừng Hạc Vàng|Tỉnh Lam Vũ")
        self.assertEqual(hits[0]["sourcePriority"], "GOVERNMENT_DOMAIN_REVIEW")
        self.assertTrue(hits[0]["commercialRestrictionCandidate"])
        self.assertFalse(hits[1]["commercialRestrictionCandidate"])
        self.assertEqual(hits[0]["routeAccess"], "UNVERIFIED")

    def test_commercial_block_hold_without_host_permit_verification(self):
        decide = probe.commercial_access_decision
        self.assertEqual(decide(restriction_found=True, authority_verified=True, applicability="APPLICABLE", prevents_organization="YES"), "BLOCK")
        self.assertEqual(decide(restriction_found=True, authority_verified=True, applicability="UNRESOLVED", prevents_organization="YES"), "HOLD")
        self.assertEqual(decide(restriction_found=True, authority_verified=False, applicability="APPLICABLE", prevents_organization="YES"), "HOLD")
        self.assertEqual(decide(restriction_found=True, authority_verified=True, applicability="APPLICABLE", prevents_organization="UNKNOWN"), "HOLD")
        self.assertEqual(decide(restriction_found=True, authority_verified=True, applicability="APPLICABLE", prevents_organization="NO"), "NO_BLOCK_FROM_THIS_RESTRICTION")
        self.assertEqual(decide(restriction_found=False, authority_verified=False, applicability="UNRESOLVED", prevents_organization="UNKNOWN"), "UNVERIFIED")
        row = probe.commercial_route_trip_review(restriction_found=True, authority_verified=True,
                                                 applicability="APPLICABLE", prevents_organization="YES")
        self.assertTrue(row["routeCommercialNotice"])
        self.assertFalse(row["commercialBlocksRouteGeometrySave"])
        self.assertEqual(row["tripCommercialDecision"], "BLOCK")
        self.assertEqual(row["physicalTraversability"], "INDEPENDENT_ASSESSMENT_REQUIRED")

    def test_public_reopening_does_not_grant_commercial_permission(self):
        content = self.CONTENT + " Khu tham quan đã mở lại cho khách. Tour vào rừng Hạc Vàng khi chưa được cấp phép là trái phép."
        result = self.extraction()
        result["accessRestriction"] = "OPEN"
        result["supportingEvidence"]["accessRestriction"] = "Khu tham quan đã mở lại cho khách"
        result["commercialRestriction"] = "CONDITIONAL"
        result["supportingEvidence"]["commercialRestriction"] = "Tour vào rừng Hạc Vàng khi chưa được cấp phép là trái phép"
        result["restrictionScope"] = "rừng Hạc Vàng"
        result["supportingEvidence"]["restrictionScope"] = "rừng Hạc Vàng"
        probe.validate_extraction(result, self.URL, content)
        outcome = probe.temporal_access_validation(result, dt.date(2026, 12, 17))
        self.assertEqual(outcome["reportedCommercialRestriction"], "CONDITIONAL")
        self.assertEqual(outcome["routeAccess"], "UNVERIFIED")
        result["commercialRestriction"] = "PROHIBITED"
        with self.assertRaises(ValueError):
            probe.validate_extraction(result, self.URL, content)

    def test_same_passage_geographic_gate(self):
        row = {"url": self.URL, "title":"Tin mới", "content":self.CONTENT}
        self.assertEqual(probe.geographic_relevance(row, self.DESTINATION), "LOCATION_CANDIDATE_REVIEW")

    def test_wrong_admin_and_unresolved_admin(self):
        row = {"url": self.URL, "title":"Đồi Mây Tím tỉnh Hư Sơn sạt lở"}
        self.assertEqual(probe.geographic_relevance(row, self.DESTINATION), "ADMIN_CONTEXT_NOT_EVIDENCED")
        self.assertEqual(probe.geographic_relevance(row, "Đồi Mây Tím"), "ADMIN_CONTEXT_REQUIRED")

    def test_province_only_is_not_destination(self):
        row = {"url": self.URL, "title":"Sạt lở đường tỉnh Lam Vũ"}
        self.assertEqual(probe.geographic_relevance(row, self.DESTINATION), "DESTINATION_NOT_EVIDENCED")

    def test_separate_passages_cannot_supply_geographic_proof(self):
        row = {"url": self.URL, "title":"Đồi Mây Tím sạt lở.", "content":"Tỉnh Lam Vũ có lũ."}
        self.assertEqual(probe.geographic_relevance(row, self.DESTINATION), "ADMIN_CONTEXT_NOT_EVIDENCED")

    def test_tag_and_video_excluded(self):
        for url in ("https://example.com/topic/123", "https://example.com/foo-tag123.htm", "https://www.youtube.com/watch?v=1"):
            self.assertEqual(probe.geographic_relevance({"url":url, "title":self.CONTENT}, self.DESTINATION), "AGGREGATE_OR_VIDEO")

    def test_source_dedup_preserves_distinct_article_parameters(self):
        rows = [{"url":self.URL + tail, "title":self.CONTENT} for tail in
                ("?utm_source=a", "?utm_source=b", "?id=12", "?id=13")]
        total, valid, hits, counts = probe.pilot_candidates({"results":rows}, self.DESTINATION)
        self.assertEqual((total, valid, len(hits)), (4, 3, 3))
        self.assertEqual(counts["DUPLICATE_SOURCE"], 1)

    def test_no_results_not_safe(self):
        self.assertEqual(probe.pilot_candidates({"results":[]}, self.DESTINATION), (0, 0, [], {}))

    def test_explicit_event_and_effective_dates(self):
        result = self.extraction()
        probe.validate_extraction(result, self.URL, self.CONTENT)
        self.assertIsNone(result["publicationDate"])
        self.assertEqual(probe.temporal_access_validation(result, dt.date(2026, 12, 17))["temporalStatus"],
                         "RECENT_REPORTED_STATUS_REVIEW")
        result["eventDate"] = "2026-12-11"
        with self.assertRaises(ValueError):
            probe.validate_extraction(result, self.URL, self.CONTENT)

    def test_planned_reopening_is_not_open(self):
        result = self.extraction()
        result["accessRestriction"] = "OPEN"
        result["supportingEvidence"]["accessRestriction"] = "mở lại"
        with self.assertRaises(ValueError):
            probe.validate_extraction(result, self.URL, self.CONTENT)

    def test_negated_reopening_is_not_open(self):
        result = self.extraction()
        result["accessRestriction"] = "OPEN"
        result["supportingEvidence"]["accessRestriction"] = "đã mở lại"
        with self.assertRaises(ValueError):
            probe.validate_extraction(result, self.URL, self.CONTENT + " Chưa xác nhận đường đã mở lại.")

    def test_status_expiry_does_not_open_route(self):
        outcome = probe.temporal_access_validation(self.extraction(), dt.date(2026, 12, 22))
        self.assertEqual(outcome["temporalStatus"], "EXPIRED_REPORT_REVIEW")
        self.assertEqual(outcome["routeAccess"], "UNVERIFIED")

    def test_historical_status_without_expiry(self):
        result = self.extraction()
        result["effectiveUntil"] = None
        self.assertEqual(probe.temporal_access_validation(result, dt.date(2027, 2, 1))["temporalStatus"], "HISTORICAL_REPORT")
        result["statusObservedDate"] = None
        self.assertEqual(probe.temporal_access_validation(result, dt.date(2027, 2, 1))["temporalStatus"], "STATUS_DATE_UNKNOWN")

    def test_group_deduplicates_only_reviewable_exact_event(self):
        a = self.extraction()
        b = {**a, "sourceUrl":"https://example.org/report-b"}
        self.assertEqual(probe.incident_review_groups([a, b])[0]["status"], "POSSIBLE_DUPLICATE_REVIEW")
        b["accessRestriction"] = "OPEN"
        self.assertEqual(probe.incident_review_groups([a, b])[0]["status"], "CONFLICT_OR_STATUS_CHANGE_REVIEW")
        b["eventDate"] = None
        self.assertEqual(probe.incident_review_groups([a, b]), [])
        b["eventDate"] = "2026-12-10"
        b["affectedRoadOrTrail"] = "đoạn Cầu Đá"
        self.assertEqual(probe.incident_review_groups([a, b]), [])

    def reported(self, facts):
        result = {f: None for f in probe.FIELDS}
        result.update(sourceUrl=self.URL, supportingEvidence={f: None for f in probe.FIELDS})
        for field, (value, quote) in facts.items():
            result[field] = value
            result["supportingEvidence"][field] = quote
        return result

    def test_explicit_unconditional_commercial_ban_and_reopening(self):
        observed = "Ngày 16/12/2026, khu tham quan Rừng Sương Mai tại tỉnh An Lộc đã mở lại cho khách."
        ban = "Cấm tổ chức tour thương mại tại Rừng Sương Mai từ ngày 16/12/2026 đến ngày 31/12/2026."
        result = self.reported({
            "location": ("Rừng Sương Mai", observed), "administrativeArea": ("tỉnh An Lộc", observed),
            "accessRestriction": ("OPEN", observed), "currentStatus": ("RESOLVED", observed),
            "statusObservedDate": ("2026-12-16", observed), "commercialRestriction": ("PROHIBITED", ban),
            "restrictionScope": ("Rừng Sương Mai", ban),
            "effectiveDate": ("2026-12-16", ban), "effectiveUntil": ("2026-12-31", ban),
        })
        probe.validate_extraction(result, self.URL, observed + " " + ban)
        self.assertIsNone(result["publicationDate"])
        result["publicationDate"] = "2026-12-16"
        result["supportingEvidence"]["publicationDate"] = observed
        with self.assertRaises(ValueError):
            probe.validate_extraction(result, self.URL, observed + " " + ban)

    def test_permit_condition_not_unconditional_ban(self):
        opened = "Khu tham quan Rừng Sương Mai đã mở lại cho khách."
        condition = "Tour tổ chức trong Rừng Sương Mai khi chưa được cấp phép là trái phép."
        content = opened + " " + condition + " Chưa có ngày kết thúc hạn chế."
        result = self.reported({
            "location": ("Rừng Sương Mai", opened), "accessRestriction": ("OPEN", opened),
            "commercialRestriction": ("CONDITIONAL", condition),
            "restrictionScope": ("Rừng Sương Mai", condition),
        })
        probe.validate_extraction(result, self.URL, content)
        self.assertIsNone(result["effectiveUntil"])
        result["commercialRestriction"] = "PROHIBITED"
        result["supportingEvidence"]["commercialRestriction"] = "trái phép"
        with self.assertRaises(ValueError):
            probe.validate_extraction(result, self.URL, content)

    def test_strict_schema_exact_names_and_status(self):
        for changes in ("array", "name", "status", "physical", "evidence"):
            with self.subTest(changes=changes):
                result = self.extraction()
                if changes == "array":
                    result["supportingEvidence"] = list(result["supportingEvidence"].values())
                elif changes == "name":
                    result["location"] = "Doi May Tim"
                elif changes == "status":
                    result["currentStatus"] = "Đóng đường"
                elif changes == "physical":
                    result["physicalCondition"] = "hỏng cầu"
                    result["supportingEvidence"]["physicalCondition"] = "vẫn bị sạt lở"
                else:
                    result["supportingEvidence"]["location"] = "duong mon Doi May Tim"
                with self.assertRaises(ValueError):
                    probe.validate_extraction(result, self.URL, self.CONTENT)

    def test_explicit_publication_and_observation_roles(self):
        publication = "Ngày công bố: 17/12/2026."
        observation = "Ngày 15/12/2026, đường mòn Mây Trắng vẫn bị sạt lở."
        result = self.reported({
            "publicationDate": ("2026-12-17", publication),
            "statusObservedDate": ("2026-12-15", observation),
            "currentStatus": ("PERSISTING", observation),
        })
        probe.validate_extraction(result, self.URL, publication + " " + observation)
        result["eventDate"] = "2026-12-15"
        result["supportingEvidence"]["eventDate"] = observation
        with self.assertRaises(ValueError):
            probe.validate_extraction(result, self.URL, publication + " " + observation)

    def test_qualification_and_negation_cannot_be_clipped(self):
        for content, quote, field, value in [
            ("Chưa xác nhận khu rừng đã mở lại.", "đã mở lại", "accessRestriction", "OPEN"),
            ("Dự kiến đóng đường ngày mai.", "đóng đường", "accessRestriction", "CLOSED"),
            ("Cấm tổ chức tour, trừ trường hợp được cấp phép.", "Cấm tổ chức tour", "commercialRestriction", "PROHIBITED"),
            ("Tour được tổ chức bình thường.", "Tour được tổ chức bình thường", "commercialRestriction", "CONDITIONAL"),
        ]:
            with self.subTest(content=content):
                with self.assertRaises(ValueError):
                    probe.validate_extraction(self.reported({field: (value, quote)}), self.URL, content)

    async def test_source_rights_required_before_generation(self):
        def forbidden(req):
            self.fail("Unauthorized source must not call a provider")
        row = await probe.gemini_extract(None, self.URL, self.CONTENT, True,
                                        transport=httpx.MockTransport(forbidden))
        self.assertEqual(row["routeAccess"], "UNVERIFIED")
        self.assertEqual(row["tripCommercialDecision"], "HOLD")
        self.assertNotIn("extracted", row)

    async def test_invalid_native_output_fails_closed(self):
        result = referenced_fixture(self.extraction(), self.URL, self.CONTENT)
        broken = dict(result, evidenceReferences=list(result["evidenceReferences"].values()))
        invalid_responses = [
            {"candidates": [{"finishReason": "MAX_TOKENS", "content": {"parts": [{"text": json.dumps(result)}]}}]},
            {"candidates": [{"finishReason": "STOP", "content": {"parts": [{"text": json.dumps(broken)}]}}]},
            {"candidates": [{"finishReason": "STOP", "content": {"parts": [{"text": json.dumps(result)[:-1] + ', "location": "Khác"}'}]}}]},
            {"promptFeedback": {"blockReason": "SAFETY"}},
        ]
        for body in invalid_responses:
            def handler(req):
                if req.url.path.endswith(":countTokens"):
                    return httpx.Response(200, json={"totalTokens": 350})
                return httpx.Response(200, json=body)
            with patch.dict(os.environ, {"AI_SURVIVAL_PROVIDER": "gemini",
                    "AI_SURVIVAL_MODEL": "gemini-3.5-flash-lite", "GEMINI_API_KEY": "fixture-only",
                    "AI_SURVIVAL_LLM_TIMEOUT_MS": "10000", "GEMINI_QUOTA_REDIS_URL": ""}):
                row = await probe.gemini_extract(None, self.URL, self.CONTENT, True, authorized=True,
                                                 transport=httpx.MockTransport(handler))
            self.assertEqual(row["status"], "EXTRACTION_FAILED")
            self.assertNotIn("extracted", row)
            self.assertEqual(row["routeAccess"], "UNVERIFIED")
            self.assertEqual(row["tripCommercialDecision"], "HOLD")
            self.assertFalse(row["commercialBlocksRouteGeometrySave"])

    async def test_read_only_pilot_reuses_location_and_safety_gates(self):
        paths = []
        def handler(req):
            paths.append(req.url.path)
            if req.url.path.endswith("/locations/resolve"):
                return httpx.Response(200, json={"state": "LOCATION_AMBIGUOUS", "items": [
                    {"label": "Mây Trắng, An Lộc", "token": "chosen"},
                    {"label": "Mây Trắng, Minh Sơn", "token": "other"}]})
            if req.url.path.endswith("/suggestions"):
                self.assertEqual(json.loads(req.content), {"token": "chosen"})
                return httpx.Response(200, json={"location": "LOCATION_CONFIRMED", "state": "CANDIDATES",
                    "items": [{"name": "Mây Trắng", "geometry": {"type": "LineString", "coordinates": [[108, 15], [108.1, 15.1]]}}]})
            self.assertTrue(req.url.path.endswith("/route-safety/analyze"))
            return httpx.Response(200, json={"coverage": "PARTIAL", "eligibility": {
                "designStatus": "WARNING", "operationStatus": "BLOCKED", "existingGate": "HOLD"}})
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            skipped = await probe.review_route_context(client, "http://localhost", "fake", "Mây Trắng",
                                                       lambda kind, items: -1, [])
            self.assertEqual(skipped["location"], "LOCATION_AMBIGUOUS")
            self.assertEqual(len(paths), 1)
            result = await probe.review_route_context(client, "http://localhost", "fake", "Mây Trắng",
                                                      lambda kind, items: 0, [])
        self.assertEqual(len(paths), 4)
        self.assertEqual(result["existingRouteSafety"]["operationStatus"], "BLOCKED")
        self.assertEqual(result["existingRouteSafety"]["existingGate"], "HOLD")
        self.assertFalse(result["commercialBlocksRouteGeometrySave"])
        self.assertEqual(result["tripCommercialDecision"], "HOLD")
        self.assertEqual(result["routeAccess"], "UNVERIFIED")

    async def test_gemini_real_adapter_mocked_http_fixture(self):
        # Existing provider adapter, real token-count/completion protocol,
        # independently authored response; no real credentials/network.
        result = referenced_fixture(self.extraction(), self.URL, self.CONTENT)
        paths = []
        def handler(req):
            paths.append(req.url.path)
            body = json.loads(req.content)
            if req.url.path.endswith(":countTokens"):
                return httpx.Response(200, json={"totalTokens": 350})
            config = body["generationConfig"]
            self.assertEqual(config["responseMimeType"], "application/json")
            schema = config["responseSchema"]
            self.assertEqual(schema, probe.extraction_schema())
            self.assertEqual(schema["properties"]["evidenceReferences"]["type"], "OBJECT")
            self.assertNotIn("supportingEvidence", schema["properties"])
            self.assertEqual(set(schema["properties"]["commercialRestriction"]["enum"]), {"CONDITIONAL", "PROHIBITED"})
            self.assertIn("No coordinates", body["systemInstruction"]["parts"][0]["text"])
            self.assertEqual(json.loads(body["contents"][0]["parts"][0]["text"])["segments"],
                             [{"id": span["id"], "text": span["text"]} for span in probe.build_evidence_index(self.CONTENT, self.URL).values()])
            return httpx.Response(200, json={"candidates":[{"finishReason":"STOP", "content":{"parts":[{"text":json.dumps(result)}]}}]})
        with patch.dict(os.environ, {"AI_SURVIVAL_PROVIDER":"gemini", "AI_SURVIVAL_MODEL":"gemini-3.5-flash-lite",
                                    "GEMINI_API_KEY":"fixture-only", "AI_SURVIVAL_LLM_TIMEOUT_MS":"10000",
                                    "AI_SURVIVAL_TOKEN_COUNT_CACHE_ENABLED":"false", "GEMINI_QUOTA_REDIS_URL":""}):
            row = await probe.gemini_extract(None, self.URL, self.CONTENT, True, authorized=True, transport=httpx.MockTransport(handler))
        self.assertEqual(row["status"], "PARTIALLY_VERIFIED", row)
        self.assertEqual(len(paths), 2)
        self.assertTrue(paths[0].endswith(":countTokens"))
        self.assertTrue(paths[1].endswith(":generateContent"))
        self.assertEqual(row["accessValidation"]["routeAccess"], "UNVERIFIED")
        self.assertIsNone(row["extracted"]["publicationDate"])


class ControlledPilotFixTests(unittest.IsolatedAsyncioTestCase):
    URL = "https://example.com/fixture-a"
    CONTENT = ("Ngày 15/12/2026, đường mòn Đồi Mây Tím tại tỉnh Lam Vũ vẫn bị sạt lở.\n"
               "Sự cố xảy ra ngày 10/12/2026 ở đoạn Cầu Gỗ.\n"
               "Đóng đường từ ngày 15/12/2026 đến ngày 20/12/2026.\n"
               "Dự kiến mở lại ngày 21/12/2026.")

    def rejected_candidate(self):
        # Exact structured object returned by the operator's live Fixture A.
        return {
            "incidentType": "sạt lở", "location": "Cầu Gỗ",
            "administrativeArea": "tỉnh Lam Vũ", "affectedRoadOrTrail": "đường mòn Đồi Mây Tím",
            "physicalCondition": "bị sạt lở", "accessRestriction": "CLOSED",
            "publicationDate": None, "eventDate": "10/12/2026", "effectiveDate": "15/12/2026",
            "effectiveUntil": "20/12/2026", "statusObservedDate": "15/12/2026",
            "currentStatus": "PERSISTING", "spatialPrecision": "named_road_or_trail",
            "commercialRestriction": None, "restrictionScope": "đường mòn Đồi Mây Tím",
            "sourceUrl": self.URL,
            "supportingEvidence": {
                "incidentType": "sạt lở", "location": "Cầu Gỗ",
                "administrativeArea": "tỉnh Lam Vũ", "affectedRoadOrTrail": "đường mòn Đồi Mây Tím",
                "physicalCondition": "bị sạt lở", "accessRestriction": "Đóng đường",
                "publicationDate": None, "eventDate": "10/12/2026", "effectiveDate": "15/12/2026",
                "effectiveUntil": "20/12/2026", "statusObservedDate": "15/12/2026",
                "currentStatus": "vẫn bị sạt lở", "spatialPrecision": "đường mòn Đồi Mây Tím",
                "commercialRestriction": None, "restrictionScope": "đường mòn Đồi Mây Tím",
            },
        }

    def with_role_evidence(self):
        result = self.rejected_candidate()
        result["supportingEvidence"].update(
            eventDate="Sự cố xảy ra ngày 10/12/2026",
            effectiveDate="từ ngày 15/12/2026",
            effectiveUntil="đến ngày 20/12/2026",
            statusObservedDate="Ngày 15/12/2026, đường mòn Đồi Mây Tím tại tỉnh Lam Vũ vẫn bị sạt lở.",
        )
        return result

    def corrected_candidate(self):
        result = self.with_role_evidence()
        # Explicitly corrected model output for the test, not a validator repair.
        result["restrictionScope"] = None
        result["supportingEvidence"]["restrictionScope"] = None
        return result

    def test_live_candidate_normalization_independent_of_evidence(self):
        candidate = self.rejected_candidate()
        expected = {"eventDate": "2026-12-10", "effectiveDate": "2026-12-15",
                    "effectiveUntil": "2026-12-20", "statusObservedDate": "2026-12-15"}
        for field, value in expected.items():
            self.assertEqual(probe.normalize_date_value(field, candidate[field]), value)
        self.assertEqual(candidate["eventDate"], "10/12/2026")
        self.assertEqual(probe.normalize_date_value("eventDate", "29/02/2024"), "2024-02-29")
        for invalid in ("29/02/2026", "31/04/2026", "2026-02-30", "12/31/2026", "15/12",
                        "2026-12", "20261215", "15-12-2026"):
            with self.subTest(invalid=invalid), self.assertRaises(probe.ExtractionValidationError):
                probe.normalize_date_value("eventDate", invalid)

    def test_live_candidate_bare_dates_still_rejected(self):
        result = self.rejected_candidate()
        with self.assertRaisesRegex(probe.ExtractionValidationError, "eventDate: Date or date role"):
            probe.validate_extraction(result, self.URL, self.CONTENT)
        self.assertEqual(result, self.rejected_candidate())
        result = self.with_role_evidence()
        with self.assertRaisesRegex(probe.ExtractionValidationError, "Restriction scope"):
            probe.validate_extraction(result, self.URL, self.CONTENT)

    def test_corrected_candidate_normalizes_and_preserves_evidence(self):
        candidate = self.corrected_candidate()
        original = json.loads(json.dumps(candidate))
        parsed = probe.validate_extraction(candidate, self.URL, self.CONTENT)
        for field, expected in {"eventDate": "2026-12-10", "effectiveDate": "2026-12-15",
                                "effectiveUntil": "2026-12-20", "statusObservedDate": "2026-12-15"}.items():
            self.assertEqual(parsed[field], expected)
        self.assertIsNone(parsed["publicationDate"])
        self.assertEqual(parsed["supportingEvidence"], original["supportingEvidence"])
        self.assertEqual(candidate, original)
        self.assertEqual(probe.temporal_access_validation(parsed, dt.date(2026, 12, 17))["routeAccess"], "UNVERIFIED")

    def test_date_roles_reject_bare_wrong_and_planned_dates(self):
        for field, value, quote, content in (
            ("publicationDate", "17/12/2026", "17/12/2026", "Ngày công bố: 17/12/2026."),
            ("eventDate", "10/12/2026", "10/12/2026", self.CONTENT),
            ("effectiveDate", "15/12/2026", "15/12/2026", self.CONTENT),
            ("effectiveUntil", "20/12/2026", "20/12/2026", self.CONTENT),
            ("statusObservedDate", "15/12/2026", "15/12/2026", self.CONTENT),
            ("eventDate", "15/12/2026", "từ ngày 15/12/2026", self.CONTENT),
            ("publicationDate", "15/12/2026", "Ngày 15/12/2026, đường mòn Đồi Mây Tím tại tỉnh Lam Vũ vẫn bị sạt lở.", self.CONTENT),
            ("eventDate", "15/12/2026", "Sự cố xảy ra. Ngày 15/12/2026", "Sự cố xảy ra. Ngày 15/12/2026"),
            ("eventDate", "21/12/2026", "Dự kiến sự cố xảy ra ngày 21/12/2026.", "Dự kiến sự cố xảy ra ngày 21/12/2026."),
            ("eventDate", "31/04/2026", "Sự cố xảy ra ngày 31/04/2026.", "Sự cố xảy ra ngày 31/04/2026."),
            ("effectiveUntil", "21/12/2026", "Dự kiến mở lại ngày 21/12/2026.", self.CONTENT),
        ):
            with self.subTest(field=field, quote=quote):
                result = {f: None for f in probe.FIELDS}
                result.update(sourceUrl=self.URL, supportingEvidence={f: None for f in probe.FIELDS})
                result[field] = value
                result["supportingEvidence"][field] = quote
                with self.assertRaises(probe.ExtractionValidationError):
                    probe.validate_extraction(result, self.URL, content)

    async def run_mock_pilot(self, outcomes, *, count_outcomes=None, retry_after=None):
        calls, bodies = [], []
        count_outcomes = iter(count_outcomes or [200])
        outcomes = iter(outcomes)
        def handler(req):
            calls.append(req.url.path)
            if req.url.path.endswith(":countTokens"):
                status = next(count_outcomes)
                return httpx.Response(status, json={"totalTokens": 350} if status == 200 else {})
            self.assertTrue(req.url.path.endswith(":generateContent"))
            body = json.loads(req.content)
            self.assertEqual(body["generationConfig"]["responseSchema"], probe.extraction_schema())
            self.assertEqual(body["generationConfig"]["responseMimeType"], "application/json")
            bodies.append(body)
            status = next(outcomes)
            if status != 200:
                return httpx.Response(status, headers={"Retry-After": retry_after} if retry_after else {}, json={})
            return httpx.Response(200, json={"candidates": [{"finishReason": "STOP",
                "content": {"parts": [{"text": json.dumps(referenced_fixture(self.corrected_candidate(), self.URL, self.CONTENT), ensure_ascii=False)}]}}]})
        sys.path.insert(0, str(probe.ROOT / "services" / "ai"))
        from app import survival_answers
        with patch.dict(os.environ, {"AI_SURVIVAL_PROVIDER": "gemini",
                "AI_SURVIVAL_MODEL": "gemini-3.5-flash-lite", "GEMINI_API_KEY": "fixture-only",
                "AI_SURVIVAL_LLM_TIMEOUT_MS": "10000", "GEMINI_QUOTA_REDIS_URL": ""}), \
                patch.object(survival_answers, "admit_interactive", new_callable=AsyncMock) as admit:
            row = await probe.gemini_extract(None, self.URL, self.CONTENT, True, authorized=True,
                                             transport=httpx.MockTransport(handler))
            # Every generation attempt, including the retry, enters the existing quota gate.
            self.assertEqual(admit.await_count, len(bodies))
            for call in admit.await_args_list:
                self.assertEqual(call.args, ("gemini-3.5-flash-lite",))
        return row, calls, bodies

    async def test_native_503_recovery(self):
        row, calls, bodies = await self.run_mock_pilot([503, 200])
        self.assertEqual(row["validationDecision"], "ACCEPTED", row)
        self.assertEqual(row["extracted"]["eventDate"], "2026-12-10")
        self.assertEqual([a["http"] for a in row["attempts"]], [200, 503, 200])
        self.assertEqual(len(calls), 3)
        self.assertEqual(bodies[0], bodies[1])
        self.assertEqual(row["routeAccess"], "UNVERIFIED")
        self.assertEqual(row["tripCommercialDecision"], "HOLD")
        self.assertFalse(row["commercialBlocksRouteGeometrySave"])

    async def test_native_503_exhaustion(self):
        row, calls, bodies = await self.run_mock_pilot([503, 503])
        self.assertEqual(row["validationDecision"], "NOT_RUN")
        self.assertEqual(row["rejectionReason"], "PROVIDER_HTTP_503")
        self.assertEqual([a["http"] for a in row["attempts"]], [200, 503, 503])
        self.assertEqual(len(calls), 3)
        self.assertEqual(bodies[0], bodies[1])
        self.assertNotIn("extracted", row)
        self.assertEqual(row["routeAccess"], "UNVERIFIED")
        self.assertEqual(row["tripCommercialDecision"], "HOLD")
        self.assertFalse(row["commercialBlocksRouteGeometrySave"])

    async def test_native_retry_budget_shared_and_deadline_respected(self):
        row, calls, _ = await self.run_mock_pilot([503], count_outcomes=[503, 200])
        self.assertEqual([a["http"] for a in row["attempts"]], [503, 200, 503])
        self.assertEqual(len(calls), 3)
        self.assertEqual(row["rejectionReason"], "PROVIDER_HTTP_503")
        row, calls, _ = await self.run_mock_pilot([503], retry_after="99")
        self.assertEqual(len(calls), 2)
        self.assertEqual(row["rejectionReason"], "PROVIDER_HTTP_503")
        row, calls, _ = await self.run_mock_pilot([429])
        self.assertEqual(len(calls), 2)
        self.assertEqual(row["rejectionReason"], "PROVIDER_HTTP_429")



class EvidenceSelectionTests(unittest.IsolatedAsyncioTestCase):
    SOURCES = {
        "a": ControlledPilotFixTests.CONTENT,
        "b": ("Ngày 16/12/2026, khu tham quan Rừng Hạc Vàng tại tỉnh Lam Vũ đã mở lại cho khách.\n"
              "Cấm tổ chức tour thương mại từ ngày 16/12/2026 đến ngày 31/12/2026."),
        "c": ("Khu tham quan Rừng Hạc Vàng đã mở lại cho khách.\n"
              "Tour tổ chức trong rừng khi chưa được cấp phép là trái phép.\n"
              "Chưa có ngày kết thúc hạn chế."),
    }

    def actual_failed(self, fixture):
        # Verbatim fields and evidence returned by the second operator live run.
        raw = {f: None for f in probe.FIELDS}
        raw.update(sourceUrl=f"https://example.com/fixture-{fixture}",
                   supportingEvidence={f: None for f in probe.FIELDS})
        values = {
            "a": {
                "incidentType": ("sạt lở", "sự cố xảy ra ngày 10/12/2026 ở đoạn Cầu Gỗ... sạt lở"),
                "location": ("đoạn Cầu Gỗ", "Sự cố xảy ra ngày 10/12/2026 ở đoạn Cầu Gỗ."),
                "administrativeArea": ("Lam Vũ", "tỉnh Lam Vũ"),
                "affectedRoadOrTrail": ("đường mòn Đồi Mây Tím", "đường mòn Đồi Mây Tím"),
                "physicalCondition": ("vẫn bị sạt lở", "vẫn bị sạt lở"),
                "accessRestriction": ("CLOSED", "Đóng đường từ ngày 15/12/2026 đến ngày 20/12/2026."),
                "eventDate": ("2026-12-10", "Sự cố xảy ra ngày 10/12/2026"),
                "effectiveDate": ("2026-12-15", "Đóng đường từ ngày 15/12/2026"),
                "effectiveUntil": ("2026-12-20", "đến ngày 20/12/2026"),
                "statusObservedDate": ("2026-12-15", "Ngày 15/12/2026"),
                "currentStatus": ("PERSISTING", "vẫn bị sạt lở"),
                "spatialPrecision": ("named_road_or_trail", "đường mòn Đồi Mây Tím"),
            },
            "b": {
                "location": ("Rừng Hạc Vàng", "Rừng Hạc Vàng"),
                "administrativeArea": ("Lam Vũ", "Lam Vũ"),
                "accessRestriction": ("OPEN", "đã mở lại cho khách"),
                "effectiveDate": ("2026-12-16", "từ ngày 16/12/2026"),
                "effectiveUntil": ("2026-12-31", "đến ngày 31/12/2026"),
                "statusObservedDate": ("2026-12-16", "Ngày 16/12/2026"),
                "currentStatus": ("RESOLVED", "đã mở lại cho khách"),
                "spatialPrecision": ("named_place", "Rừng Hạc Vàng"),
                "commercialRestriction": ("PROHIBITED", "Cấm tổ chức tour thương mại"),
                "restrictionScope": ("Rừng Hạc Vàng", "Rừng Hạc Vàng"),
            },
            "c": {
                "location": ("Khu tham quan Rừng Hạc Vàng", "Khu tham quan Rừng Hạc Vàng đã mở lại cho khách."),
                "accessRestriction": ("OPEN", "Khu tham quan Rừng Hạc Vàng đã mở lại cho khách."),
                "effectiveUntil": (None, "Chưa có ngày kết thúc hạn chế."),
                "currentStatus": ("RESOLVED", "Khu tham quan Rừng Hạc Vàng đã mở lại cho khách."),
                "spatialPrecision": ("named_place", "Khu tham quan Rừng Hạc Vàng"),
                "commercialRestriction": ("CONDITIONAL", "Tour tổ chức trong rừng khi chưa được cấp phép là trái phép."),
                "restrictionScope": ("Tour tổ chức trong rừng", "Tour tổ chức trong rừng"),
            },
        }[fixture]
        for field, (value, quote) in values.items():
            raw[field] = value
            raw["supportingEvidence"][field] = quote
        return raw

    def reference_candidate(self, fixture):
        raw = self.actual_failed(fixture)
        content, url = self.SOURCES[fixture], raw["sourceUrl"]
        index = probe.build_evidence_index(content, url)
        ids = list(index)
        # Explicit model-reference candidates for the same reported values.
        mapping = {
            "a": {"incidentType": 0, "location": 1, "administrativeArea": 0, "affectedRoadOrTrail": 0,
                  "physicalCondition": 0, "accessRestriction": 2, "eventDate": 1, "effectiveDate": 2,
                  "effectiveUntil": 2, "statusObservedDate": 0, "currentStatus": 0, "spatialPrecision": 0},
            "b": {"location": 0, "administrativeArea": 0, "accessRestriction": 0, "effectiveDate": 1,
                  "effectiveUntil": 1, "statusObservedDate": 0, "currentStatus": 0,
                  "spatialPrecision": 0, "commercialRestriction": 1, "restrictionScope": 0},
            "c": {"location": 0, "accessRestriction": 0, "currentStatus": 0, "spatialPrecision": 0,
                  "commercialRestriction": 1, "restrictionScope": 1},
        }[fixture]
        candidate = {f: raw[f] for f in (*probe.MODEL_FIELDS, "sourceUrl")}
        candidate["evidenceReferences"] = {f: [ids[mapping[f]]] if f in mapping else [] for f in probe.MODEL_FIELDS}
        return candidate, url, content, index

    def resolve(self, candidate, url, content, index):
        resolved, refs = probe.resolve_evidence_references(candidate, url, content, index)
        return probe.validate_extraction(resolved, url, content), refs

    def test_exact_unicode_offsets_and_stable_ids(self):
        content = "  Đồi Mây Tím.\r\n  Rừng Hạc Vàng!  A\u0301 " + "a" * 900
        index = probe.build_evidence_index(content, "https://example.com/source")
        self.assertEqual(index, probe.build_evidence_index(content, "https://example.com/source"))
        self.assertFalse(set(index) & set(probe.build_evidence_index(content, "https://example.com/other")))
        self.assertFalse(set(index) & set(probe.build_evidence_index(content + "x", "https://example.com/source")))
        spans = list(index.values())
        for span in spans:
            self.assertEqual(content[span["start"]:span["end"]], span["text"])
            self.assertLessEqual(len(span["text"]), probe.EVIDENCE_SEGMENT_LIMIT)
        for left, right in zip(spans, spans[1:]):
            self.assertLessEqual(left["end"], right["start"])
            self.assertFalse(content[left["end"]:right["start"]].strip())
        self.assertEqual(spans[0]["text"], "Đồi Mây Tím.")
        self.assertEqual(spans[1]["text"], "Rừng Hạc Vàng!")
        self.assertIn("A\u0301", spans[2]["text"])

    def test_actual_failed_quotes_never_trusted(self):
        for fixture in ("a", "b", "c"):
            with self.subTest(fixture=fixture):
                raw = self.actual_failed(fixture)
                with self.assertRaisesRegex(probe.ExtractionValidationError, "reference extraction schema"):
                    probe.resolve_evidence_references(raw, raw["sourceUrl"], self.SOURCES[fixture],
                                                      probe.build_evidence_index(self.SOURCES[fixture], raw["sourceUrl"]))

    def test_a_actual_values_pass_with_valid_references(self):
        candidate, url, content, index = self.reference_candidate("a")
        original = json.loads(json.dumps(candidate))
        extracted, references = self.resolve(candidate, url, content, index)
        self.assertEqual(candidate, original)
        self.assertEqual(extracted["supportingEvidence"]["incidentType"],
                         list(index.values())[0]["text"])
        self.assertEqual(extracted["statusObservedDate"], "2026-12-15")
        self.assertEqual(extracted["eventDate"], "2026-12-10")
        self.assertEqual(extracted["accessRestriction"], "CLOSED")
        self.assertEqual(extracted["currentStatus"], "PERSISTING")
        self.assertEqual(extracted["location"], "đoạn Cầu Gỗ")
        self.assertIsNone(extracted["publicationDate"])
        for field in probe.FIELDS:
            if extracted[field] is not None:
                self.assertIn(extracted["supportingEvidence"][field], content)
                self.assertTrue(references[field])

    def test_b_scope_is_not_inferred_from_reopening_sentence(self):
        candidate, url, content, index = self.reference_candidate("b")
        with self.assertRaisesRegex(probe.ExtractionValidationError, "restrictionScope: Irrelevant"):
            self.resolve(candidate, url, content, index)
        # A second explicitly authored model output, not automatic repair.
        candidate["restrictionScope"] = None
        candidate["evidenceReferences"]["restrictionScope"] = []
        extracted, _ = self.resolve(candidate, url, content, index)
        self.assertEqual(extracted["commercialRestriction"], "PROHIBITED")
        self.assertEqual(extracted["accessRestriction"], "OPEN")
        self.assertEqual(extracted["statusObservedDate"], "2026-12-16")
        self.assertIsNone(extracted["restrictionScope"])

    def test_c_activity_not_geographic_scope_and_null_consistency(self):
        candidate, url, content, index = self.reference_candidate("c")
        with self.assertRaisesRegex(probe.ExtractionValidationError, "scope must explicitly name"):
            self.resolve(candidate, url, content, index)
        candidate["restrictionScope"] = None
        candidate["evidenceReferences"]["restrictionScope"] = []
        candidate["evidenceReferences"]["effectiveUntil"] = [list(index)[2]]
        with self.assertRaisesRegex(probe.ExtractionValidationError, "Null field requires an empty evidence array"):
            self.resolve(candidate, url, content, index)
        candidate["evidenceReferences"]["effectiveUntil"] = []
        extracted, _ = self.resolve(candidate, url, content, index)
        self.assertEqual(extracted["commercialRestriction"], "CONDITIONAL")
        self.assertIsNone(extracted["effectiveUntil"])
        self.assertIsNone(extracted["supportingEvidence"]["effectiveUntil"])
        candidate["commercialRestriction"] = "PROHIBITED"
        with self.assertRaises(probe.ExtractionValidationError):
            self.resolve(candidate, url, content, index)

    def test_invalid_duplicate_unknown_cross_source_and_missing_ids(self):
        candidate, url, content, index = self.reference_candidate("a")
        ref = list(index)[0]
        other = next(iter(probe.build_evidence_index(content, "https://example.com/other")))
        for invalid in (["unknown"], [other], [ref, ref], [None], ref, [], None):
            with self.subTest(invalid=invalid):
                candidate["evidenceReferences"]["incidentType"] = invalid
                with self.assertRaises(probe.ExtractionValidationError):
                    self.resolve(candidate, url, content, index)
        candidate["evidenceReferences"].pop("incidentType")
        with self.assertRaises(probe.ExtractionValidationError):
            self.resolve(candidate, url, content, index)

    def test_irrelevant_and_padded_or_noncontiguous_evidence_rejected(self):
        candidate, url, content, index = self.reference_candidate("a")
        ids = list(index)
        for invalid in ([ids[1]], [ids[0], ids[1]], [ids[0], ids[2]]):
            candidate["evidenceReferences"]["incidentType"] = invalid
            with self.subTest(invalid=invalid), self.assertRaises(probe.ExtractionValidationError):
                self.resolve(candidate, url, content, index)
        # An actual date but the wrong date role must not be rescued by references.
        candidate, url, content, index = self.reference_candidate("a")
        candidate["evidenceReferences"]["statusObservedDate"] = [ids[2]]
        with self.assertRaises(probe.ExtractionValidationError):
            self.resolve(candidate, url, content, index)

    def test_multiple_adjacent_references_preserve_original_whitespace(self):
        url = "https://example.com/multiple"
        content = "Rừng Hạc Vàng đã mở lại.\r\n  Rừng Hạc Vàng vẫn đón khách."
        index = probe.build_evidence_index(content, url)
        candidate = {f: None for f in probe.MODEL_FIELDS}
        candidate.update(sourceUrl=url, location="Rừng Hạc Vàng",
                         evidenceReferences={**{f: [] for f in probe.MODEL_FIELDS}, "location": list(reversed(index))})
        extracted, references = self.resolve(candidate, url, content, index)
        self.assertEqual(extracted["supportingEvidence"]["location"], content)
        self.assertEqual(references["location"], list(index))

    def test_bounded_segments_can_jointly_prove_date_role(self):
        url = "https://example.com/long-sentence"
        # The explicit occurrence cue and date straddle a deterministic segment boundary.
        content = "X" * 470 + " Sự cố xảy ra " + "Y" * 20 + " ngày 10/12/2026."
        index = probe.build_evidence_index(content, url)
        self.assertEqual(len(index), 2)
        candidate = {f: None for f in probe.MODEL_FIELDS}
        candidate.update(sourceUrl=url, eventDate="10/12/2026", evidenceReferences={**{f: [] for f in probe.MODEL_FIELDS}, "eventDate": list(index)})
        extracted, _ = self.resolve(candidate, url, content, index)
        self.assertEqual(extracted["eventDate"], "2026-12-10")
        self.assertEqual(extracted["supportingEvidence"]["eventDate"], content)
        for ref in index:
            candidate["evidenceReferences"]["eventDate"] = [ref]
            with self.assertRaises(probe.ExtractionValidationError):
                self.resolve(candidate, url, content, index)



    def test_explicit_named_scope_requires_restriction_sentence(self):
        url = "https://example.com/scope"
        content = "Rừng Hạc Vàng đã mở lại. Cấm tổ chức tour thương mại tại Rừng Hạc Vàng."
        index = probe.build_evidence_index(content, url)
        ids = list(index)
        candidate = {f: None for f in probe.MODEL_FIELDS}
        candidate.update(sourceUrl=url, commercialRestriction="PROHIBITED", restrictionScope="Rừng Hạc Vàng",
                         evidenceReferences={**{f: [] for f in probe.MODEL_FIELDS}, "commercialRestriction": [ids[1]], "restrictionScope": [ids[0]]})
        with self.assertRaises(probe.ExtractionValidationError):
            self.resolve(candidate, url, content, index)
        candidate["evidenceReferences"]["restrictionScope"] = [ids[1]]
        extracted, _ = self.resolve(candidate, url, content, index)
        self.assertEqual(extracted["restrictionScope"], "Rừng Hạc Vàng")

    async def test_native_reference_response_and_fail_closed_invalid_id(self):
        for fixture in ("a", "b", "c", "invalid"):
            with self.subTest(fixture=fixture):
                candidate, url, content, index = self.reference_candidate("a" if fixture == "invalid" else fixture)
                if fixture in ("b", "c"):
                    candidate["restrictionScope"] = None
                    candidate["evidenceReferences"]["restrictionScope"] = []
                if fixture == "invalid":
                    candidate["evidenceReferences"]["incidentType"] = ["unknown"]
                calls = []
                def handler(req):
                    calls.append(req.url.path)
                    if req.url.path.endswith(":countTokens"):
                        return httpx.Response(200, json={"totalTokens": 350})
                    body = json.loads(req.content)
                    self.assertIn("evidenceReferences", body["generationConfig"]["responseSchema"]["properties"])
                    self.assertNotIn("supportingEvidence", body["generationConfig"]["responseSchema"]["properties"])
                    self.assertEqual(json.loads(body["contents"][0]["parts"][0]["text"])["segments"],
                                     [{"id": span["id"], "text": span["text"]} for span in index.values()])
                    return httpx.Response(200, json={"candidates": [{"finishReason": "STOP",
                        "content": {"parts": [{"text": json.dumps(candidate, ensure_ascii=False)}]}}]})
                with patch.dict(os.environ, {"AI_SURVIVAL_PROVIDER": "gemini",
                        "AI_SURVIVAL_MODEL": "gemini-3.5-flash-lite", "GEMINI_API_KEY": "fixture-only",
                        "AI_SURVIVAL_LLM_TIMEOUT_MS": "10000", "GEMINI_QUOTA_REDIS_URL": ""}):
                    row = await probe.gemini_extract(None, url, content, True, authorized=True,
                                                     transport=httpx.MockTransport(handler), include_rejected_candidate=True)
                self.assertEqual(len(calls), 2)
                self.assertEqual(row["evidenceMode"], "SOURCE_INDEX_REFERENCES")
                self.assertEqual(row["routeAccess"], "UNVERIFIED")
                self.assertEqual(row["tripCommercialDecision"], "HOLD")
                self.assertFalse(row["commercialBlocksRouteGeometrySave"])
                if fixture == "invalid":
                    self.assertEqual(row["validationDecision"], "REJECTED")
                    self.assertNotIn("extracted", row)
                else:
                    self.assertEqual(row["validationDecision"], "ACCEPTED", row)
                    self.assertTrue(row["evidenceReferences"])
                    for field, quote in row["extracted"]["supportingEvidence"].items():
                        if row["extracted"][field] is not None:
                            self.assertIn(quote, content)


class ContractCorrectionTests(unittest.IsolatedAsyncioTestCase):
    SOURCES = EvidenceSelectionTests.SOURCES

    def actual_candidate(self, fixture):
        # Exact model fields/references from the operator's third live round.
        records = {
            "a": {
                "incidentType": "sạt lở", "location": "Cầu Gỗ", "administrativeArea": "tỉnh Lam Vũ",
                "affectedRoadOrTrail": "đường mòn Đồi Mây Tím", "physicalCondition": "sạt lở",
                "accessRestriction": "CLOSED", "publicationDate": None, "eventDate": "2026-12-10",
                "effectiveDate": "2026-12-15", "effectiveUntil": "2026-12-20",
                "statusObservedDate": "2026-12-15", "currentStatus": "PERSISTING",
                "spatialPrecision": "named_road_or_trail", "commercialRestriction": None,
                "restrictionScope": None, "sourceUrl": "https://example.com/fixture-a",
                "evidenceReferences": {
                    "incidentType": ["Ecdc327698d5e-1"], "location": ["Ecdc327698d5e-2"],
                    "publicationDate": [], "statusObservedDate": ["Ecdc327698d5e-1"]},
            },
            "b": {
                "incidentType": None, "location": "Rừng Hạc Vàng", "administrativeArea": "Lam Vũ",
                "affectedRoadOrTrail": None, "physicalCondition": None,
                "accessRestriction": "OPEN", "publicationDate": None, "eventDate": None,
                "effectiveDate": "2026-12-16", "effectiveUntil": "2026-12-31",
                "statusObservedDate": "2026-12-16", "currentStatus": "RESOLVED",
                "spatialPrecision": "named_place", "commercialRestriction": "PROHIBITED",
                "restrictionScope": None, "sourceUrl": "https://example.com/fixture-b",
                "evidenceReferences": {"location": ["E165b999f8fc6-1"], "restrictionScope": [],
                                       "statusObservedDate": ["E165b999f8fc6-1"]},
            },
            "c": {
                "incidentType": None, "location": None, "administrativeArea": None,
                "affectedRoadOrTrail": None, "physicalCondition": None, "accessRestriction": "OPEN",
                "publicationDate": None, "eventDate": None, "effectiveDate": None, "effectiveUntil": None,
                "statusObservedDate": None, "currentStatus": "RESOLVED", "spatialPrecision": "named_place",
                "commercialRestriction": "CONDITIONAL", "restrictionScope": "Rừng Hạc Vàng",
                "sourceUrl": "https://example.com/fixture-c",
                "evidenceReferences": {"accessRestriction": ["Ec01e314b7d58-1"],
                    "currentStatus": ["Ec01e314b7d58-1"], "spatialPrecision": ["Ec01e314b7d58-1"],
                    "statusObservedDate": None},
            },
        }
        return records[fixture]

    def validate(self, candidate, fixture):
        url, content = candidate["sourceUrl"], self.SOURCES[fixture]
        index = probe.build_evidence_index(content, url)
        resolved, refs = probe.resolve_evidence_references(candidate, url, content, index)
        return probe.validate_extraction(resolved, url, content), refs

    def new_wire_candidate(self, fixture):
        # New, deliberately authored response to the same source, not a runtime repair.
        old = self.actual_candidate(fixture)
        candidate = {f: old[f] for f in (*probe.MODEL_FIELDS, "sourceUrl")}
        fields = {
            "a": {"incidentType": 1, "location": 2, "administrativeArea": 1, "affectedRoadOrTrail": 1,
                  "physicalCondition": 1, "accessRestriction": 3, "eventDate": 2,
                  "effectiveDate": 3, "effectiveUntil": 3, "statusObservedDate": 1, "currentStatus": 1},
            "b": {"location": 1, "administrativeArea": 1, "accessRestriction": 1, "effectiveDate": 2,
                  "effectiveUntil": 2, "statusObservedDate": 1, "currentStatus": 1, "commercialRestriction": 2},
            "c": {"accessRestriction": 1, "currentStatus": 1, "commercialRestriction": 2, "restrictionScope": 1},
        }[fixture]
        ids = list(probe.build_evidence_index(self.SOURCES[fixture], candidate["sourceUrl"]))
        candidate["evidenceReferences"] = {f: [ids[fields[f]-1]] if f in fields else [] for f in probe.MODEL_FIELDS}
        return candidate

    def test_exact_live_replays_remain_rejected_and_ids_match(self):
        for fixture in ("a", "b", "c"):
            with self.subTest(fixture=fixture):
                candidate = self.actual_candidate(fixture)
                original = json.loads(json.dumps(candidate))
                index = probe.build_evidence_index(self.SOURCES[fixture], candidate["sourceUrl"])
                for refs in candidate["evidenceReferences"].values():
                    if refs:
                        self.assertTrue(all(ref in index for ref in refs))
                with self.assertRaisesRegex(probe.ExtractionValidationError, "Invalid reference extraction schema"):
                    self.validate(candidate, fixture)
                # Isolate the missing-key error, removing only the retired model field in the test.
                projected = {f: v for f, v in candidate.items() if f != "spatialPrecision"}
                projected["evidenceReferences"] = {f: v for f, v in candidate["evidenceReferences"].items()
                                                   if f != "spatialPrecision"}
                with self.assertRaisesRegex(probe.ExtractionValidationError, "Missing required evidence reference properties: .*administrativeArea"):
                    self.validate(projected, fixture)
                self.assertEqual(candidate, original)

    def test_complete_reference_arrays_and_derived_precision(self):
        for fixture, expected in (("a", "named_road_or_trail"), ("b", "named_place")):
            candidate = self.new_wire_candidate(fixture)
            parsed, refs = self.validate(candidate, fixture)
            self.assertEqual(parsed["spatialPrecision"], expected)
            target = probe.PRECISION_FIELDS[expected]
            self.assertEqual(refs["spatialPrecision"], refs[target])
            self.assertEqual(parsed["supportingEvidence"]["spatialPrecision"], parsed["supportingEvidence"][target])
            with self.subTest(fixture=fixture):
                candidate["evidenceReferences"].pop("administrativeArea")
                with self.assertRaisesRegex(probe.ExtractionValidationError, "administrativeArea"):
                    self.validate(candidate, fixture)

    def test_null_reference_representation_is_strict(self):
        candidate = self.new_wire_candidate("a")
        for invalid in (None, [candidate["evidenceReferences"]["location"][0]], "", {}):
            candidate["evidenceReferences"]["publicationDate"] = invalid
            with self.subTest(invalid=invalid), self.assertRaisesRegex(probe.ExtractionValidationError, "Null field requires an empty evidence array"):
                self.validate(candidate, "a")
        candidate["evidenceReferences"].pop("publicationDate")
        with self.assertRaisesRegex(probe.ExtractionValidationError, "Missing required evidence reference properties"):
            self.validate(candidate, "a")
        candidate["evidenceReferences"]["publicationDate"] = []
        parsed, refs = self.validate(candidate, "a")
        self.assertIsNone(parsed["publicationDate"])
        self.assertEqual(refs["publicationDate"], [])

    def test_c_scope_not_repaired_or_used_as_location(self):
        candidate = self.new_wire_candidate("c")
        with self.assertRaisesRegex(probe.ExtractionValidationError, "restrictionScope: Irrelevant"):
            self.validate(candidate, "c")
        self.assertEqual(candidate["restrictionScope"], "Rừng Hạc Vàng")
        candidate["restrictionScope"] = None
        candidate["evidenceReferences"]["restrictionScope"] = []
        parsed, refs = self.validate(candidate, "c")
        self.assertEqual(parsed["commercialRestriction"], "CONDITIONAL")
        self.assertIsNone(parsed["location"])
        self.assertIsNone(parsed["spatialPrecision"])
        self.assertIsNone(parsed["supportingEvidence"]["spatialPrecision"])
        self.assertEqual(refs["spatialPrecision"], [])

    def test_precision_uses_only_validated_location_fields(self):
        url = "https://example.com/other-area"
        content = "Cấm tổ chức tour thương mại tại Rừng Trúc. Tỉnh Sơn Nam."
        index = probe.build_evidence_index(content, url)
        ids = list(index)
        candidate = {f: None for f in probe.MODEL_FIELDS}
        candidate.update(sourceUrl=url, commercialRestriction="PROHIBITED", restrictionScope="Rừng Trúc",
                         evidenceReferences={f: [] for f in probe.MODEL_FIELDS})
        candidate["evidenceReferences"].update(commercialRestriction=[ids[0]], restrictionScope=[ids[0]])
        parsed, refs = probe.resolve_evidence_references(candidate, url, content, index)
        self.assertIsNone(probe.validate_extraction(parsed, url, content)["spatialPrecision"])
        self.assertEqual(refs["spatialPrecision"], [])
        candidate["administrativeArea"] = "Tỉnh Sơn Nam"
        candidate["evidenceReferences"]["administrativeArea"] = [ids[1]]
        parsed, refs = probe.resolve_evidence_references(candidate, url, content, index)
        self.assertEqual(probe.validate_extraction(parsed, url, content)["spatialPrecision"], "administrative_area")
        self.assertEqual(refs["spatialPrecision"], [ids[1]])

    async def test_actual_serialized_schema_requires_all_reference_arrays(self):
        candidate = self.new_wire_candidate("a")
        schemas = []
        def handler(req):
            body = json.loads(req.content)
            if req.url.path.endswith(":countTokens"):
                config = body["generateContentRequest"]["generationConfig"]
                schemas.append(config["responseSchema"])
                return httpx.Response(200, json={"totalTokens": 350})
            config = body["generationConfig"]
            schemas.append(config["responseSchema"])
            self.assertEqual(config["responseMimeType"], "application/json")
            return httpx.Response(200, json={"candidates": [{"finishReason": "STOP",
                "content": {"parts": [{"text": json.dumps(candidate, ensure_ascii=False)}]}}]})
        with patch.dict(os.environ, {"AI_SURVIVAL_PROVIDER": "gemini",
                "AI_SURVIVAL_MODEL": "gemini-3.5-flash-lite", "GEMINI_API_KEY": "fixture-only",
                "AI_SURVIVAL_LLM_TIMEOUT_MS": "10000", "GEMINI_QUOTA_REDIS_URL": ""}):
            row = await probe.gemini_extract(None, candidate["sourceUrl"], self.SOURCES["a"], True,
                                              authorized=True, transport=httpx.MockTransport(handler))
        self.assertEqual(len(schemas), 2)
        self.assertEqual(schemas[0], schemas[1])
        schema = schemas[1]
        self.assertEqual(set(schema["required"]), set(probe.MODEL_FIELDS) | {"sourceUrl", "evidenceReferences"})
        self.assertNotIn("spatialPrecision", schema["properties"])
        nested = schema["properties"]["evidenceReferences"]
        self.assertEqual(set(nested["required"]), set(probe.MODEL_FIELDS))
        self.assertEqual(set(nested["properties"]), set(probe.MODEL_FIELDS))
        for field in probe.MODEL_FIELDS:
            self.assertTrue(schema["properties"][field]["nullable"])
            self.assertEqual(nested["properties"][field], {"type": "ARRAY", "nullable": False,
                "minItems": 0, "maxItems": probe.EVIDENCE_REFERENCE_LIMIT, "items": {"type": "STRING"}})
        self.assertEqual(row["validationDecision"], "ACCEPTED", row)
        self.assertEqual(row["routeAccess"], "UNVERIFIED")
        self.assertEqual(row["tripCommercialDecision"], "HOLD")
        self.assertFalse(row["commercialBlocksRouteGeometrySave"])



if __name__ == "__main__":
    unittest.main()
