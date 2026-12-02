import json
import unittest
from urllib.error import HTTPError
from unittest.mock import mock_open, patch

from app.gemini_quota import GeminiQuotaLimited
from app.knowledge_visual_review import assess_icons, redundant_icon_pictures, retry_delay


class VisualReviewTests(unittest.TestCase):
    def test_partial_response_retains_only_source_grounded_dispositions(self):
        batch = [("logo", b"logo", ""), ("icon", b"icon", "Weather"),
                 ("diagram", b"diagram", "Follow the trail"), ("missing", b"missing", "Other")]
        results = [
            {"id": 0, "category": "publisher_logo", "adds_information": False},
            {"id": 1, "category": "redundant_icon", "adds_information": False, "evidence_text": "not in source"},
            {"id": 2, "category": "extract_required", "adds_information": True},
        ]
        body = json.dumps({"choices": [{"message": {"content": json.dumps({"results": results})}}]})
        with patch("app.knowledge_visual_review.urlopen", mock_open(read_data=body)):
            self.assertEqual(assess_icons(batch, "test-key", "test-model"), {
                "logo": "AUTO_EXCLUDE", "icon": "MANUAL_REVIEW", "diagram": "EXTRACT_REQUIRED",
            })

    def test_retry_after_is_not_capped_to_inline_wait(self):
        error = HTTPError("https://example.invalid", 429, "rate limited", {"Retry-After": "120"}, None)
        with error:
            self.assertEqual(retry_delay(error, 0), 120)
        self.assertEqual(retry_delay(TimeoutError(), 1), 2)

    def test_vision_uses_background_admission_before_contacting_gemini(self):
        with (
            patch("app.knowledge_visual_review.admit_generation", side_effect=GeminiQuotaLimited(40)) as admission,
            patch("app.knowledge_visual_review.urlopen") as send,
        ):
            with self.assertRaises(GeminiQuotaLimited):
                assess_icons([("logo", b"logo", "")], "test-key", "test-model")
        admission.assert_called_once_with("test-model", background=True)
        send.assert_not_called()

    def test_disabled_vision_does_not_hide_a_pending_dependency(self):
        with patch.dict("os.environ", {"GEMINI_API_KEY": ""}):
            self.assertEqual(redundant_icon_pictures(b"", None, [], set()), ({}, False, 0))
            self.assertEqual(redundant_icon_pictures(b"", None, [], set(), resuming=True), ({}, True, 0))
