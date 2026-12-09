# CTMS-057 — Receive Outdated Offline Package Warning

## CTMS-052 freshness clarification — 2026-11-06

BR-211 retains warnings for relevant Route/weather/knowledge changes, with impact evaluation owned by 119. Distinguish package integrity, package publication/outdated status and per-source freshness (`checkedAt`, original `validUntil`, unavailable/partial/stale). Ordinary weather collection or a changed checkedAt alone must not create unlimited versions. Matching SHA-256 does not mean a warning is current; an expired source can need a freshness warning without corrupting the artifact. Ongoing Trips keep their locked package and receive separate online alerts where supported. Shared schema 1 has no personal medical section; BR-206 still applies to other cached medical data. Acceptance: stale weather warns separately from byte corruption; offline client shows last known version/freshness without claiming current evidence; ongoing package is not hot-swapped.

## 1. Overview

Story: CTMS-057

Epic: EPIC 8. Offline Package

Use Case: Receive Outdated Offline Package Warning

Priority: Must Have

Goal: Clearly warn users when their downloaded safety package no longer matches the required authoritative source versions.

## 2. Scope

### In Scope

- Display package version.
- Display update time.
- Detect outdated package.
- Route version changes.
- Weather source changes.
- Survival-knowledge changes.
- Medical-consent invalidation.
- Pre-start package update policy.

### Out of Scope

- Package generation.
- Package download implementation.
- Hot-updating an ongoing Trip.

## 3. Actors & Authorization

- Camper.
- Porter.
- System.

## 4. Preconditions & Dependencies

A downloaded package exists.

## 5. Business Rules

| BR     | Rule                                                                                                                                                                                                                                                                                                                                                                                |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| BR-211 | The system must display the current package version and last update time and must warn when changes to Route, weather, or survival-knowledge source versions make the downloaded package outdated. A source check alone does not make package bytes outdated. Report source freshness separately and show an outdated-package warning when the authoritative applicable version changes. |
| BR-206 | When sharing_consent is withdrawn, the server must immediately terminate access to medical data. Any downloaded Offline Safety Package containing medical data must be marked invalid/outdated for the sensitive portion; at the next sync/connectivity opportunity, the client must purge or lock that medical data and must no longer treat the local copy as authorized for use. |

## 6. State & Lifecycle

Downloaded/current
→ authoritative source version changes
→ outdated.

V3 package policy:

- Trip not started: required new package must be downloaded, validated and activated before Start Trip where applicable.
- Trip already started: continue using package version activated at Start Trip; no safety-package hot update during ongoing Trip.

## 7. Business Flow

1. Client knows downloaded package version.
2. Obtain current required package/source version when connected.
3. Compare package context.
4. If unchanged, remain current.
5. If relevant source/version changed, mark/warn outdated.
6. Display package version and update time.
7. For not-started Trip, direct user through required update flow.
8. For ongoing Trip, preserve active package version.
9. If consent revoked, purge/lock sensitive medical section.

## 8. Data & Invariants

- Package version visible.
- Package update time visible.
- Outdated state not hidden.
- Ongoing Trip retains activated version.
- Not-started Trip cannot silently start with disallowed outdated version.
- Consent revocation overrides cached sensitive-data permission.

## 9. API / Integration Contract

The authenticated Camper preparation resource is
`GET|POST /trips/:tripId/offline-package-policy/camper-preparation`. A confirmed Camper
can acknowledge the notice only for their own Trip and applicable required or locked package context.
The server sets the confirmation timestamp and audits one confirmation per Camper, Trip, package
context and notice policy version. Postponement and closing the dialog do not record confirmation.
The acknowledgement records understanding of offline limitations and is independent of package
verification, activation and Porter readiness. The Trip screen highlights preparation within
24 hours of departure when opened. Participation remains available without a package.

CTMS-305 contract: `docs/features/CTMS-305-Package-Freshness-Contract.md`.

Integrity, publication/newer-version availability and authoritative source freshness
are independent axes. `newerAvailable` does not imply `replaceAllowed`. Server UTC
`checkedAt` becomes client `lastCheckedAt` offline; no new online claim is made.

The existing scheduled lifecycle is retained. With the opt-in departure feature
flag enabled and an explicit CTMS-119 package requirement, one assigned Porter's
confirmed installation must report the required active package/hash. The worker
checks and locks it atomically with the scheduled ongoing transition. This does not
require evidence from every member/device. Device verification is client-reported,
not server attestation. Legacy Trips without requirements retain their old behavior.
Freshness/source-expiry evaluation remains owned by CTMS-119 and is unknown until
that integration supplies evidence. Unknown required freshness fails closed.

## 10. Error & Edge Cases

| Case                                  | Expected                                                        |
| ------------------------------------- | --------------------------------------------------------------- |
| Route version changes before Trip     | Outdated warning/update required                                |
| Knowledge source changes              | Outdated according to package policy                            |
| Ongoing Trip gets new package release | Continue active package                                         |
| Consent revoked                       | Sensitive section invalid/purged/locked                         |
| Cannot check server while offline     | Show known local version; do not claim current without evidence |

## 11. Acceptance & Test Matrix

| Source | Valid path | Violation path | Test type |
| --- | --- | --- | --- |
| BR-211, BR-363 | Confirmed Camper sees an applicable optional reminder and can acknowledge once per requirement. | Dismissal, postponement, unchecked confirmation, stale requirement, outsider and cross-account requests. | Flutter, HTTP, PostgreSQL |
| BR-363, BR-172 | Assigned Porter confirms one eligible device and the worker locks that version at departure. | Camper acknowledgement or a stale package cannot satisfy the gate. | PostgreSQL, HTTP |

| Source | Scenario             | Expected                       |
| --- | -------------------- | ------------------------------ |
| BR-211 | Current package      | Current state                  |
| BR-211 | A material source change publishes a new applicable version       | Outdated warning               |
| BR-211 | Version displayed    | Correct local version          |
| BR-363 | Trip already started | No hot update                  |
| BR-363 / BR-365 | Trip not started     | Required update policy applied |
| BR-206 | Consent revoked      | Sensitive content unavailable  |

## 12. Open Decisions

No additional hot-update mechanism should be introduced in V3 unless PB/BR is explicitly changed.
