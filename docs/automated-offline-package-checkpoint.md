# Automated Offline Package implementation checkpoint

Updated 2026-12-01. The automated generation flow loads the system-managed coverage policy.
Production READY still depends on actual source and Trip evidence.

## Implemented

- CTMS-050/051/220 publication is the authorization boundary for knowledge content.
  The production reader uses the active READY publication under the caller's database snapshot.
  It checks integrity, version, checksum, locale, chunk continuity and offline rights.
- The repository defines `offline-coverage-v1`, with seven baseline topics, eight condition
  triggers and seven hazard triggers. No database approval row or topic-to-document mapping is
  used. Schema 1 carries the configuration version and SHA-256. Legacy artifacts and their
  approval metadata remain readable.
- The classifier uses exact normalized Vietnamese or English section headings and structural
  evidence of a complete ordered procedure. It retains all chunks in the recognized section
  with warnings, conditions, and source references. Ambiguous, context-dependent and
  nonprocedural sections are excluded. The coverage matrix separates missing topics from
  eligible source sections.
- The worker processes publication and CTMS-119 impact work. Final source revalidation fences
  writes. Material selection identity avoids duplicate versions from unrelated content, fresh
  feed collection times and storage identifiers.
- Migration 1799100000000 remains unchanged. Additive migration 1799200000000 stores a durable
  route refresh schedule and adds recovery and verified-zone impact events. The worker checks
  one due published route per tick and throttles refreshes per route to 15 minutes. This
  cadence does not change provider validity or generation attempt limits. A recovered feed
  schedules a new CTMS-119 job even after an earlier job exhausts its attempts.
- Package integrity and source freshness remain separate. Revocation blocks new activation
  where required and preserves historical bytes. The departure lock still holds the
  applicable version for an underway Trip.

## Remaining production dependencies

- Published Trip type is the mandatory condition evidence. Other conditions trigger their
  corresponding guidance when confirmed and remain UNKNOWN without authoritative evidence.
  A nearby stream or elevation figure cannot resolve those conditions on its own.
- NCHMF retains its forecast validity when available. The current adapter's empty NCHMF
  response has no provider data time or expiry. VNDMS supplies ongoing/resolved events and
  representative points, with no authoritative expiry or affected-area geometry in its event
  search adapter. Unavailable, partial or invalid mandatory evidence blocks generation.
- A route-intersecting Admin-verified danger zone without package validity still blocks
  generation. Changes and withdrawals of verification evidence now trigger re-evaluation.
- Each baseline topic needs an eligible full procedure in the published corpus. The
  repository policy loads regardless of corpus coverage. No production database corpus or
  live provider publish-to-READY run was verified here.

Official provider references: [NCHMF warning map](https://luquetsatlo.nchmf.gov.vn/) and
[VNDMS monitoring map](https://vndms.gov.vn/).

## Coverage matrix

See [the operational development audit](offline-package-operational-readiness.md) for observed
published versions, exact coverage gaps, and provider responses.

The rows below are the policy requirements to check against a published corpus. Production
coverage is unverified in this workspace. A matching document, exact version, active chunk
set, and page references are therefore left open. The runtime coverage matrix records those
details for eligible matches and marks uncovered required topics as `MISSING`.

| Required topic | Condition or hazard | Matching source | Completeness / rights | Coverage |
| --- | --- | --- | --- | --- |
| emergency_response | Baseline | — | Unverified | MISSING |
| basic_first_aid | Baseline | — | Unverified | MISSING |
| bleeding_and_wounds | Baseline | — | Unverified | MISSING |
| musculoskeletal_injury | Baseline | — | Unverified | MISSING |
| hydration_and_exhaustion | Baseline | — | Unverified | MISSING |
| lost_person_response | Baseline | — | Unverified | MISSING |
| severe_weather_safety | Baseline | — | Unverified | MISSING |
| overnight_survival | Confirmed overnight activity | — | Unverified | MISSING |
| fall_and_trauma | Confirmed steep terrain or fall exposure | — | Unverified | MISSING |
| water_crossing_safety | Confirmed water crossing | — | Unverified | MISSING |
| drowning_response | Confirmed water activity | — | Unverified | MISSING |
| heat_illness | Confirmed high-temperature exposure | — | Unverified | MISSING |
| cold_exposure | Confirmed cold exposure | — | Unverified | MISSING |
| altitude_illness | Confirmed altitude-related exposure | — | Unverified | MISSING |
| animal_bites_and_stings | Confirmed dangerous animal exposure or eligible dangerous animal hazard | — | Unverified | MISSING |
| landslide_safety | Eligible landslide | — | Unverified | MISSING |
| flash_flood_safety | Eligible flash flood | — | Unverified | MISSING |
| flood_safety | Eligible flood | — | Unverified | MISSING |
| wildfire_safety | Eligible wildfire | — | Unverified | MISSING |
| lightning_safety | Eligible lightning | — | Unverified | MISSING |
| falling_rock_safety | Eligible falling rock | — | Unverified | MISSING |

## Validation

TypeScript and targeted Biome checks passed. Jest passed 333 unit and regression tests,
65 PostgreSQL/PostGIS integration tests, and 39 HTTP end-to-end tests. The recovery
migration was exercised in the isolated PostgreSQL test schema.

The PostgreSQL test resolves the real Nest module and its configured policy with an empty
legacy approval table. It verifies automatic procedure selection, missing-coverage and
provider blockers, withdrawal, immutable historical bytes, and a new job after authority
recovers beyond an earlier attempt budget. Provider recovery is controlled at the test
boundary. The HTTP suites use controlled payload/storage inputs.

Commands from services/api:

```powershell
.\node_modules\.bin\jest.CMD --runInBand --silent src/modules/offline-packages src/modules/route-safety src/modules/knowledge-chunks src/modules/offline-package-download
$env:TEST_DATABASE_URL='postgresql://ctms:ctms@127.0.0.1:55451/ctms_test'
.\node_modules\.bin\jest.CMD --config ./test/jest-integration.json --runInBand offline-packages.integration-spec.ts package-activation.integration-spec.ts offline-package-access.integration-spec.ts
.\node_modules\.bin\jest.CMD --config ./test/jest-e2e.json --runInBand offline-packages.e2e-spec.ts offline-package-download.e2e-spec.ts
```

From repository root:

```powershell
docker compose -f docker-compose.test.yml up -d --wait postgres
.\services\api\node_modules\.bin\tsc.CMD --noEmit -p services/api/tsconfig.json
```

## Story mappings verified from repository filenames

- CTMS-050 Manage Survival Documents
- CTMS-051 Split Documents into Knowledge Chunks
- CTMS-052 Create Offline Package for Each Trip
- CTMS-053 Download Offline Package Before Departure
- CTMS-054 Verify Offline Package Integrity
- CTMS-055 View Route Checkpoints and Survival Guides Offline
- CTMS-119 Publish New Offline Safety Package Version after Safety Update
- CTMS-220 Document Version Editor
