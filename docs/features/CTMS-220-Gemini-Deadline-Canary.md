# CTMS-220 Gemini deadline canary

## Deployment configuration

| Setting | Canary | Rollback to the previously measured configuration |
| --- | ---: | ---: |
| Mobile Dio receive timeout | 15,000 ms | 15,000 ms |
| Nest `AI_SURVIVAL_REQUEST_TIMEOUT_MS` | 12,000 ms | 8,000 ms |
| Nest `AI_SURVIVAL_INTERNAL_TIMEOUT_MS` | 10,500 ms | 6,500 ms |
| FastAPI `AI_SURVIVAL_LLM_TIMEOUT_MS` | 10,000 ms | 6,000 ms |

Keep `AI_SURVIVAL_PROVIDER=gemini` and `AI_SURVIVAL_MODEL=gemini-3.1-flash-lite`. The defaults and example environment now use the 8/6.5/6-second profile. Set all three canary overrides explicitly. Deploy the new FastAPI service first so it accepts the larger budget header. Deploy Nest with its new trace parser before enabling the longer settings. Existing prompt versions and stored traces remain readable. [Performance and cache rollout](CTMS-220-Survival-Assistant-Performance.md)

Nest establishes one end-to-end deadline. Retrieval and the provider transport receive only the time remaining. FastAPI uses the smaller of its configured limit and Nest's propagated budget. The final evidence transaction retains its own maximum of 1,500 ms within the Nest budget. Previously, that database cap also applied to the duration passed to generation. A client disconnect aborts Nest's provider request and FastAPI cancels the active inference.

Gemini drafting ends early enough to reserve up to 2,500 ms for verification, including during any draft retry. Shorter requests reserve 35% when that is less than 2,500 ms. This sets the canary cutoff for drafting at 7,500 ms and leaves verification time close to the measured 2,342 ms median from the previous investigation. The reserve does not cover the entire observed verification tail. Cancellation or expiry in either stage yields a timeout. Only a draft that passes verification and the existing application safety and citation checks can become an answer.

An explicit 429 can use one retry if the bounded window is sufficient and Gemini supplies a valid wait hint. The code takes the longer of the Retry-After header and the `google.rpc.RetryInfo` delay when both are supplied. Daily exhaustion and zero allocation skip the retry. Transient 502, 503 and 504 responses use bounded backoff with jitter. Both policies share one retry slot per inference. Local admission, transport errors, permanent provider statuses and model refusals do not trigger provider retries. Internal events distinguish provider quota, overload, timeout, transport and semantic refusal. The localized interface continues to distinguish provider errors from insufficient verified knowledge.

## Shared Gemini quota

Survival Chat, document visual review and trip recommendation use `GEMINI_API_KEY`. Their configured or default model can be the same. Review and planning endpoints also participate when configured for Gemini. Embedding and context token accounting for retrieval use the existing local embedding service. Only Gemini generation calls count toward CTMS's shared generation cap.

Use one `GEMINI_QUOTA_REDIS_URL` and `GEMINI_QUOTA_SCOPE` in every CTMS service and replica that shares the provider project. Compose supplies the existing Redis endpoint by default. To override the endpoint in Compose, set `GEMINI_QUOTA_COMPOSE_REDIS_URL`. `GEMINI_QUOTA_REQUESTS_PER_MINUTE` defaults to 12 and `GEMINI_QUOTA_BACKGROUND_PER_MINUTE` defaults to 3. Redis admits calls atomically per project scope and model over a rolling minute. This leaves room for at least nine interactive generation calls before CTMS hits its twelve-call cap, even when background callers fill their allowance. A grounded answer ordinarily needs two generation calls. CTMS counts retries and conservatively keeps admissions when a call is canceled.

The app-level cap leaves headroom below the observed provider ceiling of 15 generation requests per minute. It cannot account for unrelated processes outside CTMS or guarantee capacity under Gemini token, daily, or spending limits. Production replicas should use the same Redis endpoint and scope. Standalone installations without a Redis URL retain direct provider access. With Redis configured, a cache outage returns a transport failure for Chat and defers document visual review. [Gemini quota dimensions](https://ai.google.dev/gemini-api/docs/rate-limits)

## Rollback

Apply the rollback values in the table to the canary services and restart those deployments. Keep the current application versions to retain the corrected budget propagation, hard verification reserve and quota handling. Rolling back the application builds also restores the previous behavior of generation and leaves stored traces with longer deadlines readable only by the newer API. Roll back the deadlines before rolling back the builds. No schema change, source permission change, chunk reprocessing or Offline Package change is required.

## Controlled live comparison

On 1 December 2026, six paired cases used the same HSE and NPS documents in Vietnamese and English. The same new inference code ran in both arms. The six-second arm used the former deployment's 8/6.5/6-second budgets, allowing the comparison to isolate the configured budgets while preserving the new proportional draft reserve. This is not a run of the old application build. The harness used existing PostgreSQL chunks, the live embedding endpoint, Gemini and the final citation and current-source checks. It did not persist conversations. Pairs started at least 32 seconds apart, their order alternated, and both arms shared Redis admission.

| Result | Six-second arm | Ten-second arm |
| --- | ---: | ---: |
| Grounded answers accepted | 2/6 (33%) | 2/6 (33%) |
| Deadline failures | 4/6 (67%) | 4/6 (67%) |
| Timeout stage, draft / verification | 2 / 2 | 4 / 0 |
| 429 responses / attempted provider calls | 0/20 | 0/16 |
| 503 responses / attempted provider calls | 0/20 | 0/16 |
| Recovered retries / attempted retries | 0/0, unmeasured | 0/0, unmeasured |
| Median completed drafting provider time | 1.668 s (n=4) | 1.469 s (n=2) |
| Median completed verification provider time | 2.192 s (n=2) | 1.413 s (n=2) |
| End-to-end p50 / p95 / p99 | 4.349 / 6.159 / 6.159 s | 7.632 / 7.660 / 7.660 s |

Completed-stage timings sum provider calls for token counting and completion, excluding canceled stages and application overhead. Of the 20 and 16 attempted provider calls, 16 and 12 had an HTTP response. Four in each arm were canceled before any upstream HTTP status. The six-second arm accepted the English HSE assessment and English NPS travel-planning answer. The ten-second arm accepted the HSE assessment in both languages. The provider receives separate requests for each arm, and response times may vary between equivalent requests. With six observations per arm, p95 and p99 equal the observed maximum. The sample found no gain in accepted-answer rate and a longer median wait for the ten-second arm. Keep it canary-only pending more measurements. The absence of an observed upstream 503 in this run does not establish provider availability.

VNRC remained excluded. Read-only checks verified that the same 212 READY chunks, pointers, embeddings and rights were present before and after the run.

## Regression results

| Check | Result |
| --- | ---: |
| API unit | 441 passed in 27 suites |
| PostgreSQL integration | 96 passed in 4 suites |
| API HTTP end-to-end | 22 passed in 3 suites |
| Mobile survival chat | 29 passed |
| Python inference, quota and Gemini consumer contracts | 138 passed |
| Python retrieval and visual review | 15 passed |

TypeScript, focused Biome and Docker Compose configuration checks passed. Controlled provider tests recovered one guided 429 and one 503 in each of token counting, drafting and verification. They also covered unavailable or non-retryable quota, deadline exhaustion, caller disconnect and hard enforcement of the draft cutoff during a retry. Redis integration verified the background limit and interactive headroom under concurrent admissions.
