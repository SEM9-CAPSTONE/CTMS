import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/camper/presentation/widgets/survival_emergency_action.dart';

void main() {
  Widget screen({
    required bool active,
    bool reducedMotion = false,
    VoidCallback? onPressed,
  }) => MaterialApp(
    builder: (context, child) => MediaQuery(
      data: MediaQuery.of(context).copyWith(disableAnimations: reducedMotion),
      child: child!,
    ),
    home: Scaffold(
      appBar: AppBar(
        actions: [
          SurvivalEmergencyAction(active: active, onPressed: onPressed),
        ],
      ),
    ),
  );

  double ringScale(WidgetTester tester) => tester
      .widget<ScaleTransition>(find.byKey(const ValueKey('sos-alert-rings')))
      .scale
      .value;

  testWidgets(
    'pulses only for an active emergency and never invokes SOS automatically',
    (tester) async {
      var openings = 0;
      await tester.pumpWidget(
        screen(active: true, onPressed: () => openings++),
      );
      final initial = ringScale(tester);
      await tester.pump(const Duration(milliseconds: 550));
      expect(ringScale(tester), isNot(initial));
      expect(
        find.descendant(
          of: find.byType(SurvivalEmergencyAction),
          matching: find.byType(FadeTransition),
        ),
        findsNothing,
      );
      expect(
        tester.widget<Icon>(find.byIcon(Icons.emergency_outlined)).size,
        24,
      );
      expect(openings, 0);
      await tester.tap(find.byTooltip('Gửi tín hiệu SOS'));
      expect(openings, 1);
      await tester.pumpWidget(
        screen(active: false, onPressed: () => openings++),
      );
      await tester.pump(const Duration(seconds: 3));
      expect(find.byKey(const ValueKey('sos-alert-rings')), findsNothing);
      expect(openings, 1);
    },
  );

  testWidgets('respects reduced motion while keeping SOS available', (
    tester,
  ) async {
    var openings = 0;
    await tester.pumpWidget(
      screen(active: true, reducedMotion: true, onPressed: () => openings++),
    );
    await tester.pump(const Duration(seconds: 3));
    expect(ringScale(tester), 1);
    await tester.tap(find.byTooltip('Gửi tín hiệu SOS'));
    expect(openings, 1);
  });

  testWidgets('disables repeated opening while confirmation is already open', (
    tester,
  ) async {
    await tester.pumpWidget(screen(active: true, reducedMotion: true));
    expect(
      tester.widget<IconButton>(find.byType(IconButton)).onPressed,
      isNull,
    );
  });
}
