# CTMS — Automated Trekking Route Discovery, Generation and Safety Validation

[Vietnamese version](automated-hazard-route-planning-feasibility.vi.md)

Updated 16 December 2026 · Consolidated technical and acceptance report, replacing the separate phase reports.

**Decision:** CONDITIONAL GO for continued development and internal testing. NO-GO for a release claiming that routes are safe or authorized for commercial trekking. External pedestrian itineraries have been generated for Bạch Mã; complete traversability, access permission, real trekking detour and browser E2E evidence are still missing.

## 1. Scope and current architecture

Host enters a destination → selects a geographic result → the system discovers entrances, destinations and walking networks → returns supported itineraries → previews them on the map → Host selects, edits or draws independently → terrain, duration and safety assessment → draft/submission → Admin approval → Trip management and change monitoring.

```mermaid
flowchart TD
 H[Host React] --> L[NestJS: location resolution]
 L --> C[Host confirms destination]
 C --> P[Itinerary discovery]
 P --> M[MapTiler POIs and pedestrian routing]
 P --> O[OSM / Overpass / authorized surveys]
 P --> R[Optional personal Routes]
 M --> S[PostGIS: geometry and restrictions]
 O --> S
 R --> S
 S --> E[Route Eligibility / Terrain / Safety]
 E --> D[Single-map editor]
 D --> V[Server validation and submission]
 V --> A[Admin / Trip]
 N[NCHMF / VNDMS / official notices] --> E
 Q[Redis / scoped worker] --> E
 Q --> A
```

No new microservice or paid provider. GPX is optional. Never use a park centroid as an invented trailhead, or connect unsupported terrain with straight lines. Personal Routes are an optional source, not a prerequisite for discovering an external itinerary. Mapped paths do not certify safety or commercial access.

### Components and files

Paths are relative to the repository; API = `services/api/src/modules`, Web = `apps/web/src/features`.

| Responsibility | Files |
|---|---|
| Location search, confirmation token, candidates | API `trekking-routes/route-planning.controller.ts`; Web `trekking-routes/components/RoutePlanner.tsx` |
| MapTiler POIs and itineraries | API `trekking-routes/maptiler-trails.ts`; Web `trekking-routes/services/route-directions.service.ts` |
| Walking networks, detours, surveyed tracks | API `trekking-routes/{trail-network,itinerary-source,survey-catalog}.ts` |
| Editor and persistence | Web `trekking-routes/components/{CreateTrekkingRouteForm,RouteGeometryEditor,RouteGeometryPreview,RouteSafetyPreview}.tsx`, `hooks/{useRouteDrawing,useRouteMapSurface}.ts`, `utils/{hybrid-route,route-import}.ts` within that feature |
| Analysis and evidence | API `route-safety/{route-safety.controller,route-safety.service,route-safety.repository,eligibility,terrain.service,terrain-cache.service,route-duration.policy}.ts` |
| Hazard and water providers | API `route-safety/{nchmf-safety.service,vndms-safety.service,nchmf-warning,vndms-event,osm-water.service,osm-water-query,safety-import.service}.ts` |
| Authoritative access restrictions | API `route-safety/official-access.ts`, `trekking-routes/route-access.filter.ts` |
| Lifecycle, notifications and workers | API `trekking-routes/services/trekking-routes.service.ts`, `trekking-routes/route-monitor.ts`, `in-app-notifications/`, `trips/`, `offline-packages/` |
| User-reported danger zones | API `danger-zone-proposals/`, `safety-hotspots/hotspot-corrective-actions.service.ts`, `route-safety/verified-danger-zones.sql.ts` |
| AI | Existing `services/ai/app/{survival_answers,gemini_quota}.py`; AI is not a source of coordinates, permits or authoritative access decisions |

See [Route Safety business rules](business-rules/route-safety-v2.md), [provider operations (Vietnamese)](features/route-safety-operation.vi.md), and [terrain and duration](route-terrain-analysis.md) for specialized rules. Business specifications: [CTMS-010](../file/spec/ctms-10-create-trekking-route-on-map.md), [CTMS-012](../file/spec/ctms-12-close-or-reopen-route-based-on-conditions.md), [CTMS-013](../file/spec/ctms-13-approve-trekking-route.md), [CTMS-021](../file/spec/ctms-21-create-trip.md).

## 2. Discovery contracts and rules

| API (prefix /api) | Responsibility |
|---|---|
| POST /trekking-routes/locations/resolve | Query up to 120 characters; returns state, provider and items with label, source and token. No hazard analysis before selection. |
| POST /trekking-routes/suggestions | Host-bound token; returns state, discovery, sources, geographic context and items with geometry, source, metrics, access and eligible. Here eligible means selectable as a draft, not certified business eligibility. |
| POST /trekking-routes | Creates a DRAFT under the existing contract, with optional sourceRouteId; copies only an ACTIVE Route belonging to the same Host and creates an independent record. |
| POST /route-safety/analyze; GET /route-safety/review/:routeId | Server-side assessment of the specific geometry, source and eligibility. Admin reviews saved geometry. |
| POST /route-safety/official-notices | Receives notices under source policies; validates signatures where supported, rights, scope and validity. |

- Normalize accents for name comparison while preserving original Vietnamese names; limit results to Vietnam and require candidate confirmation. Country filters and coordinate envelopes are preliminary checks, not independent polygon-based border verification. Distinguish corridors when supported; do not split a compound national park name into arbitrary endpoints. Relevance alone is insufficient.
- Web debounce is 350 ms and obsolete requests are cancelled. Host-bound tokens last five minutes; rate limit is 40/minute/Host. Redis supports shared coordination; the process-local fallback does not guarantee a cluster-wide limit.
- MapTiler: discover landmarks, visitor centers, entrances and suitable destinations in the candidate area, checking types, names and geographic scope. Send evidenced coordinates to pedestrian routing. Decode route.legs[].geometry (polyline6 or point arrays); validate with PostGIS and assess each candidate. A POI does not certify an actual trailhead, access or commercial permission.
- OSM: check hiking/foot relations or network chains, node identity, order, levels, barriers and access/conditional tags. Do not invent connections. Permit-dependent routes or uncertain bridges/tunnels are not automatically declared traversable. Bound graph size and variants, validate geometry with PostGIS and do not depend on existing Route records. Regional extracts are supported by configuration; nationwide downloads and Host-provided GPX are not required.
- Survey catalog: server-controlled GeoJSON, SHA-256 hash, review, permission, distribution PUBLIC_TREKKING, validUntil, endpoint references, survey and source. A hash binds the reviewed file but cannot prove field conditions. No genuine external catalog file has been approved.
- Distinguish LOCATION_NOT_FOUND, ambiguous locations, NO_START, NO_END, INSUFFICIENT_ROUTE_DATA, PROVIDER_UNAVAILABLE, source-specific failures and CANDIDATES. When no itinerary exists, retain the selected destination and supported features; do not interpret a provider outage as absence of trails.

### Interface and duration

A single-column creation page: search → candidate list → one shared map for preview/drawing → route information (name, difficulty, duration, description) → Save draft/Submit. No second preview map, wizard or separate manual-design link. Previewing and selecting an itinerary for use are distinct actions; committed geometry can be edited independently. The proposed/drawn route uses a solid orange line; water, danger points and areas have separate layers. The lengthy Host assessment panel and duration formula explanation were removed from the creation form, not the server logic, duration errors or mandatory warnings. Admin still has review information.

The estimated duration populates the duration field and updates when geometry stabilizes unless the Host explicitly edits the duration or is editing a saved Route. MapTiler travel time alone is not evidence of the correct duration. CTMS combines horizontal time from segment distance and terrain class with ascent/descent time: max + 0.5 × min, rounded up. With complete evidence the saving floor is the estimate; with incomplete road coverage but adequate elevation sampling it is max(horizontal, vertical); with insufficient elevation the provisional 4 km/h distance floor is used. Rest stops and a return journey are not included. Example: 13.98 km, 1,292 m ascent, 210 m descent, unknown surface yields 535 estimated minutes and a 430-minute floor if elevation coverage is adequate. That floor does not establish a guaranteed achievable hiking time. See the terrain document.

At the user's request for the local interface on 16 December, the logo and attribution line were removed from RouteGeometryEditor. **Restore attribution required by the provider licenses (and logo where the plan requires it) before release.** The current local presentation is not evidence of valid data-use rights.

## 3. Safety, evidence and access

- ELIGIBLE, WARNING, UNVERIFIED and BLOCKED are separate from the lifecycle DRAFT/PENDING_APPROVAL/ACTIVE/CLOSED. Missing analysis data does not establish safety; UNKNOWN is not permission.
- FIELD/SURVEY/NETWORK/CROSSING/PERMIT evidence must carry its source, use rights, scope, freshness and validity, and apply to the correct Host, segment and geometry (SHA-256 of ordered coordinates). Geometry changes require reassessment. Mapped network evidence does not certify current conditions; historical traversal does not prove safety or commercial authorization.
- The water network is separate. PostGIS identifies crossing segments; bridges/fords and current crossing conditions require independent evidence. No automatic inference of potable water or obstruction. The default 300 m proximity threshold is a collection radius, not a universal exclusion buffer.
- Forecasts and historical incidents are warnings/context. VNDMS representative coordinates and NCHMF commune-level warnings do not pinpoint road closures. Reports of motor-vehicle interruption are not pedestrian bans by default.
- Authorized official notices can be processed automatically when source, authority, jurisdiction, activity, validity and rights are established. Do not require Admin re-verification of every official notice or create a task solely for missing coordinates. Attempt permitted geographic resolution. Retain textual warnings; hold affected suggestions where an authoritative prohibition has an established scope but cannot be precisely located. Never invent closure or detour geometry. Reopen only the matching restriction on sufficient superseding evidence. Existing Admin approval of Routes, user reports and published danger zones remains in place.
- Pedestrian access differs from commercial trekking authorization. Permits must correspond to the Host, geometry, activity and Trip dates. Do not require permits for every Route or declare them unnecessary when source information is unknown. No operational permit service has been integrated.
- Detours: search only supported networks around blocked routes; broad forecast areas alone do not force detours. Validate preserved endpoints, continuity, non-intersection with restrictions and the same eligibility rules as the original. Only an urban control and synthetic graph tests are established; no real trekking detour is verified.
- Submission, approval, reopening and applicable Trip operations must obey server/database guards, not frontend eligibility values. Drafts remain savable under existing rules; preserve ongoing Trip geometry and locked offline packages. Do not silently change ACTIVE/CLOSED states or cancel Trips because of a new warning.

### Storage and operations

| Migration | Responsibility |
|---|---|
| 1800400000000-RouteAccess.ts | route_access_decisions; GiST; ctms_route_access and trekking_routes/trips triggers. SHARE locking, PT401 mapped to HTTP 409. Admin cannot override applicable authoritative restrictions. |
| 1800500000000-RouteEvidence.ts | route_evidence_assertions scoped to Route/hash, segments, evidence type and rights. No fabricated records. |
| 1800600000000-RouteMonitoring.ts | route_monitor_state, route_feed_checks, route_eligibility_policy, trekking_route.access_changed event and scheduling/evidence triggers. New policies are disabled by default. |

Worker `route-monitor.ts` runs only when ROUTE_MONITOR_ENABLED=true outside tests. It selects due Routes, prioritizes Trips within seven days, reassesses after one or twelve hours, uses an intended 15-minute failure retry and checks official sources by region hourly. No nationwide scanning, ongoing Trip geometry edits or locked package rewrites. Load, worker concurrency and actual notification delivery are not verified. New revision and permit rules require further testing before hard enforcement; existing authoritative restriction guards must not be disabled.

| Server configuration | Function |
|---|---|
| MAPTILER_API_KEY, REDIS_URL | Map provider and cache/coordination. Do not log keys. |
| ROUTE_SAFETY_* | NCHMF, WFS, VNDMS and OSM; timeouts, proximity and freshness, including OVERPASS_URL, OVERPASS_FALLBACK_URL and OSM_MAP_URL. |
| ROUTE_OSM_REUSE_POLICY, ROUTE_OSM_EXTRACTS | Reuse authorization and managed regional extracts. Public endpoints have limits and do not automatically grant storage/distribution rights. |
| ROUTE_SURVEY_CATALOG | Authorized surveyed tracks; no reuse of another Host's private Routes. |
| ROUTE_ACCESS_POLICIES | Authority, HTTPS origin, Ed25519 key where used, scopeName/boundary, permission, freshnessHours, allowedClaims and pinned feedUrl where applicable. Do not accept unsigned browser payloads. |
| ROUTE_MONITOR_ENABLED | Scheduled monitoring; do not enable automatically in production. |

Keep source states distinct (LIVE/EMPTY/PARTIAL/UNAVAILABLE/DISABLED, invalid schema, HTML, 429, timeout, stale). Fetch time does not refresh observation time. Do not reopen roads using expired cache data. Under the previously reviewed terms, Gemini Google Search Grounding must not be used as a hazard database, unattended monitoring source or routing decision input. Extract only independently authorized content. Live Gemini extraction has not been tested; no new paid usage was activated. References: [Google terms](https://ai.google.dev/gemini-api/terms), [pricing](https://ai.google.dev/gemini-api/docs/pricing), [MapTiler request accounting](https://docs.maptiler.com/guides/account/sessions-vs-requests/), [OSM copyright](https://www.openstreetmap.org/copyright). Actual costs, account quotas and source rights remain unverified.

## 4. Recorded live evidence

The figures from 14 and 16 December 2026 ICT are developer-provided local logs, not new runs performed for this document. The restricted executor initially encountered ENOTFOUND and ETIMEDOUT; Windows DNS and local HTTPS calls later succeeded. No DNS or production configuration changes were made. Do not extrapolate these limited samples to nationwide coverage.

| Source / sanitized request | Live result and accuracy |
|---|---|
| PostgreSQL/PostGIS 3.4 | LIVE_VERIFIED, 64–163 ms in probes; geography calculations, intersections and distances. |
| Redis | LIVE_VERIFIED, 60 ms, one winner and cache hit in probe; not cluster-wide production verification. |
| GET MapTiler /geocoding/{query}.json?country=vn&language=vi | HTTP 200 features schema, 65–618 ms in recorded examples. Accented/unaccented queries returned equivalent candidates in sample; abc, xqzvjkzz and coordinates outside Vietnam produced none. Tân Phú, Bạch Mã, Fansipan, Núi Chúa and Pù Luông were ambiguous. Tà Năng–Phan Dũng yielded low relevance; independent queries were still insufficient. Bidoup's compound name must not automatically be treated as a corridor. |
| POST https://api.maptiler.com/routing/v1/directions | HTTP 200 JSON singular route/summary/legs/geometry string/steps, polyline6. Initial INVALID_RESPONSE was caused by the diagnostic parser expecting a different envelope. Baseline 105 vertices and snapped endpoints; avoidance below. |
| POST https://luquetsatlo.nchmf.gov.vn/LayerMapBox/getDSCanhbaoSLLQ | HTTP 200, 351 ms, date=2026-12-14 12:00:00, sogiodubao=6; seven forecast records, not closures. |
| GET https://geosllq.vndss.com/geoserversllq/ows | WFS GetFeature cwrs_sllq:bgmap_commune, bbox 107.83,16.18,107.86,16.21 CRS:84; HTTP 200, 112 ms, four areas. Not exact landslide geometry. |
| GET https://vndms.gov.vn/EventDisaster/Searching | year=2026/2025, empty keyword, HTTP 200 JSON arrays, 288/246 ms. 642/645 and 650/792 valid rows; 3/139 invalid coordinates, 140 invalid names in 2025; latest 2026-12-13T14:37Z / 2025-12-31T00:23Z. PARTIAL, do not interpret zero active records as no hazards. |
| GET https://api.openstreetmap.org/api/0.6/map.json | HTTP 200, 411 ms, 1,372 elements in sample window; urban sample 40,022 elements. Data availability is not complete network evidence; not a bulk extraction API. |
| GET https://overpass.private.coffee/api/interpreter | HTTP 429 Retry-After 60 seconds on 14 December; primary returned HTML despite HTTP 200 and fallback timed out/502 on 16 December. maps.vk.com probe returned a gateway error. BLOCKED for Bạch Mã network discovery at test time. No unlimited retries. |
| Gemini GET model gemini-3.5-flash-lite | HTTP 200, 412 ms, supportedGenerationMethods included generateContent and countTokens. Metadata only, no grounding or extraction verified. |

### Controlled avoidance experiment

14 December, 12:39 ICT: snapped endpoints (105.851488,21.027923) and (105.854805,21.03094), pedestrian profile. A synthetic MultiPolygon exclusion was constructed from an interior baseline segment; it was not a real hazard.

| Check | Baseline | Alternative |
|---|---:|---:|
| HTTP / latency | 200 / 795 ms | 200 / 750 ms |
| Vertices | 105 | 99 |
| PostGIS length | 1,037.912 m | 1,058.743 m |
| Intersects exclusion | Yes | No |
| Endpoints and line continuity | Yes | Yes |
| Edge-buffer uncovered length | 60.072 m | 0.039181 m |
| PostGIS latency | 418 ms | 443 ms |

MapTiler avoidLocations worked in this urban fixture with approximately 2% additional length. However, network coverage remained incomplete, and graph reachability/buffer coverage does not prove ordered traversal. Do not weaken acceptance thresholds merely to obtain PASS. Excluding the origin returned HTTP 400 MT_PATH_NOT_FOUND (296 ms), EXPECTED_NO_PATH; a true sole-connection restriction with both endpoints outside remains unverified. This control is not trekking-detour evidence.

### Representative destinations

| Destination | Evidence on 14–16 December | Outcome |
|---|---|---|
| Bạch Mã | MapTiler resolved the national park. The 16 December probe (1,715 ms) identified Trung Tâm Dự Khách Vísitor Center (poi.49754769), Thác Đỗ Quyên (poi.3109578) and Thác Nhị Hồ (poi.2925369), returning two geometries with 513/174 vertices. The user's UI shows approximately 13.98 km/535 minutes and 4.39 km/79 minutes. | PARTIALLY_VERIFIED: external itineraries generated and displayed, independent network, legal access, safety and E2E checks not PASS. No centroid endpoint. |
| Fansipan | OSM peak 13282179820, ways 192215815 and 1418993028 form roughly 8,210 m of the Trạm Tôn trail, access=permit and foot=yes; no confirmed trailhead. | INSUFFICIENT_ROUTE_DATA in the probe, no fully authorized itinerary. |
| Tà Năng – Phan Dũng | Combined and individual searches returned noisy candidates; entrances/exits and full connected network were not established. | PARTIALLY_VERIFIED. |
| Núi Chúa | One ACTIVE personal Route; identity of the national park versus Núi Chúa in Bà Nà remains unresolved. | Independent copy PASS in integration; geographic identity unverified. |
| Pù Luông | Commune and nature reserve differ; complete geometry not found. | PARTIALLY_VERIFIED. |
| Bidoup – Núi Bà | National park and Hon Giao Biodiversity Trail; no confirmed complete itinerary. | PARTIALLY_VERIFIED. |
| Thất Đại Cổ Thụ | No verified geographic identity or network result. | NOT_TESTED. |

Bạch Mã Km12: [VnExpress](https://vnexpress.net/duong-len-dinh-nui-bach-ma-bi-chia-cat-4960233.html), [Báo Xây dựng, 18 November 2026](https://baoxaydung.vn/cho-von-sua-chua-tuyen-duong-doc-dao-len-dinh-bach-ma-o-hue-van-te-liet-192261118063312729.htm), and [Tiền Phong, 7 December 2026](https://tienphong.vn/duong-len-dinh-bach-ma-bao-gio-het-dut-doan-post1900916.tpo) describe road damage, motor-vehicle interruption and a roughly 600 m walking bypass. Precise coordinates, bypass geometry, current pedestrian permission and sufficient reopening evidence were not obtained. WARN_ONLY; keep Km6/Km9+500/Km12 distinct and do not invent a detour. These articles are research references; automated operational collection rights have not been established.

## 5. Acceptance and limitations

Historical results do not establish acceptance of later changes. Synthetic PASS results establish the tested controls only, not real field conditions.

| Test group | Outcome and evidence |
|---|---|
| 14 December regression | PASS 740: API Jest 428, web Vitest 294, Node 17 and PostGIS 1 (335 ms); both TypeScript checks passed. Overlapping runs are not additive. |
| Full schema/guards, MapTiler HTTP, independent copy and concurrent writes | PASS 4/4, 13.309 s in ctms_p11_1797239546567_test. Six operations waited on the restriction lock and then returned 409, covering four Route representations, approval and Trip creation. Synthetic ongoing Trip and package metadata were preserved. |
| Evidence/water segments | PASS synthetic PostGIS 1/1, 83 ms (10.859 s total); correct Host/hash and crossing on segment two; not evidence of a current usable bridge. |
| Graph, survey, eligibility, mocked UI | PASS in historical targeted runs: API 184/184 then 41/41; web 49/49 in a related run; not additive. Coverage includes disconnected graphs, missing endpoints, unsupported shortcuts, access restrictions, unavailable sources, forms and permission scope. |
| 16 December closure rerun | PASS 1/1, 1,657 ms (12.539 s total). Synthetic, no modifications to real Trips. |
| New Host receives a new external Route | PARTIALLY_VERIFIED: Bạch Mã probe and local screenshots; automated browser workflow has not completed. Two distinct choices with geometry, not confirmed legally authorized Routes. |
| Real NestJS/PostGIS browser | FAIL in 16 December runs: PATCH timeout, intercepted click from modal, undefined assertion, then NO_EXTERNAL_CANDIDATE (MapTiler NO_START, Overpass HTML/502/timeout). The latest probe returned two candidates but no new E2E PASS was recorded. |
| Locked ZIP content | BLOCKED NO_LOCKED_PACKAGES in local environment, distinct from the synthetic metadata PASS. |
| Real unmapped trail, bridge, permit and reopening | BLOCKED by survey/access/permit evidence and current conditions. Synthetic reopening removed only matching restrictions and passed. |
| Operational worker, new revision gate, dated permits, ZIP rehash and reload after real save | NOT_TESTED end to end. Do not activate new policies before verification. |
| Current UI, Admin sidebar, DNS and Jest handles | Code changed to a single-map layout, NaN handling and source warnings; new regressions and E2E remain required. The earlier 4/4 run had an open-handle warning; no forceExit. Not all outstanding resources are confirmed resolved. |

**Capability decisions:** GO for evidence-supported MapTiler draft suggestions and the verified access guards, with unknowns disclosed. CONDITIONAL GO for automatic network discovery, terrain, water, evidence, monitoring and the controlled avoidance capability. NO-GO for safety certification, confirmed permit authorization, genuine trekking detours, nationwide coverage or production release. Verify provider policies/attribution, geographic accuracy, real browser workflow and policy enforcement before release. No additional development phase is required merely to close this document.

## 6. Reproduction commands (PowerShell, repository root)

Use local test data and environments, never production databases. These are reproduction commands, not new execution results. Do not manipulate seed data to obtain a pass.

```powershell
# Node diagnostics
node --test scripts/phase01-providers.test.cjs scripts/phase01-trek.test.cjs

# API: route, safety, trip, package and notification regressions
pnpm --filter @ctms/api exec jest --runInBand --detectOpenHandles route-safety/ trekking-routes/ trips.service.spec offline-packages.worker.spec in-app-notifications/
pnpm --filter @ctms/api exec tsc --noEmit --incremental false -p tsconfig.json

# Web: planner, editor, safety and Admin
pnpm --filter @ctms/web exec vitest run trekking-routes route-safety admin-layout in-app-notifications
pnpm --filter @ctms/web exec tsc -b

# Bounded live provider probe (no nationwide refresh)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
node --env-file=.env scripts/check-trails.cjs "Vườn quốc gia Bạch Mã"
node --env-file=.env scripts/check-water.cjs

# Full schema/API integration; the runner creates an isolated *_test DB
node --env-file=.env scripts/phase11-acceptance.cjs

# Real browser: install Chromium first; isolated API/PostGIS and real MapTiler
$env:CTMS_EXTERNAL_DESTINATION="Vườn quốc gia Bạch Mã"
node --env-file=.env scripts/phase11-acceptance.cjs --browser-only
Remove-Item Env:CTMS_EXTERNAL_DESTINATION

# Targeted checks when needed (do not repeat after full integration unnecessarily)
node --env-file=.env scripts/phase11-acceptance.cjs --eligibility-only
node --env-file=.env scripts/phase11-acceptance.cjs --closure-only
node --env-file=.env scripts/verify-locked-zips.cjs
```

For provider re-investigation only, run `node --env-file=.env scripts/phase01-providers.cjs $out`, where `$out` is a JSONL file in TEMP. Do not repeat successful probes just because the documents were consolidated. Historical script/test names are retained for command compatibility; reports are no longer separated by phase.
