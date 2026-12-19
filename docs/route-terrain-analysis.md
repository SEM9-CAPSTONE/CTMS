# Route terrain analysis

The Host route creation and draft editing form analyzes terrain in the background.
The form can fill the duration from the current estimate, including after geometry
edits, and preserves an explicit Host override. It shows a short inline validation
message beneath the duration input when it is below the CTMS minimum. The
creation and editing form omits the detailed route eligibility panel, while
retaining the map safety layers. Both creation and draft updates enforce the
minimum on the server.

## Configuration

- Local API: set `MAPTILER_API_KEY` in `services/api/.env` (or the root `.env`).
- Docker Compose API: set `MAPTILER_API_KEY` in the root `.env` or the environment.
- Use a key permitted for server-side requests. The existing browser map key can be
  restricted to website origins and return HTTP 403 from the backend. Keep browser
  restrictions in place and use a separate server key instead.
- Restart the API after changing environment variables.
- `ROUTE_TERRAIN_ROAD_ENABLED=false` disables optional road metadata lookup.
  This lookup reuses `ROUTE_SAFETY_OVERPASS_URL`, with a separate five-second
  deadline and bounded area/record/node counts. MapTiler remains the elevation source.
- `REDIS_URL` enables the shared seven-day result cache. If Redis is unavailable,
  analysis continues with a bounded in-process cache, lost on restart.

## Behavior

`POST /route-safety/terrain` requires Host authentication and accepts
`{ geometry: { type: "LineString", coordinates: [[longitude, latitude], ...] } }`.

The backend validates a nonzero WGS84 line with at most 10,000 vertices. It takes
samples approximately every 100 meters, capped at 200 per route, and requests up
to 50 elevations per MapTiler call with a 12-second total deadline. Each sampled
coordinate counts toward the provider quota. Requests for the same host and
geometry share an in-flight request and successful results are cached for seven
days. No automatic retry occurs for a failed provider call.

The response contains signed slope between samples, total ascent/descent, maximum
absolute sampled slope, profile, sample spacing, and estimated moving minutes.
Small elevation changes below 3 meters are accumulated with hysteresis to reduce
noise in ascent/descent totals. A failed, incomplete or unavailable provider
response never becomes a successful profile or a zero-meter ascent.

The form debounces geometry edits by 1.2 seconds. Changing duration alone reuses
the current profile and never triggers another elevation request. Geometry changes
immediately hide the previous profile and clearing the line removes the assessment.

The calculation follows TCVN 14602:2026, 14.3.5.2, Table 4 and formula (4):

- Horizontal hours: sum of each leg's kilometers divided by 4, 3 or 2 km/h for
  easy, moderate or hard walking surfaces.
- Vertical hours: total ascent / 200 plus total descent / 300, with heights in meters.
- Reference hours: the larger of horizontal/vertical hours plus 0.5 of the smaller.
- Round up to minutes only at the end. The 10 km moderate / 300 m ascent /
  200 m descent example yields 200 horizontal minutes, 130 vertical minutes,
  and a 265-minute reference result.

The standard defines an exertion index in hours. Choosing it as a minimum for
route saving is a CTMS business rule, not a minimum mandated by TCVN. Route time
does not include Trip waypoint activities, breaks or an automatic return trip.

Road metadata is conservatively matched to the start, midpoint and end of each
sample interval within 20 meters of a mapped walking way. Explicit surface AND
smoothness tags are required: even asphalt/concrete/paving-stone footways are
estimated EASY, even compacted/ground/dirt/earth/grass/fine-gravel ways MODERATE,
rough rock/stone/scree/sand/mud ways with uneven smoothness HARD. This mapping is
a CTMS estimation heuristic, not official terrain certification. Generic paved or
unpaved tags and the route difficulty dropdown do not establish a terrain class.
Unmatched, missing, conflicting or inaccessible metadata remains UNKNOWN.

Complete road coverage with elevation sampling no wider than 100 meters
continues to use the combined result as the saving minimum. Unknown road legs use
a provisional 4 km/h horizontal contribution and mark the result PARTIAL. With
adequately sampled elevation but incomplete road coverage, CTMS uses the larger
of horizontal and vertical minutes as its validation floor, rounded up. This
retains measured ascent and descent and classified walking legs without enforcing
the full partial estimate. For example, 13.98 km of unknown surface, 1,292 m up and
210 m down yields 535 estimated minutes and a 430-minute floor.
Missing or sparse elevation retains the distance-only 4 km/h validation floor.
Missing elevation remains null and marks the result DISTANCE_ONLY. These floors
are CTMS planning assumptions, not guaranteed achievable minimum times.

Long routes have coarser sampling and may miss short steep sections. Host
route drawing always uses pedestrian routing for new or changed segments.
Clicks outside the line extend the route from the last drawing point, in
click order. Clicking the orange line inserts an editable point without
changing its path.
Terrain, distance, water, and hazard analysis consume the complete validated
LineString made by joining the committed segments. CTMS estimates trekking
duration with its existing model.

Each smart segment uses MapTiler's pedestrian profile with a 75 m default snap
limit. Markers represent the committed endpoints. A shared endpoint must match
the existing coordinate within the provider's six-decimal rounding precision.
An incompatible result leaves the committed line intact and asks the Host to
adjust the point, retry, or cancel that change.
If a snapped endpoint exceeds 75 m, the editor identifies the affected drawing
point by number. Moving the only committed point after a failed first segment
retries routing to the destination already selected.
The editor removes duplicate coordinates at joins and keeps the shared
10,000-coordinate analysis limit. Saving and analysis pause during unresolved
geometry edits.

Dragging a point reroutes its adjacent segments. Deleting an internal point
reconnects its neighbors by road. Saved manual segments retain their existing
shape until changed. Undo restores the prior geometry and segment modes.

The existing optional JSON drawing metadata stores hybrid waypoints and
ordered segment IDs, modes, and end indices into the saved LineString.
The route save and analysis endpoints accept JSON bodies up to 2 MiB to
accommodate the geometry and its segment metadata. Older
routes retain their shape. The editor recovers old internal waypoints that
identify unique vertices in order. Routes without reliable segment boundaries
open as one preserved segment with editable endpoints. Mapped data may be
incomplete, especially for hiking trails. Hosts should check access and trail
conditions separately.

Provider contract: https://docs.maptiler.com/cloud/api/elevation/
Standard: https://images.vietnamtourism.gov.vn/vn/dmdocuments/2026/tcvn_14602_2026.pdf


## Spatial incident resolution and local alternatives

- Apply migration `1800800000000-SpatialIncidentResolution` after the existing Route Incident Discovery migration. The new nullable metadata columns do not rewrite signed access records.
- Keep `ROUTE_INCIDENT_DISCOVERY_ENABLED=true` for automatic proposal evaluation. Existing AI source-rights manifest still applies; a Tavily link alone cannot become a confirmed incident.
- `ROUTE_SPATIAL_REFERENCE_CATALOG` is optional operator-controlled JSON array of authorized reference records. Each record requires `scopeName` (canonical selected area / official policy scope), `kind` (`LANDMARK`, `ROAD_SECTION`, `AREA`, or `CHAINAGE`), `name`, WGS84 `geometry`, HTTPS `sourceUrl`, and an actual `permissionRef`. For discovery, provide `administrativeArea` and optional explicit `administrativeAliases`; `aliases` and `roadRef` are optional exact reference identifiers. Use no fixture records in real configuration.
- CHAINAGE requires a surveyed original directed LineString and a calibrated interval `chainage: {startMeters, endMeters, linearCalibration: true}`. Each interval must be linear with respect to measured length; split non-linear or discontinuous chainage into separate authorized intervals. Do not substitute the proposed trekking route. A signed notice may use `precision: "EXACT"` with `spatialReference: {kind:"CHAINAGE",name,roadRef,fromMeters,toMeters?}` instead of `geometry`. The existing official signature, authority, bounds and policy are still required. Missing/ambiguous reference data stays unresolved (policy boundary if available); unresolved records are not rewritten later.
- For advisory extraction, uniquely named mapped landmarks and explicit OSM milestone tags on the identified road may resolve a location if the confirmed administrative context and bounding box agree and the OSM reuse policy expressly permits this use. The MapTiler geocoded bounding box is approximate search scope, never a hazard footprint. The incident remains unverified independently of spatial precision.
- `ROUTE_OSM_REUSE_POLICY` must contain actual routing-data permission. Alternatives use pedestrian edges with explicit access tags, exact common graph nodes and compatible levels. Local replacement is tried before full routing within the available graph; the original route is never overwritten. Required saved waypoints and checkpoints must match unique existing vertices; otherwise automatic replacement is declined. Before returning a suggestion, PostGIS rechecks all route geometry/access and the existing MapTiler terrain and Route Safety services reassess the candidate. Partial coverage is not safety approval.
- Confirmed physical/foot gates are separate from commercial trip gates; no commercial-only red route edge. Missing rights or network/chainage/terrain data result in warnings and an editable draft, not a synthetic bypass.

Focused local checks (PowerShell, from repository root):

```powershell
pnpm --filter @ctms/api exec jest --runInBand spatial-incident.spec.ts local-rerouting.spec.ts route-planning.spec.ts
pnpm --filter @ctms/api exec jest --config ./test/jest-integration.json --runInBand route-access.integration-spec.ts
pnpm --filter @ctms/web exec vitest run src/features/trekking-routes/components/SpatialIncidentLayer.test.ts src/features/trekking-routes/components/RoutePlanner.test.tsx
```
Use only the integration database whose name ends in `_test`. Start the existing app stack after applying pending migrations as usual. For a destination with no authorized spatial reference data, verify the compact unresolved warning and absence of a fabricated marker or alternative. For an authorized signed obstruction on a known road, verify the marker/blocked edge, local alternative (if graph supports it), and rejection of original-route approval. For a commercial-only restriction, verify no red geometry and that the trip submission gate remains independent.
