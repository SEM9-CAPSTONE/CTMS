# CTMS-014 — Mark Hazard Areas and Shelters

## 1. Overview

Story: CTMS-014

Epic: EPIC 2. Trekking Route and Checkpoint Management

Use Case: Mark Hazard Areas and Shelters

Priority: Must Have

Goal: Allow authorized safety information to be attached to a Route for operational and offline use.

Backlog story:
As a Host, I want to mark hazard areas and shelters so trekkers can identify important safety locations.

Acceptance Criteria:

| Source  | Criterion                                                                      |
| ------- | ------------------------------------------------------------------------------ |
| PB AC-1 | Authorized Host can define Route safety features.                              |
| PB AC-2 | Hazard geometry and required safety metadata are validated.                    |
| PB AC-3 | Safety features belong to the correct Route.                                   |
| PB AC-4 | Changes affecting offline safety data can make existing package data outdated. |

## 2. Scope

### In Scope

- Mark hazard areas.
- Mark shelter/safety locations.
- Associate safety features with Route.
- Validate hazard geometry.
- Support severity/description metadata explicitly referenced by source.
- Feed authoritative safety data to offline-package workflows.

### Out of Scope

- Offline package generation.
- Safety-hotspot AI analysis.
- Route creation.

## 3. Actors & Authorization

Primary actor: Host.

Source also references Admin in safety-data context; exact Admin mutation permission must follow approved authorization policy.

## 4. Preconditions & Dependencies

Dependency: CTMS-010.

Route must exist and actor must have authorized scope.

## 6. State & Lifecycle

Route safety data
→ create/update safety feature
→ new authoritative Route safety state.

If already included in an offline package:

Old package safety snapshot
→ Route safety data changes
→ package may become outdated under package-version rules.

## 7. Business Flow

1. Host selects Route.
2. Host marks hazard/shelter safety feature.
3. Backend authorizes actor against Route.
4. Backend validates geometry and supported metadata.
5. Safety feature is persisted.
6. Downstream offline/versioning workflow receives authoritative change as applicable.

## 8. Data & Invariants

Source-supported concepts include:

- Hazard area
- Route
- Polygon
- Description
- Severity
- Shelter
- Water
- Overnight
- Checkpoint

Exact schema remains authoritative in Data Dictionary.

## 9. API / Integration Contract

TBD — Technical Design.

## 10. Error & Edge Cases

| Case                                                | Expected Behavior                                                                       |
| --------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Unrelated Host                                      | Reject.                                                                                 |
| Invalid Polygon                                     | Reject.                                                                                 |
| Route missing                                       | Reject.                                                                                 |
| Invalid severity enum                               | Reject according to authoritative enum.                                                 |
| Safety data changed after offline package generated | Package/version workflow must recognize stale data according to approved package rules. |

## 11. Acceptance & Test Matrix

| Source | Scenario                           | Expected Result                                                     | Test Type   |
| ------ | ---------------------------------- | ------------------------------------------------------------------- | ----------- |
| UC acceptance | Authorized safety feature creation | Persisted.                                                          | E2E         |
| UC acceptance | Invalid hazard Polygon             | Rejected.                                                           | Boundary    |
| UC acceptance | Missing required metadata          | Rejected.                                                           | Boundary    |
| UC acceptance | Change packaged safety data        | Offline version/staleness behavior triggered as defined downstream. | Integration |

## 12. Open Decisions


Exact distinction between hazard, shelter, water, overnight and checkpoint records must follow the Data Dictionary rather than be inferred here.


## Route Safety v2 read integration

CTMS-010 may surface these existing records through Route Safety Analysis. The current actor, ownership, write validation, audit and authoritative lifecycle in this story remain unchanged. See `docs/business-rules/route-safety-v2.md`. No duplicate safety observation or additional reporting permission is created.

2026-11-16 Route Safety amendment: CTMS-010 can read nearby saved zones across the requesting Host's own Routes while drawing new geometry or editing an owned Route. The read retains origin name and UNVERIFIED status, excludes other Hosts' private zones, and does not copy records or loosen the CTMS-014 write boundary. Shared external evidence keeps its separate source/verification contract.

Later 2026-11-16 amendment: hazards published by an applied Admin correction under CTMS-118, based on current CTMS-117 confirmation, automatically appear on shared web route maps by viewport, even without a Route/Trip or drawn line. They carry ADMIN_VERIFIED / VERIFIED and appear across Host boundaries without exposing private route or review data. Unpublished records retain the own-Host proximity rule above. Marker/details clicks do not edit geometry; duplicate published/persisted features render once. This read changes neither CTMS-014 writes nor mobile/offline package eligibility. See docs/business-rules/route-safety-v2.md.

Subsequent user-confirmed UI amendment: map Point circles use a 5 m display radius while the recorded radius, approval snapshot and spatial analysis remain unchanged. Polygon boundaries retain their geometry. Marker/area clicks open the shared application Modal outside the map in both native and fallback modes, replacing in-map popups and panels. The modal shows full details and labels recorded radius separately from map decoration; it does not change geometry or stored data.
