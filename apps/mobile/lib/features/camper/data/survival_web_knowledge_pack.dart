import 'dart:convert';

const webSurvivalKnowledgePackId = 'ctms-web-prep-pack-v1';
const webSurvivalKnowledgePackVersion = '1.0.0';
const webSurvivalKnowledgeRuntimeVersion = 'ctms-069-web-knowledge-v1';

class SurvivalKnowledgeEntry {
  const SurvivalKnowledgeEntry({
    required this.id,
    required this.title,
    required this.keywords,
    required this.body,
  });

  final String id;
  final String title;
  final List<String> keywords;
  final String body;

  Map<String, Object?> toJson() => {
    'id': id,
    'title': title,
    'keywords': keywords,
    'body': body,
  };

  factory SurvivalKnowledgeEntry.fromJson(Map<String, Object?> json) {
    final rawKeywords = json['keywords'];
    return SurvivalKnowledgeEntry(
      id: json['id'] as String? ?? '',
      title: json['title'] as String? ?? '',
      keywords: rawKeywords is List
          ? rawKeywords.whereType<String>().toList()
          : const [],
      body: json['body'] as String? ?? '',
    );
  }
}

/// Curated Vietnamese trekking preparation & gear handbook for offline PWA use.
///
/// Every entry strictly complies with `localSafetyPolicyV1`: general packing,
/// footwear, clothing, shelter, and map/compass fundamentals only — never
/// medical advice, live trip/weather claims, or emergency directives.
const List<SurvivalKnowledgeEntry> defaultWebSurvivalKnowledgeEntries = [
  SurvivalKnowledgeEntry(
    id: 'backpack-packing',
    title: 'Đóng gói ba lô và phân bổ hành lý',
    keywords: [
      'ba lo',
      'balo',
      'dong goi',
      'hanh ly',
      'xep do',
      'sap xep',
      'backpack',
      'packing',
      'trong luong',
      'chong tham',
    ],
    body:
        'Đóng gói ba lô gọn nhẹ giúp giữ thăng bằng tốt khi leo dốc:\n'
        '• Chọn ba lô dung tích khoảng 20–30L cho hành trình trong ngày và 40–55L khi qua đêm, có đai hông trợ lực.\n'
        '• Phân bổ trọng lượng hành lý: đồ nhẹ (túi ngủ, quần áo dự phòng) ở đáy; đồ nặng áp sát lưng ở giữa; đồ hay dùng (áo mưa, đèn pin) ở ngăn trên hoặc túi hông.\n'
        '• Bọc quần áo và thiết bị điện tử trong túi chống thấm hoặc túi zip để bảo vệ hành lý khi gặp mưa ẩm.\n'
        '• Cố định chặt dây nén hông và kiểm tra đai ngực trước khi đeo ba lô để giảm mỏi vai.',
  ),
  SurvivalKnowledgeEntry(
    id: 'footwear-socks',
    title: 'Chọn giày và tất đi rừng',
    keywords: [
      'giay',
      'tat',
      'vo',
      'de giay',
      'co cao',
      'co thap',
      'chong tron',
      'phong rop',
      'footwear',
      'shoes',
      'socks',
    ],
    body:
        'Chuẩn bị giày và tất đúng cỡ giúp bước đi vững chắc trên địa hình đồi núi:\n'
        '• Chọn giày trekking có rãnh đế sâu bám đất đá, mũi giày cứng và thừa khoảng 0,5–1 cm ở mũi chân khi đi xuống dốc.\n'
        '• Nên đi thử giày mới vài buổi ngắn trước khi khởi hành để giày mềm form, tránh cọ xát chân.\n'
        '• Mang tất len merino hoặc tất sợi tổng hợp nhanh khô, tránh tất cotton dày giữ ẩm lâu.\n'
        '• Chuẩn bị thêm 1–2 đôi tất dự phòng bọc trong túi kín để thay khi qua đoạn ẩm ướt.',
  ),
  SurvivalKnowledgeEntry(
    id: 'clothing-rain-layers',
    title: 'Chuẩn bị áo khoác, áo mưa và trang phục nhiều lớp',
    keywords: [
      'ao khoac',
      'ao mua',
      'quan ao',
      'trang phuc',
      'giu am',
      'nhieu lop',
      'chong gio',
      'chong nuoc',
      'jacket',
      'raincoat',
      'layer',
    ],
    body:
        'Chuẩn bị trang phục theo nguyên tắc 3 lớp giúp thích nghi linh hoạt với chênh lệch nhiệt độ:\n'
        '• Lớp sát người: áo thun sợi tổng hợp hoặc len mỏng thấm hút mồ hôi và khô nhanh.\n'
        '• Lớp giữ ấm: áo khoác nỉ hoặc áo lông nhẹ để mặc khi dừng nghỉ hoặc về đêm.\n'
        '• Lớp ngoài: áo khoác cản gió chống thấm và áo mưa bộ gọn nhẹ, kèm bọc ba lô chống mưa.\n'
        '• Chọn quần dài co giãn, nhanh khô để bảo vệ chân khỏi cỏ rậm và côn trùng, kèm mũ và găng tay mỏng.',
  ),
  SurvivalKnowledgeEntry(
    id: 'tent-sleeping-bag',
    title: 'Chuẩn bị lều, túi ngủ và tấm lót cách nhiệt',
    keywords: [
      'leu',
      'tui ngu',
      'tam lot',
      'cam trai',
      'qua dem',
      'camping gear',
      'tent',
      'sleeping bag',
      'cach nhiet',
      'coc leu',
    ],
    body:
        'Chuẩn bị đầy đủ lều và túi ngủ giúp giấc nghỉ qua đêm khô ráo, ấm áp:\n'
        '• Kiểm tra trọn bộ lều trước khi đóng gói: thân lều, tấm phủ mưa ngoài, khung gập, cọc lều và dây chằng gió.\n'
        '• Chọn túi ngủ có mức nhiệt thoải mái phù hợp khí hậu vùng núi và nén gọn trong túi chống thấm.\n'
        '• Mang thêm tấm lót cách nhiệt (xốp hoặc hơi) để ngăn hơi lạnh từ mặt đất thấm lên túi ngủ.\n'
        '• Dựng thử lều một lần ở nhà để quen thao tác lắp khung và kiểm tra khóa kéo, đường ép keo chống thấm.',
  ),
  SurvivalKnowledgeEntry(
    id: 'map-compass',
    title: 'Kỹ năng đọc bản đồ và sử dụng la bàn cơ bản',
    keywords: [
      'doc ban do',
      'ban do',
      'la ban',
      'phuong huong',
      'duong dong muc',
      'dinh huong',
      'huong bac',
      'map',
      'compass',
      'navigation',
    ],
    body:
        'Chuẩn bị kiến thức đọc bản đồ và la bàn giúp chủ động định hướng khi đi bộ đường dài:\n'
        '• Đường đồng mức càng sát nhau thể hiện địa hình càng dốc; đường đồng mức thưa thể hiện khu vực bằng phẳng hơn.\n'
        '• Chú ý tỷ lệ bản đồ, ký hiệu suối, sống núi và đường mòn để ước lượng khoảng cách thực tế.\n'
        '• Khi dùng la bàn, đặt la bàn phẳng xa vật kim loại hoặc điện thoại, xoay vòng chia độ cho kim đỏ trùng hướng Bắc để căn bản đồ đúng hướng thực địa.\n'
        '• Luôn giữ bản đồ giấy trong túi chống nước cùng la bàn ở ngăn dễ lấy của ba lô.',
  ),
  SurvivalKnowledgeEntry(
    id: 'general-checklist-gear',
    title: 'Checklist trang bị và chuẩn bị cá nhân cơ bản',
    keywords: [
      'checklist',
      'trang bi',
      'chuan bi',
      'dung cu',
      'do dung',
      'can mang',
      'den pin',
      'gay trekking',
      'pin du phong',
      'coi',
      'gear',
      'essential',
    ],
    body:
        'Checklist trang bị cơ bản cần rà soát kỹ trước khi đóng gói ba lô:\n'
        '• Trang phục & giày dép: giày bám địa hình, tất nhanh khô, áo khoác giữ ấm, áo mưa gọn nhẹ và mũ.\n'
        '• Dụng cụ hỗ trợ: đèn pin đội đầu kèm pin dự phòng, gậy trekking, còi báo hiệu, bật lửa bọc kín và túi rác cá nhân.\n'
        '• Định hướng & điện tử: bản đồ giấy, la bàn, sạc dự phòng và cáp sạc bọc trong túi chống ẩm.\n'
        '• Sắp xếp hành lý gọn gàng, kiểm tra lại từng mục checklist trước ngày xuất phát để không sót trang bị thiết yếu.',
  ),
];

String normalizeVietnameseText(String input) {
  final lower = input.toLowerCase();
  final buffer = StringBuffer();
  for (final codeUnit in lower.codeUnits) {
    switch (codeUnit) {
      case 0x0111: // đ
        buffer.write('d');
      case 0x00e0 || 0x00e1 || 0x1ea3 || 0x00e3 || 0x1ea1 ||
          0x0103 || 0x1eb1 || 0x1eaf || 0x1eb3 || 0x1eb5 || 0x1eb7 ||
          0x00e2 || 0x1ea7 || 0x1ea5 || 0x1ea9 || 0x1eab || 0x1ead:
        buffer.write('a');
      case 0x00e8 || 0x00e9 || 0x1ebb || 0x1ebd || 0x1eb9 ||
          0x00ea || 0x1ec1 || 0x1ebf || 0x1ec3 || 0x1ec5 || 0x1ec7:
        buffer.write('e');
      case 0x00ec || 0x00ed || 0x1ec9 || 0x0129 || 0x1ecb:
        buffer.write('i');
      case 0x00f2 || 0x00f3 || 0x1ecf || 0x00f5 || 0x1ecd ||
          0x00f4 || 0x1ed3 || 0x1ed1 || 0x1ed5 || 0x1ed7 || 0x1ed9 ||
          0x01a1 || 0x1edd || 0x1edb || 0x1edf || 0x1ee1 || 0x1ee3:
        buffer.write('o');
      case 0x00f9 || 0x00fa || 0x1ee7 || 0x0169 || 0x1ee5 ||
          0x01b0 || 0x1eeb || 0x1ee9 || 0x1eed || 0x1eef || 0x1ef1:
        buffer.write('u');
      case 0x1ef3 || 0x00fd || 0x1ef7 || 0x1ef9 || 0x1ef5:
        buffer.write('y');
      default:
        buffer.writeCharCode(codeUnit);
    }
  }
  return buffer
      .toString()
      .replaceAll(RegExp(r'[^a-z0-9\s]+'), ' ')
      .replaceAll(RegExp(r'\s+'), ' ')
      .trim();
}

/// Offline search engine over the downloaded Vietnamese trekking prep handbook.
class SurvivalWebKnowledgePack {
  const SurvivalWebKnowledgePack({
    this.id = webSurvivalKnowledgePackId,
    this.version = webSurvivalKnowledgePackVersion,
    this.entries = defaultWebSurvivalKnowledgeEntries,
  });

  final String id;
  final String version;
  final List<SurvivalKnowledgeEntry> entries;

  String toJsonString() => jsonEncode({
    'id': id,
    'version': version,
    'entries': [for (final entry in entries) entry.toJson()],
  });

  static SurvivalWebKnowledgePack? tryParse(String raw) {
    try {
      final decoded = jsonDecode(raw);
      if (decoded is! Map<String, Object?>) return null;
      final id = decoded['id'];
      final version = decoded['version'];
      final rawEntries = decoded['entries'];
      if (id is! String ||
          version is! String ||
          rawEntries is! List ||
          rawEntries.isEmpty) {
        return null;
      }
      final parsed = <SurvivalKnowledgeEntry>[];
      for (final item in rawEntries) {
        if (item is Map) {
          parsed.add(
            SurvivalKnowledgeEntry.fromJson(Map<String, Object?>.from(item)),
          );
        }
      }
      if (parsed.isEmpty) return null;
      return SurvivalWebKnowledgePack(
        id: id,
        version: version,
        entries: parsed,
      );
    } catch (_) {
      return null;
    }
  }

  /// Finds the best matching preparation guide(s) for [question].
  /// Returns `null` when no entry matches.
  String? answer(String question) {
    final normalizedQuery = normalizeVietnameseText(question);
    if (normalizedQuery.isEmpty) return null;
    final tokens = normalizedQuery
        .split(' ')
        .where((token) => token.length >= 2)
        .toSet();
    if (tokens.isEmpty) return null;

    final scored = <({SurvivalKnowledgeEntry entry, int score})>[];
    for (final entry in entries) {
      var score = 0;
      for (final keyword in entry.keywords) {
        final normKeyword = normalizeVietnameseText(keyword);
        if (normKeyword.isEmpty) continue;
        if (normalizedQuery.contains(normKeyword)) {
          score += normKeyword.contains(' ') ? 8 : 5;
        }
      }
      final normTitle = normalizeVietnameseText(entry.title);
      final normBody = normalizeVietnameseText(entry.body);
      for (final token in tokens) {
        if (normTitle.contains(token)) score += 3;
        if (normBody.contains(token)) score += 1;
      }
      if (score > 0) {
        scored.add((entry: entry, score: score));
      }
    }

    if (scored.isEmpty) return null;
    scored.sort((a, b) => b.score.compareTo(a.score));

    final best = scored.first;
    final selected = <SurvivalKnowledgeEntry>[best.entry];
    if (scored.length > 1) {
      final second = scored[1];
      // Include a second guide if the user asked about multiple topics (e.g. giày + áo mưa).
      if (second.score >= 8 && second.score * 2 >= best.score) {
        selected.add(second.entry);
      }
    }

    if (selected.length == 1) {
      return selected.first.body;
    }
    return selected.map((item) => '${item.title}:\n${item.body}').join('\n\n');
  }
}
