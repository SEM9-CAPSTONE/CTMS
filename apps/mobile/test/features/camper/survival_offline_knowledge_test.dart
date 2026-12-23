import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/auth/application/auth_controller.dart';
import 'package:mobile/features/auth/domain/auth_user.dart';
import 'package:mobile/features/auth/domain/user_role.dart';
import 'package:mobile/features/camper/application/survival_chat_controller.dart';
import 'package:mobile/features/camper/data/emergency_safety_engine.dart';
import 'package:mobile/features/camper/data/offline_camping_handbook.dart';
import 'package:mobile/features/camper/data/survival_chat_api.dart';
import 'package:mobile/features/camper/data/survival_local_model.dart';
import 'package:mobile/features/camper/data/survival_local_policy_v1.dart';
import 'package:mobile/features/camper/data/survival_offline_knowledge.dart';
import 'package:mobile/features/camper/data/survival_offline_topics.dart';
import 'package:mobile/features/camper/presentation/camper_ai_assistant_screen.dart';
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
  group('Offline camping handbook', () {
    test('matches specific preparation topics without generating advice', () {
      const checks = {
        'Cắm trại có thể đốt lửa trại ở đâu?': 'lệnh cấm',
        'Dập tắt lửa trại trước lúc rời đi': 'nguội hẳn',
        'Cắm trại ngay bờ suối có ổn không?': 'bãi bồi',
        'Cách che mưa cho lều': 'mép tấm lót',
        'Neo lều trên đất cứng như thế nào?': 'điểm neo',
        'Nau an trong leu co an toan khong?': 'Khí CO',
        'Thức ăn để trong lều qua đêm được chứ?': 'Không để đồ ăn',
        'Bảo quản thịt sống khi không có tủ lạnh': 'giữ lạnh',
        'Đi rừng không có nhà vệ sinh': 'túi chuyên dụng',
        'Chống muỗi khi ngủ lều': 'lưới',
        'Trong đoàn có bạn đi chậm thì sao?': 'gần đầu đoàn',
        'Xuống dốc trơn thế nào?': 'bước ngắn',
        'Đi dép leo núi được không?': 'giày',
        'Có nên lội suối khi dòng nước chảy xiết?': 'Đừng cố lội',
        'Đường mòn chìm trong sương mù, làm sao?': 'Dừng cả nhóm',
        'Tối trời mà chưa đến điểm hạ trại': 'Dừng cả nhóm',
        'Leo núi bao giờ cần quay về?': 'quay đầu',
        'Chọn thực phẩm mang đi rừng mấy ngày': 'dự phòng',
        'Trekking mùa mưa mang gì?': 'túi kín',
        'Trời rét mặc mấy lớp áo?': '3 lớp',
        'Cắm trại cần đồ ngủ nào?': 'túi ngủ',
      };
      for (final check in checks.entries) {
        final answer = offlineCampingGuide(check.key);
        expect(answer, contains(check.value), reason: check.key);
        expect(allowsLocalModelAnswerV1(answer!), isTrue, reason: check.key);
        expect(blocksEmergencyConflictingOutput(answer), isFalse);
      }
      expect(allowsLocalModelTextV1('Đốt lửa trại ở đâu?'), isFalse);
    });

    test('a gear passage must cover all requested skills', () {
      const query = 'Chọn giày và xếp đồ trong ba lô thế nào?';
      final fallback = offlineCampingGuide(query);
      expect(fallback, contains('giày'));
      expect(fallback, contains('ba lô'));
      expect(coversGearQuestion(query, 'Cần mang giày và ba lô.'), isFalse);
      expect(coversGearQuestion(query, 'Đặt đồ nặng sát lưng.'), isFalse);
      expect(
        coversGearQuestion(query, 'Đặt đồ nặng sát lưng. Giày có độ bám tốt.'),
        isTrue,
      );
    });

    test('does not answer incidents, live queries or unrelated topics', () {
      for (final question in [
        'Nấu ăn trong lều xong khó thở, làm sao?',
        'Bi bong khi dot lua trai, lam the nao?',
        'Chọn giày khi bị phồng rộp chân',
        'Chọn giày khi bị vọp bẻ',
        'Chọn giày sau khi bị ong vò vẽ chích',
        'Bị lạc khi xuống dốc trơn',
        'Cắm trại sát suối bị nước dâng nhanh',
        'Gió hiện tại có đủ mạnh để neo lều không?',
        'Chọn chỗ dựng lều cho chuyến này',
        'Chọn áo khoác và kê đơn thuốc',
        'Đóng gói phần mềm thế nào?',
      ]) {
        expect(offlineCampingGuide(question), isNull, reason: question);
      }
    });
  });

  group('SurvivalOfflineKnowledgePack', () {
    final pack = _samplePack();

    SurvivalOfflineKnowledgePack withPassages(List<(String, String)> passages) {
      final template = pack.entries.first.toJson();
      return SurvivalOfflineKnowledgePack.tryParseMap({
        ...pack.toJson(),
        'entries': [
          for (final (index, passage) in passages.indexed)
            {
              ...template,
              'title': 'Cẩm nang an toàn',
              'chunkId': 'passage-$index',
              'chunkIndex': index,
              'headings': [passage.$1],
              'content': passage.$2,
            },
        ],
      })!;
    }

    test('keeps colloquial injury queries specific to the evidence', () {
      final narrow = withPassages([
        (
          'Chuột rút do nhiệt',
          'Thông tin về chuột rút do nhiệt khi trời nóng.',
        ),
        ('Ong châm', 'Tài liệu chỉ mô tả ong mật và vòi chích.'),
      ]);
      expect(narrow.search('Bị vọp bẻ bắp chân'), isNull);
      expect(narrow.search('Ong vò vẽ chích thì làm sao?'), isNull);
      expect(narrow.search('Vọp bẻ do nhiệt khi trời nóng'), isNotNull);
      final specific = withPassages([
        ('Chuột rút cơ', 'Hướng dẫn dành cho chuột rút cơ bắp chân.'),
        ('Ong vò vẽ', 'Thông tin dành cho trường hợp ong vò vẽ đốt.'),
      ]);
      expect(
        specific.search('Bị vọp bẻ bắp chân')?.sources.single.chunkIndex,
        0,
      );
      expect(specific.search('Ong vò vẽ chích')?.sources.single.chunkIndex, 1);
    });

    test(
      'rejects heat-only chapters even when the heading omits the cause',
      () {
        final hot = SurvivalOfflineKnowledgePack.tryParseMap({
          ...pack.toJson(),
          'entries': [
            {
              ...pack.entries.first.toJson(),
              'title': 'Heat related illnesses',
              'headings': ['Khi nào cần trợ giúp'],
              'content': 'Thông tin về chuột rút kéo dài hơn một giờ.',
            },
          ],
        })!;
        expect(hot.search('Leo dốc bị vọp bẻ ở chân'), isNull);
        expect(hot.search('Chuột rút bắp chân'), isNull);
        expect(hot.search('Chuột rút khi trời nóng'), isNotNull);
        expect(missingOfflineSubject('chan bi vop be'), contains('chuột rút'));
        expect(
          missingOfflineSubject('bị chích bởi ong vò vẽ'),
          contains('ong vò vẽ'),
        );
      },
    );

    test(
      'distinguishes an urgent report from ordinary or negated symptoms',
      () {
        for (final text in [
          'Anh ấy nôn sau khi đập đầu vào đá',
          'Ong đốt xong tôi thấy khó thở',
          'Ban minh lo mo vi soc nhiet',
          'Vừa ăn nhầm nấm độc',
          'Máu chảy mãi không ngừng',
        ]) {
          expect(hasOfflineDangerSigns(text), isTrue, reason: text);
        }
        for (final text in [
          'Cách phòng tránh sốc phản vệ',
          'Ong chích nhưng không khó thở',
          'Đập đầu, không nôn',
          'Tôi đau đầu',
        ]) {
          expect(hasOfflineDangerSigns(text), isFalse, reason: text);
        }
        final mixed = withPassages([
          ('Xử trí khi bị ong châm', 'Đắp khăn lạnh, theo dõi khó thở.'),
          ('Sốc nhiệt', 'Gọi trợ giúp và cho uống nước.'),
          ('Chảy máu', 'Chấn thương đầu có thể chảy máu.'),
        ]);
        expect(mixed.search('Ong châm rồi khó thở'), isNull);
        expect(mixed.search('Đập đầu mà nôn thì sao'), isNull);
        expect(mixed.search('Lú lẫn sau sốc nhiệt'), isNull);
      },
    );

    test('keeps sting care and escalation but blocks unsafe removal', () {
      const procedure = 'Lấy vòi chích bằng nhíp.';
      final insects = withPassages([
        (
          'Ong châm',
          '$procedure\n- Rửa sạch vùng bị chích.\n- Đến cơ sở y tế nếu khó thở.',
        ),
      ]);
      final care = insects.search('Bị ong mật đốt');
      expect(care?.answerText, contains('Rửa sạch'));
      expect(care?.answerText, contains('cơ sở y tế'));
      expect(care?.answerText, isNot(contains('nhíp')));
      expect(blocksOfflineFirstAidAdvice(procedure), isTrue);
      expect(insects.search('Vừa bị ong vò vẽ đốt'), isNull);
    });

    test('keeps foreign numbers and contradictory units out of local advice', () {
      final translated = withPassages([
        (
          'Gọi trợ giúp',
          'Gọi số khẩn cấp tại địa phương (911 trong tài liệu gốc). Báo tọa độ GPS.\n911',
        ),
        (
          'Đun sôi nước',
          'Đun sôi nước ít nhất một phút. Ở độ cao trên 1.000 mét (5.000 feet), hãy đun sôi lâu hơn.',
        ),
      ]);
      final rescue = translated.search('Cách báo tọa độ cho cứu hộ?');
      expect(rescue?.answerText, contains('số khẩn cấp tại địa phương'));
      expect(rescue?.answerText, isNot(contains('911')));
      final boiling = translated.search('Đun nước thế nào khi ở trên núi?');
      expect(boiling?.answerText, contains('không khớp'));
      expect(boiling?.answerText, isNot(contains('5.000')));
    });

    test('keeps transport evidence separate and never crosses versions', () {
      final snake = withPassages([
        ('Rắn cắn', 'Bất động chi bị rắn cắn.'),
        (
          'Chuyển đến bệnh viện',
          'Chuyển nhanh đến cơ sở y tế. Hạn chế di chuyển chi bị cắn.',
        ),
      ]);
      final result = snake.search('Rắn lục cắn ở tay');
      expect(result?.sources.map((s) => s.chunkIndex), [0, 1]);
      expect(result?.answerText, contains('cơ sở y tế'));
      final unrelated = SurvivalOfflineKnowledgePack.tryParseMap({
        ...snake.toJson(),
        'entries': [
          snake.entries.first.toJson(),
          {
            ...snake.entries.last.toJson(),
            'documentVersionId': 'another-version',
          },
        ],
      })!;
      expect(unrelated.search('Rắn lục cắn ở tay')?.sources, hasLength(1));
    });

    test('selects only relevant sections from multi-topic documents', () {
      final mixed = withPassages([
        (
          'Động vật cắn',
          'Rửa vết cắn và đến ngay cơ sở y tế.\n* Trường hợp chó cắn:\nChỉ cần theo dõi.',
        ),
        (
          'Mệt nhiệt',
          'Di chuyển đến nơi mát mẻ.\nSốc nhiệt là trường hợp khác.',
        ),
        (
          'Chủ động uống nước khi nóng',
          'Phần khác về sốc nhiệt. Khi hoạt động vừa phải, uống nước thường xuyên.',
        ),
      ]);
      final bite = mixed.search('Bị chó cắn ở chân chảy máu');
      expect(bite?.answerText, contains('cơ sở y tế'));
      expect(bite?.answerText, isNot(contains('Chỉ cần theo dõi')));
      final heat = mixed.search('Kiệt sức do nóng phải làm sao?');
      expect(heat?.answerText, contains('mát mẻ'));
      expect(heat?.answerText, isNot(contains('Sốc nhiệt')));
      final water = mixed.search('Bao lâu nên uống nước một lần khi đi bộ?');
      expect(water?.answerText, contains('uống nước thường xuyên'));
      expect(water?.answerText, isNot(contains('sốc nhiệt')));
    });

    test(
      'requires relevant blister evidence instead of burns or a landslide',
      () {
        final distractors = [
          ('Cháy nắng', 'Vùng da cháy nắng ở chân có thể bị phồng rộp.'),
          ('Sạt lở', 'Vết nứt hoặc phồng rộp trên mặt đất, đường, vỉa hè.'),
          ('Cấp cứu bỏng', 'Đây là mục về bỏng nước sôi có phồng rộp da chân.'),
        ];
        final missing = withPassages(distractors);
        final bilingual = withPassages([
          ...distractors,
          (
            'Friction blisters',
            'Friction blisters on the heel from rubbing shoes.',
          ),
        ]);
        for (final question in [
          'phồng  rộp chân',
          'phòng rộp chân',
          'chan bi phong rop khi di bo',
          'Gót chân nổi bọng nước vì giày cọ thì sao?',
          'Gót nổi mụn nước do ma sát với giày',
        ]) {
          expect(missing.search(question), isNull, reason: question);
          final hit = bilingual.search(question);
          expect(hit?.sources.single.chunkIndex, 3, reason: question);
        }
        expect(
          bilingual
              .search('Bị bỏng nước sôi ở chân phồng rộp')
              ?.sources
              .first
              .chunkIndex,
          2,
        );
        expect(
          bilingual
              .search('Cháy nắng bị phồng rộp chân')
              ?.sources
              .first
              .chunkIndex,
          0,
        );
      },
    );

    test(
      'selects concrete guidance instead of a generic checklist or form',
      () {
        final documents = withPassages([
          ('Ba lô', 'Cần sắp xếp những gì trong ba lô khi đi bộ đường dài?'),
          ('Bị lạc', 'Nếu bị lạc cần xác định vị trí của bạn bằng bản đồ.'),
          (
            'Chờ cứu hộ',
            'Phát tín hiệu cầu cứu và dùng còi nếu không có sóng.',
          ),
        ]);
        expect(documents.search('Đóng gói ba lô khi đi bộ đường dài'), isNull);
        expect(
          documents
              .search('Bị lạc mất sóng thì sao?')
              ?.sources
              .single
              .chunkIndex,
          2,
        );
      },
    );

    test('does not confuse a rising stream, drinking water and drowning', () {
      final documents = withPassages([
        ('Nước uống', 'Hướng dẫn cách lọc nước suối và đun sôi nước suối.'),
        (
          'Lũ quét',
          'Không cố băng qua vùng nước lũ. Di chuyển đến nơi cao hơn để tránh nguy cơ chết đuối.',
        ),
        ('Đuối nước', 'Đoạn cần rà soát có cụm dốc ngược đầu nạn nhân.'),
      ]);
      expect(
        documents.search('Nước suối đang dâng cao!')?.sources.single.chunkIndex,
        1,
      );
      expect(
        documents.search('Cách lọc nước uống?')?.sources.single.chunkIndex,
        0,
      );
      expect(documents.search('Bạn tôi bị đuối nước ở suối'), isNull);
    });

    test('separates a moving landslide from preparation and warning signs', () {
      final hazards = withPassages([
        (
          'Khi đất lở đe dọa',
          'Chuẩn bị ngay. Chú ý vết nứt và tìm hiểu nguy cơ sạt lở.',
        ),
      ]);
      const incident = 'Ta luy đang sạt xuống đường mòn';
      expect(hasOfflineDangerSigns(incident), isTrue);
      expect(hazards.search(incident), isNull);
      expect(hazards.search('Nhận biết sạt lở bằng cách nào?'), isNotNull);
      expect(hasOfflineDangerSigns('Dấu hiệu sạt lở là gì?'), isFalse);
      expect(
        hasOfflineDangerSigns('Cả nhóm bị kẹt trong đám cháy rừng'),
        isTrue,
      );
    });

    test('does not attach an unrelated guide to an allergy question', () {
      expect(pack.search('Sơ cứu dị ứng ở khu cắm trại'), isNull);
    });

    test(
      'matches accented and unaccented Vietnamese survival queries with sources',
      () {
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
      },
    );

    test(
      'returns null for completely unrelated queries even with broad PDF headings',
      () {
        final noisyPack = SurvivalOfflineKnowledgePack(
          schemaVersion: 1,
          packVersion: 'noisy-v1',
          generatedAt: '2026-12-06T10:00:00Z',
          documentCount: 2,
          chunkCount: 6,
          syncedAt: DateTime.utc(2026, 12, 6, 10, 0),
          entries: [
            ...pack.entries,
            const OfflineKnowledgeChunk(
              chunkId: '99999999-9999-4999-8999-999999999901',
              chunkSetId: '88888888-8888-4888-8888-888888888801',
              chunkIndex: 0,
              documentId: '77777777-7777-4777-8777-777777777701',
              documentVersionId: '66666666-6666-4666-8666-666666666601',
              sourceVersion: 1,
              title: 'PHÒNG NGỪA THẢM HỌA',
              classification: 'TREKKING_SAFETY',
              locale: 'vi',
              headings: ['Tại trường học'],
              content:
                  'Học sinh cần giữ bình tĩnh và nghe theo hướng dẫn của thầy cô khi có thiên tai.',
              locations: [(page: 10, itemRef: '#/texts/10')],
            ),
            const OfflineKnowledgeChunk(
              chunkId: '99999999-9999-4999-8999-999999999902',
              chunkSetId: '88888888-8888-4888-8888-888888888801',
              chunkIndex: 1,
              documentId: '77777777-7777-4777-8777-777777777701',
              documentVersionId: '66666666-6666-4666-8666-666666666601',
              sourceVersion: 1,
              title: 'PHÒNG NGỪA THẢM HỌA',
              classification: 'TREKKING_SAFETY',
              locale: 'vi',
              headings: ['Khi đi chợ'],
              content:
                  'Tránh khu vực đông người và không mua bán gần mái tôn lỏng lẻo.',
              locations: [(page: 11, itemRef: '#/texts/11')],
            ),
          ],
        );

        for (final offTopic in [
          'giá cổ phiếu công nghệ hôm nay',
          'học lập trình python như thế nào',
          'cách nấu phở bò ngon',
          'đi chợ mua rau gì hôm nay',
          'kết quả bóng đá ngoại hạng anh',
          'mua điện thoại iphone nào tốt',
          'trường học đóng cửa khi nào',
          'mua giày đá bóng hãng nào',
        ]) {
          expect(
            noisyPack.search(offTopic),
            isNull,
            reason: 'Off-topic query "$offTopic" must return null offline',
          );
        }
      },
    );

    test(
      'strips orphan PDF figure labels, bare page numbers, and broken bullet glyphs',
      () {
        const messy =
            '- \uF0D8 2 nẹp: chiều dài từ quá mắt cá chân\n'
            '8. \u0083 2 dây: 1 dây ngang ngực\n'
            '- ■ apply direct pressure\n'
            'Hình a\n'
            'Hình b\n'
            'Hinhc\n'
            '36\n'
            'Hinh c\n'
            'Hình 1\n'
            'Giữ nạn nhân nằm yên.';

        final cleaned = cleanOfflineDisplayText(messy);
        expect(cleaned, contains('- 2 nẹp: chiều dài từ quá mắt cá chân'));
        expect(cleaned, contains('8. 2 dây: 1 dây ngang ngực'));
        expect(cleaned, contains('- apply direct pressure'));
        expect(cleaned, contains('Giữ nạn nhân nằm yên.'));
        expect(cleaned, isNot(contains('Hình a')));
        expect(cleaned, isNot(contains('Hình b')));
        expect(cleaned, isNot(contains('Hinhc')));
        expect(cleaned, isNot(contains('Hinh c')));
        expect(cleaned, isNot(contains('\n36\n')));
        expect(cleaned, isNot(contains('\uF0D8')));
        expect(cleaned, isNot(contains('\u0083')));
        expect(cleaned, isNot(contains('■')));
      },
    );

    test(
      'strips multi-figure lines, inline figure references, captions, and bare diagram index rows while preserving prose',
      () {
        const messy =
            'Đặt nẹp dọc theo cánh tay (Hình 1, 2, 3).\n'
            'Buộc cố định theo thứ tự như hình a, b và kiểm tra mạch.\n'
            'Treo cẳng tay bằng băng tam giác, xem hình 1, hình 2.\n'
            'Hình 1   Hình 2   Hình 3\n'
            'Hình a, b\n'
            'Hình 1 2 3 a b\n'
            'Hình 1: Cách đặt nẹp cánh tay\n'
            '1 2 3\n'
            'a b\n'
            'Đường đồng mức tạo hình chữ V hướng lên vùng cao; ghi nhớ hình dáng con rắn.\n'
            '- a. Chuẩn bị:\n'
            '- 2 nẹp, 4 dây\n'
            'b. Tiến hành:\n'
            '- Đặt nẹp cố định chi.';

        final cleaned = cleanOfflineDisplayText(messy);
        expect(cleaned, contains('Đặt nẹp dọc theo cánh tay.'));
        expect(cleaned, contains('Buộc cố định theo thứ tự và kiểm tra mạch.'));
        expect(cleaned, contains('Treo cẳng tay bằng băng tam giác.'));
        expect(
          cleaned,
          contains(
            'Đường đồng mức tạo hình chữ V hướng lên vùng cao; ghi nhớ hình dáng con rắn.',
          ),
        );
        expect(cleaned, isNot(contains('Hình 1')));
        expect(cleaned, isNot(contains('Hình 2')));
        expect(cleaned, isNot(contains('Hình 3')));
        expect(cleaned, isNot(contains('Hình a')));
        expect(cleaned, isNot(contains('hình a, b')));
        expect(cleaned, isNot(contains('1 2 3')));
        expect(cleaned, isNot(contains('\na b\n')));

        final uiFormatted = formatAssistantDisplayText(messy);
        expect(uiFormatted, contains('Chuẩn bị:\n• 2 nẹp, 4 dây'));
        expect(uiFormatted, contains('Tiến hành:\n• Đặt nẹp cố định chi.'));
        expect(uiFormatted, isNot(contains('- a.')));
        expect(uiFormatted, isNot(contains('Hình 1')));
        expect(uiFormatted, isNot(contains('a b')));
      },
    );

    test(
      'preserves standalone emergency numbers and ratios while stripping bracketed/OCR figure captions and leading-line inline steps',
      () {
        const raw =
            'Gọi cấp cứu:\n'
            '115\n'
            '30/2\n'
            '15 - 20\n'
            '1. Đánh giá hiện trường [Hình 1, 2]. 2. Đặt tay như trong hình a, b. 3. Buộc nẹp ở hình 1a, 1b.\n'
            'Hình 1 Cách đặt nẹp cánh tay\n'
            'Hình 1a) Hình 1b)\n'
            'Đè trực tiếp lên vết thương để cầm máu (như hình dưới). Đắp chăn giữ ấm (hình dưới).\n'
            'Chuẩn bị: a. 2 nẹp gỗ. b. 4 dây buộc.';

        final cleaned = cleanOfflineDisplayText(raw);
        expect(cleaned, contains('\n115\n'));
        expect(cleaned, contains('\n30/2\n'));
        expect(cleaned, contains('\n15 - 20\n'));
        expect(
          cleaned,
          contains('Đè trực tiếp lên vết thương để cầm máu. Đắp chăn giữ ấm.'),
        );
        expect(
          cleaned,
          contains('1. Đánh giá hiện trường.\n2. Đặt tay.\n3. Buộc nẹp.'),
        );
        expect(cleaned, contains('Chuẩn bị:\na. 2 nẹp gỗ.\nb. 4 dây buộc.'));
        expect(cleaned, isNot(contains('Hình 1')));
        expect(cleaned, isNot(contains('hình a, b')));
        expect(cleaned, isNot(contains('hình dưới')));
      },
    );

    test(
      'strips leading section numbers from headings and formats inline 1) 2) steps as bullets',
      () {
        expect(
          cleanOfflineHeading(
            '7. Xử lý khi bị té ngã, đập đầu, gãy xương và chấn thương cột sống',
          ),
          'Xử lý khi bị té ngã, đập đầu, gãy xương và chấn thương cột sống',
        );
        expect(
          cleanOfflineHeading('II. Xử trí một số trường hợp gãy xương:'),
          'Xử trí một số trường hợp gãy xương',
        );
        expect(cleanOfflineHeading('2.1.2. Bão:'), 'Bão');

        const inlineSteps =
            'Các bước xử lý: 1) Đánh giá hiện trường an toàn. 2) Gọi cấp cứu (115) ngay. 3) Cố định chi bằng nẹp mềm.';
        final formatted = cleanOfflineDisplayText(inlineSteps);
        expect(
          formatted,
          'Các bước xử lý:\n'
          '• Đánh giá hiện trường an toàn.\n'
          '• Gọi cấp cứu (115) ngay.\n'
          '• Cố định chi bằng nẹp mềm.',
        );
      },
    );

    test('ranks ankle sprain RICE guide above femur fracture mentioning ankle', () {
      final sprainPack = SurvivalOfflineKnowledgePack(
        schemaVersion: 1,
        packVersion: 'sprain-v1',
        generatedAt: '2026-12-06T10:00:00Z',
        documentCount: 2,
        chunkCount: 2,
        syncedAt: DateTime.utc(2026, 12, 6, 10, 0),
        entries: const [
          OfflineKnowledgeChunk(
            chunkId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11',
            chunkSetId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb11',
            chunkIndex: 0,
            documentId: 'cccccccc-cccc-4ccc-8ccc-cccccccccc11',
            documentVersionId: 'dddddddd-dddd-4ddd-8ddd-dddddddddd11',
            sourceVersion: 1,
            title: 'PHÒNG NGỪA THẢM HỌA',
            classification: 'TREKKING_SAFETY',
            locale: 'vi',
            headings: ['4. Gãy xương đùi'],
            content:
                '- 2 nẹp: nẹp ngoài từ hõm nách đến quá mắt cá ngoài, nẹp trong từ bẹn đến quá mắt cá chân trong\n'
                '8. \u0083 2 dây: 1 dây ngang ngực\n'
                'Hình a\nHình b\nHinhc\n36',
            locations: [(page: 36, itemRef: '#/texts/1')],
          ),
          OfflineKnowledgeChunk(
            chunkId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa12',
            chunkSetId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb12',
            chunkIndex: 0,
            documentId: 'cccccccc-cccc-4ccc-8ccc-cccccccccc12',
            documentVersionId: 'dddddddd-dddd-4ddd-8ddd-dddddddddd12',
            sourceVersion: 1,
            title: 'Sổ tay sơ cứu cơ bản',
            classification: 'FIRST_AID',
            locale: 'vi',
            headings: [
              '3. Xử lý bong gân cổ chân, chuột rút và phồng rộp chân',
            ],
            content:
                'Khi bị bong gân cổ chân trên đường trek, áp dụng nguyên tắc RICE: nghỉ ngơi, chườm lạnh, băng ép, kê cao.',
            locations: [(page: 3, itemRef: '#/texts/2')],
          ),
        ],
      );

      final result = sprainPack.search('bị trật mắt cá chân');
      expect(result, isNotNull);
      expect(result!.answerText, contains('bong gân cổ chân'));
      expect(result.answerText, contains('RICE'));
      expect(result.answerText, isNot(contains('Gãy xương đùi')));
      expect(result.answerText, isNot(contains('Hình a')));
      expect(result.answerText, isNot(contains('\u0083')));
    });

    test(
      'matches "sơ cứu người gãy tay" to fracture treatment rather than electric shock or ISBN boilerplate',
      () {
        final pack = SurvivalOfflineKnowledgePack(
          schemaVersion: 1,
          packVersion: 'fracture-regression-v1',
          generatedAt: '2026-12-23T00:00:00Z',
          documentCount: 3,
          chunkCount: 4,
          syncedAt: DateTime.utc(2026, 12, 23, 0, 0),
          entries: const [
            OfflineKnowledgeChunk(
              chunkId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa21',
              chunkSetId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb21',
              chunkIndex: 0,
              documentId: 'cccccccc-cccc-4ccc-8ccc-cccccccccc21',
              documentVersionId: 'dddddddd-dddd-4ddd-8ddd-dddddddddd21',
              sourceVersion: 1,
              title: 'Tài liệu sơ cứu',
              classification: 'FIRST_AID',
              locale: 'vi',
              headings: ['Cách sơ cứu người bị điện giật'],
              content:
                  'Ngắt điện. Đặt nạn nhân nằm nghiêng, gập hai tay nạn nhân đặt bên dưới mặt.',
              locations: [(page: 5, itemRef: '#/texts/1')],
            ),
            OfflineKnowledgeChunk(
              chunkId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa22',
              chunkSetId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb22',
              chunkIndex: 1,
              documentId: 'cccccccc-cccc-4ccc-8ccc-cccccccccc22',
              documentVersionId: 'dddddddd-dddd-4ddd-8ddd-dddddddddd22',
              sourceVersion: 1,
              title: 'Hướng dẫn sơ cứu cơ bản',
              classification: 'FIRST_AID',
              locale: 'vi',
              headings: ['Lời khuyên cơ bản về sơ cứu tại nơi làm việc'],
              content:
                  'Phiên bản tải xuống miễn phí của INDG347. Bạn có thể mua sách tại hầu hết các hiệu sách uy tín. Mã số ISBN 978 0 7176 6668 3 Giá 10,00 bảng Anh (Gói 20 cuốn).',
              locations: [(page: 1, itemRef: '#/texts/2')],
            ),
            OfflineKnowledgeChunk(
              chunkId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa23',
              chunkSetId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb23',
              chunkIndex: 5,
              documentId: 'cccccccc-cccc-4ccc-8ccc-cccccccccc23',
              documentVersionId: 'dddddddd-dddd-4ddd-8ddd-dddddddddd23',
              sourceVersion: 1,
              title: 'Tài liệu hướng dẫn sơ cấp cứu ban đầu',
              classification: 'FIRST_AID',
              locale: 'vi',
              headings: ['1. Định nghĩa'],
              content:
                  'Gãy xương là tình trạng mất đi tính liên tục của xương.',
              locations: [(page: 10, itemRef: '#/texts/5')],
            ),
            OfflineKnowledgeChunk(
              chunkId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa24',
              chunkSetId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb23',
              chunkIndex: 11,
              documentId: 'cccccccc-cccc-4ccc-8ccc-cccccccccc23',
              documentVersionId: 'dddddddd-dddd-4ddd-8ddd-dddddddddd23',
              sourceVersion: 1,
              title: 'Tài liệu hướng dẫn sơ cấp cứu ban đầu',
              classification: 'FIRST_AID',
              locale: 'vi',
              headings: ['b) Xử trí'],
              content:
                  'Bước 1: Đánh giá nhanh toàn trạng. Cố định ổ gãy xương bằng nẹp mềm, không tự ý nắn chỉnh xương gãy và gọi 115.',
              locations: [(page: 12, itemRef: '#/texts/11')],
            ),
          ],
        );

        final result = pack.search('sơ cứu người gãy tay');
        expect(result, isNotNull);
        expect(result!.answerText, contains('Cố định ổ gãy xương'));
        expect(result.answerText, isNot(contains('điện giật')));
        expect(result.answerText, isNot(contains('ISBN')));
      },
    );

    test(
      'stitches adjacent continuation chunk when PDF splits a procedure across chunks',
      () {
        final splitPack = SurvivalOfflineKnowledgePack(
          schemaVersion: 1,
          packVersion: 'split-v1',
          generatedAt: '2026-12-06T10:00:00Z',
          documentCount: 1,
          chunkCount: 2,
          syncedAt: DateTime.utc(2026, 12, 6, 10, 0),
          entries: const [
            OfflineKnowledgeChunk(
              chunkId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa84',
              chunkSetId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb84',
              chunkIndex: 84,
              documentId: 'cccccccc-cccc-4ccc-8ccc-cccccccccc84',
              documentVersionId: 'dddddddd-dddd-4ddd-8ddd-dddddddddd84',
              sourceVersion: 1,
              title: 'PHÒNG NGỪA THẢM HỌA',
              classification: 'TREKKING_SAFETY',
              locale: 'vi',
              headings: ['II. Xử trí một số trường hợp gãy xương:'],
              content:
                  '2. Gãy xương cánh tay\n'
                  '- a. Chuẩn bị:\n'
                  '- 2 nẹp, 4 dây, 2 băng tam giác\n'
                  '- Bông, vải…',
              locations: [(page: 34, itemRef: '#/texts/84')],
            ),
            OfflineKnowledgeChunk(
              chunkId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa85',
              chunkSetId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb84',
              chunkIndex: 85,
              documentId: 'cccccccc-cccc-4ccc-8ccc-cccccccccc84',
              documentVersionId: 'dddddddd-dddd-4ddd-8ddd-dddddddddd84',
              sourceVersion: 1,
              title: 'PHÒNG NGỪA THẢM HỌA',
              classification: 'TREKKING_SAFETY',
              locale: 'vi',
              headings: ['b. Tiến hành:'],
              content:
                  '- Nạn nhân ngồi\n'
                  '- Đặt 1 nẹp bên trong và 1 nẹp bên ngoài cánh tay và đệm lót\n'
                  '- Dùng 2 băng tam giác treo cẳng tay.\n'
                  'Hinh a\nHinh b',
              locations: [(page: 35, itemRef: '#/texts/85')],
            ),
          ],
        );

        final result = splitPack.search('bị gãy xương cánh tay');
        expect(result, isNotNull);
        expect(result!.answerText, contains('a. Chuẩn bị:'));
        expect(result.answerText, contains('b. Tiến hành:'));
        expect(result.answerText, contains('Đặt 1 nẹp bên trong'));
        expect(result.answerText, isNot(contains('Hinh a')));
        expect(result.sources, hasLength(2));
      },
    );

    test(
      'matches poisoning, drowning, choking, wildlife, shelter, and porter coordination queries',
      () {
        final comprehensivePack = SurvivalOfflineKnowledgePack(
          schemaVersion: 1,
          packVersion: 'camper-porter-v1',
          generatedAt: '2026-12-06T10:00:00Z',
          documentCount: 1,
          chunkCount: 6,
          syncedAt: DateTime.utc(2026, 12, 6, 10, 0),
          entries: const [
            OfflineKnowledgeChunk(
              chunkId: '10000000-0000-4000-8000-000000000001',
              chunkSetId: '20000000-0000-4000-8000-000000000001',
              chunkIndex: 0,
              documentId: '30000000-0000-4000-8000-000000000001',
              documentVersionId: '40000000-0000-4000-8000-000000000001',
              sourceVersion: 1,
              title:
                  'Hướng dẫn xử trí sự cố khẩn cấp và điều phối đoàn trekking',
              classification: 'FIRST_AID',
              locale: 'vi',
              headings: ['Xử lý ngộ độc thực phẩm, nấm rừng và quả dại'],
              content:
                  'Không ăn nấm rừng, giữ lại mẫu thức ăn nghi ngờ và gọi 115.',
              locations: [(page: 1, itemRef: '#/texts/0')],
            ),
            OfflineKnowledgeChunk(
              chunkId: '10000000-0000-4000-8000-000000000002',
              chunkSetId: '20000000-0000-4000-8000-000000000001',
              chunkIndex: 1,
              documentId: '30000000-0000-4000-8000-000000000001',
              documentVersionId: '40000000-0000-4000-8000-000000000001',
              sourceVersion: 1,
              title:
                  'Hướng dẫn xử trí sự cố khẩn cấp và điều phối đoàn trekking',
              classification: 'FIRST_AID',
              locale: 'vi',
              headings: ['Sơ cứu đuối nước và ngạt nước khi qua suối, thác'],
              content:
                  'Ném dây hoặc gậy dài kéo lên bờ, thực hiện CPR nếu không thở.',
              locations: [(page: 2, itemRef: '#/texts/1')],
            ),
            OfflineKnowledgeChunk(
              chunkId: '10000000-0000-4000-8000-000000000003',
              chunkSetId: '20000000-0000-4000-8000-000000000001',
              chunkIndex: 2,
              documentId: '30000000-0000-4000-8000-000000000001',
              documentVersionId: '40000000-0000-4000-8000-000000000001',
              sourceVersion: 1,
              title:
                  'Hướng dẫn xử trí sự cố khẩn cấp và điều phối đoàn trekking',
              classification: 'FIRST_AID',
              locale: 'vi',
              headings: ['Xử lý hóc dị vật và nghẹt thở'],
              content: 'Vỗ lưng 5 lần xen kẽ 5 lần ấn bụng Heimlich.',
              locations: [(page: 3, itemRef: '#/texts/2')],
            ),
            OfflineKnowledgeChunk(
              chunkId: '10000000-0000-4000-8000-000000000004',
              chunkSetId: '20000000-0000-4000-8000-000000000001',
              chunkIndex: 3,
              documentId: '30000000-0000-4000-8000-000000000001',
              documentVersionId: '40000000-0000-4000-8000-000000000001',
              sourceVersion: 1,
              title:
                  'Hướng dẫn xử trí sự cố khẩn cấp và điều phối đoàn trekking',
              classification: 'FIRST_AID',
              locale: 'vi',
              headings: ['Ứng phó khi gặp thú rừng và động vật hoang dã'],
              content:
                  'Giữ khoảng cách, không quay lưng bỏ chạy, lùi chậm an toàn.',
              locations: [(page: 4, itemRef: '#/texts/3')],
            ),
            OfflineKnowledgeChunk(
              chunkId: '10000000-0000-4000-8000-000000000005',
              chunkSetId: '20000000-0000-4000-8000-000000000001',
              chunkIndex: 4,
              documentId: '30000000-0000-4000-8000-000000000001',
              documentVersionId: '40000000-0000-4000-8000-000000000001',
              sourceVersion: 1,
              title:
                  'Hướng dẫn xử trí sự cố khẩn cấp và điều phối đoàn trekking',
              classification: 'FIRST_AID',
              locale: 'vi',
              headings: [
                'Dựng trú ẩn khẩn cấp và nhóm lửa giữ ấm khi kẹt qua đêm',
              ],
              content:
                  'Dọn sạch lá khô quanh bếp, giữ lửa nhỏ và dập tắt hoàn toàn.',
              locations: [(page: 5, itemRef: '#/texts/4')],
            ),
            OfflineKnowledgeChunk(
              chunkId: '10000000-0000-4000-8000-000000000006',
              chunkSetId: '20000000-0000-4000-8000-000000000001',
              chunkIndex: 5,
              documentId: '30000000-0000-4000-8000-000000000001',
              documentVersionId: '40000000-0000-4000-8000-000000000001',
              sourceVersion: 1,
              title:
                  'Hướng dẫn xử trí sự cố khẩn cấp và điều phối đoàn trekking',
              classification: 'FIRST_AID',
              locale: 'vi',
              headings: [
                'Điều phối đoàn và hỗ trợ nạn nhân khi có sự cố cho Porter',
              ],
              content:
                  'Không để nạn nhân ở một mình, cử ít nhất 2 người khỏe đi báo cứu hộ.',
              locations: [(page: 6, itemRef: '#/texts/5')],
            ),
          ],
        );

        expect(
          comprehensivePack.search('ăn nhầm nấm rừng bị đau bụng')?.answerText,
          contains('nấm rừng'),
        );
        expect(
          comprehensivePack.search('cứu người bị đuối nước ở suối')?.answerText,
          contains('CPR'),
        );
        expect(
          comprehensivePack
              .search('bị hóc dị vật nghẹt thở làm sao')
              ?.answerText,
          contains('Heimlich'),
        );
        expect(
          comprehensivePack
              .search('gặp lợn rừng trong rừng xử lý sao')
              ?.answerText,
          contains('quay lưng'),
        );
        expect(
          comprehensivePack
              .search('cách nhóm lửa giữ ấm khi kẹt qua đêm')
              ?.answerText,
          contains('dập tắt'),
        );
        expect(
          comprehensivePack
              .search('porter điều phối đoàn tách nhóm cứu hộ')
              ?.answerText,
          contains('2 người khỏe'),
        );
      },
    );

    test('bridges Vietnamese injury queries to English first-aid chunks offline', () {
      final bilingualPack = SurvivalOfflineKnowledgePack(
        schemaVersion: 1,
        packVersion: 'bilingual-v1',
        generatedAt: '2026-12-06T10:00:00Z',
        documentCount: 2,
        chunkCount: 4,
        syncedAt: DateTime.utc(2026, 12, 6, 10, 0),
        entries: const [
          OfflineKnowledgeChunk(
            chunkId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
            chunkSetId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
            chunkIndex: 0,
            documentId: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
            documentVersionId: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
            sourceVersion: 1,
            title: 'Hướng dẫn sơ cứu cơ bản',
            classification: 'FIRST_AID',
            locale: 'vi',
            headings: ['Broken bones and spinal injuries'],
            content:
                'If a broken bone or spinal injury is suspected, obtain expert help. Do not move casualties unless they are in immediate danger.',
            locations: [(page: 2, itemRef: '#/texts/10')],
          ),
          OfflineKnowledgeChunk(
            chunkId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
            chunkSetId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
            chunkIndex: 1,
            documentId: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
            documentVersionId: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
            sourceVersion: 1,
            title: 'Hướng dẫn sơ cứu cơ bản',
            classification: 'FIRST_AID',
            locale: 'vi',
            headings: ['Burns'],
            content:
                'Cool the affected part of the body with cold water until pain is relieved.',
            locations: [(page: 2, itemRef: '#/texts/11')],
          ),
          OfflineKnowledgeChunk(
            chunkId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
            chunkSetId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
            chunkIndex: 2,
            documentId: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
            documentVersionId: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
            sourceVersion: 1,
            title: 'Hướng dẫn sơ cứu cơ bản',
            classification: 'FIRST_AID',
            locale: 'vi',
            headings: ['Eye injuries'],
            content:
                'Wash out the eye with clean water or sterile fluid from a sealed container.',
            locations: [(page: 2, itemRef: '#/texts/12')],
          ),
          OfflineKnowledgeChunk(
            chunkId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',
            chunkSetId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
            chunkIndex: 0,
            documentId: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2',
            documentVersionId: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd2',
            sourceVersion: 1,
            title: 'Trip Planning Guide',
            classification: 'TREKKING_SAFETY',
            locale: 'en',
            headings: ['MINOR INJURIES'],
            content:
                'When dealing with minor injuries such as scrapes, bruises, and muscle strain: use the First Aid kit to clean and cover the affected area.',
            locations: [(page: 4, itemRef: '#/texts/20')],
          ),
        ],
      );

      final headHit = bilingualPack.search('tôi đập đầu');
      expect(headHit, isNotNull);
      expect(headHit!.answerText, contains('spinal injury'));

      final fallInjury = bilingualPack.search('sơ cứu khi bị té trầy xước');
      expect(fallInjury, isNotNull);
      expect(fallInjury!.answerText, contains('scrapes'));

      final burn = bilingualPack.search('bị bỏng nước sôi phải làm sao');
      expect(burn, isNotNull);
      expect(burn!.answerText, contains('cold water'));

      final eye = bilingualPack.search('bụi vào mắt bị đau mắt');
      expect(eye, isNotNull);
      expect(eye!.answerText, contains('Wash out the eye'));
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

    test('rebuilds the index after replacing the offline pack', () async {
      final store = SurvivalOfflineKnowledgeStore(
        storage: _InMemoryKnowledgeStorage(),
      );
      await store.save(pack);
      expect(await store.search('Rắn cắn'), isNotNull);
      await store.save(withPassages([('Chọn giày', 'Chọn giày vừa chân.')]));
      expect(await store.search('Rắn cắn'), isNull);
    });
  });

  group('SurvivalChatController with Offline Knowledge Pack', () {
    test(
      'returns a local handbook answer without fabricated PDF sources',
      () async {
        final store = SurvivalOfflineKnowledgeStore(
          storage: _InMemoryKnowledgeStorage(),
        );
        await store.save(_samplePack());
        final container = ProviderContainer(
          overrides: [
            survivalChatAccountProvider.overrideWithValue('camper-offline'),
            connectivitySourceProvider.overrideWithValue(_FakeConnectivity()),
            survivalLocalModelProvider.overrideWithValue(_DisabledLocalModel()),
            survivalOfflineKnowledgeStoreProvider.overrideWithValue(store),
            survivalChatV2EnabledProvider.overrideWithValue(false),
          ],
        );
        addTearDown(container.dispose);
        final controller = container.read(
          survivalChatControllerProvider.notifier,
        );
        expect(controller.send('Đốt lửa trại ở đâu?'), isTrue);
        await pumpEventQueue();
        final turn = container.read(survivalChatControllerProvider).single;
        expect(turn.answer?.modelId, campingHandbookId);
        expect(turn.answer?.modelVersion, campingHandbookVersion);
        expect(turn.answer?.text, contains('NPS'));
        expect(turn.answer?.sources, isEmpty);
        expect(turn.answer?.localTrace?.path, 'PRETRAINED');
      },
    );

    test(
      'answers offline from synced knowledge pack even when local GGUF model is disabled',
      () async {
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

        final controller = container.read(
          survivalChatControllerProvider.notifier,
        );
        expect(
          controller.send('cách đun sôi lọc nước suối ngoài rừng'),
          isTrue,
        );

        await Future<void>.delayed(const Duration(milliseconds: 50));
        final turns = container.read(survivalChatControllerProvider);
        expect(turns, hasLength(1));
        expect(turns.single.failure, isNull);
        expect(turns.single.answer, isNotNull);
        expect(turns.single.answer!.text, contains('Đun sôi'));
        expect(turns.single.answer!.sources, isNotEmpty);
        expect(turns.single.answer!.localTrace?.path, 'OFFLINE_KNOWLEDGE_PACK');
      },
    );

    test(
      'replies to greetings and casual messages offline without blocking survival queries',
      () async {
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

        final controller = container.read(
          survivalChatControllerProvider.notifier,
        );

        expect(controller.send('hi'), isTrue);
        await Future<void>.delayed(const Duration(milliseconds: 50));
        var turns = container.read(survivalChatControllerProvider);
        expect(turns.last.failure, isNull);
        expect(turns.last.answer, isNotNull);
        expect(turns.last.answer!.isConversation, isTrue);
        expect(turns.last.answer!.text, contains('Xin chào'));
        expect(
          blocksEmergencyConflictingOutput(turns.last.answer!.text),
          isFalse,
        );

        expect(controller.send('cảm ơn bạn nhé!'), isTrue);
        await Future<void>.delayed(const Duration(milliseconds: 50));
        turns = container.read(survivalChatControllerProvider);
        expect(turns.last.failure, isNull);
        expect(turns.last.answer!.isConversation, isTrue);
        expect(turns.last.answer!.text, contains('Không có gì'));

        // Mixed greeting + survival question must NOT be intercepted as small talk.
        expect(controller.send('Hi, cách đun sôi lọc nước suối'), isTrue);
        await Future<void>.delayed(const Duration(milliseconds: 50));
        turns = container.read(survivalChatControllerProvider);
        expect(turns.last.failure, isNull);
        expect(turns.last.answer!.isConversation, isFalse);
        expect(turns.last.answer!.text, contains('Đun sôi'));
        expect(turns.last.answer!.sources, isNotEmpty);
      },
    );

    test(
      'answers greetings and standalone denials offline without a knowledge pack',
      () async {
        final storage = _InMemoryKnowledgeStorage();
        final store = SurvivalOfflineKnowledgeStore(storage: storage);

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

        final controller = container.read(
          survivalChatControllerProvider.notifier,
        );
        expect(controller.send('Xin chào'), isTrue);
        await Future<void>.delayed(const Duration(milliseconds: 50));
        final turns = container.read(survivalChatControllerProvider);
        expect(turns, hasLength(1));
        expect(turns.single.failure, isNull);
        expect(turns.single.answer!.isConversation, isTrue);
        expect(
          turns.single.answer!.text,
          contains('tải gói tài liệu sinh tồn'),
        );

        for (final question in ['tôi ko bị thương', 'tôi ko bị tai nạn']) {
          expect(controller.send(question), isTrue);
          await Future<void>.delayed(const Duration(milliseconds: 50));
          final turn = container.read(survivalChatControllerProvider).last;
          expect(turn.question, question);
          expect(turn.failure, isNull);
          expect(turn.answer!.isConversation, isTrue);
          expect(turn.answer!.text, startsWith('Mừng là bạn không'));
        }
      },
    );

    test(
      'attaches verified offline first-aid guidance on warning triage turns',
      () async {
        final storage = _InMemoryKnowledgeStorage();
        final store = SurvivalOfflineKnowledgeStore(storage: storage);
        await store.save(
          SurvivalOfflineKnowledgePack(
            schemaVersion: 1,
            packVersion: 'warning-pack-v1',
            generatedAt: '2026-12-06T10:00:00Z',
            documentCount: 1,
            chunkCount: 1,
            syncedAt: DateTime.utc(2026, 12, 6, 10, 0),
            entries: const [
              OfflineKnowledgeChunk(
                chunkId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
                chunkSetId: 'ffffffff-ffff-4fff-8fff-fffffffffff1',
                chunkIndex: 0,
                documentId: '11111111-2222-4333-8444-555555555551',
                documentVersionId: '11111111-2222-4333-8444-555555555552',
                sourceVersion: 1,
                title: 'Hướng dẫn sơ cứu cơ bản',
                classification: 'FIRST_AID',
                locale: 'vi',
                headings: ['Severe bleeding'],
                content:
                    'Apply direct pressure to the wound and bandage firmly in place.',
                locations: [(page: 2, itemRef: '#/texts/5')],
              ),
            ],
          ),
        );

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

        final controller = container.read(
          survivalChatControllerProvider.notifier,
        );
        expect(controller.send('bị té đầu chảy máu'), isTrue);
        await Future<void>.delayed(const Duration(milliseconds: 50));

        final turns = container.read(survivalChatControllerProvider);
        expect(turns, hasLength(1));
        expect(turns.single.failure?.assessment, isNotNull);
        expect(
          turns.single.failure?.assessment?.severity,
          EmergencySeverity.warning,
        );
        expect(turns.single.emergencyGuidancePending, isFalse);
        expect(turns.single.emergencyGuidance, isNotNull);
        expect(
          turns.single.emergencyGuidance!.text,
          contains('direct pressure'),
        );
        expect(turns.single.emergencyGuidance!.sources, isNotEmpty);
      },
    );

    test(
      'does not mix previous incident topic when user asks a new topic offline during warning',
      () async {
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

        final controller = container.read(
          survivalChatControllerProvider.notifier,
        );
        expect(controller.send('tôi bị té xuống suối lạnh run'), isTrue);
        await Future<void>.delayed(const Duration(milliseconds: 50));

        expect(controller.send('sơ cứu rắn cắn'), isTrue);
        await Future<void>.delayed(const Duration(milliseconds: 50));

        final last = container.read(survivalChatControllerProvider).last;
        expect(last.emergencyGuidance, isNotNull);
        expect(last.emergencyGuidance!.text, contains('rắn cắn'));
        expect(last.emergencyGuidance!.text, isNot(contains('hạ thân nhiệt')));
        expect(controller.send('Ong vò vẽ chích thì làm sao?'), isTrue);
        await pumpEventQueue();
        final missing = container.read(survivalChatControllerProvider).last;
        expect(
          missing.failure?.assessment?.severity,
          EmergencySeverity.warning,
        );
        expect(missing.emergencyGuidance, isNull);
        expect(missing.emergencyGuidancePending, isFalse);
      },
    );

    test(
      'explains trekking-only scope for unrelated queries offline',
      () async {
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

        final controller = container.read(
          survivalChatControllerProvider.notifier,
        );
        expect(controller.send('cách nấu phở bò ngon'), isTrue);
        await Future<void>.delayed(const Duration(milliseconds: 50));

        final turn = container.read(survivalChatControllerProvider).single;
        expect(turn.answer, isNull);
        expect(turn.failure, isNotNull);
        expect(
          turn.failure!.message,
          contains('chỉ hỗ trợ các câu hỏi liên quan đến trekking'),
        );
      },
    );
  });

  group('offlineSmallTalkReply', () {
    test('acknowledges standalone denials without a knowledge pack', () {
      for (final entry in {
        'tôi ko bị thương': 'không bị thương',
        'tôi ko bị tai nạn': 'không gặp tai nạn',
        'TÔI KHÔNG BỊ THƯƠNG!': 'không bị thương',
        'minh k bi thuong': 'không bị thương',
        'Toi  khong bi tai nan.': 'không gặp tai nạn',
      }.entries) {
        expect(assessEmergency(entry.key).severity, EmergencySeverity.normal);
        final answer = offlineSmallTalkReply(
          entry.key,
          hasOfflineKnowledge: false,
        );
        expect(
          answer,
          'Mừng là bạn ${entry.value}. Bạn có cần mình hỗ trợ gì thêm không?',
        );
        expect(blocksEmergencyConflictingOutput(answer!), isFalse);
      }
    });

    test('preserves current and previous emergencies alongside a denial', () {
      final previous = assessEmergency('Bạn tôi bất tỉnh');
      expect(
        assessEmergency(
          'tôi ko bị thương',
          previous: previous,
        ).requiresUrgentSafetyResponse,
        isTrue,
      );
      expect(
        assessEmergency(
          'tôi ko bị thương nhưng bạn tôi bất tỉnh',
        ).requiresUrgentSafetyResponse,
        isTrue,
      );
    });

    test('handles common Vietnamese and English greetings and small talk', () {
      for (final input in [
        'hi',
        'Hi!',
        'hello',
        'Xin chào',
        'chào bạn',
        'bạn là ai?',
        'bạn làm được gì',
        'có ai ở đó không?',
        'cảm ơn',
        'thanks',
        'tạm biệt',
        'bye',
        'ok',
        'hiểu rồi',
      ]) {
        final reply = offlineSmallTalkReply(input, hasOfflineKnowledge: true);
        expect(reply, isNotNull, reason: 'Expected offline reply for "$input"');
        expect(blocksEmergencyConflictingOutput(reply!), isFalse);
      }
    });

    test('never matches single letters or mixed safety/survival questions', () {
      for (final input in [
        'ê',
        'a',
        'Hi, bị rắn cắn làm sao?',
        'Chào bạn, cách lọc nước suối',
        'Xin chào, tôi bị đau ngực khó thở',
        'Ok nhưng bị lạc đường phải làm gì',
        'tôi bị thương',
        'tôi bị tai nạn',
        'tôi không bị thương?',
        'tôi ko bị tai nạn, tôi không thở được',
        'tôi ko bị thương nhưng bạn tôi bất tỉnh',
        'tôi không bị thương nhưng đau đầu',
        'bạn tôi ko bị thương',
      ]) {
        expect(
          offlineSmallTalkReply(input, hasOfflineKnowledge: true),
          isNull,
          reason: 'Must not classify "$input" as pure small talk',
        );
      }
    });
  });

  group('offline pre-translated chunks and locale fallback', () {
    test(
      'parses pre-translated Vietnamese chunks and returns clean Vietnamese for lost query',
      () {
        final pack = SurvivalOfflineKnowledgePack.tryParseMap({
          'schemaVersion': 1,
          'packVersion': 'translated-v1',
          'generatedAt': '2026-12-22T16:30:00Z',
          'documentCount': 1,
          'chunkCount': 1,
          'entries': [
            {
              'chunkId': '99999999-1111-4111-8111-111111111111',
              'chunkSetId': '99999999-2222-4222-8222-222222222222',
              'chunkIndex': 90,
              'documentId': '99999999-3333-4333-8333-333333333333',
              'documentVersionId': '99999999-4444-4444-8444-444444444444',
              'sourceVersion': 1,
              'title': 'Trip Planning Guide',
              'classification': 'TREKKING_SAFETY',
              'locale': 'vi',
              'originalLocale': 'en',
              'translated': true,
              'headings': ['Xử lý khi bị lạc đường'],
              'content':
                  'Dừng lại, giữ bình tĩnh và xác định vị trí bằng bản đồ hoặc la bàn. Nếu an toàn, hãy quay lại theo dấu chân cũ.',
              'locations': [
                {'page': 12, 'itemRef': '#/texts/90'},
              ],
            },
          ],
        });

        expect(pack, isNotNull);
        expect(pack!.entries.single.translated, isTrue);
        expect(pack.entries.single.originalLocale, 'en');

        final result = pack.search('bị lạc đường rồi');
        expect(result, isNotNull);
        expect(result!.answerText, contains('Dừng lại, giữ bình tĩnh'));
        expect(
          result.answerText,
          isNot(contains('[Trích tài liệu gốc tiếng Anh')),
        );
      },
    );

    test(
      'labels untranslated English excerpts clearly when queried in Vietnamese',
      () {
        final pack = SurvivalOfflineKnowledgePack(
          schemaVersion: 1,
          packVersion: 'en-only-v1',
          generatedAt: '2026-12-22T16:30:00Z',
          documentCount: 1,
          chunkCount: 1,
          syncedAt: DateTime.utc(2026, 12, 22, 16, 30),
          entries: const [
            OfflineKnowledgeChunk(
              chunkId: '88888888-1111-4111-8111-111111111111',
              chunkSetId: '88888888-2222-4222-8222-222222222222',
              chunkIndex: 90,
              documentId: '88888888-3333-4333-8333-333333333333',
              documentVersionId: '88888888-4444-4444-8444-444444444444',
              sourceVersion: 1,
              title: 'Trip Planning Guide',
              classification: 'TREKKING_SAFETY',
              locale: 'en',
              headings: ['WHAT TO DO IF YOU GET LOST'],
              content:
                  'Stop and breathe. Use your map and compass to retrace your steps if it is safe to do so.',
              locations: [(page: 12, itemRef: '#/texts/90')],
            ),
          ],
        );

        final result = pack.search('bị lạc đường rồi');
        expect(result, isNotNull);
        expect(
          result!.answerText,
          startsWith(
            '[Trích tài liệu gốc tiếng Anh — chế độ ngoại tuyến chưa có bản dịch]',
          ),
        );
      },
    );

    test('does not falsely match heat stroke when asking about hypoglycemia', () {
      final pack = SurvivalOfflineKnowledgePack(
        schemaVersion: 1,
        packVersion: '2026-12-23T00:00:00Z',
        generatedAt: '2026-12-23T00:00:00Z',
        documentCount: 1,
        chunkCount: 1,
        syncedAt: DateTime.utc(2026, 12, 23),
        entries: const [
          OfflineKnowledgeChunk(
            chunkId: '99999999-1111-4111-8111-111111111111',
            chunkSetId: '99999999-2222-4222-8222-222222222222',
            chunkIndex: 3,
            documentId: '99999999-3333-4333-8333-333333333333',
            documentVersionId: '99999999-4444-4444-8444-444444444444',
            sourceVersion: 1,
            title: 'NIOSH Fast Facts: Protecting Yourself from Heat Stress',
            classification: 'FIRST_AID',
            locale: 'vi',
            headings: ['Các vấn đề sức khỏe do môi trường nóng'],
            content:
                'Sốc nhiệt có các triệu chứng: lú lẫn, mất ý thức, co giật, thân nhiệt rất cao.',
            locations: [(page: 1, itemRef: '#/texts/10')],
          ),
        ],
      );

      expect(pack.search('hạ đường huyết'), isNull);
      expect(pack.search('sơ cứu hạ đường huyết'), isNull);
    });

    test(
      'prioritizes actionable water filtering and boiling over supplementary home guidance',
      () {
        final pack = SurvivalOfflineKnowledgePack(
          schemaVersion: 1,
          packVersion: '2026-12-23T00:00:00Z',
          generatedAt: '2026-12-23T00:00:00Z',
          documentCount: 1,
          chunkCount: 2,
          syncedAt: DateTime.utc(2026, 12, 23),
          entries: const [
            OfflineKnowledgeChunk(
              chunkId: 'aaaaaaaa-1111-4111-8111-111111111111',
              chunkSetId: 'aaaaaaaa-2222-4222-8222-222222222222',
              chunkIndex: 1,
              documentId: 'aaaaaaaa-3333-4333-8333-333333333333',
              documentVersionId: 'aaaaaaaa-4444-4444-8444-444444444444',
              sourceVersion: 1,
              title: 'Emergency Disinfection of Drinking Water',
              classification: 'WATER_SAFETY',
              locale: 'vi',
              headings: [
                'CHỈ SỬ DỤNG NƯỚC ĐÃ ĐƯỢC KHỬ TRÙNG ĐÚNG CÁCH ĐỂ UỐNG',
              ],
              content:
                  '- Nếu nước bị đục, hãy để lắng và lọc qua một miếng vải sạch, khăn giấy hoặc bộ lọc cà phê.\n'
                  '- Đun sôi nước trong ít nhất một phút. Ở độ cao trên 1.000 mét, đun sôi trong ba phút.',
              locations: [(page: 1, itemRef: '#/texts/2')],
            ),
            OfflineKnowledgeChunk(
              chunkId: 'aaaaaaaa-1111-4111-8111-111111111112',
              chunkSetId: 'aaaaaaaa-2222-4222-8222-222222222222',
              chunkIndex: 6,
              documentId: 'aaaaaaaa-3333-4333-8333-333333333333',
              documentVersionId: 'aaaaaaaa-4444-4444-8444-444444444444',
              sourceVersion: 1,
              title: 'Emergency Disinfection of Drinking Water',
              classification: 'WATER_SAFETY',
              locale: 'vi',
              headings: ['HƯỚNG DẪN BỔ SUNG VỀ NƯỚC TRONG TÌNH HUỐNG KHẨN CẤP'],
              content:
                  'Truy cập FEMA. Xả nước từ bình nước nóng trong nhà. Xem xét cách lọc nước đục trong các容器 sạch.',
              locations: [(page: 2, itemRef: '#/texts/8')],
            ),
          ],
        );

        final result = pack.search('cách lọc nước trong rừng');
        expect(result, isNotNull);
        expect(result!.answerText, contains('Đun sôi nước'));
        expect(result.answerText, isNot(contains('FEMA')));
        expect(result.answerText, isNot(contains('容器')));
      },
    );

    test(
      'disambiguates burns from sprains, severe bleeding from nosebleed, bee sting from rabies, and stitches heat-stroke treatment',
      () {
        final pack = SurvivalOfflineKnowledgePack(
          schemaVersion: 1,
          packVersion: '2026-12-23T00:00:00Z',
          generatedAt: '2026-12-23T00:00:00Z',
          documentCount: 3,
          chunkCount: 9,
          syncedAt: DateTime.utc(2026, 12, 23),
          entries: const [
            OfflineKnowledgeChunk(
              chunkId: 'bbbbbbbb-1111-4111-8111-111111111101',
              chunkSetId: 'bbbbbbbb-2222-4222-8222-222222222201',
              chunkIndex: 10,
              documentId: 'bbbbbbbb-3333-4333-8333-333333333301',
              documentVersionId: 'bbbbbbbb-4444-4444-8444-444444444401',
              sourceVersion: 1,
              title: 'Tài liệu hướng dẫn sơ cứu y tế ban đầu',
              classification: 'FIRST_AID',
              locale: 'vi',
              headings: ['2. Cấp cứu bỏng'],
              content: 'Làm mát vùng bỏng dưới vòi nước sạch 15 - 20 phút.',
              locations: [(page: 3, itemRef: '#/texts/10')],
            ),
            OfflineKnowledgeChunk(
              chunkId: 'bbbbbbbb-1111-4111-8111-111111111102',
              chunkSetId: 'bbbbbbbb-2222-4222-8222-222222222201',
              chunkIndex: 13,
              documentId: 'bbbbbbbb-3333-4333-8333-333333333301',
              documentVersionId: 'bbbbbbbb-4444-4444-8444-444444444401',
              sourceVersion: 1,
              title: 'Tài liệu hướng dẫn sơ cứu y tế ban đầu',
              classification: 'FIRST_AID',
              locale: 'vi',
              headings: ['Xử trí bong gân'],
              content: 'Chườm lạnh ngay khi bị bong gân và băng ép khớp.',
              locations: [(page: 4, itemRef: '#/texts/13')],
            ),
            OfflineKnowledgeChunk(
              chunkId: 'bbbbbbbb-1111-4111-8111-111111111103',
              chunkSetId: 'bbbbbbbb-2222-4222-8222-222222222201',
              chunkIndex: 18,
              documentId: 'bbbbbbbb-3333-4333-8333-333333333301',
              documentVersionId: 'bbbbbbbb-4444-4444-8444-444444444401',
              sourceVersion: 1,
              title: 'Tài liệu hướng dẫn sơ cứu y tế ban đầu',
              classification: 'FIRST_AID',
              locale: 'vi',
              headings: ['10. Sơ cứu khi chảy máu cam'],
              content: 'Ngồi thẳng lưng, bóp chặt mũi 5-10 phút để cầm máu.',
              locations: [(page: 5, itemRef: '#/texts/18')],
            ),
            OfflineKnowledgeChunk(
              chunkId: 'bbbbbbbb-1111-4111-8111-111111111104',
              chunkSetId: 'bbbbbbbb-2222-4222-8222-222222222201',
              chunkIndex: 21,
              documentId: 'bbbbbbbb-3333-4333-8333-333333333301',
              documentVersionId: 'bbbbbbbb-4444-4444-8444-444444444401',
              sourceVersion: 1,
              title: 'Tài liệu hướng dẫn sơ cứu y tế ban đầu',
              classification: 'FIRST_AID',
              locale: 'vi',
              headings: ['1.5. Kiểm soát chảy máu'],
              content: 'Ấn mạnh trực tiếp vào vết thương để cầm máu nhiều.',
              locations: [(page: 6, itemRef: '#/texts/21')],
            ),
            OfflineKnowledgeChunk(
              chunkId: 'bbbbbbbb-1111-4111-8111-111111111105',
              chunkSetId: 'bbbbbbbb-2222-4222-8222-222222222201',
              chunkIndex: 7,
              documentId: 'bbbbbbbb-3333-4333-8333-333333333301',
              documentVersionId: 'bbbbbbbb-4444-4444-8444-444444444401',
              sourceVersion: 1,
              title: 'Tài liệu hướng dẫn sơ cứu y tế ban đầu',
              classification: 'FIRST_AID',
              locale: 'vi',
              headings: ['* Biểu hiện khi bị say nắng, say nóng'],
              content: 'Tăng thân nhiệt, hoa mắt chóng mặt, nhức đầu.',
              locations: [(page: 2, itemRef: '#/texts/7')],
            ),
            OfflineKnowledgeChunk(
              chunkId: 'bbbbbbbb-1111-4111-8111-111111111106',
              chunkSetId: 'bbbbbbbb-2222-4222-8222-222222222201',
              chunkIndex: 8,
              documentId: 'bbbbbbbb-3333-4333-8333-333333333301',
              documentVersionId: 'bbbbbbbb-4444-4444-8444-444444444401',
              sourceVersion: 1,
              title: 'Tài liệu hướng dẫn sơ cứu y tế ban đầu',
              classification: 'FIRST_AID',
              locale: 'vi',
              headings: ['* Cách xử trí'],
              content:
                  'Chuyển nạn nhân vào chỗ mát, cởi bớt quần áo và chườm khăn mát.',
              locations: [(page: 2, itemRef: '#/texts/8')],
            ),
            OfflineKnowledgeChunk(
              chunkId: 'bbbbbbbb-1111-4111-8111-111111111107',
              chunkSetId: 'bbbbbbbb-2222-4222-8222-222222222201',
              chunkIndex: 16,
              documentId: 'bbbbbbbb-3333-4333-8333-333333333301',
              documentVersionId: 'bbbbbbbb-4444-4444-8444-444444444401',
              sourceVersion: 1,
              title: 'Tài liệu hướng dẫn sơ cứu y tế ban đầu',
              classification: 'FIRST_AID',
              locale: 'vi',
              headings: ['8. Xử trí khi bị ong châm'],
              content:
                  'Lấy vòi chích nhẹ bằng nhíp, rửa xà bông và đắp khăn lạnh.',
              locations: [(page: 4, itemRef: '#/texts/16')],
            ),
            OfflineKnowledgeChunk(
              chunkId: 'bbbbbbbb-1111-4111-8111-111111111108',
              chunkSetId: 'bbbbbbbb-2222-4222-8222-222222222201',
              chunkIndex: 17,
              documentId: 'bbbbbbbb-3333-4333-8333-333333333301',
              documentVersionId: 'bbbbbbbb-4444-4444-8444-444444444401',
              sourceVersion: 1,
              title: 'Tài liệu hướng dẫn sơ cứu y tế ban đầu',
              classification: 'FIRST_AID',
              locale: 'vi',
              headings: ['9. Cách xử trí khi bị động vật cắn'],
              content:
                  'Rửa vết cắn diệt virus dại. Trường hợp chó cắn theo dõi 7-15 ngày.',
              locations: [(page: 4, itemRef: '#/texts/17')],
            ),
            OfflineKnowledgeChunk(
              chunkId: 'bbbbbbbb-1111-4111-8111-111111111109',
              chunkSetId: 'bbbbbbbb-2222-4222-8222-222222222202',
              chunkIndex: 6,
              documentId: 'bbbbbbbb-3333-4333-8333-333333333302',
              documentVersionId: 'bbbbbbbb-4444-4444-8444-444444444402',
              sourceVersion: 1,
              title: 'Chuẩn bị cho Lũ lụt',
              classification: 'HAZARDS',
              locale: 'vi',
              headings: ['KHI LŨ LỤT ĐE DỌA'],
              content:
                  'Đặt máy phát điện ngoài trời để tránh ngộ độc khí carbon monoxide.',
              locations: [(page: 2, itemRef: '#/texts/6')],
            ),
          ],
        );

        final burn = pack.search('bị bỏng nước sôi làm sao?');
        expect(burn, isNotNull);
        expect(burn!.answerText, contains('Làm mát vùng bỏng'));
        expect(burn.answerText, isNot(contains('bong gân')));

        final bleed = pack.search('chảy máu nhiều không cầm được');
        expect(bleed, isNotNull);
        expect(bleed!.answerText, contains('Ấn mạnh trực tiếp'));
        expect(bleed.answerText, isNot(contains('chảy máu cam')));

        final heat = pack.search('bị say nắng kiệt sức vì nóng');
        expect(heat, isNotNull);
        expect(heat!.answerText, contains('chỗ mát'));

        final bee = pack.search('bị ong đốt sưng phù phản vệ');
        expect(bee, isNotNull);
        expect(bee!.answerText, contains('vòi chích'));
        expect(bee.answerText, isNot(contains('virus dại')));

        expect(pack.search('ăn nhầm nấm rừng bị ngộ độc'), isNull);
      },
    );

    test(
      'blocks cross-topic black-hole false positives and recovers eye, cut, choking, and English water queries',
      () {
        final pack = SurvivalOfflineKnowledgePack(
          schemaVersion: 1,
          packVersion: '2026-12-23T00:00:00Z',
          generatedAt: '2026-12-23T00:00:00Z',
          documentCount: 4,
          chunkCount: 8,
          syncedAt: DateTime.utc(2026, 12, 23),
          entries: const [
            OfflineKnowledgeChunk(
              chunkId: 'cccccccc-1111-4111-8111-111111111101',
              chunkSetId: 'cccccccc-2222-4222-8222-222222222201',
              chunkIndex: 1,
              documentId: 'cccccccc-3333-4333-8333-333333333301',
              documentVersionId: 'cccccccc-4444-4444-8444-444444444401',
              sourceVersion: 1,
              title: 'Rắn độc cắn — Tài liệu chuyên đề',
              classification: 'FIRST_AID',
              locale: 'vi',
              headings: ['Triệu chứng rắn cắn'],
              content:
                  'Đau bụng, buồn nôn, tụt huyết áp, nổi mề đay, tiêu chảy, mùa mưa.',
              locations: [(page: 1, itemRef: '#/texts/1')],
            ),
            OfflineKnowledgeChunk(
              chunkId: 'cccccccc-1111-4111-8111-111111111102',
              chunkSetId: 'cccccccc-2222-4222-8222-222222222202',
              chunkIndex: 11,
              documentId: 'cccccccc-3333-4333-8333-333333333302',
              documentVersionId: 'cccccccc-4444-4444-8444-444444444402',
              sourceVersion: 1,
              title: 'An toàn khi có sấm sét',
              classification: 'HAZARDS',
              locale: 'vi',
              headings: ['TRÁNH NGUY CƠ TỪ SÉT'],
              content:
                  'Khi trời tối hoặc có sấm sét, trưởng đoàn cần hỗ trợ nạn nhân.',
              locations: [(page: 2, itemRef: '#/texts/11')],
            ),
            OfflineKnowledgeChunk(
              chunkId: 'cccccccc-1111-4111-8111-111111111103',
              chunkSetId: 'cccccccc-2222-4222-8222-222222222203',
              chunkIndex: 20,
              documentId: 'cccccccc-3333-4333-8333-333333333303',
              documentVersionId: 'cccccccc-4444-4444-8444-444444444403',
              sourceVersion: 1,
              title: 'Tài liệu hướng dẫn sơ cứu y tế ban đầu',
              classification: 'FIRST_AID',
              locale: 'vi',
              headings: ['12. Xử trí côn trùng chui vào tai'],
              content: 'Nhỏ cồn hoặc rượu vào tai để xử lý côn trùng.',
              locations: [(page: 5, itemRef: '#/texts/20')],
            ),
            OfflineKnowledgeChunk(
              chunkId: 'cccccccc-1111-4111-8111-111111111104',
              chunkSetId: 'cccccccc-2222-4222-8222-222222222203',
              chunkIndex: 22,
              documentId: 'cccccccc-3333-4333-8333-333333333303',
              documentVersionId: 'cccccccc-4444-4444-8444-444444444403',
              sourceVersion: 1,
              title: 'Tài liệu hướng dẫn sơ cứu y tế ban đầu',
              classification: 'FIRST_AID',
              locale: 'vi',
              headings: ['Trường hợp 1: Dị vật vào mắt (bụi, cát...)'],
              content:
                  'Lật mi mắt ra rồi dùng khăn sạch tẩm nước lọc đưa hạt bụi về phía góc mũi.',
              locations: [(page: 6, itemRef: '#/texts/22')],
            ),
            OfflineKnowledgeChunk(
              chunkId: 'cccccccc-1111-4111-8111-111111111105',
              chunkSetId: 'cccccccc-2222-4222-8222-222222222203',
              chunkIndex: 2,
              documentId: 'cccccccc-3333-4333-8333-333333333303',
              documentVersionId: 'cccccccc-4444-4444-8444-444444444403',
              sourceVersion: 1,
              title: 'Tài liệu hướng dẫn sơ cứu y tế ban đầu',
              classification: 'FIRST_AID',
              locale: 'vi',
              headings: ['1. Trục xuất vật lạ khỏi đường hô hấp'],
              content: 'Gây lực ép đột ngột để khí ở phổi đẩy vật lạ ra ngoài.',
              locations: [(page: 1, itemRef: '#/texts/2')],
            ),
            OfflineKnowledgeChunk(
              chunkId: 'cccccccc-1111-4111-8111-111111111106',
              chunkSetId: 'cccccccc-2222-4222-8222-222222222203',
              chunkIndex: 22,
              documentId: 'cccccccc-3333-4333-8333-333333333303',
              documentVersionId: 'cccccccc-4444-4444-8444-444444444403',
              sourceVersion: 1,
              title: 'Tài liệu hướng dẫn sơ cứu y tế ban đầu',
              classification: 'FIRST_AID',
              locale: 'vi',
              headings: ['1.6. Sử dụng băng, gạc cầm máu'],
              content:
                  'Giữ chặt vết thương bằng băng gạc sạch cho vết cắt nhỏ như đứt tay.',
              locations: [(page: 7, itemRef: '#/texts/23')],
            ),
            OfflineKnowledgeChunk(
              chunkId: 'cccccccc-1111-4111-8111-111111111107',
              chunkSetId: 'cccccccc-2222-4222-8222-222222222204',
              chunkIndex: 1,
              documentId: 'cccccccc-3333-4333-8333-333333333304',
              documentVersionId: 'cccccccc-4444-4444-8444-444444444404',
              sourceVersion: 1,
              title: 'Emergency Disinfection of Drinking Water',
              classification: 'WATER_SAFETY',
              locale: 'vi',
              headings: ['CHỈ SỬ DỤNG NƯỚC ĐÃ ĐƯỢC KHỬ TRÙNG ĐÚNG CÁCH'],
              content: 'Lọc qua vải sạch rồi đun sôi nước ít nhất một phút.',
              locations: [(page: 1, itemRef: '#/texts/1')],
            ),
          ],
        );

        expect(pack.search('bị tiêu chảy đau bụng giữa rừng'), isNull);
        expect(pack.search('sương mù dày đặc không nhìn thấy đường'), isNull);
        expect(pack.search('bị kiến lửa muỗi côn trùng đốt sưng ngứa'), isNull);
        expect(
          pack.search('nấu ăn trong rừng cần lưu ý cháy rừng không'),
          isNull,
        );

        final eye = pack.search('bị bụi bay vào mắt cay xè không mở được');
        expect(eye, isNotNull);
        expect(eye!.answerText, contains('Dị vật vào mắt'));

        final cut = pack.search('bị đứt tay do dao cắt');
        expect(cut, isNotNull);
        expect(cut!.answerText, contains('đứt tay'));

        final choke = pack.search('bị sặc nước nghẹn thức ăn');
        expect(choke, isNotNull);
        expect(choke!.answerText, contains('Trục xuất vật lạ'));

        final waterEn = pack.search('how to purify stream water');
        expect(waterEn, isNotNull);
        expect(waterEn!.answerText, contains('đun sôi nước'));
      },
    );
  });

  group('survivalChatAccountProvider role access', () {
    test('enables AI assistant for both camper and porter accounts', () async {
      AuthUser makeUser(UserRole role) => AuthUser(
        id: 'user-${role.name}',
        email: '${role.name}@ctms.local',
        fullName: role.name,
        role: role,
        roles: [role],
      );

      for (final (role, expectedRoute) in const [
        (UserRole.camper, '/camper/ai'),
        (UserRole.porter, '/porter/ai-assistant'),
      ]) {
        final container = ProviderContainer(
          overrides: [
            authControllerProvider.overrideWith(
              () => _FixedAuthController(makeUser(role)),
            ),
          ],
        );
        addTearDown(container.dispose);
        await container.read(authControllerProvider.future);
        expect(
          container.read(survivalChatAccountProvider),
          'user-${role.name}',
          reason: 'Expected ${role.name} to be allowed in AI assistant',
        );
        expect(
          container.read(survivalChatRoutePathProvider),
          expectedRoute,
          reason: 'Expected ${role.name} to route to $expectedRoute',
        );
      }

      final hostContainer = ProviderContainer(
        overrides: [
          authControllerProvider.overrideWith(
            () => _FixedAuthController(makeUser(UserRole.host)),
          ),
        ],
      );
      addTearDown(hostContainer.dispose);
      await hostContainer.read(authControllerProvider.future);
      expect(hostContainer.read(survivalChatAccountProvider), isNull);
      expect(hostContainer.read(survivalChatRoutePathProvider), isNull);
    });
  });
}

class _FixedAuthController extends AuthController {
  _FixedAuthController(this._user);

  final AuthUser? _user;

  @override
  Future<AuthUser?> build() async => _user;
}
