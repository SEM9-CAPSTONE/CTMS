"""Shared generation admission for services using the same Gemini project."""

import asyncio
import json
import os
import re
from functools import lru_cache
from uuid import uuid4

import httpx


class GeminiQuotaLimited(Exception):
    def __init__(self, retry_after: int):
        self.retry_after = retry_after


class GeminiQuotaUnavailable(Exception):
    pass


_ADMIT = """
local time = redis.call('TIME')
local now = time[1] * 1000 + math.floor(time[2] / 1000)
local window = 60000
local wait = 0
local function check(key, limit)
  redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
  if limit == 0 then return window end
  local count = redis.call('ZCARD', key)
  if count >= limit then
    local oldest = redis.call('ZRANGE', key, count - limit, count - limit, 'WITHSCORES')
    return oldest[2] + window - now
  end
  return 0
end
wait = check(KEYS[1], tonumber(ARGV[1]))
if ARGV[3] == '1' then
  wait = math.max(wait, check(KEYS[2], tonumber(ARGV[2])))
end
if wait > 0 then return math.ceil(wait / 1000) end
redis.call('ZADD', KEYS[1], now, ARGV[4])
redis.call('PEXPIRE', KEYS[1], window)
if ARGV[3] == '1' then
  redis.call('ZADD', KEYS[2], now, ARGV[4])
  redis.call('PEXPIRE', KEYS[2], window)
end
return 0
"""


@lru_cache(maxsize=2)
def _redis(url: str):
    from redis import Redis

    return Redis.from_url(url, socket_connect_timeout=0.2, socket_timeout=0.2, retry_on_timeout=False)


def admit_generation(model: str, *, background: bool) -> None:
    url = os.getenv("GEMINI_QUOTA_REDIS_URL", "").strip()
    if not url:
        return
    scope = os.getenv("GEMINI_QUOTA_SCOPE", "ctms")
    model = model.lower().removeprefix("models/")
    if not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", scope) or not re.fullmatch(r"[a-z0-9_.-]{1,128}", model):
        raise GeminiQuotaUnavailable
    key = f"ctms:gemini:{{{scope}:{model}}}"
    try:
        total = int(os.getenv("GEMINI_QUOTA_REQUESTS_PER_MINUTE", "12"))
        batch = int(os.getenv("GEMINI_QUOTA_BACKGROUND_PER_MINUTE", "3"))
        if not 0 <= batch < total <= 10000:
            raise ValueError
        delay = _redis(url).eval(_ADMIT, 2, key, f"{key}:background", total, batch, int(background), uuid4().hex)
    except Exception:
        raise GeminiQuotaUnavailable from None
    if delay:
        raise GeminiQuotaLimited(delay)


async def admit_interactive(model: str) -> None:
    if os.getenv("GEMINI_QUOTA_REDIS_URL", "").strip():
        await asyncio.to_thread(admit_generation, model, background=False)


def background_http_client() -> httpx.Client:
    def on_request(request: httpx.Request) -> None:
        if request.method == "POST" and request.url.path.endswith("/chat/completions"):
            admit_generation(json.loads(request.content)["model"], background=True)

    return httpx.Client(event_hooks={"request": [on_request]})
