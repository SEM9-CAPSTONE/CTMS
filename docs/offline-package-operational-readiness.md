# Offline Package operational readiness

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
