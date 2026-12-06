@TestOn('chrome')
library;

import 'dart:ui_web' as ui_web;

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/camper/presentation/widgets/survival_chat_input.dart';
import 'package:web/web.dart' as web;

const mobileWeb = TargetPlatformVariant({
  TargetPlatform.android,
  TargetPlatform.iOS,
});

void main() {
  late TextEditingController controller;
  late List<String> changes;
  late List<String> submissions;

  setUp(() {
    controller = TextEditingController();
    changes = [];
    submissions = [];
  });

  tearDown(() {
    controller.dispose();
  });

  Future<web.HTMLTextAreaElement> open(
    WidgetTester tester, {
    String? error,
    TextEditingController? replacement,
  }) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Center(
            child: SizedBox(
              width: 320,
              child: SurvivalChatInput(
                controller: replacement ?? controller,
                errorText: error,
                onChanged: changes.add,
                onSubmitted: submissions.add,
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    final surface = tester.widget<PlatformViewSurface>(
      find.byType(PlatformViewSurface),
    );
    return ui_web.platformViewRegistry.getViewById(surface.controller.viewId)
        as web.HTMLTextAreaElement;
  }

  void type(web.HTMLTextAreaElement input, String text) {
    input.value = text;
    input.setSelectionRange(text.length, text.length);
    input.dispatchEvent(web.Event('input'));
  }

  testWidgets(
    'mobile web uses an enabled browser input with a text keyboard',
    (tester) async {
      final input = await open(tester);
      expect(input.tagName, 'TEXTAREA');
      expect(input.rows, 1);
      expect(input.disabled, isFalse);
      expect(input.readOnly, isFalse);
      expect(input.getAttribute('inputmode'), 'text');
      expect(input.getAttribute('enterkeyhint'), 'send');
      expect(
        input.getAttribute('aria-label'),
        'Nhập câu hỏi cho trợ lý sinh tồn',
      );
      expect(
        double.parse(input.style.fontSize.replaceAll('px', '')),
        greaterThanOrEqualTo(16),
      );
      expect(find.byType(TextField), findsNothing);
      expect(tester.getSize(find.byType(HtmlElementView)).height, 48);
      expect(input.style.paddingTop, '12px');
      expect(input.style.paddingBottom, '12px');

      // The DOM field remains the same across focus changes and validation.
      input.focus();
      expect(input.matches(':focus'), isTrue);
      await tester.pumpAndSettle();
      expect(await open(tester, error: 'Hãy nhập câu hỏi.'), same(input));
      expect(input.getAttribute('aria-invalid'), 'true');
      expect(find.text('Hãy nhập câu hỏi.'), findsOneWidget);
    },
    variant: mobileWeb,
  );

  testWidgets(
    'tapping outside on mobile web blurs the textarea and preserves the draft',
    (tester) async {
      final input = await open(tester);
      const draft = 'Câu hỏi chưa gửi';
      type(input, draft);
      input.focus();
      await tester.pumpAndSettle();

      expect(input.matches(':focus'), isTrue);
      await tester.tapAt(const Offset(10, 10));
      await tester.pumpAndSettle();
      expect(input.matches(':focus'), isFalse);
      expect(input.value, draft);
      expect(controller.text, draft);
      expect(submissions, isEmpty);
    },
    variant: mobileWeb,
  );

  testWidgets(
    'browser typing, send and clearing share the chat controller',
    (tester) async {
      final input = await open(tester);
      const question = 'Làm sao đọc bản đồ khi đi trong rừng?';
      type(input, question);
      expect(controller.text, question);
      expect(changes, [question]);
      input.dispatchEvent(
        web.KeyboardEvent('keydown', web.KeyboardEventInit(key: 'Enter')),
      );
      expect(submissions, [question]);

      controller.clear();
      expect(input.value, isEmpty);
      expect(changes, [question]);
    },
    variant: mobileWeb,
  );

  testWidgets(
    'Vietnamese composition cannot accidentally submit a question',
    (tester) async {
      final input = await open(tester);
      input.dispatchEvent(web.Event('compositionstart'));
      type(input, 'đường');
      input.dispatchEvent(
        web.KeyboardEvent('keydown', web.KeyboardEventInit(key: 'Enter')),
      );
      expect(submissions, isEmpty);
      input.dispatchEvent(web.Event('compositionend'));
      input.dispatchEvent(
        web.KeyboardEvent(
          'keydown',
          web.KeyboardEventInit(key: 'Enter', isComposing: true),
        ),
      );
      expect(submissions, isEmpty);
      input.dispatchEvent(
        web.KeyboardEvent('keydown', web.KeyboardEventInit(key: 'Enter')),
      );
      expect(submissions, ['đường']);
    },
    variant: mobileWeb,
  );

  testWidgets(
    'account draft resets and controller replacement update the DOM',
    (tester) async {
      final input = await open(tester);
      type(input, 'Câu hỏi chưa gửi');
      final next = TextEditingController(text: 'Câu hỏi mới');
      addTearDown(next.dispose);
      expect(await open(tester, replacement: next), same(input));
      expect(input.value, 'Câu hỏi mới');
      controller.text = 'Nội dung cũ';
      expect(input.value, 'Câu hỏi mới');
      next.clear();
      expect(input.value, isEmpty);

      await tester.pumpWidget(const SizedBox.shrink());
      type(input, 'Không gửi sau khi rời màn hình');
      expect(next.text, isEmpty);
      expect(changes, ['Câu hỏi chưa gửi']);
    },
    variant: mobileWeb,
  );

  testWidgets(
    'mobile web grows to five lines, preserves Shift Enter and shrinks after clearing',
    (tester) async {
      final input = await open(tester);
      type(input, List.filled(8, 'Nội dung câu hỏi').join('\n'));
      await tester.pumpAndSettle();
      expect(tester.getSize(find.byType(HtmlElementView)).height, 136);
      input.dispatchEvent(
        web.KeyboardEvent(
          'keydown',
          web.KeyboardEventInit(key: 'Enter', shiftKey: true),
        ),
      );
      expect(submissions, isEmpty);
      controller.clear();
      await tester.pumpAndSettle();
      expect(tester.getSize(find.byType(HtmlElementView)).height, 48);
    },
    variant: mobileWeb,
  );

  testWidgets(
    'other web platforms retain the Flutter text field',
    (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SurvivalChatInput(
              controller: controller,
              onChanged: changes.add,
              onSubmitted: submissions.add,
            ),
          ),
        ),
      );
      expect(find.byType(TextField), findsOneWidget);
      expect(find.byType(HtmlElementView), findsNothing);
    },
    variant: TargetPlatformVariant.only(TargetPlatform.windows),
  );
}
