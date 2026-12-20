import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/api/api_exception.dart';
import 'package:mobile/core/widgets/ctms_button.dart';
import 'package:mobile/features/auth/application/auth_controller.dart';
import 'package:mobile/features/auth/domain/auth_user.dart';
import 'package:mobile/features/auth/domain/user_role.dart';
import 'package:mobile/features/early_leave/data/early_leave_api.dart';
import 'package:mobile/features/early_leave/domain/early_leave.dart';
import 'package:mobile/features/early_leave/presentation/early_leave_card.dart';
import 'package:mobile/features/group_status/data/group_status_api.dart';
import 'package:mobile/features/group_status/data/group_status_store.dart';
import 'package:mobile/features/group_status/domain/group_status.dart';
import 'package:mobile/features/group_status/presentation/group_status_panel.dart';
import 'package:mobile/features/group_status/presentation/roll_call_screen.dart';
import 'package:mobile/features/trip_operations/application/trip_operations_providers.dart';

import '../group_status/group_status_fakes.dart';

class _SignedIn extends AuthController {
  @override
  Future<AuthUser?> build() async => const AuthUser(
    id: 'camper',
    email: 'camper@example.com',
    fullName: 'Phạm Thu Trang',
    role: UserRole.camper,
  );
}

class _FakeApi implements EarlyLeaveApi {
  _FakeApi({this.blocked, this.leave});
  String? blocked;
  Map<String, Object?>? leave;
  Object? failure;
  Object? fetchFailure;
  final forms = <Map<String, Object?>>[];
  final withdrawn = <String>[];

  @override
  Future<EarlyLeaveContext> fetch(String accountId, String tripId) async {
    if (fetchFailure != null) throw fetchFailure!;
    return EarlyLeaveContext.fromJson({
      'blockedReason': blocked,
      'commitment': {
        'version': '2026-12',
        'items': [
          {'code': 'voluntary', 'text': 'Tôi tự nguyện rời đoàn.'},
          {'code': 'own_responsibility', 'text': 'Tôi tự chịu trách nhiệm.'},
        ],
      },
      'request': leave,
    });
  }

  @override
  Future<void> request(
    String accountId,
    String tripId,
    Map<String, Object?> form,
  ) async {
    forms.add(form);
    if (failure != null) throw failure!;
    blocked = 'EARLY_LEAVE_PENDING';
    leave = earlyLeaveJson();
  }

  @override
  Future<void> withdraw(
    String accountId,
    String tripId,
    String requestId,
  ) async {
    withdrawn.add(requestId);
    blocked = null;
    leave = earlyLeaveJson(status: 'withdrawn');
  }
}

Future<void> _card(WidgetTester tester, _FakeApi api) async {
  tester.view.physicalSize = const Size(1500, 3000);
  addTearDown(tester.view.resetPhysicalSize);
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        authControllerProvider.overrideWith(_SignedIn.new),
        earlyLeaveApiProvider.overrideWithValue(api),
      ],
      child: const MaterialApp(
        home: Scaffold(body: EarlyLeaveCard(tripId: 'trip')),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

Future<void> _panel(WidgetTester tester, FakeGroupStatusApi api) async {
  tester.view.physicalSize = const Size(1500, 3000);
  addTearDown(tester.view.resetPhysicalSize);
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        porterOperationsAccountProvider.overrideWithValue('porter'),
        groupStatusApiProvider.overrideWithValue(api),
        groupStatusStoreProvider.overrideWithValue(MemoryGroupStatusStore()),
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

Future<void> _tap(WidgetTester tester, Finder finder) async {
  await tester.tap(finder);
  await tester.pumpAndSettle();
}

final _send = find.widgetWithText(CtmsButton, 'Gửi yêu cầu cho Porter');
bool _canSend(WidgetTester tester) =>
    tester.widget<CtmsButton>(_send).onPressed != null;

Future<void> _fillForm(WidgetTester tester) async {
  await _tap(tester, find.widgetWithText(CtmsButton, 'Xin rời đoàn sớm'));
  await tester.enterText(find.byType(TextField).first, 'Công ty có việc gấp');
  await tester.enterText(find.byType(TextField).last, '0905 123 456');
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('a Camper must accept every commitment before asking', (
    tester,
  ) async {
    final api = _FakeApi();
    await _card(tester, api);
    await _fillForm(tester);
    expect(_canSend(tester), isFalse);
    await _tap(tester, find.text('Tôi tự nguyện rời đoàn.'));
    expect(_canSend(tester), isFalse);
    await _tap(tester, find.text('Tôi tự chịu trách nhiệm.'));
    expect(_canSend(tester), isTrue);

    await _tap(tester, _send);
    expect(api.forms, isEmpty);
    await _tap(tester, find.text('Tôi cam kết'));

    expect(api.forms.single, {
      'id': isA<String>(),
      'reason': 'Công ty có việc gấp',
      'emergencyPhone': '0905123456',
      'commitmentVersion': '2026-12',
      'acceptedItems': ['voluntary', 'own_responsibility'],
    });
    expect(find.textContaining('bạn vẫn thuộc đoàn'), findsOneWidget);
  });

  testWidgets('a failed request keeps the form and retries with the same id', (
    tester,
  ) async {
    final api = _FakeApi()..failure = networkFailure;
    await _card(tester, api);
    await _fillForm(tester);
    await _tap(tester, find.text('Tôi tự nguyện rời đoàn.'));
    await _tap(tester, find.text('Tôi tự chịu trách nhiệm.'));
    await _tap(tester, _send);
    await _tap(tester, find.text('Tôi cam kết'));
    expect(find.textContaining('Cần có mạng để gửi'), findsOneWidget);
    expect(find.text('Công ty có việc gấp'), findsOneWidget);
    api.failure = null;
    await _tap(tester, _send);
    await _tap(tester, find.text('Tôi cam kết'));
    expect(api.forms, hasLength(2));
    expect(api.forms.first['id'], api.forms.last['id']);
  });

  testWidgets('a Camper can withdraw while the Porter has not decided', (
    tester,
  ) async {
    final api = _FakeApi(
      blocked: 'EARLY_LEAVE_PENDING',
      leave: earlyLeaveJson(),
    );
    await _card(tester, api);
    await _tap(tester, find.text('Rút lại yêu cầu'));
    expect(api.withdrawn, ['leave-1']);
    expect(find.widgetWithText(CtmsButton, 'Xin rời đoàn sớm'), findsOneWidget);
  });

  testWidgets('a Camper learns the decision without reopening the screen', (
    tester,
  ) async {
    final api = _FakeApi(
      blocked: 'EARLY_LEAVE_PENDING',
      leave: earlyLeaveJson(),
    );
    await _card(tester, api);
    api
      ..blocked = null
      ..leave = earlyLeaveJson(
        status: 'declined',
        declineReason: 'Trời sắp tối',
      );
    await tester.pump(const Duration(seconds: 20));
    await tester.pumpAndSettle();
    expect(find.text('Porter chưa đồng ý: Trời sắp tối'), findsOneWidget);
    expect(find.widgetWithText(CtmsButton, 'Xin rời đoàn sớm'), findsOneWidget);

    api
      ..blocked = 'MEMBER_ALREADY_LEFT'
      ..leave = earlyLeaveJson(status: 'approved');
    await tester.pump(const Duration(seconds: 20));
    await tester.pumpAndSettle();
    expect(find.textContaining('Bạn đã rời đoàn lúc'), findsOneWidget);
    expect(find.byType(CtmsButton), findsNothing);
  });

  testWidgets(
    'a Camper who needs rescue is told so, and an outsider sees nothing',
    (tester) async {
      final api = _FakeApi(blocked: 'MEMBER_AWAITING_RESCUE');
      await _card(tester, api);
      expect(find.textContaining('Bạn đang chờ cứu trợ'), findsOneWidget);
      expect(find.byType(CtmsButton), findsNothing);

      await tester.pumpWidget(const SizedBox());
      await _card(
        tester,
        _FakeApi()..fetchFailure = ApiException('Not found', statusCode: 404),
      );
      expect(find.text('Rời đoàn sớm'), findsNothing);
    },
  );

  test('phone numbers may be typed with separators', () {
    expect(normalizePhone('0905 123 456'), '0905123456');
    expect(normalizePhone('+84 905.123.456'), '+84905123456');
    expect(normalizePhone('12345'), isNull);
  });

  testWidgets('the Porter must have met the Camper to let them leave', (
    tester,
  ) async {
    final api = FakeGroupStatusApi(
      groupJson(
        members: [groupMember('m1', 'Phạm Thu Trang', leave: 'pending')],
      ),
    );
    await _panel(tester, api);
    expect(find.text('Lý do: Công ty có việc gấp'), findsOneWidget);
    expect(find.text('Người thân: 0905123456'), findsOneWidget);
    await _tap(tester, find.text('Xác nhận cho rời đoàn'));
    final confirm = find.widgetWithText(FilledButton, 'Cho rời đoàn');
    expect(tester.widget<FilledButton>(confirm).onPressed, isNull);
    await _tap(tester, find.byType(CheckboxListTile));
    await _tap(tester, confirm);
    expect(api.decided, {'leave-1': null});
  });

  testWidgets('the Porter gives a reason to decline', (tester) async {
    final api = FakeGroupStatusApi(
      groupJson(
        members: [groupMember('m1', 'Phạm Thu Trang', leave: 'pending')],
      ),
    );
    await _panel(tester, api);
    await _tap(tester, find.text('Chưa đồng ý'));
    final confirm = find.widgetWithText(FilledButton, 'Gửi');
    expect(tester.widget<FilledButton>(confirm).onPressed, isNull);
    await tester.enterText(find.byType(TextField), 'Trời sắp tối');
    await tester.pumpAndSettle();
    await _tap(tester, confirm);
    expect(api.decided, {'leave-1': 'Trời sắp tối'});
  });

  testWidgets('a member who left stays visible without actions', (
    tester,
  ) async {
    await _panel(
      tester,
      FakeGroupStatusApi(
        groupJson(
          members: [
            groupMember(
              'm1',
              'Phạm Thu Trang',
              status: 'left',
              leave: 'approved',
            ),
          ],
        ),
      ),
    );
    expect(find.text('Đã rời đoàn'), findsOneWidget);
    expect(find.byType(CtmsButton), findsNothing);
  });

  testWidgets('the Trip cannot end while a request waits', (tester) async {
    Future<void> rollCall(List<Map<String, Object?>> members) async {
      await tester.pumpWidget(
        MaterialApp(
          home: RollCallScreen(
            key: UniqueKey(),
            group: GroupStatus.fromJson(groupJson(members: members)),
          ),
        ),
      );
      await tester.pumpAndSettle();
    }

    await rollCall([groupMember('m1', 'Phạm Thu Trang', leave: 'pending')]);
    expect(find.text('Chưa xử lý yêu cầu rời đoàn.'), findsOneWidget);

    await rollCall([
      groupMember('m1', 'Phạm Thu Trang', status: 'left', leave: 'approved'),
      groupMember('m2', 'Vũ Đức Anh'),
    ]);
    expect(find.text('Phạm Thu Trang'), findsNothing);
    await _tap(tester, find.text('Có mặt an toàn'));
    expect(
      tester
          .widget<CtmsButton>(
            find.widgetWithText(CtmsButton, 'Kết thúc chuyến đi'),
          )
          .onPressed,
      isNotNull,
    );
  });
}
