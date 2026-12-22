import json
import unittest
from datetime import date
from unittest.mock import AsyncMock, patch

import httpx

from app.incident_discovery import build_evidence_index
from app.incident_discovery_api import diagnostic_run, discover, incident_identity
from fastapi import HTTPException
from app.incident_spatial_evidence import chainages, documented_chainage_origins, documented_road_anchors, followup_plans, spatial_evidence, search_calibration_tokens
from app.test_incident_discovery import extractor_for

URL = "https://example.com/independent"
SCOPE = "Rừng Mây Tím|Lam Vũ"
ROAD = "đường Rừng Mây Tím"
TEXT = f"Sạt lở tại Km12+00 trên {ROAD}, tỉnh Lam Vũ; tọa độ điểm sạt lở WGS84: vĩ độ: 21.012; kinh độ: 105.123."


def facts(text=TEXT, location="Km12+00"):
    return {"incidentType": "sạt lở", "location": location, "affectedRoadOrTrail": ROAD,
            "administrativeArea": "Lam Vũ", "eventDate": "2026-12-10", "spatialPrecision": "named_road_or_trail",
            "supportingEvidence": {"location": text, "affectedRoadOrTrail": text}}


class SpatialEvidenceTests(unittest.TestCase):
    def test_search_references_require_direction_and_locality(self):
        def keys(text):
            return [(t["name"], t["meters"]) for t in search_calibration_tokens(URL, text, ROAD, SCOPE)]
        context = f"Tỉnh Lam Vũ. {ROAD} "
        self.assertEqual(keys(context + "từ Cổng Rừng đến Đài Mây. Chiều dài 4,5 km."),
                         [("Cổng Rừng", 0), ("Đài Mây", 4500)])
        self.assertEqual(keys(context + "qua rừng. Trạm Xanh cách Km0 2 km."), [("Trạm Xanh", 2000)])
        self.assertEqual(keys(context + "qua rừng. Trạm Xanh tại Km2, đi tiếp 3 km theo chiều tăng lý trình đến Cầu Sen."),
                         [("Trạm Xanh", 2000), ("Cầu Sen", 5000)])
        for text in ("dự kiến từ Cổng Rừng đến Đài Mây dài 4 km.", "qua Trạm Xanh cách Cầu Sen 2 km.",
                     "thuộc tỉnh Đông Bắc. Cầu Sen tại Km3.", "qua Trạm Xanh gần Km2."):
            self.assertEqual(keys(context + text), [])

    def test_road_calibration_uses_documented_endpoints_without_explicit_km0(self):
        text = f"{ROAD}, tỉnh Lam Vu, có điểm đầu từ Cổng Rừng, điểm cuối là Đài Quan Sát, chiều dài 12 km."
        anchors = documented_road_anchors(URL, text, ROAD, SCOPE)
        self.assertEqual([(a["value"]["name"], a["value"]["meters"], a["value"]["basis"]) for a in anchors],
                         [("Cổng Rừng", 0, "DOCUMENTED_ENDPOINT_LENGTH"), ("Đài Quan Sát", 12000, "DOCUMENTED_ENDPOINT_LENGTH")])
        self.assertTrue(all(a["evidenceReferences"][0] in build_evidence_index(text, URL) for a in anchors))
        self.assertEqual(documented_road_anchors(URL, text.replace("có điểm đầu", "dự kiến điểm đầu"), ROAD, SCOPE), [])
        self.assertEqual(documented_road_anchors(URL, text, "đường khác", SCOPE), [])

    def test_nonzero_named_road_anchor(self):
        text = f"Km3+200 của {ROAD} tại Trạm Kiểm Lâm, tỉnh Lam Vu."
        anchors = documented_road_anchors(URL, text, ROAD, SCOPE)
        self.assertEqual([(a["value"]["name"], a["value"]["meters"], a["value"]["basis"]) for a in anchors],
                         [("Trạm Kiểm Lâm", 3200, "EXPLICIT_MARKER")])
        self.assertEqual(documented_road_anchors(URL, text.replace("tại", "gần"), ROAD, SCOPE), [])

    def test_explicit_km0_origin_not_itinerary_start(self):
        text = f"Km0 của {ROAD} tại Cổng Rừng Mây Tím, tỉnh Lam Vu."
        claims = documented_chainage_origins(URL, text, ROAD, SCOPE)
        self.assertEqual(len(claims), 1)
        self.assertEqual(claims[0]["value"]["meters"], 0)
        self.assertEqual(claims[0]["value"]["sourceUrl"], URL)
        self.assertIn(claims[0]["evidenceReferences"][0], build_evidence_index(text, URL))
        for invalid in (text.replace("Km0", "Km1"), text.replace("tại", "gần"),
                        text.replace("Km0 của", "Chuyến đi theo"), text.replace("Lam Vu", "Nơi Khác")):
            self.assertEqual(documented_chainage_origins(URL, invalid, ROAD, SCOPE), [])

    def test_explicit_coordinates_and_chainage_reference_original_unicode(self):
        evidence = spatial_evidence(URL, TEXT, facts())
        self.assertEqual(evidence["fields"]["coordinates"]["value"],
                         {"longitude": 105.123, "latitude": 21.012, "crs": "EPSG:4326"})
        self.assertEqual(evidence["fields"]["chainage"]["value"], {"fromMeters": 12000})
        index = build_evidence_index(TEXT, URL)
        for claim in evidence["fields"].values():
            for ref in claim["evidenceReferences"]:
                span = index[ref]
                self.assertEqual(TEXT[span["start"]:span["end"]], span["text"])
        self.assertNotIn(TEXT, json.dumps(evidence, ensure_ascii=False))

    def test_rejects_unsupported_crs_unrelated_coordinates_and_estimates(self):
        for text in (TEXT.replace("WGS84", "VN-2000"), TEXT.replace("tọa độ điểm sạt lở", "tọa độ cổng"),
                     TEXT.replace("WGS84", "ước tính WGS84"), TEXT.replace("105.123", "115.123")):
            self.assertNotIn("coordinates", spatial_evidence(URL, text, facts(text))["fields"])

    def test_conflict_and_chainage_range(self):
        conflict = TEXT + " Tọa độ khác: vĩ độ: 21.013; kinh độ: 105.124."
        self.assertEqual(spatial_evidence(URL, conflict, facts())["status"], "CONFLICT")
        loc = "Km12+00 đến Km12+900"
        text = f"sạt lở tại {loc} trên {ROAD}."
        self.assertEqual(spatial_evidence(URL, text, facts(text, loc))["fields"]["chainage"]["value"],
                         {"fromMeters": 12000, "toMeters": 12900})

    def test_distinct_explicit_marker_coordinates_are_not_same_event(self):
        other = TEXT.replace("Km12+00", "Km12+900").replace("105.123", "105.124")
        both = TEXT + "\n" + other
        self.assertEqual(spatial_evidence(URL, both, facts())["fields"]["coordinates"]["value"]["longitude"], 105.123)
        self.assertEqual(spatial_evidence(URL, both, facts(other, "Km12+900"))["fields"]["coordinates"]["value"]["longitude"], 105.124)

    def test_invalid_chainage_not_parsed_as_valid_prefix(self):
        self.assertEqual(chainages("Km12+1000, Km123456, Km12+900, Km12+00"), {12000, 12900})

    def test_event_identity_uses_explicit_anchors_and_keeps_source_evidence_distinct(self):
        first = facts()
        same = incident_identity(URL, first)
        second = incident_identity(URL + "/other", first)
        self.assertEqual(same["incidentId"], second["incidentId"])
        self.assertNotEqual(same["evidenceId"], second["evidenceId"])
        self.assertNotEqual(incident_identity(URL, {**first, "eventDate": "2024-12-10"})["incidentId"], same["incidentId"])
        incomplete = {**first, "eventDate": None}
        self.assertNotEqual(incident_identity(URL, incomplete)["incidentId"],
                            incident_identity(URL + "/other", incomplete)["incidentId"])

    def test_multiple_validated_events_from_one_source_keep_independent_targets(self):
        candidate = {"sourceUrl": URL, "physicalSearchSignal": True, "mentionedChainageMeters": [12000]}
        first = {**facts(), "sourceUrl": URL}
        second = {**first, "eventDate": "2024-12-10"}
        plans = [p for p in followup_plans([candidate], [first, second], SCOPE) if p["intent"] == "SPATIAL_COORDINATES"]
        self.assertEqual(len({p["targetKey"] for p in plans}), 2)
        self.assertEqual(len({p["leadId"] for p in plans}), 2)

    def test_named_landmark_is_not_a_nearby_reference(self):
        for prefix, expected in (("tại", True), ("gần", False)):
            text = f"sạt lở {prefix} Cầu Gỗ, tỉnh Lam Vũ."
            f = facts(text, "Cầu Gỗ")
            f.update(affectedRoadOrTrail=None, spatialPrecision="named_place")
            self.assertEqual("landmark" in spatial_evidence(URL, text, f)["fields"], expected)

    def test_explicit_section_endpoints_preserved(self):
        loc = "đoạn từ Cầu Gỗ đến Cổng Rừng"
        text = f"sạt lở {loc} trên {ROAD}."
        result = spatial_evidence(URL, text, facts(text, loc))
        self.assertEqual(result["fields"]["sectionEndpoints"]["value"], {"start": "Cầu Gỗ", "end": "Cổng Rừng"})

    def test_bach_ma_markers_are_distinct_leads_not_same_incident(self):
        sources = [{"sourceUrl": URL, "physicalSearchSignal": True, "mentionedChainageMeters": [12000, 12900],
                    "searchScopes": ["Bạch Mã|Huế"]}]
        plans = followup_plans(sources, [], "Bạch Mã|Huế")
        self.assertEqual(len({p["leadId"] for p in plans}), 2)
        self.assertTrue(any("Km12+000" in p["query"] for p in plans))
        self.assertTrue(any("Km12+900" in p["query"] for p in plans))

    def test_current_search_target_outside_authority_first_list_gets_priority(self):
        # Replay the shape of the live failure using independent metadata, not publisher excerpts.
        def lead(host, markers, *, recent=False, authority=False, path="a"):
            return {"sourceUrl": f"https://{host}/{path}", "mentionedChainageMeters": markers,
                    "physicalSearchSignal": True, "searchScopes": [SCOPE],
                    "searchIntents": ["RECENT_ACCESS_STATUS" if recent else "INCIDENT_HISTORY"],
                    "sourcePriority": "GOVERNMENT_DOMAIN_REVIEW" if authority else "OTHER_SOURCE_REVIEW"}
        candidates = [lead("old.example.gov.vn", [13000], authority=True, path=str(i)) for i in range(8)]
        candidates.extend([lead("history.example", [12900]), lead("multi.example", [6000, 9500, 12000]),
                           lead("news-one.example", [12000], recent=True), lead("news-two.example", [12000], recent=True)])
        plans = followup_plans(candidates, [], SCOPE)
        coordinate_plans = [p for p in plans if p["intent"] == "SPATIAL_COORDINATES"]
        self.assertEqual(coordinate_plans[0]["targetChainageMeters"], 12000)
        self.assertEqual(sum(p["targetChainageMeters"] == 13000 for p in coordinate_plans), 1)
        self.assertIn(12900, [p["targetChainageMeters"] for p in coordinate_plans])

    def test_validated_event_context_is_not_applied_to_other_marker(self):
        candidate = {"sourceUrl": URL, "physicalSearchSignal": True, "mentionedChainageMeters": [12000, 12900]}
        fact = {**facts(), "sourceUrl": URL, "spatialEvidence": spatial_evidence(URL, TEXT, facts())}
        plans = followup_plans([candidate], [fact], SCOPE)
        self.assertEqual({p["targetChainageMeters"] for p in plans}, {12900})
        self.assertTrue(all(ROAD not in p["query"] and "2026-12-10" not in p["query"] for p in plans))

    def test_distinct_validated_road_and_event_date_keep_distinct_leads(self):
        candidates = [{"sourceUrl": URL + suffix, "physicalSearchSignal": True, "mentionedChainageMeters": [12000]}
                      for suffix in ("/old", "/new")]
        extracted = [{**facts(), "sourceUrl": c["sourceUrl"], "eventDate": date,
                      "affectedRoadOrTrail": road} for c, date, road in zip(candidates, ("2021-10-01", "2026-12-10"), ("Đường A", "Đường B"))]
        plans = followup_plans(candidates, extracted, SCOPE)
        self.assertEqual(len({p["leadId"] for p in plans}), 2)
        self.assertTrue(any("Đường A" in p["query"] and "2021-10-01" in p["query"] for p in plans))
        self.assertTrue(any("Đường B" in p["query"] and "2026-12-10" in p["query"] for p in plans))

    def test_publication_recency_prioritizes_search_without_inventing_event_date(self):
        leads = [{"sourceUrl": URL + "/old", "physicalSearchSignal": True, "mentionedChainageMeters": [13000],
                  "sourcePublishedDate": "2021-10-01", "searchIntents": ["RECENT_ACCESS_STATUS"]},
                 {"sourceUrl": URL + "/new", "physicalSearchSignal": True, "mentionedChainageMeters": [12000],
                  "sourcePublishedDate": "2026-12-10"}]
        plans = followup_plans(leads, [], SCOPE, as_of=date(2026, 12, 19))
        self.assertEqual(plans[0]["targetChainageMeters"], 12000)
        self.assertNotIn("2026-12-10", plans[0]["query"])


class FollowupTests(unittest.IsolatedAsyncioTestCase):
    async def test_deferred_diagnostic_never_prints_continuation_token(self):
        with patch("dotenv.load_dotenv"), patch.dict("os.environ", {"AI_SURVIVAL_SERVICE_TOKEN": "fake-secret"}), \
             patch("app.incident_discovery_api.discover", new_callable=AsyncMock,
                   side_effect=[{"continuationToken": "private-continuation"}, {"status": "AVAILABLE"}]) as run, \
             patch("builtins.print") as output:
            await diagnostic_run([SCOPE], deferred_spatial=True)
            self.assertEqual(run.await_count, 2)
            self.assertTrue(run.await_args_list[0].kwargs["defer_spatial"])
            self.assertEqual(run.await_args_list[1].kwargs["continuation_token"], "private-continuation")
            self.assertEqual([json.loads(call.args[0])["phase"] for call in output.call_args_list],
                             ["INITIAL", "CONTINUATION"])
            self.assertNotIn("private-continuation", str(output.call_args_list))

    async def test_initial_notice_and_signed_continuation_do_not_repeat_discovery(self):
        calls = []
        private_text = "Rừng Mây Tím Lam Vũ sạt lở Km12; nội dung không được cấp phép"
        def handler(req):
            q = json.loads(req.content)["query"]
            calls.append(q)
            return httpx.Response(200, json={"results": [{"url": URL, "title": private_text}]})
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            initial = await discover(client, SCOPE, "fixture-key", {}, defer_spatial=True,
                                     continuation_secret="fixture-secret")
            self.assertEqual(initial["spatialFollowup"]["status"], "QUEUED")
            self.assertFalse(any("GPS" in q for q in calls))
            self.assertEqual(initial["candidates"][0]["sourceUrl"], URL)
            self.assertEqual(initial["validatedExtractions"], [])
            self.assertNotIn(private_text, json.dumps(initial, ensure_ascii=False))
            token = initial["continuationToken"]
            calls.clear()
            resumed = await discover(client, SCOPE, "fixture-key", {}, continuation_token=token,
                                     continuation_secret="fixture-secret", spatial_calls=1)
            self.assertEqual(len(calls), 1)
            self.assertIn("GPS", calls[0])
            self.assertNotIn("continuationToken", resumed)
            self.assertEqual(resumed["searchCounts"], initial["searchCounts"])
            for invalid, wrong_scope in ((token + "x", SCOPE), (token, "Một nơi khác|Lam Vũ")):
                with self.assertRaises(HTTPException) as err:
                    await discover(client, wrong_scope, "fixture-key", {}, continuation_token=invalid,
                                   continuation_secret="fixture-secret")
                self.assertEqual(err.exception.status_code, 409)
            self.assertEqual(len(calls), 1)
            no_key = await discover(client, SCOPE, None, {}, continuation_token=token,
                                    continuation_secret="fixture-secret", spatial_calls=1)
            self.assertEqual(no_key["candidates"], initial["candidates"])
            self.assertEqual(no_key["spatialFollowup"]["status"], "INCOMPLETE")
            self.assertEqual(len(calls), 1)

    async def test_diagnostic_extraction_is_opt_in_and_manifest_gated(self):
        with patch("dotenv.load_dotenv"), patch.dict("os.environ", {"ROUTE_DISCOVERY_GEMINI_CONFIRMED": "true"}), \
             patch("app.incident_discovery_api.authorized_sources", return_value={}) as manifest, \
             patch("app.incident_discovery_api.discover", new_callable=AsyncMock, return_value={}) as run, \
             patch("builtins.print"):
            await diagnostic_run([SCOPE])
            manifest.assert_not_called()
            self.assertEqual(run.await_args.args[3], {})
            self.assertFalse(run.await_args.kwargs["confirmed"])
            with self.assertRaisesRegex(SystemExit, "No authorized extraction content"):
                await diagnostic_run([SCOPE], authorized_extraction=True)
            manifest.return_value = {URL: TEXT}
            await diagnostic_run([SCOPE], authorized_extraction=True)
            self.assertEqual(run.await_args.args[3], {URL: TEXT})
            self.assertTrue(run.await_args.kwargs["confirmed"])

    async def test_followup_budget_targets_all_discovery_leads_not_display_list(self):
        # Eight authority-priority historical sources hide the more relevant target from UI ranking.
        old = [{"url": f"https://old.example.gov.vn/{i}", "title": "Rừng Mây Tím Lam Vũ sạt lở Km13"} for i in range(8)]
        old.append({"url": "https://more.example/a", "title": "Rừng Mây Tím Lam Vũ hư hỏng Km6 và Km9+500"})
        current = [{"url": f"https://news{i}.example/a", "title": "Rừng Mây Tím Lam Vũ sạt lở Km12"} for i in range(2)]
        diagnostics = []
        async def handler(req):
            data = json.loads(req.content)
            if "GPS" in data["query"] or "lý trình" in data["query"]:
                # No spatial result: still use the second round for the original target.
                return httpx.Response(200, json={"results": []})
            return httpx.Response(200, json={"results": current if data.get("time_range") else old})
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            result = await discover(client, SCOPE, "fixture-key", {}, diagnostics=diagnostics.append)
        spatial = [d for d in diagnostics if d["intent"].startswith("SPATIAL_")]
        self.assertEqual(result["spatialVersion"], 2)
        self.assertEqual(result["spatialFollowup"]["planned"], 4)
        self.assertEqual(result["spatialFollowup"]["searchedTargets"], 2)
        self.assertEqual(result["spatialFollowup"]["deferredTargets"], 2)
        self.assertEqual([d["targetChainageMeters"] for d in spatial if d["intent"] == "SPATIAL_COORDINATES"], [12000, 13000])
        self.assertTrue(any(d["targetChainageMeters"] == 12000 and d["intent"] == "SPATIAL_REFERENCE" for d in spatial))
        self.assertTrue(all("sạt lở" in d["query"] for d in spatial))
        self.assertEqual(result["validatedExtractions"], [])
    async def test_followup_unverified_lead_quota_stops_and_preserves_original(self):
        seen = []
        extractor = AsyncMock()
        async def handler(req):
            q = json.loads(req.content)["query"]
            seen.append(q)
            if "GPS" in q:
                return httpx.Response(429)
            return httpx.Response(200, json={"results": [{"url": URL, "title": "Rừng Mây Tím Lam Vũ sạt lở Km12"}]})
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            result = await discover(client, SCOPE, "fixture-key", {}, confirmed=True, extractor=extractor)
        self.assertEqual(result["spatialFollowup"]["status"], "INCOMPLETE")
        self.assertEqual(result["spatialFollowup"]["planned"], 1)
        self.assertEqual(result["candidates"][0]["sourceUrl"], URL)
        self.assertFalse(any("lý trình" in q for q in seen))
        extractor.assert_not_awaited()

    async def test_followup_adds_independent_lead_never_extracts_unauthorized(self):
        extractor = AsyncMock()
        async def handler(req):
            q = json.loads(req.content)["query"]
            source = URL + "/new" if "GPS" in q else URL
            return httpx.Response(200, json={"results": [{"url": source, "title": "Rừng Mây Tím Lam Vũ sạt lở Km12"}]})
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            with patch.dict("os.environ", {"ROUTE_SPATIAL_FOLLOWUP_CALLS": "1"}):
                result = await discover(client, SCOPE, "fixture-key", {}, confirmed=True, extractor=extractor)
        self.assertEqual(result["spatialFollowup"]["planned"], 1)
        self.assertEqual({c["sourceUrl"] for c in result["candidates"]}, {URL, URL + "/new"})
        self.assertEqual(result["validatedExtractions"], [])
        extractor.assert_not_awaited()

    async def test_authorized_followup_extraction_is_source_backed(self):
        # Independently authored case, not a real incident or a claimed real coordinate.
        source = URL + "/authorized"
        text = TEXT.replace("Sạt lở", "sạt lở", 1)
        extractor = extractor_for({"incidentType": "sạt lở", "location": "Km12+00",
                                   "affectedRoadOrTrail": ROAD, "administrativeArea": "Lam Vũ"})
        def handler(req):
            q = json.loads(req.content)["query"]
            return httpx.Response(200, json={"results": [{"url": source if "GPS" in q else URL,
                                                           "title": "Rừng Mây Tím Lam Vũ sạt lở Km12"}]})
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            result = await discover(client, SCOPE, "fixture-key", {source: text}, confirmed=True, extractor=extractor)
        self.assertEqual(len(result["validatedExtractions"]), 1)
        actual = result["validatedExtractions"][0]
        self.assertEqual(actual["sourceUrl"], source)
        self.assertIn("coordinates", actual["spatialEvidence"]["fields"])
        self.assertNotIn("supportingEvidence", actual)
        self.assertEqual(extractor.await_args.kwargs["output_tokens"], 1024)

    async def test_followup_timeout_preserves_source_and_does_not_retry_unbounded(self):
        attempts = []
        async def handler(req):
            q = json.loads(req.content)["query"]
            if "GPS" in q or "lý trình" in q:
                attempts.append(q)
                raise httpx.ReadTimeout("fixture")
            return httpx.Response(200, json={"results": [{"url": URL, "title": "Rừng Mây Tím Lam Vũ sạt lở Km12"}]})
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            result = await discover(client, SCOPE, "fixture-key", {})
        self.assertEqual(len(attempts), 2)
        self.assertEqual(result["spatialFollowup"]["status"], "INCOMPLETE")
        self.assertEqual(result["candidates"][0]["sourceUrl"], URL)

    async def test_second_round_uses_newly_validated_road_reference(self):
        source = URL + "/road"
        text = f"sạt lở tại Km12+00 trên {ROAD}, tỉnh Lam Vũ."
        extractor = extractor_for({"incidentType": "sạt lở", "location": "Km12+00",
                                   "affectedRoadOrTrail": ROAD, "administrativeArea": "Lam Vũ"})
        seen = []
        def handler(req):
            q = json.loads(req.content)["query"]
            seen.append(q)
            return httpx.Response(200, json={"results": [{"url": source if "GPS" in q else URL,
                                                           "title": "Rừng Mây Tím Lam Vũ sạt lở Km12"}]})
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            await discover(client, SCOPE, "fixture-key", {source: text}, confirmed=True, extractor=extractor)
        self.assertTrue(any(ROAD in q and "lý trình" in q for q in seen))
