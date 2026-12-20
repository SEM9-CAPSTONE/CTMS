import 'package:mobile/features/incidents/domain/incident_snapshot.dart';
import 'package:mobile/features/incidents/presentation/incident_snapshot_notice.dart';
import 'package:mobile/features/offline_map/domain/offline_map_models.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test(
    'only supported geometry is mapped against the exact assessed route',
    () {
      final snapshot = TripIncidentSnapshot.parse({
        'status': 'CURRENT',
        'incidents': [
          {
            'category': 'PHYSICAL',
            'applicability': 'POTENTIAL_APPLICABILITY',
            'precision': 'VERIFIED_POINT',
            'reason': 'Điểm đã đối chiếu vị trí.',
            'geometry': {
              'type': 'Point',
              'coordinates': [109, 14],
            },
          },
          {
            'category': 'PHYSICAL',
            'applicability': 'UNRESOLVED_SCOPE',
            'precision': 'UNRESOLVED',
            'reason': 'Chưa định vị.',
            'geometry': {
              'type': 'Point',
              'coordinates': [109, 14],
            },
          },
        ],
      })!;
      const route = OfflineRouteGeometry(
        routeId: 'route',
        points: [
          OfflineRoutePoint(latitude: 14, longitude: 109),
          OfflineRoutePoint(latitude: 14.01, longitude: 109.01),
        ],
      );
      const changed = OfflineRouteGeometry(
        routeId: 'route',
        points: [
          OfflineRoutePoint(latitude: 14, longitude: 109),
          OfflineRoutePoint(latitude: 14.02, longitude: 109.01),
        ],
      );
      expect(snapshot.mappedFor(route, route).length, 1);
      expect(snapshot.mappedFor(changed, route), isEmpty);
      expect(snapshot.mappedFor(route, null), isEmpty);
    },
  );
  test('advisories retain category but do not accept unrelated sources', () {
    final snapshot = TripIncidentSnapshot.parse({
      'status': 'CURRENT',
      'asOf': '2026-12-19T00:00:00Z',
      'incidents': [
        {
          'category': 'COMMERCIAL',
          'applicability': 'UNRESOLVED_SCOPE',
          'precision': 'UNRESOLVED',
          'reason': 'Nguồn tham khảo.',
          'sourceUrl': 'https://example.com/report',
        },
        {
          'category': 'PHYSICAL',
          'applicability': 'NO_INTERSECTION',
          'precision': 'VERIFIED_POINT',
          'reason': 'Unrelated',
        },
        {
          'category': 'PHYSICAL',
          'applicability': 'POTENTIAL_APPLICABILITY',
          'precision': 'UNRESOLVED',
          'reason': 'Unverified',
          'sourceUrl': 'https://example.com/?secret=abc',
        },
      ],
    })!;
    expect(snapshot.incidents.length, 2);
    expect(snapshot.incidents.first.category, 'COMMERCIAL');
    expect(snapshot.incidents.first.source?.host, 'example.com');
    expect(snapshot.incidents.last.source, isNull);
  });

  testWidgets(
    'stale and missing information never presents the route as safe',
    (tester) async {
      await tester.pumpWidget(
        const MaterialApp(
          home: Scaffold(body: IncidentSnapshotNotice(stale: true)),
        ),
      );
      expect(find.text('Thông tin sự cố chưa đầy đủ'), findsOneWidget);
      expect(
        find.text('Chưa có cập nhật mới; không kết luận tuyến an toàn.'),
        findsOneWidget,
      );
    },
  );
}
