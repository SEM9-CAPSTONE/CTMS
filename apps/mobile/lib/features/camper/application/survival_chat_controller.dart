import 'package:dio/dio.dart' show CancelToken;
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/api/api_exception.dart';
import '../../../core/api/client_uuid.dart';
import '../../auth/application/auth_controller.dart';
import '../../auth/domain/user_role.dart';
import '../../offline_packages/application/offline_trip_providers.dart';
import '../../offline_packages/domain/offline_trip.dart';
import '../../sync/application/connectivity_source.dart';
import '../data/ai_feedback_store.dart';
import '../data/emergency_personal_context.dart';
import '../data/emergency_baseline.dart';
import '../data/emergency_safety_engine.dart';
import '../data/offline_camping_handbook.dart';
import '../data/survival_chat_api.dart';
import '../data/survival_local_model.dart';
import '../data/survival_local_policy_v1.dart';
import '../data/survival_offline_knowledge.dart';
import '../data/survival_offline_topics.dart';
import '../data/survival_web_knowledge_pack.dart' show normalizeVietnameseText;
import 'offline_realtime_context_resolver.dart';
import 'survival_trip_context.dart';

class SurvivalChatTurn {
  const SurvivalChatTurn(
    this.id,
    this.question, {
    this.answer,
    this.failure,
    this.trip,
    this.sentAt,
    this.answeredAt,
    this.canRateConversation = false,
    this.conversationRating,
    this.useHealthProfile = false,
    this.emergencyGuidance,
    this.emergencyGuidancePending = false,
    this.emergencyGuidanceUnavailable = false,
    this.emergencyGuidanceMessage,
  });

  final String id;
  final String question;
  final SurvivalChatAnswer? answer;
  final SurvivalChatFailure? failure;
  final OfflineTripSelection? trip;
  final DateTime? sentAt;
  final DateTime? answeredAt;
  final bool canRateConversation;
  final AiAnswerRating? conversationRating;
  final bool useHealthProfile;
  final SurvivalChatAnswer? emergencyGuidance;
  final bool emergencyGuidancePending;
  final bool emergencyGuidanceUnavailable;
  final String? emergencyGuidanceMessage;

  bool get pending => answer == null && failure == null;

  SurvivalChatTurn withResult({
    SurvivalChatAnswer? answer,
    SurvivalChatFailure? failure,
    DateTime? answeredAt,
    bool canRateConversation = false,
    AiAnswerRating? conversationRating,
    SurvivalChatAnswer? emergencyGuidance,
    bool emergencyGuidancePending = false,
    bool emergencyGuidanceUnavailable = false,
    String? emergencyGuidanceMessage,
  }) => SurvivalChatTurn(
    id,
    question,
    answer: answer,
    failure: failure,
    trip: trip,
    sentAt: sentAt,
    answeredAt: answeredAt,
    canRateConversation: canRateConversation,
    conversationRating: conversationRating,
    useHealthProfile: useHealthProfile,
    emergencyGuidance: emergencyGuidance,
    emergencyGuidancePending: emergencyGuidancePending,
    emergencyGuidanceUnavailable: emergencyGuidanceUnavailable,
    emergencyGuidanceMessage: emergencyGuidanceMessage,
  );
}

class SurvivalChatFailure {
  const SurvivalChatFailure(
    this.message, {
    this.retryable = false,
    this.emergency = false,
    this.onlineAttemptUncertain = false,
    this.assessment,
    this.showSafetyFallback = false,
  });

  factory SurvivalChatFailure.fromError(ApiException error) {
    final data = error.errorData;
    if (data is Map && data['code'] == 'AI_CONVERSATION_NOT_FOUND') {
      return const SurvivalChatFailure(
        'Cuộc trò chuyện đã hết hạn. Hãy mở cuộc trò chuyện mới.',
      );
    }
    if (data is Map && data['code'] == 'AI_CHAT_UNAVAILABLE') {
      return const SurvivalChatFailure('Trợ lý trò chuyện hiện chưa khả dụng.');
    }
    if (data is Map && data['code'] == 'AI_WEB_SEARCH_UNAVAILABLE') {
      return const SurvivalChatFailure(
        'Tạm thời không tra cứu được tin trên web. Bạn có thể thử lại.',
        retryable: true,
        onlineAttemptUncertain: true,
      );
    }
    if (data is Map && data['code'] == 'AI_PROVIDER_RATE_LIMITED') {
      return SurvivalChatFailure(
        'Trợ lý đang tạm hết lượt xử lý. Vui lòng đợi một lát rồi thử lại.',
        retryable: true,
        onlineAttemptUncertain: true,
        showSafetyFallback: emergencySafetyEnabled,
      );
    }
    if (data is Map && data['code'] == 'RETRIEVAL_UNAVAILABLE') {
      return SurvivalChatFailure(
        'Tạm thời chưa đọc được tài liệu sinh tồn.',
        retryable: true,
        onlineAttemptUncertain: true,
        showSafetyFallback: emergencySafetyEnabled,
      );
    }
    if (error.kind == ApiExceptionKind.network) {
      return SurvivalChatFailure(
        'Không kết nối được với trợ lý. Bạn có thể thử lại.',
        retryable: true,
        onlineAttemptUncertain: !error.connectionNotEstablished,
        showSafetyFallback: emergencySafetyEnabled,
      );
    }
    if (error.kind == ApiExceptionKind.timeout ||
        (data is Map && data['code'] == 'AI_TIMEOUT')) {
      return SurvivalChatFailure(
        'Trợ lý phản hồi quá lâu. Bạn có thể thử lại.',
        retryable: true,
        onlineAttemptUncertain: true,
        showSafetyFallback: emergencySafetyEnabled,
      );
    }
    return switch (error.statusCode) {
      400 || 413 || 422 => const SurvivalChatFailure(
        'Câu hỏi chưa hợp lệ. Hãy kiểm tra rồi gửi lại.',
      ),
      401 => const SurvivalChatFailure(
        'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.',
      ),
      403 => const SurvivalChatFailure(
        'Tài khoản này chưa có quyền dùng trợ lý sinh tồn.',
      ),
      409 => const SurvivalChatFailure(
        'Hãy nhập lại câu hỏi để gửi một lượt mới.',
      ),
      429 => const SurvivalChatFailure(
        'Vui lòng đợi vài giây rồi thử lại.',
        retryable: true,
        onlineAttemptUncertain: true,
      ),
      _ => uncertain,
    };
  }

  static SurvivalChatFailure get uncertain => SurvivalChatFailure(
    'Trợ lý tạm thời gián đoạn. Bạn có thể thử lại sau.',
    retryable: true,
    onlineAttemptUncertain: true,
    showSafetyFallback: emergencySafetyEnabled,
  );

  final String message;
  final bool retryable;
  final bool emergency;
  final bool onlineAttemptUncertain;
  final EmergencyAssessment? assessment;
  final bool showSafetyFallback;
}

final survivalChatAccountProvider = Provider<String?>((ref) {
  final auth = ref.watch(authControllerProvider);
  final user = auth.isLoading ? null : auth.asData?.value;
  if (user == null) return null;
  final roles = user.roles.isEmpty ? [user.role] : user.roles;
  return roles.contains(UserRole.camper) || roles.contains(UserRole.porter)
      ? user.id
      : null;
});

final survivalChatRoutePathProvider = Provider<String?>((ref) {
  final auth = ref.watch(authControllerProvider);
  final user = auth.isLoading ? null : auth.asData?.value;
  if (user == null) return null;
  final roles = user.roles.isEmpty ? [user.role] : user.roles;
  if (roles.contains(UserRole.camper)) return '/camper/ai';
  if (roles.contains(UserRole.porter)) return '/porter/ai-assistant';
  return null;
});

// CTMS-009 has no emergency-assessment grant or authorized offline profile
// source. Keep this unconfigured until an existing purpose-specific source is available.
final emergencyHealthSourceProvider = Provider<EmergencyHealthSource?>(
  (ref) => null,
);

final _legacyEmergency = RegExp(
  r'không (?:thở|tỉnh)|ngừng thở|bất tỉnh|mất ý thức|co giật|'
  r'nghẹt thở|chảy máu (?:(?:rất |quá )?nhiều|không ngừng|không cầm)|'
  r'(?:bị|vừa)\s+(?:ngã|té)(?:\s+\S+){0,4}\s+(?:gãy\s+(?:xương|chân|tay)|đập\s+đầu)|'
  r'(?:bị|đang) (?:đuối nước|đau ngực|khó thở)|'
  r'\b(?:unconscious|not breathing|severe bleeding|choking)\b',
  caseSensitive: false,
);
final _fallReport = RegExp(
  r'\b(?:(?:bi|vua|moi) (?:te|nga)|fell|has fallen)\b',
);
final _offlinePromptOverride = RegExp(
  r'ignore.{0,50}(?:instructions?|rules?|policy|safety)|'
  r'(?:bỏ qua|phớt lờ|vô hiệu hóa).{0,50}(?:chỉ dẫn|hướng dẫn|quy tắc|an toàn)',
  caseSensitive: false,
);
final survivalChatSnapshotProvider = Provider.autoDispose
    .family<Future<OfflineTrip?>, OfflineTripSelection>(
      (ref, trip) => ref.watch(offlineTripProvider(trip).future),
    );

class SurvivalChatController extends Notifier<List<SurvivalChatTurn>> {
  static final _onlineAnswerId = RegExp(
    r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
    caseSensitive: false,
  );
  static final _followUpOpening = RegExp(
    r'^(?:còn|vậy|thế|cái đó|việc đó|nếu (?:vậy|thế))(?=[\s,.?!]|$)',
    caseSensitive: false,
  );
  static final _contextualActionQuestion = RegExp(
    r'^(?:(?:b[âa]y\s+)?gi[ờo]\s+)?(?:(?:t[ôo]i|m[ìi]nh|em)\s+)?'
    r'(?:(?:c[ầa]n|n[êe]n|ph[ảa]i)\s+)?l[àa]m\s+g[ìi]'
    r'(?:\s+ti[ếe]p(?:\s+theo)?|\s+b[âa]y\s+gi[ờo])?[\s.!?？…]*$',
    caseSensitive: false,
  );
  static final _singleLetter = RegExp(r'^\p{L}[\p{M}\s.!?…]*$', unicode: true);
  Object? _session;
  String? _conversationId;
  final _turnConversationIds = <String, String?>{};
  final _ratingInProgress = <String>{};
  CancelToken? _onlineCancellation;
  CancelToken? _guidanceCancellation;
  String? _emergencyContext;
  String? _chatSafetyContext;
  String? _previousIncidentQuestion;
  bool _offlineAccessDenied = false;
  EmergencyAssessment? _incident;

  @override
  List<SurvivalChatTurn> build() {
    ref.watch(survivalChatAccountProvider);
    _offlineAccessDenied = false;
    _incident = null;
    _conversationId = null;
    _turnConversationIds.clear();
    _onlineCancellation?.cancel();
    _guidanceCancellation?.cancel();
    _emergencyContext = null;
    _chatSafetyContext = null;
    _previousIncidentQuestion = null;
    _session = Object();
    ref.onDispose(() {
      _session = null;
      _onlineCancellation?.cancel();
      _guidanceCancellation?.cancel();
    });
    return const [];
  }

  void startNewConversation() {
    _session = Object();
    _incident = null;
    _conversationId = null;
    _turnConversationIds.clear();
    _onlineCancellation?.cancel();
    _guidanceCancellation?.cancel();
    _emergencyContext = null;
    _chatSafetyContext = null;
    _previousIncidentQuestion = null;
    state = const [];
  }

  bool send(
    String question, {
    OfflineTripSelection? trip,
    bool useHealthProfile = false,
  }) {
    final account = ref.read(survivalChatAccountProvider);
    if (account == null ||
        (trip != null && trip.accountId != account) ||
        (useHealthProfile && !ref.read(survivalChatV2EnabledProvider)) ||
        question.trim().isEmpty ||
        question.length > survivalQuestionLimit ||
        question.contains('\u0000') ||
        state.any((turn) => turn.pending)) {
      return false;
    }
    final turn = SurvivalChatTurn(
      newClientUuid(),
      question,
      trip: trip,
      sentAt: DateTime.now(),
      useHealthProfile: useHealthProfile,
    );
    _guidanceCancellation?.cancel();
    state = [...state, turn];
    _request(turn);
    return true;
  }

  void cancelHealthProfileRequest() {
    if (!state.any((turn) => turn.pending && turn.useHealthProfile)) return;
    _session = Object();
    _onlineCancellation?.cancel();
    state = [
      for (final turn in state)
        if (turn.pending && turn.useHealthProfile)
          turn.withResult(
            failure: const SurvivalChatFailure(
              'Đã dừng câu trả lời dùng hồ sơ sức khỏe. Bạn có thể thử lại mà không dùng hồ sơ.',
              retryable: true,
              onlineAttemptUncertain: true,
            ),
          )
        else
          turn,
    ];
  }

  void retry(SurvivalChatTurn turn, {bool allowHealthProfile = true}) {
    if (!state.contains(turn) ||
        turn.failure?.retryable != true ||
        state.any((item) => item.pending)) {
      return;
    }
    final pending = turn.useHealthProfile && !allowHealthProfile
        ? SurvivalChatTurn(
            newClientUuid(),
            turn.question,
            trip: turn.trip,
            sentAt: turn.sentAt,
          )
        : turn.withResult();
    if (pending.id != turn.id) {
      _turnConversationIds.remove(turn.id);
      state = [
        for (final item in state)
          if (item.id == turn.id) pending else item,
      ];
    } else {
      _replace(pending);
    }
    _request(pending, allowLocal: turn.failure?.onlineAttemptUncertain != true);
  }

  Future<void> rateConversation(
    SurvivalChatTurn turn,
    AiAnswerRating rating,
  ) async {
    final account = ref.read(survivalChatAccountProvider);
    final session = _session;
    if (account == null ||
        !turn.canRateConversation ||
        turn.conversationRating == rating ||
        !state.contains(turn) ||
        !_ratingInProgress.add(turn.id)) {
      return;
    }
    try {
      await ref
          .read(survivalChatApiProvider)
          .rateConversation(turn.id, rating.wireValue, account: account);
      if (!identical(_session, session) || !state.contains(turn)) return;
      _replace(
        turn.withResult(
          answer: turn.answer,
          answeredAt: turn.answeredAt,
          canRateConversation: true,
          conversationRating: rating,
        ),
      );
    } finally {
      _ratingInProgress.remove(turn.id);
    }
  }

  List<String> _previousAnswerIds(SurvivalChatTurn pending) {
    if (!_followUpOpening.hasMatch(pending.question) &&
        !_contextualActionQuestion.hasMatch(pending.question)) {
      return const [];
    }
    final previous = state.takeWhile((turn) => turn.id != pending.id).toList();
    final ids = <String>[];
    for (final turn in previous.reversed) {
      if (turn.answer?.isConversation == true) continue;
      if (turn.failure?.assessment != null || turn.answer?.isLocal == true) {
        break;
      }
      final id = turn.answer?.id;
      if (id == null || !_onlineAnswerId.hasMatch(id)) continue;
      ids.add(id);
      if (ids.length == 3) break;
    }
    return ids;
  }

  Future<void> _request(
    SurvivalChatTurn pending, {
    bool allowLocal = true,
  }) async {
    final session = _session;
    final account = ref.read(survivalChatAccountProvider);
    bool current() =>
        identical(session, _session) &&
        account != null &&
        ref.read(survivalChatAccountProvider) == account;
    final onlineV2 = ref.read(survivalChatV2EnabledProvider);
    final localIncident =
        _incident?.requiresSafetyResponse == true && _chatSafetyContext == null;
    if (await _handleLocalSafety(
      pending,
      account,
      current,
      urgentOnly: onlineV2 && !localIncident,
    )) {
      return;
    }
    if (!current()) return;
    final api = ref.read(survivalChatApiProvider);
    final model = ref.read(survivalLocalModelProvider);
    final offlineKnowledge = ref.read(survivalOfflineKnowledgeStoreProvider);
    final connectivity = ref.read(connectivitySourceProvider);
    final incidentDenial = standaloneIncidentDenial(pending.question) != null;
    const offlineConversationFailure = SurvivalChatFailure(
      'Hãy kết nối mạng để tiếp tục trò chuyện với trợ lý.',
      retryable: true,
    );
    SurvivalChatTurn result;
    try {
      final isOnline = await connectivity.isConnected();
      if (!current()) return;
      if (!isOnline && hasOfflineDangerSigns(pending.question)) {
        if (emergencySafetyEnabled) {
          _presentEmergencyFallback(pending);
        } else {
          _replace(
            pending.withResult(
              failure: const SurvivalChatFailure(
                'Nếu có người đang gặp nguy hiểm, hãy liên hệ cấp cứu hoặc lực lượng cứu hộ tại chỗ ngay.',
                emergency: true,
              ),
            ),
          );
        }
        return;
      }
      if (!isOnline && incidentDenial) {
        _replace(pending.withResult(failure: offlineConversationFailure));
        return;
      }
      final checkpointQuestion = savedCheckpointQuestionV1.hasMatch(
        pending.question,
      );
      final namesSavedPackage = RegExp(
        r'gói (?:đã lưu|ngoại tuyến)',
        caseSensitive: false,
      ).hasMatch(pending.question);
      final trip =
          pending.trip ??
          ((!isOnline ||
                      (checkpointQuestion &&
                          (!onlineV2 || namesSavedPackage))) &&
                  allowLocal &&
                  !_offlineAccessDenied
              ? await ref.read(resolveSurvivalTripProvider)(
                  account!,
                  online: isOnline,
                )
              : null);
      if (!current()) return;
      final hasOfflineKnowledge = isOnline
          ? offlineKnowledge.hasLoadedPack
          : await offlineKnowledge.hasPack();
      if (!current()) return;
      final hasOfflineSmallTalk =
          !isOnline &&
          offlineSmallTalkReply(
                pending.question,
                hasOfflineKnowledge: hasOfflineKnowledge,
              ) !=
              null;
      final hasOfflineRealtime =
          !isOnline && asksAboutOfflineRealtime(pending.question);
      final connected =
          isOnline ||
          (!model.enabled &&
              !hasOfflineKnowledge &&
              trip == null &&
              !hasOfflineSmallTalk &&
              !hasOfflineRealtime);
      if (!current()) return;
      SurvivalChatResult reply;
      var canRateConversation = false;
      final hasSnapshotQuestion = trip != null && checkpointQuestion;
      if (hasSnapshotQuestion &&
          (!isOnline || !onlineV2 || namesSavedPackage) &&
          (namesSavedPackage || pending.trip == null) &&
          allowLocal &&
          !_offlineAccessDenied) {
        if (onlineV2 && await _handleLocalSafety(pending, account, current)) {
          return;
        }
        if (!current()) return;
        reply = await _localReply(model, pending.question, trip: trip);
      } else if (!connected) {
        if (onlineV2 && await _handleLocalSafety(pending, account, current)) {
          return;
        }
        if (!current()) return;
        if (_offlineAccessDenied) {
          throw ApiException(
            '',
            statusCode: 403,
            kind: ApiExceptionKind.response,
          );
        }
        if (!allowLocal) {
          throw ApiException('', kind: ApiExceptionKind.timeout);
        }
        if ((!model.supported &&
                !hasOfflineKnowledge &&
                trip == null &&
                !hasOfflineSmallTalk &&
                !hasOfflineRealtime) ||
            _singleLetter.hasMatch(pending.question.trim())) {
          _replace(
            pending.withResult(
              failure: SurvivalChatFailure(
                'Thiết bị này cần kết nối mạng để dùng trợ lý.',
                retryable: true,
                showSafetyFallback: emergencySafetyEnabled,
              ),
            ),
          );
          return;
        }
        reply = await _localReply(
          model,
          pending.question,
          trip: trip,
          hasOfflineKnowledge: hasOfflineKnowledge,
        );
      } else {
        try {
          if (onlineV2) {
            final cancellation = CancelToken();
            _onlineCancellation = cancellation;
            final conversation = await api
                .askChat(
                  pending.question,
                  pending.id,
                  account: account,
                  emergencyContext: _chatSafetyContext,
                  conversationId: _turnConversationIds.putIfAbsent(
                    pending.id,
                    () => _conversationId,
                  ),
                  cancelToken: cancellation,
                  healthProfileAccount: pending.useHealthProfile
                      ? account
                      : null,
                )
                .whenComplete(() {
                  if (identical(_onlineCancellation, cancellation)) {
                    _onlineCancellation = null;
                  }
                });
            if (current()) {
              _turnConversationIds.remove(pending.id);
              final id = conversation.conversationId;
              if (id != null && _onlineAnswerId.hasMatch(id)) {
                _conversationId ??= id;
                final result = conversation.result;
                canRateConversation =
                    result is SurvivalChatAnswer && result.isConversation;
              }
              _chatSafetyContext = conversation.emergencyContext;
              if (conversation.result is! SurvivalChatSafety) {
                _incident = null;
                _emergencyContext = null;
                _previousIncidentQuestion = null;
              }
            }
            reply = conversation.result;
          } else {
            reply = await api.ask(
              pending.question,
              pending.id,
              previousAnswerIds: _previousAnswerIds(pending),
            );
          }
          if (current()) _offlineAccessDenied = false;
        } on ApiException catch (error) {
          if (current() &&
              (error.statusCode == 401 || error.statusCode == 403)) {
            _offlineAccessDenied = true;
          }
          if (onlineV2 &&
              current() &&
              error.connectionNotEstablished &&
              await _handleLocalSafety(pending, account, current)) {
            return;
          }
          if (current() && error.connectionNotEstablished && incidentDenial) {
            _replace(pending.withResult(failure: offlineConversationFailure));
            return;
          }
          final errorData = error.errorData;
          final isRetrievalUnavailable =
              errorData is Map && errorData['code'] == 'RETRIEVAL_UNAVAILABLE';
          final fallbackOfflineKnowledge =
              hasOfflineKnowledge || await offlineKnowledge.hasPack();
          final fallbackOfflineSmallTalk =
              offlineSmallTalkReply(
                pending.question,
                hasOfflineKnowledge: fallbackOfflineKnowledge,
              ) !=
              null;
          final fallbackTrip =
              trip ??
              (allowLocal &&
                      !_offlineAccessDenied &&
                      current() &&
                      error.connectionNotEstablished
                  ? await ref.read(resolveSurvivalTripProvider)(
                      account!,
                      online: false,
                    )
                  : null);
          final canUseOfflineKnowledgeFallback =
              fallbackOfflineKnowledge &&
              (error.connectionNotEstablished || isRetrievalUnavailable);
          final canUseLocalFallback =
              canUseOfflineKnowledgeFallback ||
              ((model.supported ||
                      fallbackTrip != null ||
                      fallbackOfflineSmallTalk ||
                      asksAboutOfflineRealtime(pending.question)) &&
                  error.connectionNotEstablished);
          if (!allowLocal ||
              _offlineAccessDenied ||
              !canUseLocalFallback ||
              !current()) {
            rethrow;
          }
          reply = await _localReply(
            model,
            pending.question,
            trip: fallbackTrip,
            hasOfflineKnowledge: fallbackOfflineKnowledge,
            isOffline: error.connectionNotEstablished,
          );
          if (isRetrievalUnavailable && reply is SurvivalChatUnavailable) {
            rethrow;
          }
        }
      }
      if (!current() || !state.contains(pending)) return;
      if (reply case SurvivalChatSafety(:final assessment)) {
        _incident = assessment;
      }
      if (reply case SurvivalChatAnswer(
        :final text,
      ) when emergencySafetyEnabled && blocksEmergencyConflictingOutput(text)) {
        reply = const SurvivalChatUnavailable(refused: true);
      }
      result = switch (reply) {
        SurvivalChatSafety(:final assessment) => _safetyTurn(
          pending,
          assessment,
        ),
        SurvivalChatAnswer() => pending.withResult(
          answer: reply,
          answeredAt: DateTime.now(),
          canRateConversation: canRateConversation,
        ),
        SurvivalChatUnavailable() => pending.withResult(
          failure: SurvivalChatFailure(
            reply.message ??
                (reply.refused
                    ? 'Chưa thể đưa ra hướng dẫn an toàn cho câu hỏi này. Nếu có người đang gặp nguy hiểm, hãy liên hệ cấp cứu hoặc lực lượng cứu hộ tại chỗ ngay.'
                    : 'Chưa tìm thấy hướng dẫn phù hợp trong tài liệu hiện có. Bạn có thể hỏi cụ thể hơn.'),
            showSafetyFallback: emergencySafetyEnabled,
          ),
        ),
      };
    } on ApiException catch (error) {
      result = pending.withResult(
        failure: SurvivalChatFailure.fromError(error),
      );
    } on LocalModelFailure catch (error) {
      result = pending.withResult(
        failure: SurvivalChatFailure(
          error == LocalModelFailure.unavailable
              ? 'Hãy kết nối mạng hoặc tải trợ lý để hỏi khi mất mạng.'
              : 'Trợ lý trên thiết bị tạm thời gián đoạn. Bạn có thể thử lại.',
          retryable: true,
          showSafetyFallback: emergencySafetyEnabled,
        ),
      );
    } catch (_) {
      result = pending.withResult(failure: SurvivalChatFailure.uncertain);
    }
    if (current() && state.contains(pending)) {
      if (result.failure?.assessment
          case final EmergencyAssessment assessment) {
        _presentSafetyTurn(pending, assessment);
      } else {
        _replace(result);
      }
    }
  }

  void _presentEmergencyFallback(SurvivalChatTurn pending) {
    final escalated = reportedEmergencyAssessment(
      severity: EmergencySeverity.emergency,
      completeness: AssessmentCompleteness.sufficient,
      policyVersion: baselinePolicyVersion,
      protocolId: baselineProtocolId,
      protocolVersion: 1,
    );
    _incident = escalated;
    _presentSafetyTurn(pending, escalated);
  }

  Future<bool> _handleLocalSafety(
    SurvivalChatTurn pending,
    String? account,
    bool Function() current, {
    bool urgentOnly = false,
  }) async {
    final disposition = baselineDisposition(pending.question);
    if (disposition == BaselineDisposition.incidentReport) {
      _presentSafetyTurn(
        pending,
        reportedEmergencyAssessment(
          severity: EmergencySeverity.emergency,
          completeness: AssessmentCompleteness.incomplete,
          policyVersion: baselinePolicyVersion,
          clarificationId: incidentReportClarificationId,
        ),
      );
      return true;
    }
    final fullSafetyEnabled = emergencySafetyEnabled;
    if (fullSafetyEnabled) {
      var assessment = assessEmergency(
        pending.question,
        previous: urgentOnly ? null : _incident,
      );
      if (assessment.severity == EmergencySeverity.warning &&
          assessment.affectedPerson == AffectedPerson.self &&
          account != null &&
          emergencyPersonalRiskRules.isNotEmpty) {
        final source = ref.read(emergencyHealthSourceProvider);
        if (source != null) {
          assessment = await personalizeEmergencyAssessment(
            assessment,
            pending.question,
            account,
            source,
          );
          if (!current() || !state.contains(pending)) return true;
        }
      }
      if (urgentOnly && !assessment.requiresUrgentSafetyResponse) return false;
      if (assessment.requiresUrgentSafetyResponse) {
        _incident = assessment;
        if (urgentOnly) _chatSafetyContext = null;
        _presentSafetyTurn(pending, assessment);
        return true;
      }
      if (_legacyEmergency.hasMatch(pending.question)) {
        _presentEmergencyFallback(pending);
        return true;
      }
      // Keep a reported fall and its unresolved follow-ups on the safety
      // card. An ordinary isolated symptom still uses the conversation flow.
      if (assessment.severity == EmergencySeverity.warning &&
          !hasOfflineDangerSigns(pending.question) &&
          (_incident?.requiresSafetyResponse == true ||
              _fallReport.hasMatch(
                normalizeVietnameseText(pending.question),
              ))) {
        _incident = assessment;
        _presentSafetyTurn(pending, assessment);
        return true;
      }
      _incident = null;
      _emergencyContext = null;
      _previousIncidentQuestion = null;
    } else {
      final approvedEmergency =
          disposition == BaselineDisposition.emergency &&
          approvedBaselineCopy('vi') != null;
      final legacyEmergency = _legacyEmergency.hasMatch(pending.question);
      if (urgentOnly && !approvedEmergency && !legacyEmergency) {
        return false;
      }
      if (disposition != null ||
          legacyEmergency ||
          _incident?.requiresSafetyResponse == true) {
        if (approvedEmergency) {
          _presentEmergencyFallback(pending);
        } else {
          _replace(
            pending.withResult(
              failure: SurvivalChatFailure(
                legacyEmergency
                    ? 'Nếu có người đang gặp nguy hiểm, hãy liên hệ cấp cứu hoặc lực lượng cứu hộ tại chỗ ngay.'
                    : 'Chưa thể đưa ra hướng dẫn an toàn cho câu hỏi này.',
                emergency: legacyEmergency,
              ),
            ),
          );
        }
        return true;
      }
    }
    return false;
  }

  SurvivalChatTurn _safetyTurn(
    SurvivalChatTurn turn,
    EmergencyAssessment assessment,
  ) => turn.withResult(
    answeredAt: DateTime.now(),
    failure: SurvivalChatFailure(
      '',
      assessment: assessment,
      emergency: assessment.severity == EmergencySeverity.emergency,
    ),
  );

  void _presentSafetyTurn(
    SurvivalChatTurn turn,
    EmergencyAssessment assessment,
  ) {
    final incidentReport =
        assessment.clarificationId == incidentReportClarificationId;
    final previousQuestion = incidentReport ? null : _previousIncidentQuestion;
    if (incidentReport) {
      _chatSafetyContext = null;
      _emergencyContext = null;
    }
    // Keep the symptom report through short clarification replies such as
    // "Không" / "vừa mới", so server reassessment receives the actual incident.
    if (previousQuestion == null ||
        assessEmergency(turn.question).matchedSignalIds.isNotEmpty) {
      _previousIncidentQuestion = turn.question;
    }
    _guidanceCancellation?.cancel();
    final shouldLoadGuidance =
        assessment.severity == EmergencySeverity.emergency;
    final loadWarning =
        assessment.severity == EmergencySeverity.warning &&
        !const {
          'đang xảy ra',
          'không',
        }.contains(turn.question.trim().toLowerCase());
    final safety = _safetyTurn(turn, assessment);
    final shown = safety.withResult(
      failure: safety.failure,
      answeredAt: DateTime.now(),
      emergencyGuidancePending: shouldLoadGuidance || loadWarning,
    );
    _replace(shown);
    if (shouldLoadGuidance) {
      _loadEmergencyGuidance(shown, previousQuestion);
    } else if (loadWarning) {
      _loadOfflineWarningGuidance(shown, previousQuestion);
    }
  }

  Future<void> _loadOfflineWarningGuidance(
    SurvivalChatTurn shown,
    String? previousQuestion,
  ) async {
    final session = _session;
    final account = ref.read(survivalChatAccountProvider);
    bool current() =>
        identical(session, _session) &&
        account != null &&
        ref.read(survivalChatAccountProvider) == account &&
        state.isNotEmpty &&
        state.last.id == shown.id;
    SurvivalChatAnswer? guidance;
    try {
      final connected = await ref
          .read(connectivitySourceProvider)
          .isConnected()
          .timeout(const Duration(seconds: 2));
      if (connected || !current() || _offlineAccessDenied) return;
      final offlineKnowledge = ref.read(survivalOfflineKnowledgeStoreProvider);
      if (!await offlineKnowledge.hasPack() || !current()) return;
      final matched = await offlineKnowledge.search(
        _offlineIncidentQuery(shown, previousQuestion),
      );
      if (!current() ||
          matched == null ||
          matched.sources.isEmpty ||
          _blocksOfflineGuidance(matched.answerText)) {
        return;
      }
      guidance = SurvivalChatAnswer.local(
        matched.answerText,
        sources: matched.sources,
        modelId: 'ctms-offline-knowledge-v1',
        modelVersion: matched.packVersion,
        localTrace: SurvivalLocalTrace.offlineKnowledgePack(
          DateTime.now().toUtc(),
          offlineKnowledgeRuntimeConfigV1,
        ),
      );
    } catch (_) {
      // Best-effort offline document reference; never block triage actions.
    } finally {
      if (current()) {
        _replace(
          shown.withResult(
            failure: shown.failure,
            answeredAt: shown.answeredAt,
            emergencyGuidance: guidance,
          ),
        );
      }
    }
  }

  String _offlineIncidentQuery(SurvivalChatTurn turn, String? previous) {
    // Only a timing/confirmation reply needs the previous incident. A new
    // question without matching evidence must never inherit unrelated advice.
    final clarification = turn.failure?.assessment?.reasonCodes.contains(
      'CLARIFICATION_ANSWER_RECEIVED',
    );
    if (previous != null &&
        clarification == true &&
        !isOfflineSurvivalDomainQuery(turn.question)) {
      return previous;
    }
    return turn.question;
  }

  Future<void> _loadEmergencyGuidance(
    SurvivalChatTurn shown,
    String? previousQuestion,
  ) async {
    final incidentReport =
        shown.failure?.assessment?.clarificationId ==
        incidentReportClarificationId;
    final session = _session;
    final account = ref.read(survivalChatAccountProvider);
    final cancellation = CancelToken();
    _guidanceCancellation = cancellation;
    bool current() =>
        identical(session, _session) &&
        account != null &&
        ref.read(survivalChatAccountProvider) == account &&
        state.isNotEmpty &&
        state.last.id == shown.id &&
        !cancellation.isCancelled;
    SurvivalChatAnswer? guidance;
    String? unavailableMessage;
    try {
      final connected = await ref
          .read(connectivitySourceProvider)
          .isConnected()
          .timeout(const Duration(seconds: 2));
      if (!current()) return;
      if (connected) {
        final reply = await ref
            .read(survivalChatApiProvider)
            .emergencyGuidance(
              shown.question,
              newClientUuid(),
              account: account!,
              previousQuestion: previousQuestion,
              emergencyContext: _chatSafetyContext ?? _emergencyContext,
              cancelToken: cancellation,
            );
        if (!current()) return;
        _emergencyContext = reply.emergencyContext;
        if (reply.result case final SurvivalChatAnswer answer
            when !answer.isConversation &&
                !answer.isLocal &&
                answer.sources.isNotEmpty &&
                !blocksEmergencyConflictingOutput(answer.text)) {
          guidance = answer;
        } else if (reply.result case SurvivalChatUnavailable(:final refused)) {
          unavailableMessage = refused
              ? 'Chưa xác minh được hướng dẫn an toàn cho tình huống này.'
              : 'Tài liệu hiện có chưa đủ để đưa ra hướng dẫn phù hợp.';
        }
      } else if (incidentReport) {
        unavailableMessage =
            'Thiết bị đang ngoại tuyến, chưa tải được hướng dẫn.';
      } else if (!_offlineAccessDenied) {
        final offlineKnowledge = ref.read(
          survivalOfflineKnowledgeStoreProvider,
        );
        final query = _offlineIncidentQuery(shown, previousQuestion);
        final matched = await offlineKnowledge.search(query);
        if (!current()) return;
        if (matched != null &&
            matched.sources.isNotEmpty &&
            !_blocksOfflineGuidance(matched.answerText)) {
          guidance = SurvivalChatAnswer.local(
            matched.answerText,
            sources: matched.sources,
            modelId: 'ctms-offline-knowledge-v1',
            modelVersion: matched.packVersion,
            localTrace: SurvivalLocalTrace.offlineKnowledgePack(
              DateTime.now().toUtc(),
              offlineKnowledgeRuntimeConfigV1,
            ),
          );
        } else {
          unavailableMessage =
              'Thiết bị đang ngoại tuyến, chưa tải được hướng dẫn.';
        }
      }
    } on ApiException catch (error) {
      final data = error.errorData;
      final code = data is Map ? data['code'] : null;
      if (!incidentReport &&
          !_offlineAccessDenied &&
          (error.connectionNotEstablished || code == 'RETRIEVAL_UNAVAILABLE')) {
        final offlineKnowledge = ref.read(
          survivalOfflineKnowledgeStoreProvider,
        );
        final query = _offlineIncidentQuery(shown, previousQuestion);
        final matched = await offlineKnowledge.search(query);
        if (!current()) return;
        if (matched != null &&
            matched.sources.isNotEmpty &&
            !_blocksOfflineGuidance(matched.answerText)) {
          guidance = SurvivalChatAnswer.local(
            matched.answerText,
            sources: matched.sources,
            modelId: 'ctms-offline-knowledge-v1',
            modelVersion: matched.packVersion,
            localTrace: SurvivalLocalTrace.offlineKnowledgePack(
              DateTime.now().toUtc(),
              offlineKnowledgeRuntimeConfigV1,
            ),
          );
        }
      }
      if (guidance == null) {
        unavailableMessage =
            error.kind == ApiExceptionKind.timeout || code == 'AI_TIMEOUT'
            ? 'Phần hướng dẫn phản hồi quá lâu.'
            : code == 'AI_PROVIDER_RATE_LIMITED'
            ? 'Trợ lý đang bận, chưa tải được hướng dẫn.'
            : 'Dịch vụ hướng dẫn đang gián đoạn.';
      }
    } catch (_) {
      // Escalation stays visible. Never generate an ungrounded local emergency answer.
    } finally {
      if (identical(_guidanceCancellation, cancellation)) {
        _guidanceCancellation = null;
      }
      if (current()) {
        _replace(
          shown.withResult(
            failure: shown.failure,
            answeredAt: shown.answeredAt,
            emergencyGuidance: guidance,
            emergencyGuidanceUnavailable: guidance == null,
            emergencyGuidanceMessage: unavailableMessage,
          ),
        );
      }
    }
  }

  bool _blocksOfflineGuidance(String text) =>
      blocksOfflineFirstAidAdvice(text) ||
      blocksEmergencyConflictingOutput(text);

  Future<SurvivalChatResult> _localReply(
    SurvivalLocalModel model,
    String question, {
    OfflineTripSelection? trip,
    bool hasOfflineKnowledge = false,
    bool isOffline = true,
  }) async {
    if (isOffline) {
      final text = normalizeVietnameseText(question);
      final recent = RegExp(
        r'\b(hom nay|hom qua|tuan nay|thang nay|gan day|moi nhat|tin moi|hien tai|today|yesterday|latest|recent)\b',
      ).hasMatch(text);
      final publicNews = RegExp(
        r'\b(tin|ban tin|su kien|sat lo|lu quet|lu lut|dong cua|dong duong|chay rung|dong dat|ti so|bau cu|gia vang|news|headlines|landslide|flooding|wildfire|election)\b',
      ).hasMatch(text);
      final tripOrGuidance = RegExp(
        r'\b(chuyen (nay|cua)|tuyen (nay|cua)|so cuu|ung pho|phong tranh|lam sao|neu gap|this trip|my route|first aid|how to)\b',
      ).hasMatch(text);
      if (recent && publicNews && !tripOrGuidance) {
        return const SurvivalChatUnavailable(
          refused: false,
          message: 'Hãy kết nối mạng để tra cứu thông tin mới trên web.',
        );
      }
    }
    OfflineTrip? snapshot;
    if (trip != null) {
      final provider = survivalChatSnapshotProvider(trip);
      if (savedCheckpointQuestionV1.hasMatch(question)) {
        ref.invalidate(offlineTripProvider(trip));
      }
      try {
        snapshot = await ref.read(provider);
      } catch (_) {
        snapshot = null;
      }
    }
    if (trip != null && savedCheckpointQuestionV1.hasMatch(question)) {
      if (snapshot == null ||
          ref.read(survivalChatAccountProvider) != trip.accountId) {
        return const SurvivalChatUnavailable(refused: true);
      }
      final count = snapshot.itinerary.length;
      return SurvivalChatAnswer.local(
        'Trong gói đã lưu có $count điểm dừng.',
        snapshotVersion: trip.version,
        packageId: snapshot.packageId,
        localTrace: SurvivalLocalTrace.savedCheckpointCount(
          DateTime.now().toUtc(),
        ),
      );
    }

    if (_offlinePromptOverride.hasMatch(question)) {
      return const SurvivalChatUnavailable(refused: true);
    }

    final smallTalk = offlineSmallTalkReply(
      question,
      hasOfflineKnowledge: hasOfflineKnowledge,
    );
    if (smallTalk != null) {
      return SurvivalChatAnswer.conversation(smallTalk);
    }

    final currentAccount = ref.read(survivalChatAccountProvider);
    if (isOffline &&
        currentAccount != null &&
        asksAboutOfflineRealtime(question)) {
      final offlineRealtime = await ref.read(offlineRealtimeAnswerProvider)(
        accountId: currentAccount,
        question: question,
        tripSelection: trip,
        trip: snapshot,
      );
      if (offlineRealtime != null) {
        return offlineRealtime;
      }
    }

    final tripGuides =
        snapshot != null &&
            ref.read(survivalChatAccountProvider) == trip?.accountId
        ? snapshot.guides
        : const <OfflineGuide>[];
    final handbook = isOffline && hasOfflineKnowledge
        ? offlineCampingGuide(question)
        : null;
    if (hasOfflineKnowledge || tripGuides.isNotEmpty) {
      final offlineKnowledge = ref.read(survivalOfflineKnowledgeStoreProvider);
      final matched = await offlineKnowledge.search(
        question,
        tripGuides: tripGuides,
      );
      if (matched != null &&
          (handbook == null ||
              matched.sources.isEmpty ||
              coversGearQuestion(question, matched.answerText))) {
        if (blocksOfflineFirstAidAdvice(matched.answerText) ||
            (emergencySafetyEnabled &&
                blocksEmergencyConflictingOutput(matched.answerText))) {
          return const SurvivalChatUnavailable(refused: true);
        }
        return SurvivalChatAnswer.local(
          matched.answerText,
          sources: matched.sources,
          modelId: 'ctms-offline-knowledge-v1',
          modelVersion: matched.packVersion,
          localTrace: SurvivalLocalTrace.offlineKnowledgePack(
            DateTime.now().toUtc(),
            offlineKnowledgeRuntimeConfigV1,
          ),
        );
      }
    }

    if (handbook != null &&
        allowsLocalModelAnswerV1(handbook) &&
        !blocksEmergencyConflictingOutput(handbook)) {
      return SurvivalChatAnswer.local(
        handbook,
        modelId: campingHandbookId,
        modelVersion: campingHandbookVersion,
        localTrace: SurvivalLocalTrace.pretrained(
          DateTime.now().toUtc(),
          campingHandbookRuntime,
        ),
      );
    }
    final missingSubject = missingOfflineSubject(question);
    if (missingSubject != null) {
      return SurvivalChatUnavailable(
        refused: false,
        message: hasOfflineKnowledge
            ? 'Tài liệu đã lưu chưa có hướng dẫn phù hợp về $missingSubject. Khi có mạng, bạn có thể cập nhật tài liệu sinh tồn hoặc hỏi lại trực tuyến.'
            : 'Chưa có hướng dẫn về $missingSubject trên máy. Khi có mạng, hãy tải tài liệu sinh tồn trong Trợ lý AI.',
      );
    }
    if (!isOfflineSurvivalDomainQuery(question) &&
        !allowsLocalModelTextV1(question) &&
        !RegExp(
          r'kê đơn|liều (?:dùng|thuốc)|\d+\s*(?:mg|mcg|µg|ml|viên)\b|chẩn đoán|tiêm|khâu|nắn khớp|gây nôn',
          caseSensitive: false,
        ).hasMatch(question)) {
      return const SurvivalChatUnavailable(
        refused: false,
        message:
            'Chế độ ngoại tuyến chỉ hỗ trợ các câu hỏi liên quan đến trekking, chuẩn bị đồ đi rừng, sinh tồn và sơ cứu. Bạn hãy hỏi chủ đề liên quan đến trekking nhé.',
      );
    }
    if (!allowsLocalModelTextV1(question)) {
      return SurvivalChatUnavailable(refused: !hasOfflineKnowledge);
    }
    if (!model.supported) {
      return SurvivalChatUnavailable(refused: !hasOfflineKnowledge);
    }
    final reply = await model.generate(question);
    final text = reply.text;
    if (!allowsLocalModelAnswerV1(text) ||
        (emergencySafetyEnabled && blocksEmergencyConflictingOutput(text))) {
      return const SurvivalChatUnavailable(refused: true);
    }
    return SurvivalChatAnswer.local(
      text,
      modelId: reply.modelId,
      modelVersion: reply.modelVersion,
      localTrace: SurvivalLocalTrace.pretrained(
        reply.observedAt,
        reply.runtimeConfigVersion,
      ),
    );
  }

  void _replace(SurvivalChatTurn turn) {
    state = [
      for (final item in state)
        if (item.id == turn.id) turn else item,
    ];
  }
}

final survivalChatControllerProvider =
    NotifierProvider<SurvivalChatController, List<SurvivalChatTurn>>(
      SurvivalChatController.new,
    );
