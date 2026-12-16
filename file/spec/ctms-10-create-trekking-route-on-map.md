# CTMS-010 Create and Edit Trekking Route with Safety Analysis

## Destination-driven route planning amendment — 2026-12-16

This amendment extends the drawing workflow below; it takes precedence over earlier exclusions of route suggestions and access enforcement. Host confirms a Vietnam location, then receives separately selectable external pedestrian candidates where suitable geographic endpoints and geometry exist, regardless of personal Route records. An ACTIVE personal Route may optionally be copied into an independent DRAFT. GPX import remains optional; centroid-based endpoints, invented connectors and unauthorized cross-Host geometry are prohibited. Preserve the selected location and supported geographic features on discovery failure; distinguish unresolved location, insufficient route data and provider failure. Manual editing remains available.

The creation page has one shared map for preview/drawing, followed by route information including description and existing save/submit actions. Preview selection does not commit geometry until the Host selects use. Recompute distance and terrain-based duration on geometry changes; preserve explicitly entered duration and validate against the server floor. Keep water and hazards distinct. Compact UI does not remove backend eligibility checks. See [route planning technical report](../../docs/automated-hazard-route-planning-feasibility.md) and [terrain policy](../../docs/route-terrain-analysis.md).

Server assessment distinguishes ELIGIBLE, WARNING, UNVERIFIED and BLOCKED. Forecasts, missing data, historical incidents and unverified claims do not on their own prohibit exploitation. However, applicable authoritative restrictions are enforced transactionally on submission, approval, reopening and relevant Trip operations across all geometry origins; HTTP 409 for prohibited operations. Saving a DRAFT remains possible under existing rules. New evidence/permit enforcement must not be activated before policy, coverage and compatibility are approved. A suggested line is not a certificate of safety or commercial permission.

Acceptance additions: a Host without saved Routes can receive a provider-supported external candidate; disconnected or unsupported geometry is not fabricated; destination selection moves the map even without a candidate; alternative candidates stay distinct; selected geometry is independently editable; duration changes follow the current geometry; prohibited routes cannot bypass the server by changing drawing origin; source failures remain explicit. Live external discovery and full browser acceptance are tracked separately in the technical report.

## CTMS-052 consumer amendment — 2026-11-06

Retain all Host preview behavior and BR-397, BR-399, BR-401, BR-403, BR-405, BR-407, BR-408, BR-409, BR-410, BR-411. 052 requires a separate database-only normalized read contract with versioned provider-run availability and validity, `GOVERNMENT` versus explicitly Host-approved `FIELD_VERIFIED`, provenance and spatial match evidence. Preview `HOST_DEFINED` remains supported but is excluded from 052 default hazard eligibility. `FIELD_OBSERVATION` remains UNVERIFIED unless the separate verification/promotion tasks publish a valid decision. Preview absence, truncation and PARTIAL coverage cannot certify a complete package feed. See [upstream contracts](ctms-52-upstream-safety-contracts.md). Acceptance: preview regressions remain green; unverified/expired/Host-defined features are excluded from verified package hazards; successful empty official runs remain distinguishable from unavailable data.

## 1 Overview

Epic: Trekking Route and Checkpoint Management. Actor: authenticated Host. Priority: Must Have.

Host creates an internal DRAFT Trekking Route by drawing a WGS84 LineString, entering metadata and reviewing automatically retrieved safety information. When editing an owned DRAFT route, unsaved geometry is analyzed without saving it first. Safety remains decision support and does not create a new approval or route-publication flow.

This revision implements the supplied `CTMS_Route_Safety_Spec_v2.docx`. Business-rule changes are recorded in [Route Safety v2 rules](../../docs/business-rules/route-safety-v2.md); the technical contract is in [Route Safety v2](../../docs/features/route-safety-v2.md).

## 2 Scope

In scope:

- Host create/update workflow, metadata validation and route ownership. Saving, submitting and approving a Route do not require or generate start/finish checkpoints or waypoints.
- Automatic safety preview after route geometry changes.
- Unified external, nearby Host-defined zones across the requesting Host's own Routes, and authorized Trip-incident features, including before a new Route is saved.
- PostGIS proximity/intersection/distance and independent lifecycle evaluation.
- Source, severity, observed/issued/fetched/validity times, verification and position accuracy in the UI.
- Controlled Admin import from explicitly approved sources with stable identity and quarantine.

Out of scope:

- Trip start/finish selection and waypoint planning. These belong to Create Trip and will be refactored separately.
- Altering the reporter role or authoritative state of CTMS-049 incidents.
- Replacing Host danger-zone management or its DRAFT/audit rules.
- Automatically changing route geometry/status, blocking save or registration, or certifying a route safe.
- Public Camper route browsing, independent scientific forecasts or automatic rerouting.
- Unapproved source scraping or bypassing provider authentication.
- Claiming water availability or potability from base geography.

## 3 Actors and authorization

The backend enforces Host role for analysis. A saved `routeId` must exist and belong to the Host; supplied geometry can represent unsaved edits. With or without `routeId`, nearby danger zones may come from any Route owned by that Host. Another Host's private route zones and incidents remain excluded. Trip incidents are read only through Trips owned by the requesting Host and, for saved routes, matching that route. Shared external evidence retains its existing authorization and verification contract. Camper receives no new permissions.

Admin alone may call controlled import. A source must appear in `ROUTE_SAFETY_APPROVED_SOURCES` and each import supplies a permission reference. This is a deployment gate, not evidence that a readable endpoint automatically permits reuse.

## 4 Preconditions and dependencies

Existing authenticated active account, route authorization and PostGIS database are required. MapLibre remains the renderer. After a valid geometry change is debounced, analysis collects current NCHMF warnings, VNDMS hazard events and mapped OSM water resources. Panning alone does not trigger collection. External sources may initially be empty; this must not stop route creation.

## 5 Business rules

| Rule | Contract |
| --- | --- |
| BR-027 | A Route belongs to `host_id`. It stores name, optional description, a valid non-zero WGS84 LineString, computed positive `length_meters`, difficulty, positive Host-entered `expected_duration_minutes`, status and timestamps. Start and finish are derived from the first and last coordinates. Creation produces an internal DRAFT route. Route Safety does not introduce mandatory persisted start/end fields, route version or porter-required flags. Routes remain internal operational resources after activation; Camper access is through Trips. |
| BR-154 | Access control must be enforced by the backend using role, ownership, and business scope. Hiding or disabling functionality in the UI is not a substitute for backend authorization. |
| BR-156 | All input must be validated for required fields, data type, format, length, enum membership, and cross-field relationships before processing. |
| BR-169 | Absolute timestamps must be stored as timestamptz. Pure calendar dates use date, and time-of-day values use time where defined by schema. APIs must transmit timezone/offset explicitly, and the UI must display values using the configured timezone. |
| BR-172 | Critical actions must be recorded in the audit log with actor, action, target, timestamp, and either before/after data or the reason for the change. |
| BR-188 | Any change to a Business Rule, enum, state transition, or API contract must be reflected in the specification, test cases, and data documentation before the work is considered Done. |
| BR-397 | Host analysis accepts unsaved geometry. If `routeId` is present, it must exist and belong to that Host. Incident access must also pass the existing Trip Host scope. Admin review has a separate read endpoint that uses the saved line of a route visible in the review queue or history. It includes the selected route's own zones and shared hazard and water sources. Private zones from other routes and Trip incidents are excluded. |
| BR-399 | Provider validity takes precedence. `validUntil <= analyzedAt` is EXPIRED; future validity is SCHEDULED; closed/resolved records remain RESOLVED. BASE_HISTORICAL remains HISTORICAL. Without provider expiry, use issued/observed time with a configured age, yielding STALE or UNKNOWN. `fetchedAt` never renews an observation. |
| BR-401 | Every returned feature retains source type/name/reference, hazard type, severity, geometry role, independent observation/issue/fetch/validity times, verification and optional position accuracy. No combined accuracy percentage may replace these attributes. Raw provider payload remains server-side. |
| BR-403 | GeoJSON uses `[longitude, latitude]` in EPSG:4326. Analysis requires a non-zero LineString with 2 to 10000 positions. Distances use geography meters to the whole line. Stored external and live provider geometries use configured proximity. Saved Host zones use the area-aware proximity defined by BR-407. Thresholds are configurable product parameters, not scientific safe distances. |
| BR-405 | Safety preview is decision support and cannot block saving a draft by itself. Applicable authoritative access restrictions are independently enforced during protected operations. Empty evidence returns UNKNOWN rather than declaring the route safe. Only ACTIVE non-resource evidence contributes to the observed risk maximum. Missing coverage or truncated results remain explicit. |
| BR-407 | During authenticated Host route creation or editing, spatially relevant saved danger zones from any Route owned by that Host are included, even when the new geometry has no routeId. Point-zone relevance includes its radius plus the configured proximity; Polygon relevance uses geography proximity to the whole drawn route. Retain the originating route name, description, severity, radius, update time and UNVERIFIED status. A selected routeId must still be owned by the actor. Private zones from another Host are excluded; shared approved external safety evidence keeps its existing source/verification contract. Reads neither copy a zone onto the new route nor grant write access, verify a Host report, block saving or alter DRAFT/audit/package rules. |
| BR-408 | External records may be imported only by Admin from a configured approved source with a permission reference. Stable `(source, externalId)` is unique; older issue/observation data cannot overwrite newer data. Invalid records are quarantined independently, preserving valid records. Storage or transaction failures must be surfaced, not mislabeled as invalid input. |
| BR-409 | Trip incidents remain in the Incident domain. Only incidents on the requesting Host's Trips are exposed; with a saved route, also require that Trip's `route_id`. Missing incident positions are not fabricated. Verification is UNVERIFIED unless a separate authoritative review exists. |
| BR-410 | The UI debounces geometry changes, isolates cache by Host/route/geometry and discards old geometry responses. After authorization and geometry validation, analysis collects current NCHMF warnings before spatial queries. Finished warning snapshots are not reused for later checks; only concurrent in-flight requests may share collection. Source availability, source data time and collection time remain distinct. Stored OFFICIAL_CURRENT records cannot substitute for live collection. A stable MapLibre source is updated with `setData`; only up to 500 features are returned, with truncation flagged. |
| BR-411 | Resource data is independent of active hazard risk. A mapped spring, stream or water point never establishes current water availability or potability. Historical and unverified observations must be labeled accordingly. |

## 6 Route and safety lifecycle

Route: no route → valid authorized creation → DRAFT. Ownership and lifecycle rules for editing, submitting, approving, closing and reopening remain enforced. Checkpoint presence/order is not a Route approval requirement. Analysis is read-only and cannot transition Route status.

Safety: explicit provider validity is authoritative; expiry at the deadline is EXPIRED and future validity is SCHEDULED. BASE_HISTORICAL stays HISTORICAL. For records without provider expiry, use the configured maximum age from issued/observed time; unknown time yields UNKNOWN, old time yields STALE. `fetchedAt` is not the freshness anchor. Existing resolved/closed incident state is preserved in the view. Host-defined zones are active configured route context, without inventing an observation verification.

## 7 Main flow

1. Host opens Create or Edit Route and enters route metadata.
2. Host draws or changes the reusable route line; its distance is displayed. Drawing vertices are geometry controls, not Trip waypoints.
3. After 500 ms without geometry change, the UI requests analysis for the exact geometry.
4. Backend validates Host context, saved-route ownership and geometry.
5. PostGIS finds relevant live and stored features within the configured proximity of the complete route.
6. Analysis merges external records, nearby saved zones across the Host's own Routes and authorized Trip incidents, then computes lifecycle. A saved Point zone's relevance uses proximity plus its radius; Polygon zones use geography proximity to the complete drawn line.
7. Backend returns canonical GeoJSON and a summary. Only ACTIVE non-resource evidence contributes to the risk maximum.
8. MapLibre updates a stable source with `setData`; Host can expand details to review source, time, lifecycle, verification and distance. Saved zones show the originating Route name, full description, severity, radius where applicable and update time. Marker/popup clicks do not add drawing vertices. The same zone is not rendered twice when persisted and analyzed data overlap.
9. Further drawing hides the previous geometry's result until a matching analysis arrives.
10. Host may adjust the route, then uses the existing save/update workflow. Analysis error or missing data cannot block saving.

## 8 Data and invariants

Route is geography LineString with SRID 4326. Safety geometries support Point, LineString, Polygon and MultiPolygon. The current Host-zone write contract remains Point/Polygon. Canonical coordinate order is `[longitude, latitude]`.

External data is stored separately in `external_safety_features`; the unique key is `(source, external_id)`. Invalid imports are retained in `safety_import_rejections`. Existing `route_danger_zones` and `trip_incidents` are queried without duplication or lifecycle mutation. Timestamps are timestamptz and API output includes UTC offset. A historical event, an administrative warning area and a physical incident footprint must remain distinguishable.

## 9 API contract

- Existing `POST /api/trekking-routes` and DRAFT update contract remain unchanged.
- `POST /api/route-safety/analyze`: `{ routeId?, geometry }`.
- Response: `riskLevel`, `summary`, `features` FeatureCollection, `analyzedAt`, `dataVersion`, `proximityMeters`, `truncated`, `coverage: PARTIAL`.
- `POST /api/route-safety/import`: Admin-only controlled import of up to 1000 canonical records with source and permission reference. Returns accepted/rejected/unchanged counts.
- Analysis returns at most 500 features and flags truncation. Summary/risk describe returned evidence, never complete coverage of every risk on the route.
- Provider-specific raw payload, credentials and internal import errors are not part of the frontend contract.

Defaults are 300 m proximity (plus a saved Point zone's radius), 360-minute current-data fallback age and 1440-minute field-incident fallback age, configurable on the backend. Saved Polygon zones within 300 m of the drawn line are also relevant. These are product parameters and are not scientific safety standards. UI refresh is 60 seconds; this is not a promise that the source updates every minute.

## 10 Error and edge cases

| Case | Behavior |
| --- | --- |
| No authentication or wrong role | 401 or 403; no analysis data exposed. |
| Saved route missing or owned by another Host | 404 or 403 before spatial queries. |
| Non-LineString, out-of-range coordinates, zero-length route or more than 10000 positions | 422; no write. |
| Empty safety store or far-away route | Empty FeatureCollection and UNKNOWN; no absolute safe message. |
| Expired, stale or historical feature | May remain labeled context; excluded from active warning/risk calculation. |
| Provider unavailable | Stored data keeps its original time; fetching or rendering cannot renew it. |
| Invalid import geometry/time or duplicate identity | Quarantine invalid records; upsert valid identities; preserve valid newer observations. |
| Incident location absent | Omit it from spatial results; do not infer a position from Trip/route. |
| Host changes route during request | Abort or discard prior geometry result; no stale map overlay. |
| Safety request fails | Explain failure; preserve route form and allow save. |
| Route intersects an NCHMF commune | Label administrative warning area, not a confirmed physical landslide footprint. |

## 11 Acceptance and test matrix

| Source | Scenario | Expected | Test |
| --- | --- | --- | --- |
| BR-027 / BR-154 | Authorized creation/edit | Existing DRAFT route and form behavior remain correct | Existing route unit/UI suites |
| BR-397 / BR-154 | Own versus other Host route | Only owned saved route analyzes | Service and HTTP integration |
| BR-401 / BR-403 | Cross active Polygon/MultiPolygon or LineString | Relevant feature returned with intersection metadata | Real PostGIS and browser overlay tests |
| BR-403 | Point near middle of line versus far point | Meter threshold applies to full route | Real PostGIS |
| BR-399 / BR-405 / BR-411 | Current versus expired/historical/resource record | Only appropriate active evidence affects risk | Lifecycle/service/PostGIS tests |
| BR-401 / BR-407 / BR-409 | Host zone and authorized Trip incident | Unified features without duplicating source records | Real PostGIS |
| BR-397 / BR-407 | New Route without routeId or unsaved edit near another own Route | Nearby saved Point/Polygon zones appear with origin name and UNVERIFIED status; source rows remain unchanged | PostGIS/HTTP + UI |
| BR-407 | Other Host's private zone or distant own zone | Omitted even if routeId is absent | PostGIS/HTTP |
| BR-403 / BR-407 | Point radius reaches the proximity corridor | Include based on distance to the zone area, not just its center | PostGIS |
| BR-407 / BR-410 | Click marker/popup while drawing; preview with duplicate persisted evidence | Open details without adding/moving a vertex; show one marker per saved zone | UI |
| BR-408 | Repeated controlled import and malformed records | Stable identity, independent quarantine | Real PostGIS/import unit tests |
| BR-410 | Debounced geometry change with late response | Correct line's result only | Hook/browser tests |
| BR-405 / BR-410 | Provider or analysis failure | No fabricated current data and no save block | Unit/UI/browser tests |

## 12 Delivery and deployment

The Host preview collects NCHMF administrative warning areas, VNDMS event points and OSM mapped water resources during analysis. Each source reports availability independently. Controlled import remains available for additional historical/resource context. See docs/features/route-safety-v2.md for public endpoints, geometry semantics, limits and source timestamp rules.

For reproducible configuration, schema, API examples and operational limits, see `docs/features/route-safety-v2.md`. Related CTMS-014 and CTMS-049 contracts remain authoritative for their write flows. This revision supersedes the prior CTMS-010 exclusion of hazard analysis; it does not absorb their management stories.

## Scope completion amendment — 2026-10-30

Host route creation must show three independent groups: dangerous areas, nearby hazard points, and nearby mapped water. Sources are NCHMF, VNDMS and OpenStreetMap respectively. Results retain real source geometries and source times, include distance to the full route, and refresh after geometry changes. Water data is unverified map context; ended VNDMS events are labeled as ended/history. A failed source must be visible independently of successful sources. The same behavior applies to unsaved edits; ownership checks precede all provider calls.

## Shared published danger layer amendment — 2026-11-16

Admin-published danger zones automatically appear in the visible map area before any vertex, Route or Trip is selected, including zones originating on another Host's route. They remain visible during drawing, preview and Trip use. GET /api/route-safety/verified-zones refreshes after pan/zoom and every 15 seconds independently of route analysis. Pending/rejected candidates and unpublished private zones are excluded. Publication requires a CTMS-118 applied hazard correction based on current CTMS-117 confirmation; CONFIRMED alone does not publish.

Display VERIFIED provenance and full severity, description, radius and update details through a 44 px marker, including an interior marker for polygons. Marker/details clicks cannot change route geometry. Own-Host unpublished zones retain proximity analysis and UNVERIFIED labels. Published zones from multiple paths render once. Failures offer retry without blocking form actions; truncation asks the user to zoom in. Subsequent user confirmation sets Point circles to a fixed 5 m display radius without changing saved radii or approval/analysis data. All details open in the shared application Modal outside the map, including fallback mode; recorded radius and map decoration are labeled separately. See docs/business-rules/route-safety-v2.md, amended BR-403 / BR-407, for publication and privacy rules. Mobile/offline eligibility is unchanged.
