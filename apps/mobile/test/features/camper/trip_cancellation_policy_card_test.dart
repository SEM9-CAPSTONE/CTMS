import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/camper/domain/cancellation_policy_tiers.dart';
import 'package:mobile/features/camper/presentation/trip_cancellation_policy_card.dart';

const _defaultPolicy = {
  'version': 1,
  'rules': [
    {'minHoursBeforeTrip': 0, 'refundPercent': 0},
    {'minHoursBeforeTrip': 72, 'refundPercent': 100},
    {'minHoursBeforeTrip': 48, 'refundPercent': 30},
  ],
  'policy': 'Hủy trước ít nhất 72 giờ hoàn 100%.',
};

Future<void> _pump(WidgetTester tester, Widget card) => tester.pumpWidget(
  MaterialApp(
    home: Scaffold(body: SingleChildScrollView(child: card)),
  ),
);

void main() {
  test('orders refund tiers from the earliest cancellation', () {
    expect(camperCancellationTiers(_defaultPolicy), [
      'Trước giờ khởi hành ít nhất 72 giờ: hoàn 100%',
      'Từ 48 đến dưới 72 giờ: hoàn 30%',
      'Dưới 48 giờ: không hoàn tiền',
    ]);
  });

  test('falls back to the policy text for an unknown rule format', () {
    expect(
      camperCancellationTiers({
        'version': 2,
        'policy': 'Hủy trước 48 giờ hoàn 100%.',
      }),
      ['Hủy trước 48 giờ hoàn 100%.'],
    );
    expect(camperCancellationTiers(null), isNull);
  });

  testWidgets('shows Camper tiers and the Host or system cancellation rule', (
    tester,
  ) async {
    await _pump(
      tester,
      const TripCancellationPolicyCard(cancellationPolicy: _defaultPolicy),
    );

    expect(find.text('Chính sách hoàn hủy'), findsOneWidget);
    expect(find.text('Khi bạn hủy đặt chỗ'), findsOneWidget);
    expect(find.text('Từ 48 đến dưới 72 giờ: hoàn 30%'), findsOneWidget);
    expect(
      find.text('Sau giờ khởi hành không thể tự hủy đặt chỗ.'),
      findsOneWidget,
    );
    expect(
      find.text('Khi chuyến đi bị hủy bởi chủ chuyến hoặc hệ thống'),
      findsOneWidget,
    );
    expect(
      find.textContaining('bạn được hoàn 100% số tiền đã thanh toán'),
      findsOneWidget,
    );
  });

  testWidgets('keeps the section visible when the policy is unavailable', (
    tester,
  ) async {
    await _pump(
      tester,
      const TripCancellationPolicyCard(cancellationPolicy: null),
    );

    expect(
      find.text('Chưa có thông tin mức hoàn tiền cho chuyến đi này.'),
      findsOneWidget,
    );
    expect(
      find.text('Khi chuyến đi bị hủy bởi chủ chuyến hoặc hệ thống'),
      findsOneWidget,
    );
  });
}
