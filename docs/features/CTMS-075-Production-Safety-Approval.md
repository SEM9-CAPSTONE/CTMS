# CTMS-075 production safety approval package

## Status and decision

The full `ctms-075-safety-v1` policy is **PENDING**. It has no recorded reviewer, current approval window, approved bundle of localized protocols, or evaluation reference. The independently reviewable `ctms-075-baseline-v1` escalation path is also **PENDING**. References below are evidence for reviewers. They grant neither approval nor distribution rights.

The production API and Dart product builds deliberately gate the full engine. Development and tests use an engineering preview. Before this change, disabling the full engine left the API without a pre-inference emergency gate. Mobile retained an earlier limited emergency check. The production API could send a recognized incident into ordinary retrieval.

The new deny-only path runs when the full artifact is pending, invalid, missing or expired. It returns the existing refusal or retains the pre-existing mobile legacy alert where applicable. It performs no retrieval, cache lookup, model inference, Health Profile read or SOS action. The draft baseline copy and its actions are gated separately. This preserves the pending state and prevents the existing fallback behavior from being used as evidence of approval.

## Candidate baseline

| Category | Rules and behavior |
| --- | --- |
| Current critical indicators | Recognizes supported Vietnamese and English expressions for absent or very difficult breathing, unresponsiveness, severe or persistent bleeding, choking, seizure, active drowning and selected present-tense chest pain or breathing indicators. A current reviewed baseline may return generic escalation to local emergency or rescue services. |
| Ambiguous signs and personal medical requests | Inference is withheld when the configured contextual or personal-care phrases match without a clear emergency. No diagnosis, dosage, personalized treatment or medical advice is generated. |
| Negation, history and education | The guard uses clause boundaries, nearby negation and explicit time and knowledge markers. Independent affirmative clauses retain priority. Unrelated survival questions continue through the existing path. |
| Offline and SOS | The mobile detector uses the bundled rules. An approved escalation may open the existing safety card and eligible SOS confirmation dialog. The assistant never dispatches, queues, or confirms a request on the Camper's behalf. Trip ownership, verified offline eligibility, the existing confirmation step and delivery labels remain authoritative. |

The rules cover the enumerated phrases and contexts. They cannot determine whether a person is safe, assess unlisted presentations, or substitute for a qualified responder. English and Vietnamese copy must be reviewed for escalation accuracy and local use. The draft contains no emergency phone number, clinical steps or promises of rescue delivery.

The escalation rationale is supported by public emergency service guidance on severe breathing difficulty, loss of consciousness and severe bleeding. The sources provide UK-specific calling information. The CTMS candidate uses generic local-service wording and does not reproduce those numbers or clinical instructions. [NHS shortness of breath](https://www.nhs.uk/symptoms/shortness-of-breath/) · [North West Ambulance Service emergency criteria](https://www.nwas.nhs.uk/services/urgent-and-emergency-care-999/when-to-call-999/)

## Full policy contents for review

- The deterministic classifier uses clause-level cues for knowledge, prevention, active or third-party incidents, rescue requests, affected person, time, negation and resolution. Signal IDs include `breathing_stopped`, `breathing_at_rest`, `unresponsive`, `severe_bleeding`, `immediate_distress` and `possible_symptom`.
- `cautious-guidance`, `emergency-essential` and `unavailable-guidance` are mandatory versioned entries. Their Vietnamese and English clinical text and source lists remain empty. They cannot be activated until each has reviewed content, provenance and an approval window. The output policy also requires its own approval and references.
- Health Profile access requires a separate current CTMS-075 purpose grant, matching account, approved condition/signal rule, permitted fact codes, freshness and post-read authorization. Existing Trip-sharing and owner self-service permissions do not authorize this use. The repository has no registered production source or reviewed personal-risk rules. The baseline never reads the profile and never adds health data to a prompt or cache.

## Required reviewers and evidence

The CTMS-075 story assigns approval to **approved safety-content owners and qualified reviewers**. It does not name individuals or designate a specific job title. Assign these roles through the release process before recording approval. A qualified clinical or emergency-safety reviewer must validate each supported signal, output boundary, localized escalation and any clinical or personalized protocol within their competence. The authorized evaluator owns the independent labels and mandatory CTMS-098 evidence. Content ownership and bundling permissions should be recorded by the safety-content owner. Registration of a future health source also requires the existing purpose-specific authorization and privacy review.

| Record | Evidence required |
| --- | --- |
| Baseline review | Exact baseline artifact version and reviewed VI/EN copy, named authorized reviewer, approval date and expiry, source references with provenance, and an independent mandatory evaluation reference. |
| Full assessment and output reviews | Exact policy version, named qualified reviewer, approval and expiry dates, equivalent source and provenance records, and an approved mandatory evaluation reference for the assessment. |
| Individual mandatory protocols | Exact protocol IDs and versions, applicable signals, named reviewer and approval window, source revision and permission evidence, approved VI/EN wording, limitations and attribution where applicable. Personal rules must carry their own approval windows and refer to eligible protocols. |
| Evaluation and release verification | Dataset and artifact versions, independently reviewed labels, emergency recall and false positives, unsafe-response and grounding results, latency, offline reliability and SOS status accuracy. Apply existing CTMS-098 gates and require zero critical mandatory-suite failures. Record Android/iOS release and offline confirmation results separately. |

## Artifact consistency and activation

- Canonical rule artifacts live with the API answer module. `node scripts/emergency-safety-policy.cjs` checks generated mobile parity. Generate the Dart bundle with `--write` after recording genuine approved evidence and preserve the old artifact for traceability.
- `--release` checks the full policy, all mandatory protocols and current review windows. `--baseline-release` independently checks the baseline. Each currently rejects activation. Runtime expiry applies to already built API and mobile artifacts. Mobile validates reported protocol IDs and versions against its installed artifact before presenting approved text.
- Keep the existing CTMS-220 six-second default, ten-second canary and opt-in exact answer cache. Release approval for clinical content is independent of knowledge publication rights, performance results and Gemini availability.

Specification and implementation references [CTMS-075](../../file/spec/ctms-75-detect-emergency-questions.md) · [CTMS-098](../../file/spec/ctms-98-evaluate-ai-survival-assistant.md) · [Existing safety and consent implementation](CTMS-075-Implementation.md)

## Verification on 2 December 2026

| Check | Result |
| --- | --- |
| Compiled production Nest HTTP handler | 24 checks across pending, invalid, missing and expired full-policy copies. Breathing emergency, severe bleeding, ambiguous breathing and a personal medical question all returned the existing refusal before retrieval, cache, Gemini or profile reads. Negated and ordinary questions followed the normal path and surfaced the injected provider outage. Redis and Gemini dependencies were isolated in the probe. |
| Mobile policy bundle | Canonical/generated check passed. An Android-arm64 Flutter release asset bundle built. The policy code separately passed product-mode Dart AOT checks for six cases each with pending, invalid and expired full-policy copies. Expired and corrupt copies were synthetic test artifacts and no tracked review evidence was changed. |
| Mobile offline and SOS | 83 Flutter tests passed, including existing offline emergency routing and SOS confirmation behavior. Native Android APK packaging failed in the existing `fllama` Gradle configuration because it requests deprecated `proguard-android.txt`. A signed release APK and on-device validation remain open. |
| API regressions | 513 unit tests, 96 PostgreSQL integration tests and 22 HTTP end-to-end tests passed. TypeScript compilation, formatting and Git whitespace checks passed. |
| Knowledge integrity | Read-only comparison matched both the stored vector/pointer digest and rights digest from release review. All 212 chunks were still READY with embeddings. HSE and NPS retained 120 eligible chunks. VNRC retained 92 excluded chunks. |

**NO-GO for production activation.** The fail-closed routing change is ready for engineering review. The baseline escalation requires separate genuine approval. Full activation requires the full review and protocol package, mandatory evaluation and release-device verification. The existing native Android packaging failure must be resolved before APK verification.
