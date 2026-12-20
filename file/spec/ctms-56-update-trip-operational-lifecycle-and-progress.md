# CTMS-056 — Update Trip Operational Lifecycle and Progress

## 1. Overview

Story: CTMS-056

Epic: EPIC 4. Trip Management

Use Case: Update Trip Operational Lifecycle and Progress

Priority: Must Have

Goal: Let an assigned Porter confirm actual Trip departure and completion, and maintain authoritative checkpoint progress with offline checkpoint synchronization.

## 2. Scope

### In Scope

- Assigned Porter confirms Start Trip and End Trip on mobile.
- Database-controlled actual timestamps, actor attribution, atomic audit and idempotent transitions.
- Departure eligibility and required offline-package checks.
- Operational Trip progress.
- Checkpoint arrival confirmation.
- Member checkpoint visits.
- Arrival time.
- GPS metadata when available.
- Offline capture/synchronization.
- Duplicate prevention.

### Out of Scope

- Automatic checkpoint detection — CTMS-061.
- GPS breadcrumb generation.
- Trip creation/publishing.

## 3. Actors & Authorization

- Assigned Porter.
- System.
- Joined Trip members as subjects of checkpoint visits.

## 4. Preconditions & Dependencies

Trip exists.

Porter has valid Trip Assignment.

Checkpoint belongs to applicable Route/Trip context.

## 5. Business Rules

| BR         | Rule                                                                                                                                                                                                                                                                                                                       |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| BR-210     | A Porter may confirm checkpoint arrival only for a Trip where the Porter has a valid assignment and for a valid Checkpoint. The system must upsert checkpoint visits for joined members with arrival time and GPS metadata when available, support offline capture with later sync, and prevent duplicate arrival records. |
| BR-188     | Any change to a Business Rule, enum, state transition, or API contract must be reflected in the specification, test cases, and data documentation before the work is considered Done. |
| BR-189     | Every Business Rule must have at least one valid-path test and one violation-path test. Concurrency, idempotency, and transaction rules require integration or E2E coverage. |
| BR-497 | Only the assigned Porter may explicitly start or end a Trip. Start requires a published Trip and validated departure prerequisites, including the offline package when required. End requires an ongoing Trip. Each successful transition records the actual server timestamp and actor with the audit entry in the same transaction. Repeated requests must retain those values and must not duplicate audit entries. The schedule worker must not start or end an assigned Trip. |
| BR-498 | When a joined member's phone is lost, damaged, out of battery or unable to obtain a position during an ongoing Trip, the assigned Porter may record it after verifying the member in person. While the report is open, a checkpoint the Porter confirms for that member is stored as a confirmation on the member's behalf, linked to the report and audited. It never overwrites an existing arrival, and evidence later synchronized from the member's own phone is kept alongside it. The Host is notified once per report. |
| BR-499 | Ending a Trip requires the Porter to state an outcome for every registered or joined member: safe, left early (reason required), or absent (reason required, only for a member who never checked in). Ending is blocked while any member is unaccounted for or any SOS alert of the Trip is active or acknowledged. Unvisited checkpoints never block ending. The outcomes, the transition and the audit commit together. |
| BR-500 | When an injury or illness incident names a joined member who cannot continue, the assigned Porter may stop that member's journey while the group continues. From then on checkpoints do not apply to the member, who stays on the Trip with location tracking until the Porter hands them over to a named receiver (Host, medical, rescue or family) or records that they resumed. Handover sets the member to left. Ending the Trip is blocked while any member waits for rescue; an open incident alone does not block it. When the Porter hands the member over or records that they resumed, an open or investigating incident becomes resolved; these are the only cases where an incident changes status without the Host (BR-244). The Host is notified when the member resumed. No refund is created automatically. |
| BR-501 | During an ongoing Trip a joined Camper may ask to leave the group. They give a reason and a relative's phone number, and must accept every item of the current commitment. The request stores the accepted wording, its version and the server time, and can never be changed afterwards. The Camper stays in the group until the assigned Porter, having met them in person, approves; the Porter may decline with a reason, and the Camper may withdraw before the decision. Approval sets the member to left and notifies the Host once. A member who waits for rescue or has an open SOS alert cannot use this path, and nobody may act for a companion. Ending the Trip is blocked while a request is undecided. No refund is created automatically, and a member who left this way cannot review. |

## 6. State & Lifecycle

Assigned-Porter lifecycle: `published → ongoing → completed` through explicit Porter confirmation.
Unassigned/pending-reconfirmation Porters cannot operate a Trip. Draft, pending-approval,
rejected and cancelled Trips cannot start. Ending requires ongoing; a never-started Trip
cannot complete directly. Repeating a successful action returns current state without rewriting
timestamps or creating another audit. Starting a completed Trip is rejected.

The schedule worker retains its legacy path only for Trips without an assigned or
pending-reconfirmation Porter and without an actual start timestamp. It cannot start or
finish assigned Trips, including when the scheduled end has passed. Existing completed
Trips and historical timestamps are not backfilled or rewritten.

For checkpoint progress:

not visited
→ checkpoint arrival confirmed
→ checkpoint visit recorded.

Repeated confirmation does not create duplicate visit.

## 7. Business Flow

1. Assigned Porter selects Trip/checkpoint.
2. Validate Assignment.
3. Validate checkpoint.
4. Identify joined members.
5. Capture authoritative arrival time.
6. Include GPS metadata when available.
7. Upsert checkpoint visit for applicable members.
8. If offline, preserve operation for later synchronization.
9. Sync idempotently.
10. Update operational progress projection.

## 8. Data & Invariants

- Porter must be assigned.
- Checkpoint valid for Trip context.
- Only joined members receive applicable visit records.
- The first stored arrival of a member at a checkpoint is never rewritten.
- One logical arrival must not become duplicate visits.
- Offline sync preserves original event context.

## 9. API / Integration Contract

All endpoints require an authenticated, active Porter with a current `assigned` row.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/api/trips/:tripId/lifecycle` | Current status, planned/actual times, `canStart`, `canEnd`, `startBlockedReason`; private/no-store |
| POST | `/api/trips/:tripId/lifecycle/start` | Confirm departure; no client-supplied time or state |
| POST | `/api/trips/:tripId/lifecycle/end` | Confirm completion; body `members: [{memberId, outcome, reason?}]` (BR-499); no client-supplied time or state |
| GET | `/api/trips/:tripId/group-status` | Members, open phone reports, arrivals with their source, open SOS count; assigned Porter or owning Host |
| POST | `/api/trips/:tripId/device-losses` | Record an unusable phone; idempotent by client `id`; `verifiedInPerson: true` required (BR-498) |
| POST | `/api/trips/:tripId/device-losses/:lossId/recover` | Record that the phone works again |
| GET | `/api/trips/:tripId/early-leave` | Camper: commitment to accept, `blockedReason`, latest request (BR-501) |
| POST | `/api/trips/:tripId/early-leave` | Camper: `{id, reason, emergencyPhone, commitmentVersion, acceptedItems}`; idempotent by `id` |
| POST | `/api/trips/:tripId/early-leave/:requestId/withdraw` | Camper, before the decision |
| POST | `/api/trips/:tripId/early-leave/:requestId/approve` | Assigned Porter; `metInPerson: true` required |
| POST | `/api/trips/:tripId/early-leave/:requestId/decline` | Assigned Porter; `{reason}` required |

Start requires server time at/after `starts_at` and before `ends_at`, active Route,
no weather pause, and confirmed Booking participation at least `capacity_min`.
Pending-payment and pending-reconfirmation Bookings do not count. A required offline
package must pass the existing `PackageActivationService.assertDepartureReady` check
regardless of the schedule worker's feature flag; successful departure locks its version.
Blocked package diagnostics persist without a Trip state transition.

Writes lock the Trip, revalidate and lock the Assignment, retain the Route through commit,
then update status, actual timestamp and acting Porter together with `trip.started` or
`trip.ended` audit. Concurrent retries serialize. Package lock and lifecycle update roll
back together on failure. Planned `starts_at`/`ends_at` are retained.

Added nullable columns: `actual_started_at`, `actual_ended_at`, `started_by_id`, `ended_by_id`.
The database records actual times; legacy ongoing Trips may finish with unknown actual
start time. Finishing does not complete Bookings, settle revenue, initiate refunds or
change checkpoint visits; those keep their own authorized workflows.
The existing 24-hour complaint window and 72-hour settlement hold are measured from
`actual_ended_at` when available, retaining their legacy completion/schedule fallback
for historical Trips. Ending early or late never silently changes the window lengths.

Mobile: **Chuyến đi** combines assigned Trip selection, lifecycle actions, the map,
and member GPS/off-route details in one tab. Both `/porter/schedule` and `/porter/map`
redirect to `/porter/trips`, preserving the selected Trip query parameter. Tracking
uses the selected Trip's confirmed lifecycle and stops when that Trip ends.
The workspace presents separate
confirmation dialogs for departure/completion, Vietnamese reasons and existing SnackBar
feedback. Start/end require connectivity and are not queued offline. After timeout/failure,
the client reloads current state before retrying. Checkpoint offline capture remains in
the existing checkpoint flow.

## 10. Error & Edge Cases

| Case                  | Expected                                                                    |
| --------------------- | --------------------------------------------------------------------------- |
| Unassigned Porter     | Reject                                                                      |
| Invalid checkpoint    | Reject                                                                      |
| Repeated confirmation | Upsert/no duplicate                                                         |
| Offline               | Store for later sync                                                        |
| Same event resynced   | No duplicate                                                                |
| GPS unavailable       | Arrival may still use allowed non-GPS context; do not fabricate coordinates |

## 11. Acceptance & Test Matrix

| Source | Scenario                 | Expected        |
| --- | ------------------------ | --------------- |
| BR-210 | Assigned Porter confirms | Visits recorded |
| BR-210 | Unassigned Porter        | Rejected        |
| BR-210 | Duplicate confirmation   | No duplicate    |
| BR-210 | Joined members           | Correct visits  |
| BR-210 | Offline then reconnect   | Idempotent sync |

| Source | Lifecycle scenario | Expected result |
| --- | --- | --- |
| BR-497 | Assigned Porter starts a published Trip with valid prerequisites | Trip becomes ongoing; actual start and actor are recorded with the audit. |
| BR-497 | Assigned Porter ends an ongoing Trip | Trip becomes completed; actual end and actor are recorded with the audit. |
| BR-497 | Departure prerequisite fails or the caller is unassigned | Transition is rejected without any state or audit write. |
| BR-497 | A successful transition is retried | The stored timestamp and audit history are preserved. |
| BR-497 | Schedule worker runs for an assigned Trip | The worker leaves the Porter-controlled lifecycle unchanged. |

## 12. Open Decisions

No new Trip status enum is introduced. The explicit Porter transitions above amend the
former schedule-only behavior for assigned Trips. Offline lifecycle actions are outside
this implementation; offline checkpoint events retain their original context.

## 13. Implementation verification

- `test/trips.lifecycle.integration-spec.ts`: HTTP authorization, invalid states/times,
  route/weather/participation blocks, required-package retry, concurrent idempotency,
  transactional rollback, schedule-worker exclusion, and financial isolation.
- `test/trips.status-schedule.integration-spec.ts`: legacy schedule behavior remains valid.
- `apps/mobile/test/features/trip_operations/trip_operations_test.dart`: live schedule
  navigation, both confirmations, cancel, disabled departure, in-flight operation and errors.
- Main seed: `pnpm --filter @ctms/api seed:porter-lifecycle`; additive daily fixtures reuse
  primary accounts and preserve all already-operated Trip/Booking records.

## 14. Lost phone and final roll call (BR-498, BR-499)

Leader feedback after the first defence. Findings and the decision are in
[`docs/features/camper-lost-phone.md`](../../docs/features/camper-lost-phone.md) (Vietnamese).

### Implementation Record (API)

- Migration `1800200000000-AllowNoGpsDeviceReport` adds the reason `no_gps`: the Camper still has a working
  phone, so automatic detection is the only thing that fails.
- Migration `1799900000000-AddPorterLostDeviceHandling`: `trip_member_device_losses`,
  `trip_member_end_checks`, and `checkpoint_visits.confirmation_source` / `device_loss_id`.
- Confirming uses the existing checkpoint arrival and sync endpoints. The server decides the source:
  `porter_proxy` when a report covered the member at the arrival time, otherwise `porter_group`.
- `lifecycle/end` returns 409 `TRIP_MEMBERS_UNACCOUNTED` or `TRIP_SOS_OPEN`. Repeating it on a completed
  Trip still returns the current state. An older client without a roll call is blocked, so the API and the
  new mobile app must be released together.
- A report captured offline is accepted after the Trip ended only if it was made before the actual end.
- A missing location does not block a confirmation; it is recorded as missing.
- `absent` was added because a Trip may start with members who were never checked in; otherwise they
  would escape the roll call.
- A missing member is handled by the existing incident report and the Trip stays ongoing.

### Implementation Record (UI)

- Mobile Porter: group status card, phone report, on-behalf confirmation and final roll call in
  `apps/mobile/lib/features/group_status`. Reports and confirmations are stored on the phone first and
  sent in order; a saved action the server refuses is shown, not dropped silently. Ending needs signal
  and is refused while saved actions are still waiting.
- Web Porter: the checkpoint confirmation asks who is present and stays available for late arrivals.
- Web Host: the last-location card marks a member whose phone is unusable; new notification label.
- Fixed while verifying: `CheckpointArrivalParamDto` was imported as a type, so the built API rejected
  every checkpoint confirmation with 422. Member and checkpoint ids now accept any UUID version.

### Test Evidence

- Mobile: `test/features/group_status/`, `test/features/trip_operations/`, `test/features/porter/`.
- Web: `CheckpointProgressCard.test.tsx`, `MemberLastLocationsCard.test.tsx`.
- `test/trips.lost-phone.integration-spec.ts` covers the valid and violation paths of both rules,
  concurrency, idempotency, access and late synchronization.

| Source | Scenario | Expected result |
| --- | --- | --- |
| BR-498 | Porter reports a phone, then confirms a checkpoint | Stored as on behalf, linked to the report, audited. |
| BR-498 | Confirmation without a report, or after recovery | Ordinary group confirmation. |
| BR-498 | Unassigned Porter, no in-person check, member not on the Trip | Rejected, nothing stored. |
| BR-499 | Every member accounted for, no checkpoint visited | Trip ends. |
| BR-499 | Member missing from the roll call, or SOS open | 409, Trip stays ongoing, nothing stored. |

## 15. Injured member (BR-500)

Findings and the decision are in [`docs/features/injured-camper.md`](../../docs/features/injured-camper.md)
(Vietnamese).

### Implementation Record (API)

- Migration `1800000000000-AddMemberJourneyStops`: `trip_member_journey_stops`, `trip_incidents.member_id`.
- `POST /api/trips/:tripId/incidents` accepts an optional `memberId`; incident responses return
  `memberId` and `memberName`.
- `POST /api/trips/:tripId/journey-stops` `{id, incidentId, stoppedAt?, capturedOffline?}`, then
  `POST .../journey-stops/:stopId/handover` `{receiverType, receiverName, note?, handedOverAt?}` or
  `POST .../journey-stops/:stopId/resume`. Assigned Porter only; repeats keep the original result.
- `GET /api/trips/:tripId/group-status` returns `journeyStop` per member and includes members who left.
- `lifecycle/end` returns 409 `TRIP_MEMBER_AWAITING_RESCUE`.
- A waiting member is excluded from behind-schedule warnings (CTMS-63), and a member who left no
  longer blocks Booking completion (CTMS-38).
- A member who was handed over may review the Trip, Host and Porter after the Trip ends (CTMS-92,
  CTMS-93), and those ratings count towards reputation. Other members who left still cannot.

### Implementation Record (UI)

- Mobile Porter: injury report, journey stop, handover and resume in
  `apps/mobile/lib/features/group_status`. The report and the stop are queued in that order, so a stop
  never reaches the server before its incident. Resume needs signal.
- Web Host: the rescue page shows Porter reports and SOS alerts in one list. `GET /api/host/sos-alerts`
  returns both, told apart by `source` (`sos` or `porter_report`), so filters, search and paging cover
  both. A report is `active` until the Host handles its incident (`acknowledged`) and `closed` only when
  the Porter hands the member over or records that they resumed. Its location is the Porter's when
  reporting, else the Porter's latest synchronized position. The stored records stay separate: a report
  is not an SOS alert. Its incident is read-only on the Trip's incident tab. A new report sends the Host a `rescue.requested` real-time event.
- The report form on the group card names the member; the existing general incident form is unchanged.
- Web: rescue state on the Host's last-location card, the member's name on the incident, a new
  notification label; the Porter's checkpoint picker leaves out a member whose journey has stopped.

### Test Evidence

- Mobile `test/features/group_status/`; web `CheckpointProgressCard.test.tsx`,
  `MemberLastLocationsCard.test.tsx`.
- `test/trips.injured-camper.integration-spec.ts`.

| Source | Scenario | Expected result |
| --- | --- | --- |
| BR-500 | Stop, group reaches the next checkpoint, handover, end | Member not recorded at that checkpoint; Trip ends. |
| BR-500 | Resume after a stop | Checkpoints apply again. |
| BR-500 | Incident without a member, wrong caller, Trip not ongoing | Rejected, nothing stored. |
| BR-500 | Handed-over member reviews after the Trip ends; a member who merely left tries to | Accepted and counted; the other is rejected. |
| BR-500 | End while a member waits for rescue | 409, Trip stays ongoing. |

## 16. Camper leaves early (BR-501)

The feature and the decisions are in [`docs/features/camper-early-leave.md`](../../docs/features/camper-early-leave.md)
(Vietnamese).

### Implementation Record (API)

- Migration `1800700000000-AddEarlyLeaveRequests`: `trip_early_leave_requests`. A trigger rejects any
  change to the commitment, and any change after the decision.
- The wording lives in `services/api/src/modules/trips/early-leave-commitment.ts`; change its version
  whenever the wording changes. A request made with an older version returns 409.
- `GET /api/trips/:tripId/group-status` returns `earlyLeave` per member (undecided or approved) to the
  assigned Porter and the owning Host. The audit entry omits the phone number and the reason.
- `lifecycle/end` returns 409 `TRIP_EARLY_LEAVE_PENDING`.
- A handover (BR-500) settles the member's place, so an undecided request no longer blocks ending.

### Implementation Record (UI)

- Mobile Camper: `apps/mobile/lib/features/early_leave`, a card on the Trip's overview tab while the
  Trip is ongoing, and a form that sends only when every commitment is accepted. Needs signal; a retry
  keeps the same request id. The card follows the Porter's decision every 20 seconds.
- Mobile Porter: approve (in-person check) or decline (reason) on the group card; the roll call is
  blocked while a request is undecided. Both need signal.
- Web Host: `EarlyLeaveCard` on the roster tab, also after the Trip ends, and a notification label.

### Test Evidence

- `test/trips.early-leave.integration-spec.ts`; mobile `test/features/early_leave/`; web
  `EarlyLeaveCard.test.tsx`.

| Source | Scenario | Expected result |
| --- | --- | --- |
| BR-501 | Ask, Porter approves, group continues, end | Member left; not recorded at later checkpoints; Trip ends. |
| BR-501 | Commitment incomplete or outdated, invalid phone, blank reason | Rejected, nothing stored. |
| BR-501 | Sent twice, approved twice at once | One request, one decision, one Host notification. |
| BR-501 | Porter declines, or Camper withdraws | Member stays and may ask again. |
| BR-501 | Waiting for rescue, open SOS, not checked in, Trip not ongoing | Rejected. |
| BR-501 | Change a stored commitment or decision | Rejected by the database. |
| BR-501 | End while a request is undecided | 409, Trip stays ongoing. |
