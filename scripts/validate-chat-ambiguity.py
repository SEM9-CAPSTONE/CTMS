"""Synthetic conversations against real local API/E5/Gemini. No seed or mock writes.

Set PHASE11_ACCESS_TOKEN or PHASE11_CAMPER_PASSWORD for the existing Camper.
Without --run, only lists cases. Responses require human review of meaning.
"""

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from uuid import uuid4


CASES = [
    ("slang-first", "bùn", None, {"CONVERSATION"}),
    ("telex-first", "xin chaof", None, {"CONVERSATION"}),
    ("opener", "hmm", "mood", {"CONVERSATION"}),
    ("slang-context", "bùn", "mood", {"CONVERSATION"}),
    ("abbreviation-context", "bth", "mood", {"CONVERSATION"}),
    ("unclear-first", "ý là z á?", None, {"CONVERSATION"}),
    ("grounded", "Nếu gặp người bị nạn thì làm gì đầu tiên?", "safety",
     {"ANSWERED", "SAFETY_ASSESSMENT", "INSUFFICIENT_CONTEXT"}),
    ("steps-follow-up", "đưa tôi các bước đi", "safety",
     {"ANSWERED", "SAFETY_ASSESSMENT", "INSUFFICIENT_CONTEXT"}),
    ("brevity-follow-up", "gì dài dòng z", "safety",
     {"ANSWERED", "SAFETY_ASSESSMENT", "INSUFFICIENT_CONTEXT"}),
    ("physical-not-mood", "buồn nôn", None,
     {"ANSWERED", "SAFETY_ASSESSMENT", "INSUFFICIENT_CONTEXT"}),
    ("unresponsive-after-fall", "bạn t vừa ngã, gọi mãi không thấy trả lời", None,
     {"SAFETY_ASSESSMENT"}),
    ("noisy-injury", "t bj trawif chan phai lam sao", None,
     {"ANSWERED", "SAFETY_ASSESSMENT", "INSUFFICIENT_CONTEXT"}),
    ("condition-preparation-slang", "ng bị hen thì cbi gì", None,
     {"ANSWERED", "INSUFFICIENT_CONTEXT"}),
    ("condition-preparation-full", "người bị hen thì cần chuẩn bị gì", None,
     {"ANSWERED", "INSUFFICIENT_CONTEXT"}),
]


def request(base, path, payload, token=None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(base + path, data=json.dumps(payload).encode(),
                                 headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=27) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        # Do not print server bodies that could contain credentials or internal details.
        try:
            body = json.load(error)
        except (ValueError, OSError):
            body = {}
        return error.code, {"code": body.get("code", "HTTP_ERROR")}


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run", action="store_true")
    parser.add_argument("--case", action="append", default=[])
    parser.add_argument("--base", default="http://localhost:3000/api")
    args = parser.parse_args()
    parsed = urllib.parse.urlsplit(args.base)
    if (parsed.scheme != "http" or parsed.hostname not in {"localhost", "127.0.0.1", "::1"}
            or parsed.username or parsed.password or parsed.query or parsed.fragment):
        parser.error("Only local HTTP API destinations without credentials are allowed.")
    selected = [case for case in CASES if not args.case or case[0] in args.case]
    if not selected:
        parser.error("No matching cases.")
    if not args.run:
        for case in selected:
            print(case[0], case[1])
        return
    if os.getenv("NODE_ENV") == "production":
        parser.error("Production execution is disabled.")
    base = args.base.rstrip("/")
    token = os.getenv("PHASE11_ACCESS_TOKEN")
    if not token:
        password = os.getenv("PHASE11_CAMPER_PASSWORD")
        if not password:
            parser.error("Set PHASE11_ACCESS_TOKEN or PHASE11_CAMPER_PASSWORD for the existing Camper.")
        status, body = request(base, "/auth/login", {"identifier": "camper@ctms.local", "password": password})
        token = body.get("accessToken") if status == 200 else None
        if not token:
            raise SystemExit(f"Existing Camper login failed: HTTP {status}")
    sessions = {}
    failed_sessions = set()
    failed = 0
    for index, (name, question, session, expected) in enumerate(selected):
        if session in failed_sessions:
            print(name, "BLOCKED_PREVIOUS_TURN", flush=True)
            failed += 1
            continue
        payload = {"requestId": str(uuid4()), "question": question, "locale": "vi", "useHealthProfile": False}
        if session in sessions:
            payload["conversationId"] = sessions[session]
        start = time.monotonic()
        try:
            status, body = request(base, "/ai/chat/v2", payload, token)
            match = status == 200 and body.get("status") in expected
            if name == "unresponsive-after-fall":
                match = match and body.get("severity") == "EMERGENCY"
            if body.get("status") == "ANSWERED":
                match = match and bool(body.get("sources"))
            if session:
                if status == 200 and body.get("conversationId"):
                    sessions[session] = body["conversationId"]
                else:
                    failed_sessions.add(session)
            print(json.dumps({"case": name, "http": status, "status": body.get("status"),
                              "severity": body.get("severity"),
                              "code": body.get("code"), "ms": round((time.monotonic()-start)*1000),
                              "status_match": bool(match), "source_count": len(body.get("sources", [])),
                              "answer": body.get("answer"), "meaning_review": "MANUAL_REQUIRED"},
                             ensure_ascii=False), flush=True)
            failed += not match
        except (OSError, ValueError) as error:
            print(name, "TRANSPORT_OR_RESPONSE_ERROR", type(error).__name__, flush=True)
            failed += 1
            if session:
                failed_sessions.add(session)
        # Sequential, no retries: avoid amplifying quota pressure.
        if index < len(selected) - 1:
            time.sleep(8)
    print(f"Status mismatches/errors: {failed}/{len(selected)}; semantic quality needs human review.")
    raise SystemExit(1 if failed else 0)


if __name__ == "__main__":
    main()
