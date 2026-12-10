import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/widgets/ctms_button.dart';
import 'package:mobile/features/group_status/application/group_status_controller.dart';
import 'package:mobile/features/group_status/data/group_status_api.dart';
import 'package:mobile/features/group_status/data/group_status_store.dart';
import 'package:mobile/features/group_status/domain/group_status.dart';
import 'package:mobile/features/group_status/presentation/group_status_panel.dart';
import 'package:mobile/features/group_status/presentation/roll_call_screen.dart';
import 'package:mobile/features/trip_operations/application/trip_operations_providers.dart';

import 'group_status_fakes.dart';

Future<void> _panel(WidgetTester tester, FakeGroupStatusApi api) async {
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        porterOperationsAccountProvider.overrideWithValue('porter'),
        groupStatusApiProvider.overrideWithValue(api),
        groupStatusStoreProvider.overrideWithValue(MemoryGroupStatusStore()),
        porterCoordinatesProvider.overrideWithValue(() async => [108.22, 16.1]),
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
    await tester.tap(find.text('Báo mất điện thoại').first);
    await tester.pumpAndSettle();
    expect(_button(tester, 'Báo mất điện thoại').onPressed, isNull);
    await tester.tap(find.text('Hết pin'));
    await tester.pumpAndSettle();
    expect(_button(tester, 'Báo mất điện thoại').onPressed, isNull);
    await tester.tap(find.byType(CheckboxListTile));
    await tester.pumpAndSettle();
    await tester.tap(
      find.widgetWithText(CtmsButton, 'Báo mất điện thoại').last,
    );
    await tester.pumpAndSettle();
    expect(api.sent.single.payload['reason'], 'out_of_battery');
    expect(find.text('Đã báo cho chủ chuyến: Phạm Thu Trang.'), findsOneWidget);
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

  testWidgets('records that the phone is back', (tester) async {
    final api = FakeGroupStatusApi(
      groupJson(members: [groupMember('m', 'Phạm Thu Trang', lost: true)]),
    );
    await _panel(tester, api);
    await tester.tap(find.text('Đã có lại điện thoại'));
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
