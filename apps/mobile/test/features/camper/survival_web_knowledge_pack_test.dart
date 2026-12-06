import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/camper/data/emergency_safety_engine.dart';
import 'package:mobile/features/camper/data/survival_local_model_web.dart';
import 'package:mobile/features/camper/data/survival_local_policy_v1.dart';
import 'package:mobile/features/camper/data/survival_model_store.dart';
import 'package:mobile/features/camper/data/survival_web_knowledge_pack.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('SurvivalWebKnowledgePack', () {
    const pack = SurvivalWebKnowledgePack();

    test('every built-in entry passes localSafetyPolicyV1 and safety filters', () {
      expect(defaultWebSurvivalKnowledgeEntries, isNotEmpty);
      for (final entry in defaultWebSurvivalKnowledgeEntries) {
        expect(
          allowsLocalModelAnswerV1(entry.body),
          isTrue,
          reason: 'Entry "${entry.id}" must comply with allowsLocalModelAnswerV1',
        );
        expect(
          blocksEmergencyConflictingOutput(entry.body),
          isFalse,
          reason:
              'Entry "${entry.id}" must not trigger emergency conflicting output filter',
        );
      }
    });

    test('answers accented Vietnamese and English queries allowed by local policy', () {
      final queries = <String, String>{
        'cách đóng gói ba lô đi leo núi': 'ba lô',
        'chuẩn bị giày và tất đi rừng': 'giày',
        'nên mang áo khoác và áo mưa gì': '3 lớp',
        'chọn lều và túi ngủ qua đêm': 'túi ngủ',
        'cách đọc bản đồ và dùng la bàn': 'la bàn',
        'checklist trang bị cần mang': 'Checklist',
        'packing backpack camping gear': 'ba lô',
      };

      for (final entry in queries.entries) {
        expect(
          allowsLocalModelTextV1(entry.key),
          isTrue,
          reason: 'Query "${entry.key}" should be permitted by local policy',
        );
        final answer = pack.answer(entry.key);
        expect(answer, isNotNull, reason: 'No answer for "${entry.key}"');
        expect(
          answer!.toLowerCase(),
          contains(entry.value.toLowerCase()),
          reason: 'Expected "${entry.value}" in answer for "${entry.key}"',
        );
        expect(
          allowsLocalModelAnswerV1(answer),
          isTrue,
          reason: 'Generated answer for "${entry.key}" must pass local policy',
        );
      }

      // Also matches unaccented Vietnamese directly in the knowledge pack.
      final unaccented = pack.answer('chuan bi giay va tat trekking');
      expect(unaccented, isNotNull);
      expect(unaccented!.toLowerCase(), contains('giày'));
      expect(allowsLocalModelAnswerV1(unaccented), isTrue);
    });

    test('serializes and deserializes cleanly', () {
      final restored = SurvivalWebKnowledgePack.tryParse(pack.toJsonString());
      expect(restored, isNotNull);
      expect(restored!.id, webSurvivalKnowledgePackId);
      expect(restored.version, webSurvivalKnowledgePackVersion);
      expect(restored.entries.length, defaultWebSurvivalKnowledgeEntries.length);
    });
  });

  group('Web SurvivalLocalModel', () {
    setUp(() {
      FlutterSecureStorage.setMockInitialValues({});
    });

    test('downloads, persists across instances, and generates offline answers', () async {
      final model = SurvivalLocalModel(enabled: true);
      expect(model.supported, isTrue);
      expect(await model.latestReady(), isFalse);
      await expectLater(
        model.generate('cách đóng gói ba lô'),
        throwsA(LocalModelFailure.unavailable),
      );

      final progressEvents = <int>[];
      await model.download(progressEvents.add);
      expect(progressEvents, isNotEmpty);
      expect(await model.latestReady(), isTrue);

      // Simulate browser reload with a brand-new instance reading persisted storage.
      final reloaded = SurvivalLocalModel(enabled: true);
      expect(await reloaded.latestReady(), isTrue);

      final reply = await reloaded.generate('hướng dẫn đọc bản đồ và la bàn');
      expect(reply.text, contains('la bàn'));
      expect(reply.modelId, webSurvivalKnowledgePackId);
      expect(reply.modelVersion, webSurvivalKnowledgePackVersion);
      expect(reply.runtimeConfigVersion, webSurvivalKnowledgeRuntimeVersion);
      expect(allowsLocalModelAnswerV1(reply.text), isTrue);
    });

    test('remains unavailable when disabled', () async {
      final model = SurvivalLocalModel(enabled: false);
      expect(model.supported, isFalse);
      expect(await model.latestReady(), isFalse);
      await expectLater(
        model.download((_) {}),
        throwsA(LocalModelFailure.unavailable),
      );
    });
  });
}
