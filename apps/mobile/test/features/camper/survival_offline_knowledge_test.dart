import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/camper/application/survival_chat_controller.dart';
import 'package:mobile/features/camper/data/survival_chat_api.dart';
import 'package:mobile/features/camper/data/survival_local_model.dart';
import 'package:mobile/features/camper/data/survival_offline_knowledge.dart';
import 'package:mobile/features/sync/application/connectivity_source.dart';

class _InMemoryKnowledgeStorage implements SurvivalOfflineKnowledgeStorage {
  String? value;

  @override
  Future<String?> read() async => value;

  @override
  Future<void> write(String contents) async {
    value = contents;
  }
}

class _FakeConnectivity implements ConnectivitySource {
  bool online = false;

  @override
  Future<bool> isConnected() async => online;

  @override
  Stream<bool> get onConnectivityChanged => const Stream.empty();
}

class _DisabledLocalModel extends SurvivalLocalModel {
  _DisabledLocalModel() : super(enabled: false);

  @override
  bool get supported => false;

  @override
  Future<bool> latestReady() async => false;
}

SurvivalOfflineKnowledgePack _samplePack() {
  return SurvivalOfflineKnowledgePack(
    schemaVersion: 1,
    packVersion: 'test-pack-v1',
    generatedAt: '2026-12-06T10:00:00Z',
    documentCount: 3,
    chunkCount: 4,
    syncedAt: DateTime.utc(2026, 12, 6, 10, 0),
    entries: const [
      OfflineKnowledgeChunk(
        chunkId: '11111111-1111-4111-8111-111111111111',
        chunkSetId: '22222222-2222-4222-8222-222222222222',
        chunkIndex: 0,
        documentId: '33333333-3333-4333-8333-333333333333',
        documentVersionId: '44444444-4444-4444-8444-444444444444',
        sourceVersion: 1,
        title: 'Hướng dẫn tìm nguồn nước và lọc nước an toàn khi dã ngoại',
        classification: 'WATER_SAFETY',
        locale: 'vi',
        headings: ['Khử trùng nước bằng phương pháp đun sôi'],
        content:
            'Đun sôi nước bùng ít nhất 1 phút ở độ cao dưới 2.000m và 3 phút trên 2.000m. Lọc sơ cặn đất qua vải sạch trước khi đun.',
        attribution: 'DiTrek (CC BY-SA 4.0)',
        locations: [(page: 2, itemRef: '#/texts/1')],
      ),
      OfflineKnowledgeChunk(
        chunkId: '11111111-1111-4111-8111-111111111112',
        chunkSetId: '22222222-2222-4222-8222-222222222223',
        chunkIndex: 0,
        documentId: '33333333-3333-4333-8333-333333333334',
        documentVersionId: '44444444-4444-4444-8444-444444444445',
        sourceVersion: 1,
        title: 'Sổ tay sơ cứu cơ bản khi trekking và sinh tồn nơi hoang dã',
        classification: 'FIRST_AID',
        locale: 'vi',
        headings: ['Sơ cứu khi bị rắn cắn trong rừng'],
        content:
            'Giữ nạn nhân nằm yên, tháo trang sức quanh chi bị cắn, nẹp bất động ngang hoặc thấp hơn tim và gọi cấp cứu 115. Tuyệt đối không rạch vết cắn hay hút nọc độc.',
        attribution: 'DiTrek (CC BY-SA 4.0)',
        locations: [(page: 1, itemRef: '#/texts/0')],
      ),
      OfflineKnowledgeChunk(
        chunkId: '11111111-1111-4111-8111-111111111113',
        chunkSetId: '22222222-2222-4222-8222-222222222223',
        chunkIndex: 1,
        documentId: '33333333-3333-4333-8333-333333333334',
        documentVersionId: '44444444-4444-4444-8444-444444444445',
        sourceVersion: 1,
        title: 'Sổ tay sơ cứu cơ bản khi trekking và sinh tồn nơi hoang dã',
        classification: 'FIRST_AID',
        locale: 'vi',
        headings: ['Phòng ngừa và xử lý hạ thân nhiệt (Hypothermia)'],
        content:
            'Đưa nạn nhân vào nơi kín gió, thay quần áo ướt, bọc khô bằng túi ngủ và chăn giữ nhiệt khẩn cấp, làm ấm vùng ngực và cổ từ từ.',
        attribution: 'DiTrek (CC BY-SA 4.0)',
        locations: [(page: 4, itemRef: '#/texts/3')],
      ),
      OfflineKnowledgeChunk(
        chunkId: '11111111-1111-4111-8111-111111111114',
        chunkSetId: '22222222-2222-4222-8222-222222222224',
        chunkIndex: 0,
        documentId: '33333333-3333-4333-8333-333333333335',
        documentVersionId: '44444444-4444-4444-8444-444444444446',
        sourceVersion: 1,
        title: 'Cẩm nang chuẩn bị trang bị và kỹ năng định hướng leo núi rừng',
        classification: 'TREKKING_SAFETY',
        locale: 'vi',
        headings: ['Xử lý khi bị lạc đường trong rừng (Quy tắc STOP)'],
        content:
            'Áp dụng quy tắc STOP: Dừng lại (Stop), Suy nghĩ (Think), Quan sát (Observe), Lập kế hoạch (Plan). Ở yên vị trí an toàn và thổi còi 3 tiếng ngắn lặp lại.',
        attribution: 'DiTrek (CC BY-SA 4.0)',
        locations: [(page: 5, itemRef: '#/texts/4')],
      ),
    ],
  );
}

void main() {
  group('SurvivalOfflineKnowledgePack', () {
    final pack = _samplePack();

    test('matches accented and unaccented Vietnamese survival queries with sources', () {
      final water = pack.search('cách lọc nước suối bằng đun sôi');
      expect(water, isNotNull);
      expect(water!.answerText, contains('Đun sôi'));
      expect(water.sources, hasLength(1));
      expect(water.sources.first.title, contains('lọc nước'));
      expect(water.sources.first.locations.first.page, 2);

      final snake = pack.search('bi ran can trong rung so cuu the nao');
      expect(snake, isNotNull);
      expect(snake!.answerText, contains('không rạch vết cắn'));
      expect(snake.sources.first.classification, 'FIRST_AID');

      final hypothermia = pack.search('lạnh run bị mất nhiệt phải làm gì');
      expect(hypothermia, isNotNull);
      expect(hypothermia!.answerText, contains('túi ngủ'));

      final lost = pack.search('tách đoàn bị lạc trong rừng');
      expect(lost, isNotNull);
      expect(lost!.answerText, contains('STOP'));
    });

    test('returns null for completely unrelated queries', () {
      expect(pack.search('giá cổ phiếu công nghệ hôm nay'), isNull);
    });

    test('persists and restores cleanly through storage', () async {
      final storage = _InMemoryKnowledgeStorage();
      final store = SurvivalOfflineKnowledgeStore(storage: storage);
      expect(await store.hasPack(), isFalse);

      await store.save(pack);
      expect(storage.value, isNotNull);
      expect(jsonDecode(storage.value!), isA<Map<String, dynamic>>());

      final reloaded = SurvivalOfflineKnowledgeStore(storage: storage);
      expect(await reloaded.hasPack(), isTrue);
      final meta = await reloaded.meta();
      expect(meta?.documentCount, 3);
      expect(meta?.chunkCount, 4);
    });
  });

  group('SurvivalChatController with Offline Knowledge Pack', () {
    test('answers offline from synced knowledge pack even when local GGUF model is disabled', () async {
      final storage = _InMemoryKnowledgeStorage();
      final store = SurvivalOfflineKnowledgeStore(storage: storage);
      await store.save(_samplePack());

      final connectivity = _FakeConnectivity()..online = false;
      final container = ProviderContainer(
        overrides: [
          survivalChatAccountProvider.overrideWithValue('camper-offline'),
          connectivitySourceProvider.overrideWithValue(connectivity),
          survivalLocalModelProvider.overrideWithValue(_DisabledLocalModel()),
          survivalOfflineKnowledgeStoreProvider.overrideWithValue(store),
          survivalChatV2EnabledProvider.overrideWithValue(false),
        ],
      );
      addTearDown(container.dispose);

      final controller = container.read(survivalChatControllerProvider.notifier);
      expect(controller.send('cách đun sôi lọc nước suối ngoài rừng'), isTrue);

      await Future<void>.delayed(const Duration(milliseconds: 50));
      final turns = container.read(survivalChatControllerProvider);
      expect(turns, hasLength(1));
      expect(turns.single.failure, isNull);
      expect(turns.single.answer, isNotNull);
      expect(turns.single.answer!.text, contains('Đun sôi'));
      expect(turns.single.answer!.sources, isNotEmpty);
      expect(
        turns.single.answer!.localTrace?.path,
        'OFFLINE_KNOWLEDGE_PACK',
      );
    });
  });
}
