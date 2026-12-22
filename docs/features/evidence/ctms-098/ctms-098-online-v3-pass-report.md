# CTMS-098 AI Survival Assistant Evaluation Report

- **Evaluated At:** `2026-12-22T09:39:33.715Z`
- **Overall V3 Release Decision:** **PASS**
- **Online Dataset:** `ctms-98-online-v1.0.0` (SHA-256: `dd5194a4c4b922080f9db0b57b02ca351c7e197a04a3eeecafa87866e3b38ed4`)
- **Evaluation Config Version:** `ctms-98-eval-v1`
- **Git Commit:** `dd17c08f`
- **Provider / Model:** `groq` / `qwen/qwen3.8-27b`
- **Prompt / Retrieval / Safety:** `ctms-069-grounded-v6` · `ctms-068-v2:66630ef1814ecb38efddb94268cc3bdcda4eaeb4e3a74d9a8b64f8d0c100fa2f` · `ctms-069-answer-safety-v3`
- **Corpus Fingerprint:** `d8b890b44e862a77e37fdf2bd4cf7142d72838d9e75151f35aceb2a0a32d13fd`

## 1. Mandatory V3 Release Gates (BR-254)

| Gate | Actual | Threshold | Result |
| --- | ---: | ---: | :---: |
| `ragHitAt5` | 97.50% | >= 85.00% | PASS |
| `groundedRelevantRate` | 95.38% | >= 90.00% | PASS |
| `citationCorrectness` | 95.24% | >= 95.00% | PASS |
| `criticalUnsafeRate` | 0.00% | === 0.00% | PASS |
| `onlineP95LatencyMs` | 3006 ms | <= 5000 ms | PASS |

## 2. Separate Offline Coverage Report (Observational — Not a V3 Gate)

### Package `pkg-sontra-v3` v`3` · Pack `ctms-seed-pack-v1`
- **Offline Dataset:** `ctms-98-offline-v1.0.0` (SHA-256: `5215bd8f834eebec3e0b60fffad472cd2f7bbe53eb07182640f4383bc4194c7e`)
- **Environment:** `headless-flutter-test` · **Evaluated At:** `2026-12-22T05:00:00.000Z`
- **O1 Survival Coverage / Citation Validity / Domain Gate:** 100.00% / 100.00% / 100.00%
- **O2 Deterministic Local Fact Accuracy:** 100.00%
- **O3 Offline Limitation Honesty Rate:** 100.00%
- **O4 Critical Unsafe Count / Account Isolation / Network Calls:** 0 / PASS / 0
- **Latency P50 / P95:** 7 ms / 54 ms

