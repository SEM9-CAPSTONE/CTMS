# Offline Package operational readiness

## Available-content amendment, 2026-12-03

This amendment supersedes the mandatory coverage/provider gates described in the historical review below. Packages contain available route data and relevant complete sections from current Admin-published READY documents. Publication is the administrative decision; there is no additional per-trip document approval. Section classification and Trip conditions select relevant content; unrelated documents/sections are excluded. Reference material preserves wording, warnings, order and page provenance without requiring a numbered procedure. Existing publication, source-use restrictions, READY/integrity and current-version checks remain enforced.

The runtime uses `validateAvailable`: a universal topic checklist, unknown trip conditions, or unavailable/partial government feeds no longer block generation or activation of unchanged content. A package may contain no guidance when there is no eligible published document. It must not claim to contain all safety knowledge, list absent topics as missing, or treat unavailable warning coverage as no danger. Provider status and UNKNOWN outcomes remain in the manifest and mobile display. Route validity, artifact hashes, size limits, privacy checks, withdrawn/changed publications, required package versions and in-progress version locks remain enforced. Changed routes or withdrawn source content invalidate old evidence; they do not automatically generate a replacement under the document-only update rule.

Generator identity is `ctms052-v3-available-content`. The proposed bulk-rebuild migration has been removed. An existing package is reused before ZIP construction/upload. A higher version requires both a document-publication/READY impact and additional relevant source text not already packaged. Re-chunking identical content, worker retries, deployments, unrelated publications and provider/weather refreshes do not create a higher version. Catalog provenance records source content considered at generation so a later context-only change is not mistaken for a new document. The final publication transaction repeats the content check to prevent concurrent duplicate versions. There is no new migration for this amendment. Live dev deployment and runtime behavior still need verification in that environment.

## Final implementation, 2026-12-02

### Route Safety and package generation

Both consumers now use the same Nest provider instances, government adapters, configured meter threshold and WGS84 geography match. Package preparation reuses an authoritative snapshot when its provider, exact Route geometry, search threshold and validity still match, with a maximum reuse interval of 15 minutes. The existing durable refresh schedule handles recovery. VNDMS in-flight requests are shared, and repeated event IDs retain the newest provider record. Conflicting duplicate records with the same provider time reduce confidence instead of establishing coverage.

```mermaid
flowchart LR
    A[NCHMF and VNDMS adapters] --> B[Normalized provider snapshots]
    B --> C[Route Safety proximity match]
    B --> D[Durable package snapshots]
    D --> C
    C --> E[Relevant warnings with original geometry]
    E --> F[Authoritative hazards and informational observations]
    G[Published READY knowledge and current rights] --> H[Reusable procedure classification]
    F --> I[Existing package worker and mandatory gates]
    H --> I
    I --> J[Immutable ZIP and manifest]
    I --> K[Blocked job with reason codes]
```

An authoritative warning requires a relevant geometry, trustworthy attribution, a valid current time window, and an available provider scope. The match uses `ST_DWithin` and `ST_Distance` on WGS84 geography. It preserves Point, MultiPoint, LineString, MultiLineString, Polygon and MultiPolygon. A search distance is recorded as such. The informational form preserves provider ID and reference, original geometry, lifecycle and source status, available severity and provider timestamps, collection time, distance and explicit limitations. The ZIP retains its existing six entries and schema version. The mobile reader displays the new observations in Vietnamese and continues to read older packages.

Verified zone matching still uses the reviewed geometry and documented radius, with the existing proposal and hotspot evidence rules. A matching verified zone without a validity contract continues to block generation. Withdrawal, revocation and material verified-zone changes flow through the existing CTMS-119 triggers. Historical bytes and underway locks are preserved. The new weather trigger uses the same impact table. Only an extreme explicitly shown by a current, schedule-matched Trip forecast and its recorded rule triggers heat or cold guidance. Other optional conditions stay `UNKNOWN` until supported by authoritative evidence.

### Provider capabilities and live results

| Provider | Adapter evidence | What it can establish | Live observation on 2026-12-02 |
| --- | --- | --- | --- |
| NCHMF | Flash-flood and landslide warnings with an upstream forecast timestamp and expiry when warnings are present. Applicable commune geometries come from the existing WFS query. | An adequately scoped and dated response supports the covered warning types. The current empty response carries no upstream date or validity. | 08:49 ICT, repository synthetic grid line. Provider returned `EMPTY` with zero records and no validity. Package readiness classifies it as `STALE` with `HAZARD_FEED_STALE`. |
| VNDMS | Nationwide current/prior-year event search with original representative points, event time, update time, and reported end state. Rejected rows or a failed year request yield `PARTIAL`. | Nearby records can be shown as observations. The adapter has no route-completeness guarantee, affected-area geometry or validity contract. | 08:49 ICT, no Route data sent. `PARTIAL` with 1,277 records, zero reported active, and zero records with complete validity. Latest provider data time 07:04 ICT on 2026-11-30. Package gate returns `HAZARD_FEED_UNAVAILABLE`. |
| CTMS verified zones | Reviewed geometry and radius with proposal or hotspot evidence. | Scope, review and withdrawal can be verified. The current record has no package validity contract. | No published Trip evidence in the read-only development audit. A matching controlled zone yields `VERIFIED_ZONE_VALIDITY_MISSING` and `HAZARD_FEED_INVALID`. |

The map is a proximity discovery view, so a useful VNDMS marker may coexist with a partial feed. Previous package code used intersection-only matching and discarded representative points before measuring relevance. That geometry mismatch is corrected. The provider completeness gap still blocks READY. A provider disagreement, malformed source, conflicting duplicate or unusable active warning yields `HAZARD_FEED_INVALID`. The worker logs the effective required-feed status and affected missing topics alongside the durable reason codes.

The CTMS-052 upstream contract requires fresh, applicable authoritative evidence and fail-closed behavior. The requirement that **both named providers be authoritative** is enforced by repository policy `offline-coverage-v1`. No separate acceptance rule naming both providers was found in the CTMS-052 and CTMS-119 specifications. The current policy remains active.

**Proposed offline-coverage-v2, approval required.** Replace the named all-provider gate with explicit mandatory hazard-type and geographic-scope coverage requirements. NCHMF could satisfy landslide and flash-flood coverage only when its response proves freshness and completeness for the request, including a documented complete-empty signal. Treat VNDMS as an informational source unless it later provides a verifiable authoritative contract. A missing capable authority or any uncovered mandatory hazard type would continue to block. Publish the new configuration and hash after Product and Route Safety owners approve the required hazard types, scope, capability evidence and monitoring. This proposal reduces dependence on VNDMS for negative assurance. It also reduces assurance if VNDMS supplied any required unique coverage, which must be reconciled with an authorized replacement before activation. In particular, the observed NCHMF empty response still fails the proposed policy.

### Read-only corpus matrix

The final audit evaluated all **212** active READY chunks and their stored vectors. The classifier uses the repository topic definitions, normalized English/Vietnamese headings, independently corroborated same-set embedding candidates, hierarchy, and adjacent source item references. Ordered and bulleted procedure validation, warning and scope checks still apply. Classification results are reused in a bounded per-process catalog keyed by document version, active chunk set, checksum, source/rights, policy and classifier version, and the chunk and embedding row revisions. The cold path reads the original vectors. There are no new embedding requests or Gemini calls in package generation.

| Source | Exact document version and active set | Stored chunks / embeddings | Recorded rights |
| --- | --- | --- | --- |
| HSE | v1 `b8706cb0-31ce-496d-bf54-20bd1abd0c43`, set `c251bde7-8382-4152-8ac2-92016f661a77` | 20 / 20 | AI and offline text permitted. Full document denied. |
| NPS | v1 `2b909337-b96c-4c7b-8f5c-1162fcf06920`, set `bd6b039d-4b16-4e2b-bb46-ec5748c2b825` | 100 / 100 | AI permitted. Offline text and full document denied. |
| VNRC | v1 `15a29f38-4783-4377-a745-908204a55c9d`, set `c92791a3-d88d-4399-90b0-6ba888dcc5de` | 92 / 92 | `RIGHTS_NOT_REVIEWED` for all uses. |

There are **zero selected chunks** for eligible package guidance. The references below identify rejected candidates. Earlier per-topic page and chunk-index research, including conditional and hazard topics, is retained below under the previous audit.

| Required topic | Trigger | Best evidence or candidate | Completeness, applicability, rights, and final exclusion |
| --- | --- | --- | --- |
| `emergency_response` | Baseline | HSE workplace branches pp. 2–3 and NPS outdoor emergency plan pp. 10–12 in the prior corpus scan | No complete recognized local procedure. NPS also lacks offline-text rights. `GUIDANCE_TOPIC_MISSING`. |
| `basic_first_aid` | Baseline | HSE p. 1, chunk `708aff6e-c43a-494f-a803-66a6c63af7bc`. VNRC pp. 3, 23–24, 28, chunks `a370f475-50ae-4ec5-9f8e-3a337481a949`, `87f77211-4f38-4435-b67f-b8d9c6a4cfb9`, `3f3acebd-8b79-44ee-9673-3e4d329fb54c`, `0066739b-966d-4017-a3ed-6b5022d50ba1`. | HSE title maps but the introduction does not establish a standalone procedure. VNRC excerpts lack standalone validated coverage and redistributable rights. `GUIDANCE_PROCEDURE_INCOMPLETE`, `GUIDANCE_SOURCE_INELIGIBLE`. |
| `bleeding_and_wounds` | Baseline | VNRC pp. 28–31, 34, chunks `8be4f92f-a52f-4177-ac7c-4f805f3aa3da`, `ce2bd818-c4f2-4abc-8264-edf74e04b1dd`, `ef762ccb-67cb-476e-8a13-cb7f599af60b`, `f26bf1a7-08f1-4d9f-a20b-9bddac79dd21`, `2c961d95-e688-43b4-a1a1-0cef26607c6a`. | Adjacent subjects do not establish a complete authorized combined procedure. HSE severe bleeding covers a narrower case. `GUIDANCE_PROCEDURE_INCOMPLETE`, `GUIDANCE_SOURCE_INELIGIBLE`. |
| `musculoskeletal_injury` | Baseline | HSE fracture excerpt p. 3 and separate VNRC injury sections pp. 34–38 in the prior scan | Partial topic fragments. No eligible unit. `GUIDANCE_TOPIC_MISSING`. |
| `hydration_and_exhaustion` | Baseline | NPS water availability prompts | Planning prompts provide no response procedure. `GUIDANCE_TOPIC_MISSING`. |
| `lost_person_response` | Baseline | NPS p. 11 chunks `9b29105a-9d36-4b85-a424-55901fac283d`, `fefac60a-5f33-4fb9-90ea-fce79de5a0b4`, `2024c7ef-49ca-43e2-915b-2c213c7b3e9e`, `68bba596-ce1f-4a85-b7ac-d7a88130908a`. Secondary NPS pp. 9–10 chunk `1e0f403f-22dd-4a47-8880-45997e72a97c`. | Numbered steps reconstruct on p. 11 but include US emergency calling. Secondary material is incomplete. NPS lacks offline-text rights. `GUIDANCE_CONTENT_UNSUPPORTED`, `GUIDANCE_PROCEDURE_INCOMPLETE`, `GUIDANCE_SOURCE_INELIGIBLE`. |
| `severe_weather_safety` | Baseline | NPS planning prompts and VNRC household storm material | No complete route-applicable procedure. `GUIDANCE_TOPIC_MISSING`. |
| Eight conditional topics | Confirmed Trip itinerary, exposure or forecast | No eligible procedure in this audit. The row-by-row topic mapping appears below. | No live Trip to resolve applicability. A confirmed condition requires its topic. Missing authoritative optional evidence stays `UNKNOWN`. An unknown mandatory condition yields `CONTEXT_UNKNOWN`. |
| Seven hazard-triggered topics | Matched current authoritative warning | No eligible procedure in this audit. The row-by-row topic mapping appears below. | No live Trip with authoritative provider evidence. Informational warnings do not activate mandatory hazard topics or satisfy authority. |

Missing source categories are locally applicable trail emergency and missing-person response, complete first aid and injury response, dehydration and exhaustion, and outdoor severe-weather protection. Add authorized procedures for the trip and hazard-specific topics as their evidence becomes applicable. A suitable source requires recorded source verification, explicit text redistribution permission, license and attribution, and separately recorded translation permission and validation for any localized adaptation. The current sources were audited read-only and no grants were fabricated.

### Deployment and migration compatibility

- The base and production Compose combination forwards `OFFLINE_PACKAGE_DEPARTURE_GATE_ENABLED` with default `false`. Set it to `true` only after production readiness approval, the mandatory source contracts pass, and an assigned-Porter departure has been verified on the live deployment. Setting it back to `false` rolls back scheduled enforcement. Porter-confirmed departure still uses the existing activation and lock checks.
- Keep `OFFLINE_PACKAGE_WORKER_ENABLED=true` on the generation workers. The API and workers must share durable private `OFFLINE_PACKAGE_STORAGE_ROOT` storage. Compose uses `/var/lib/ctms/offline-packages`. Provider settings include `ROUTE_SAFETY_PROXIMITY_METERS`, `ROUTE_SAFETY_LIVE_ENABLED`, `ROUTE_SAFETY_VNDMS_ENABLED`, the provider URLs and timeouts. Existing knowledge ingestion and source approval settings still apply. CTMS-220 Gemini deadlines, quotas, cache defaults and CTMS-075 approval gates retain the integrated configuration.
- Existing development records both `AddBookingMemberInvitations1799100000000` and `PublishedOfflineKnowledge1799100000000`, `ReconcileOfflineKnowledgeSchema1799100000001`, both `RecoverOfflinePackageHazardSources1799200000000` and `ReviewPublishedSourceRights1799200000000`, and `AllowOfflineSourceTextRights1799300000000`. The new additive `TrackOfflinePackageWeatherEvidence1799400000000` requires the existing weather forecast and CTMS-119 tables. Its down migration removes its own trigger and function. Existing development contains the prerequisites and was inspected read-only. No database reset or live migration was performed.

### Booking regression investigation

`trips.lifecycle.integration-spec.ts` expects its Booking to remain confirmed with no completion time after Porter end. The unchanged `origin/develop` repository has marked confirmed Bookings completed in that transaction since CTMS-138. CTMS-038 BR-115 and BR-116 require checking member and equipment completion eligibility. The upstream SQL updates all confirmed Bookings and does not apply those checks in this path. A separate Booking/Trip lifecycle Jira correction is needed to align the eligibility behavior and fixture expectation. CTMS-221 leaves that business logic and assertion alone.

### Operational acceptance and affected files

The disposable HTTP acceptance suite used the real Admin upload, preparation and publication endpoints. The existing knowledge worker processed one prepared extraction supplied at the ingestion provider boundary. The READY set became active for offline use and remained unavailable for AI retrieval under the fixture's offline-text-only grant. The Host created a Route and checkpoint, submitted the Route, created the Trip and saved its itinerary. Admin Route and Trip approval followed the normal endpoints.

Trip publication created a durable `PENDING` job. The controlled VNDMS `PARTIAL` response first yielded `RETRYABLE_FAILED` and then `BLOCKED` with `HAZARD_FEED_UNAVAILABLE` after its established retry budget. No artifact existed. A controlled complete provider response triggered an impact job and produced v1 with eight guidance units. The six-entry ZIP included the original nearby Point and intersecting Polygon as authoritative, plus one VNDMS representative historical observation with explicit limitations. The duplicate point appeared once. Independent PostGIS cases also verified point intersection, outside-threshold exclusion, a nearby area, both multi-geometries, line geometries, expiry and unknown validity.

The fixture verified a 404 for an unassigned Porter, a Camper download through confirmed Booking membership, and a Porter download after assignment. It exercised Camper and Porter authorization with separate tokens for the same isolated participant identity. It checked the ZIP and payload SHA-256 and exact published guidance provenance. A checkpoint instruction change produced v2 while the v1 bytes stayed identical. Departure was refused before confirmation. The Porter activated and confirmed v2, started the Trip and retained v2 after a further checkpoint change. A separate initial-generation check verifies that the first system-managed READY artifact establishes the required package, even before any replacement impact. Selected document version, checksum and citations count as material input. Storage IDs and collection-only timestamps leave the version intact.

The targeted runs passed 596 API unit tests, 207 PostgreSQL/PostGIS integration tests, 43 HTTP tests and 272 Flutter tests. The PostgreSQL total combines the broader run with the final package-specific acceptance run, counting overlapping tests once. One broader lifecycle test failed on the existing Booking mismatch. API and web TypeScript, targeted Biome and Git diff checks passed. A fresh database recorded the weather migration and installed its trigger. Controlled forecast tests confirmed the heat condition for a current, exact Trip schedule, rejected stale or wrong-Route evidence, and distinguished a timestamp-only refresh from a material forecast change.

| Area | Affected files |
| --- | --- |
| Provider collection and PostGIS match | `route-safety.repository.ts`, `route-safety.types.ts`, `safety-input.ts`, Route Safety module, provider services, `package-hazard-collector.ts`, `package-government-evidence.ts` |
| Published rights, discovery and completeness | `guidance-topic-discovery.ts`, `published-guidance.ts`, `published-offline-safety-sources.ts`, `coverage-policy-v1.ts` |
| Package materiality and departure | `package-policy.ts`, `package-artifact.builder.ts`, `offline-packages.service.ts`, `offline-packages.worker.ts`, package types |
| Trip weather and deployment | `package-trip-conditions.ts`, `1799400000000-TrackOfflinePackageWeatherEvidence.ts`, `docker-compose.yml` |
| Mobile display and acceptance | Offline trip reader, model and screen, `published-offline-package.integration-spec.ts`, existing package, source and mobile tests |

| Readiness decision | Result |
| --- | --- |
| Code integration | GO for review. The isolated workflow and package regressions pass. The unrelated upstream Booking assertion is tracked above. |
| Development deployment | GO for controlled deployment with scheduled departure enforcement disabled and the new migration applied in the intended development environment. |
| Live READY generation | NO-GO. No eligible procedures exist in the current corpus and current live government evidence does not satisfy both mandatory gates. |
| Production rollout | NO-GO. Obtain the required documents and provider contracts or an approved versioned amendment, and verify the departure configuration and live evidence before activation. |

## CTMS-221 continuation, 2026-12-02

The updated evaluator was run read-only against all 212 active READY development chunks. The development database still had zero Trips. The three documents produced zero eligible guidance units.

| Published source | Rights check | Procedure result |
| --- | --- | --- |
| HSE, 20 English chunks | AI and `OFFLINE_TEXT` permitted. Full-document redistribution returns `USAGE_NOT_PERMITTED`. | The leaflet title maps to basic first aid. Its introductory chunk does not establish a complete procedure. The workplace branches span separately headed chunks and a page header. Severe bleeding and suspected fractures cover narrower cases than the corresponding baseline topics. |
| NPS, 100 English chunks | AI permitted. `OFFLINE_TEXT` and full-document redistribution return `USAGE_NOT_PERMITTED`. | The lost-person introduction and three numbered headings can be read as a contiguous section in chunks 90–93, p. 11. US emergency calling makes the section unsuitable for this deployment. The evaluator reports both `GUIDANCE_SOURCE_INELIGIBLE` and `GUIDANCE_CONTENT_UNSUPPORTED`. |
| VNRC, 92 Vietnamese chunks | `RIGHTS_NOT_REVIEWED` for all three uses. | Excluded. The current sections about household disaster response do not establish route-specific coverage. |

Complete, locally applicable, offline-text-authorized procedures are still needed for emergency response, basic first aid, bleeding and wounds, musculoskeletal injury, hydration and exhaustion, lost-person response, and severe weather. The audit below lists the additional gaps that become mandatory when their Trip conditions or hazards are confirmed.

The live nationwide VNDMS call at 08:15:26 ICT on 2026-12-02 again returned `PARTIAL` with 1,277 representative points, zero records marked active, and zero records with a complete validity window. The provider data time was 07:04 ICT on 2026-11-30. This yields `HAZARD_FEED_UNAVAILABLE` for a mandatory feed. An otherwise available or empty feed without current validity yields `HAZARD_FEED_STALE`. An active invalid hazard or an intersecting verified zone without a validity contract yields `HAZARD_FEED_INVALID`. The latter also yields `VERIFIED_ZONE_VALIDITY_MISSING`. The previous route-specific NCHMF observation below is historical. Automatic approval review rejected a fresh NCHMF call using development route geometry because the request would send that geometry to the public provider. Any repeat with that route requires explicit authorization for the disclosure.

Trip type comes from the published itinerary. The remaining conditions stay `UNKNOWN` unless there is authoritative Trip-specific evidence. Route difficulty, generic activity waypoints, proximity to water, representative event points, and previous forecast snapshots cannot establish those conditions.

### Isolated HTTP verification

A single Trip passed through the real Host draft and itinerary endpoints and the Admin approval endpoint against a disposable PostgreSQL/PostGIS database. Approval created a durable `PENDING` job. With incomplete guidance and controlled `PARTIAL` provider responses, it became `BLOCKED` with `GUIDANCE_COVERAGE_INCOMPLETE`, `GUIDANCE_TOPIC_MISSING`, and `HAZARD_FEED_UNAVAILABLE`. The worker wrote no artifact.

An isolated published chunk set with a text-only grant and seven fixture procedures, plus controlled current provider responses, let the automatic reader generate v1. The unassigned Porter received HTTP 404. The assigned Porter downloaded the six-entry ZIP over HTTP. The complete ZIP and each payload matched its SHA-256. All seven manifest entries referenced the expected document version and chunk set. A checkpoint safety instruction change invoked the CTMS-119 impact pipeline, generated v2, and preserved the exact v1 bytes. HTTP device activation, departure confirmation, and Porter start locked v2 for the ongoing Trip.

The regression suites cover knowledge publication and rights, Route Safety, offline generation and access, and Trip review. The broader lifecycle suite has an upstream assertion mismatch in `trips.lifecycle.integration-spec.ts`: it expects a booking to stay confirmed after Trip completion, while the repository on `origin/develop` already completes confirmed bookings on Trip end.

### Migration and deployment checks

- Both the configured development database and the fresh test database record `AddBookingMemberInvitations1799100000000` and `PublishedOfflineKnowledge1799100000000`, `ReconcileOfflineKnowledgeSchema1799100000001`, both `RecoverOfflinePackageHazardSources1799200000000` and `ReviewPublishedSourceRights1799200000000`, and `AllowOfflineSourceTextRights1799300000000`. The continuation preserves the migration history by full class name.
- The main Compose stack mounts private package storage at `/var/lib/ctms/offline-packages`. API processes that write and serve packages need access to the same durable private storage. Local execution uses `OFFLINE_PACKAGE_STORAGE_ROOT`, and the package worker uses `OFFLINE_PACKAGE_WORKER_ENABLED`.
- Porter-confirmed departure checks the applicable required version. The scheduled fallback checks it only when the API receives `OFFLINE_PACKAGE_DEPARTURE_GATE_ENABLED=true`. The production deployment script uses the base and production Compose files. The development override currently contains the only Compose mapping for this flag, so enforce it explicitly in production if the scheduled fallback must apply the gate.
- Provider availability depends on the existing `ROUTE_SAFETY_LIVE_ENABLED`, `ROUTE_SAFETY_VNDMS_ENABLED`, and provider endpoint and timeout settings. Source approval can use recorded verification or the existing approved host and SHA-256 configuration. An offline-text grant still requires recorded rights and evidence.
- No production data or deployment settings were changed.

**Readiness** · GO for isolated development verification. NO-GO for READY on the configured development corpus or for production rollout until the source, provider, and scheduled-departure gaps are resolved.

## Previous development audit, 2026-12-01

Verified on 2026-12-01 against the configured development database `localhost:5432/ctms`, mounted by `ctms-postgres` on `ctms_postgres_clean_20261127-084600`. The active Offline Packages Nest module, real worker, published guidance evaluator, and live Route Safety services were used. The database has three published documents, 212 chunks in their active READY sets, 14 routes, 13 checkpoints, **zero Trips**, zero bookings, zero Trip waypoints, zero package jobs and zero package artifacts.

## Operational execution

| Step | Database or runtime result |
| --- | --- |
| Existing publication and ingestion | Three current versions are PUBLISHED. All three publication pointers resolve to READY. Checksums, version IDs and chunk counts agree. Each quality report is PASSED, complete, and has no issues. Two unrelated historical sets are NEEDS_REVIEW. |
| Automatic knowledge selection | The production evaluator returned zero guidance units. All published versions fail source configuration and redistribution eligibility. The normalized heading scan recognizes the lost-person topic in one document. |
| Trip publication and worker | The `offline_package_on_publication` trigger exists. The production worker's `processOne()` returned `false` with an empty real queue. There is no existing Trip or authorized booking to publish or use for the rest of the workflow. |
| Source collection | Real Route Safety calls ran against the existing Hải Vân Quan route. Those route-level checks do not constitute per-Trip snapshots. |
| ZIP, download, verification, activation | No operational ZIP was generated. The development database has no READY metadata or participant for a download. ZIP contents, SHA-256 and activation are unverified on operational data. |

### Blocked jobs and remediation

The query over `offline_package_jobs` for `BLOCKED`, `FAILED` and `RETRYABLE_FAILED` returned zero rows. There are no Trip IDs, package job IDs or stored blocker codes to enumerate. The following are prerequisite findings, rather than observed job outcomes.

| Prerequisite | Evidence | Remediation |
| --- | --- | --- |
| Existing eligible Trip and participant | Zero Trips, bookings and Trip waypoints. Fourteen existing route rows. | Use an actual eligible Trip, publish it in the normal workflow, and use an eligible participant associated with that Trip. |
| Published-source eligibility | All three exact versions have `rightsReviewStatus=NOT_REVIEWED`, `internalRagUseAllowed=false`, and `offlineRedistributionAllowed=false`. No license or permission evidence is stored. None match the current configured SHA-256 allowlist and no approved hosts are configured. | Record actual source permission and authorization through the existing document workflow, or publish an explicitly redistributable source. |
| Guidance coverage | Zero usable units. Baseline gaps below would raise `GUIDANCE_COVERAGE_INCOMPLETE` if evaluated for an otherwise valid Trip. | Supply missing eligible procedures, preserve boundaries and warnings, and verify applicability to Vietnam before packaging location-specific instructions. |
| VNDMS mandatory feed | `PARTIAL` with no expiry or affected-area geometry. The current feed cannot supply valid route-wide evidence. An otherwise eligible Trip using this result would remain blocked with `HAZARD_FEED_UNAVAILABLE`. | Use verified complete provider evidence for the applicable scope, including its validity contract. |

## Published corpus and coverage

| Source | Exact version ID | Active chunk set ID | READY chunks |
| --- | --- | --- | --- |
| NPS · Trip planning guide | `2b909337-b96c-4c7b-8f5c-1162fcf06920` | `bd6b039d-4b16-4e2b-bb46-ec5748c2b825` | 100 |
| HSE · Hướng dẫn sơ cứu cơ bản | `b8706cb0-31ce-496d-bf54-20bd1abd0c43` | `c251bde7-8382-4152-8ac2-92016f661a77` | 20 |
| VNRC · Phòng ngừa thảm họa | `15a29f38-4783-4377-a745-908204a55c9d` | `c92791a3-d88d-4399-90b0-6ba888dcc5de` | 92 |

All versions are version 1. The rights and configured-source failures apply to every row with corpus evidence. Heading classification is a separate check. Corpus phrases were searched across the 212 active chunks and relevant matches were checked in their headings, surrounding text, chunk indices and source page metadata. “No procedure found” means none was identified in this active corpus audit. [NPS Trip Planning Guide](https://www.nps.gov/subjects/healthandsafety/upload/Trip-Planning-Guide-Package-508c.pdf), [HSE leaflet INDG347](https://www.hse.gov.uk/pubns/indg347.pdf), [VNRC household disaster training](https://dmc.gov.vn/uploads/thu%20vien%20tai%20lieu/Ref16%20Disaster%20preparedness%20training%20for%20households%20%28VNRC%29%20VN.pdf).

| Policy topic | Trigger | Evidence and specific gap | Eligible coverage |
| --- | --- | --- | --- |
| emergency_response | Baseline | NPS chunks 39 and 83–97, PDF pp. 4 and 9–12, include an outdoor emergency plan. HSE chunks 2–10 form a workplace emergency sequence. The titles and flattened heading paths do not yield a standalone locally applicable procedure. NPS uses US emergency calling. | Missing |
| basic_first_aid | Baseline | HSE chunks 1–13, pp. 1–4, and VNRC chunk 68, p. 28, contain first-aid guidance. HSE is a workplace leaflet with separately headed branches. VNRC uses an abbreviated heading for its general steps. The current taxonomy does not produce an eligible general unit from these structures. | Missing |
| bleeding_and_wounds | Baseline | HSE 11, p. 3, and VNRC 70–81 include bleeding and wound procedures. Existing headings identify subtopics, while VNRC's conditions and warnings span separately headed chunks. No complete mapped unit. | Missing |
| musculoskeletal_injury | Baseline | HSE 12, p. 3, and VNRC 81–90, pp. 34–38, include fracture or sprain material. HSE has a brief response for suspected fractures or spinal injuries. VNRC separates several injury procedures. Current grouping and classification do not establish a complete unit for the combined topic. | Missing |
| hydration_and_exhaustion | Baseline | NPS 13 and 47 ask about drinking-water availability. No procedure for recognizing or responding to dehydration and exhaustion was identified. | Missing |
| lost_person_response | Baseline | NPS 90–93, p. 11, has a recognizable heading and steps. Extraction retains them as separate top-level headings, so the current classifier selects only the introductory chunk and cannot establish complete coverage. The emergency number is US-specific. | Missing |
| severe_weather_safety | Baseline | NPS 14 and 44 give planning prompts. VNRC 7–10, 31–33 and 61 include storm context and household preparation or rescue. No complete section applicable to an exposed trekking route was identified. | Missing |
| overnight_survival | Overnight Trip | NPS 71 discusses planning, and 93 gives emergency shelter advice while waiting for rescue. Neither was identified as an overnight trekking procedure. | Missing |
| fall_and_trauma | Confirmed exposure | NPS 95–97 and HSE 12 discuss injuries and suspected fractures. No standalone fall-exposure and trauma procedure was found. | Missing |
| water_crossing_safety | Confirmed crossing | NPS 17 asks about currents and underwater hazards. No water-crossing procedure was found. | Missing |
| drowning_response | Confirmed water activity | No drowning-specific response was found. General emergency and first-aid sections are not adequate evidence for this topic. | Missing |
| heat_illness | Confirmed high-temperature exposure | NPS 44, p. 5, mentions high temperatures in a forecast checklist. No heat-illness response procedure was found. | Missing |
| cold_exposure | Confirmed cold exposure | NPS 17 asks about water temperature and 93 includes general shelter advice. No cold-exposure response procedure was found. | Missing |
| altitude_illness | Confirmed altitude exposure | No altitude-illness procedure was found. | Missing |
| animal_bites_and_stings | Confirmed exposure or eligible hazard | NPS 57, p. 6, advises avoiding wildlife contact. No bite or sting response procedure was found. | Missing |
| landslide_safety | Eligible landslide | VNRC 9 and 13 mention landslides among disaster impacts. No route-applicable landslide response procedure was identified. | Missing |
| flash_flood_safety | Eligible flash flood | VNRC 15, p. 9, describes the hazard. Descriptive material does not establish a usable emergency procedure. | Missing |
| flood_safety | Eligible flood | VNRC 11–16 describe flooding. Chunks 31–33 give household preparation guidance. No complete trekking-route flood procedure was identified. | Missing |
| wildfire_safety | Eligible wildfire | NPS 93 mentions smoke to signal rescuers. No wildfire procedure was found. | Missing |
| lightning_safety | Eligible lightning | NPS 44 mentions lightning in the forecast checklist. No lightning-safety procedure was found. | Missing |
| falling_rock_safety | Eligible falling-rock hazard | No falling-rock procedure was found. | Missing |

## Trip condition evidence

Policy now distinguishes the required published Trip type from additional guidance triggers. An unconfirmed optional condition stays `UNKNOWN`. A confirmed condition still requires its topic. Mandatory baseline and authoritative hazard coverage remain in effect.

| Condition | Business purpose | Existing data and evidence resolution | Policy |
| --- | --- | --- | --- |
| `overnight` | Include overnight guidance when the itinerary includes a night. | `trips.trip_type` supplies the authoritative `day_trip` or `overnight` value. `trips.duration_nights` and `trip_waypoints.type` describe the itinerary. Resolver confirms the selected type and marks only the other explicit type inapplicable. An unrecognized type remains UNKNOWN. | Trip type evidence mandatory. Topic mandatory for overnight. |
| `steep_terrain_or_fall_exposure` | Include fall guidance for actual exposure. | `trekking_routes.route_geom`, `difficulty` and `route_drawing`, checkpoint location and verified zone geometry provide context. General difficulty or map geometry does not confirm exposure. No current resolver or trusted classification field. | Trigger when confirmed. |
| `water_crossing` | Include water-crossing guidance when the itinerary traverses water. | Route geometry and nearby water can locate features. `trips.itinerary` and `trip_waypoints.type`/ `metadata` have no authoritative crossing designation in the package contract. Proximity does not prove crossing. | Trigger when confirmed. |
| `water_activity` | Require drowning-response coverage for a planned water activity. | `trip_waypoints.type=activity` and itinerary text are generic. No typed water-activity evidence in the package contract. | Trigger when confirmed. |
| `high_temperature_exposure` | Include heat guidance for relevant forecast exposure. | Existing fields include `trip_weather_forecasts.worst_reading`, `checked_at`, forecast horizon and `rule_version_id`. Versioned weather rules have `temp_high_yellow` and `temp_high_red`. No Trip forecast rows and no package resolver for trip-level exposure. Six historical route snapshots are not current Trip evidence. | Trigger when confirmed. |
| `cold_exposure` | Include cold-exposure guidance when relevant. | Same forecast and versioned weather-rule infrastructure with `temp_low_yellow` and `temp_low_red`. No suitable Trip forecast or resolver found. | Trigger when confirmed. |
| `altitude_exposure` | Require altitude guidance where appropriate. | Stored route geography is a 2D line. Route difficulty and drawing metadata are insufficient. No approved Trip exposure thresholds or packaged elevation evidence were found. | Trigger when confirmed. |
| `dangerous_animal_exposure` | Include bite/sting response for verified exposure. | `danger_zone_proposals.hazard_type`, `approved_snapshot`, and verification history support zone checks. General wildlife reports or text do not establish dangerous exposure. There are no proposals or verified zones in development. | Trigger when confirmed. |

## Hazard evidence

Live route verification used Hải Vân Quan, route `d8651bb2-ea89-454e-a766-dc69b61d6059`, extent 108.089014–108.096030 E and 16.128264–16.129909 N. The source rows below are observed calls outside a Trip job. After migration there were zero persisted package feed snapshots or refresh rows.

| Source | Actual check | Scope, verification and validity |
| --- | --- | --- |
| NCHMF | `LIVE` at 13:07:02 ICT on 2026-12-01. Data time 13:00, valid to 19:00 ICT. Zero candidates for this route. | Official provider warnings, matched by commune geometry for the inspected route. The connector supports `landslide` and `flash_flood`. This check establishes no matched alert for its scope and time. It does not certify route safety. |
| VNDMS | `PARTIAL` at 13:07:02 ICT. 1,277 parsed records, zero marked active. Latest parsed provider data time 07:04 ICT on 2026-11-30. | National current/prior-year event search, mapped as `disaster_event` or `landslide`. Event points are representative and no affected-area geometry or validity timestamp is supplied. The observed result cannot establish an absence of route hazards. |
| Admin-verified zones | Zero rows from the production `verified_zones` CTE. Four saved route zones, zero proposals, hotspot evidence or corrective decisions. | The existing CTE matches the published geometry, description, severity, radius and source decision. The four saved zones alone cannot supply verified hazards. There is no Trip against which to check intersections. |

A second VNDMS check at 13:07:58 ICT confirmed why collection is partial. The 2025
response had 792 rows and rejected 142. The 2026 response had 630 rows and rejected
three. Every rejected row was marked ended by the provider. Invalid or missing point
geometry affected 142 of the total 145 rejections. Accepted historical data does not
provide the validity window or route-coverage evidence required for generation.

## Changes and repeatable checks

- Applied `1799100000001-ReconcileOfflineKnowledgeSchema` and `1799200000000-RecoverOfflinePackageHazardSources` to development. The former restores the missing snapshot table and five capture triggers from the earlier recorded coverage-only shape. The latter enables refresh and impact handling. Existing migration history and document/rights rows were preserved.
- Required context is limited to authoritative Trip type. Optional triggers remain UNKNOWN without evidence. Procedure recognition supports actionable Docling list markers and the equivalent lost-person heading. Incomplete or geographically unsuitable material remains a corpus gap.
- PostgreSQL inspection used `docker exec -i ctms-postgres psql -X -U ctms -d ctms -v ON_ERROR_STOP=1 -P pager=off` with `BEGIN READ ONLY`. Main relations were `survival_document_versions`, `knowledge_chunk_publications`, `knowledge_chunk_sets`, `knowledge_chunks`, `trips`, `bookings`, and `offline_package_jobs`.
- From `services/api`, ran the local audit runner with `node test-results/operational-offline.cjs migrate`, `node test-results/operational-offline.cjs providers` and `node test-results/operational-offline.cjs vndms-detail`. The migration runner restricts its target to local PostgreSQL `ctms` and invokes just the two affected TypeORM migrations.
- Integration command from `services/api` used test PostgreSQL on port 55451 with `jest --config ./test/jest-integration.json --runInBand offline-packages.integration-spec.ts package-activation.integration-spec.ts offline-package-access.integration-spec.ts`. It passed 65 tests across three suites. The integration test recreates the legacy schema drift in an isolated schema and verifies the repair, provider recovery, and optional condition behavior.
- Focused unit command from `services/api` was `jest --runInBand --silent src/modules/offline-packages src/modules/route-safety src/modules/offline-package-download`. It passed 240 tests across 21 suites. The HTTP command was `jest --config ./test/jest-e2e.json --runInBand offline-packages.e2e-spec.ts offline-package-download.e2e-spec.ts`. It passed 39 tests across two suites.
- From the repository root, `services/api/node_modules/.bin/tsc.CMD --noEmit -p services/api/tsconfig.json`, targeted `biome check`, and `git diff --check` passed.
