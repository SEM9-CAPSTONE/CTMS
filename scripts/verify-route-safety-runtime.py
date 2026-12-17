"""Read-only runtime check for the existing Route Safety fix (stdlib, dev server only).
Does not create routes, restrictions, or hazards. Unobserved scenarios remain NOT_EXERCISED.
"""
import argparse
import getpass
import hashlib
import json
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

API_MARKERS = ("assessmentAvailable", "safetySources", "accessDecisions", "assessedAt", "coverage", "warnings", "findings")
WEB_MARKERS = ("assessmentAvailable", "accessDecisions", "data-restricted", "coverage", "warnings", "UNAVAILABLE")
SCENARIOS = ("suggestion", "selectable_warning", "access_restriction", "incomplete", "unavailable", "blocked")
API_FIELDS = set(API_MARKERS) - {"assessedAt"} | {"assessment", "eligible", "designStatus", "operationStatus"}


def docker(*args):
    return subprocess.check_output(["docker", *args], stderr=subprocess.DEVNULL)


def preflight(api, web):
    try:
        images = {c: docker("inspect", "--format", "{{.Image}} {{.Config.Image}}", c).decode().strip() for c in (api, web)}
        paths = docker("exec", api, "find", "/app/services/api/dist", "-name", "route-planning.controller.js").decode().splitlines()
        if len(paths) != 1:
            return {"status": "BLOCKED", "reason": "ROUTE_CONTROLLER_NOT_FOUND", "images": images}
        code = docker("exec", api, "cat", paths[0])
        missing = [m for m in API_MARKERS if m.encode() not in code]
        # Vite may put the feature in a lazy asset. Require all markers in one actual runtime asset.
        paths_web = docker("exec", web, "sh", "-c", "grep -rl assessmentAvailable /usr/share/nginx/html/assets | grep '\\.js$' || true").decode().splitlines()
        matches = []
        for path in paths_web:
            data = docker("exec", web, "cat", path)
            if all(m.encode() in data for m in WEB_MARKERS):
                matches.append({"path": path, "sha256": hashlib.sha256(data).hexdigest()})
        return {"status": "CANDIDATE_MARKERS_PRESENT" if not missing and matches else "IMPLEMENTATION_NOT_CONFIRMED",
                "images": images, "apiPath": paths[0], "apiSha256": hashlib.sha256(code).hexdigest(),
                "apiMissingMarkers": missing, "webAssets": matches,
                "note": "Marker fingerprint confirms presence, not exact source provenance; compare release/artifact hashes if available."}
    except (OSError, subprocess.CalledProcessError, UnicodeError):
        return {"status": "BLOCKED", "reason": "DOCKER_INSPECTION_FAILED"}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def post(base, path, payload, token=None):
    started = time.monotonic()
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    req = urllib.request.Request(base + path, json.dumps(payload).encode(), headers, method="POST")
    try:
        with urllib.request.build_opener(NoRedirect()).open(req, timeout=180) as res:
            data = json.load(res)
            # Current server wraps responses only if global interceptor changes; do not silently assume.
            return {"http": res.status, "ms": round((time.monotonic()-started)*1000)}, data
    except urllib.error.HTTPError as e:
        return {"http": e.code, "ms": round((time.monotonic()-started)*1000)}, None
    except (OSError, ValueError) as e:
        return {"http": None, "ms": round((time.monotonic()-started)*1000), "error": type(e).__name__}, None


def inspect_route(item):
    missing = sorted(API_FIELDS - set(item))
    findings, warnings, decisions = (item.get(k) for k in ("findings", "warnings", "accessDecisions"))
    arrays = all(isinstance(x, list) and all(isinstance(r, dict) for r in x) for x in (findings, warnings, decisions, item.get("safetySources")))
    if not arrays or missing or type(item.get("eligible")) is not bool or type(item.get("assessmentAvailable")) is not bool:
        return {"name": item.get("name"), "status": "FAIL", "missingFields": missing, "reason": "INVALID_CONTRACT"}, []
    expected = [f for f in findings if f.get("status") == "WARNING"]
    restricted = item.get("access") in ("BLOCKED", "RESTRICTED", "HOLD") or any(d.get("effect") in ("BLOCKED", "RESTRICTED", "HOLD") for d in decisions)
    blocked = item.get("assessment") == "BLOCKED" or item.get("access") == "BLOCKED" or any(d.get("effect") == "BLOCKED" for d in decisions)
    unavailable = item.get("assessmentAvailable") is False
    partial = item.get("coverage") == "PARTIAL"
    errors = []
    if warnings != expected:
        errors.append("WARNING_PROPAGATION")
    if (restricted or blocked) and item["eligible"]:
        errors.append("RESTRICTED_SELECTABLE")
    if unavailable and item.get("coverage") != "UNAVAILABLE":
        errors.append("UNAVAILABLE_COVERAGE")
    if not unavailable and (not item.get("assessedAt") or not partial):
        errors.append("MISSING_ASSESSMENT_METADATA")
    if any(not isinstance(f.get("message"), str) or not f["message"].strip() for f in findings):
        errors.append("FINDING_MESSAGE_MISSING")
    observed = ["suggestion"]
    if warnings and item["eligible"]:
        observed.append("selectable_warning")
    if restricted:
        observed.append("access_restriction")
    if blocked:
        observed.append("blocked")
    if partial or item.get("assessment") == "UNVERIFIED":
        observed.append("incomplete")
    if unavailable:
        observed.append("unavailable")
    return {"name": item.get("name"), "source": item.get("source"), "eligible": item["eligible"],
            "assessment": item.get("assessment"), "coverage": item.get("coverage"),
            "assessmentAvailable": item["assessmentAvailable"], "assessedAt": item.get("assessedAt"),
            "findings": [{"code": f.get("code"), "status": f.get("status"), "message": f.get("message")} for f in findings],
            "warnings": [{"code": f.get("code"), "message": f.get("message")} for f in warnings],
            "accessDecisions": [{"effect": d.get("effect"), "reason": d.get("reason")} for d in decisions],
            "status": "FAIL" if errors else "PASS", "errors": errors}, observed


def compare_analysis(base, token, item):
    payload = {"geometry": item.get("geometry")}
    if item.get("source") == "CTMS":
        payload["routeId"] = item.get("id")
    response, analysis = post(base, "/route-safety/analyze", payload, token)
    if not isinstance(analysis, dict):
        return {**response, "status": "NOT_EXERCISED", "reason": "DIRECT_ASSESSMENT_UNAVAILABLE"}
    eligibility = analysis.get("eligibility") or {}
    def signature(rows, keys):
        return sorted(tuple(str(row.get(k)) for k in keys) for row in (rows or []))
    checks = {
        "findings": signature(item.get("findings"), ("code", "status", "message")) == signature(eligibility.get("findings"), ("code", "status", "message")),
        "accessDecisions": signature(item.get("accessDecisions"), ("effect", "reason")) == signature(analysis.get("accessDecisions"), ("effect", "reason")),
        "coverage": item.get("coverage") == analysis.get("coverage"),
    }
    return {**response, "status": "MATCH" if all(checks.values()) else "REVIEW_DIFFERENCE",
            "checks": checks, "directAssessedAt": analysis.get("analyzedAt"),
            "note": "Independent later assessment; source freshness or availability may have changed."}


def run(args, proof):
    if proof["status"] != "CANDIDATE_MARKERS_PRESENT":
        return {"status": "BLOCKED_OLD_OR_UNKNOWN_DEPLOYMENT", "preflight": proof}
    if args.api_sha != proof["apiSha256"] or args.web_sha not in {a["sha256"] for a in proof["webAssets"]}:
        return {"status": "BLOCKED_ARTIFACT_MISMATCH", "preflight": proof}
    base = args.base.rstrip("/")
    parsed = urllib.parse.urlsplit(base)
    if not (parsed.scheme == "https" and parsed.hostname == "dev.ditrek.io.vn" and parsed.netloc == "dev.ditrek.io.vn" and parsed.path == "/api" and not parsed.query and not parsed.fragment):
        return {"status": "BLOCKED_NOT_DEV_TARGET"}
    password = getpass.getpass("Mật khẩu Host dev (không ghi log): ")
    auth, data = post(base, "/auth/login", {"identifier": "host@ctms.local", "password": password})
    del password
    token = data.get("accessToken") if isinstance(data, dict) else None
    if not isinstance(token, str) or not token:
        return {"status": "BLOCKED_LOGIN", "login": auth, "preflight": proof}
    report = {"preflight": proof, "login": auth, "requests": [], "cases": {k:"NOT_EXERCISED" for k in SCENARIOS}}
    for location in args.locations:
        resolved, result = post(base, "/trekking-routes/locations/resolve", {"query": location}, token)
        row = {"query": location, "resolve": resolved, "state": result.get("state") if isinstance(result, dict) else None}
        report["requests"].append(row)
        items = result.get("items") if isinstance(result, dict) else None
        if not isinstance(items, list) or not items:
            row["status"] = "NO_SELECTION" if resolved["http"] == 200 else "REQUEST_FAILED"
            continue
        # Human confirms ambiguity, including which own route or map place to use.
        print("\n" + location, file=sys.stderr)
        for i, item in enumerate(items):
            print(f"{i+1}. {item.get('label')} [{item.get('source')}]", file=sys.stderr)
        print("Chọn số địa điểm (0 bỏ qua): ", file=sys.stderr, end="", flush=True)
        try:
            index = int(input()) - 1
        except (ValueError, EOFError):
            index = -1
        if not 0 <= index < len(items):
            row["status"] = "SELECTION_SKIPPED"
            continue
        selected = items[index]
        row["selected"] = {"label": selected.get("label"), "source": selected.get("source")}
        response, suggestions = post(base, "/trekking-routes/suggestions", {"token": selected["token"]}, token)
        row["suggestions"] = response
        routes = suggestions.get("items") if isinstance(suggestions, dict) else None
        row["state"] = suggestions.get("state") if isinstance(suggestions, dict) else None
        if not isinstance(routes, list) or not routes:
            row["status"] = "NO_ROUTE" if response["http"] == 200 else "REQUEST_FAILED"
            continue
        row["routes"] = []
        for item in routes:
            detail, observed = inspect_route(item)
            if args.compare_analysis and detail["status"] == "PASS":
                detail["directAnalysis"] = compare_analysis(base, token, item)
            row["routes"].append(detail)
            for case in observed:
                if report["cases"][case] != "FAIL":
                    report["cases"][case] = detail["status"]
            if detail["status"] == "FAIL":
                report["cases"]["suggestion"] = "FAIL"
        row["status"] = "FAIL" if any(r["status"] == "FAIL" for r in row["routes"]) else "PASS"
    end = preflight(args.api_container, args.web_container)
    report["deploymentUnchanged"] = end == proof
    report["status"] = ("INVALID_DEPLOYMENT_CHANGED" if end != proof else "FAIL" if "FAIL" in report["cases"].values()
                        else "PARTIAL" if "NOT_EXERCISED" in report["cases"].values() else "PASS")
    if report["status"] == "PASS" and any(r.get("directAnalysis", {}).get("status") in ("NOT_EXERCISED", "REVIEW_DIFFERENCE")
                                         for q in report["requests"] for r in q.get("routes", [])):
        report["status"] = "PARTIAL"
    report["browser"] = "NOT_RUN_MANUAL_VERIFICATION_REQUIRED"
    return report


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--api-container", default="ditrek-dev-api-1")
    p.add_argument("--web-container", default="ditrek-dev-web-1")
    p.add_argument("--base", default="https://dev.ditrek.io.vn/api")
    p.add_argument("--run", action="store_true")
    p.add_argument("--api-sha")
    p.add_argument("--web-sha")
    p.add_argument("--compare-analysis", action="store_true", help="Independently call the existing Route Safety analyze endpoint")
    p.add_argument("locations", nargs="*")
    args = p.parse_args()
    proof = preflight(args.api_container, args.web_container)
    if args.run and (not args.api_sha or not args.web_sha or not args.locations):
        p.error("--run requires both preflight SHA256 values and at least one location")
    report = run(args, proof) if args.run else proof
    print(json.dumps(report, indent=2, ensure_ascii=False))
    if report["status"] not in ("PASS", "CANDIDATE_MARKERS_PRESENT", "PARTIAL"):
        sys.exit(1)
