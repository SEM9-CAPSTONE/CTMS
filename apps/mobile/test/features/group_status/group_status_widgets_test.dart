import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/api/api_exception.dart';
import 'package:mobile/core/widgets/ctms_button.dart';
import 'package:mobile/features/gps_tracking/domain/gps_tracking_models.dart';
import 'package:mobile/features/group_status/application/group_status_controller.dart';
import 'package:mobile/features/group_status/data/group_status_api.dart';
import 'package:mobile/features/group_status/data/group_status_store.dart';
import 'package:mobile/features/group_status/domain/group_status.dart';
import 'package:mobile/features/group_status/presentation/group_status_panel.dart';
import 'package:mobile/features/group_status/presentation/roll_call_screen.dart';
import 'package:mobile/features/trip_operations/application/trip_operations_providers.dart';

import 'group_status_fakes.dart';

Future<void> _panel(
  WidgetTester tester,
  FakeGroupStatusApi api, {
  Future<GpsSample?> Function()? position,
}) async {
  tester.view.physicalSize = const Size(1500, 3000);
  addTearDown(tester.view.resetPhysicalSize);
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        porterOperationsAccountProvider.overrideWithValue('porter'),
        groupStatusApiProvider.overrideWithValue(api),
        groupStatusStoreProvider.overrideWithValue(MemoryGroupStatusStore()),
        porterPositionProvider.overrideWithValue(
          position ??
              () async => GpsSample(
                capturedAt: DateTime.utc(2026, 12, 10, 3),
                latitude: 16.1,
                longitude: 108.22,
                accuracyMeters: 6,
              ),
        ),
      ],
      child: const MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: GroupStatusPanel(
              tripKey: (accountId: 'porter', tripId: 'trip'),
            ),
          ),
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

CtmsButton _button(WidgetTester tester, String label) =>
    tester.widget<CtmsButton>(find.widgetWithText(CtmsButton, label).last);

void main() {
  testWidgets('a lost phone needs a reason and an in-person check', (
    tester,
  ) async {
    final api = FakeGroupStatusApi();
    await _panel(tester, api);
    expect(find.text('Xác nhận điểm kiểm tra thay'), findsNothing);
    await tester.tap(find.text('Báo sự cố điện thoại').first);
    await tester.pumpAndSettle();
    expect(_button(tester, 'Gửi báo cáo').onPressed, isNull);
    await tester.tap(find.text('Hết pin'));
    await tester.pumpAndSettle();
    expect(_button(tester, 'Gửi báo cáo').onPressed, isNull);
    await tester.tap(find.byType(CheckboxListTile));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(CtmsButton, 'Gửi báo cáo').last);
    await tester.pumpAndSettle();
    expect(api.sent.single.payload['reason'], 'out_of_battery');
    expect(find.text('Đã báo cho chủ chuyến: Phạm Thu Trang.'), findsOneWidget);
  });

  testWidgets('a phone that cannot get a position is reported as such', (
    tester,
  ) async {
    final api = FakeGroupStatusApi();
    await _panel(tester, api);
    await tester.tap(find.text('Báo sự cố điện thoại').first);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Không bắt được GPS'));
    await tester.tap(find.byType(CheckboxListTile));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Gửi báo cáo'));
    await tester.pumpAndSettle();
    expect(api.sent.single.payload['reason'], 'no_gps');
  });

  testWidgets('confirms only the unvisited checkpoint on the member behalf', (
    tester,
  ) async {
    final api = FakeGroupStatusApi(
      groupJson(
        members: [
          groupMember(
            'member-1',
            'Phạm Thu Trang',
            lost: true,
            arrivals: {'cp-1': 'automatic'},
          ),
        ],
      ),
    );
    await _panel(tester, api);
    expect(find.text('Mất điện thoại'), findsOneWidget);
    expect(find.text('Đã qua 1/2 điểm kiểm tra'), findsOneWidget);
    await tester.tap(find.text('Xác nhận điểm kiểm tra thay'));
    await tester.pumpAndSettle();
    expect(find.text('Điện thoại tự ghi nhận'), findsOneWidget);
    await tester.tap(find.text('Xác nhận thay'));
    await tester.pumpAndSettle();
    expect(api.sent.single.checkpointId, 'cp-2');
    expect(api.sent.single.payload['memberIds'], ['member-1']);
    expect(api.sent.single.payload['location'], {
      'type': 'Point',
      'coordinates': [108.22, 16.1],
    });
    expect(find.text('Đã xác nhận thay tại Đỉnh Bàn Cờ.'), findsOneWidget);
  });

  testWidgets('numbers the route and points at the next checkpoint', (
    tester,
  ) async {
    final api = FakeGroupStatusApi({
      ...groupJson(
        members: [
          groupMember(
            'member-1',
            'Phạm Thu Trang',
            lost: true,
            arrivals: {'cp-1': 'porter_proxy'},
          ),
        ],
      ),
      'checkpoints': [
        {'checkpointId': 'cp-1', 'name': 'Chùa Linh Ứng', 'type': 'start'},
        {'checkpointId': 'cp-2', 'name': 'Suối Đá', 'type': 'water'},
        {'checkpointId': 'cp-3', 'name': 'Hải Đăng', 'type': 'finish'},
      ],
    });
    await _panel(tester, api);
    await tester.tap(find.text('Xác nhận điểm kiểm tra thay'));
    await tester.pumpAndSettle();
    expect(find.text('1. Chùa Linh Ứng'), findsOneWidget);
    expect(find.text('2. Suối Đá'), findsOneWidget);
    expect(find.text('3. Hải Đăng'), findsOneWidget);
    expect(find.text('Xuất phát'), findsOneWidget);
    expect(find.text('Đích đến'), findsOneWidget);
    expect(find.text('Điểm tiếp theo'), findsOneWidget);
    // Only the next one is emphasised; the Porter may still confirm another.
    expect(find.widgetWithText(FilledButton, 'Xác nhận thay'), findsOneWidget);
    await tester.tap(find.widgetWithText(TextButton, 'Xác nhận thay'));
    await tester.pumpAndSettle();
    expect(api.sent.single.checkpointId, 'cp-3');
  });

  testWidgets('records that the phone is back', (tester) async {
    final api = FakeGroupStatusApi(
      groupJson(members: [groupMember('m', 'Phạm Thu Trang', lost: true)]),
    );
    await _panel(tester, api);
    await tester.tap(find.text('Điện thoại dùng lại được'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Xác nhận'));
    await tester.pumpAndSettle();
    expect(api.recovered, ['loss-m']);
  });

  testWidgets('shows a retry when nothing is known', (tester) async {
    final api = FakeGroupStatusApi()..fetchFailure = networkFailure;
    await _panel(tester, api);
    expect(find.textContaining('Chưa kết nối được máy chủ'), findsOneWidget);
    expect(find.textContaining('Connection refused'), findsNothing);
    api.fetchFailure = null;
    await tester.tap(find.text('Thử lại'));
    await tester.pumpAndSettle();
    expect(find.text('Phạm Thu Trang'), findsOneWidget);
  });

  group('an injured member', () {
    Future<void> report(WidgetTester tester, {required String canWalk}) async {
      await tester.tap(find.text('Báo bị thương hoặc ốm').first);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Cao'));
      await tester.enterText(
        find.byType(TextField),
        ' Trật cổ chân, đã nẹp cố định ',
      );
      await tester.pumpAndSettle();
      expect(_button(tester, 'Gửi báo cáo').onPressed, isNull);
      await tester.tap(find.text(canWalk));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Gửi báo cáo'));
      await tester.pumpAndSettle();
    }

    testWidgets('who cannot continue is reported first, then stopped', (
      tester,
    ) async {
      final api = FakeGroupStatusApi();
      await _panel(tester, api);
      await report(tester, canWalk: 'Không thể đi tiếp');
      expect(api.sent.map((action) => action.kind), [
        GroupActionKind.incident,
        GroupActionKind.journeyStop,
      ]);
      final incident = api.sent.first.payload;
      expect(incident, containsPair('memberId', 'member-1'));
      expect(incident, containsPair('category', 'injury'));
      expect(incident, containsPair('severity', 'high'));
      expect(
        incident,
        containsPair('description', 'Trật cổ chân, đã nẹp cố định'),
      );
      expect(incident['location'], containsPair('latitude', 16.1));
      expect(api.sent.last.payload['incidentId'], incident['id']);
      expect(find.textContaining('đang chờ cứu trợ'), findsOneWidget);
    });

    testWidgets('is reported without a location when the phone cannot tell', (
      tester,
    ) async {
      final api = FakeGroupStatusApi();
      await _panel(tester, api, position: () => Completer<GpsSample?>().future);
      await report(tester, canWalk: 'Không thể đi tiếp');
      expect(api.sent, isEmpty);
      expect(find.textContaining('Đang lấy vị trí'), findsOneWidget);
      await tester.pump(const Duration(seconds: 10));
      await tester.pumpAndSettle();
      expect(api.sent.first.payload['location'], isNull);
      expect(api.sent, hasLength(2));
    });

    testWidgets('who can walk is only reported', (tester) async {
      final api = FakeGroupStatusApi();
      await _panel(tester, api);
      await report(tester, canWalk: 'Vẫn đi tiếp được');
      expect(api.sent.single.kind, GroupActionKind.incident);
    });

    testWidgets('is not stopped when the report itself is refused', (
      tester,
    ) async {
      final api = FakeGroupStatusApi()
        ..sendFailure = ApiException('Unprocessable', statusCode: 422);
      await _panel(tester, api);
      await report(tester, canWalk: 'Không thể đi tiếp');
      expect(find.textContaining('Thông tin chưa hợp lệ'), findsOneWidget);
      expect(find.text('Đang chờ cứu trợ'), findsNothing);
    });

    testWidgets('waits on this phone without signal and can be handed over', (
      tester,
    ) async {
      final api = FakeGroupStatusApi();
      await _panel(tester, api);
      api
        ..sendFailure = networkFailure
        ..fetchFailure = networkFailure;
      await report(tester, canWalk: 'Không thể đi tiếp');
      expect(find.text('Đang chờ cứu trợ'), findsOneWidget);
      expect(find.text('Đã ổn, đi tiếp được'), findsNothing);
      await tester.tap(find.text('Bàn giao người bị thương'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Cứu hộ'));
      await tester.enterText(
        find.byKey(const ValueKey('receiver-name')),
        'Đội cứu hộ Sơn Trà',
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('Xác nhận bàn giao'));
      await tester.pumpAndSettle();
      expect(find.text('Đã bàn giao'), findsOneWidget);
      expect(
        find.textContaining('Bàn giao cho Đội cứu hộ Sơn Trà'),
        findsOneWidget,
      );
    });

    testWidgets('can resume, and cannot be reported twice meanwhile', (
      tester,
    ) async {
      final api = FakeGroupStatusApi(
        groupJson(
          members: [groupMember('m', 'Phạm Thu Trang', stop: 'waiting')],
        ),
      );
      await _panel(tester, api);
      expect(find.text('Báo bị thương hoặc ốm'), findsNothing);
      await tester.tap(find.text('Đã ổn, đi tiếp được'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Xác nhận'));
      await tester.pumpAndSettle();
      expect(api.resumed, ['stop-m']);
    });

    testWidgets('stays listed after handover without further actions', (
      tester,
    ) async {
      await _panel(
        tester,
        FakeGroupStatusApi(
          groupJson(
            members: [
              groupMember(
                'm',
                'Phạm Thu Trang',
                status: 'left',
                stop: 'handed_over',
              ),
            ],
          ),
        ),
      );
      expect(
        find.textContaining('Bàn giao cho Trạm y tế Thọ Quang'),
        findsOneWidget,
      );
      expect(find.byType(CtmsButton), findsNothing);
      expect(find.text('Chưa điểm danh'), findsNothing);
    });
  });

  group('roll call', () {
    Object? popped;

    Future<void> open(WidgetTester tester, Map<String, Object?> json) async {
      popped = null;
      tester.view.physicalSize = const Size(1000, 2400);
      addTearDown(tester.view.resetPhysicalSize);
      await tester.pumpWidget(
        MaterialApp(
          home: Builder(
            builder: (context) => TextButton(
              onPressed: () async => popped = await Navigator.of(context).push(
                MaterialPageRoute<List<Map<String, Object?>>>(
                  builder: (_) =>
                      RollCallScreen(group: GroupStatus.fromJson(json)),
                ),
              ),
              child: const Text('open'),
            ),
          ),
        ),
      );
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
    }

    testWidgets('an open SOS blocks ending', (tester) async {
      await open(tester, groupJson(openSos: 1, members: []));
      expect(find.text('Chưa thể kết thúc chuyến đi'), findsOneWidget);
      expect(_button(tester, 'Kết thúc chuyến đi').onPressed, isNull);
    });

    testWidgets('someone waiting for rescue blocks ending', (tester) async {
      await open(
        tester,
        groupJson(
          members: [groupMember('m', 'Phạm Thu Trang', stop: 'waiting')],
        ),
      );
      expect(find.text('Còn thành viên chờ cứu trợ'), findsOneWidget);
      expect(find.text('Có mặt an toàn'), findsNothing);
      expect(_button(tester, 'Kết thúc chuyến đi').onPressed, isNull);
    });

    testWidgets('leaving early needs a reason', (tester) async {
      await open(
        tester,
        groupJson(
          members: [
            groupMember('m', 'Phạm Thu Trang'),
            groupMember('gone', 'Đã về', status: 'left'),
          ],
        ),
      );
      expect(find.text('Không tham gia'), findsNothing);
      expect(find.text('Đã về'), findsNothing);
      await tester.tap(find.text('Rời đoàn sớm'));
      await tester.pumpAndSettle();
      expect(_button(tester, 'Kết thúc chuyến đi').onPressed, isNull);
      await tester.enterText(find.byType(TextFormField), '  Về cùng gia đình ');
      await tester.pumpAndSettle();
      await tester.tap(find.text('Kết thúc chuyến đi'));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(FilledButton, 'Kết thúc chuyến đi'));
      await tester.pumpAndSettle();
      expect(popped, [
        {
          'memberId': 'm',
          'outcome': 'left_early',
          'reason': 'Về cùng gia đình',
        },
      ]);
    });

    testWidgets('someone never checked in may be absent', (tester) async {
      await open(
        tester,
        groupJson(
          members: [groupMember('m', 'Phạm Thu Trang', status: 'registered')],
        ),
      );
      expect(find.text('Không tham gia'), findsOneWidget);
      expect(find.text('Chưa điểm danh đầu chuyến'), findsOneWidget);
    });
  });
}
