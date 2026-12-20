import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/api/api_client.dart';
import '../../../core/api/api_endpoints.dart';
import '../../checkpoint_arrivals/application/checkpoint_arrival_controller.dart';
import '../../gps_tracking/application/gps_tracking_controller.dart';
import '../../gps_tracking/domain/gps_tracking_models.dart';
import '../../incidents/domain/incident_snapshot.dart';
import '../../offline_map/application/offline_map_controller.dart';
import '../../offline_map/domain/offline_map_models.dart';
import '../../offline_packages/application/package_download_controller.dart';
import '../../offline_packages/data/offline_basemap_store.dart';
import '../../route_deviation/application/route_deviation_controller.dart';
import '../../route_deviation/domain/route_deviation_models.dart';

enum CamperTripPhase { upcoming, ongoing, completed, cancelled }

CamperTripPhase camperTripPhase(String? tripStatus, String? bookingStatus) {
  if (tripStatus == 'cancelled' ||
      bookingStatus == 'cancelled' ||
      bookingStatus == 'expired') {
    return CamperTripPhase.cancelled;
  }
  if (tripStatus == 'completed' || bookingStatus == 'completed') {
    return CamperTripPhase.completed;
  }
  if (tripStatus == 'ongoing' ||
      (tripStatus == null && bookingStatus == 'ongoing')) {
    return CamperTripPhase.ongoing;
  }
  return CamperTripPhase.upcoming;
}

typedef CamperRoutePreview = ({
  OfflineRouteGeometry route,
  List<OfflineMapCheckpoint> checkpoints,
  TripIncidentSnapshot? incidentSnapshot,
});

final camperRoutePreviewProvider = FutureProvider.autoDispose
    .family<CamperRoutePreview?, String>((ref, tripId) async {
      final account = ref.watch(offlinePackageAccountProvider);
      if (account == null) return null;
      final refresh = Timer(const Duration(minutes: 1), ref.invalidateSelf);
      ref.onDispose(refresh.cancel);
      final response = await ref
          .watch(apiClientProvider)
          .get<Map<String, Object?>>(
            ApiEndpoints.trips.routeMap(tripId),
            expectedUserId: account,
          );
      final data = response.data;
      if (data?['tripId'] != tripId) {
        throw const FormatException('Chuyến đi không khớp.');
      }
      final route = data?['route'] as Map<String, Object?>?;
      if (route == null) return null;
      return (
        route: OfflineRouteGeometry.fromGeoJson({
          'type': 'Feature',
          'properties': {'routeId': route['id']},
          'geometry': route['geometry'],
        }),
        checkpoints: (route['checkpoints'] as List<Object?>? ?? const [])
            .whereType<Map<String, Object?>>()
            .map(OfflineMapCheckpoint.fromJson)
            .toList(growable: false),
        incidentSnapshot: TripIncidentSnapshot.parse(data?['incidentSnapshot']),
      );
    });

typedef CamperSavedRoute = ({OfflineMapContext map, String? basemapPath});

final camperSavedRouteProvider = FutureProvider.autoDispose
    .family<CamperSavedRoute?, String>((ref, tripId) async {
      if (ref.watch(offlinePackageAccountProvider) == null) return null;
      final reader = ref.watch(offlineMapPackageReaderProvider.future);
      final basemaps = ref.watch(offlineBasemapStoreProvider.future);
      final map = await (await reader).readActivePackage(tripId);
      if (map == null) return null;
      String? path;
      try {
        final store = await basemaps;
        final active = await store.coreStore.active(tripId);
        if (active?.id == map.packageId &&
            active?.sha256 == map.packageSha256) {
          path = await store.verifiedPath(active!);
        }
      } catch (_) {
        // The verified geometry still works when map tiles are unavailable.
      }
      return (map: map, basemapPath: path);
    });

typedef CamperJourney = ({
  List<LocalGpsLog> samples,
  Set<String> reached,
  List<LocalSafetyEvent> deviations,
});

final camperJourneyProvider = FutureProvider.autoDispose
    .family<CamperJourney, String>((ref, tripId) async {
      final (gps, arrivals, safety) = await (
        ref.watch(gpsLogStoreProvider).read(tripId),
        ref.watch(checkpointArrivalStoreProvider).read(tripId),
        ref.watch(routeDeviationStoreProvider).read(tripId),
      ).wait;
      return (
        samples: [...gps]..sort((a, b) => a.eventTime.compareTo(b.eventTime)),
        reached: arrivals.arrivals
            .map((arrival) => arrival.checkpointId)
            .toSet(),
        deviations:
            safety.events
                .where((event) => event.type == SafetyEventType.offRoute)
                .toList()
              ..sort((a, b) => a.eventTime.compareTo(b.eventTime)),
      );
    });
