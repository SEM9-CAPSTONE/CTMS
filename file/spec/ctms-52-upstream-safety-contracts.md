# Proposed upstream tasks required by CTMS-052

Status: proposed repository specification, 2026-11-06; no Jira ticket has been created. These are dependencies, not implementations delivered in 052.

## Historical proposal — Host Verify Field Hazard Report (superseded for Admin-verified zones)

Owner: new task alongside CTMS-086. BR-269's handling workflow is retained. Verification is independent of `open/investigating/resolved/closed` and restricted to the authoritative Trip/Route Host. Persist report ID, decision/version, authorized Host ID, evidence reference, decision time, reason, rejection and revocation history. Re-check ownership server-side; a client-supplied Host ID is not authority. No status transition implies approval. Test authorized approval, unauthorized/cross-Host denial, missing evidence, concurrent decisions, rejection and revocation. Extending Camper reporting requires a separately approved CTMS-049 permission change.

## Historical proposal — Promote Verified Field Report to Safety Source

Owner: new safety-source task integrating Route Safety. Consume an explicit valid Host decision, not incident lifecycle or a GPS hotspot. Publish a versioned `FIELD_VERIFIED` feature with report/decision references, geometry/role/accuracy, source version, validFrom/validUntil, lifecycle and Route impact. Keep verification audit internal; package projections minimize actor identifiers. Reject unverified/rejected/revoked/expired decisions. Revocation and expiry must invalidate current consumption and notify 119 impact analysis. Do not label field evidence GOVERNMENT. Test spatial matching, version idempotency, revoke/repromote, source update races and attribution.

## Historical proposal — Approve Safety Guidance Applicability (superseded)

Owner: proposed extension/new task integrating 050/051. An Admin approves a complete guidance unit once, with taxonomy version, applicable/excluded conditions, coverage topic, approval ID/version/actor/time, exact document version/checksum, active READY chunk set and ordered chunk/page references, source title/attribution/locale and full warnings/steps. AI may suggest but cannot approve. Publish a versioned coverage policy specifying baseline topics, condition/hazard topic rules, required condition evidence and official sources. Apply CTMS-050 BR-227 for current publication, BR-484 and BR-535 through BR-537 for source eligibility, and BR-546 for the offline source configuration. BR-538 applies to distribution of an original PDF. Live approval references to sets or chunks must use restrictive foreign keys. Lock relevant survival document rows in ID order before reading chunk rows for final revalidation. Stop-use/delete/revoke invalidates current reads and preserves historical package artifacts. Test unlisted sources, inactive sets, unapproved or fragmented guidance, unknown conditions, concurrent cleanup and source withdrawal.

## Normalized package safety read contract

Owner: CTMS-010 Route Safety and CTMS-052 package generation. Implement `OfflineSafetySources` in `services/api/src/modules/offline-packages`. Reads are database-only, within the caller's consistent snapshot. The locking read must lock the relevant source and publication rows and a scope/revision row covering inserts/deletes; writers must acquire conflicting locks. This prevents a new hazard or source withdrawal appearing between revalidation and READY commit. External ingestion completes before these reads, never during the generator transaction.

Expose complete feed-run identities and successful empty results separately from UNAVAILABLE/PARTIAL/STALE. Preserve provider validity and checkedAt. Required sources come from the repository-managed policy. Produce only spatially matched features with explicit match evidence. Fail closed while required evidence is absent. Contract fixtures belong only in tests.

## Amendment — 2026-11-16

User decision: field-incident positions are verified by an Admin, not the Trip Host. Eligible incidents (route obstruction, lost member, slippery/landslide, damaged barrier) with a fresh position open a pending danger-zone proposal; an Admin approves or rejects it, and approval publishes an ADMIN_VERIFIED map hazard. This replaces the proposed "Host Verify Field Hazard Report" step for map publication. It does not make field evidence a package source: the FIELD_VERIFIED package contract above remains a separate, unimplemented task. See docs/business-rules/route-safety-v2.md.


## Approved amendment — automated packages from published knowledge (2026-11-30)

Document publication under CTMS-050/051/220 is the administrative authorization boundary.
The separate mandatory Guidance Unit approval workflow is superseded. The system selects
complete source sections under a versioned coverage and applicability policy. Administrators
manage source verification, publication and distribution rights through the existing document
workflow. Individual Trips and packages require no additional administrative approval.

BR-227, BR-484, BR-535 through BR-538 and BR-546 remain applicable. Publication alone
does not grant offline redistribution. Active READY publication pointers, checksum and version
consistency, textual integrity, complete ordered instructions, warnings, page provenance,
configured source restrictions and confirmed applicability remain mandatory.

The repository-managed coverage policy is loaded without a separate approval record.
Published Trip type requires authoritative evidence. Other context conditions remain UNKNOWN
until confirmed and then activate their corresponding guidance requirements.
Missing mandatory evidence, unavailable, partial or stale hazard feeds, and incomplete required
coverage block READY. A successful empty
authoritative feed must have durable evidence independent of stored hazard features.
Admin verification replaces Host verification for map hazards as specified by Route Safety v2.
Package eligibility must additionally establish validity, geometry, attribution and source freshness.

Material source publication, withdrawal, rights and safety changes must use CTMS-119 durable
impact evaluation. Draft and failed replacements retain current published availability. Existing
package bytes remain immutable, ongoing Trips retain their departure lock, and unchanged
semantic content should not cause unnecessary package versions.

Implementation checkpoint is recorded in docs/planning/automated-offline-package-checkpoint.md.

### System-managed coverage and safety gates

`offline-coverage-v1` is the active system configuration. Its schema 1 manifest provenance
includes the repository version and configuration SHA-256. `GUIDANCE_POLICY_UNAVAILABLE`
identifies missing, invalid or unsupported configuration. The existing document screens
continue to own publication and redistribution rights. The classifier identifies complete
procedures from the published corpus by structure and topic headings. Document-specific
mapping records and mapping approvals are unnecessary.

The package worker uses the NCHMF warning and VNDMS event collectors outside its database
snapshot and persists their route-scoped results. NCHMF supplies flash-flood and landslide
warnings with a provider forecast window when present. An empty NCHMF response has no
provider validity window in the current adapter. VNDMS supplies representative event
locations and provider-reported end status. It supplies neither affected-area boundaries
nor a verified feed validity window. These gaps cannot establish package freshness or
absence of route hazards. The existing shared Admin-verified danger-zone query supplies
review and geometry evidence. A matched zone requires a package validity contract before
generation can proceed. No new Host decision or per-package approval is required.

See the [coverage matrix](../../docs/planning/automated-offline-package-checkpoint.md#coverage-matrix)
for currently missing policy-to-source mappings.

After a generation job exhausts its attempts, the offline worker can still check providers
for published routes on a durable, throttled schedule. Material recovery in a provider snapshot
records a CTMS-119 impact and creates a new generation job. A blocked attempt preserves the
historical artifact and the locked version of an ongoing Trip.
