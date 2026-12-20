import 'dart:async';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/api/api_client.dart';
import '../../auth/application/auth_controller.dart';
import '../../auth/domain/user_role.dart';
import '../../camper/application/ai_feedback_queue.dart';
import '../../camper/profile/data/camper_health_profile_repository.dart';
import '../../checkpoint_arrivals/application/checkpoint_arrival_controller.dart';
import '../../checkpoint_arrivals/application/checkpoint_arrival_sync.dart';
import '../../checkpoint_arrivals/data/checkpoint_arrival_api.dart';
import '../../checkpoint_arrivals/data/checkpoint_arrival_store.dart';
import '../../checkpoint_arrivals/domain/checkpoint_arrival_models.dart';
import '../../gps_tracking/application/gps_log_sync.dart';
import '../../gps_tracking/application/gps_tracking_controller.dart';
import '../../gps_tracking/data/gps_log_store.dart';
import '../../gps_tracking/data/gps_tracking_api.dart';
import '../../gps_tracking/domain/gps_tracking_models.dart';
import '../../danger_zone_proposals/application/danger_zone_report_queue.dart';
import '../../incidents/application/incident_sync.dart';
import '../../incidents/data/incident_store.dart';
import '../../incidents/data/incidents_api.dart';
import '../../incidents/domain/trip_incident.dart';
import '../../route_deviation/application/route_deviation_controller.dart';
import '../../route_deviation/application/safety_event_sync.dart';
import '../../route_deviation/data/route_deviation_api.dart';
import '../../route_deviation/data/route_deviation_store.dart';
import '../../route_deviation/domain/route_deviation_models.dart';
import '../../sos/application/sos_sync.dart';
import '../../sos/data/sos_api.dart';
import '../../sos/data/sos_store.dart';
import '../../sos/domain/sos_alert.dart';
import '../data/offline_medical_store.dart';
import 'connectivity_source.dart';

/// Maximum backoff wait in seconds (5 minutes) - BR-245.
const maxBackoffSeconds = 300;
const baseBackoffSeconds = 5;
const maxConsecutiveRetries = 8;

class ReconnectionSyncCoordinator extends ChangeNotifier {
  ReconnectionSyncCoordinator({
    required this.connectivitySource,
    required this.incidentStore,
    required this.incidentsApi,
    this.sosStore,
    this.sosApi,
    this.gpsStore,
    this.gpsApi,
    this.safetyEventStore,
    this.safetyEventApi,
    this.checkpointStore,
    this.checkpointApi,
    this.medicalStore,
    this.healthProfileRepository,
    this.feedbackQueue,
    this.dangerReportQueue,
    DateTime Function()? clock,
    bool autoStart = true,
  }) : _clock = clock ?? DateTime.now {
    _connectivitySub = connectivitySource.onConnectivityChanged.listen(_handleConnectivityChange);
    _dangerCommits = dangerReportQueue?.commits ?? 0;
    dangerReportQueue?.addListener(_onDangerChanged);
    _feedbackCommits = feedbackQueue?.commits ?? 0;
    feedbackQueue?.addListener(_onFeedbackChanged);
    if (autoStart) {
      _init();
    }
  }

  final ConnectivitySource connectivitySource;
  final IncidentStore incidentStore;
  final IncidentsApi incidentsApi;
  final SosStore? sosStore;
  final SosApi? sosApi;
  final GpsLogStore? gpsStore;
  final GpsTrackingApi? gpsApi;
  final RouteDeviationStore? safetyEventStore;
  final RouteDeviationApi? safetyEventApi;
  final CheckpointArrivalStore? checkpointStore;
  final CheckpointArrivalApi? checkpointApi;
  final OfflineMedicalStore? medicalStore;
  final CamperHealthProfileRepository? healthProfileRepository;
  final AiFeedbackQueue? feedbackQueue;
  final DangerZoneReportQueue? dangerReportQueue;
  int _dangerCommits = 0;
  final DateTime Function() _clock;

  bool _isOnline = false;
  bool _isSyncing = false;
  bool _disposed = false;
  int _consecutiveFailures = 0;
  int _feedbackFailures = 0;
  int _feedbackCommits = 0;
  bool _feedbackRequested = false;
  DateTime? _lastSyncAt;
  String? _lastError;
  Timer? _retryTimer;
  StreamSubscription<bool>? _connectivitySub;

  bool get isOnline => _isOnline;
  bool get isSyncing => _isSyncing;
  int get consecutiveFailures => _consecutiveFailures;
  DateTime? get lastSyncAt => _lastSyncAt;
  String? get lastError => _lastError;
  bool get hasActiveRetryTimer => _retryTimer != null && _retryTimer!.isActive;

  void _changed() {
    if (!_disposed) notifyListeners();
  }

  void _init() {
    unawaited(() async {
      _isOnline = await connectivitySource.isConnected();
      _changed();
      if (_isOnline) {
        unawaited(synchronizeAll(resetGpsBackoff: true));
      }
    }());
  }

  /// Triggered whenever connectivity changes.
  /// When connectivity returns (offline -> online), starts automatic synchronization (PB AC-1, BR-243).
  void _handleConnectivityChange(bool online) {
    final wasOffline = !_isOnline;
    _isOnline = online;
    _changed();

    if (online && wasOffline) {
      // Reconnection detected: cancel any pending backoff timer and sync immediately
      _cancelRetryTimer();
      _consecutiveFailures = 0;
      _feedbackFailures = 0;
      unawaited(synchronizeAll(resetGpsBackoff: true));
    }
  }

  /// Calculates bounded exponential backoff duration (PB AC-5, BR-245).
  Duration calculateBackoff(int attempts) {
    final exp = min(attempts, 6);
    final seconds = min(maxBackoffSeconds, baseBackoffSeconds * pow(2, exp).toInt());
    return Duration(seconds: seconds);
  }

  void _cancelRetryTimer() {
    _retryTimer?.cancel();
    _retryTimer = null;
  }

  void _scheduleRetry({bool feedbackPending = false}) {
    if (_disposed || !_isOnline) return;
    if (_consecutiveFailures >= maxConsecutiveRetries && !feedbackPending) {
      _lastError = 'Đã vượt quá số lần thử lại tối đa. Vui lòng thử lại thủ công.';
      _changed();
      return;
    }

    _cancelRetryTimer();
    final delay = feedbackPending
        ? Duration(seconds: min(60, calculateBackoff(_feedbackFailures).inSeconds))
        : calculateBackoff(_consecutiveFailures);
    _retryTimer = Timer(delay, () {
      if (!_disposed && _isOnline) {
        unawaited(synchronizeAll());
      }
    });
  }

  /// A newly committed feedback can arrive while safety sync is in flight.
  void _requestFeedbackSync() {
    if (_disposed || !_isOnline) return;
    _feedbackRequested = true;
    if (!_isSyncing) unawaited(synchronizeAll());
  }

  void _onDangerChanged() {
    final commits = dangerReportQueue?.commits ?? 0;
    if (commits == _dangerCommits) return;
    _dangerCommits = commits;
    _requestFeedbackSync();
  }

  void _onFeedbackChanged() {
    final commits = feedbackQueue?.commits ?? 0;
    if (commits == _feedbackCommits) return;
    _feedbackCommits = commits;
    _requestFeedbackSync();
  }

  /// Enforces BR-230 / PB AC-8: Sensitive medical data invalidated by revoked consent
  /// must be purged/locked immediately so it is never reauthorized through offline sync.
  Future<void> _enforceConsentPolicy() async {
    if (medicalStore == null) return;
    try {
      if (healthProfileRepository != null) {
        final profile = await healthProfileRepository!.getProfile();
        if (!profile.consent.isConsentGranted) {
          await medicalStore!.setConsentActive(false);
          await medicalStore!.purgeMedicalData();
          return;
        }
      }
      final isActive = await medicalStore!.isConsentActive();
      if (!isActive) {
        await medicalStore!.purgeMedicalData();
      }
    } catch (_) {
      // Do not block operational sync on consent check network failure
    }
  }

  /// Synchronizes all pending data across all active trips.
  /// Enforces strict deterministic priority order per BR-257, PB AC-4, PB AC-5:
  /// 1. Consent check & purge (BR-230)
  /// 2. PRIORITY 1: SOS Alerts (Emergency / Highest Priority)
  /// 3. PRIORITY 2: Incidents & Hazard Events
  /// 4. PRIORITY 3: Ordinary GPS Telemetry Logs
  ///
  /// [resetGpsBackoff] is set on reconnection and on start-up: pending GPS logs
  /// are retried immediately instead of waiting for the backoff they earned
  /// while offline. Unlike [force], it never re-sends already synced records.
  Future<void> synchronizeAll({bool force = false, bool resetGpsBackoff = false}) async {
    if (_isSyncing || _disposed) return;
    _isSyncing = true;
    _feedbackRequested = false;
    _changed();

    bool hasErrors = false;
    String? latestError;

    try {
      if (!_isOnline) {
        _isOnline = await connectivitySource.isConnected();
      }

      // 1. Consent check & purge (BR-230)
      await _enforceConsentPolicy();

      final tripIds = <String>{};

      // 2. PRIORITY 1: Synchronize SOS Alerts (PB AC-4, PB AC-5, BR-257 - Highest priority)
      if (sosStore != null && sosApi != null) {
        final sosAlerts = await sosStore!.readAll();
        for (final alert in sosAlerts) {
          tripIds.add(alert.tripId);
          if (!force && alert.syncState == SosSyncState.synced) {
            continue;
          }

          try {
            final updated = await synchronizeSosAlert(
              alert,
              sosApi!,
              _clock(),
            );
            await sosStore!.put(updated);
            if (updated.error != null || updated.syncState == SosSyncState.failed) {
              hasErrors = true;
              latestError = updated.error;
            }
          } catch (e) {
            hasErrors = true;
            latestError = e.toString();
          }
        }
      }

      // 3. PRIORITY 2: Synchronize incidents & safety hazard events (BR-257)
      final incidents = await incidentStore.read();
      for (final incident in incidents) {
        tripIds.add(incident.tripId);
        if (!force &&
            incident.syncState == IncidentSyncState.synced &&
            incident.mediaState == IncidentMediaState.none) {
          continue;
        }

        try {
          final updated = await synchronizeIncident(
            incident,
            incidentsApi,
            _clock(),
          );
          await incidentStore.put(updated);
          if (updated.error != null ||
              updated.syncState == IncidentSyncState.failed ||
              updated.mediaState == IncidentMediaState.failed) {
            hasErrors = true;
            latestError = updated.error;
          }
        } catch (e) {
          hasErrors = true;
          latestError = e.toString();
        }
      }

      final dangerPending = _isOnline && !_disposed
          ? await dangerReportQueue?.flush() == true : false;

      // Trips whose only offline data is GPS telemetry (no SOS or incident) must
      // still be synchronized, including Trips that already ended.
      tripIds.addAll(await _tripsWithPendingGps());

      // 4. PRIORITY 3: Synchronize GPS logs and Route Deviation events per trip (BR-257)
      for (final tripId in tripIds) {
        if (safetyEventStore != null && safetyEventApi != null) {
          try {
            final updatedRecord = await synchronizeSafetyEvents(
              tripId: tripId,
              store: safetyEventStore!,
              api: safetyEventApi!,
              now: _clock(),
            );
            if (updatedRecord.events.any((e) => e.error != null || e.syncState == SafetyEventSyncState.failed)) {
              hasErrors = true;
              final failed = updatedRecord.events.firstWhere((e) => e.error != null || e.syncState == SafetyEventSyncState.failed);
              latestError = failed.error ?? failed.rejectionReason;
            }
          } catch (e) {
            hasErrors = true;
            latestError = e.toString();
          }
        }

        if (checkpointStore != null && checkpointApi != null) {
          try {
            if (force) {
              await checkpointStore!.update(
                tripId,
                (current) => current.copyWith(
                  arrivals: [
                    for (final a in current.arrivals)
                      a.syncState == CheckpointSyncState.paused
                          ? a.resetForRetry()
                          : a,
                  ],
                ),
              );
            }
            final updatedArrivals = await synchronizeCheckpointArrivals(
              tripId: tripId,
              store: checkpointStore!,
              api: checkpointApi!,
              now: _clock(),
              isOnline: _isOnline,
            );
            if (updatedArrivals.failedCount > 0) {
              hasErrors = true;
              final failed = updatedArrivals.arrivals.firstWhere(
                (a) => a.syncState == CheckpointSyncState.failed || a.lastError != null,
              );
              latestError = failed.lastError ?? failed.rejectionReason?.wireValue;
            }
          } catch (e) {
            hasErrors = true;
            latestError = e.toString();
          }
        }

        if (gpsStore != null && gpsApi != null) {
          try {
            if (force || resetGpsBackoff) {
              await gpsStore!.update(
                tripId,
                (current) => [
                  for (final log in current)
                    log.syncState == GpsLogSyncState.pending
                        ? log.delivery(syncState: GpsLogSyncState.pending, attempts: log.attempts)
                        : log,
                ],
              );
            }
            final updatedLogs = await synchronizeGpsLogs(
              tripId: tripId,
              store: gpsStore!,
              api: gpsApi!,
              now: _clock(),
            );
            if (updatedLogs.any((l) => l.error != null || l.syncState == GpsLogSyncState.failed)) {
              hasErrors = true;
              final failed = updatedLogs.firstWhere((l) => l.error != null || l.syncState == GpsLogSyncState.failed);
              latestError = failed.error ?? failed.rejectionReason;
            }
          } catch (e) {
            hasErrors = true;
            latestError = e.toString();
          }
        }
      }

      // Ratings and unsafe reports are delivered after SOS and safety telemetry.
      final feedback = _isOnline && !_disposed ? await feedbackQueue?.flush() : null;
      final feedbackPending = feedback?.retry == true || dangerPending;
      if (feedbackPending) {
        _feedbackFailures++;
      } else {
        _feedbackFailures = 0;
      }
      if (feedback?.rejected == true) {
        latestError ??= 'Có phản hồi về câu trả lời AI không gửi được.';
      }
      if (hasErrors) {
        _consecutiveFailures++;
        _lastError = latestError ?? 'Không thể hoàn tất đồng bộ.';
        _scheduleRetry(feedbackPending: feedbackPending);
      } else {
        _consecutiveFailures = 0;
        _lastSyncAt = _clock();
        _lastError = latestError;
        if (feedbackPending) {
          _scheduleRetry(feedbackPending: true);
        } else {
          _cancelRetryTimer();
        }
      }
    } catch (e) {
      _consecutiveFailures++;
      _lastError = e.toString();
      _scheduleRetry();
    } finally {
      _isSyncing = false;
      _changed();
      if (_feedbackRequested) _requestFeedbackSync();
    }
  }

  Future<Set<String>> _tripsWithPendingGps() async {
    final store = gpsStore;
    if (store == null || gpsApi == null) return {};
    final pending = <String>{};
    try {
      for (final tripId in await store.tripIds()) {
        final logs = await store.read(tripId);
        if (logs.any((log) => log.syncState == GpsLogSyncState.pending)) {
          pending.add(tripId);
        }
      }
    } catch (_) {
      // A broken local buffer must not block SOS, incident or other Trips' sync.
    }
    return pending;
  }

  /// Synchronize a specific trip's data.
  Future<void> synchronizeTrip(String tripId, {bool force = false}) async {
    if (_isSyncing || _disposed) return;
    _isSyncing = true;
    _changed();

    try {
      if (!_isOnline) {
        _isOnline = await connectivitySource.isConnected();
      }

      await _enforceConsentPolicy();

      // 1. SOS alerts for this trip (BR-257 - Priority 1)
      if (sosStore != null && sosApi != null) {
        final sosAlerts = await sosStore!.read(tripId);
        for (final alert in sosAlerts) {
          if (!force && alert.syncState == SosSyncState.synced) {
            continue;
          }
          final updated = await synchronizeSosAlert(alert, sosApi!, _clock());
          await sosStore!.put(updated);
        }
      }

      // 2. Incidents for this trip
      final allIncidents = await incidentStore.read();
      final tripIncidents = allIncidents.where((i) => i.tripId == tripId).toList();
      for (final incident in tripIncidents) {
        if (!force &&
            incident.syncState == IncidentSyncState.synced &&
            incident.mediaState == IncidentMediaState.none) {
          continue;
        }
        final updated = await synchronizeIncident(
          incident,
          incidentsApi,
          _clock(),
        );
        await incidentStore.put(updated);
      }

      if (_isOnline && !_disposed) await dangerReportQueue?.flush();

      // 3. Telemetry and route deviation events
      if (gpsStore != null && gpsApi != null) {
        if (force) {
          await gpsStore!.update(
            tripId,
            (current) => [
              for (final log in current)
                log.syncState == GpsLogSyncState.pending
                    ? log.delivery(syncState: GpsLogSyncState.pending, attempts: log.attempts)
                    : log,
            ],
          );
        }
        await synchronizeGpsLogs(
          tripId: tripId,
          store: gpsStore!,
          api: gpsApi!,
          now: _clock(),
        );
      }

      if (safetyEventStore != null && safetyEventApi != null) {
        await synchronizeSafetyEvents(
          tripId: tripId,
          store: safetyEventStore!,
          api: safetyEventApi!,
          now: _clock(),
        );
      }

      if (checkpointStore != null && checkpointApi != null) {
        if (force) {
          await checkpointStore!.update(
            tripId,
            (current) => current.copyWith(
              arrivals: [
                for (final a in current.arrivals)
                  a.syncState == CheckpointSyncState.paused
                      ? a.resetForRetry()
                      : a,
              ],
            ),
          );
        }
        await synchronizeCheckpointArrivals(
          tripId: tripId,
          store: checkpointStore!,
          api: checkpointApi!,
          now: _clock(),
          isOnline: _isOnline,
        );
      }

      _lastSyncAt = _clock();
      _lastError = null;
    } catch (e) {
      _lastError = e.toString();
    } finally {
      _isSyncing = false;
      _changed();
      if (_feedbackRequested) _requestFeedbackSync();
    }
  }

  @override
  void dispose() {
    _disposed = true;
    _cancelRetryTimer();
    _connectivitySub?.cancel();
    feedbackQueue?.removeListener(_onFeedbackChanged);
    dangerReportQueue?.removeListener(_onDangerChanged);
    super.dispose();
  }
}

final reconnectionSyncCoordinatorProvider = Provider<ReconnectionSyncCoordinator>((ref) {
  final user = ref.watch(authControllerProvider).valueOrNull;
  final userId = user?.id ?? 'anonymous';
  final connectivitySource = ref.watch(connectivitySourceProvider);
  final store = IncidentStore.create(userId);
  final incidentsApi = HttpIncidentsApi(ref.watch(apiClientProvider));
  final sosStore = ref.watch(sosStoreProvider);
  final sosApi = ref.watch(sosApiProvider);
  final gpsStore = ref.watch(gpsLogStoreProvider);
  final gpsApi = ref.watch(gpsTrackingApiProvider);
  final safetyEventStore = ref.watch(routeDeviationStoreProvider);
  final safetyEventApi = ref.watch(routeDeviationApiProvider);
  final checkpointStore = ref.watch(checkpointArrivalStoreProvider);
  final checkpointApi = ref.watch(checkpointArrivalApiProvider);
  final medicalStore = ref.watch(offlineMedicalStoreProvider);
  final isCamper =
      user != null &&
      (user.role == UserRole.camper || user.roles.contains(UserRole.camper));
  final healthRepo = isCamper
      ? ref.watch(camperHealthProfileRepositoryProvider)
      : null;

  final coordinator = ReconnectionSyncCoordinator(
    connectivitySource: connectivitySource,
    incidentStore: store,
    incidentsApi: incidentsApi,
    sosStore: sosStore,
    sosApi: sosApi,
    gpsStore: gpsStore,
    gpsApi: gpsApi,
    safetyEventStore: safetyEventStore,
    safetyEventApi: safetyEventApi,
    checkpointStore: checkpointStore,
    checkpointApi: checkpointApi,
    medicalStore: medicalStore,
    healthProfileRepository: healthRepo,
    feedbackQueue: ref.watch(aiFeedbackQueueProvider.notifier),
    dangerReportQueue: ref.watch(dangerZoneReportQueueProvider.notifier),
  );

  ref.onDispose(coordinator.dispose);
  return coordinator;
});
