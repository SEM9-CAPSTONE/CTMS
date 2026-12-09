# CTMS-114 — Reconcile Financial Exceptions after Settlement or Payout

## 1. Overview

Story: CTMS-114

Epic: EPIC 5. Booking and Payment

Use Case: Reconcile Financial Exceptions after Settlement or Payout

Priority: Must Have

Goal: Correct financial obligations arising after settlement or payout without rewriting historical financial records or creating duplicate refunds/adjustments.

Backlog story: As an authorized financial operator/system, I want to reconcile financial exceptions after settlement or payout so later refunds and adjustments remain financially traceable.

Acceptance Criteria:

| Source  | Criterion                                                                                          |
| ------- | -------------------------------------------------------------------------------------------------- |
| PB AC-1 | Post-settlement/payout exception does not rewrite historical settlement/payout records.            |
| PB AC-2 | Required correction is represented through authoritative refund/adjustment/reconciliation records. |
| PB AC-3 | Adjustment is traceable to original Booking/Trip/settlement/payout obligation.                     |
| PB AC-4 | Retry is idempotent.                                                                               |
| PB AC-5 | Same obligation must not create duplicate refund/adjustment.                                       |
| PB AC-6 | Reconciliation actions are auditable.                                                              |

## 2. Scope

### In Scope

- Post-settlement refund exception.
- Post-payout exception.
- Financial adjustment.
- Reconciliation.
- Traceability.

### Out of Scope

- Rewriting completed settlement history.
- Rewriting succeeded payout history.

## 3. Actors & Authorization

- Authorized financial/Admin actor.
- System reconciliation process.

## 4. Preconditions & Dependencies

Dependencies:

- CTMS-035 for the request and transfer lifecycle, and CTMS-112 or CTMS-113 for the completed financial operation.
- A later financial obligation or exception exists. A Camper refund must originate from a traceable request for the affected Booking.

## 5. Business Rules

| BR                               | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| BR-309                           | Callbacks or retries for charge, refund, settlement, payout, or adjustment must be idempotent. The same business/provider reference must not cause a double charge, refund, settlement, payout, or adjustment. |
| BR-322                           | After settlement or payout, a late Camper request is marked overdue and admitted only for exception review. Admin must record approval or rejection and give a reason for approving an overdue request. A refund or Host recovery must be linked to the approved request for the original Booking, and retries must enforce the same linkage and approval. Host reconciliation and confirmation of the completed Camper transfer are separate operations. Provider reversals and authorized corrections create traceable reconciliation entries. Preserve completed settlement and payout history. Approval may deduct the amount from the Host wallet when no payout has succeeded for the settlement and the wallet covers the amount. Otherwise, record a pending recovery for Admin follow-up. Audit the adjustment and any manual recovery. Do not create a negative wallet balance, automatically offset future payouts, or debit the Host bank account. |
| BR-172                           | Critical actions must be recorded in the audit log with actor, action, target, timestamp, and either before/after data or the reason for the change. |
| BR-173                           | Audit logs must not contain passwords, OTPs, tokens, sensitive payment data, or unnecessary health data. |

## 6. State & Lifecycle

Historical settlement/payout remains immutable.

Camper submits request → pending Admin review → rejected or approved.

An approved request can proceed to Host reconciliation and separate Camper transfer confirmation. The request decision, Host recovery and Camper transfer each keep their own status.

## 7. Business Flow

1. Receive the Camper request for the original Booking and flag it as late if it exceeds the ordinary 24-hour window. Provider reversals and other corrections retain their own authoritative source.
2. Resolve the original Booking, Trip and financial chain. Admin reviews the Camper request and records a rejection reason or approves the exception with a reason.
3. Determine whether settlement/payout already occurred.
4. Calculate required correction under authoritative policy.
5. In the approval transaction, create the idempotent adjustment or recovery entry linked to the request. A retried operation must use the same request and cannot apply the adjustment twice.
6. Preserve original historical records.
7. Track Host reconciliation separately. After the Camper transfer is performed, Admin confirms it separately using the transaction reference.
8. Audit action.

## 8. Data & Invariants

Financial chain must remain traceable.

Historical settled/payout values are evidence of what actually occurred at that time.

Corrections are new ledger events, not destructive edits.

## 9. API / Integration Contract

The review and bank confirmation use the separate Admin approval, rejection and confirmation operations in CTMS-035. Approval records the related Host wallet adjustment or pending recovery when applicable. The server validates the request and its Booking link on financial operations and retries.

## 10. Error & Edge Cases

| Case                     | Expected Behavior                     |
| ------------------------ | ------------------------------------- |
| Refund before settlement | Normal refund flow                    |
| Refund after settlement  | Reconciliation required               |
| Refund after payout      | Reconciliation/recovery required      |
| Duplicate callback       | No duplicate adjustment               |
| Original record missing  | Do not fabricate reconciliation chain |
| Historical settlement    | Preserve                              |

## 11. Acceptance & Test Matrix

| Source                       | Scenario               | Expected Result                   | Test Type   |
| ---------------------------- | ---------------------- | --------------------------------- | ----------- |
| BR-322 | Late request after settlement | Stored for Admin review with the late flag; no approval or transfer is recorded. | Financial Integration |
| BR-322 | Admin approves a late request without a reason | Rejected with no financial adjustment. | Validation |
| BR-322 | Adjustment or transfer attempted before approval or for another Booking | Rejected with no financial side effects. | Financial Integration |
| BR-322 | Late request approved with a reason | Adjustment links to the approved request; transfer remains unconfirmed. | Financial Integration |
| Financial reconciliation BRs | Post-payout refund     | Recovery path recorded            | Financial   |
| BR-309                       | Retry                  | No duplicate                      | Idempotency |
| BR-172                       | Reconciliation         | Audited                           | Audit       |
| Ledger rules                 | Historical record      | Unchanged                         | Integrity   |

## 12. Open Decisions

Exact recovery mechanism when Host has already received payout must follow the approved financial recovery policy; this spec does not invent automatic bank clawback behavior.
