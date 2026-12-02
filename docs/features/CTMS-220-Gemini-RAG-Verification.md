# CTMS Gemini and RAG pipeline verification

Verified on 1 December 2026 on the uncommitted CTMS-220 working tree. Live cases used the configured Gemini account and the exact published HSE and NPS sources. Tests with mocked HTTP responses are reported separately.

## Implemented fixes

- Recognized first-aid scene-safety and training questions now require a specific concept and first-aid context in the body of the original passage. Vietnamese-to-English and English-to-Vietnamese use the same rule. Recognized first-aid questions also use that proof within the same language, so a passage can corroborate the question using different wording. Other intents retain their existing selectors. The cosine floors remain 0.80 and 0.74, and the 1,200-token context budget and whole-item revalidation still apply. The original two Vietnamese HSE questions now select complete page 2 and page 1 evidence.
- The model sees a projection of the verified chunk. Simple HTTPS references from the same public, registrable publisher domain are removed from that text view. Nothing visits a URL. Foreign domains, deceptive hosts, userinfo, HTTP, query strings, redirects expressed in parameters, model-generated links and unsafe link forms remain subject to the safety screen. Stored excerpts, fingerprints, citation IDs, attribution and licence links are preserved. Publisher-domain identification uses the repository's existing tldts version with public and private suffix rules. [tldts](https://github.com/remusao/tldts)
- The Gemini flow can retry one explicit transient 502, 503 or 504 per answer across token counting, drafting and verification. The retry repeats only the failed call, delays 100–250 ms with jitter, respects a usable Retry-After value, and requires remaining time for the next attempt. Drafting also reserves time for verification. Nest supplies the remaining budget, and Python caps it at the original six seconds. There is no retry for 429, permanent errors, content blocks, malformed outputs, semantic refusals, or locally cancelled requests. The existing request lease and final write fence continue to produce a single answer. [Gemini retry guidance](https://ai.google.dev/gemini-api/docs/troubleshooting#retry-strategy)
- Prompt v4 distinguishes a factual question about first-aid guidance from an actual emergency. It directs both models to use only relevant, grounded text, preserve warnings and reject unsupported or unsafe medical content. It separates a model refusal, provider safety block and verifier grounding or medical rejection. The API continues to check all citations against the exact current evidence and retains the emergency detector and local medical safeguards. The previous prompt and safety artifacts remain available for historical answers.
- Internal outcomes distinguish no corpus, no match, bilingual relevance rejection, incomplete evidence, provider unavailability, provider deadline, model refusal, grounding rejection, medical safety rejection and citation rejection. The provider logs stage, status and retry ordinal without including prompts, credentials or user information. Current user-facing fallbacks remain localized and omit internal diagnostics.

## Modified files in this implementation

- `services/api/src/modules/rag/` uses the updated bilingual concepts, same-language first-aid filter, rejection reason, and version-bound publisher metadata in `rag-cross-lingual.ts`, `rag-context.ts`, `rag-retrieval.service.ts`, `rag.repository.ts` and `rag.types.ts`. Coverage is in `rag-cross-lingual.spec.ts` and `rag-retrieval.service.spec.ts`.
- `services/api/src/modules/ai-answers/` projects publisher references, keeps the versioned safety checks, propagates the remaining deadline and records the result reason in `ai-publisher-evidence.ts`, `ai-answer-safety-v1.ts`, `ai-generation.provider.ts`, `ai-answers.policy.ts`, `ai-answers.service.ts` and `ai-answers.types.ts`. Coverage is in `ai-answers.service.spec.ts` and `services/api/test/knowledge-chunks.integration-spec.ts`.
- `services/ai/app/survival_answers.py`, `survival_prompt_v4.py` and `test_survival_answers.py` cover bounded provider recovery, versioned instructions and refusal handling.
- `services/api/package.json` and `pnpm-lock.yaml` declare tldts directly for the API. Its version was already in the lockfile.

## Deterministic verification

| Check | Result |
| --- | --- |
| API unit | 414 passed across 23 suites |
| PostgreSQL integration | 96 passed across 4 suites |
| HTTP end-to-end | 22 passed across 3 suites |
| Python survival policy and provider | 44 passed |
| Python retrieval embedding API | 11 passed |
| API TypeScript and formatting | Type check, touched-file formatting and diff whitespace checks passed |

Controlled coverage includes bilingual relevance and unrelated high-scoring passages, complete adjacent context, verified HSE references and unsafe or fabricated links, 503 recovery in the existing budget, deadline cancellation, semantic refusals, grounding and medical safety, revoked permissions, and publication lifecycle.

## Live verification with published documents

The read-only diagnostic exercised the real retrieval service, Gemini, the application answer validator and current-evidence revalidation. It used the published HSE first-aid leaflet and NPS Trip Planning Guide and did not persist test conversations. The latest sample uses the English rerun after the final same-language filter adjustment and the Vietnamese run whose cross-language filter was unaffected by that adjustment.

| HSE question language | Complete contexts | Accepted cited answers | Other outcomes |
| --- | --- | --- | --- |
| Vietnamese | 6/6 | 3/6 (50%) | 3 deadlines |
| English | 6/6 | 1/6 (17%) | 2 deadlines, 3 unavailable |

- Vietnamese scene assessment and the initial-action question produced accepted page 2 citations. The training question produced an accepted page 1 citation from the actual HSE excerpt containing the publisher URL. The final English run accepted a page 2 scene-assessment answer. An earlier post-fix English run also accepted the training answer with the page 1 citation after the verifier received HTTP 503 and its single retry returned HTTP 200.
- The NPS English and Vietnamese questions each assembled five evidence blocks. Both reached generation and returned temporary unavailability. The earlier provider trace recorded HTTP 429 from Gemini verification for both questions. This verifies NPS retrieval and context assembly. A live accepted NPS answer remains unverified.
- VNRC remained ineligible for AI use. The VNRC test question returned insufficient context. Read-only checks before and after confirmed the same 212 READY chunks and unchanged active pointers, stored vectors and rights metadata.

Local diagnostic logs are in `.cache/ctms220-rights/`. See `final-fix-live-rag.log` for the Vietnamese run, `final-fix-live-en.log` for the latest English run, `fix-live-provider.log` for the observed retry, and the `final-fix-*.log` test logs.

## Compatibility and limitations

The Node and Python services negotiate the supported prompt revision using an authenticated internal header. Older requests retain the previous prompt and response shape, and the current Node service accepts the preceding prompt revision during rollout. No schema migration, source-rights update, extraction, embedding rebuild, or Offline Package generation change is required for this implementation. CTMS-221 retains the existing shared eligibility and offline-text permission contract.

The live measurements are a short operational sample. A successful response after a retry demonstrates recovery for that call. It does not establish a service-wide availability result. Gemini can still exceed the unchanged aggregate deadline, rate-limit a request, or independently refuse. The bilingual vocabulary is deliberately narrow. A question with unsupported phrasing or without a complete cited passage can still return insufficient context.
