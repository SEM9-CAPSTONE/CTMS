import unittest
from datetime import date

from app.access_report_evidence import (
    access_article_link, current_access_report, replaced_visit_suspension,
    reported_access_claims, visit_reopening_dates,
)


class AccessReportEvidenceTests(unittest.TestCase):
    def test_suspension_requires_a_current_period_separate_from_publication(self):
        today = date(2026, 12, 23)
        claim = {"scope": "Vườn Quốc gia Núi Gió", "restriction": "SUSPENDED", "activities": ["VISIT"]}
        self.assertFalse(current_access_report(claim, "2026-12-23", today))
        self.assertFalse(current_access_report({**claim, "effectiveFrom": "2025-10-10"}, "2026-12-23", today))
        self.assertTrue(current_access_report({**claim, "effectiveFrom": "2026-12-20"}, None, today))
        self.assertTrue(current_access_report({**claim, "effectiveFrom": "2025-10-10",
                                               "effectiveUntil": "2027-01-01"}, None, today))
        self.assertFalse(current_access_report({**claim, "effectiveUntil": "2026-12-22"}, None, today))

    def test_reopening_only_replaces_an_older_suspension_of_the_same_visit_scope(self):
        scope = "Vườn Quốc gia Núi Gió"
        openings = visit_reopening_dates(
            f"{scope} chính thức mở cửa đón khách tham quan trở lại từ ngày 20/12/2026.",
            [scope, "Núi Gió"], date(2026, 12, 23))
        self.assertEqual(openings, {"vuon quoc gia nui gio": "2026-12-20"})
        claim = {"scope": scope, "restriction": "SUSPENDED", "activities": ["VISIT"]}
        self.assertTrue(replaced_visit_suspension(claim, "2026-12-01", openings))
        self.assertFalse(replaced_visit_suspension(claim, "2026-12-21", openings))
        self.assertFalse(replaced_visit_suspension({**claim, "scope": "Núi Gió"}, "2026-12-01", openings))
        self.assertFalse(replaced_visit_suspension({**claim, "activities": ["TRAFFIC"]}, "2026-12-01", openings))

    def test_search_refs_keep_article_links_and_skip_login_or_social_urls(self):
        self.assertTrue(access_article_link("https://example.gov.vn/thong-bao/123"))
        self.assertTrue(access_article_link("https://example.gov.vn/?id=123"))
        self.assertFalse(access_article_link("https://example.gov.vn/"))
        self.assertFalse(access_article_link("https://example.gov.vn/dang-nhap"))
        self.assertFalse(access_article_link("https://www.facebook.com/posts/123"))

    def test_reported_access_scope_uses_an_explicit_alias_and_preserves_activity(self):
        report = ("Ghềnh Mây (còn gọi là Hục Gió) nằm ở ven biển. "
                  "Ban Quản lý cấm trekking tự phát xuống Hục Gió, Mũi Sao và bãi Đá Xanh.")
        self.assertEqual(reported_access_claims(report, ["Ghềnh Mây"]), [
            {"scope": "Hục Gió", "matchedName": "Ghềnh Mây",
             "restriction": "PROHIBITED", "activities": ["SELF_GUIDED_TREK"]}
        ])
        self.assertEqual(reported_access_claims(report, ["Ghềnh Lạ"]), [])
        grouped = "Ngoài Mũi Sao, Hục Gió (còn gọi Ghềnh Mây) và bãi Đá Xanh cũng là những điểm không được phép trekking tự phát."
        self.assertEqual(reported_access_claims(grouped, ["Ghềnh Mây"]), [
            {"scope": "Hục Gió", "matchedName": "Ghềnh Mây",
             "restriction": "PROHIBITED", "activities": ["SELF_GUIDED_TREK"]}
        ])

    def test_suspension_applies_to_full_route_only(self):
        route = "Bến Mây – suối Tiên – đỉnh Gió"
        report = f"Riêng tuyến {route} hiện tạm dừng."
        self.assertEqual(reported_access_claims(report, ["đỉnh Gió"]), [])
        claims = reported_access_claims(report, [route])
        self.assertEqual(
            [(claim["scope"], claim["restriction"]) for claim in claims],
            [(f"tuyến {route}", "SUSPENDED")],
        )

    def test_endpoint_is_not_a_scope_when_route_starts_in_lower_case(self):
        report = "Riêng tuyến bến mây - suối tiên - đỉnh Gió hiện tạm dừng."
        self.assertEqual(reported_access_claims(report, ["đỉnh Gió"]), [])

    def test_explicit_destination_restriction_still_applies(self):
        claims = reported_access_claims("Đỉnh Gió hiện tạm dừng tham quan.", ["đỉnh Gió"])
        self.assertEqual(
            [(claim["scope"], claim["activities"]) for claim in claims],
            [("Đỉnh Gió", ["VISIT"])],
        )
