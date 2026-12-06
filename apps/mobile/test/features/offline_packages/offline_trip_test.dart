import 'dart:io';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/api/api_client.dart';
import 'package:mobile/features/offline_packages/application/offline_trip_providers.dart';
import 'package:mobile/features/offline_packages/application/package_download_controller.dart';
import 'package:mobile/features/offline_packages/data/offline_trip_repository.dart';
import 'package:mobile/features/offline_packages/data/package_download_store.dart';
import 'package:mobile/features/offline_packages/data/package_integrity_service.dart';
import 'package:mobile/features/offline_packages/domain/offline_package.dart';
import 'package:mobile/features/offline_packages/domain/offline_trip.dart';
import 'package:mobile/features/offline_map/presentation/widgets/offline_map_canvas.dart';
import 'package:mobile/features/offline_packages/presentation/saved_offline_packages_screen.dart';

import 'package_integrity_fixture.dart';

final _account = StateProvider((ref) => 'camper-1');
const _guideText =
    'Dừng lại, kiểm tra môi trường xung quanh và báo cho trưởng đoàn.';
const _versionId = 'source-version-3';
const _checkpoint = 'Trạm kiểm lâm';

Uint8List _tripZip({String tripId = testTripId, bool malformed = false}) =>
    packageZip(
      tripId: tripId,
      manifestFields: const {
        'route': {'routeId': 'route-1', 'fingerprint': 'route-fingerprint'},
        'hazardSourceSummary': [
          {
            'sourceId': 'source-a',
            'checkedAt': '2026-11-06T06:00:00Z',
            'validUntil': null,
            'outcome': 'UNKNOWN',
          },
        ],
      },
      payloads: {
        'hazards.geojson': {
          'type': 'FeatureCollection',
          'features': [
            {
              'type': 'Feature',
              'properties': {
                'sourceId': 'VNDMS',
                'hazardType': 'landslide',
                'evidence': 'INFORMATIONAL',
                'distanceMeters': 85,
                'limitations': ['VALIDITY_UNKNOWN', 'AFFECTED_AREA_UNKNOWN'],
              },
            },
          ],
        },
        'route.geojson': {
          'type': 'Feature',
          'properties': {
            'routeId': 'route-1',
            'fingerprint': 'route-fingerprint',
          },
          'geometry': {
            'type': 'LineString',
            'coordinates': [
              [108.45, 11.11],
              [108.48, malformed ? 111 : 11.15],
            ],
          },
        },
        'checkpoints.json': [
          {
            'id': 'saved-stop-1',
            'radiusMeters': 30,
            'routeId': 'route-1',
            'name': _checkpoint,
            'type': 'rest',
            'location': {
              'type': 'Point',
              'coordinates': [108.46, 11.13],
            },
            'instructions': 'Nghỉ 10 phút tại đây.',
          },
        ],
        'guidance.json': [
          {
            'topic': 'Giữ an toàn khi đi rừng',
            'content': _guideText,
            'sourceTitle': 'Sổ tay an toàn',
            'documentVersionId': _versionId,
            'attribution': 'Đơn vị xuất bản',
            'sourceUrl': 'https://example.test/safety.pdf',
            'pageRefs': [
              {'page': 4, 'itemRef': '4.2'},
            ],
          },
        ],
        'waypoints.json': [
          {
            'id': 'trip-stop-1', 'name': 'Điểm nghỉ theo lịch trình', 'type': 'rest',
            'location': {'type': 'Point', 'coordinates': [108.46, 11.13]},
            'dayNumber': 1, 'sequenceOrder': 0, 'plannedAt': '2026-12-12T05:00:00Z',
          },
        ],
      },
    );

void main() {
  late Directory root;
  late PackageDownloadStore store;
  late PackageIntegrityService integrity;
  late OfflineTripRepository repository;

  setUp(() async {
    root = await Directory.systemTemp.createTemp('ctms224-');
    store = PackageDownloadStore(root);
    integrity = PackageIntegrityService(store);
    repository = OfflineTripRepository(integrity);
  });
  tearDown(() => root.delete(recursive: true));

  Future<OfflinePackage> activate(Uint8List bytes, {String? title}) async {
    final package = zipMetadata(bytes);
    await store.archive(package).writeAsBytes(bytes);
    expect(await integrity.finalize(package, CancelToken(), tripTitle: title), (
      PackageVerificationStatus.verified,
      true,
    ));
    return package;
  }

  test('opens only the selected account, Trip and active version', () async {
    final package = await activate(_tripZip());
    final trip = (await repository.read(testTripId, 1))!;
    expect(trip.route.last, (longitude: 108.48, latitude: 11.15));
    expect(trip.checkpoints.single.name, _checkpoint);
    expect(trip.itinerary.single.name, 'Điểm nghỉ theo lịch trình');
    expect(trip.itinerary.single.plannedAt, DateTime.utc(2026, 12, 12, 5));
    expect(trip.guides.single.content, _guideText);
    expect(trip.guides.single.documentVersionId, _versionId);
    expect(trip.hazardSources.single.outcome, OfflineHazardOutcome.unknown);
    expect(trip.warnings.single.informational, isTrue);
    expect(trip.warnings.single.distanceMeters, 85);
    expect(trip.warnings.single.limitations, contains('AFFECTED_AREA_UNKNOWN'));
    expect(
      (await store.activePackages()).single.package.sameArtifact(package),
      isTrue,
    );
    expect(await repository.read(testTripId, 2), isNull);
    expect(await repository.read(otherTripId, 1), isNull);

    final secondAccount = PackageDownloadStore(Directory('${root.path}/other'));
    expect(await secondAccount.activePackages(), isEmpty);
    expect(
      await OfflineTripRepository(
        PackageIntegrityService(secondAccount),
      ).read(testTripId, 1),
      isNull,
    );
    await store.setAccessDenied(testTripId, true);
    expect(await repository.read(testTripId, 1), isNull);
    expect(await store.activePackages(), isEmpty);
  });

  test(
    'rejects a verified ZIP whose view payload has an invalid coordinate',
    () async {
      final package = await activate(_tripZip(malformed: true));
      expect(await repository.read(testTripId, 1), isNull);
      expect(
        await store.verification(package),
        PackageVerificationStatus.failed,
      );
    },
  );

  test('rejects a missing archive after activation', () async {
    final package = await activate(_tripZip());
    await store.archive(package).delete();
    expect(await repository.read(testTripId, 1), isNull);
  });

  test('keeps a denied Trip closed if the denial cannot be written', () async {
    await activate(_tripZip());
    await Directory('${root.path}/$testTripId.access-denied').create();
    await expectLater(
      store.setAccessDenied(testTripId, true),
      throwsA(isA<FileSystemException>()),
    );

    final reopenedStore = PackageDownloadStore(root);
    final reopenedRepository = OfflineTripRepository(
      PackageIntegrityService(reopenedStore),
    );
    expect(await reopenedRepository.read(testTripId, 1), isNull);
    await reopenedStore.setAccessDenied(testTripId, false);
    expect(await reopenedRepository.read(testTripId, 1), isNotNull);
  });

  testWidgets(
    'opens saved content with no API and removes it on account switch',
    (tester) async {
      final container = ProviderContainer(
        overrides: [
          offlinePackageAccountProvider.overrideWith(
            (ref) => ref.watch(_account),
          ),
          packageDownloadStoreProvider.overrideWith((ref) async => store),
          apiClientProvider.overrideWith(
            (ref) => throw StateError('Offline view must not use the API'),
          ),
        ],
      );
      addTearDown(container.dispose);

      // File and isolate I/O must start in the real async zone in a widget test.
      final saved = savedOfflinePackagesProvider('camper-1');
      final content = offlineTripProvider((
        accountId: 'camper-1',
        tripId: testTripId,
        version: 1,
      ));
      final map = savedTripMapProvider((
        accountId: 'camper-1',
        tripId: testTripId,
        version: 1,
      ));
      await tester.runAsync(() async {
        await activate(_tripZip(), title: 'Đường rừng Đà Lạt');
        container.listen(saved, (_, _) {});
        container.listen(content, (_, _) {});
        await container.read(saved.future);
        await container.read(content.future);
        container.listen(map, (_, _) {});
        await container.read(map.future);
      });

      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: container,
          child: MaterialApp(
            theme: ThemeData(splashFactory: InkRipple.splashFactory),
            home: const Scaffold(body: SavedOfflinePackagesButton()),
          ),
        ),
      );

      await tester.tap(find.byTooltip('Dữ liệu ngoại tuyến đã lưu'));
      await tester.pumpAndSettle();

      await tester.tap(find.text('Đường rừng Đà Lạt'));
      await tester.pumpAndSettle();
      expect(find.byType(OfflineMapCanvas), findsOneWidget);
      expect(
        tester.getSize(find.byType(OfflineMapCanvas)).width,
        greaterThan(100),
      );

      await tester.tap(find.text('Điểm dừng'));
      await tester.pumpAndSettle();
      expect(find.text('1. Điểm nghỉ theo lịch trình'), findsOneWidget);
      expect(find.text('1. $_checkpoint'), findsNothing);

      await tester.tap(find.text('Hướng dẫn'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Giữ an toàn khi đi rừng'));
      await tester.pumpAndSettle();
      expect(find.text(_guideText), findsOneWidget);
      expect(find.text('Sổ tay an toàn'), findsOneWidget);
      expect(find.text('Đơn vị xuất bản'), findsOneWidget);
      expect(find.text('Trang 4 · 4.2'), findsOneWidget);
      expect(find.textContaining(_versionId), findsNothing);

      container.read(_account.notifier).state = 'camper-2';
      await tester.pumpAndSettle();
      expect(find.text(_guideText), findsNothing);
      expect(find.text('Dữ liệu ngoại tuyến không khả dụng'), findsOneWidget);
    },
  );
}
