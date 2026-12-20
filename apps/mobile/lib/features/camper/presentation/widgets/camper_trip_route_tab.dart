import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';

import '../../../../core/api/api_exception.dart';
import '../../../../core/theme/app_colors.dart';
import '../../../../core/theme/app_spacing.dart';
import '../../../../core/widgets/ctms_scaffold.dart';
import '../../../../core/widgets/ctms_section_card.dart';
import '../../../checkpoint_arrivals/application/checkpoint_arrival_controller.dart';
import '../../../gps_tracking/application/gps_tracking_controller.dart';
import '../../../incidents/domain/incident_snapshot.dart';
import '../../../incidents/presentation/incident_snapshot_notice.dart';
import '../../../offline_map/domain/offline_map_models.dart';
import '../../../offline_map/presentation/widgets/offline_map_canvas.dart';
import '../../../route_deviation/application/route_deviation_controller.dart';
import '../../../route_deviation/domain/route_deviation_models.dart';
import '../../data/camper_trip_route_data.dart';

class CamperTripRouteTab extends ConsumerStatefulWidget {
  const CamperTripRouteTab({
    super.key,
    required this.tripId,
    required this.phase,
    required this.canViewRoute,
    required this.enableTracking,
    required this.waypoints,
    required this.startsAt,
    required this.endsAt,
  });

  final String tripId;
  final CamperTripPhase phase;
  final bool canViewRoute;
  final bool enableTracking;
  final List<OfflineMapWaypoint> waypoints;
  final DateTime? startsAt;
  final DateTime? endsAt;

  @override
  ConsumerState<CamperTripRouteTab> createState() => _CamperTripRouteTabState();
}

class _CamperTripRouteTabState extends ConsumerState<CamperTripRouteTab> {
  final _canvasKey = GlobalKey<OfflineMapCanvasState>();

  @override
  Widget build(BuildContext context) {
    final phase = widget.phase;
    final tripId = widget.tripId;
    if (phase == CamperTripPhase.cancelled || !widget.canViewRoute) {
      return Center(
        child: Text(
          phase == CamperTripPhase.cancelled
              ? 'Lộ trình không khả dụng cho chuyến đã hủy.'
              : 'Lộ trình sẽ hiển thị sau khi đặt chỗ được xác nhận.',
        ),
      );
    }

    final preview = ref.watch(camperRoutePreviewProvider(tripId));
    final local = ref.watch(camperSavedRouteProvider(tripId));
    final saved = local.valueOrNull;
    final previewError = preview.error;
    final denied =
        previewError is ApiException &&
        [401, 403, 404, 409].contains(previewError.statusCode);
    final remote = denied ? null : preview.valueOrNull;
    final checkpoints = [...?(saved?.map.checkpoints ?? remote?.checkpoints)]
      ..sort(
        (a, b) => (a.routePosition ?? a.expectedArrivalOffset ?? 0).compareTo(
          b.routePosition ?? b.expectedArrivalOffset ?? 0,
        ),
      );
    final planned = saved?.map.route ?? remote?.route;
    final plannedDistance = planned == null ? null : _distance(planned.points);
    final startsAt = widget.startsAt;
    final endsAt = widget.endsAt;
    final duration = startsAt == null || endsAt == null
        ? null
        : endsAt.difference(startsAt);
    final ongoing = phase == CamperTripPhase.ongoing && widget.enableTracking;
    final completed = phase == CamperTripPhase.completed;
    final history = completed ? ref.watch(camperJourneyProvider(tripId)) : null;
    final journey = history?.valueOrNull;
    final track = [
      for (final point in journey?.samples ?? [])
        OfflineRoutePoint(latitude: point.latitude, longitude: point.longitude),
    ];
    final actualDuration = track.length < 2
        ? null
        : journey!.samples.last.eventTime.difference(
            journey.samples.first.eventTime,
          );
    final gps = ongoing
        ? ref.watch(gpsTrackingControllerProvider(tripId))
        : null;
    final detector = ongoing
        ? ref.watch(routeDeviationControllerProvider(tripId))
        : null;
    final arrivals = ongoing
        ? ref.watch(checkpointArrivalControllerProvider(tripId))
        : null;
    final reached =
        journey?.reached ??
        arrivals?.record.arrivals
            .map((arrival) => arrival.checkpointId)
            .toSet();
    final sample = gps?.status == GpsTrackingStatus.active
        ? gps?.lastSample
        : null;
    final location = OfflineMapLocationState(
      sample: sample,
      status: sample == null
          ? OfflineMapGpsStatus.checking
          : OfflineMapGpsStatus.ready,
    );
    final lostSignal =
        gps != null &&
        (gps.lastSample == null ||
            location.isStale(DateTime.now()) ||
            detector?.quality == GpsQualityState.degraded);
    final routeActive = detector?.status == RouteDeviationStatus.active;
    final offRoute =
        routeActive && detector?.navigation == RouteNavigationState.offRoute;
    final onRoute =
        routeActive &&
        !offRoute &&
        !lostSignal &&
        detector?.detector?.lastSampleValid == true &&
        detector?.detector?.offRouteCount == 0;
    final gpsLabel = switch (gps?.status) {
      GpsTrackingStatus.active
          when sample == null && gps?.lastSampleFailureAt == null =>
        'Đang tìm tín hiệu GPS…',
      GpsTrackingStatus.active =>
        lostSignal ? 'Mất tín hiệu GPS' : 'GPS đang ghi',
      GpsTrackingStatus.permissionDenied ||
      GpsTrackingStatus.permissionDeniedForever => 'Chưa cấp quyền GPS',
      GpsTrackingStatus.serviceDisabled => 'Mất tín hiệu GPS',
      GpsTrackingStatus.checking => 'Đang kiểm tra GPS…',
      _ => null,
    };
    final route =
        planned ??
        (track.length < 2
            ? null
            : OfflineRouteGeometry(routeId: tripId, points: track));
    final summary = [
      if (completed && track.length > 1)
        _kilometers(_distance(track))
      else if (!completed && plannedDistance != null)
        _kilometers(plannedDistance),
      ?_formatDuration(completed ? actualDuration : duration),
    ].join(' · ');
    final itinerary =
        [
          ...(saved?.map.waypoints.isNotEmpty == true
              ? saved!.map.waypoints
              : widget.waypoints),
        ]..sort(
          (a, b) => a.day == b.day
              ? a.order.compareTo(b.order)
              : a.day.compareTo(b.day),
        );
    final itineraryMarkers = itineraryMapMarkers(
      itinerary,
      route?.routeId ?? tripId,
    );
    final map = _TripJourneyMap(
      route: route,
      advisoryIncidents: completed
          ? const []
          : remote?.incidentSnapshot?.mappedFor(route, remote?.route) ??
                const [],
      checkpoints: itineraryMarkers,
      trackedPoints: track,
      showPlannedRoute: planned != null,
      basemapPath: saved?.basemapPath,
      location: location,
      summary: summary,
      offRoute: offRoute,
      onRoute: onRoute,
      gpsLabel: gpsLabel,
      onRequestPermission: gps?.status == GpsTrackingStatus.permissionDenied
          ? gps!.requestPermission
          : null,
      canvasKey: _canvasKey,
      loading: route == null && (preview.isLoading || local.isLoading),
      onRetry: route == null && (preview.hasError || local.hasError)
          ? () {
              ref.invalidate(camperRoutePreviewProvider(tripId));
              ref.invalidate(camperSavedRouteProvider(tripId));
            }
          : null,
    );

    void openMap({required bool replay}) {
      Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (_) => CtmsScaffold(
            title: replay ? 'Xem lại hành trình' : 'Bản đồ tuyến đường',
            body: LayoutBuilder(
              builder: (context, constraints) {
                final expandedMap = _TripJourneyMap(
                  route: route,
                  advisoryIncidents: completed
                      ? const []
                      : remote?.incidentSnapshot?.mappedFor(
                              route,
                              remote?.route,
                            ) ??
                            const [],
                  checkpoints: itineraryMarkers,
                  trackedPoints: track,
                  showPlannedRoute: planned != null,
                  basemapPath: saved?.basemapPath,
                  summary: summary,
                  height: replay ? 360 : constraints.maxHeight,
                );
                if (!replay) return expandedMap;
                return ListView(
                  padding: const EdgeInsets.all(AppSpacing.md),
                  children: [
                    expandedMap,
                    if (journey?.deviations.isNotEmpty == true) ...[
                      const SizedBox(height: AppSpacing.md),
                      const Text('Sự kiện lệch tuyến'),
                      for (final event in journey!.deviations)
                        ListTile(
                          leading: const Icon(Icons.warning_amber),
                          title: Text(
                            DateFormat(
                              'HH:mm · dd/MM/yyyy',
                            ).format(event.eventTime.toLocal()),
                          ),
                        ),
                    ],
                  ],
                );
              },
            ),
          ),
        ),
      );
    }

    return ListView(
      padding: const EdgeInsets.all(AppSpacing.md),
      children: [
        map.withFullscreen(
          route == null || ongoing ? null : () => openMap(replay: completed),
        ),
        if (!denied &&
            (phase == CamperTripPhase.ongoing ||
                phase == CamperTripPhase.upcoming))
          IncidentSnapshotNotice(
            snapshot: remote?.incidentSnapshot,
            stale: preview.hasError || (preview.isLoading && remote != null),
          ),
        const SizedBox(height: AppSpacing.md),
        if (ongoing && checkpoints.isNotEmpty && reached != null)
          CtmsSectionCard(
            title: 'Tiến độ hành trình',
            child: _CheckpointProgress(
              checkpoints: checkpoints,
              reached: reached,
            ),
          ),
        if (completed) ...[
          const _MapBadge(
            label: 'Đã hoàn thành chuyến đi',
            icon: Icons.check_circle,
            foreground: AppColors.statusSuccess,
          ),
          const SizedBox(height: AppSpacing.sm),
          CtmsSectionCard(
            title: 'Tổng kết hành trình',
            child: history!.isLoading && journey == null
                ? const LinearProgressIndicator()
                : history.hasError && journey == null
                ? TextButton(
                    onPressed: () =>
                        ref.invalidate(camperJourneyProvider(tripId)),
                    child: const Text('Thử tải lại hành trình'),
                  )
                : Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Wrap(
                        spacing: AppSpacing.lg,
                        runSpacing: AppSpacing.md,
                        children: [
                          _Metric(
                            'Quãng đường',
                            track.length < 2
                                ? 'Chưa đủ dữ liệu'
                                : _kilometers(_distance(track)),
                          ),
                          _Metric(
                            'Thời gian',
                            _formatDuration(actualDuration) ??
                                'Chưa đủ dữ liệu',
                          ),
                          _Metric(
                            'Điểm đã đi qua',
                            reached == null
                                ? 'Chưa có dữ liệu'
                                : checkpoints.isEmpty
                                ? '${reached.length}'
                                : '${checkpoints.where((point) => reached.contains(point.id)).length}/${checkpoints.length}',
                          ),
                          _Metric(
                            'Sự kiện lệch tuyến',
                            '${journey?.deviations.length ?? 0}',
                          ),
                        ],
                      ),
                      if (track.length > 1 && planned != null) ...[
                        const SizedBox(height: AppSpacing.md),
                        const Text(
                          'Tuyến dự kiến màu xanh lá · Hành trình đã ghi màu xanh dương',
                        ),
                      ],
                      if (track.length > 1 ||
                          journey?.deviations.isNotEmpty == true)
                        Material(
                          type: MaterialType.transparency,
                          child: ListTile(
                            contentPadding: EdgeInsets.zero,
                            leading: const Icon(Icons.route_outlined),
                            title: const Text('Xem lại hành trình'),
                            trailing: const Icon(Icons.chevron_right),
                            onTap: () => openMap(replay: true),
                          ),
                        ),
                    ],
                  ),
          ),
        ] else if (!ongoing) ...[
          CtmsSectionCard(
            title: 'Lịch trình',
            child: _Itinerary(
              waypoints: itinerary,
              checkpoints: itineraryMarkers,
              startsAt: startsAt,
              onSelect: (point) {
                final size = _canvasKey.currentContext?.size;
                if (size != null) {
                  _canvasKey.currentState?.focusOnCheckpoint(point, size);
                  Scrollable.ensureVisible(
                    _canvasKey.currentContext!,
                    duration: const Duration(milliseconds: 220),
                  );
                }
              },
            ),
          ),
        ],
      ],
    );
  }
}

class _TripJourneyMap extends StatelessWidget {
  const _TripJourneyMap({
    required this.route,
    required this.checkpoints,
    required this.trackedPoints,
    required this.showPlannedRoute,
    required this.basemapPath,
    required this.summary,
    this.location = const OfflineMapLocationState(),
    this.offRoute = false,
    this.onRoute = false,
    this.gpsLabel,
    this.onRequestPermission,
    this.loading = false,
    this.onRetry,
    this.canvasKey,
    this.height = 270,
    this.advisoryIncidents = const [],
  });

  final OfflineRouteGeometry? route;
  final List<OfflineMapCheckpoint> checkpoints;
  final List<OfflineRoutePoint> trackedPoints;
  final bool showPlannedRoute;
  final String? basemapPath;
  final String summary;
  final OfflineMapLocationState location;
  final bool offRoute;
  final bool onRoute;
  final String? gpsLabel;
  final VoidCallback? onRequestPermission;
  final bool loading;
  final VoidCallback? onRetry;
  final GlobalKey<OfflineMapCanvasState>? canvasKey;
  final double height;
  final List<TripIncidentAdvisory> advisoryIncidents;

  @override
  Widget build(BuildContext context) => withFullscreen(null);

  Widget withFullscreen(VoidCallback? openFullscreen) => Stack(
    children: [
      OfflineMapCanvas(
        key: canvasKey,
        route: route,
        advisoryIncidents: advisoryIncidents,
        checkpoints: checkpoints,
        mbtilesPath: basemapPath,
        location: location,
        journey: trackedPoints,
        fitToContents: true,
        includeCurrentPositionInBounds: offRoute,
        showGpsDetails: false,
        showPlannedRoute: showPlannedRoute,
        overviewLabel: 'Bản đồ tuyến đường',
        height: height,
      ),
      if (summary.isNotEmpty)
        Positioned(
          top: 8,
          left: 8,
          right: 60,
          child: Align(
            alignment: Alignment.topLeft,
            child: _MapBadge(label: summary),
          ),
        ),
      if (loading || onRetry != null)
        Positioned.fill(
          child: Center(
            child: loading
                ? const CircularProgressIndicator()
                : FilledButton.tonal(
                    onPressed: onRetry,
                    child: const Text('Thử tải lại bản đồ'),
                  ),
          ),
        ),
      if (offRoute)
        const Positioned(
          top: 54,
          left: 8,
          right: 60,
          child: Align(
            alignment: Alignment.topLeft,
            child: _MapBadge(
              label: 'Cảnh báo lệch tuyến',
              icon: Icons.warning_amber_rounded,
              foreground: AppColors.statusDanger,
            ),
          ),
        ),
      if (gpsLabel != null || onRoute)
        Positioned(
          bottom: 24,
          left: 8,
          right: 48,
          child: Wrap(
            spacing: 6,
            runSpacing: 5,
            children: [
              if (gpsLabel != null)
                _MapBadge(
                  label: gpsLabel!,
                  icon: Icons.gps_fixed,
                  onTap: onRequestPermission,
                ),
              if (onRoute)
                const _MapBadge(
                  label: 'Đang đi đúng tuyến',
                  icon: Icons.check_circle_outline,
                  foreground: AppColors.statusSuccess,
                ),
            ],
          ),
        ),
      if (openFullscreen != null)
        Positioned(
          right: 8,
          bottom: 28,
          child: IconButton.filledTonal(
            tooltip: 'Xem bản đồ toàn màn hình',
            icon: const Icon(Icons.fullscreen),
            onPressed: openFullscreen,
          ),
        ),
    ],
  );
}

class _MapBadge extends StatelessWidget {
  const _MapBadge({
    required this.label,
    this.icon,
    this.onTap,
    this.foreground = AppColors.textPrimary,
  });

  final String label;
  final IconData? icon;
  final VoidCallback? onTap;
  final Color foreground;

  @override
  Widget build(BuildContext context) {
    final badge = Padding(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 6),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (icon != null) ...[
            Icon(icon, size: 16, color: foreground),
            const SizedBox(width: 5),
          ],
          Flexible(
            child: Text(
              label,
              style: TextStyle(
                color: foreground,
                fontSize: 12,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
        ],
      ),
    );
    return Material(
      color: Colors.white,
      borderRadius: BorderRadius.circular(12),
      child: onTap == null
          ? badge
          : InkWell(
              onTap: onTap,
              borderRadius: BorderRadius.circular(12),
              child: badge,
            ),
    );
  }
}

class _Itinerary extends StatelessWidget {
  const _Itinerary({
    required this.waypoints,
    required this.checkpoints,
    required this.startsAt,
    required this.onSelect,
  });

  final List<OfflineMapWaypoint> waypoints;
  final List<OfflineMapCheckpoint> checkpoints;
  final DateTime? startsAt;
  final ValueChanged<OfflineMapCheckpoint> onSelect;

  @override
  Widget build(BuildContext context) {
    final byId = {for (final point in checkpoints) point.id: point};
    final rows = [
      for (final point in waypoints)
        (
          name: point.name,
          time: point.plannedAt,
          checkpoint: byId[point.markerId],
        ),
    ];
    if (rows.isEmpty) return const Text('Chưa có các mốc lịch trình.');
    return Material(
      type: MaterialType.transparency,
      child: Column(
        children: [
          for (final (index, row) in rows.indexed) ...[
            if (index > 0) const Divider(height: 1),
            ListTile(
              contentPadding: EdgeInsets.zero,
              leading: CircleAvatar(
                radius: 13,
                backgroundColor: AppColors.brandPrimary,
                child: Text(
                  '${index + 1}',
                  style: const TextStyle(color: Colors.white, fontSize: 12),
                ),
              ),
              title: Text(
                row.name.isEmpty ? 'Điểm dừng ${index + 1}' : row.name,
              ),
              subtitle: row.time == null
                  ? null
                  : Text(
                      DateFormat('HH:mm · dd/MM').format(row.time!.toLocal()),
                    ),
              trailing: row.checkpoint == null
                  ? null
                  : const Icon(Icons.chevron_right),
              onTap: row.checkpoint == null
                  ? null
                  : () => onSelect(row.checkpoint!),
            ),
          ],
        ],
      ),
    );
  }
}

class _CheckpointProgress extends StatelessWidget {
  const _CheckpointProgress({required this.checkpoints, required this.reached});

  final List<OfflineMapCheckpoint> checkpoints;
  final Set<String> reached;

  @override
  Widget build(BuildContext context) {
    final visited = checkpoints
        .where((point) => reached.contains(point.id))
        .length;
    final next = checkpoints
        .where((point) => !reached.contains(point.id))
        .firstOrNull;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text('$visited/${checkpoints.length} điểm kiểm tra'),
        const SizedBox(height: AppSpacing.sm),
        LinearProgressIndicator(value: visited / checkpoints.length),
        if (next != null) ...[
          const SizedBox(height: AppSpacing.md),
          Text('Điểm kiểm tra tiếp theo · ${next.name}'),
        ],
      ],
    );
  }
}

class _Metric extends StatelessWidget {
  const _Metric(this.label, this.value);
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) => SizedBox(
    width: 125,
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(label),
        Text(value, style: const TextStyle(fontWeight: FontWeight.w700)),
      ],
    ),
  );
}

double _distance(List<OfflineRoutePoint> points) {
  var meters = 0.0;
  for (var index = 1; index < points.length; index++) {
    meters += points[index - 1].distanceTo(points[index]);
  }
  return meters;
}

String _kilometers(double meters) =>
    '${NumberFormat('0.#', 'vi').format(meters / 1000)} km';

String? _formatDuration(Duration? duration) {
  if (duration == null || duration.isNegative) return null;
  final hours = duration.inHours;
  final minutes = duration.inMinutes.remainder(60);
  return [
    if (hours > 0) '$hours giờ',
    if (minutes > 0 || hours == 0) '$minutes phút',
  ].join(' ');
}
