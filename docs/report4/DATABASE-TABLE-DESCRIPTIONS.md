# Database Table Descriptions

## CTMS-069 answer storage

Online answers use `ai_answers`, unique by account and request ID. A persisted row carries question (nullable for legacy rows), answer text, ordered retrieval evidence, cited chunk IDs, provider and reported model identifier, prompt version, retrieval configuration version, and creation/expiry times. The reported model may be an alias. For `ctms-069-grounded-v2`, the answer column contains verified synthesis and the source response resolves its actual cited IDs from retained metadata. The request lease remains in `ai_answer_request_limits`. The Flutter chat keeps its transcript in memory under the current Camper session. A Local turn has no server answer ID and creates no server answer row. Verified model files live separately from Trip packages in private application support storage.

## CTMS-072 feedback storage

| Table | Description |
| --- | --- |
| `ai_answer_feedback` | One row per owner and Online `answer_id`, or per owner, installation and Local answer ID. Stores rating, Unsafe flag, optional reason, report time and review status for Unsafe. Only Local rows carry `local_evidence` with exact question/answer and optional model or used-package identifiers. Online rows follow answer expiry. Local rows expire 30 days from initial acceptance. |
| `ai_answer_feedback_mutations` | Idempotency and revision receipts keyed by owner and mutation ID, with unique owner/client feedback/revision. Holds accepted acknowledgment and request hash. Deleting the feedback cascades to its receipts. |

## Inference trace and investigation data

| Logical record | Description |
| --- | --- |
| Inference Trace (CTMS-069) | `ai_answers.generation.trace` stores Online execution details and shares answer expiry. For Local turns, CTMS-072 stores the optional trace of the selected turn in `ai_answer_feedback.local_evidence.localTrace`. A missing trace on a legacy row represents unavailable metadata. |
| `ai_investigation_cases` | One case per original actionable feedback identity. Holds the selected-turn snapshot, report, review and technical statuses, reviewer/time, resolution and optimistic version. Original feedback and answer UUIDs are lineage references without cascading foreign keys. Approved cleanup can remove snapshot, feedback reason and report while retaining lineage. |
| `ai_investigation_jobs` | Durable accepted-feedback work, unique by feedback and mutation. Stores priority, accepted rating, bounded attempt state, availability and a worker lease. A case points to its latest applicable job. |
| `ai_investigation_groups`, `ai_investigation_members` | Issue groups and membership keyed by case and issue index. The group key identifies a reproducible shared issue or a singleton. A case remains traceable to its original feedback identity. |
| `ai_investigation_history`, `audit_logs` | History links each investigation action and version to the existing audit entry. Restricted history retains the manual engineering reference, verification scope/results and resolution note. The general audit entry records state changes and attribution. |
| `ai_feedback_quality_signals` | UTC-day tally of effective Useful-only changes. Contains aggregate counts without selected-turn text or account identity. |

See the [trace data contract](../features/CTMS-069-Implementation.md#inference-trace-extension-design) and [investigation storage design](../features/CTMS-073-Investigation-Design.md#investigation-snapshot-and-retention).

## CTMS-119 package publication and Camper preparation

| Table | Description |
| --- | --- |
| `offline_package_impacts` | Durable source-change references unique per Trip. Core changes retain entity and transaction context. Hotspot references identify the audited corrective action. The impact links to the existing generation job, which records its outcome and references the immutable READY package when successful. |
| `offline_package_camper_acknowledgements` | One authenticated Camper confirmation per Trip, applicable required or locked package identity, and notice policy version. A null package identity represents the context without a requirement or lock. Stores server confirmation time and links to the Camper, Trip and applicable package. Confirmation is audited independently of device reports and departure state. |

The following baseline table provides technical and functional descriptions for the CTMS schema. Feature-specific additions are documented below and must be read together with their migrations.

| No | Table | Description |
| :---: | :--- | :--- |
| **01** | `users` | Stores core identity, profile details, credentials, and account statuses for all platform actors (Camper, Host, Porter, Admin), including emergency contact information. |
| **02** | `user_medical_profiles` | Maintains individual medical and physical profiles (blood type, allergies, medical notes, fitness, trekking experience) used for emergency response upon user consent. |
| **03** | `devices` | Tracks user mobile devices, registered push notification tokens, and last active timestamps for push delivery and session management. |
| **04** | `refresh_tokens` | Manages hashed session refresh tokens per user device to support secure JWT authentication cycles and token revocation. |
| **05** | `otp_codes` | Handles temporary one-time passcodes for authentication verification (registration, phone verification, password reset) with expiry and attempt counting. |
| **06** | `trekking_routes` | Host-owned internal routes with geography LineString SRID 4326, computed length, difficulty, manually entered duration and approval status. Start and finish derive from line coordinates. |
| **07** | `checkpoints` | Defines designated milestone points, rest areas, and spatial monitoring coordinates along a specific trekking route. |
| **08** | `route_danger_zones` | Host-defined Point-with-radius or Polygon route context. The implementation name supersedes the earlier conceptual name route_hazard_areas; ownership, DRAFT creation and audits remain in the route domain. |
| **09** | `trips` | Manages scheduled camping and trekking expeditions organized by Hosts based on approved routes, including capacity, pricing, schedules, and policies. |
| **10** | `trip_waypoints` | Defines planned operational stops and itinerary milestones during a trip (start, meal, checkpoint, overnight, finish) with scheduled arrival times. |
| **11** | `trip_media` | Catalogs promotional media, route imagery, and video URLs associated with specific trips for user catalog browsing. |
| **12** | `bookings` | Tracks camper reservation records for trips, capturing party sizes, total amounts, booking life-cycles, and payment statuses. |
| **13** | `booking_members` | Records individual participants under a booking, capturing traveler details and immutable medical profile snapshots for safety compliance. |
| **14** | `porter_profiles` | Holds porter qualifications, certifications, outdoor skill sets, availability statuses, experience years, and cumulative performance ratings. |
| **15** | `porter_requests` | Handles hiring invitations and service requests sent by Hosts or Campers to Porters for specific trips, along with acceptance/rejection statuses. |
| **16** | `porter_assignments` | Manages confirmed porter deployments and duty roles on scheduled trips following accepted service requests. |
| **17** | `equipment` | Inventories camping and trekking gear available for rent (tents, sleeping bags, trekking poles) along with rental pricing, deposits, and stock levels. |
| **18** | `equipment_reservations` | Manages gear rental orders tied to trip bookings, tracking item reservation windows, pickup, and return statuses. |
| **19** | `offline_packages` | Packages versioned offline bundle datasets (vector maps, route coordinates, hazard polygons) for mobile synchronization in zero-connectivity areas. |
| **20** | `gps_logs` | Logs real-time geographic breadcrumbs (latitude, longitude, altitude, accuracy, battery levels) transmitted from hiker devices for tracking and safety. |
| **21** | `sync_batches` | Coordinates offline-to-online data synchronization batches from mobile clients with idempotency keys and sync record statistics. |
| **22** | `weather_snapshots` | Captures historical and forecasted meteorological data (temperature, rainfall, wind speed, humidity, storm probability) along trekking routes. |
| **23** | `weather_rules` | Stores configurable decision rules, formula thresholds, and risk criteria used to assess weather safety levels for trekking corridors. |
| **24** | `weather_risk_assessments` | Records automated weather risk evaluations generated from meteorological snapshots and rules, assigning risk scores, levels, and safety recommendations. |
| **25** | `survival_documents` | Archives wilderness survival handbooks, safety protocols, and outdoor medical guides serving as the source knowledge base for AI assistance. |
| **26** | `knowledge_chunks` | Stores chunked and vector-embedded survival text passages enabling semantic search and Retrieval-Augmented Generation (RAG) queries. |
| **27** | `ai_conversations` | Tracks interactive AI chat sessions between hikers and the on-trip AI assistant during preparation or wilderness navigation. |
| **28** | `ai_messages` | Records individual prompt and response messages within AI conversations, including retrieved context references and response confidence scores. |
| **29** | `user_preferences` | Stores explicit camper preferences regarding route difficulty, trip duration, preferred regions, activities, and group sizes for personalized suggestions. |
| **30** | `trip_recommendations` | Stores algorithmic trip recommendation scores and contextual rationale generated for individual campers based on their historical profiles. |
| **31** | `reviews` | Captures post-trip ratings and narrative feedback submitted by campers for trips, hosts, or porters. |
| **32** | `review_ai_analysis` | Stores AI-analyzed review insights, extracting sentiment classifications, discussed key topics, and summary abstracts. |
| **33** | `reputation_scores` | Maintains aggregated reputation metrics and average star ratings for hosts and porters across all completed engagements. |
| **34** | `demand_insights` | Stores aggregated regional outdoor demand analytics, season trends, and suggested tour types to assist hosts in commercial trip planning. |
| **35** | `payments` | Records payment transaction records, gateway payment references, and settlement statuses for camper bookings. |
| **36** | `payment_holds` | Implements financial escrow holds on booking funds, enforcing retention conditions until trip milestones or refund windows elapse. |
| **37** | `settlements` | Computes comprehensive trip financial reconciliations, balancing gross revenue, cancellations/refunds, platform commissions, and net host dues. |
| **38** | `host_payouts` | Manages disbursement transactions and banking payout records transferring finalized settlement proceeds to trip hosts. |
| **39** | `sos_alerts` | Records emergency SOS distress signals triggered by hikers, containing live coordinates, battery life, emergency categorization, and lifecycle states. |
| **40** | `incidents` | Manages formal incident resolution cases stemming from SOS alarms or on-trail reports, tracking assigned handlers, incident statuses, and resolution notes. |
| **41** | `notifications` | Manages multi-channel user alerts (trip updates, booking deadlines, weather warnings, SOS broadcast alerts) and delivery/read statuses. |
| **42** | `audit_logs` | Provides immutable security audit logging of critical actions, entity changes, actor identities, and metadata for compliance and traceability. |
| **43** | `safety_events` | Stores route-deviation and GPS-quality transitions detected on hiker devices (OFF_ROUTE, ON_ROUTE_RECOVERED, GPS_DEGRADED, GPS_RESTORED) with the original client context (event time, location, accuracy, distance to route, offline flag), the authoritative route and route/package/config versions, and the server receipt time; idempotent by client UUID. |


## Route Safety v2 additions

Migration `1793270000000-CreateExternalSafetyFeatures` adds the following independent external-data store. Existing Route and Incident writes are unchanged. Migration `1793270000001-IndexIncidentSafetyLocation` adds a partial geography GiST index to positioned Trip incidents.

| Table | Data and constraints |
| --- | --- |
| `external_safety_features` | UUID id; unique `(source, external_id)`; canonical source type, source reference and permission reference; hazard type/severity; nonempty valid geography Point/LineString/Polygon/MultiPolygon SRID 4326; geometry role; description; observed/issued/fetched/valid-from/valid-until/updated timestamptz; lifecycle/verification; optional accuracy meters; raw JSON. GiST geometry and validity indexes. |
| `safety_import_rejections` | UUID id; source and permission reference; input record index; sanitized reason; raw JSON; rejection timestamptz. Quarantines invalid records without aborting valid siblings. Access remains server-side/Admin. |

Freshness is calculated on read using the provider validity or configured age from observation/issue time. `fetched_at` cannot renew a historical/current event. The canonical analysis view merges these rows with `route_danger_zones` and authorized `trip_incidents` without creating copies. See `docs/business-rules/route-safety-v2.md` BR-397, BR-399, BR-401, BR-403, BR-405, BR-407, BR-408, BR-409, BR-410, BR-411.

## Trip and Host reviews — CTMS-387

Migration `1793490000000-CreateTripReviews` adds two feature-owned tables:

| Table | Data and constraints |
| --- | --- |
| `trip_reviews` | UUID id; Booking, Booking Member, reviewer, Trip and actual Host UUID references with ON DELETE RESTRICT; target `trip` or `host` and matching target ID; integer rating 1–5; nullable comment up to 2,000 characters; positive current revision; created/updated timestamptz. Unique `(reviewer_id, member_id, target)` prevents duplicate ratings for one participation/target. Booking/reviewer index supports own review context. |
| `trip_review_revisions` | Composite PK `(review_id, revision)`; RESTRICT reference to current review; rating/comment snapshot for every revision starting at 1; recorded timestamptz. Preserves original and edited review evidence for later moderation/AI traceability. |

Owner writes are limited to the original 72-hour window after `bookings.completed_at`, with verified completed participation. Current content, revision and minimal audit are transactional. These tables do not replace numeric reputation with AI output and do not implement content-report target actions. See `docs/features/ctms-387-trip-host-reviews.md`.


CTMS-388 amendment: `trip_reviews.images` and `trip_review_revisions.images` store up to five image URL snapshots as JSONB. `trip_review_uploads` records uploader identity and URL. Creation closes 72h after completion; editing closes 24h after initial submission.


## CTMS-411 — Derived Trip Review Analysis

Additive migration: `1793900000000-CreateTripReviewAnalyses`; original reviews/revisions are unchanged.

| Table | Purpose and invariants |
| --- | --- |
| `trip_review_analysis_controls` | Trip PK and DB-clock last batch timestamp; serializes creation and cooldown |
| `trip_review_analysis_batches` | Trip/requester/configuration/status/timestamps; partial unique index permits one pending/running batch per Trip |
| `trip_review_analysis_items` | Unique review/revision/provider/model/config/prompt; immutable source revision FK, derived content, bounded attempts and fenced lease |
| `trip_review_analysis_batch_items` | Membership plus frozen terminal status/error and attempt range for stable historical progress |
| `trip_review_analysis_attempts` | Numbered, timestamped attempts, lease token, outcome and sanitized error code; no review text |
| `trip_review_analysis_slots` | Two fixed globally shared worker lease slots |
| `trip_review_analysis_suppressions` | Sticky per-review privacy suppression; blocks future analysis after derived erasure |

All operational timestamps are timestamptz. Derived source FKs cascade only when source deletion is otherwise permitted. Ordinary reports do not delete source or analysis history. Admin privacy erasure is the explicit exception for derived content and hashes. Ratings and reputation remain independent of AI results.
