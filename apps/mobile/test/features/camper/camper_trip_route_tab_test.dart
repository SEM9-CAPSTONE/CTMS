import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/camper/data/camper_trip_route_data.dart';
import 'package:mobile/features/camper/presentation/widgets/camper_trip_route_tab.dart';
import 'package:mobile/features/checkpoint_arrivals/application/checkpoint_arrival_controller.dart';
import 'package:mobile/features/checkpoint_arrivals/data/checkpoint_arrival_api.dart';
import 'package:mobile/features/checkpoint_arrivals/data/checkpoint_arrival_store.dart';
import 'package:mobile/features/checkpoint_arrivals/data/checkpoint_context_provider.dart';
import 'package:mobile/features/gps_tracking/application/gps_tracking_controller.dart';
import 'package:mobile/features/gps_tracking/domain/gps_tracking_models.dart';
import 'package:mobile/features/offline_map/domain/offline_map_models.dart';
import 'package:mobile/features/offline_map/presentation/widgets/offline_map_canvas.dart';
import 'package:mobile/features/route_deviation/application/route_deviation_controller.dart';
import 'package:mobile/features/route_deviation/domain/route_deviation_models.dart';

import '../gps_tracking/gps_fakes.dart';
import '../route_deviation/route_deviation_fakes.dart'
    show FakeRouteDeviationApi, MemoryRouteDeviationStore;

class _CheckpointApi extends Fake implements CheckpointArrivalApi {}

class _CheckpointContext extends Fake implements CheckpointContextProvider {}

class _CheckpointStore extends Fake implements CheckpointArrivalStore {}

void main() {
  testWidgets('changes from itinerary to live map to the recorded journey', (
    tester,
  ) async {
    final starts = DateTime(2026, 12, 6, 6);
    final ends = starts.add(const Duration(hours: 2));
    final phase = ValueNotifier(CamperTripPhase.upcoming);
    addTearDown(phase.dispose);
    const route = OfflineRouteGeometry(
      routeId: 'route',
      points: [
        OfflineRoutePoint(latitude: 11.5, longitude: 108.4),
        OfflineRoutePoint(latitude: 11.51, longitude: 108.4),
      ],
    );
    var gpsStarts = 0;
    GpsTrackingController createGps() {
      gpsStarts++;
      return GpsTrackingController(
          tripId: tripId,
          api: FakeGpsTrackingApi(),
          store: MemoryGpsLogStore(),
          location: FakeLocationSource(),
          autoStart: false,
        )
        ..status = GpsTrackingStatus.active
        ..lastSample = sampleAt(DateTime.now(), longitude: 108.405);
    }

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          camperRoutePreviewProvider(tripId).overrideWith(
            (ref) async => (
              route: route,
              checkpoints: <OfflineMapCheckpoint>[],
              incidentSnapshot: null,
            ),
          ),
          camperSavedRouteProvider(tripId).overrideWith((ref) async => null),
          gpsTrackingControllerProvider(
            tripId,
          ).overrideWith((ref) => createGps()),
          routeDeviationControllerProvider(tripId).overrideWith(
            (ref) =>
                RouteDeviationController(
                    tripId: tripId,
                    gps: ref.watch(
                      gpsTrackingControllerProvider(tripId).notifier,
                    ),
                    api: FakeRouteDeviationApi(),
                    store: MemoryRouteDeviationStore(),
                    autoStart: false,
                  )
                  ..status = RouteDeviationStatus.active
                  ..record = const RouteDeviationRecord(
                    navigation: RouteNavigationState.offRoute,
                  ),
          ),
          checkpointArrivalControllerProvider(tripId).overrideWith(
            (ref) => CheckpointArrivalController(
              tripId: tripId,
              gps: ref.watch(gpsTrackingControllerProvider(tripId).notifier),
              api: _CheckpointApi(),
              store: _CheckpointStore(),
              contextProvider: _CheckpointContext(),
              autoStart: false,
            ),
          ),
          camperJourneyProvider(tripId).overrideWith(
            (ref) async => (
              samples: [
                LocalGpsLog.fromSample(
                  id: 'start',
                  tripId: tripId,
                  sample: sampleAt(starts),
                  configVersion: 'v3',
                ),
                LocalGpsLog.fromSample(
                  id: 'finish',
                  tripId: tripId,
                  sample: sampleAt(ends, latitude: 11.51),
                  configVersion: 'v3',
                ),
              ],
              reached: <String>{},
              deviations: <LocalSafetyEvent>[],
            ),
          ),
        ],
        child: MaterialApp(
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(context).copyWith(disableAnimations: true),
            child: child!,
          ),
          home: Scaffold(
            body: ValueListenableBuilder(
              valueListenable: phase,
              builder: (context, value, _) => CamperTripRouteTab(
                tripId: tripId,
                phase: value,
                canViewRoute: true,
                enableTracking: true,
                startsAt: starts,
                endsAt: ends,
                waypoints: [
                  OfflineMapWaypoint(
                    name: 'Đỉnh Bàn Cờ',
                    day: 1,
                    order: 2,
                    plannedAt: ends,
                  ),
                  OfflineMapWaypoint(
                    name: 'Điểm tập trung',
                    day: 1,
                    order: 1,
                    plannedAt: starts,
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(gpsStarts, 0);
    expect(find.text('Lịch trình'), findsOneWidget);
    expect(
      tester.getTopLeft(find.text('Điểm tập trung')).dy,
      lessThan(tester.getTopLeft(find.text('Đỉnh Bàn Cờ')).dy),
    );
    expect(
      tester.widget<OfflineMapCanvas>(find.byType(OfflineMapCanvas)).route,
      route,
    );
    expect(find.text('GPS đang ghi'), findsNothing);

    phase.value = CamperTripPhase.ongoing;
    await tester.pumpAndSettle();
    expect(gpsStarts, 1);
    expect(find.text('Lịch trình'), findsNothing);
    expect(find.text('GPS đang ghi'), findsOneWidget);
    expect(find.text('Cảnh báo lệch tuyến'), findsOneWidget);
    expect(
      tester
          .widget<OfflineMapCanvas>(find.byType(OfflineMapCanvas))
          .location
          .sample,
      isNotNull,
    );

    phase.value = CamperTripPhase.completed;
    await tester.pumpAndSettle();
    final canvas = tester.widget<OfflineMapCanvas>(
      find.byType(OfflineMapCanvas),
    );
    expect(canvas.location.sample, isNull);
    expect(canvas.journey, hasLength(2));
    expect(find.text('GPS đang ghi'), findsNothing);
    expect(find.text('Cảnh báo lệch tuyến'), findsNothing);
    expect(find.text('Tổng kết hành trình'), findsOneWidget);
    await tester.ensureVisible(find.text('Xem lại hành trình'));
    await tester.tap(find.text('Xem lại hành trình'));
    await tester.pumpAndSettle();
    expect(find.text('Xem lại hành trình'), findsOneWidget);
    expect(
      tester.widget<OfflineMapCanvas>(find.byType(OfflineMapCanvas)).journey,
      hasLength(2),
    );
  });
}
