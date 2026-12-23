import 'package:dio/dio.dart' show CancelToken;
import 'package:flutter/foundation.dart' show kDebugMode, kIsWeb;
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/api/api_client.dart';
import 'emergency_safety_engine.dart';
import 'survival_local_policy_v1.dart';
import 'survival_offline_knowledge.dart';

const survivalQuestionLimit = 2000;

sealed class SurvivalChatResult {
  const SurvivalChatResult();

  factory SurvivalChatResult.fromJson(Map<String, dynamic>? json) {
    if (json == null) throw const FormatException('Missing answer');
    final sources = json['sources'];
    switch (json['status']) {
      case 'CONVERSATION':
        final text = json['answer'];
        if (text is! String || text.trim().isEmpty) {
          throw const FormatException('Invalid conversation response');
        }
        final webSources = json['webSources'];
        return SurvivalChatAnswer.conversation(
          text,
          webSources: webSources is List
              ? List.unmodifiable(
                  webSources.map(SurvivalWebSource.tryParse).nonNulls.take(5),
                )
              : const [],
        );
      case 'SAFETY_ASSESSMENT':
        final severity = EmergencySeverity.values
            .where((value) => value.code == json['severity'])
            .firstOrNull;
        final completeness = AssessmentCompleteness.values
            .where((value) => value.code == json['completeness'])
            .firstOrNull;
        final version = json['policyVersion'];
        if (severity == null ||
            severity == EmergencySeverity.normal ||
            completeness == null ||
            version is! String) {
          throw const FormatException('Invalid safety assessment');
        }
        final protocol = json['protocol'];
        return SurvivalChatSafety(
          reportedEmergencyAssessment(
            severity: severity,
            completeness: completeness,
            clarificationId: json['clarificationId'] is String
                ? json['clarificationId'] as String
                : null,
            policyVersion: version,
            protocolId: protocol is Map && protocol['id'] is String
                ? protocol['id'] as String
                : null,
            protocolVersion: protocol is Map && protocol['version'] is int
                ? protocol['version'] as int
                : null,
          ),
        );
      case 'ANSWERED':
        final id = json['answerId'];
        final text = json['answer'];
        if (id is! String ||
            id.isEmpty ||
            text is! String ||
            text.trim().isEmpty) {
          throw const FormatException('Invalid answer');
        }
        return SurvivalChatAnswer(
          id: id,
          text: text,
          healthProfileAdvice: json['healthProfileAdvice'] is List
              ? List.unmodifiable(
                  (json['healthProfileAdvice'] as List)
                      .whereType<String>()
                      .where((hint) => hint.trim().isNotEmpty)
                      .take(3),
                )
              : const [],
          sources: sources is List
              ? List.unmodifiable(
                  sources.map(SurvivalChatSource.tryParse).nonNulls,
                )
              : const [],
        );
      case 'INSUFFICIENT_CONTEXT' || 'REFUSED':
        if (json['answer'] != null || sources is! List || sources.isNotEmpty) {
          throw const FormatException('Invalid unavailable response');
        }
        return SurvivalChatUnavailable(refused: json['status'] == 'REFUSED');
      default:
        throw const FormatException('Unknown answer status');
    }
  }
}

class SurvivalChatSafety extends SurvivalChatResult {
  const SurvivalChatSafety(this.assessment);

  final EmergencyAssessment assessment;
}

class SurvivalChatAnswer extends SurvivalChatResult {
  const SurvivalChatAnswer({
    required this.id,
    required this.text,
    required this.sources,
    this.healthProfileAdvice = const [],
  }) : snapshotVersion = null,
       webSources = const [],
       packageId = null,
       modelId = null,
       modelVersion = null,
       localTrace = null,
       isConversation = false;

  const SurvivalChatAnswer.conversation(this.text, {this.webSources = const []})
    : id = null,
      sources = const [],
      healthProfileAdvice = const [],
      snapshotVersion = null,
      packageId = null,
      modelId = null,
      modelVersion = null,
      localTrace = null,
      isConversation = true;

  const SurvivalChatAnswer.local(
    this.text, {
    this.sources = const [],
    this.snapshotVersion,
    this.packageId,
    this.modelId,
    this.modelVersion,
    this.localTrace,
  }) : id = null,
       webSources = const [],
       healthProfileAdvice = const [],
       isConversation = false;

  final String? id;
  final String text;
  final List<SurvivalChatSource> sources;
  final List<SurvivalWebSource> webSources;
  final List<String> healthProfileAdvice;
  final int? snapshotVersion;
  final String? packageId;
  final String? modelId;
  final String? modelVersion;
  final SurvivalLocalTrace? localTrace;
  final bool isConversation;

  bool get isLocal => id == null && !isConversation;
}

class SurvivalWebSource {
  const SurvivalWebSource(this.url, this.title, this.publishedDate);

  final Uri url;
  final String title;
  final DateTime publishedDate;

  static SurvivalWebSource? tryParse(Object? value) {
    if (value is! Map) return null;
    final rawUrl = value['url'];
    final title = value['title'];
    final rawDate = value['publishedDate'];
    if (rawUrl is! String || title is! String || rawDate is! String) return null;
    final url = Uri.tryParse(rawUrl);
    final date = DateTime.tryParse(rawDate);
    if (url == null ||
        url.scheme != 'https' ||
        url.host.isEmpty ||
        url.userInfo.isNotEmpty ||
        url.port != 443 ||
        date == null ||
        title.trim().isEmpty) {
      return null;
    }
    return SurvivalWebSource(url, title.trim(), date);
  }
}

class SurvivalLocalTrace {
  const SurvivalLocalTrace.pretrained(
    this.observedAt,
    this.runtimeConfigVersion,
  ) : path = 'PRETRAINED';

  const SurvivalLocalTrace.savedCheckpointCount(this.observedAt)
    : path = 'SAVED_TRIP_CHECKPOINT_COUNT',
      runtimeConfigVersion = null;

  const SurvivalLocalTrace.offlineKnowledgePack(
    this.observedAt,
    this.runtimeConfigVersion,
  ) : path = 'OFFLINE_KNOWLEDGE_PACK';

  const SurvivalLocalTrace.offlineRealtimeContext(this.observedAt)
    : path = 'OFFLINE_REALTIME_CONTEXT',
      runtimeConfigVersion = 'ctms-069-offline-realtime-v1';

  final DateTime observedAt;
  final String path;
  final String? runtimeConfigVersion;

  Map<String, Object> toJson() => {
    'schemaVersion': 1,
    'observedAt': observedAt.toUtc().toIso8601String(),
    'path': path,
    'safetyPolicyVersion': localSafetyPolicyV1,
    'runtimeConfigVersion': ?runtimeConfigVersion,
  };
}

class SurvivalChatUnavailable extends SurvivalChatResult {
  const SurvivalChatUnavailable({required this.refused, this.message});

  final bool refused;
  final String? message;
}

class SurvivalChatSource {
  const SurvivalChatSource({
    required this.documentId,
    required this.documentVersionId,
    required this.sourceVersion,
    required this.chunkSetId,
    required this.chunkId,
    required this.chunkIndex,
    required this.title,
    required this.classification,
    required this.locale,
    required this.locations,
    this.attribution,
    this.licenseUrl,
  });

  static final _uuid = RegExp(
    r'^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$',
    caseSensitive: false,
  );

  static SurvivalChatSource? tryParse(Object? json) {
    if (json is! Map<String, dynamic>) return null;
    if (json
        case {
          'documentId': final String documentId,
          'documentVersionId': final String documentVersionId,
          'chunkSetId': final String chunkSetId,
          'chunkId': final String chunkId,
          'chunkIndex': final int chunkIndex,
          'title': final String title,
          'classification': final String classification,
          'locale': final String locale,
        }
        when [
              documentId,
              documentVersionId,
              chunkSetId,
              chunkId,
            ].every(_uuid.hasMatch) &&
            chunkIndex >= 0 &&
            title.trim().isNotEmpty &&
            !_uuid.hasMatch(title.trim()) &&
            classification.trim().isNotEmpty &&
            locale.trim().isNotEmpty) {
      final version = json['sourceVersion'];
      final locations = json['locations'];
      final attribution = json['attribution'];
      final licenseUrl = json['licenseUrl'];
      return SurvivalChatSource(
        documentId: documentId,
        documentVersionId: documentVersionId,
        sourceVersion: version is int && version > 0 ? version : null,
        chunkSetId: chunkSetId,
        chunkId: chunkId,
        chunkIndex: chunkIndex,
        title: title.trim(),
        classification: classification,
        locale: locale,
        attribution: attribution is String && attribution.trim().isNotEmpty
            ? attribution.trim()
            : null,
        licenseUrl:
            licenseUrl is String && Uri.tryParse(licenseUrl)?.scheme == 'https'
            ? licenseUrl
            : null,
        locations: List.unmodifiable([
          if (locations is List)
            for (final location in locations)
              if (location case {
                'page': final int page,
                'itemRef': final String itemRef,
              } when page > 0 && itemRef.trim().isNotEmpty)
                (page: page, itemRef: itemRef),
        ]),
      );
    }
    return null;
  }

  final String documentId;
  final String documentVersionId;
  final int? sourceVersion;
  final String chunkSetId;
  final String chunkId;
  final int chunkIndex;
  final String title;
  final String classification;
  final String locale;
  final String? attribution;
  final String? licenseUrl;
  final List<({int page, String itemRef})> locations;
}

class SurvivalChatApi {
  const SurvivalChatApi(this._client);

  final ApiClient _client;

  Future<({SurvivalChatResult result, String? emergencyContext})>
  emergencyGuidance(
    String question,
    String requestId, {
    required String account,
    String? previousQuestion,
    String? emergencyContext,
    CancelToken? cancelToken,
  }) async {
    final response = await _client.post<Map<String, dynamic>>(
      '/ai/chat/v2/emergency-guidance',
      receiveTimeout: const Duration(seconds: 26),
      expectedUserId: account,
      cancelToken: cancelToken,
      data: {
        'question': question,
        'requestId': requestId,
        'locale': 'vi',
        if (emergencyContext != null) 'emergencyContext': emergencyContext,
        if (previousQuestion != null) 'previousQuestion': previousQuestion,
      },
    );
    final data = response.data;
    final context = data?['emergencyContext'];
    return (
      result: SurvivalChatResult.fromJson(data),
      emergencyContext: context is String ? context : null,
    );
  }

  Future<void> rateConversation(
    String requestId,
    String rating, {
    required String account,
  }) async {
    await _client.patch<Map<String, dynamic>>(
      '/ai/chat/v2/$requestId/rating',
      data: {'rating': rating},
      expectedUserId: account,
    );
  }

  Future<SurvivalChatResult> ask(
    String question,
    String requestId, {
    List<String> previousAnswerIds = const [],
  }) async {
    final response = await _client.post<Map<String, dynamic>>(
      '/ai/answers',
      receiveTimeout: const Duration(seconds: 30),
      data: {
        'question': question,
        'locale': 'vi',
        'requestId': requestId,
        if (previousAnswerIds.isNotEmpty)
          'previousAnswerIds': previousAnswerIds,
      },
    );
    return SurvivalChatResult.fromJson(response.data);
  }

  Future<SurvivalOfflineKnowledgePack> fetchOfflineKnowledgePack({
    required String account,
    CancelToken? cancelToken,
  }) async {
    final response = await _client.get<Map<String, dynamic>>(
      '/ai/offline-knowledge-pack',
      queryParameters: const {'locale': 'vi'},
      expectedUserId: account,
      cancelToken: cancelToken,
    );
    final pack = SurvivalOfflineKnowledgePack.tryParseMap(
      response.data,
      syncedAtOverride: DateTime.now().toUtc(),
    );
    if (pack == null) {
      throw const FormatException('Invalid offline knowledge pack');
    }
    return pack;
  }

  Future<
    ({
      SurvivalChatResult result,
      String? conversationId,
      String? emergencyContext,
    })
  >
  askChat(
    String question,
    String requestId, {
    String? conversationId,
    String? emergencyContext,
    String? account,
    String? healthProfileAccount,
    CancelToken? cancelToken,
  }) async {
    final response = await _client.post<Map<String, dynamic>>(
      '/ai/chat/v2',
      receiveTimeout: const Duration(seconds: 30),
      cancelToken: cancelToken,
      expectedUserId: account ?? healthProfileAccount,
      data: {
        'question': question,
        'locale': 'vi',
        'requestId': requestId,
        if (conversationId != null) 'conversationId': conversationId,
        if (emergencyContext != null) 'emergencyContext': emergencyContext,
        'useHealthProfile': healthProfileAccount != null,
      },
    );
    final data = response.data;
    final id = data?['conversationId'];
    final context = data?['emergencyContext'];
    return (
      result: SurvivalChatResult.fromJson(data),
      conversationId: id is String ? id : null,
      emergencyContext: context is String && context.length <= 2048
          ? context
          : null,
    );
  }
}

final survivalChatV2EnabledProvider = Provider<bool>(
  (ref) => const bool.fromEnvironment(
    'AI_CHAT_V2_ENABLED',
    defaultValue: kDebugMode && kIsWeb,
  ),
);

final survivalChatApiProvider = Provider(
  (ref) => SurvivalChatApi(ref.watch(apiClientProvider)),
);
