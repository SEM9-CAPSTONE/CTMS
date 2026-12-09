# CTMS-031 — View Booking Details

## 1. Overview

Story: CTMS-031

Epic: EPIC 5. Booking and Payment

Use Case: View Booking Details

Priority: Must Have

Goal: Allow an authorized Camper or Host to view the Booking information required for the Booking workflow without exposing unrelated personal, medical, payment, or internal data.

Backlog story: As an authorized user, I want to view Booking details so I can understand the Booking, Trip, participant, payment, and applicable service information.

Acceptance Criteria:

| Source  | Criterion                                                                                                       |
| ------- | --------------------------------------------------------------------------------------------------------------- |
| PB AC-1 | An authorized Camper can view the details of their Booking.                                                     |
| PB AC-2 | An authorized Host can view Booking information required to operate their Trip.                                 |
| PB AC-3 | Booking Detail reflects authoritative Booking, Trip, member, payment and applicable add-on/equipment state.     |
| PB AC-4 | Sensitive or unrelated data must not be exposed beyond the actor's permitted scope.                             |
| PB AC-5 | Route/geometry or operational data referenced by the Booking is exposed only according to its visibility rules. |

## 2. Scope

### In Scope

- View the official Booking code or meaningful Booking details when no official code is available.
- View related Trip information.
- View Booking status.
- View payment status.
- View participant/member information permitted to the actor.
- View applicable add-ons/equipment.
- Apply actor-specific projection and data minimization.

### Out of Scope

- Editing Booking.
- Payment execution.
- Cancellation/refund.
- Member check-in.
- Direct access to unrelated Route/private data.

## 3. Actors & Authorization

- Camper: may view their own Booking.
- Host: may view Booking data required for a Trip they are authorized to operate.
- System: authoritative authorization and projection.

Backend must evaluate role, ownership and Trip/Booking business relationship.

## 4. Preconditions & Dependencies

Dependency:

- CTMS-029.

Preconditions:

- Booking exists.
- Actor is authenticated where required.
- Actor has ownership or an approved business relationship to the Booking/Trip.

## 5. Business Rules

| BR     | Rule                                                                                                                                                                                                                                               |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| BR-082 | For an authorized Camper or Host, Booking Detail shows the official Booking code when available. If there is no official code, identify the Booking using relevant details such as the Trip, booking date and schedule. Display only authorized member details, amount and surcharges, equipment reservations, payment status and Booking status. Keep internal identifiers out of user-visible labels. |
| BR-190 | Camper public discovery is Trip-centered. Public Route List and Route Detail do not expose raw Route geometry, checkpoint administration or hazard-management data. Authorized operational consumers may receive only the Route, checkpoint or hazard data required for their Trip scope, including a verified offline package or a valid Porter assignment. |
| BR-044 | Trip membership is represented by bookings + booking_members. The system must not introduce a separate Trip Member entity as a second source of truth. |
| BR-154 | Access control must be enforced by the backend using role, ownership, and business scope. Hiding or disabling functionality in the UI is not a substitute for backend authorization. |
| BR-155 | A user may view or modify only data they own unless the user's role and business relationship explicitly authorize access to another user's data. |
| BR-167 | Personal and health data must be returned only as the minimum fields necessary for the business purpose and only to authorized actors. |
| BR-182 | List-returning APIs must support pagination and enforce a maximum page size. Filtering and sorting are allowed only on documented fields. |
| BR-188 | Any change to a Business Rule, enum, state transition, or API contract must be reflected in the specification, test cases, and data documentation before the work is considered Done. |
| BR-189 | Every Business Rule must have at least one valid-path test and one violation-path test. Concurrency, idempotency, and transaction rules require integration or E2E coverage. |

## 6. State & Lifecycle

Read-only story.

Booking lifecycle is not mutated by viewing details.

Any state displayed must come from current authoritative Booking/payment/member state.

## 7. Business Flow

1. Actor requests Booking Detail.
2. Backend authenticates actor where required.
3. Backend loads Booking.
4. Backend evaluates ownership/Trip relationship.
5. Backend determines actor-specific projection.
6. Backend loads permitted related Trip/member/payment/add-on/equipment data.
7. Sensitive/unrelated fields are removed.
8. Booking Detail is returned.

## 8. Data & Invariants

- Booking status comes from authoritative Booking.
- Payment status is not inferred from client state.
- Camper cannot view another Camper's Booking without an approved relationship.
- Host receives only data required to operate the Trip.
- Raw payment credentials/provider secrets are never returned.
- Health information follows separate medical-consent authorization.
- Internal Route geometry is not automatically exposed.

## 9. API / Integration Contract

TBD — Technical Design.

## 10. Error & Edge Cases

| Case                                     | Expected Behavior                      |
| ---------------------------------------- | -------------------------------------- |
| Booking missing                          | 404/not-found semantics.               |
| Unrelated Camper                         | Do not expose Booking.                 |
| Unrelated Host                           | Do not expose Booking.                 |
| Booking changed since client loaded page | Return current authoritative state.    |
| Sensitive field not required by actor    | Omit it.                               |
| Related Route data is internal           | Do not expose internal representation. |

## 11. Acceptance & Test Matrix

| Source          | Scenario                               | Expected Result                       | Test Type     |
| --------------- | -------------------------------------- | ------------------------------------- | ------------- |
| PB AC-1, BR-082 | Camper opens own Booking               | Permitted detail returned             | E2E           |
| PB AC-2, BR-082 | Host opens Booking for own Trip        | Operational detail returned           | Authorization |
| PB AC-3         | Booking/payment state changes          | Current authoritative state displayed | Integration   |
| PB AC-4, BR-155 | Sensitive unrelated data exists        | Data omitted                          | Security      |
| PB AC-4, BR-167 | Medical data not authorized            | Not exposed                           | Security      |
| PB AC-5, BR-190 | Booking references internal Route data | Visibility policy applied             | Security      |
| BR-082 | Booking has no official display code | Show Trip, booking date and other authorized details without exposing a raw identifier. | UI / Integration |
| BR-044 | Booking details show Trip participation | The member data is read from the Booking membership records and preserves authorized member state. | Integration |

## 12. Open Decisions

Exact actor-specific Booking Detail DTO belongs to Technical Design/Data Dictionary.
