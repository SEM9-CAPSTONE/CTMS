# CTMS-013 — Approve Trekking Route

## 1. Overview

Story: CTMS-013

Epic: EPIC 2. Trekking Route and Checkpoint Management

Use Case: Approve Trekking Route

Priority: Must Have

Goal: Allow Admin to review a submitted Trekking Route and produce an authoritative approval or rejection outcome.

Backlog story:
As an Admin, I want to approve trekking routes so only reviewed routes can support downstream Trip publication.

Acceptance Criteria:

| Source  | Criterion                                                                                          |
| ------- | -------------------------------------------------------------------------------------------------- |
| PB AC-1 | Admin can review a Route in the applicable approval state.                                         |
| PB AC-2 | Approval validates geometry, difficulty and mandatory Route data. Checkpoints and hazard areas do not block approval by their absence. |
| PB AC-3 | An Admin may approve a pending Route or return it to draft with a reason.                            |
| PB AC-4 | Approval/rejection is audited and downstream Trip binding uses approved Route data.                |

## 2. Scope

### In Scope

- Admin Route review.
- Validate Route approval state.
- Validate Route geometry, difficulty, and other required Route data.
- Approve Route.
- Return the Route to draft with a reason when changes are required.
- Audit decision.

### Out of Scope

- Route creation.
- Checkpoint creation.
- Hazard editing.
- Trip publication itself.

## 3. Actors & Authorization

Primary actor: Admin.

Only an authorized Admin may perform Route approval/rejection.

## 4. Preconditions & Dependencies

Dependencies:

- CTMS-006
- CTMS-010
- CTMS-011

Route must exist and be in an approval-eligible state.

## 5. Business Rules

| BR     | Rule                                                                                                                                                                                                                                                                                                                                                                                   |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| BR-030 | An Admin may approve a Route only when its status is pending_approval and the Route geometry, difficulty, and other mandatory Route data are valid. The presence or ordering of Checkpoints and hazard areas is not an approval prerequisite. Approval transitions the Route to active. A request for changes returns the Route to draft and records the reason. |
| BR-032 | The rejected Route status must not be used. Only state transitions defined by the route_status enum are permitted. |
| BR-033 | When a Trip is submitted or published, it must be bound to the exact approved Route version used for approval. Later Route changes must create a new version or equivalent immutable snapshot and must not silently alter the geometry, checkpoints, or hazards of an already-published Trip. A Trip that needs the new Route version must follow the material-change/reapproval flow. |
| BR-154 | Access control must be enforced by the backend using role, ownership, and business scope. Hiding or disabling functionality in the UI is not a substitute for backend authorization. |
| BR-162 | Every stateful resource must follow its defined state transitions and must not use values outside the database enum. |
| BR-163 | Before changing state, the system must validate the current state. A request based on stale state must be rejected with a business-conflict error. |
| BR-172 | Critical actions must be recorded in the audit log with actor, action, target, timestamp, and either before/after data or the reason for the change. |
| BR-173 | Audit logs must not contain passwords, OTPs, tokens, sensitive payment data, or unnecessary health data. |
| BR-175 | Notification/event side effects may be queued or emitted only after the primary business transaction commits successfully, preferably through an outbox/queue. Notification failure must not roll back the already-committed business result. |
| BR-188 | Any change to a Business Rule, enum, state transition, or API contract must be reflected in the specification, test cases, and data documentation before the work is considered Done. |
| BR-189 | Every Business Rule must have at least one valid-path test and one violation-path test. Concurrency, idempotency, and transaction rules require integration or E2E coverage. |

## 6. State & Lifecycle

Conceptual lifecycle supported by source:

Route submitted / `pending_approval`
→ Admin review
→ approved

or

Route submitted / `pending_approval`
→ Admin review
→ draft (changes requested)

Exact enum values follow authoritative `route_status`.

## 7. Business Flow

1. Admin opens pending Route.
2. Backend verifies Admin authorization.
3. Backend loads current Route version/state.
4. Route geometry, difficulty, and other mandatory Route data are validated.
5. Admin approves or requests changes with a reason.
6. Backend validates current persisted state.
7. State transition commits atomically.
8. Audit record captures decision.
9. Post-commit event may notify relevant actor.

## 8. Data & Invariants

- Only approval-eligible Route can be reviewed.
- Stale Admin decision cannot overwrite newer Route state.
- Approved status must correspond to the reviewed Route version.
- Downstream Trip cannot treat an unapproved Route as approved.

## 9. API / Integration Contract

TBD — Technical Design.

## 10. Error & Edge Cases

| Case                                             | Expected Behavior                                                |
| ------------------------------------------------ | ---------------------------------------------------------------- |
| Non-Admin approval                               | Reject.                                                          |
| Route not pending approval                       | Conflict/reject.                                                 |
| Required Route safety/configuration data missing | Approval blocked.                                                |
| Two Admins decide concurrently                   | First authoritative transition wins; stale transition conflicts. |
| Route changed during review                      | Stale approval must not silently approve unreviewed version.     |

## 11. Acceptance & Test Matrix

| Source | Scenario                                 | Expected Result           | Test Type   |
| ------ | ---------------------------------------- | ------------------------- | ----------- |
| BR-030 | Complete pending Route approved by Admin | Approved.                 | E2E         |
| BR-030 / BR-032 | Admin requests changes to a pending Route | Route returns to draft with the reason recorded. | E2E |
| BR-154 | Host attempts approval                   | Rejected.                 | Security    |
| BR-163 | Concurrent Admin decisions               | Stale decision conflicts. | Concurrency |
| BR-172 | Approval/rejection                       | Audit record exists.      | Integration |

## 12. Open Decisions


Exact mandatory approval checklist and exact `route_status` values must come from the authoritative data/rule source.

## Route eligibility amendment — 2026-12-16

Review the saved geometry and current server-side eligibility, evidence, terrain, hazards and applicable access restrictions. Admin approval is a CTMS lifecycle decision, not legal authorization. Applicable authoritative restrictions cannot be overridden by approval; concurrent restriction changes must be enforced transactionally and return HTTP 409 for prohibited operations. Missing evidence is not permission; advisory findings alone do not replace the existing approval policy. Retain existing user-report/danger-zone review. See [CTMS-010](ctms-10-create-trekking-route-on-map.md) and [technical report](../../docs/automated-hazard-route-planning-feasibility.md).
