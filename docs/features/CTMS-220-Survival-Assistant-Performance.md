# CTMS-220 Survival Assistant performance

## Existing architecture and scope

| Area | Existing behavior and incremental change |
| --- | --- |
| Hybrid chat | Mobile checks emergency state before choosing online inference, authorized saved data or the local model. Existing connection and account checks govern local fallback. Explicit questions about the selected saved package now use the existing deterministic checkpoint response when online too. |
| Emergency and question handling | Mobile and Nest assess emergency severity. Existing policy handles escalation, clarification, health context when authorized and unsafe output. The new cache admits a small set of complete generic instruction questions. Clinical, personalized, emergency, continuation and live-trip questions use the existing paths. |
| FAQs, weather and trips | Dedicated application features own booking, trip and weather facts. The survival endpoint has no structured FAQ or live-trip intent contract that carries those facts and their authorization into a cited answer. No free-text routing or duplicate business logic was added for these domains. |
| Retrieval | SQL applies current publication, active READY set, source eligibility and compatible E5 embeddings before vector ranking. The existing cosine floors and bilingual body corroboration remain. Contact aliases cover more Vietnamese and English phrasing. Selection deduplicates contained evidence where it can do so without dropping a known split item. At a token cutoff it retains the highest known complete prefix. PostgreSQL still validates whole source items and current permissions. |
| Embeddings and prompt inputs | Published embeddings are reused. Exact eligible public questions can reuse validated query embeddings and exact local context-prefix token counts for up to five minutes in a bounded process-local cache. Duplicate headings already present as excerpt lines are omitted from the provider payload. Original evidence and citations are retained. |
| Gemini | A fresh verified answer still uses drafting and verification. Each phase uses provider token counting unless an identical model, prompt and payload count was already confirmed. The bounded count cache stores only a digest and count for five minutes. A changed draft, evidence body or model gets its own verification count. Existing timeout, backoff and refusal rules still apply. |
| Redis and concurrency | The existing Redis coordinates Gemini admission across AI and ingestion. The answer cache uses the same Redis infrastructure and signed, short-lived entries. Equivalent in-flight provider work is shared within a Nest replica. Each caller keeps its own deadline, authorization, final checks and answer record. |
| Document lifecycle | Publish, supersede, withdraw, rights review, and active READY pointer changes continue through CTMS-220. Retrieval and the final evidence transaction govern every reuse. No offline generation or ingestion lifecycle changes are required. |

## Eight timeouts from the earlier benchmark

In all eight cases the completion was canceled before receiving an upstream status. There were no retries in these calls. Provider request counts include token counting and the canceled call. The 6 s configuration reserves 2.1 s for verification and has a 3.9 s draft cutoff. The 10 s canary reserves 2.5 s and has a 7.5 s draft cutoff. The verification clock uses the aggregate deadline.

| Configuration and question | Canceled stage | Canceled call elapsed | FastAPI elapsed | Provider calls | Enforced deadline |
| --- | --- | ---: | ---: | ---: | ---: |
| 6 s HSE assessment, Vietnamese | Verification | 4,171 ms | 6,012 ms | 4 | 6,000 ms |
| 6 s HSE training, English | Draft | 3,686 ms | 3,914 ms | 2 | 3,900 ms |
| 6 s HSE training, Vietnamese | Draft | 3,549 ms | 3,920 ms | 2 | 3,900 ms |
| 6 s NPS trusted contact, Vietnamese | Verification | 4,254 ms | 6,009 ms | 4 | 6,000 ms |
| 10 s HSE training, English | Draft | 7,227 ms | 7,506 ms | 2 | 7,500 ms |
| 10 s HSE training, Vietnamese | Draft | 7,167 ms | 7,503 ms | 2 | 7,500 ms |
| 10 s NPS trusted contact, English | Draft | 7,107 ms | 7,506 ms | 2 | 7,500 ms |
| 10 s NPS trusted contact, Vietnamese | Draft | 7,207 ms | 7,514 ms | 2 | 7,500 ms |

This confirms CTMS's stage cutoffs canceled the outstanding provider work. The eventual Gemini outcomes are unknown. No retrieval, prompt rejection, quota response or safety refusal caused these eight failures.

Local evidence is under `.cache/ctms220-rights/`. The timeout rows join `deadline-canary-app.log` with `deadline-canary-6-provider.log` and `deadline-canary-10-provider.log`. The follow-up uses `survival-performance-live.log`, `survival-performance-provider.log`, and the two `survival-performance-concurrent*.log` traces.

## Cache eligibility and invalidation

Emergency assessment precedes lookup, and the initial allowlist matches complete general questions about first-aid training, scene assessment or reaching a trusted contact before a hike. Matching uses exact NFC text with whitespace normalized and an exact locale. There is no semantic matching. Personalized symptoms, medical history, emergencies, current weather and application account questions have no matching cache intent.

The key hashes the exact provider input, current evidence fingerprints and set/version references, retrieval version, safety policy, emergency policy, prompt version and configured Gemini model. The cache signs the provider result with the server secret. No raw question, account ID or answer record ID is stored in Redis. A cache miss or Redis outage uses normal inference. Only answers accepted by the final safety, citation and current-evidence checks are written.

A hit still runs source revalidation and persists an answer owned by the current caller. Changes to supporting evidence create a new key, and rights revocation or withdrawal excludes the old evidence before lookup. If a rights change races with a hit, the final PostgreSQL transaction rejects it. The old signed entry expires after five minutes.

## Live benchmark

The comparison pairs the six earlier default-deadline HSE/NPS cases with the same six questions run after the changes. Both arms use the same Gemini model and 6 s inference budget. The baseline was recorded earlier on the same corpus. Provider timing can vary between runs. The new harness used current PostgreSQL knowledge, real embeddings, Redis and Gemini, and substituted a read-only callback for chat persistence. Cold requests were paced at least 17 seconds apart. Warm results repeat only the four answers that had already been verified. Each warm repeat used a separate synthetic caller.

| Metric | Earlier 6 s baseline | Optimized cold | Optimized warm |
| --- | ---: | ---: | ---: |
| Grounded answers | 2/6 | 4/6 | 8/8 repeats |
| Timeouts | 4/6 | 2/6 | 0/8 |
| End-to-end p50 / p95 | 4,349 / 6,159 ms | 4,491 / 6,177 ms | 88 / 90 ms |
| Retrieval p50 / p95 | 138 / 159 ms | 150 / 165 ms | 67 / 75 ms |
| Completed draft p50 / p95 | 1,668 / 1,786 ms (n=4) | 1,730 / 1,958 ms (n=5) | — |
| Completed verification p50 / p95 | 2,192 / 2,652 ms (n=2) | 2,318 / 3,562 ms (n=4) | — |
| Gemini requests per question | 3.33 | 3.83 | 0 |
| Count calls / completion attempts | 10 / 10 | 11 / 12 | 0 / 0 |
| Reported input / output tokens | 3,557 / 527 (6 completions) | 5,366 / 648 (9 completions) | 0 / 0 |
| Verified cache hits | Cache absent | 0/6 | 8/8 |
| Cache lookup p50 / p95 | — | 1 / 7 ms | 2 / 2 ms |

Provider token totals cover returned usage. Canceled calls did not report usage, so the totals are lower bounds and reflect different numbers of completed calls. The existing retry path repeated the failed completion without recounting. The cold run had one upstream 503 and no 429. The single retry was canceled by the draft cutoff. Cold retrieval and end-to-end latency did not improve in this sample. Warm reuse was the measured latency and provider-call improvement. These small cohorts do not establish production tail latency or cache hit rates.

The live run made 12 interactive generation attempts and no background requests. A separate Redis concurrency test verifies that 10 competing background attempts admit at most 3, after which 9 interactive calls fit under the total allowance of 12. The live evidence check found the same 212 READY chunks, active pointers, embeddings, and source rights. VNRC remained ineligible.

An initial warm-concurrency check admitted 16 of 20 requests in four bursts of five. The local context-tokenizer endpoint returned four HTTP 503 responses, all before answer-cache lookup. After adding exact prefix-count reuse, one of three live priming questions returned an answer. Five simultaneous repeats of that Vietnamese NPS question all passed current-evidence checks and hit Redis, with p50 191 ms, p95 201 ms and zero provider calls. Deterministic tests separately confirm one provider invocation for equivalent concurrent misses on a replica, including when one caller disconnects. The warm test does not measure concurrent cold performance or cross-replica coalescing.

## Regression results

- API unit suite passed 447 tests across 27 suites, including exact query and context reuse, cache key changes on knowledge updates, provider coalescing, personalized question exclusion and revoked-evidence rejection.
- PostgreSQL integration suite passed 96 tests across four suites. HTTP end-to-end passed 22 tests across three suites. Mobile survival chat passed 29 tests, including emergency precedence and exact saved-package routing.
- Python survival and shared-quota tests passed 57 tests, including exact token-count reuse and recounting after an input or model change. TypeScript, focused Biome and Compose configuration checks passed.

## Production recommendation

Keep the default at **8 s Nest end to end, 6.5 s FastAPI transport and 6 s FastAPI inference**, with mobile at 15 s. Keep the 12/10.5/10 s profile canary-only. Enable `AI_SURVIVAL_VERIFIED_CACHE_ENABLED=true` for a small rollout on replicas that share the existing Redis and signing key. Measure warm hit rates and stage-specific timeout rates before widening the allowlist. The exact token-count cache can be switched off with `AI_SURVIVAL_TOKEN_COUNT_CACHE_ENABLED=false`. The verified-answer cache can be disabled independently. No database migration is needed for these optimizations.
