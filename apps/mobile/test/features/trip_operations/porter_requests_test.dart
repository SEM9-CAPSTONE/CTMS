import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/api/api_exception.dart';
import 'package:mobile/features/trip_operations/application/trip_operations_providers.dart';
import 'package:mobile/features/trip_operations/data/porter_requests_api.dart';
import 'package:mobile/features/trip_operations/presentation/porter_requests_panel.dart';

PorterTripRequest request({String status = 'pending', bool expired = false}) =>
    PorterTripRequest.fromJson({
      'id': 'private-request-id',
      'tripId': 'private-trip-id',
      'status': status,
      'requestedRole': 'support',
      'note': 'Hỗ trợ đoàn tại điểm tập trung.',
      'expiresAt': DateTime.now()
          .add(Duration(days: expired ? -1 : 1))
          .toUtc()
          .toIso8601String(),
      'trip': {
        'title': 'Khám phá bán đảo Sơn Trà',
        'status': 'published',
        'startsAt': '2026-12-10T01:00:00Z',
        'endsAt': '2026-12-10T09:00:00Z',
      },
    });

class FakeRequests implements PorterRequestsApi {
  List<PorterTripRequest> rows = [request()];
  Object? error;
  Object? readError;
  int responses = 0;
  bool? accepted;
  Completer<void>? pending;
  @override
  Future<List<PorterTripRequest>> mine(String accountId) async {
    if (readError != null) throw readError!;
    return rows;
  }
  @override
  Future<void> respond(
    String accountId,
    String requestId, {
    required bool accept,
  }) async {
    responses++;
    accepted = accept;
    if (pending != null) await pending!.future;
    if (error != null) throw error!;
    rows = [request(status: accept ? 'accepted' : 'declined')];
  }
}

Future<void> mount(
  WidgetTester tester,
  FakeRequests api, {
  ValueChanged<String>? onView,
}) async {
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        porterOperationsAccountProvider.overrideWithValue('porter-account'),
        porterRequestsApiProvider.overrideWithValue(api),
      ],
      child: MaterialApp(
        home: Scaffold(
          body: PorterRequestsPanel(
            accountId: 'porter-account',
            onViewTrip: onView ?? (_) {},
          ),
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('empty inbox and failed reads have distinct retryable states', (tester) async {
    final api = FakeRequests()..rows = [];
    await mount(tester, api);
    expect(find.text('Chưa có lời mời tham gia chuyến đi'), findsOneWidget);
    api.readError = ApiException('RAW_ERROR', statusCode: 403);
    final container = ProviderScope.containerOf(tester.element(find.byType(PorterRequestsPanel)));
    container.invalidate(porterTripRequestsProvider('porter-account'));
    await tester.pumpAndSettle();
    expect(find.textContaining('không có quyền'), findsOneWidget);
    expect(find.text('Thử lại'), findsOneWidget);
    expect(find.textContaining('RAW_ERROR'), findsNothing);
    api.readError = null;
    api.rows = [request()];
    await tester.tap(find.text('Thử lại'));
    await tester.pumpAndSettle();
    expect(find.text('Khám phá bán đảo Sơn Trà'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('account changes while confirming never submit the previous account invitation', (tester) async {
    final api = FakeRequests();
    final account = StateProvider<String?>((ref) => 'porter-account');
    late ProviderContainer container;
    await tester.pumpWidget(ProviderScope(
      overrides: [
        porterOperationsAccountProvider.overrideWith((ref) => ref.watch(account)),
        porterRequestsApiProvider.overrideWithValue(api),
      ],
      child: MaterialApp(home: Scaffold(body: Consumer(builder: (context, ref, _) {
        container = ProviderScope.containerOf(context);
        return PorterRequestsPanel(accountId: 'porter-account', onViewTrip: (_) {});
      }))),
    ));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Chấp nhận'));
    await tester.pumpAndSettle();
    container.read(account.notifier).state = 'another-account';
    await tester.tap(find.widgetWithText(FilledButton, 'Chấp nhận').last);
    await tester.pumpAndSettle();
    expect(api.responses, 0);
    await tester.pumpWidget(const SizedBox());
  });
  testWidgets(
    'shows invitation at narrow width with no internal IDs or overflow',
    (tester) async {
      tester.view.physicalSize = const Size(320, 740);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      await mount(tester, FakeRequests());
      expect(find.text('Khám phá bán đảo Sơn Trà'), findsOneWidget);
      expect(find.text('Vai trò: Hỗ trợ'), findsOneWidget);
      expect(find.textContaining('private-'), findsNothing);
      expect(find.text('Chấp nhận'), findsOneWidget);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets('cancel confirmation sends no response', (tester) async {
    final api = FakeRequests();
    await mount(tester, api);
    await tester.tap(find.text('Chấp nhận'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Quay lại'));
    await tester.pumpAndSettle();
    expect(api.responses, 0);
    await tester.pumpWidget(const SizedBox());
  });

  for (final accept in [true, false]) {
    testWidgets(
      'confirmed ${accept ? 'accept' : 'decline'} refreshes invitation state',
      (tester) async {
        final api = FakeRequests();
        String? viewed;
        await mount(tester, api, onView: (id) => viewed = id);
        final label = accept ? 'Chấp nhận' : 'Từ chối';
        await tester.tap(find.text(label));
        await tester.pumpAndSettle();
        await tester.tap(find.widgetWithText(FilledButton, label).last);
        await tester.pumpAndSettle();
        expect(api.responses, 1);
        expect(api.accepted, accept);
        expect(
          find.text(accept ? 'Đã chấp nhận' : 'Đã từ chối'),
          findsOneWidget,
        );
        if (accept) {
          await tester.tap(find.text('Xem chuyến đi'));
          expect(viewed, 'private-trip-id');
        }
        expect(find.widgetWithText(FilledButton, 'Chấp nhận'), findsNothing);
        await tester.pumpWidget(const SizedBox());
      },
    );
  }

  testWidgets('expired or cancelled invitations have no response buttons', (
    tester,
  ) async {
    final api = FakeRequests()
      ..rows = [request(expired: true), request(status: 'cancelled')];
    await mount(tester, api);
    expect(find.text('Không còn hiệu lực'), findsOneWidget);
    expect(find.text('Chủ chuyến đã hủy'), findsOneWidget);
    expect(find.widgetWithText(FilledButton, 'Chấp nhận'), findsNothing);
    expect(find.widgetWithText(OutlinedButton, 'Từ chối'), findsNothing);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('conflict reconciles server state without exposing raw errors', (
    tester,
  ) async {
    final api = FakeRequests()
      ..error = ApiException('RAW_SERVER_DETAIL', statusCode: 409);
    await mount(tester, api);
    await tester.tap(find.text('Chấp nhận'));
    await tester.pumpAndSettle();
    api.rows = [request(status: 'cancelled')];
    await tester.tap(find.widgetWithText(FilledButton, 'Chấp nhận').last);
    await tester.pumpAndSettle();
    expect(find.textContaining('trùng lịch'), findsOneWidget);
    expect(find.text('Chủ chuyến đã hủy'), findsOneWidget);
    expect(find.textContaining('RAW_SERVER_DETAIL'), findsNothing);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets(
    'pending response disables both actions to prevent duplicate submits',
    (tester) async {
      final api = FakeRequests()..pending = Completer<void>();
      await mount(tester, api);
      await tester.tap(find.text('Chấp nhận'));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(FilledButton, 'Chấp nhận').last);
      await tester.pumpAndSettle();
      expect(
        tester
            .widget<FilledButton>(
              find.widgetWithText(FilledButton, 'Chấp nhận'),
            )
            .onPressed,
        isNull,
      );
      expect(
        tester
            .widget<OutlinedButton>(
              find.widgetWithText(OutlinedButton, 'Từ chối'),
            )
            .onPressed,
        isNull,
      );
      api.pending!.complete();
      await tester.pumpAndSettle();
      expect(api.responses, 1);
      await tester.pumpWidget(const SizedBox());
    },
  );
}
