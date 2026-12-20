# CTMS-009 — Store Important Health Information

## 1. Overview

Story: CTMS-009

Epic: EPIC 1. Authentication

Use Case: Store Important Health Information

Priority: Should Have

Goal: Allow a Camper to store important health information while restricting access to authorized, consented Trip relationships.

Backlog story:
As a Camper, I want to store important health information so an authorized Host or Porter can support me when needed.

Acceptance Criteria:

| Source  | Criterion                                                                                                               |
| ------- | ----------------------------------------------------------------------------------------------------------------------- |
| PB AC-1 | Camper can store important health information under the applicable validation rules.                                    |
| PB AC-2 | Invalid or unauthorized operations do not produce a false successful outcome.                                           |
| PB AC-3 | Only an authorized Host or Porter of a related Trip may view applicable health information, subject to sharing consent. |
| PB AC-4 | Revoking sharing consent terminates server access and invalidates affected offline medical data.                        |

## 2. Scope

### In Scope

- Store/update Camper medical profile information.
- Store sharing-consent state.
- Authorize health-data access.
- Require authorized Trip relationship.
- Minimize returned health information.
- React to consent revocation.
- Invalidate sensitive medical data in offline packages.

### Out of Scope

- General personal-profile data.
- Medical diagnosis or clinical decision-making.
- Defining additional medical fields not present in approved data design.
- General Trip assignment workflows.

## 3. Actors & Authorization

Primary owner: Camper.

Potential readers:

- Host.
- Porter.

Host/Porter access requires both:

1. Valid Camper sharing consent.
2. Authorized relationship to the relevant Trip.

Backend authorization is required on every request.

## 4. Preconditions & Dependencies

Dependencies: CTMS-007.

For Camper update:

- Authenticated Camper owns the target medical profile.

For Host/Porter read:

- Actor is authenticated.
- Actor has an authorized related Trip.
- Camper sharing consent permits access.

## 5. Business Rules

| BR     | Rule                                                                                                                                                                                                                                                                                                                                                                                |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| BR-025 | Host or Porter access to user_medical_profiles is allowed only when the user has granted consent and the actor has an authorized business relationship with the relevant Trip. The backend must enforce this authorization on every request. |
| BR-026 | A user may update their medical profile or withdraw sharing_consent at any time. Once consent is withdrawn, all subsequent Host or Porter access requests must be denied immediately. |
| BR-168 | Health-data access must depend on both consent and the relevant Trip relationship. Once consent is withdrawn, access must end immediately. |
| BR-154 | Access control must be enforced by the backend using role, ownership, and business scope. Hiding or disabling functionality in the UI is not a substitute for backend authorization. |
| BR-155 | A user may view or modify only data they own unless the user's role and business relationship explicitly authorize access to another user's data. |
| BR-167 | Personal and health data must be returned only as the minimum fields necessary for the business purpose and only to authorized actors. |
| BR-173 | Audit logs must not contain passwords, OTPs, tokens, sensitive payment data, or unnecessary health data. |
| BR-188 | Any change to a Business Rule, enum, state transition, or API contract must be reflected in the specification, test cases, and data documentation before the work is considered Done. |
| BR-189 | Every Business Rule must have at least one valid-path test and one violation-path test. Concurrency, idempotency, and transaction rules require integration or E2E coverage. |
| BR-206 | When sharing_consent is withdrawn, the server must immediately terminate access to medical data. Any downloaded Offline Safety Package containing medical data must be marked invalid/outdated for the sensitive portion; at the next sync/connectivity opportunity, the client must purge or lock that medical data and must no longer treat the local copy as authorized for use. |

## 6. State & Lifecycle

Medical profile:

No profile / existing profile
→ Camper update
→ stored authoritative profile.

Consent:

Consent granted
→ eligible related Host/Porter may receive minimum-necessary health data.

Consent revoked
→ server access denied immediately
→ affected offline sensitive data marked invalid/outdated
→ purge/lock at next sync/connection.

## 7. Business Flow

1. Camper submits supported health information and sharing-consent state.
2. System validates Camper ownership.
3. System persists supported medical information.
4. Host/Porter later requests applicable medical data.
5. Backend validates role.
6. Backend validates related Trip relationship.
7. Backend validates current Camper sharing consent.
8. System returns only minimum-necessary health information.
9. If Camper revokes consent, server access ends immediately.
10. Affected offline medical data is marked invalid/outdated for purge or lock on next sync/connection.

## 8. Data & Invariants

- Camper owns their medical profile.
- Consent alone does not authorize unrelated Host/Porter access.
- Trip relationship alone does not override absent/revoked consent.
- Health-data responses must be minimized.
- Audit logs must not contain unnecessary medical payloads.
- Revoked consent immediately blocks server-side health-data access.

## 9. API / Integration Contract

All endpoints require `JwtAuthGuard` + `RolesGuard` with an `ACTIVE` account and return `Cache-Control: no-store`.

- `GET /api/camper/health-profile` (`CAMPER`): Returns the authenticated Camper's full `HealthProfileResponseDto` (creates default with `isConsentGranted = false` on first read).
- `PUT /api/camper/health-profile?version=N` (`CAMPER`): Updates the authenticated Camper's profile with strict optimistic locking (`clientVersion === profile.version`, otherwise `409 Conflict`). Writes metadata-only `audit_logs` (`health_profile.updated`) with no raw medical fields.
- `POST /api/camper/health-profile/consent/grant` & `POST /api/camper/health-profile/consent/revoke` (`CAMPER`): Toggles `isConsentGranted`, increments `version`, and writes metadata-only `audit_logs`.
- `GET /api/camper/health-profile/:userId?tripId=<uuid>` (`CAMPER`, `HOST`, `PORTER` — **`ADMIN` explicitly denied with `403`**):
  - Validates `:userId` and optional `tripId` via `ParseUUIDPipe` (`400 Bad Request` on malformed UUID).
  - When `callerId === userId`: returns full `HealthProfileResponseDto`.
  - When `callerId !== userId`:
    1. Checks `HOST` or `PORTER` role **before** querying profile existence (prevents existence oracle; returns `403 Forbidden`).
    2. Requires profile to exist and `isConsentGranted === true` (otherwise `403 Forbidden`, never `404`).
    3. Requires an active Trip relationship: `trip.status IN ('published', 'ongoing')` (matching `tripId` if provided), `booking.status IN ('confirmed', 'pending_reconfirmation')`, Camper as booking owner or companion with `member_status IN ('registered', 'joined')`, and caller either `trip.host_id = callerId` (`HOST`) or `trip_porters.porter_id = callerId AND trip_porters.status = 'assigned'` (`PORTER`; supports multi-role `HOST` + `PORTER` accounts).
    4. Returns minimized `SharedHealthProfileResponseDto` (`camperId`, `camperName`, `bloodType`, `physicalFitnessLevel`, `dietaryRestrictions`, `emergencyNotes`, `allergies`, `medicalConditions`, minimized `emergencyContacts` with `name`/`relationship`/`phone` and **no `email`**, `consent.isConsentGranted`, `consent.activeTripScope`, `updatedAt`). Omits `activityProfile`, `accountStatus`, `version`, `consent.grantedAt`, `consent.revokedAt`.
    5. Records metadata-only `audit_logs` entry `health_profile.viewed` (`tripId`, `viewerRole`) with zero raw medical payload.

## 10. Error & Edge Cases

| Case                                                          | Expected Behavior                                                               |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Unrelated Host requests Camper health data                    | Deny (`403 Forbidden`).                                                         |
| Unrelated or unassigned Porter requests data                  | Deny (`403 Forbidden`).                                                         |
| Admin or another Camper requests Camper health data           | Deny (`403 Forbidden`) before querying profile existence.                       |
| Completed/cancelled/draft Trip or cancelled/expired Booking   | Deny (`403 Forbidden`).                                                         |
| Companion member marked `removed`, `no_show`, or `left`       | Deny (`403 Forbidden`).                                                         |
| Malformed non-UUID `:userId` or `tripId`                      | Reject with `400 Bad Request`.                                                  |
| Related Host/Porter but consent absent                        | Deny (`403 Forbidden`).                                                         |
| Consent revoked immediately before read                       | Deny according to current authoritative consent (`403 Forbidden`).              |
| Audit event generated (`updated`, `consent_*`, `viewed`)      | Record metadata only (`version`, counts, `updatedFields`, `tripId`); mask legacy raw fields on read. |
| Offline package or local client cache after consent revocation / logout | Offline Safety Package excludes medical data; Mobile fail-closed store purges on revoke and Riverpod auth-scoped controllers clear on logout/account switch. |

## 11. Acceptance & Test Matrix

| Source           | Scenario                             | Expected Result                                   | Test Type   |
| ---------------- | ------------------------------------ | ------------------------------------------------- | ----------- |
| PB AC-1          | Camper stores supported medical data | Persisted with strict optimistic lock (`===`).    | Unit / Integration |
| PB AC-3 / BR-025 | Related Host or assigned Porter + active Trip/Booking + consent | Authorized minimized `SharedHealthProfileResponseDto` + `health_profile.viewed` audit. | Unit / HTTP / Integration |
| BR-025           | Unrelated Host/Porter, unassigned Porter, completed Trip, cancelled Booking | Access denied (`403`).                            | Security    |
| BR-025 / BR-154  | Admin or another Camper calls API or opens Web/Mobile profile route | Denied (`403` API, blocked at UI route/view guard without API call). | Security    |
| BR-167           | Host/Porter reads shared profile     | `activityProfile`, `accountStatus`, `version`, consent timestamps, contact `email` omitted. | Security    |
| BR-173           | Inspect `audit_logs` & `GET /api/audit-logs` | No raw medical or emergency-contact values persisted or exposed. | Security    |
| PB AC-4, BR-026 / BR-206 | Revoke consent or switch Mobile account | Server access stops immediately; Mobile offline store purges and account state isolates. | Unit / E2E  |

## 12. Open Decisions

BR-026 and BR-168 in the current Business Rules source contain malformed/generated wording and do not define sufficiently precise additional behavior.

They should be corrected in the Business Rules source before additional requirements are derived from them.
