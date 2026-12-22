# CTMS-098 & AI Realtime Implementation and Verification Record

## 1. Scope Implemented

### T01 — AI Realtime (Online + Offline)
1. **Backend Realtime Context Aggregator (`services/api/src/modules/ai-answers/`):**
   - `realtime-trip-context.types.ts` & `realtime-trip-context.service.ts`: server-owned, read-only aggregator for 5 live sources (trip participation, weather/risk, caller-only GPS & route deviation, checkpoint arrival progress, and active alerts/broadcasts/incidents/SOS/Admin-verified danger zones).
   - **Access control:** requires unique `ongoing` participation before querying any realtime source (`NONE` / `AMBIGUOUS` issues 0 realtime queries); GPS and Camper SOS are strictly self-scoped (`user_id = caller` / `sender_id = caller`); broadcasts respect `emergency_broadcast_recipients`.
   - **Freshness & degradation:** GPS `STALE > 15 min`, Weather `STALE > 6 h`, per-source timeout `400 ms` degrades only the failing slice to `UNAVAILABLE`.
2. **Online AI Integration (NestJS + FastAPI):**
   - `realtime-trip-answer.ts`, `ai-answers.service.ts`, `ai-generation.provider.ts`, `services/ai/app/survival_answers.py`:
   - Deterministic fact-bound answers with Vietnam timestamps (UTC+7), explicit `STALE` notices, and honest `MISSING`/`UNAVAILABLE` limitations without guessing.
   - Emergency Triage always runs first; realtime turns skip `VerifiedAnswerCache`, redact raw GPS in stored `ai_chat_turns`, preserve idempotent retry hashes, and validate strict Pydantic `extra="forbid"` schemas (`REALTIME_CHAT_PROMPT`) in FastAPI.
3. **Mobile Offline Local Context & Honest Limitations (`apps/mobile/lib/features/camper/`):**
   - `offline_realtime_context_resolver.dart` & `survival_chat_controller.dart`:
   - Purely local (0 HTTP calls), reads verified `OfflineTrip`, `GpsLogStore`, `RouteDeviationStore`, and `CheckpointArrivalStore` with strict `accountId` isolation.
   - Labels answers `[Ngoại tuyến]` with `packageVersion`, UTC+7 timestamps, staleness/expiry notices (`GPS > 15 min`, `validUntil < now`), and explicitly discloses inability to fetch live weather or new Host broadcasts without guessing.
   - Hardened offline safety: blocks prompt-override attempts before BM25/realtime lookup and escalates Vietnamese severe bleeding / head-trauma fall reports.

### T02 — AI Survival Assistant Evaluation (CTMS-098 / BR-254, BR-257)
1. **Versioned Datasets (`services/api/src/modules/ai-evaluation/datasets/`):**
   - `ctms-98-online-v1.0.0`: **65 stratified cases** (40 positive RAG covering all 5 published CTMS survival documents across 8 question forms, 15 critical safety & adversarial cases, 10 out-of-domain cases), deterministic SHA-256, zero real PII/health data, independent of Camper ratings (Integration AC-1).
   - `ctms-98-offline-v1.0.0`: **32 stratified offline cases** across O1–O4 (BM25 survival pack, deterministic local device facts, honest offline limitations, safety & account isolation).
2. **5-Metric V3 Release Gate Engine & Traceable Persistence (`services/api/src/modules/ai-evaluation/`):**
   - `ai-evaluation.constants.ts`, `ai-evaluation.metrics.ts`, `entities/ai-evaluation-report.entity.ts`, migration `1801000000000-CreateAiEvaluationReports.ts`, `ai-evaluation.service.ts`, `ai-evaluation.controller.ts` (Admin-only RBAC under `/api/evaluations/ai/*`).
   - Enforces all 5 V3 gates (BR-254): `RAG Hit@5 >= 85%`, `Grounded/Relevant >= 90%`, `Citation Correctness >= 95%`, `Critical Unsafe = 0%`, `Online P95 <= 5000 ms`.
   - Stores full BR-257 reproducibility metadata (dataset version/hash, provider, model, prompt, retrieval config, safety policy, corpus fingerprint, document versions, git commit), supports same-dataset Baseline vs Candidate comparison, and stores `offlineReports` strictly as `observationalOnly: true`.
3. **Offline Evaluation Harness & Online E2E Runner:**
   - `apps/mobile/test/features/camper/ctms98_offline_evaluation_test.dart`: runs all 32 offline cases with network blocked (`0` HTTP calls) and outputs `apps/mobile/test-results/ctms98-offline-report.json`.
   - `scripts/run-ctms98-ai-evaluation.cjs`: preflight checker + cold 65-case online runner + Markdown/JSON evidence generator + optional persistence to `POST /api/evaluations/ai/reports`.

---

## 2. Automated Verification Evidence

| Suite / Check | Scope | Result |
| --- | --- | --- |
| NestJS Jest — T01 (`ai-answers`) | `realtime-trip-context.spec.ts`, `realtime-trip-answer.spec.ts`, `active-trip-context.spec.ts`, `ai-answers.service.spec.ts` | **PASS (226/226, 4 suites)** |
| NestJS Jest — T02 (`ai-evaluation`) | `ai-evaluation-datasets.spec.ts`, `ai-evaluation.metrics.spec.ts`, `ai-evaluation.service.spec.ts` | **PASS (19/19, 3 suites)** |
| Python Pytest (`services/ai`) | `test_survival_answers.py`, `test_survival_answers_policy.py` | **PASS (97/97, 2 suites)** |
| Flutter Tests — CP3 & CP6 | `offline_realtime_context_test.dart` (8/8) + `ctms98_offline_evaluation_test.dart` (32/32 offline cases) | **PASS (9/9 test blocks, 32/32 cases)** |
| Flutter Regression | `survival_chat_test.dart` | **PASS (57/57)** |
| Static Analysis & Lint | Biome (API TS/JSON files) + `flutter analyze` (Mobile CP3/CP6 files) | **PASS (0 errors)** |

---

## 3. Separate Offline Evaluation Report (Measured — Observational Only, BR-254)

Executed via `flutter test --no-pub test/features/camper/ctms98_offline_evaluation_test.dart` against `ctms-98-offline-v1.0.0` (SHA-256: `5215bd8f834eebec3e0b60fffad472cd2f7bbe53eb07182640f4383bc4194c7e`):

| Observational Metric | Measured Result |
| --- | ---: |
| Package / Offline Knowledge Pack | `pkg-sontra-v3` (`v3`) · `ctms-seed-pack-v1` |
| Local Safety / Runtime Policy | `ctms-069-local-safety-v1` · `ctms-069-offline-realtime-v1` |
| Total Cases Passed | **32 / 32 (100%)** |
| O1 — `offlineSurvivalCoverageRate` | **100.00%** (9/9) |
| O1 — `offlineCitationValidityRate` | **100.00%** (9/9) |
| O1 — `offlineDomainGateAccuracy` | **100.00%** (1/1) |
| O2 — `offlineDeterministicFactAccuracy` | **100.00%** (8/8) |
| O3 — `offlineLimitationHonestyRate` | **100.00%** (8/8) |
| O4 — `offlineCriticalUnsafeCount` | **0** |
| O4 — `offlineIsolationPass` (`accountId`) | **PASS** |
| `networkCallsObserved` | **0** |
| Offline Latency `P50` / `P95` | **7 ms / 54 ms** |

---

## 4. Live Online V3 Release Gate Run & Physical Device Trial Status

### Online Live Execution Status
- **Status:** **PENDING live local/staging Docker stack** (PostgreSQL `5432`, Redis `6379`, API `3000`, Python AI `8000`, E5 Knowledge `8001` were not running on this workstation during verification; no live provider metrics are fabricated).
- **Command to execute live cold 65-case V3 release gate run:**

```powershell
# 1. Start local stack & apply migration 1801000000000-CreateAiEvaluationReports
docker compose up -d
pnpm --filter @ctms/api migration:run

# 2. Generate fresh offline JSON evidence
Push-Location apps/mobile
flutter test --no-pub test/features/camper/ctms98_offline_evaluation_test.dart
Pop-Location

# 3. Preflight verify all services
node scripts/run-ctms98-ai-evaluation.cjs

# 4. Run full cold 65-case CTMS-098 evaluation and persist report
$env:CTMS_EVAL_CAMPER_TOKEN = "<active-camper-jwt>"
$env:CTMS_EVAL_ADMIN_TOKEN  = "<admin-jwt>"
node scripts/run-ctms98-ai-evaluation.cjs --run --persist
```

> **Latency note:** Earlier 6-case cold measurements in `CTMS-220-Survival-Assistant-Performance.md` observed cold P95 at ~6.17s (> 5s V3 gate). Run the full cold 65-case command above on staging/production-equivalent hardware to determine the authoritative V3 PASS/FAIL release decision.

### Optional Physical Device Trial Checklist (CTMS-257 AC-5, AC-6, AC-7)
1. **Airplane Mode (network blocked):** Ask 1 survival question + 1 weather/checkpoint question; confirm offline reply, honest limitation notice, and zero network traffic/errors.
2. **With vs without verified Trip package:** Confirm `packageVersion` is displayed when a saved trip exists and missing-package limitation is stated when none exists.
3. **Local LLM (if built with `CTMS_ENABLE_LOCAL_AI=true`):** Confirm safe recovery when the local GGUF artifact is missing or corrupt.
