import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../gps_tracking/application/gps_tracking_controller.dart';
import '../../gps_tracking/data/cached_gps_tracking_api.dart';
import '../../offline_packages/application/offline_trip_providers.dart';
import '../../offline_packages/application/package_download_controller.dart';
import '../../offline_packages/data/offline_trip_repository.dart';
import '../../offline_packages/data/package_integrity_service.dart';
import '../../offline_packages/domain/offline_trip.dart';

typedef ResolveSurvivalTrip = Future<OfflineTripSelection?> Function(
  String account, {
  required bool online,
});

/// Resolves a saved content source for chat. It never grants tracking or SOS access.
final resolveSurvivalTripProvider = Provider<ResolveSurvivalTrip>((ref) {
  return (String account, {required bool online}) async {
    if (ref.read(offlinePackageAccountProvider) != account) return null;
    final storeFuture = ref.read(packageDownloadStoreProvider.future);
    final gps = ref.read(gpsTrackingApiProvider);
    final now = DateTime.now();
    try {
      final store = await storeFuture;
      if (store == null) return null;
      final saved = await store.activePackages();
      final candidates = [
        for (final entry in saved)
          (accountId: account, tripId: entry.package.tripId, version: entry.package.packageVersion),
      ];
      final confirmed = await Future.wait(candidates.map((selection) async {
        try {
          final active = online
              ? await gps.context(selection.tripId)
              : gps is CachedGpsTrackingApi
                  ? await gps.cachedContext(selection.tripId)
                  : null;
          if (active?.tripId == selection.tripId && active?.eligible == true) {
            return selection;
          }
        } catch (_) {
          // An unavailable server decision never confirms participation.
        }
        return null;
      }));
      final checkedIn = confirmed.nonNulls.toList(growable: false);
      if (checkedIn.isNotEmpty || online) return checkedIn.singleOrNull;

      // If the device first opens chat offline, use the signed package schedule
      // only to choose read-only content, and only when the match is unique.
      final repository = OfflineTripRepository(PackageIntegrityService(store));
      OfflineTripSelection? matchingSchedule;
      for (final selection in candidates) {
        final trip = await repository
            .read(selection.tripId, selection.version)
            .catchError((Object _) => null as OfflineTrip?);
        final startsAt = trip?.startsAt;
        final endsAt = trip?.endsAt;
        if (startsAt == null || endsAt == null || now.isBefore(startsAt) || !now.isBefore(endsAt)) {
          continue;
        }
        if (matchingSchedule != null) return null;
        matchingSchedule = selection;
      }
      return matchingSchedule;
    } catch (_) {
      // Trip content is optional; generic chat remains available.
      return null;
    }
  };
});
