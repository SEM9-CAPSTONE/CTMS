# CTMS-049 — Report Incident During Trip

## CTMS-052 dependency amendment — 2026-11-06

BR-150 / BR-151 / BR-197 / BR-200 and current reporting permissions remain unchanged. Extending reports to Camper or another person at the scene requires a separately approved task and RBAC change. 052 grants no reporting permission. Receiving/resolving a report does not verify it for offline hazard use; the proposed Host verification and source-promotion tasks in [upstream contracts](ctms-52-upstream-safety-contracts.md) own that path. Acceptance: existing authorized reporting still succeeds; an unassigned/unauthorized actor remains rejected; a resolved report without an explicit Host decision is excluded from 052.

## 1. Overview

Story: CTMS-049

Epic: EPIC 7. Porter Management

Use Case: Report Incident During Trip

Priority: Must Have

Goal: Allow an authorized Porter to report an operational incident for an assigned Trip with traceable time/location/severity information.

Acceptance Criteria:

| Source  | Criterion                                                                                                  |
| ------- | ---------------------------------------------------------------------------------------------------------- |
| PB AC-1 | Porter can report an incident only for an assigned Trip within applicable operational scope.               |
| PB AC-2 | Incident records required type/description/severity and authoritative context.                             |
| PB AC-3 | Location/time information is stored according to available authoritative device/server context.            |
| PB AC-4 | Incident is traceable and available to authorized Host operational handling.                               |
| PB AC-5 | Offline submission, where supported, preserves original event identity/time and syncs without duplication. |

## 2. Scope

### In Scope

- Incident creation.
- Trip relationship.
- Severity/type.
- Description.
- Location/time context.
- Offline-safe event identity where applicable.
- Host visibility.

### Out of Scope

- SOS itself.
- Host incident-management workflow; CTMS-086.
- Medical diagnosis.

## 3. Actors & Authorization

- Porter assigned to Trip.
- System.
- Host as downstream authorized viewer/handler.

## 4. Preconditions & Dependencies

Dependency:

- CTMS-048.

Porter has valid applicable Trip Assignment.

## 5. Business Rules

| BR     | Rule                                                                                                                                                                                                                |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| BR-150 | Only an authorized Porter assigned to the Trip may report an incident. A report must identify the Trip and include a valid category, severity, non-empty description and original event time. When GPS is available, record its fix and capture time and distinguish stale fixes. When GPS is unavailable, record the location as unavailable without inventing coordinates. |
| BR-151 | An incident captured offline must be stored durably on the originating device with a stable client-generated identifier. When connectivity returns and the app is running, retry through the incident endpoint until the report is acknowledged or reaches a terminal failure. Use the same identifier when retrying. |
| BR-197 | Incident and safety events created offline must preserve their original event time, location, client-generated identifier, and local sync state. Once connectivity returns, they must be synchronized idempotently. |
| BR-200 | Media attached to operational or safety records is optional. When present, it must comply with media type, size, and upload-verification rules. A media failure must not invalidate the parent business record. |

## 6. State & Lifecycle

No incident
→ report
→ incident created/open according to authoritative incident state.

Further handling belongs to CTMS-086.

## 7. Business Flow

1. Porter selects assigned Trip.
2. Backend/client validates assignment context.
3. Porter enters incident information.
4. Capture the original event time. Record the device fix when available, or explicitly mark the location unavailable.
5. If online, submit.
6. If offline-supported, store stable local event for later sync.
7. Backend verifies Trip/Porter relationship.
8. Persist incident.
9. Notify/expose to authorized Host.
10. Duplicate sync is ignored/reconciled.

## 8. Data & Invariants

- Incident belongs to valid Trip.
- Reporter must have applicable assignment.
- Original event time preserved.
- Stale/offline location is identified appropriately.
- Stable event identity prevents duplicate sync.
- Incident does not become SOS unless explicit SOS rule says so.

## 9. API / Integration Contract

Submit or reconcile the report through `POST /trips/:tripId/incidents`. Reuse the client-generated incident ID on retries. See the [incident delivery contract](../../docs/features/ctms-49-trip-incidents.md).

## 10. Error & Edge Cases

| Case                                    | Expected Behavior                           |
| --------------------------------------- | ------------------------------------------- |
| Porter not assigned                     | Reject.                                     |
| Trip no longer operationally applicable | Apply authoritative policy.                 |
| Location unavailable                    | Do not fabricate coordinates.               |
| Offline incident sync repeated          | One authoritative incident.                 |
| Network fails after local capture       | Preserve event for supported sync workflow. |

## 11. Acceptance & Test Matrix

| Source | Scenario                    | Expected Result      | Test Type   |
| ------ | --------------------------- | -------------------- | ----------- |
| BR-150 | Assigned Porter reports     | Incident accepted    | E2E         |
| BR-150 | Unassigned Porter           | Rejected             | Security    |
| BR-150 | Required incident data      | Persisted            | Integration |
| BR-150 / BR-197 | Offline/stale location      | Correctly identified | Safety      |
| BR-151 / BR-197 | Same offline event resynced | No duplicate         | Idempotency |
| BR-150 | No GPS fix is available | Incident persists with location recorded as unavailable. | Integration |
| BR-200 | Optional photo upload fails | Incident remains recorded; media delivery can be retried separately. | Integration |

## 12. Open Decisions

Exact incident type/severity enums must follow the authoritative incident Data Dictionary.


## Route Safety v2 read integration

CTMS-010 may surface these existing records through Route Safety Analysis. The current actor, ownership, write validation, audit and authoritative lifecycle in this story remain unchanged. See `docs/business-rules/route-safety-v2.md` BR-407 and BR-409. No duplicate safety observation or additional reporting permission is created.
