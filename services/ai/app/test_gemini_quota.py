import os
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest

from app import gemini_quota


def test_shared_quota_failure_never_calls_provider(monkeypatch):
    monkeypatch.setenv("GEMINI_QUOTA_REDIS_URL", "redis://unreachable")

    def offline(_url):
        raise OSError("private connection details")

    monkeypatch.setattr(gemini_quota, "_redis", offline)
    with pytest.raises(gemini_quota.GeminiQuotaUnavailable):
        gemini_quota.admit_generation("gemini-3.1-flash-lite", background=False)


def test_redis_admission_is_atomic_and_background_leaves_headroom(monkeypatch):
    url = os.getenv("CTMS_TEST_GEMINI_REDIS_URL")
    if not url:
        pytest.skip("Set CTMS_TEST_GEMINI_REDIS_URL for the Redis integration check")
    monkeypatch.setenv("GEMINI_QUOTA_REDIS_URL", url)
    monkeypatch.setenv("GEMINI_QUOTA_SCOPE", f"test-{uuid4().hex}")
    monkeypatch.setenv("GEMINI_QUOTA_REQUESTS_PER_MINUTE", "12")
    monkeypatch.setenv("GEMINI_QUOTA_BACKGROUND_PER_MINUTE", "3")

    def admit(background):
        model = "models/gemini-3.1-flash-lite" if background else "gemini-3.1-flash-lite"
        try:
            gemini_quota.admit_generation(model, background=background)
            return True
        except gemini_quota.GeminiQuotaLimited as error:
            assert 1 <= error.retry_after <= 60
            return False

    with ThreadPoolExecutor(max_workers=8) as workers:
        assert sum(workers.map(admit, [True] * 10)) == 3
        assert sum(workers.map(admit, [False] * 15)) == 9
