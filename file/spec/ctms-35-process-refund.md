# CTMS-035 — Process Refund

## 1. Overview

Story: CTMS-035

Epic: EPIC 5. Booking and Payment

Use Case: Process Refund

Priority: Must Have

Goal: Process an approved Booking refund exactly once while keeping charge, refund, Booking payment status, Held Funds and settlement accounting consistent.

Backlog story: As the System, I want to process eligible refunds so money is returned according to policy without duplicate or over-refund.

Acceptance Criteria:

| Source  | Criterion                                                                                     |
| ------- | --------------------------------------------------------------------------------------------- |
| PB AC-1 | Refund is created only from an eligible succeeded charge and approved refund obligation.      |
| PB AC-2 | Refund uses a `refund` payment transaction linked to its parent charge.                       |
| PB AC-3 | Refund transaction uses only the authoritative payment transaction statuses.                  |
| PB AC-4 | Cumulative succeeded/pending policy-approved refund must not exceed refundable charge amount. |
| PB AC-5 | Refund execution is idempotent and provider-reconcilable.                                     |
| PB AC-6 | Successful pre-settlement refund adjusts Held Funds/settlement base consistently.             |
| PB AC-7 | Pending/failed refund is not treated as succeeded.                                            |
| PB AC-8 | Refund modal auto-fills default linked bank account and allows selecting or adding accounts.  |
| PB AC-9 | Refund submission strictly verifies accountHolderName matches camper's registered fullName.   |

## 2. Scope

### In Scope

- Create refund transaction.
- Parent charge relationship.
- Refund amount validation.
- Review of Camper requests and confirmation of completed manual bank transfers.
- Idempotency.
- Reconciliation.
- Booking payment-state derivation.
- Held Funds/settlement interaction.

### Out of Scope

- Deciding cancellation eligibility; CTMS-034.
- Creating original charge; CTMS-032.
- Payout execution except accounting interaction required by refund rules.

## 3. Actors & Authorization

- System.
- Camper and Admin.
- Authorized administrative/recovery actor where explicitly permitted.

No client may directly mark a refund succeeded.

## 4. Preconditions & Dependencies

Dependencies:

- CTMS-032.
- CTMS-034.
- CTMS-038.

Required:

- Eligible parent charge exists.
- Refund amount is approved by policy.
- Refund has not already been fully applied.
- Camper profile has registered `fullName` for account name verification (BR-328).

## 5. Business Rules

| BR         | Rule                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| BR-096     | A Camper may request an ordinary refund for an eligible pre-departure cancellation or submit a complaint for completed participation within 24 hours of Trip completion. After settlement, a late request can be recorded only for Admin exception review under BR-322. Host/System cancellation obligations follow their own policy.                                                                             |
| BR-097     | A Camper refund requested before departure must be processed within 24 hours of refund_requested_at. An approved refund requires separate confirmation of the actual transfer. A pending or failed transfer does not restore Trip participation.                                                                                       |
| BR-098     | A refund must create a payment transaction with type = refund, parent_payment_id referencing the original successful charge, a unique idempotency_key, and status = pending/succeeded/failed. The combined amount of pending + succeeded refunds for the same obligation must not exceed the eligible paid amount. provider transaction_ref, when available, must be stored for callback reconciliation. |
| BR-099     | A complaint/refund request created within 24 hours after trips.completed_at must be treated as a blocking financial claim until resolved. States pending, reviewing, and approved-refund-pending must block settlement and payout. Settlement may resume only after the request is resolved and all succeeded refunds are reflected in the financial ledger. |
| BR-322 | After settlement or payout, a late Camper request is marked overdue and admitted only for exception review. Admin must record approval or rejection and give a reason for approving an overdue request. A refund or Host recovery must be linked to the approved request for the original Booking, and retries must enforce the same linkage and approval. Host reconciliation and confirmation of the completed Camper transfer are separate operations. Provider reversals and authorized corrections create traceable reconciliation entries. Preserve completed settlement and payout history. Approval may deduct the amount from the Host wallet when no payout has succeeded for the settlement and the wallet covers the amount. Otherwise, record a pending recovery for Admin follow-up. Audit the adjustment and any manual recovery. Do not create a negative wallet balance, automatically offset future payouts, or debit the Host bank account. |
| BR-313     | Every succeeded refund before settlement must reduce Held Funds and the settlement base. An approved refund still awaiting confirmed transfer or authoritative provider completion continues to block settlement. Pending and failed refunds are not treated as succeeded. |
| BR-320     | Ordinary Camper refunds must be handled before settlement within the defined request windows. A succeeded refund reduces Held Funds/the settlement base, and no payout may be created for the refunded amount. |
| BR-327     | User Bank Account Management: Users (both Camper and Host) can link, manage, and delete receiving bank accounts (`user_bank_accounts`), with one designated default account. When adding the first account, it automatically becomes the default. When deleting the default account, the next remaining account becomes the default. |
| BR-328     | Strict Account Holder Name Matching: The beneficiary bank account holder name (`accountHolderName`) MUST match the registered user's full name (`users.full_name`). The system performs accent-insensitive, uppercase normalized comparison (stripping Vietnamese NFD diacritics, mapping đ/Đ to d/D, collapsing whitespace). If the user has no registered full name or names mismatch, reject with HTTP 400. |
| BR-156     | All input must be validated for required fields, data type, format, length, enum membership, and cross-field relationships before processing. |
| BR-157     | The backend is the authoritative source for authorization, state, pricing, capacity, inventory, risk level, and transaction outcome. The client must not establish these values authoritatively. |
| BR-158     | Any business operation that changes multiple tables or records must execute within a transaction. If any step fails, the entire operation must roll back. |
| BR-159     | A failed operation must not leave data, state, reserved capacity, money, or inventory in a partially processed condition. |
| BR-160     | Operations that may be retried, including payments, refunds, callbacks, and synchronization, must support idempotency so the same request cannot be successfully applied more than once. |
| BR-161     | When concurrent requests modify the same resource, the system must use transactions, locking, optimistic/version control, or an equivalent mechanism to prevent lost updates and violations of business limits. |
| BR-162     | Every stateful resource must follow its defined state transitions and must not use values outside the database enum. |
| BR-163     | Before changing state, the system must validate the current state. A request based on stale state must be rejected with a business-conflict error. |
| BR-169     | Absolute timestamps must be stored as timestamptz. Pure calendar dates use date, and time-of-day values use time where defined by schema. APIs must transmit timezone/offset explicitly, and the UI must display values using the configured timezone. |
| BR-172     | Critical actions must be recorded in the audit log with actor, action, target, timestamp, and either before/after data or the reason for the change. |
| BR-173     | Audit logs must not contain passwords, OTPs, tokens, sensitive payment data, or unnecessary health data. |
| BR-175     | Notification/event side effects may be queued or emitted only after the primary business transaction commits successfully, preferably through an outbox/queue. Notification failure must not roll back the already-committed business result. |
| BR-185     | The UI must prevent duplicate submission while a request is in progress. Financial or resource-reservation actions may be presented as successful only after backend confirmation. |
| BR-186     | When the backend rejects a request because of a concurrent data change, the UI must preserve the user's entered data, explain the conflict, and allow the user to reload or retry. |
| BR-187     | Any request rejected for authorization failure or an unmet business precondition must terminate before any state-changing commit and must not create side effects such as data updates, capacity holds, charges/refunds, notifications, or false business audit records. |
| BR-201     | Every operational action must result in a success, pending, or failure state. When a conflict or connectivity failure occurs, the system must preserve user/local data in a recoverable state. |

## 6. State & Lifecycle

Refund transaction:

No refund
→ `pending`
→ `succeeded`

or:

`pending`
→ `failed`

There is no `payment.status = refunded`.

Booking payment status is derived from charge/refund results according to the authoritative financial model.

## 7. Business Flow

1. Camper initiates refund request (or approved obligation is created):
   - System retrieves Camper's linked bank accounts (`GET /profiles/me/bank-accounts`), automatically pre-selecting the default bank account and populating `bankName`, `accountNumber`, `accountHolderName`.
   - Camper can select any other linked bank account or add a new bank account.
2. Load Booking and parent succeeded charge.
3. Calculate remaining refundable amount against policy limits.
4. Validate requested refund and BR-328 strict name matching:
   - `accountHolderName` must match normalized `camper.fullName` (accent-insensitive, uppercase). If mismatched or `fullName` is missing, reject immediately with HTTP 400.
   - Create or reuse an idempotent request. For a post-settlement exception, record the late flag and use the review flow in CTMS-114.
5. Store beneficiary bank account details with the request and the associated transaction when one is created.
6. Admin reviews the Camper request and records approval or rejection before any transfer:
   - **Approved request**: Admin performs manual bank transfer to Camper's bank account, then confirms transfer on Admin portal with reference transaction code/bill and optional note.
   - **Rejection**: If refund claim is invalid, Admin rejects with clear reason.
7. After the transfer, Admin confirms it separately (`confirm`):
   - set refund transaction to `succeeded`;
   - record provider/transfer transaction reference;
   - update derived Booking financial state;
   - reduce applicable Held Funds/settlement base for a pre-settlement refund, or link the approved post-settlement adjustment under CTMS-114;
   - record audit log entry.
8. While review or transfer is pending:
   - show whether the request is awaiting review or awaiting transfer;
   - block incompatible settlement where required.
9. On Rejection / Failure (`reject`):
   - record failed status with rejection reason;
   - do not treat money as returned;
   - release settlement block if no other pending claims exist.
10. Reconcile retries/idempotency keys safely.

## 8. Data & Invariants

- User bank accounts stored in `user_bank_accounts` linked to `users(id)`.
- At most one bank account marked `isDefault = true` per user at any time.
- `accountHolderName` must strictly match normalized `user.fullName` (BR-328).
- Refund links to parent charge.
- Refund transaction status ∈ `{pending, succeeded, failed}`.
- Beneficiary bank details (bank name, account number, account holder name) stored in payment metadata.
- No `refunded` transaction status.
- Sum of applicable refunds ≤ refundable succeeded charge.
- Same refund cannot be applied twice.
- Pending refund is not succeeded refund.
- Failed refund is not succeeded refund.
- Refunded amount cannot remain in ordinary settlement base.

## 9. API / Integration Contract

- `GET /profiles/me/bank-accounts`: List current user's linked bank accounts.
- `POST /profiles/me/bank-accounts`: Add new bank account with name matching validation (BR-328).
- `DELETE /profiles/me/bank-accounts/:id`: Delete linked bank account (next account promoted to default if default deleted).
- `PATCH /profiles/me/bank-accounts/:id/default`: Set default bank account.
- `GET /bookings/:bookingId/refunds`: Get refund eligibility, policy windows, and refund history for a booking (Admin/Camper).
- `POST /bookings/:bookingId/refunds`: Submit refund request with bank details (`bankName`, `accountNumber`, `accountHolderName`, `reason`, `amount`) and name match validation (BR-328).
- `GET /admin/refunds`: Retrieve all refund requests with pagination and status filters (Admin only).
- `POST /admin/refunds/:obligationId/approve`: Record Admin approval; require a `note` explaining approval for an overdue request. For a settled Trip, the same transaction records the linked financial adjustment.
- `POST /admin/refunds/:obligationId/confirm`: Confirm manual transfer completed with `transactionRef` and optional `note` (Admin only).
- `POST /admin/refunds/:obligationId/reject`: Reject refund request with `rejectionReason` (Admin only).
- `GET /trips/:tripId/settlement-status`: Get settlement blocking status and Held Funds accounting for a Trip.

## 10. Error & Edge Cases

| Case                                           | Expected Behavior                                                 |
| ---------------------------------------------- | ----------------------------------------------------------------- |
| User missing full name                         | Reject bank addition / refund request; prompt to update profile   |
| Account holder name mismatch                   | Reject with 400 explaining name must match registered full name   |
| Adding duplicate bank account                  | Reject with 409 conflict                                          |
| Deleting active default bank                   | Next remaining account promoted to default                        |
| Parent charge not succeeded                    | Reject refund.                                                    |
| Requested refund exceeds remainder             | Reject.                                                           |
| Duplicate callback                             | Apply once.                                                       |
| Provider timeout                               | Keep/reconcile pending state; no false success.                   |
| Provider fails refund                          | Mark failed according to provider result.                         |
| Settlement tries while blocking refund pending | Enforce settlement rule.                                          |
| Concurrent refund requests exceed charge       | Concurrency protection prevents over-refund.                      |

## 11. Acceptance & Test Matrix

| Source              | Scenario                          | Expected Result                                       | Test Type             |
| ------------------- | --------------------------------- | ----------------------------------------------------- | --------------------- |
| PB AC-1             | Valid refund obligation           | Refund processing allowed                             | Integration           |
| PB AC-2, BR-098 | Approved refund transaction created | Refund references the original successful charge. | Integration |
| PB AC-3, BR-098 | Refund lifecycle | Only allowed transaction statuses are used. | State |
| PB AC-4, BR-098 | Over-refund attempted | Rejected. | Boundary |
| BR-096 | Completed-trip request after 24 hours | Reject an ordinary request. If already settled, accept it for exception review only. | Boundary |
| BR-097 | Approved refund from a pre-departure cancellation | Admin reviews before recording transfer confirmation; the processing deadline and the transfer status are tracked separately. | Integration |
| BR-099 | Ordinary complaint is under review or approved and awaiting transfer | Settlement and payout remain blocked. | Financial Integration |
| BR-322 | Confirmation attempted before approval | Request rejected; no transfer or financial adjustment is recorded. | Integration |
| PB AC-5, BR-160 | Callback retried                  | No duplicate refund                                   | Idempotency           |
| PB AC-6, BR-313 / BR-320 | Refund succeeds before settlement | Held Funds adjusted                                   | Financial Integration |
| PB AC-7, BR-313 | Refund pending                    | Not treated as settled/succeeded                      | Financial Integration |
| PB AC-8, BR-327     | Default bank pre-fill             | User's default bank pre-selected in refund modal      | UI / Integration      |
| PB AC-9, BR-328     | Name mismatch rejected            | HTTP 400 with message requiring match with fullName   | Validation / Unit     |
| BR-097 / BR-322 | Admin approves a request and transfer is still outstanding | Approval remains distinct from completion; success is recorded only after authoritative transfer confirmation. | Integration |

## 12. Open Decisions

Use CTMS-114 for late exceptions after settlement or payout, including their separate review, Host reconciliation and Camper transfer steps.
