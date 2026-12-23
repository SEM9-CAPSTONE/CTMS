import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/api/api_client.dart';
import '../../../core/theme/app_spacing.dart';
import '../../../core/theme/app_typography.dart';
import '../../../core/widgets/ctms_scaffold.dart';
import '../../gps_tracking/application/gps_location_source.dart';
import '../../gps_tracking/application/gps_tracking_controller.dart';
import '../../gps_tracking/domain/gps_tracking_models.dart';
import '../../offline_packages/application/offline_trip_providers.dart';
import '../../sync/application/connectivity_source.dart';
import '../application/survival_chat_controller.dart';
import '../data/emergency_baseline.dart';
import '../data/emergency_safety_engine.dart';
import '../data/health_profile_consent.dart';
import '../data/survival_chat_api.dart';
import '../data/survival_local_model.dart';
import '../data/survival_offline_knowledge.dart';
import 'widgets/ai_answer_feedback_actions.dart';
import 'widgets/survival_chat_input.dart';
import 'widgets/survival_emergency_contacts.dart';
import 'widgets/survival_emergency_action.dart';
import 'widgets/survival_safety_card.dart';

class _ChatMessage {
  const _ChatMessage({
    required this.text,
    required this.isUser,
    this.sourceLabel,
    this.time,
  });

  final String text;
  final bool isUser;
  final String? sourceLabel;
  final DateTime? time;
}

class CamperAiAssistantScreen extends ConsumerStatefulWidget {
  const CamperAiAssistantScreen({
    super.key,
    this.trip,
    this.tripsRoutePath = '/camper/trips',
  });

  final OfflineTripSelection? trip;
  final String tripsRoutePath;

  @override
  ConsumerState<CamperAiAssistantScreen> createState() =>
      _CamperAiAssistantScreenState();
}

class _CamperAiAssistantScreenState
    extends ConsumerState<CamperAiAssistantScreen> {
  final _inputController = TextEditingController();
  final _scrollController = ScrollController();

  String? _inputError;
  String? _modelError;
  int? _downloadBytes;
  bool _syncingKnowledge = false;
  bool _autoSyncAttempted = false;
  bool _consentSaving = false;
  bool _healthProfileRevokedLocally = false;
  bool _openingSos = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _maybeAutoSyncKnowledge());
  }

  Future<void> _maybeAutoSyncKnowledge() async {
    if (!mounted || _autoSyncAttempted || _syncingKnowledge) return;
    // Skip unsolicited background network calls inside Flutter widget tests.
    if (WidgetsBinding.instance.runtimeType != WidgetsFlutterBinding) return;
    final account = ref.read(survivalChatAccountProvider);
    if (account == null) return;
    _autoSyncAttempted = true;
    try {
      if (!await ref.read(connectivitySourceProvider).isConnected()) return;
      await ref
          .read(survivalOfflineKnowledgeStoreProvider)
          .syncFromApi(ref.read(survivalChatApiProvider), account: account);
      if (mounted) ref.invalidate(survivalOfflineKnowledgeMetaProvider);
    } catch (_) {
      // Silent background sync; user can still trigger manually from the AppBar.
    }
  }

  Future<void> _openSos(OfflineTripSelection? trip) async {
    if (_openingSos) return;
    setState(() => _openingSos = true);
    try {
      await openSurvivalSosFlow(context, ref, trip: trip);
    } finally {
      if (mounted) setState(() => _openingSos = false);
    }
  }

  bool get _useHealthProfile {
    if (!ref.read(survivalChatV2EnabledProvider)) return false;
    final account = ref.read(survivalChatAccountProvider);
    return account != null &&
        !_healthProfileRevokedLocally &&
        ref.read(healthProfileConsentProvider(account)).valueOrNull?.granted ==
            true;
  }

  Future<void> _showCurrentLocation() async {
    final gps = ref.read(gpsLocationSourceProvider);
    final account = ref.read(survivalChatAccountProvider);
    GpsSample? fix;
    var current = false;
    try {
      var permission = await gps.checkPermission();
      if (permission == GpsPermissionState.denied) {
        permission = await gps.requestPermission();
      }
      if (permission == GpsPermissionState.granted) {
        try {
          fix = await gps.currentSample(timeLimit: const Duration(seconds: 8));
          current =
              DateTime.now().difference(fix.capturedAt).abs() <=
              const Duration(seconds: 30);
        } catch (_) {
          fix = await GeolocatorLocationSource.lastKnownSample();
        }
      }
    } catch (_) {
      // Location is optional and does not block guidance or SOS.
    }
    if (!mounted ||
        account == null ||
        ref.read(survivalChatAccountProvider) != account) {
      return;
    }

    final sample = fix;
    final available =
        sample != null &&
        sample.latitude.isFinite &&
        sample.latitude.abs() <= 90 &&
        sample.longitude.isFinite &&
        sample.longitude.abs() <= 180;
    final time = available
        ? DateFormat('HH:mm · dd/MM/yyyy').format(sample.capturedAt.toLocal())
        : null;
    final accuracy = available ? sample.accuracyMeters : null;
    final message = available
        ? [
            'Vĩ độ ${sample.latitude.toStringAsFixed(5)}',
            'Kinh độ ${sample.longitude.toStringAsFixed(5)}',
            'Ghi nhận lúc $time',
            if (accuracy != null && accuracy.isFinite && accuracy >= 0)
              'Độ chính xác khoảng ${accuracy.toStringAsFixed(0)} m',
          ].join('\n')
        : 'Không lấy được vị trí. Bạn có thể kiểm tra quyền vị trí.';
    await showDialog<void>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(
          available && !current
              ? 'Vị trí ghi nhận gần nhất'
              : 'Vị trí hiện tại',
        ),
        content: SelectableText(message),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(),
            child: const Text('Đóng'),
          ),
        ],
      ),
    );
  }

  Future<void> _syncOfflineKnowledge(String account) async {
    if (_syncingKnowledge) return;
    setState(() => _syncingKnowledge = true);
    try {
      if (!await ref.read(connectivitySourceProvider).isConnected()) {
        if (mounted) {
          ScaffoldMessenger.maybeOf(context)?.showSnackBar(
            const SnackBar(
              content: Text(
                'Hãy kết nối mạng để tải tài liệu sinh tồn ngoại tuyến.',
              ),
            ),
          );
        }
        return;
      }
      final pack = await ref
          .read(survivalOfflineKnowledgeStoreProvider)
          .syncFromApi(ref.read(survivalChatApiProvider), account: account);
      if (!mounted) return;
      ref.invalidate(survivalOfflineKnowledgeMetaProvider);
      ScaffoldMessenger.maybeOf(context)?.showSnackBar(
        SnackBar(
          content: Text(
            pack.chunkCount == 0
                ? 'Hệ thống chưa có tài liệu sinh tồn nào được xuất bản.'
                : 'Đã lưu ${pack.documentCount} tài liệu (${pack.chunkCount} mục) để hỏi khi mất mạng.',
          ),
        ),
      );
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.maybeOf(context)?.showSnackBar(
          const SnackBar(
            content: Text(
              'Chưa tải được tài liệu ngoại tuyến. Bạn có thể thử lại.',
            ),
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _syncingKnowledge = false);
    }
  }

  Future<void> _downloadModel(SurvivalLocalModel model) async {
    if (_downloadBytes != null) return;
    setState(() {
      _downloadBytes = 0;
      _modelError = null;
    });
    try {
      if (!await ref.read(connectivitySourceProvider).isConnected()) {
        if (mounted) {
          setState(() => _modelError = 'Hãy kết nối mạng để tải trợ lý.');
        }
        return;
      }
      final account = ref.read(survivalChatAccountProvider);
      if (account != null) {
        try {
          await ref
              .read(survivalOfflineKnowledgeStoreProvider)
              .syncFromApi(ref.read(survivalChatApiProvider), account: account);
          if (mounted) ref.invalidate(survivalOfflineKnowledgeMetaProvider);
        } catch (_) {}
      }
      await model.download((bytes) {
        final previous = _downloadBytes;
        if (mounted && previous != null && bytes - previous >= 1024 * 1024) {
          setState(() => _downloadBytes = bytes);
        }
      });
      if (mounted) ref.invalidate(survivalLocalModelReadyProvider);
    } on LocalModelFailure catch (error) {
      if (mounted) {
        setState(() {
          _modelError = error == LocalModelFailure.storage
              ? 'Thiết bị không đủ dung lượng để tải trợ lý.'
              : 'Chưa tải được trợ lý. Bạn có thể thử lại.';
        });
      }
    } finally {
      if (mounted) setState(() => _downloadBytes = null);
    }
  }

  @override
  void dispose() {
    _inputController.dispose();
    _scrollController.dispose();
    super.dispose();
  }

  String? _validatedQuestion(String query) {
    final question = query.trim();
    if (question.isEmpty ||
        question.length > survivalQuestionLimit ||
        question.contains('\u0000')) {
      setState(() {
        _inputError = question.isEmpty
            ? 'Hãy nhập câu hỏi.'
            : 'Nhập câu hỏi hợp lệ, tối đa 2.000 ký tự.';
      });
      return null;
    }
    return question;
  }

  Future<void> _changeHealthConsent(bool enabled) async {
    final account = ref.read(survivalChatAccountProvider);
    if (account == null || _consentSaving) return;
    final consent = ref.read(healthProfileConsentProvider(account)).valueOrNull;
    if (enabled && consent == null) return;
    if (enabled) {
      final approved = await showDialog<bool>(
        context: context,
        builder: (dialog) => AlertDialog(
          title: const Text('Cho phép sử dụng hồ sơ sức khỏe?'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  'DiTrek dùng mức đi bộ, lưu ý bệnh nền, dị ứng và ăn uống '
                  'khi liên quan để cá nhân hóa hướng dẫn.\n\n'
                  'Hồ sơ không gửi tới Gemini; tin nhắn vẫn do Gemini xử lý.\n\n'
                  'Lựa chọn được ghi nhớ. Bạn có thể tắt bất cứ lúc nào.',
                  style: TextStyle(fontSize: 14, height: 1.4),
                ),
                const SizedBox(height: 8),
                ExpansionTile(
                  tilePadding: EdgeInsets.zero,
                  childrenPadding: const EdgeInsets.only(bottom: 8),
                  expandedCrossAxisAlignment: CrossAxisAlignment.start,
                  shape: const Border(),
                  collapsedShape: const Border(),
                  title: const Text(
                    'Xem chi tiết xử lý dữ liệu',
                    style: TextStyle(
                      fontSize: 13,
                      color: AppColors.brandPrimary,
                    ),
                  ),
                  children: [
                    Text(
                      consent!.notice,
                      style: const TextStyle(fontSize: 13, height: 1.4),
                    ),
                  ],
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(dialog).pop(false),
              child: const Text('Hủy'),
            ),
            FilledButton(
              onPressed: () => Navigator.of(dialog).pop(true),
              child: const Text('Đồng ý'),
            ),
          ],
        ),
      );
      if (approved != true) return;
    }
    if (!mounted || ref.read(survivalChatAccountProvider) != account) return;
    setState(() {
      _consentSaving = true;
      if (!enabled) _healthProfileRevokedLocally = true;
    });
    if (!enabled) {
      ref
          .read(survivalChatControllerProvider.notifier)
          .cancelHealthProfileRequest();
    }
    try {
      await ref
          .read(apiClientProvider)
          .patch<Map<String, dynamic>>(
            '/ai/health-profile-consent',
            expectedUserId: account,
            data: {'granted': enabled, 'version': consent?.version ?? ''},
          );
      if (!mounted || ref.read(survivalChatAccountProvider) != account) return;
      ref.invalidate(healthProfileConsentProvider(account));
      await ref.read(healthProfileConsentProvider(account).future);
      if (!mounted || ref.read(survivalChatAccountProvider) != account) return;
      setState(() => _healthProfileRevokedLocally = false);
    } catch (_) {
      if (mounted && ref.read(survivalChatAccountProvider) == account) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              enabled
                  ? 'Chưa lưu được sự đồng ý. Vui lòng thử lại.'
                  : 'Chưa xác nhận thu hồi quyền trên hệ thống. Vui lòng thử lại; thiết bị này đã ngừng sử dụng hồ sơ.',
            ),
          ),
        );
      }
    } finally {
      if (mounted && ref.read(survivalChatAccountProvider) == account) {
        setState(() => _consentSaving = false);
      }
    }
  }

  Widget _healthProfileButton(String account) {
    final consentState = ref.watch(healthProfileConsentProvider(account));
    final consent = consentState.valueOrNull;
    final enabled = consent?.granted == true && !_healthProfileRevokedLocally;
    final needsRetry = _healthProfileRevokedLocally && consent?.granted == true;
    final loading = consentState.isLoading || _consentSaving;
    final tooltip = loading
        ? 'Đang tải quyền sử dụng hồ sơ sức khỏe'
        : consentState.hasError
        ? 'Quản lý quyền sử dụng hồ sơ sức khỏe'
        : needsRetry
        ? 'Thử lại việc thu hồi quyền sử dụng hồ sơ sức khỏe'
        : enabled
        ? 'Hồ sơ sức khỏe đang bật. Nhấn để tắt'
        : 'Hồ sơ sức khỏe đang tắt. Nhấn để bật';
    return Semantics(
      label: 'Sử dụng hồ sơ sức khỏe',
      toggled: enabled,
      child: IconButton(
        key: const ValueKey('health-profile-toggle'),
        constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
        tooltip: tooltip,
        onPressed: loading
            ? null
            : () async {
                if (consentState.hasError) {
                  final revoke = await showDialog<bool>(
                    context: context,
                    builder: (dialog) => AlertDialog(
                      title: const Text('Quyền sử dụng hồ sơ sức khỏe'),
                      content: const Text(
                        'Chưa tải được lựa chọn của bạn. Bạn có thể thử tải lại hoặc thu hồi quyền.',
                      ),
                      actions: [
                        TextButton(
                          onPressed: () => Navigator.of(dialog).pop(false),
                          child: const Text('Thử tải lại'),
                        ),
                        TextButton(
                          onPressed: () => Navigator.of(dialog).pop(true),
                          child: const Text('Thu hồi quyền'),
                        ),
                      ],
                    ),
                  );
                  if (!mounted ||
                      ref.read(survivalChatAccountProvider) != account) {
                    return;
                  }
                  if (revoke == true) {
                    await _changeHealthConsent(false);
                  } else if (revoke == false) {
                    ref.invalidate(healthProfileConsentProvider(account));
                  }
                  return;
                }
                await _changeHealthConsent(needsRetry ? false : !enabled);
              },
        icon: loading
            ? const SizedBox(
                width: 18,
                height: 18,
                child: CircularProgressIndicator(strokeWidth: 2),
              )
            : DecoratedBox(
                decoration: BoxDecoration(
                  color: enabled ? AppColors.brandLight : Colors.transparent,
                  shape: BoxShape.circle,
                ),
                child: Padding(
                  padding: const EdgeInsets.all(AppSpacing.xs),
                  child: Icon(
                    enabled
                        ? Icons.verified_user_rounded
                        : Icons.health_and_safety_outlined,
                    size: 20,
                    color: enabled
                        ? AppColors.brandPrimary
                        : AppColors.textMuted,
                  ),
                ),
              ),
      ),
    );
  }

  void _sendMessage(String query, {bool clearDraft = true}) {
    final question = _validatedQuestion(query);
    if (question == null) return;
    final account = ref.read(survivalChatAccountProvider);
    final trip = widget.trip;
    if (ref
        .read(survivalChatControllerProvider.notifier)
        .send(
          question,
          trip: trip?.accountId == account ? trip : null,
          useHealthProfile: _useHealthProfile && !_consentSaving,
        )) {
      if (clearDraft) _inputController.clear();
      setState(() => _inputError = null);
    }
  }

  void _scrollToBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && _scrollController.hasClients) {
        _scrollController.animateTo(
          _scrollController.position.maxScrollExtent,
          duration: const Duration(milliseconds: 300),
          curve: Curves.easeOut,
        );
      }
    });
  }

  void _startNewConversation({String draft = ''}) {
    ref.read(survivalChatControllerProvider.notifier).startNewConversation();
    _inputController.value = TextEditingValue(
      text: draft,
      selection: TextSelection.collapsed(offset: draft.length),
    );
    setState(() => _inputError = null);
  }

  Widget _safetyReply(
    SurvivalChatTurn turn,
    EmergencyAssessment assessment, {
    required bool showActions,
  }) {
    void startNewChat() => _startNewConversation(draft: turn.question);
    const incidentQuestion =
        'Nếu có thể trả lời an toàn, bạn vừa gặp chuyện gì và có bị thương không?';
    final reportedIncident =
        assessment.clarificationId == incidentReportClarificationId;

    final card = SurvivalSafetyCard(
      assessment: assessment,
      trip: turn.trip,
      showActions: showActions,
      showLocation: _showCurrentLocation,
      onStartNewConversation: startNewChat,
      guidance:
          assessment.severity == EmergencySeverity.emergency &&
              (reportedIncident || showActions)
          ? Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (reportedIncident)
                  const Text(incidentQuestion, style: AppTypography.body),
                if (turn.emergencyGuidance
                    case final SurvivalChatAnswer answer) ...[
                  if (reportedIncident) const SizedBox(height: AppSpacing.sm),
                  _FormattedAssistantText(
                    text: answer.text,
                    style: AppTypography.body,
                    selectable: true,
                  ),
                  _AnswerSources(sources: answer.sources),
                ] else if (showActions && turn.emergencyGuidancePending)
                  const Text(
                    'Đang tìm hướng dẫn phù hợp trong tài liệu…',
                    style: AppTypography.caption,
                  )
                else if (showActions && turn.emergencyGuidanceUnavailable)
                  Text(
                    '${turn.emergencyGuidanceMessage ?? "Chưa tải được hướng dẫn đã kiểm chứng."} Đừng chờ trợ lý; hãy gọi trợ giúp ngay.',
                    style: AppTypography.body,
                  ),
              ],
            )
          : null,
    );
    if (assessment.severity != EmergencySeverity.warning) return card;

    final field = switch (assessment.clarificationId) {
      incidentReportClarificationId => incidentQuestion,
      'incident_timing' =>
        'Bạn đang gặp triệu chứng này, hay chỉ hỏi để chuẩn bị?',
      'incident_details' =>
        'Triệu chứng có đang nặng hơn hoặc có thêm dấu hiệu khác không?',
      'incident_onset' => 'Triệu chứng bắt đầu từ khi nào?',
      'incident_onset_recorded' =>
        'Mình đã ghi nhận thời điểm bắt đầu. Bạn muốn hỏi thêm điều gì về tình trạng này?',
      'incident_new_signs' =>
        'Bạn có thể mô tả dấu hiệu mới hoặc điều gì đang nặng hơn không?',
      _ => null,
    };
    if (field == null) return card;
    final hasProtocol =
        approvedEmergencyProtocol(assessment.protocolId) != null;

    final clarification = Semantics(
      liveRegion: showActions,
      child: Padding(
        padding: const EdgeInsets.only(bottom: AppSpacing.sm),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (turn.emergencyGuidance case final SurvivalChatAnswer answer)
              _ChatBubble(
                sources: answer.sources.isNotEmpty ? answer.sources : null,
                message: _ChatMessage(
                  text: answer.text,
                  isUser: false,
                  time: turn.answeredAt,
                  sourceLabel: 'Tài liệu ngoại tuyến',
                ),
              )
            else
              _ChatBubble(
                message: _ChatMessage(
                  text: field,
                  isUser: false,
                  time: turn.answeredAt,
                ),
              ),
            if (showActions)
              Wrap(
                spacing: AppSpacing.sm,
                children: [
                  if (assessment.clarificationId ==
                      incidentReportClarificationId) ...[
                    const SurvivalEmergencyContacts(),
                    TextButton(
                      onPressed: _showCurrentLocation,
                      child: const Text('Xem vị trí hiện tại'),
                    ),
                  ],
                  if (assessment.clarificationId == 'incident_timing') ...[
                    OutlinedButton(
                      onPressed: () =>
                          _sendMessage('Đang xảy ra', clearDraft: false),
                      child: const Text('Đang xảy ra'),
                    ),
                    TextButton(
                      onPressed: startNewChat,
                      child: const Text('Chỉ hỏi để chuẩn bị'),
                    ),
                  ],
                  if (assessment.clarificationId == 'incident_details')
                    for (final choice in ['Có', 'Không'])
                      OutlinedButton(
                        onPressed: () =>
                            _sendMessage(choice, clearDraft: false),
                        child: Text(choice),
                      ),
                ],
              ),
          ],
        ),
      ),
    );
    if (!hasProtocol) return clarification;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [card, clarification],
    );
  }

  @override
  Widget build(BuildContext context) {
    final turns = ref.watch(survivalChatControllerProvider);
    final account = ref.watch(survivalChatAccountProvider);
    final model = ref.watch(survivalLocalModelProvider);
    final modelReady =
        model.supported &&
        (ref.watch(survivalLocalModelReadyProvider).valueOrNull ?? false);
    final knowledgeMeta = ref
        .watch(survivalOfflineKnowledgeMetaProvider)
        .valueOrNull;
    final hasOfflineKnowledge =
        knowledgeMeta != null && knowledgeMeta.chunkCount > 0;
    final pending = turns.any((turn) => turn.pending);
    final emergencyActive =
        turns.isNotEmpty &&
        (turns.last.failure?.assessment?.severity ==
                EmergencySeverity.emergency ||
            turns.last.failure?.emergency == true);
    final sosTrip = turns.isNotEmpty
        ? (turns.last.trip ?? widget.trip)
        : widget.trip;
    final offlineSetup = [
      if (account != null &&
          model.supported &&
          !modelReady &&
          (!kIsWeb || !hasOfflineKnowledge))
        TextButton(
          onPressed: pending || _downloadBytes != null
              ? null
              : () => _downloadModel(model),
          child: const Text(
            kIsWeb
                ? 'Tải tài liệu sinh tồn để dùng khi mất mạng'
                : 'Tải trợ lý để dùng khi mất mạng · 491 MB',
          ),
        ),
      if (_downloadBytes case final bytes?)
        LinearProgressIndicator(
          value: kIsWeb ? null : bytes / survivalModelRelease.byteLength,
          semanticsLabel: 'Đang tải trợ lý',
        ),
      if (_modelError case final message?)
        Text(message, style: AppTypography.caption),
    ];
    ref.listen(survivalChatControllerProvider, (_, _) => _scrollToBottom());
    ref.listen(survivalChatAccountProvider, (previous, next) {
      if (previous != next) {
        _inputController.clear();
        setState(() {
          _inputError = null;
          _modelError = null;
          _autoSyncAttempted = false;
          _consentSaving = false;
          _healthProfileRevokedLocally = false;
        });
        if (next != null) _maybeAutoSyncKnowledge();
      }
    });
    return CtmsScaffold(
      title: 'Trợ lý AI',
      isConnected: null,
      actions: [
        if (account != null)
          IconButton(
            key: const ValueKey('sync-offline-knowledge-button'),
            tooltip: _syncingKnowledge
                ? 'Đang đồng bộ tài liệu ngoại tuyến'
                : hasOfflineKnowledge
                ? 'Ngoại tuyến: ${knowledgeMeta.documentCount} tài liệu (${knowledgeMeta.chunkCount} mục). Nhấn để cập nhật'
                : 'Tải tài liệu sinh tồn để hỏi khi mất mạng',
            icon: _syncingKnowledge
                ? const SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : Icon(
                    hasOfflineKnowledge
                        ? Icons.offline_pin_rounded
                        : Icons.download_for_offline_outlined,
                    color: hasOfflineKnowledge ? AppColors.brandPrimary : null,
                  ),
            onPressed: pending || _syncingKnowledge
                ? null
                : () => _syncOfflineKnowledge(account),
          ),
        SurvivalEmergencyAction(
          active: emergencyActive,
          onPressed: _openingSos ? null : () => _openSos(sosTrip),
        ),
        if (turns.isNotEmpty &&
            (emergencySafetyEnabled ||
                ref.watch(survivalChatV2EnabledProvider) ||
                turns.any((turn) => turn.failure?.assessment != null)))
          IconButton(
            tooltip: 'Bắt đầu cuộc trò chuyện mới',
            icon: const Icon(Icons.edit_square),
            onPressed: pending ? null : _startNewConversation,
          ),
      ],
      body: Column(
        children: [
          Expanded(
            child: _ChatScrollArea(
              controller: _scrollController,
              enabled: turns.isNotEmpty,
              onJump: _scrollToBottom,
              child: turns.isEmpty
                  ? CustomScrollView(
                      controller: _scrollController,
                      slivers: [
                        SliverFillRemaining(
                          hasScrollBody: false,
                          child: _ChatWelcome(offlineSetup: offlineSetup),
                        ),
                      ],
                    )
                  : ListView(
                      controller: _scrollController,
                      padding: const EdgeInsets.symmetric(
                        horizontal: AppSpacing.md,
                        vertical: AppSpacing.lg,
                      ),
                      children: [
                        ...offlineSetup,
                        for (final turn in turns)
                          Column(
                            key: PageStorageKey(turn.id),
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              _ChatBubble(
                                message: _ChatMessage(
                                  text: turn.question,
                                  isUser: true,
                                  time: turn.sentAt,
                                ),
                              ),
                              if (turn.answer case final answer?)
                                _ChatBubble(
                                  feedback: AiAnswerFeedbackActions(turn: turn),
                                  healthProfileAdvice:
                                      answer.healthProfileAdvice,
                                  sources: answer.sources.isNotEmpty
                                      ? answer.sources
                                      : null,
                                  webSources: answer.webSources,
                                  message: _ChatMessage(
                                    text: answer.text,
                                    isUser: false,
                                    time: turn.answeredAt,
                                    sourceLabel: switch (answer
                                        .snapshotVersion) {
                                      final version? =>
                                        'Gói đã lưu · Bản $version',
                                      _ =>
                                        answer.localTrace?.path ==
                                                'OFFLINE_KNOWLEDGE_PACK'
                                            ? 'Tài liệu ngoại tuyến'
                                            : answer.isLocal
                                            ? 'Gợi ý từ AI'
                                            : null,
                                    },
                                  ),
                                ),
                              if (turn.pending)
                                Semantics(
                                  liveRegion: true,
                                  child: const Padding(
                                    padding: EdgeInsets.only(
                                      bottom: AppSpacing.md,
                                    ),
                                    child: Text(
                                      'Đang suy nghĩ…',
                                      style: AppTypography.caption,
                                    ),
                                  ),
                                ),
                              if (turn.failure?.assessment
                                  case final assessment?)
                                _safetyReply(
                                  turn,
                                  assessment,
                                  showActions: turns.last.id == turn.id,
                                )
                              else if (turn.failure case final failure?)
                                Semantics(
                                  liveRegion: true,
                                  child: Padding(
                                    padding: const EdgeInsets.only(
                                      bottom: AppSpacing.md,
                                    ),
                                    child: Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.start,
                                      children: [
                                        Text(
                                          failure.message,
                                          style: AppTypography.body,
                                        ),
                                        if ((failure.showSafetyFallback
                                                ? emergencySafetyFallback()
                                                : null)
                                            case final protocol?)
                                          for (final line in [
                                            protocol.title,
                                            ...protocol.guidance,
                                            ...protocol.warnings,
                                          ])
                                            Text(
                                              line,
                                              style: AppTypography.body,
                                            ),
                                        if (failure.emergency &&
                                            GoRouter.maybeOf(context) != null)
                                          TextButton(
                                            onPressed: () => context.go(
                                              widget.tripsRoutePath,
                                            ),
                                            child: const Text(
                                              'Mở chuyến đi để gửi SOS',
                                            ),
                                          ),
                                        if (failure.emergency) ...[
                                          const SurvivalEmergencyContacts(),
                                          TextButton(
                                            onPressed: _showCurrentLocation,
                                            child: const Text(
                                              'Xem vị trí hiện tại',
                                            ),
                                          ),
                                        ],
                                        if (failure.retryable)
                                          TextButton(
                                            onPressed: pending
                                                ? null
                                                : () => ref
                                                      .read(
                                                        survivalChatControllerProvider
                                                            .notifier,
                                                      )
                                                      .retry(
                                                        turn,
                                                        allowHealthProfile:
                                                            _useHealthProfile &&
                                                            !_consentSaving,
                                                      ),
                                            child: const Text('Thử lại'),
                                          ),
                                      ],
                                    ),
                                  ),
                                ),
                            ],
                          ),
                      ],
                    ),
            ),
          ),

          Container(
            key: const ValueKey('ai-chat-composer'),
            padding: const EdgeInsets.fromLTRB(
              AppSpacing.sm,
              AppSpacing.sm,
              AppSpacing.sm,
              AppSpacing.xs,
            ),
            color: AppColors.surface,
            child: SafeArea(
              top: false,
              child: Column(
                children: [
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: [
                      Expanded(
                        child: Container(
                          decoration: BoxDecoration(
                            color: AppColors.brandBg,
                            borderRadius: BorderRadius.circular(24),
                            border: Border.all(color: AppColors.border),
                          ),
                          child: Material(
                            color: Colors.transparent,
                            borderRadius: BorderRadius.circular(24),
                            child: Row(
                              crossAxisAlignment: CrossAxisAlignment.end,
                              children: [
                                if (account != null &&
                                    ref.watch(survivalChatV2EnabledProvider))
                                  TextFieldTapRegion(
                                    child: _healthProfileButton(account),
                                  ),
                                Expanded(
                                  child: SurvivalChatInput(
                                    controller: _inputController,
                                    errorText: _inputError,
                                    onChanged: (_) {
                                      if (_inputError != null) {
                                        setState(() => _inputError = null);
                                      }
                                    },
                                    onSubmitted: _sendMessage,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(width: AppSpacing.sm),
                      Container(
                        decoration: const BoxDecoration(
                          color: AppColors.brandPrimary,
                          shape: BoxShape.circle,
                        ),
                        child: IconButton(
                          icon: const Icon(
                            Icons.near_me_outlined,
                            color: Colors.white,
                            size: 20,
                          ),
                          onPressed: pending
                              ? null
                              : () => _sendMessage(_inputController.text),
                          tooltip: 'Gửi câu hỏi',
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: AppSpacing.xs),
                  Text(
                    'Thông tin AI chỉ mang tính tham khảo.',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    textAlign: TextAlign.center,
                    style: AppTypography.caption.copyWith(
                      color: AppColors.textSecondary,
                      fontSize: 11,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _ChatWelcome extends StatelessWidget {
  const _ChatWelcome({required this.offlineSetup});

  final List<Widget> offlineSetup;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.symmetric(
          horizontal: AppSpacing.xxl,
          vertical: AppSpacing.lg,
        ),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 340),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const ExcludeSemantics(child: _ChatWelcomeMark()),
              const SizedBox(height: AppSpacing.lg),
              Text(
                'DiTrek AI',
                style: AppTypography.h2.copyWith(
                  color: AppColors.brandPrimary,
                  fontSize: 24,
                  height: 28 / 24,
                ),
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: AppSpacing.sm),
              const Text(
                'An tâm trên mọi hành trình',
                textAlign: TextAlign.center,
                style: AppTypography.h3,
              ),
              const SizedBox(height: AppSpacing.md),
              Text(
                'Trợ lý thông minh đồng hành cùng bạn trên mỗi chuyến đi.',
                style: AppTypography.body.copyWith(
                  color: AppColors.textSecondary,
                ),
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: AppSpacing.md),
              Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  const Icon(
                    Icons.check_circle_outline,
                    size: 13,
                    color: AppColors.brandAccent,
                  ),
                  const SizedBox(width: AppSpacing.xs),
                  Text(
                    'Sẵn sàng hỗ trợ',
                    style: AppTypography.caption.copyWith(
                      color: AppColors.brandPrimary,
                    ),
                  ),
                ],
              ),
              ...offlineSetup,
            ],
          ),
        ),
      ),
    );
  }
}

class _ChatWelcomeMark extends StatelessWidget {
  const _ChatWelcomeMark();

  @override
  Widget build(BuildContext context) {
    return const SizedBox.square(
      dimension: 132,
      child: Stack(
        alignment: Alignment.center,
        children: [
          CircleAvatar(radius: 66, backgroundColor: AppColors.brandLight),
          CircleAvatar(radius: 53, backgroundColor: AppColors.brandLightMuted),
          CircleAvatar(
            radius: 40,
            backgroundColor: AppColors.brandPrimary,
            child: Icon(Icons.smart_toy_rounded, color: Colors.white, size: 48),
          ),
          Positioned(
            right: 12,
            top: 19,
            child: Icon(
              Icons.auto_awesome,
              color: AppColors.brandAccent,
              size: 25,
            ),
          ),
          Positioned(
            left: 11,
            bottom: 30,
            child: Icon(
              Icons.auto_awesome,
              color: AppColors.textMuted,
              size: 15,
            ),
          ),
        ],
      ),
    );
  }
}

class _ChatScrollArea extends StatelessWidget {
  const _ChatScrollArea({
    required this.controller,
    required this.enabled,
    required this.onJump,
    required this.child,
  });

  final ScrollController controller;
  final bool enabled;
  final VoidCallback onJump;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Stack(
      fit: StackFit.expand,
      children: [
        child,
        if (enabled)
          Positioned(
            right: AppSpacing.md,
            bottom: AppSpacing.sm,
            child: AnimatedBuilder(
              animation: controller,
              builder: (context, _) {
                if (controller.positions.length != 1 ||
                    !controller.position.hasContentDimensions ||
                    controller.position.extentAfter <= 96) {
                  return const SizedBox.shrink();
                }
                return IconButton.filled(
                  onPressed: onJump,
                  tooltip: 'Đến tin nhắn mới nhất',
                  icon: const Icon(Icons.arrow_downward_rounded, size: 19),
                );
              },
            ),
          ),
      ],
    );
  }
}

final _uiInlineNumberedStep = RegExp(r'(?<=[:.!?;])[ \t]+(?=\d+[.)][ \t])');
final _uiMarkdownHeading = RegExp(r'^#{1,6}\s+', multiLine: true);
final _uiMarkdownBullet = RegExp(r'^[-*+]\s+', multiLine: true);
final _uiInlineCode = RegExp(r'`([^`\n]+)`');
final _uiUnderlineBold = RegExp(r'__([^_\n]+)__');
final _uiLetteredSectionPrefix = RegExp(
  r'^(?:[a-z][.)]\s+)([^\n:]{2,60}:)\s*$',
  caseSensitive: false,
  multiLine: true,
);
final _uiBoldPattern = RegExp(r'\*\*(.+?)\*\*');
final _uiSectionHeaderLine = RegExp(
  r'^(?:Chuẩn bị|Tiến hành|Các bước(?: thực hiện| xử lý| sơ cứu)?|Cách (?:làm|xử lý|thực hiện|sơ cứu)|Dấu hiệu(?: nhận biết| cảnh báo)?|Lưu ý|Cảnh báo|Không nên|Tuyệt đối không|TUYỆT ĐỐI KHÔNG|CẢNH BÁO|Warning|Note|Steps|Preparation)\s*[:!]',
  caseSensitive: false,
);

/// Formats AI assistant replies (online, cached, offline knowledge pack, or
/// emergency guidance) for clean mobile reading: strips residual PDF figure
/// labels ("Hình 1 2 3", "Hình a b", "(xem hình 1, 2)"), normalizes raw
/// textbook outline markers and Markdown bullets, and separates steps/warnings.
String formatAssistantDisplayText(String rawText) {
  return cleanOfflineDisplayText(rawText)
      .replaceAll(_uiMarkdownHeading, '')
      .replaceAllMapped(_uiInlineCode, (match) => match[1]!)
      .replaceAllMapped(_uiUnderlineBold, (match) => match[1]!)
      .replaceAllMapped(
        _uiLetteredSectionPrefix,
        (match) => match[1]!.trim(),
      )
      .replaceAll(_uiMarkdownBullet, '• ')
      .replaceAll(_uiInlineNumberedStep, '\n')
      .replaceAll(RegExp(r'\n{3,}'), '\n\n')
      .trim();
}

class _FormattedAssistantText extends StatelessWidget {
  const _FormattedAssistantText({
    required this.text,
    required this.style,
    this.selectable = false,
  });

  final String text;
  final TextStyle style;
  final bool selectable;

  List<InlineSpan> _inlineSpans(String line, TextStyle baseStyle) {
    if (!_uiBoldPattern.hasMatch(line)) {
      return [TextSpan(text: line, style: baseStyle)];
    }
    final spans = <InlineSpan>[];
    var cursor = 0;
    for (final match in _uiBoldPattern.allMatches(line)) {
      if (match.start > cursor) {
        spans.add(
          TextSpan(
            text: line.substring(cursor, match.start),
            style: baseStyle,
          ),
        );
      }
      spans.add(
        TextSpan(
          text: match.group(1),
          style: baseStyle.copyWith(fontWeight: FontWeight.w600),
        ),
      );
      cursor = match.end;
    }
    if (cursor < line.length) {
      spans.add(TextSpan(text: line.substring(cursor), style: baseStyle));
    }
    return spans;
  }

  bool _isStandaloneTitleLine(List<String> lines, int index) {
    if (lines.length < 2) return false;
    final trimmed = lines[index].trim();
    if (trimmed.isEmpty || trimmed.length > 110) return false;
    if (index == 0) {
      if (trimmed.startsWith('[') ||
          trimmed.startsWith('•') ||
          RegExp(r'^\d+[.)]\s').hasMatch(trimmed) ||
          RegExp(r'[.!?…]$').hasMatch(trimmed)) {
        return false;
      }
      return true;
    }
    return index == 1 &&
        lines[0].trim().startsWith('[') &&
        !trimmed.startsWith('•') &&
        !RegExp(r'^\d+[.)]\s').hasMatch(trimmed) &&
        !RegExp(r'[.!?…]$').hasMatch(trimmed);
  }

  @override
  Widget build(BuildContext context) {
    final formatted = formatAssistantDisplayText(text);
    final lines = formatted.split('\n');
    final hasRichFormatting =
        _uiBoldPattern.hasMatch(formatted) ||
        _isStandaloneTitleLine(lines, 0) ||
        (lines.length > 1 && _isStandaloneTitleLine(lines, 1)) ||
        lines.any((line) => _uiSectionHeaderLine.hasMatch(line.trim()));

    if (!hasRichFormatting) {
      return selectable
          ? SelectableText(formatted, style: style)
          : Text(formatted, style: style);
    }

    final boldStyle = style.copyWith(fontWeight: FontWeight.w600);
    final spans = <InlineSpan>[];
    for (var i = 0; i < lines.length; i++) {
      if (i > 0) spans.add(const TextSpan(text: '\n'));
      final line = lines[i];
      final trimmed = line.trim();
      final headerMatch = _uiSectionHeaderLine.firstMatch(trimmed);
      if (headerMatch != null && !_uiBoldPattern.hasMatch(line)) {
        final prefixEnd = line.indexOf(headerMatch.group(0)!) + headerMatch.end;
        spans.add(TextSpan(text: line.substring(0, prefixEnd), style: boldStyle));
        if (prefixEnd < line.length) {
          spans.add(TextSpan(text: line.substring(prefixEnd), style: style));
        }
      } else if (_isStandaloneTitleLine(lines, i) &&
          !_uiBoldPattern.hasMatch(line)) {
        spans.add(TextSpan(text: line, style: boldStyle));
      } else {
        spans.addAll(_inlineSpans(line, style));
      }
    }

    final span = TextSpan(style: style, children: spans);
    return selectable ? SelectableText.rich(span) : Text.rich(span);
  }
}

class _ChatBubble extends StatelessWidget {
  const _ChatBubble({
    required this.message,
    this.sources,
    this.webSources = const [],
    this.feedback,
    this.healthProfileAdvice = const [],
  });

  final _ChatMessage message;
  final List<SurvivalChatSource>? sources;
  final List<SurvivalWebSource> webSources;
  final Widget? feedback;
  final List<String> healthProfileAdvice;
  static final _timeFormat = DateFormat('HH:mm');

  Widget _buildBubbleText(
    String rawText, {
    required bool isUser,
    required TextStyle style,
  }) {
    if (isUser) {
      return Text(rawText, style: style);
    }
    return _FormattedAssistantText(text: rawText, style: style);
  }

  @override
  Widget build(BuildContext context) {
    final isUser = message.isUser;
    final footerStyle = TextStyle(fontSize: 10, color: AppColors.textSecondary);

    return Padding(
      padding: const EdgeInsets.only(bottom: AppSpacing.sm),
      child: Row(
        mainAxisAlignment: isUser
            ? MainAxisAlignment.end
            : MainAxisAlignment.start,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (!isUser) ...[
            Container(
              padding: const EdgeInsets.all(6),
              margin: const EdgeInsets.only(right: 8, top: 2),
              decoration: BoxDecoration(
                color: AppColors.brandPrimary.withValues(alpha: 0.08),
                shape: BoxShape.circle,
              ),
              child: const Icon(
                Icons.smart_toy_rounded,
                size: 14,
                color: AppColors.brandPrimary,
              ),
            ),
          ],
          Flexible(
            child: Column(
              crossAxisAlignment: isUser
                  ? CrossAxisAlignment.end
                  : CrossAxisAlignment.start,
              children: [
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: AppSpacing.md,
                    vertical: AppSpacing.sm,
                  ),
                  decoration: BoxDecoration(
                    color: isUser ? AppColors.brandPrimary : Colors.white,
                    borderRadius: BorderRadius.circular(16),
                    border: isUser ? null : Border.all(color: AppColors.border),
                  ),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      _buildBubbleText(
                        message.text,
                        isUser: isUser,
                        style: TextStyle(
                          color: isUser ? Colors.white : AppColors.textPrimary,
                          fontSize: 14,
                          height: 1.5,
                        ),
                      ),
                      if (healthProfileAdvice.isNotEmpty) ...[
                        const SizedBox(height: 12),
                        Container(
                          padding: const EdgeInsets.all(12),
                          decoration: BoxDecoration(
                            color: AppColors.brandLight,
                            borderRadius: BorderRadius.circular(12),
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              const Text(
                                'Lưu ý từ hồ sơ sức khỏe',
                                style: TextStyle(fontWeight: FontWeight.w600),
                              ),
                              for (final hint in healthProfileAdvice)
                                Padding(
                                  padding: const EdgeInsets.only(top: 4),
                                  child: Text(hint),
                                ),
                            ],
                          ),
                        ),
                      ],
                      if (sources case final sources? when sources.isNotEmpty)
                        _AnswerSources(sources: sources),
                      for (final source in webSources)
                        Material(
                          type: MaterialType.transparency,
                          child: ListTile(
                            contentPadding: EdgeInsets.zero,
                            dense: true,
                            title: Text(source.title),
                            subtitle: Text(
                              '${source.url.host} · ${DateFormat('dd/MM/yyyy').format(source.publishedDate)}',
                            ),
                            trailing: const Icon(Icons.open_in_new, size: 16),
                            onTap: () async {
                              try {
                                if (await launchUrl(
                                  source.url,
                                  mode: LaunchMode.externalApplication,
                                )) {
                                  return;
                                }
                              } catch (_) {
                                // The device may not have a browser available.
                              }
                              if (!context.mounted) return;
                              ScaffoldMessenger.of(context).showSnackBar(
                                const SnackBar(
                                  content: Text('Không mở được bài viết.'),
                                ),
                              );
                            },
                          ),
                        ),
                    ],
                  ),
                ),
                const SizedBox(height: 4),
                Wrap(
                  alignment: isUser ? WrapAlignment.end : WrapAlignment.start,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  spacing: 6,
                  children: [
                    ?feedback,
                    if (message.sourceLabel case final label?)
                      Text(label, style: footerStyle),
                    if (message.time case final time?)
                      Text(
                        _timeFormat.format(time.toLocal()),
                        style: footerStyle,
                      ),
                  ],
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _AnswerSources extends StatelessWidget {
  const _AnswerSources({required this.sources});

  final List<SurvivalChatSource> sources;

  @override
  Widget build(BuildContext context) {
    final detailStyle = AppTypography.caption.copyWith(
      color: AppColors.textSecondary,
    );
    final groups = <(String, String), List<SurvivalChatSource>>{};
    for (final source in sources) {
      groups
          .putIfAbsent((source.documentId, source.documentVersionId), () => [])
          .add(source);
    }
    return ExpansionTile(
      tilePadding: EdgeInsets.zero,
      minTileHeight: 48,
      childrenPadding: const EdgeInsets.only(bottom: AppSpacing.xs),
      expandedCrossAxisAlignment: CrossAxisAlignment.start,
      shape: const Border(),
      collapsedShape: const Border(),
      textColor: AppColors.brandPrimary,
      iconColor: AppColors.brandPrimary,
      collapsedTextColor: AppColors.brandPrimary,
      collapsedIconColor: AppColors.brandPrimary,
      title: Text(
        'Nguồn tham khảo (${groups.length})',
        style: AppTypography.caption,
      ),
      children: [
        for (final group in groups.values)
          Padding(
            padding: const EdgeInsets.only(bottom: AppSpacing.sm),
            child: _sourceDetails(group, detailStyle),
          ),
      ],
    );
  }

  Widget _sourceDetails(List<SurvivalChatSource> group, TextStyle detailStyle) {
    final versions = group
        .map((source) => source.sourceVersion)
        .nonNulls
        .toSet();
    final pages = {
      for (final source in group)
        for (final location in source.locations) location.page,
    }.toList()..sort();
    final details = [
      if (versions.length == 1) 'Phiên bản ${versions.single}',
      if (pages.isNotEmpty) 'Trang ${pages.join(', ')}',
    ];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(group.first.title, style: AppTypography.body),
        if (details.isNotEmpty) Text(details.join(' · '), style: detailStyle),
        if (group.first.attribution case final attribution?)
          Text(attribution, style: detailStyle),
      ],
    );
  }
}
