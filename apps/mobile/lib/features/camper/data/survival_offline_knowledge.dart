import 'dart:convert';
import 'dart:math' as math;

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../offline_packages/domain/offline_trip.dart';
import 'survival_chat_api.dart';
import 'survival_offline_storage.dart';
import 'survival_web_knowledge_pack.dart' show normalizeVietnameseText;

const offlineKnowledgeRuntimeConfigV1 = 'ctms-069-local-knowledge-v1';
const _maxAnswerChars = 2400;

const Set<String> _vietnameseStopWords = {
  'la',
  'cua',
  'va',
  'nhu',
  'the',
  'nao',
  'co',
  'duoc',
  'bi',
  'lam',
  'sao',
  'cho',
  'voi',
  'trong',
  'mot',
  'nhung',
  'cac',
  'de',
  'nen',
  'phai',
  'can',
  'gi',
  'toi',
  'ban',
  'minh',
  'hay',
  'ma',
  'thi',
  'se',
  'da',
  'dang',
  'cach',
  'giup',
  'hoi',
  'biet',
  'huong',
  'dan',
  'khi',
  'neu',
  'hoac',
  'khong',
  'ko',
  'di',
  've',
  'o',
  'tu',
  'tai',
  'tren',
  'duoi',
  'ra',
  'vao',
  'len',
  'xuong',
  'nguoi',
  'xu',
  'ly',
  'viec',
  'dieu',
};

const List<List<String>> _survivalSynonymGroups = [
  ['ran can', 'ran doc', 'noc doc', 'ran luc', 'ran ho mang', 'snake bite'],
  [
    'loc nuoc',
    'dun soi',
    'nuoc uong',
    'nuoc suoi',
    'khu trung nuoc',
    'vien loc',
    'chlorine',
    'water filter',
  ],
  [
    'ha than nhiet',
    'lanh run',
    'ret run',
    'mat nhiet',
    'hypothermia',
    'chan giu nhiet',
  ],
  [
    'say nang',
    'soc nhiet',
    'kiet suc vi nhiet',
    'heat stroke',
    'heat exhaustion',
    'say nong',
  ],
  [
    'lac duong',
    'bi lac',
    'tach doan',
    'quy tac stop',
    'mat phuong huong',
    'lost',
  ],
  [
    'bong gan',
    'trat khop',
    'lat co chan',
    'nguyen tac rice',
    'phong rop',
    'blister',
    'chuot rut',
  ],
  [
    'chay mau',
    'cam mau',
    'vet thuong',
    'bang bo',
    'sat khuan',
    'nhiem trung',
    'bleeding',
  ],
  [
    'vat can',
    'vat rung',
    'dia can',
    'ong dot',
    'con trung',
    'soc phan ve',
    'leech',
  ],
  ['lu quet', 'lu ong', 'vuot suoi', 'loi suoi', 'nuoc dang', 'flash flood'],
  ['sat lo', 'lo dat', 'ta luy', 'da lan', 'landslide'],
  ['set danh', 'giong set', 'sam set', 'mua dong', 'lightning'],
  [
    'cau cuu',
    'tin hieu',
    'thoi coi',
    'coi bao hieu',
    'cuu ho',
    'gui sos',
    'whistle',
  ],
  ['ba lo', 'balo', 'dong goi', 'xep do', 'hanh ly', 'backpack', 'packing'],
  [
    'giay',
    'tat',
    'ao mua',
    'ao khoac',
    '3 lop',
    'ba lop',
    'trang phuc',
    'quan ao',
  ],
  ['leu', 'tui ngu', 'tam lot', 'cam trai', 'dung trai', 'ha trai', 'tent'],
  [
    'ban do',
    'la ban',
    'duong dong muc',
    'dinh huong',
    'phuong huong',
    'compass',
  ],
  ['mat nuoc', 'bu nuoc', 'dien giai', 'oresol', 'khat nuoc', 'dehydration'],
];

class OfflineKnowledgeChunk {
  const OfflineKnowledgeChunk({
    required this.chunkId,
    required this.chunkSetId,
    required this.chunkIndex,
    required this.documentId,
    required this.documentVersionId,
    required this.sourceVersion,
    required this.title,
    required this.classification,
    required this.locale,
    required this.headings,
    required this.content,
    required this.locations,
    this.attribution,
    this.licenseUrl,
  });

  final String chunkId;
  final String chunkSetId;
  final int chunkIndex;
  final String documentId;
  final String documentVersionId;
  final int sourceVersion;
  final String title;
  final String classification;
  final String locale;
  final List<String> headings;
  final String content;
  final String? attribution;
  final String? licenseUrl;
  final List<({int page, String itemRef})> locations;

  Map<String, Object?> toJson() => {
    'chunkId': chunkId,
    'chunkSetId': chunkSetId,
    'chunkIndex': chunkIndex,
    'documentId': documentId,
    'documentVersionId': documentVersionId,
    'sourceVersion': sourceVersion,
    'title': title,
    'classification': classification,
    'locale': locale,
    'headings': headings,
    'content': content,
    if (attribution != null) 'attribution': attribution,
    if (licenseUrl != null) 'licenseUrl': licenseUrl,
    'locations': [
      for (final loc in locations) {'page': loc.page, 'itemRef': loc.itemRef},
    ],
  };

  static OfflineKnowledgeChunk? tryParse(Object? raw) {
    if (raw is! Map) return null;
    final json = Map<String, Object?>.from(raw);
    final chunkId = json['chunkId'];
    final chunkSetId = json['chunkSetId'];
    final chunkIndex = json['chunkIndex'];
    final documentId = json['documentId'];
    final documentVersionId = json['documentVersionId'];
    final sourceVersion = json['sourceVersion'];
    final title = json['title'];
    final classification = json['classification'];
    final locale = json['locale'];
    final content = json['content'];
    if (chunkId is! String ||
        chunkSetId is! String ||
        chunkIndex is! int ||
        documentId is! String ||
        documentVersionId is! String ||
        sourceVersion is! int ||
        title is! String ||
        classification is! String ||
        locale is! String ||
        content is! String ||
        content.trim().isEmpty) {
      return null;
    }
    final rawHeadings = json['headings'];
    final headings = rawHeadings is List
        ? rawHeadings.whereType<String>().where((h) => h.trim().isNotEmpty).toList()
        : const <String>[];
    final rawLocations = json['locations'];
    final locations = <({int page, String itemRef})>[];
    if (rawLocations is List) {
      for (final item in rawLocations) {
        if (item is Map) {
          final page = item['page'];
          final itemRef = item['itemRef'];
          if (page is int && page > 0 && itemRef is String && itemRef.isNotEmpty) {
            locations.add((page: page, itemRef: itemRef));
          }
        }
      }
    }
    final attribution = json['attribution'];
    final licenseUrl = json['licenseUrl'];
    return OfflineKnowledgeChunk(
      chunkId: chunkId,
      chunkSetId: chunkSetId,
      chunkIndex: chunkIndex,
      documentId: documentId,
      documentVersionId: documentVersionId,
      sourceVersion: sourceVersion,
      title: title.trim(),
      classification: classification,
      locale: locale,
      headings: List.unmodifiable(headings),
      content: content.trim(),
      attribution: attribution is String && attribution.trim().isNotEmpty
          ? attribution.trim()
          : null,
      licenseUrl: licenseUrl is String && licenseUrl.trim().isNotEmpty
          ? licenseUrl.trim()
          : null,
      locations: List.unmodifiable(locations),
    );
  }

  SurvivalChatSource toSurvivalChatSource() => SurvivalChatSource(
    documentId: documentId,
    documentVersionId: documentVersionId,
    sourceVersion: sourceVersion,
    chunkSetId: chunkSetId,
    chunkId: chunkId,
    chunkIndex: chunkIndex,
    title: title,
    classification: classification,
    locale: locale,
    attribution: attribution,
    licenseUrl: licenseUrl,
    locations: locations,
  );
}

class OfflineKnowledgeSearchResult {
  const OfflineKnowledgeSearchResult({
    required this.answerText,
    required this.sources,
    required this.packVersion,
    required this.matchedChunkCount,
  });

  final String answerText;
  final List<SurvivalChatSource> sources;
  final String packVersion;
  final int matchedChunkCount;
}

class OfflineKnowledgePackMeta {
  const OfflineKnowledgePackMeta({
    required this.packVersion,
    required this.documentCount,
    required this.chunkCount,
    required this.syncedAt,
  });

  final String packVersion;
  final int documentCount;
  final int chunkCount;
  final DateTime syncedAt;
}

class SurvivalOfflineKnowledgePack {
  const SurvivalOfflineKnowledgePack({
    required this.schemaVersion,
    required this.packVersion,
    required this.generatedAt,
    required this.documentCount,
    required this.chunkCount,
    required this.entries,
    required this.syncedAt,
  });

  final int schemaVersion;
  final String packVersion;
  final String generatedAt;
  final int documentCount;
  final int chunkCount;
  final List<OfflineKnowledgeChunk> entries;
  final DateTime syncedAt;

  OfflineKnowledgePackMeta get meta => OfflineKnowledgePackMeta(
    packVersion: packVersion,
    documentCount: documentCount,
    chunkCount: chunkCount,
    syncedAt: syncedAt,
  );

  Map<String, Object?> toJson() => {
    'schemaVersion': schemaVersion,
    'packVersion': packVersion,
    'generatedAt': generatedAt,
    'documentCount': documentCount,
    'chunkCount': chunkCount,
    'syncedAt': syncedAt.toUtc().toIso8601String(),
    'entries': [for (final entry in entries) entry.toJson()],
  };

  String toJsonString() => jsonEncode(toJson());

  static SurvivalOfflineKnowledgePack? tryParseMap(
    Map<String, dynamic>? json, {
    DateTime? syncedAtOverride,
  }) {
    if (json == null) return null;
    final schemaVersion = json['schemaVersion'];
    final packVersion = json['packVersion'];
    final generatedAt = json['generatedAt'];
    final rawEntries = json['entries'];
    if (schemaVersion is! int ||
        packVersion is! String ||
        packVersion.isEmpty ||
        generatedAt is! String ||
        rawEntries is! List) {
      return null;
    }
    final entries = <OfflineKnowledgeChunk>[];
    for (final item in rawEntries) {
      final parsed = OfflineKnowledgeChunk.tryParse(item);
      if (parsed != null) entries.add(parsed);
    }
    final documentIds = {for (final e in entries) e.documentId};
    final rawSyncedAt = json['syncedAt'];
    final syncedAt =
        syncedAtOverride ??
        (rawSyncedAt is String ? DateTime.tryParse(rawSyncedAt) : null) ??
        DateTime.now().toUtc();
    return SurvivalOfflineKnowledgePack(
      schemaVersion: schemaVersion,
      packVersion: packVersion,
      generatedAt: generatedAt,
      documentCount: json['documentCount'] is int
          ? json['documentCount'] as int
          : documentIds.length,
      chunkCount: entries.length,
      entries: List.unmodifiable(entries),
      syncedAt: syncedAt.toUtc(),
    );
  }

  static SurvivalOfflineKnowledgePack? tryParseJsonString(String raw) {
    try {
      final decoded = jsonDecode(raw);
      if (decoded is! Map) return null;
      return tryParseMap(Map<String, dynamic>.from(decoded));
    } catch (_) {
      return null;
    }
  }

  /// Extractive BM25 + phrase + synonym search over synced verified chunks
  /// and optional downloaded trip [OfflineGuide] items.
  OfflineKnowledgeSearchResult? search(
    String question, {
    List<OfflineGuide> tripGuides = const [],
  }) {
    final normalizedQuery = normalizeVietnameseText(question);
    if (normalizedQuery.isEmpty) return null;

    final rawTokens = normalizedQuery
        .split(' ')
        .where((token) => token.length >= 2)
        .toList();
    if (rawTokens.isEmpty) return null;

    final queryTokens = rawTokens
        .where((token) => !_vietnameseStopWords.contains(token))
        .toSet();
    final effectiveTokens = queryTokens.isNotEmpty
        ? queryTokens
        : rawTokens.toSet();

    final queryBigrams = <String>[];
    for (var i = 0; i + 1 < rawTokens.length; i++) {
      final a = rawTokens[i];
      final b = rawTokens[i + 1];
      if (_vietnameseStopWords.contains(a) && _vietnameseStopWords.contains(b)) {
        continue;
      }
      queryBigrams.add('$a $b');
    }

    final matchedSynonymGroups = <List<String>>[
      for (final group in _survivalSynonymGroups)
        if (group.any((term) => normalizedQuery.contains(term))) group,
    ];

    final candidates = <_IndexedDoc>[
      for (final entry in entries)
        _IndexedDoc.fromChunk(entry),
      for (var i = 0; i < tripGuides.length; i++)
        _IndexedDoc.fromTripGuide(tripGuides[i], i),
    ];
    if (candidates.isEmpty) return null;

    // Document frequencies for BM25 IDF.
    final df = <String, int>{};
    var totalBodyLen = 0;
    for (final doc in candidates) {
      totalBodyLen += doc.bodyTokens.length;
      for (final token in doc.uniqueTokens) {
        df[token] = (df[token] ?? 0) + 1;
      }
    }
    final avgLen = math.max(1.0, totalBodyLen / candidates.length);
    const k1 = 1.2;
    const b = 0.65;

    final scored = <({ _IndexedDoc doc, double score })>[];
    for (final doc in candidates) {
      var score = 0.0;
      var matchedTokens = 0;

      for (final token in effectiveTokens) {
        final tfBody = doc.bodyTermFreq[token] ?? 0;
        final tfHeading = doc.headingTermFreq[token] ?? 0;
        final tfTitle = doc.titleTermFreq[token] ?? 0;
        if (tfBody == 0 && tfHeading == 0 && tfTitle == 0) continue;

        matchedTokens++;
        final docFreq = df[token] ?? 1;
        final idf = math.log(
          1.0 + (candidates.length - docFreq + 0.5) / (docFreq + 0.5),
        );

        if (tfBody > 0) {
          final denom = tfBody + k1 * (1 - b + b * (doc.bodyTokens.length / avgLen));
          score += idf * ((tfBody * (k1 + 1)) / denom);
        }
        if (tfHeading > 0) {
          score += idf * 3.0;
        }
        if (tfTitle > 0) {
          score += idf * 1.4;
        }
      }

      // Exact phrase/bigram boost (strong Vietnamese compound word matching).
      for (final bigram in queryBigrams) {
        if (doc.normalizedHeadings.contains(bigram)) {
          score += 7.5;
        } else if (doc.normalizedTitle.contains(bigram)) {
          score += 4.0;
        }
        if (doc.normalizedBody.contains(bigram)) {
          score += 3.5;
        }
      }

      // Survival synonym group boost.
      var matchedGroup = false;
      for (final group in matchedSynonymGroups) {
        final inHeading = group.any((term) => doc.normalizedHeadings.contains(term));
        final inBody = group.any((term) => doc.normalizedBody.contains(term));
        if (inHeading) {
          score += 8.0;
          matchedGroup = true;
        } else if (inBody) {
          score += 3.5;
          matchedGroup = true;
        }
      }

      if ((matchedTokens > 0 || matchedGroup) && score >= 3.0) {
        scored.add((doc: doc, score: score));
      }
    }

    if (scored.isEmpty) return null;
    scored.sort((a, b) => b.score.compareTo(a.score));

    final best = scored.first;
    final selected = <_IndexedDoc>[best.doc];
    if (scored.length > 1) {
      final second = scored[1];
      if (second.score >= 5.0 && second.score >= best.score * 0.62) {
        selected.add(second.doc);
      }
    }

    final sections = <String>[];
    final sources = <SurvivalChatSource>[];
    var totalLength = 0;

    for (final item in selected) {
      final heading = item.headingLabel;
      final block = heading.isNotEmpty
          ? '$heading\n${item.content}'
          : item.content;
      if (sections.isNotEmpty && totalLength + block.length + 2 > _maxAnswerChars) {
        break;
      }
      sections.add(block);
      totalLength += block.length + 2;
      if (item.source != null) {
        sources.add(item.source!);
      }
    }

    if (sections.isEmpty) return null;
    final answerText = sections.join('\n\n');
    return OfflineKnowledgeSearchResult(
      answerText: answerText.length <= _maxAnswerChars
          ? answerText
          : '${answerText.substring(0, _maxAnswerChars - 1)}…',
      sources: List.unmodifiable(sources),
      packVersion: packVersion,
      matchedChunkCount: sections.length,
    );
  }
}

class _IndexedDoc {
  _IndexedDoc({
    required this.headingLabel,
    required this.content,
    required this.normalizedTitle,
    required this.normalizedHeadings,
    required this.normalizedBody,
    required this.bodyTokens,
    required this.bodyTermFreq,
    required this.headingTermFreq,
    required this.titleTermFreq,
    required this.uniqueTokens,
    required this.source,
  });

  factory _IndexedDoc.fromChunk(OfflineKnowledgeChunk chunk) {
    final headingLabel = chunk.headings.isNotEmpty
        ? chunk.headings.join(' · ')
        : chunk.title;
    return _IndexedDoc._build(
      headingLabel: headingLabel,
      content: chunk.content,
      title: chunk.title,
      headings: chunk.headings.join(' '),
      source: chunk.toSurvivalChatSource(),
    );
  }

  factory _IndexedDoc.fromTripGuide(OfflineGuide guide, int index) {
    return _IndexedDoc._build(
      headingLabel: guide.topic,
      content: guide.content,
      title: guide.sourceTitle,
      headings: guide.topic,
      source: null,
    );
  }

  factory _IndexedDoc._build({
    required String headingLabel,
    required String content,
    required String title,
    required String headings,
    required SurvivalChatSource? source,
  }) {
    final normTitle = normalizeVietnameseText(title);
    final normHeadings = normalizeVietnameseText(headings);
    final normBody = normalizeVietnameseText(content);

    final bodyTokens = normBody
        .split(' ')
        .where((t) => t.length >= 2 && !_vietnameseStopWords.contains(t))
        .toList();
    final headingTokens = normHeadings
        .split(' ')
        .where((t) => t.length >= 2 && !_vietnameseStopWords.contains(t))
        .toList();
    final titleTokens = normTitle
        .split(' ')
        .where((t) => t.length >= 2 && !_vietnameseStopWords.contains(t))
        .toList();

    Map<String, int> freq(List<String> tokens) {
      final map = <String, int>{};
      for (final token in tokens) {
        map[token] = (map[token] ?? 0) + 1;
      }
      return map;
    }

    final bodyFreq = freq(bodyTokens);
    final headingFreq = freq(headingTokens);
    final titleFreq = freq(titleTokens);
    final unique = <String>{
      ...bodyFreq.keys,
      ...headingFreq.keys,
      ...titleFreq.keys,
    };

    return _IndexedDoc(
      headingLabel: headingLabel,
      content: content,
      normalizedTitle: normTitle,
      normalizedHeadings: normHeadings,
      normalizedBody: normBody,
      bodyTokens: bodyTokens,
      bodyTermFreq: bodyFreq,
      headingTermFreq: headingFreq,
      titleTermFreq: titleFreq,
      uniqueTokens: unique,
      source: source,
    );
  }

  final String headingLabel;
  final String content;
  final String normalizedTitle;
  final String normalizedHeadings;
  final String normalizedBody;
  final List<String> bodyTokens;
  final Map<String, int> bodyTermFreq;
  final Map<String, int> headingTermFreq;
  final Map<String, int> titleTermFreq;
  final Set<String> uniqueTokens;
  final SurvivalChatSource? source;
}

abstract class SurvivalOfflineKnowledgeStorage {
  Future<String?> read();
  Future<void> write(String contents);
}

class OfflineFsKnowledgeStorage implements SurvivalOfflineKnowledgeStorage {
  @override
  Future<String?> read() => readOfflineKnowledgePackRaw();

  @override
  Future<void> write(String contents) => writeOfflineKnowledgePackRaw(contents);
}

class SurvivalOfflineKnowledgeStore {
  SurvivalOfflineKnowledgeStore({SurvivalOfflineKnowledgeStorage? storage})
    : _storage = storage ?? OfflineFsKnowledgeStorage();

  final SurvivalOfflineKnowledgeStorage _storage;
  SurvivalOfflineKnowledgePack? _cached;
  bool _loaded = false;

  bool get hasLoadedPack => _cached != null && _cached!.entries.isNotEmpty;

  Future<SurvivalOfflineKnowledgePack?> load() async {
    if (_loaded) return _cached;
    final raw = await _storage.read();
    _loaded = true;
    if (raw == null || raw.trim().isEmpty) {
      _cached = null;
      return null;
    }
    _cached = SurvivalOfflineKnowledgePack.tryParseJsonString(raw);
    return _cached;
  }

  Future<bool> hasPack() async {
    final pack = await load();
    return pack != null && pack.entries.isNotEmpty;
  }

  Future<OfflineKnowledgePackMeta?> meta() async => (await load())?.meta;

  Future<SurvivalOfflineKnowledgePack> save(
    SurvivalOfflineKnowledgePack pack,
  ) async {
    await _storage.write(pack.toJsonString());
    _cached = pack;
    _loaded = true;
    return pack;
  }

  Future<SurvivalOfflineKnowledgePack> syncFromApi(
    SurvivalChatApi api, {
    required String account,
  }) async {
    final pack = await api.fetchOfflineKnowledgePack(account: account);
    return save(pack);
  }

  Future<OfflineKnowledgeSearchResult?> search(
    String question, {
    List<OfflineGuide> tripGuides = const [],
  }) async {
    final pack = await load();
    if (pack != null && pack.entries.isNotEmpty) {
      return pack.search(question, tripGuides: tripGuides);
    }
    if (tripGuides.isEmpty) return null;
    final virtualPack = SurvivalOfflineKnowledgePack(
      schemaVersion: 1,
      packVersion: 'trip-guides',
      generatedAt: DateTime.now().toUtc().toIso8601String(),
      documentCount: 0,
      chunkCount: 0,
      entries: const [],
      syncedAt: DateTime.now().toUtc(),
    );
    return virtualPack.search(question, tripGuides: tripGuides);
  }
}

final survivalOfflineKnowledgeStoreProvider =
    Provider<SurvivalOfflineKnowledgeStore>(
      (ref) => SurvivalOfflineKnowledgeStore(),
    );

final survivalOfflineKnowledgeMetaProvider =
    FutureProvider.autoDispose<OfflineKnowledgePackMeta?>(
      (ref) => ref.watch(survivalOfflineKnowledgeStoreProvider).meta(),
    );
