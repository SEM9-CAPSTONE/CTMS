# CTMS AI Service

Python service for AI Survival Assistant, rule-based weather scoring, LLM advisories, and future RAG retrieval.

## Gemini model failover for chat

Set `AI_SURVIVAL_MODEL` and optionally `AI_CHAT_GENERAL_MODEL` to the primary model.
Set `AI_SURVIVAL_FALLBACK_MODEL` to one different Gemini text model to enable automatic failover.
For example, use `gemini-3.5-flash-lite` as primary and `gemini-3.5-flash` as fallback after validating both against the current account and grounded-answer tests.
`AI_SURVIVAL_PRIMARY_ATTEMPT_MS=6000` caps a primary completion stage; at most half the remaining stage budget is spent on it so failover has time to run. The original request deadline and draft verification reserve are never extended.

Only transient HTTP 502/503/504, transport errors and timeouts can switch models, once per inference request.
The fallback stays selected for subsequent stages, recounts its own input tokens, uses the same prompts and evidence, and passes the same grounding/citation/safety verification. Semantic/safety refusals, invalid output, authentication/configuration errors, insufficient evidence and shared-project quota errors do not trigger model switching. Existing admission limits also apply to the fallback. Draft model and verification model remain recorded in inference provenance; `survival_provider_fallback` and generation timing logs contain operational metadata only.

Both models share the same Gemini key/project and provider. This protects against a model-specific failure, not a whole-provider outage, shared quota exhaustion, or loss of connectivity. It does not add offline inference. With an empty fallback setting, existing retry behavior is retained.

Supported Flash 3/3.1-Lite/3.5/3.6 models use explicit `reasoning_effort=minimal` for grounded draft and verification as well as short chat. The independent verification and source safeguards remain in place. This is a latency configuration, not proof of equivalent live answer quality. `survival_provider_call` separates token-count and completion durations for each stage/model, including cancelled attempts, without logging prompts, evidence or credentials. A draft timeout after failover means the shared 16-second draft budget was consumed across attempts, not that the fallback received a fresh 16 seconds.

After changing Docker environment settings or code, recreate the service with `docker compose up -d --build --force-recreate ai`. Restart a separately running API after changing its model configuration. A short direct-model smoke test is not a load test or proof of grounded-answer quality; verify live RAG answers and citations before deployment.

## Ambiguous online chat

### Urgent guidance in the safety card

The mobile controller renders emergency escalation and call/SOS actions before making any network
request. While connected it separately requests `POST /api/ai/chat/v2/emergency-guidance` and adds
verified, numbered guidance and expandable citations to that same card. The API reassesses the
reported incident and validates an optional account-bound emergency context; nonactive requests
are rejected. Search uses reported signal topics, while bounded current/previous utterances retain
important context such as a reported fall or age. It reads no health profile and invokes no General
chat or ungrounded local model. Current published evidence, draft generation, independent grounding
verification, output safety checks and source revalidation remain mandatory. Rejected text is hidden.

Guidance prefers 3–5 short numbered lines without mechanically truncating warnings or conditions.
Changing accounts, starting a conversation or sending a newer turn cancels/ignores an old guidance
response. Offline, unavailable or unsupported guidance leaves escalation visible with a short status.
Only the latest card owns call/SOS actions. Published documents are the knowledge source; the new
path does not change pending static-protocol approval flags or bypass SOS confirmation.
The header emergency icon turns red and pulses slowly while the latest turn reports an active
emergency. Reduced-motion/accessibility settings keep it steady. It opens the same trip selection,
membership/offline-snapshot checks and existing SOS confirmation as the card; tapping it or detecting
an emergency never submits SOS automatically. Telephone call buttons remain inside the message.

With General chat enabled, bounded uncertain messages (at most 160 characters and 20 words)
can request a generated clarification, including the first message. The API retains the original
wording and owned conversation history; it never globally rewrites slang, Telex, symptoms or negations.
Known safety indicators, manipulation, grounded follow-ups and active emergency contexts retain their
existing guarded paths. The internal optional `clarify: true` selects a clarification-only prompt;
it does not enable advice. `REQUIRES_GROUNDING` still proceeds to RAG, and conversational output
continues through output safety checks. No seeded reply or retry is added.

Explicit provider/medical safety refusals retain `AI_SAFETY_REFUSAL`. Draft grounding or citation
verification failures return `AI_KNOWLEDGE_INSUFFICIENT`, with no rejected text or citations shown.
API telemetry records routing and rejection reason codes, not raw chat or health-profile content.
Condition-specific preparation questions about asthma or diabetes also require matching topic
evidence in the selected excerpts before generation. Broad trip-planning text cannot stand in for
condition-specific guidance. An uncovered topic returns `AI_KNOWLEDGE_INSUFFICIENT`; term presence
still requires the full generation, grounding and safety verification. Medication/dose questions
remain on their existing medical safety path, and this check never reads a health profile.
Deploy/rebuild AI and restart API together because older AI images reject the new internal field.

Run `python scripts/validate-chat-ambiguity.py` from the repository root to list synthetic live cases.
Set `PHASE11_ACCESS_TOKEN` or `PHASE11_CAMPER_PASSWORD` for the existing Camper and add `--run`
to exercise the real local API/E5/Gemini stack; repeatable `--case` filters select a subset.
The runner is loopback-only, disables health personalization, creates no accounts or seed data,
and checks statuses and source presence. Read the generated text to assess meaning: HTTP 200
alone does not prove that slang was understood. These cases do not certify load handling or all dialects.

## Local Development

```bash
python -m venv .venv
. .venv/Scripts/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

## Trip weather advice (CTMS-29)

`POST /weather-advisory` uses the same provider switch as review analysis:
`REVIEW_ANALYSIS_PROVIDER=openai` needs `OPENAI_API_KEY`, `gemini` needs `GEMINI_API_KEY`.
The model defaults to `gpt-4o-mini` or `gemini-3.1-flash-lite`; set `WEATHER_ADVISORY_MODEL`
to override it. Without the selected provider's key the endpoint returns 503 and the web
shows that the AI advice is unavailable.


## Trip review analysis (CTMS-411)

`POST /review-analysis` is an internal JSON endpoint protected by `X-CTMS-AI-Token`.
Set matching `AI_REVIEW_SERVICE_TOKEN` in API and AI processes; set `OPENAI_API_KEY`
only for the AI service. Nest resolves eligible review revisions and server model
configuration; this endpoint accepts only comment/model/config/prompt settings.
Missing credentials return a sanitized error rather than fallback insights.
No tools, numeric rating changes or image analysis are performed.

Run `python -m pytest app -q` for Python regression. Provider calls in tests are
fakes; see `docs/features/ctms-411-trip-review-ai-analysis.md` for live configuration,
queue/retry behavior, API contract and validation limits.


### Gemini provider support (2026-11-05)

### Personalized Trip recommendations (CTMS-106)

Trip recommendations use a separate Gemini client, independently of review analysis:

```env
GEMINI_API_KEY=your_google_ai_studio_key
TRIP_RECOMMENDATION_PROVIDER=gemini
TRIP_RECOMMENDATION_MODEL=gemini-3.1-flash-lite
TRIP_RECOMMENDATION_AI_ENABLED=true
TRIP_RECOMMENDATION_CACHE_HOURS=24
```

Create a key at https://aistudio.google.com/apikey using a Free Tier project.
Keep the key only in the AI service environment (or the root Docker Compose `.env`), never in
web/mobile configuration or Git. Keep `AI_REVIEW_SERVICE_TOKEN` identical in API and AI services.
Provider/model settings must match in API and AI; Docker Compose passes them to both.
Restart both services after configuration changes. Existing review/weather providers are unchanged.

The OpenAI SDK connects to Google's fixed compatibility endpoint; no OpenAI key is required
for recommendations. `gemini-3.1-flash-lite` has free input/output within Google's project limits:
https://ai.google.dev/gemini-api/docs/pricing#gemini-3.1-flash-lite.
Actual quotas are shown in AI Studio, and paid projects may be billed; configuration cannot
detect your project's billing tier. No paid-model or alternate-provider fallback is automatic.

Only structured candidate attributes and aggregated permitted signals are sent. Google may use
Free Tier content to improve products. Cached AI order lasts at most 24 hours with unchanged
signals/configuration; current availability is always checked again. Concurrent identical
requests from one Camper share a pending rank call in the API process. A 429 triggers a
cooldown across all Campers in the AI service process, respecting Retry-After or defaulting
to 60 seconds. The current Docker service runs one worker; multiple AI replicas would need
a shared cooldown store. Missing keys, quota errors, invalid JSON and timeouts use rule ranking.
Python has a 4-second timeout without SDK retries; API has a 5-second timeout.

### Review analysis configuration

Review analysis supports `REVIEW_ANALYSIS_PROVIDER=openai|gemini` (default `openai`).
For Gemini, set `GEMINI_API_KEY`, `REVIEW_ANALYSIS_PROVIDER=gemini`,
`REVIEW_ANALYSIS_MODEL=gemini-3.1-flash-lite`, and
`REVIEW_ANALYSIS_CONFIG_VERSION=gemini-v1`. Keep API and AI service configuration aligned.
The API reads these values from its process environment; local runs must load the root `.env`
or configure the same non-secret review settings in `services/api/.env`.
Gemini uses Google's fixed OpenAI-compatible endpoint through the existing SDK;
no additional dependency, schema migration, source review changes or UI are required.
The internal shared token, strict output validation, PII redaction, timeouts, batch/lease
fencing and history rules remain in effect. Provider/model/config are part of result
identity, so switching provider does not reuse old provider results as current.
Weather advisory continues to use its existing OpenAI configuration.
Official compatibility guide: https://aistudio.google.com/docs/openai

A live synthetic-comment smoke test succeeded with `gemini-3.1-flash-lite`,
returning valid mixed sentiment, taxonomy topics, summary and token usage.
This verifies the provider edge, not the complete API/DB batch workflow or UI.

## Knowledge ingestion (CTMS-051)

The dedicated ingestion worker runs `app.knowledge_api:app` on port 8001 with
`requirements-ingestion.txt`, separate from the existing AI service. See
[CTMS-051 implementation](../../docs/features/CTMS-051-Implementation.md) for setup,
quality gates, version isolation and offline Recall@5 evaluation.

Production ingestion defaults to the Docker `runtime` target. It packages only
the pinned model files used by the runtime and excludes pytest, test modules and
fixture PDFs. To run tests inside the image, build `--target test`; see
[OCR packaging and offline regression](../../docs/features/CTMS-051-OCR.md#production-image-size-and-build-cache).
Install `pytest==8.3.4` separately when testing in a local ingestion environment.

The API Dockerfile uses a production-only dependency tree, including a Linux
native-module check during build. The Production Packaging workflow validates
that image when its Dockerfile or dependency manifests change. Production Compose
rotates logs for CTMS services at 10 MB per file, retaining at most three files per
container, without changing the shared VPS Docker daemon settings.

## Booking demand suggestions (CTMS-415)

`POST /demand-insight` uses the same internal shared-token protection and configured
OpenAI/Gemini client as review analysis. Nest sends only privacy-gated taxonomy cells,
ten-wide booker intervals, a closed month and server model/prompt settings. It never
sends source identities, names, prices, private questions or safety data.
The strict response selects only supplied cells with fixed advisory reason enums;
free-text numeric claims and unsupported candidates are rejected independently in
Python and Nest. SDK retries remain disabled. See
`docs/features/ctms-415-demand-insight-contract.md` for the public Host API, privacy
release policy, durable worker lifecycle, configuration and test limitations.


## Hazard-aware route incident discovery

The Route Planner requests discovery separately from route suggestions, using the
owner-bound confirmed MapTiler place token. Only explicit region context is
eligible; ambiguous or missing region context is not searched. Discovery does not
modify route safety, geometry, trip access, or commercial decisions.

Set `ROUTE_INCIDENT_DISCOVERY_ENABLED=true` on both API and AI runtimes and `ROUTE_MONITOR_ENABLED=true` on the API. Apply the route incident discovery migration before enabling. The AI runtime uses the existing `TAVILY_API_KEY`.
Search snippets are screened in memory and never displayed or sent to Gemini.
Eligible HTTPS links and domains are returned as unverified source metadata.
Search may also supply bounded factual lookup keys (road and landmark names,
chainage, directed landmark distances and documented endpoint length).
`searchRoadLookups` retains incident lookup keys independently of display ranking.
`searchCalibrationTokens` includes reference-only results. These are not validated extractions or a source-rights
grant. Explicit source restrictions still apply. The API requires agreement
from two distinct source hosts per anchor, matching mapped itinerary endpoints,
consistent distance and route proximity before rendering an unverified estimate.
For an access road to a named summit, two hosts can instead identify the same
numbered highway as the approach. The API needs a unique named OSM way touching
that highway, a shared junction with a single continuation, and consecutive
vertices matching the selected MapTiler/OSM itinerary through the marker.
It measures from the highway along actual edges, including the approach before
the itinerary. This is an estimated origin, not a surveyed Km0. Missing or
ambiguous geometry leaves the point unresolved. The same reference request
uses existing OSM snapshots or configured provider endpoints. Road connectivity
does not establish permission to walk or drive on any part of the road.
Distinct hosts alone do not prove independent reporting. No raw excerpts,
verified incident footprint, current access decision or closure is derived by
this lookup path.

#### Optional offline road references for the API

When Overpass is unavailable, the API can read an index built from a
timestamped OSM regional PBF. Install pyosmium (Python package `osmium`) in
the build environment and run from the repository root:

```sh
python scripts/build-osm-road-index.py /path/to/region.osm.pbf
```

Local development detects `artifacts/osm-offline/road-index`. For production,
mount the directory read-only and set `ROUTE_OSM_ROAD_INDEX` to its absolute
path. This requires the existing `ROUTE_OSM_REUSE_POLICY` configuration.
The server checks tile hashes and the original OSM replication time. Rebuild
with a **newer extract** before that time is 24 hours old. Rebuilding the same
input does not renew its age. The builder publishes a manifest after writing
all tiles and leaves previous directories for operator cleanup.
Missing, stale, corrupt or oversized data falls through to the configured
Overpass providers. Only chainage searches read this index. The pedestrian
network and access assessments do not use it. Data © OpenStreetMap contributors.

Tracking parameters are removed; only numeric article identity parameters may be
retained. Missing administration in a search excerpt is shown as uncertainty,
not geographic verification. The stricter authorized extraction and official
access checks still apply.

Optional extraction requires `ROUTE_DISCOVERY_AUTHORIZED_CONTENT_FILE`
pointing to a local, operator-controlled UTF-8 JSON manifest accessible to the
AI process. Deterministic spatial extraction runs without Gemini; enable
`ROUTE_DISCOVERY_GEMINI_CONFIRMED=true` and the existing Gemini configuration
only for semantic fallback. Do not commit the manifest or mount unauthorized content. A sample
shape for *independently authored content* (not a real source or permission):

```json
{
  "https://example.com/independent-report": {
    "permissionRef": "independently-authored-fixture",
    "allowExtraction": true,
    "allowDisplayFacts": true,
    "content": "Operator-authored source text"
  }
}
```

If the operator has a documented right to retrieve and process a specific article
through Tavily Extract, its exact URL entry may instead specify
`"allowTavilyExtract": true` alongside `permissionRef`, `allowExtraction` and
`allowDisplayFacts`, without a `content` field. This enables at most two bounded
Tavily Extract calls per discovery investigation, using the existing Tavily key
and quota. Original retrieved content remains in memory; only validated facts
and evidence references are saved. This opt-in does not grant rights itself.
No manifest means discovery-only; the system does not crawl unauthorized links or
automatically obtain source rights. A request is bounded to five or six primary
search plans, at most two fallback searches, three concurrent searches, eight
candidate links and two Gemini extractions (12 seconds search and 20 seconds
extraction budgets). Rejected or unavailable
extraction leaves only unverified metadata. Evidence-validated facts are reported
claims, not proof of current status, route applicability, or tour authorization.
The workflow persists source metadata and validated classifications, not article text.
Evidence validation is not authority or spatial verification. Only existing authorized
official notice ingestion can establish an exact obstruction or applicable commercial
prohibition. Configure `ROUTE_ACCESS_POLICIES` with legitimate authority, permission,
boundary and allowed claims; new claims `OBSTRUCTION`, `COMMERCIAL_PROHIBITION`,
`COMMERCIAL_REOPEN` require explicit allowlisting. Unresolved discovery remains advisory
for routes and HOLD for material commercial restrictions; a missing article is not reopening.

Discovery distinguishes `NO_RAW_RESULTS`, `FILTERED_RESULTS`, `AVAILABLE`,
`PARTIAL` and `UNAVAILABLE`. None of these establishes current route safety.
`geographicStatus` and `spatialApplicability` describe the remaining uncertainty;
source publication dates are not incident observation dates. Cache contract v3
refreshes previous negative reports instead of reusing them for the old TTL.
The API resolves a parent search area from unique provider context, same-region
reverse geocoding, or an authorized containing spatial reference. Ambiguous or
missing context does not create a geographic relationship. `parentAreaStatus`
is separate from search coverage and does not establish managed-area authority.
Candidate ranking keeps an evidenced search lead for each available category
(physical, pedestrian access, commercial, reopening) before filling the bounded
list. Government-domain, geographic and publication metadata are review signals
only. `candidateRankingVersion` refreshes older cached ranking results without
changing Discovery V3 or the extraction schema.

Run the actual runtime search path from the local AI container (no Gemini call,
credentials, publisher excerpts or titles in output). Each query includes intent,
HTTP attempts, latency, counts and per-result rejection decisions:

```powershell
docker compose exec -T -e PYTHONIOENCODING=utf-8 ai python -m app.incident_discovery_api 'Vườn quốc gia Bạch Mã|Thành phố Huế'
```

Focused local tests (from repository root on Windows):

```powershell
$env:PYTHONPATH = "services/ai"
& .\.venv\Scripts\python.exe -m unittest app.test_incident_discovery -v
```
