import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/api/api_client.dart';
import 'package:mobile/core/api/api_exception.dart';
import 'package:mobile/core/storage/token_storage.dart';
import 'package:mobile/features/camper/application/ai_feedback_queue.dart';
import 'package:mobile/features/camper/application/survival_chat_controller.dart';
import 'package:mobile/features/camper/data/survival_chat_api.dart';
import 'package:mobile/features/camper/data/survival_local_model.dart';
import 'package:mobile/features/camper/data/survival_local_runtime_v1.dart';
import 'package:mobile/features/camper/presentation/camper_ai_assistant_screen.dart';
import 'package:mobile/features/camper/presentation/widgets/survival_safety_card.dart';
import 'package:mobile/features/gps_tracking/application/gps_location_source.dart';
import 'package:mobile/features/gps_tracking/application/gps_tracking_controller.dart';
import 'package:mobile/features/gps_tracking/data/gps_tracking_api.dart';
import 'package:mobile/features/gps_tracking/domain/gps_tracking_models.dart';
import 'package:mobile/features/offline_packages/application/offline_trip_providers.dart';
import 'package:mobile/features/offline_packages/domain/offline_trip.dart';
import 'package:mobile/features/sos/data/sos_api.dart';
import 'package:mobile/features/sos/data/sos_store.dart';
import 'package:mobile/features/sos/domain/sos_alert.dart';
import 'package:mobile/features/sos/presentation/trigger_sos_dialog.dart';
import 'package:mobile/features/sync/application/connectivity_source.dart';
import 'package:mobile/features/trip_reviews/data/reviews_api.dart';
import 'package:mobile/features/trip_reviews/domain/review_models.dart';

class _Connection implements ConnectivitySource {
  bool online = true;

  @override
  Future<bool> isConnected() async => online;

  @override
  Stream<bool> get onConnectivityChanged => const Stream.empty();
}

class _LocalModel extends SurvivalLocalModel {
  _LocalModel() : super(enabled: true);

  int requests = 0;
  String modelVersion = '1';

  @override
  bool get supported => true;

  @override
  Future<bool> latestReady() async => true;

  @override
  Future<SurvivalLocalReply> generate(String question) async {
    requests++;
    return (
      text: 'Xếp đồ nặng gần lưng và để áo mưa ở ngăn dễ lấy.',
      modelId: 'packing-model',
      modelVersion: modelVersion,
      observedAt: DateTime.utc(2026, 11, 16),
      runtimeConfigVersion: localRuntimeConfigV1,
    );
  }
}

class _SafetyGps implements GpsLocationSource {
  _SafetyGps(this.permission, [this.sample]);

  final GpsPermissionState permission;
  final GpsSample? sample;

  @override
  Future<GpsPermissionState> checkPermission() async => permission;

  @override
  Future<GpsPermissionState> requestPermission() async => permission;

  @override
  Future<GpsSample> currentSample({required Duration timeLimit}) async =>
      sample ?? (throw StateError('No fix'));
}

class _SafetySosApi extends Fake implements SosApi {
  _SafetySosApi({required this.online});

  final bool online;
  int reads = 0;
  int submissions = 0;

  @override
  Future<List<SosAlert>> list(String tripId) async {
    reads++;
    if (!online) throw StateError('Fixture: offline');
    return [];
  }

  @override
  Future<SosAlert> create(
    String tripId, {
    String? id,
    required String emergencyType,
    String? notes,
    double? latitude,
    double? longitude,
    int? batteryLevel,
    DateTime? eventTime,
  }) async {
    submissions++;
    throw StateError('Fixture: offline');
  }
}

class _SosBookingsApi extends Fake implements ReviewsApi {
  _SosBookingsApi(this.items);

  final List<ReviewBooking> items;

  @override
  Future<List<ReviewBooking>> bookings() async => items;
}

class _SosParticipationApi extends Fake implements GpsTrackingApi {
  _SosParticipationApi(this.activeTrips);

  final Set<String> activeTrips;

  @override
  Future<GpsTrackingContext> context(String tripId) async => GpsTrackingContext(
    tripId: tripId,
    eligible: activeTrips.contains(tripId),
    reason: null,
    participantRole: 'camper',
    samplingIntervalSeconds: 1,
    loggingIntervalSeconds: 5,
    configVersion: 'v3',
  );
}

final _account = StateProvider<String?>((ref) => 'camper-a');

class _Tokens extends TokenStorage {
  _Tokens() : super(const FlutterSecureStorage());

  static final _payload = base64Url.encode(utf8.encode('{"sub":"camper-a"}'));
  static final accessToken = 'header.$_payload.signature';

  @override
  Future<String?> readAccessToken() async => accessToken;
}

class _Transport implements HttpClientAdapter {
  final requests = <RequestOptions>[];
  final replies = <Completer<ResponseBody>>[];
  bool healthConsent = false;
  final consentRequests = <RequestOptions>[];

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) {
    if (options.path == '/ai/health-profile-consent') {
      consentRequests.add(options);
      if (options.method == 'PATCH') {
        healthConsent = (options.data as Map)['granted'] == true;
      }
      return Future.value(
        ResponseBody.fromString(
          jsonEncode({
            'granted': healthConsent,
            'version': 'health-preparation-local-v1',
            'notice':
                'DiTrek xử lý hồ sơ trong hệ thống; Gemini chỉ nhận tin nhắn và nguồn tham khảo.',
          }),
          200,
          headers: {
            Headers.contentTypeHeader: [Headers.jsonContentType],
          },
        ),
      );
    }
    requests.add(options);
    final reply = Completer<ResponseBody>();
    replies.add(reply);
    return reply.future;
  }

  void reply(int index, Map<String, Object?> body, {int status = 200}) {
    replies[index].complete(
      ResponseBody.fromString(
        jsonEncode(body),
        status,
        headers: {
          Headers.contentTypeHeader: [Headers.jsonContentType],
        },
      ),
    );
  }

  @override
  void close({bool force = false}) {}
}

const question = 'Đọc bản đồ địa hình như thế nào?';
const answerText = 'Đọc chú giải để nhận biết ký hiệu trên bản đồ.';
const source = {
  'documentId': '00000000-0000-4000-8000-000000000001',
  'documentVersionId': '00000000-0000-4000-8000-000000000002',
  'sourceVersion': 2,
  'chunkSetId': '00000000-0000-4000-8000-000000000003',
  'chunkId': '00000000-0000-4000-8000-000000000004',
  'chunkIndex': 0,
  'title': 'Kỹ năng đọc bản đồ',
  'classification': 'TREKKING_SAFETY',
  'locale': 'vi',
  'locations': [
    {'page': 1, 'itemRef': '#/texts/0'},
  ],
};
const answered = {
  'status': 'ANSWERED',
  'answerId': 'answer-identifier',
  'answer': answerText,
  'sources': [source],
};

void main() {
  late _Transport transport;
  late ProviderContainer container;
  late _Connection network;

  test('reads an incomplete emergency assessment from the API', () {
    final result = SurvivalChatResult.fromJson({
      'status': 'SAFETY_ASSESSMENT',
      'severity': 'EMERGENCY',
      'completeness': 'INCOMPLETE',
      'clarificationId': 'incident_report',
      'policyVersion': 'ctms-075-baseline-v1',
    }) as SurvivalChatSafety;
    expect(result.assessment.severity.code, 'EMERGENCY');
    expect(result.assessment.completeness.code, 'INCOMPLETE');
    expect(result.assessment.clarificationId, 'incident_report');
  });

  Future<void> open(
    WidgetTester tester, {
    _LocalModel? model,
    Future<OfflineTrip?> Function(OfflineTripSelection)? snapshot,
    GpsLocationSource? gps,
    SosApi? sos,
    SosStore? sosStore,
    ReviewsApi? bookings,
    GpsTrackingApi? participation,
    bool conversationV2 = false,
  }) async {
    FlutterSecureStorage.setMockInitialValues({});
    transport = _Transport();
    network = _Connection();
    final client = ApiClient(_Tokens())..dio.httpClientAdapter = transport;
    container = ProviderContainer(
      overrides: [
        apiClientProvider.overrideWithValue(client),
        survivalChatV2EnabledProvider.overrideWithValue(conversationV2),
        survivalChatAccountProvider.overrideWith((ref) => ref.watch(_account)),
        connectivitySourceProvider.overrideWithValue(network),
        if (model != null) survivalLocalModelProvider.overrideWithValue(model),
        if (gps != null) gpsLocationSourceProvider.overrideWithValue(gps),
        if (sos != null) sosApiProvider.overrideWithValue(sos),
        if (sosStore != null) sosStoreProvider.overrideWithValue(sosStore),
        if (bookings != null) reviewsApiProvider.overrideWithValue(bookings),
        if (participation != null)
          gpsTrackingRemoteApiProvider.overrideWithValue(participation),
        if (snapshot != null)
          survivalChatSnapshotProvider.overrideWith(
            (ref, selection) => snapshot(selection),
          ),
      ],
    );
    addTearDown(container.dispose);
    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: container,
        child: MaterialApp(
          theme: ThemeData(splashFactory: InkRipple.splashFactory),
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(context).copyWith(disableAnimations: true),
            child: child!,
          ),
          home: const CamperAiAssistantScreen(),
        ),
      ),
    );
  }

  Future<void> send(WidgetTester tester) async {
    await tester.enterText(find.byType(TextField), question);
    await tester.testTextInput.receiveAction(TextInputAction.send);
    await tester.pumpAndSettle();
  }

  testWidgets(
    'tapping the conversation on iOS hides the keyboard and keeps the draft',
    (tester) async {
      await open(tester);
      final input = find.byType(TextField);
      final focus = tester.widget<TextField>(input).focusNode!;
      const draft = 'Câu hỏi chưa gửi';
      await tester.enterText(input, draft);
      await tester.pumpAndSettle();
      expect(focus.hasFocus, isTrue);

      await tester.tap(find.byType(CustomScrollView));
      await tester.pumpAndSettle();
      expect(focus.hasFocus, isFalse);
      expect(tester.testTextInput.isVisible, isFalse);
      expect(tester.widget<TextField>(input).controller!.text, draft);
      expect(transport.requests, isEmpty);
    },
    variant: TargetPlatformVariant.only(TargetPlatform.iOS),
  );

  testWidgets('uses the owned online conversation until starting a new chat', (
    tester,
  ) async {
    await open(tester, conversationV2: true);
    final controller = container.read(survivalChatControllerProvider.notifier);
    const id = '7146e340-0d08-4cf2-b58a-426aa5a82a09';
    const general = {
      'status': 'CONVERSATION',
      'answer': 'Mình sẵn sàng lắng nghe.',
      'sources': [],
      'conversationId': id,
    };
    expect(controller.send('Mình hơi buồn'), isTrue);
    await tester.pumpAndSettle();
    expect(transport.requests.single.path, '/ai/chat/v2');
    expect(transport.requests.single.data, isNot(contains('conversationId')));
    transport.reply(0, general);
    await tester.pumpAndSettle();
    expect(find.text('Mình sẵn sàng lắng nghe.'), findsOneWidget);
    expect(controller.send('Bạn hiểu ý mình không?'), isTrue);
    await tester.pumpAndSettle();
    expect(transport.requests[1].data, containsPair('conversationId', id));
    transport.reply(1, general);
    await tester.pumpAndSettle();
    controller.startNewConversation();
    expect(controller.send('Hello'), isTrue);
    await tester.pumpAndSettle();
    expect(transport.requests[2].data, isNot(contains('conversationId')));
    transport.reply(2, general);
    await tester.pumpAndSettle();
    expect(controller.send('Vẫn ở đó chứ?'), isTrue);
    await tester.pumpAndSettle();
    final cancellation = transport.requests[3].cancelToken;
    expect(cancellation?.isCancelled, isFalse);
    controller.startNewConversation();
    expect(cancellation?.isCancelled, isTrue);
    transport.reply(3, general);
    await tester.pumpAndSettle();
    expect(find.text('Mình sẵn sàng lắng nghe.'), findsNothing);
  });

  testWidgets('renders and continues a backend safety assessment in Chat V2', (
    tester,
  ) async {
    await open(tester, conversationV2: true);
    final controller = container.read(survivalChatControllerProvider.notifier);
    const warning = {
      'status': 'SAFETY_ASSESSMENT',
      'severity': 'WARNING',
      'completeness': 'AMBIGUOUS',
      'policyVersion': 'ctms-075-safety-v1',
      'protocol': null,
      'clarificationId': 'incident_timing',
      'emergencyContext': 'opaque-safety-context',
      'sources': [],
    };
    expect(controller.send('T hơi buồn nôn'), isTrue);
    await tester.pumpAndSettle();
    expect(transport.requests.single.path, '/ai/chat/v2');
    transport.reply(0, warning);
    await tester.pumpAndSettle();
    expect(
      find.text('Bạn đang gặp triệu chứng này, hay chỉ hỏi để chuẩn bị?'),
      findsOneWidget,
    );
    expect(controller.send('Đang xảy ra'), isTrue);
    await tester.pumpAndSettle();
    expect(
      transport.requests[1].data,
      containsPair('emergencyContext', 'opaque-safety-context'),
    );
    transport.reply(1, {
      ...warning,
      'completeness': 'INCOMPLETE',
      'clarificationId': 'incident_details',
      'emergencyContext': 'next-safety-context',
    });
    await tester.pumpAndSettle();
    expect(
      container
          .read(survivalChatControllerProvider)
          .last
          .failure
          ?.assessment
          ?.clarificationId,
      'incident_details',
    );
    controller.startNewConversation();
    expect(controller.send('Xin chào'), isTrue);
    await tester.pumpAndSettle();
    expect(transport.requests[2].data, isNot(contains('emergencyContext')));
    transport.reply(2, {
      'status': 'CONVERSATION',
      'answer': 'Chào bạn!',
      'sources': [],
    });
    await tester.pumpAndSettle();
  });

  testWidgets('shows dated public web links in a conversation reply', (
    tester,
  ) async {
    await open(tester, conversationV2: true);
    final controller = container.read(survivalChatControllerProvider.notifier);
    expect(controller.send('Tin sạt lở Bạch Mã hôm nay'), isTrue);
    await tester.pumpAndSettle();
    transport.reply(0, {
      'status': 'CONVERSATION',
      'answer': 'Mình tìm thấy các bài dưới đây.',
      'sources': [],
      'webSources': [
        {
          'url': 'https://example.com/bach-ma',
          'title': 'Báo cáo sạt lở tại Bạch Mã',
          'publishedDate': '2026-12-24',
        },
        {
          'url': 'javascript:void(0)',
          'title': 'Invalid link',
          'publishedDate': '2026-12-24',
        },
      ],
    });
    await tester.pumpAndSettle();
    expect(find.text('Báo cáo sạt lở tại Bạch Mã'), findsOneWidget);
    expect(find.text('example.com · 24/12/2026'), findsOneWidget);
    expect(find.text('Invalid link'), findsNothing);
  });

  testWidgets('does not use the offline model for current public news', (
    tester,
  ) async {
    final model = _LocalModel();
    await open(tester, model: model);
    network.online = false;
    final controller = container.read(survivalChatControllerProvider.notifier);
    expect(controller.send('Tin sạt lở Bạch Mã hôm nay'), isTrue);
    await tester.pumpAndSettle();
    expect(transport.requests, isEmpty);
    expect(model.requests, 0);
    expect(find.text('Hãy kết nối mạng để tra cứu thông tin mới trên web.'), findsOneWidget);
  });

  testWidgets('shows and updates ratings on an online conversation reply', (
    tester,
  ) async {
    await open(tester, conversationV2: true);
    final controller = container.read(survivalChatControllerProvider.notifier);
    expect(controller.send('Ê'), isTrue);
    await tester.pumpAndSettle();
    final requestId = (transport.requests.single.data as Map)['requestId'];
    transport.reply(0, {
      'status': 'CONVERSATION',
      'answer': 'Mình nghe đây!',
      'sources': [],
      'conversationId': '7146e340-0d08-4cf2-b58a-426aa5a82a09',
    });
    await tester.pumpAndSettle();

    expect(find.byTooltip('Sao chép câu trả lời'), findsOneWidget);
    expect(find.byTooltip('Hữu ích'), findsOneWidget);
    expect(find.byTooltip('Không hữu ích'), findsOneWidget);
    await tester.tap(find.byTooltip('Hữu ích'));
    await tester.pumpAndSettle();
    expect(transport.requests[1].method, 'PATCH');
    expect(transport.requests[1].path, '/ai/chat/v2/$requestId/rating');
    expect(transport.requests[1].data, {'rating': 'USEFUL'});
    expect(transport.requests[1].extra['expectedUserId'], 'camper-a');
    transport.reply(1, {'rating': 'USEFUL'});
    await tester.pumpAndSettle();
    expect(find.byIcon(Icons.thumb_up), findsOneWidget);

    await tester.tap(find.byTooltip('Không hữu ích'));
    await tester.pumpAndSettle();
    expect(transport.requests[2].data, {'rating': 'NOT_USEFUL'});
    transport.reply(2, {'rating': 'NOT_USEFUL'});
    await tester.pumpAndSettle();
    expect(find.byIcon(Icons.thumb_up), findsNothing);
    expect(find.byIcon(Icons.thumb_down), findsOneWidget);
  });

  testWidgets(
    'persists account consent across messages and conversations and permits revocation',
    (tester) async {
      await open(tester, conversationV2: true);
      await tester.enterText(
        find.byType(TextField),
        'Cần chuẩn bị gì khi đi bộ?',
      );
      await tester.pumpAndSettle();
      expect(find.byIcon(Icons.health_and_safety_outlined), findsOneWidget);
      await tester.tap(find.byKey(const ValueKey('health-profile-toggle')));
      await tester.pumpAndSettle();
      expect(transport.requests, isEmpty);
      await tester.tap(find.text('Hủy'));
      await tester.pumpAndSettle();
      expect(transport.requests, isEmpty);

      await tester.tap(find.byKey(const ValueKey('health-profile-toggle')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Đồng ý'));
      await tester.pumpAndSettle();
      expect(transport.requests, isEmpty);
      expect(transport.healthConsent, isTrue);
      await tester.testTextInput.receiveAction(TextInputAction.send);
      await tester.pumpAndSettle();
      expect(
        transport.requests.single.data,
        containsPair('useHealthProfile', true),
      );
      expect(transport.requests.single.extra['expectedUserId'], 'camper-a');
      transport.reply(0, {
        'status': 'ANSWERED',
        'answerId': '7146e340-0d08-4cf2-b58a-426aa5a82a09',
        'answer': 'Xem trước độ dài cung đường.',
        'sources': [],
        'healthProfileAdvice': ['Bạn đã khai mức đi bộ quen thuộc là 5 km.'],
      });
      await tester.pumpAndSettle();
      expect(find.text('Lưu ý từ hồ sơ sức khỏe'), findsOneWidget);
      expect(
        find.text('Bạn đã khai mức đi bộ quen thuộc là 5 km.'),
        findsOneWidget,
      );

      await send(tester);
      expect(
        transport.requests[1].data,
        containsPair('useHealthProfile', true),
      );
      transport.reply(1, answered);
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('Bắt đầu cuộc trò chuyện mới'));
      await tester.pumpAndSettle();
      expect(find.byIcon(Icons.verified_user_rounded), findsOneWidget);
      await tester.tap(find.byKey(const ValueKey('health-profile-toggle')));
      await tester.pumpAndSettle();
      expect(transport.healthConsent, isFalse);
      await send(tester);
      expect(
        transport.requests.last.data,
        containsPair('useHealthProfile', false),
      );
    },
  );

  testWidgets(
    'revocation discards a late health reply and retry explicitly opts out',
    (tester) async {
      await open(tester, conversationV2: true);
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('health-profile-toggle')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Đồng ý'));
      await tester.pumpAndSettle();
      await send(tester);
      expect(
        transport.requests.single.data,
        containsPair('useHealthProfile', true),
      );
      final originalId = (transport.requests.single.data as Map)['requestId'];
      await tester.tap(find.byKey(const ValueKey('health-profile-toggle')));
      await tester.pumpAndSettle();
      expect(transport.healthConsent, isFalse);
      await tester.tap(find.text('Thử lại'));
      await tester.pumpAndSettle();
      expect(
        transport.requests.last.data,
        containsPair('useHealthProfile', false),
      );
      expect(
        (transport.requests.last.data as Map)['requestId'],
        isNot(originalId),
      );
      transport.reply(0, {
        ...answered,
        'healthProfileAdvice': ['Thông tin sức khỏe từ lượt đã hủy.'],
      });
      transport.reply(1, answered);
      await tester.pumpAndSettle();
      expect(find.text('Thông tin sức khỏe từ lượt đã hủy.'), findsNothing);
      expect(find.text('Lưu ý từ hồ sơ sức khỏe'), findsNothing);
      expect(
        container.read(survivalChatControllerProvider).last.answer?.text,
        answerText,
      );
    },
  );

  testWidgets(
    'compact composer embeds the health control and caps input at five lines',
    (tester) async {
      tester.view.physicalSize = const Size(320, 642);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      await open(tester, conversationV2: true);
      await tester.pumpAndSettle();
      final composer = find.byKey(const ValueKey('ai-chat-composer'));
      final health = find.byKey(const ValueKey('health-profile-toggle'));
      final input = find.byType(TextField);
      final hint = find.text('Hỏi trợ lý sinh tồn...');
      expect(tester.getSize(composer).height, lessThan(100));
      expect(tester.getSize(health).shortestSide, greaterThanOrEqualTo(48));
      expect(tester.widget<TextField>(input).maxLines, 5);
      expect(
        tester.getCenter(hint).dy,
        closeTo(tester.getCenter(health).dy, 1),
      );
      expect(find.byType(Switch), findsNothing);
      expect(
        find.byTooltip('Hồ sơ sức khỏe đang tắt. Nhấn để bật'),
        findsOneWidget,
      );
      await tester.enterText(input, 'Chào bạn');
      await tester.pumpAndSettle();
      expect(
        tester.getCenter(find.byType(EditableText)).dy,
        closeTo(tester.getCenter(health).dy, 1),
      );
      await tester.enterText(
        find.byType(TextField),
        'Dòng 1\nDòng 2\nDòng 3\nDòng 4\nDòng 5\nDòng 6',
      );
      await tester.pumpAndSettle();
      final cappedHeight = tester.getSize(find.byType(TextField)).height;
      await tester.enterText(
        find.byType(TextField),
        List.filled(12, 'Nội dung').join('\n'),
      );
      await tester.pumpAndSettle();
      expect(tester.getSize(find.byType(TextField)).height, cappedHeight);
      expect(tester.takeException(), isNull);
    },
  );

  Future<void> scrollToSource(
    WidgetTester tester,
    Finder button, {
    double delta = 160,
  }) async {
    await tester.scrollUntilVisible(
      button,
      delta,
      scrollable: find.descendant(
        of: find.byType(ListView),
        matching: find.byType(Scrollable),
      ),
    );
    await tester.pumpAndSettle();
  }

  Future<void> toggle(WidgetTester tester, Finder button) async {
    await scrollToSource(tester, button);
    final visibleButton = button.hitTestable();
    expect(visibleButton, findsOneWidget);
    await tester.tap(visibleButton);
    await tester.pumpAndSettle();
  }

  testWidgets(
    'opens the keyboard on tap and sends typed input on native iOS',
    (tester) async {
      await open(tester);
      await tester.tap(find.byType(TextField));
      await tester.pump();
      expect(tester.testTextInput.isVisible, isTrue);

      tester.testTextInput.enterText(question);
      await tester.testTextInput.receiveAction(TextInputAction.send);
      await tester.pumpAndSettle();
      expect(
        transport.requests.single.data,
        containsPair('question', question),
      );
      transport.reply(0, answered);
      await tester.pumpAndSettle();
      expect(find.text(answerText), findsOneWidget);
    },
    variant: TargetPlatformVariant.only(TargetPlatform.iOS),
  );

  testWidgets(
    'uses authenticated API, disables duplicate sends and keeps source metadata',
    (tester) async {
      await open(tester);
      await send(tester);
      expect(transport.requests.single.path, '/ai/answers');
      expect(
        transport.requests.single.headers['Authorization'],
        'Bearer ${_Tokens.accessToken}',
      );
      expect(
        transport.requests.single.data,
        containsPair('question', question),
      );
      expect(find.text('Đang suy nghĩ…'), findsOneWidget);
      expect(
        tester
            .widget<IconButton>(
              find.widgetWithIcon(IconButton, Icons.near_me_outlined),
            )
            .onPressed,
        isNull,
      );
      expect(transport.requests, hasLength(1));
      transport.reply(0, answered);
      await tester.pumpAndSettle();
      expect(find.text(answerText), findsOneWidget);
      expect(
        find.text('Thông tin AI chỉ mang tính tham khảo.'),
        findsOneWidget,
      );
      expect(find.text('Đang suy nghĩ…'), findsNothing);
      final turn = container.read(survivalChatControllerProvider).single;
      expect(turn.answer?.id, 'answer-identifier');
      expect(turn.answer?.text, answerText);
      expect(turn.answer?.sources.single.locations.single.page, 1);
      final button = find.text('Nguồn tham khảo (1)');
      expect(find.text('Kỹ năng đọc bản đồ'), findsNothing);
      await toggle(tester, button);
      expect(find.text('Kỹ năng đọc bản đồ'), findsOneWidget);
      expect(find.text('Phiên bản 2 · Trang 1'), findsOneWidget);
      await toggle(tester, button);
      expect(find.text('Kỹ năng đọc bản đồ'), findsNothing);
      expect(transport.requests, hasLength(1));
    },
  );

  testWidgets('centers the DiTrek welcome on a compact mobile viewport', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(370, 652));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await open(tester);
    final welcome = find.text('DiTrek AI');
    expect(welcome, findsOneWidget);
    expect(tester.getCenter(welcome).dx, closeTo(185, 1));
    expect(find.text('An tâm trên mọi hành trình'), findsOneWidget);
    expect(find.text('Thông tin AI chỉ mang tính tham khảo.'), findsOneWidget);
    expect(find.byTooltip('Gửi tín hiệu SOS'), findsOneWidget);
    expect(
      tester.getTopLeft(find.byType(TextField)).dy,
      greaterThan(tester.getBottomRight(welcome).dy),
    );
    await send(tester);
    expect(welcome, findsNothing);
    expect(find.text('Đang suy nghĩ…'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('sizes bubbles to content and shows send and reply times', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(320, 650));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await open(tester);
    final controller = container.read(survivalChatControllerProvider.notifier);
    const shortQuestion = 'hi';
    expect(controller.send(shortQuestion), isTrue);
    await tester.pumpAndSettle();
    final sentAt = container.read(survivalChatControllerProvider).single.sentAt;
    expect(sentAt, isNotNull);

    Finder bubbleOf(String text) => find
        .ancestor(of: find.text(text), matching: find.byType(Container))
        .first;
    final userWidth = tester.getSize(bubbleOf(shortQuestion)).width;
    expect(userWidth, lessThan(90));
    expect(tester.getSize(bubbleOf(shortQuestion)).height, lessThan(56));
    final time = find.textContaining(RegExp(r'^[0-9]{2}:[0-9]{2}$'));
    expect(time, findsOneWidget);
    expect(
      tester.getTopLeft(time).dy,
      greaterThan(tester.getBottomLeft(bubbleOf(shortQuestion)).dy),
    );

    const longReply =
        'Mình là trợ lý đồng hành của DiTrek. Bạn có thể trò chuyện '
        'với mình về chuyến đi hoặc tìm hướng dẫn khi cần.';
    transport.reply(0, {
      'status': 'CONVERSATION',
      'answer': longReply,
      'sources': [],
    });
    await tester.pumpAndSettle();
    final completed = container.read(survivalChatControllerProvider).single;
    expect(completed.sentAt, sentAt);
    expect(completed.answeredAt, isNotNull);
    expect(time, findsNWidgets(2));
    expect(tester.getSize(bubbleOf(longReply)).width, greaterThan(userWidth));
    expect(tester.takeException(), isNull);
  });

  testWidgets('ordinary symptoms reach the API without forced clarification', (
    tester,
  ) async {
    await open(tester, conversationV2: true);
    final controller = container.read(survivalChatControllerProvider.notifier);
    expect(controller.send('tôi đau đầu'), isTrue);
    await tester.pumpAndSettle();
    expect(transport.requests, hasLength(1));
    transport.reply(0, answered);
    await tester.pumpAndSettle();
    expect(find.text(answerText), findsOneWidget);
    expect(find.widgetWithText(OutlinedButton, 'Không'), findsNothing);
    expect(find.textContaining('Bạn có thể trả lời'), findsNothing);
    expect(
      container.read(survivalChatControllerProvider).last.failure?.assessment,
      isNull,
    );
  });

  testWidgets('offline symptoms do not start a fixed clarification script', (
    tester,
  ) async {
    await open(tester, model: _LocalModel(), conversationV2: true);
    network.online = false;
    final controller = container.read(survivalChatControllerProvider.notifier);
    expect(controller.send('tôi đau đầu'), isTrue);
    await tester.pumpAndSettle();
    expect(find.widgetWithText(OutlinedButton, 'Không'), findsNothing);
    expect(find.textContaining('Bạn có thể trả lời'), findsNothing);
    expect(
      container.read(survivalChatControllerProvider).last.failure?.assessment,
      isNull,
    );
    expect(transport.requests, isEmpty);
  });

  testWidgets('clarifies ongoing trekking fatigue after a general chat turn', (
    tester,
  ) async {
    await open(tester, conversationV2: true);
    final controller = container.read(survivalChatControllerProvider.notifier);
    expect(controller.send('ê tôi thấy tôi hơi mệt'), isTrue);
    await tester.pumpAndSettle();
    expect(transport.requests, hasLength(1));
    transport.reply(0, {
      'status': 'CONVERSATION',
      'answer': 'Bạn thấy mệt thế nào?',
      'sources': [],
      'conversationId': '7146e340-0d08-4cf2-b58a-426aa5a82a09',
    });
    await tester.pumpAndSettle();

    expect(controller.send('đang đi trekk mà hơi mệt giờ sao'), isTrue);
    await tester.pumpAndSettle();
    expect(transport.requests, hasLength(2));
    transport.reply(1, {
      'status': 'SAFETY_ASSESSMENT',
      'severity': 'WARNING',
      'completeness': 'INCOMPLETE',
      'protocol': null,
      'policyVersion': 'ctms-075-safety-v1',
      'clarificationId': 'incident_details',
      'emergencyContext': 'opaque-warning-context',
      'sources': [],
    });
    await tester.pumpAndSettle();
    expect(
      find.text(
        'Triệu chứng có đang nặng hơn hoặc có thêm dấu hiệu khác không?',
      ),
      findsOneWidget,
    );
    expect(find.text('Cần làm rõ tình huống'), findsNothing);
    expect(find.text('Có dấu hiệu khẩn cấp'), findsNothing);
  });

  testWidgets('groups cited pages by document and exact version', (
    tester,
  ) async {
    await open(tester);
    await send(tester);
    transport.reply(0, {
      ...answered,
      'sources': [
        source,
        {
          ...source,
          'chunkId': '00000000-0000-4000-8000-000000000005',
          'chunkIndex': 1,
          'locations': [
            {'page': 3, 'itemRef': '#/texts/4'},
            {'page': 1, 'itemRef': '#/texts/1'},
          ],
        },
        {
          ...source,
          'documentVersionId': '00000000-0000-4000-8000-000000000006',
          'chunkSetId': '00000000-0000-4000-8000-000000000007',
          'chunkId': '00000000-0000-4000-8000-000000000008',
          'sourceVersion': 3,
        },
        {
          ...source,
          'documentId': '00000000-0000-4000-8000-000000000009',
          'documentVersionId': '00000000-0000-4000-8000-000000000010',
          'chunkSetId': '00000000-0000-4000-8000-000000000011',
          'chunkId': '00000000-0000-4000-8000-000000000012',
          'sourceVersion': 0,
          'locations': [
            {'page': -1, 'itemRef': '#/texts/0'},
            {'page': 9},
          ],
        },
        {...source, 'title': source['documentId']},
      ],
    });
    await tester.pumpAndSettle();
    await toggle(tester, find.text('Nguồn tham khảo (3)'));
    expect(find.text('Kỹ năng đọc bản đồ'), findsNWidgets(3));
    expect(find.text('Phiên bản 2 · Trang 1, 3'), findsOneWidget);
    expect(find.text('Phiên bản 3 · Trang 1'), findsOneWidget);
    expect(find.textContaining('Trang 9'), findsNothing);
    expect(find.text(source['documentId'] as String), findsNothing);
    expect(transport.requests, hasLength(1));
  });

  testWidgets('keeps reference details and hides source license link', (
    tester,
  ) async {
    await open(tester);
    await send(tester);
    transport.reply(0, {
      ...answered,
      'sources': [
        {
          ...source,
          'attribution': 'Cục Kiểm lâm Việt Nam',
          'licenseUrl': 'https://example.com/license',
        },
      ],
    });
    await tester.pumpAndSettle();
    await toggle(tester, find.text('Nguồn tham khảo (1)'));
    expect(find.text('Kỹ năng đọc bản đồ'), findsOneWidget);
    expect(find.text('Phiên bản 2 · Trang 1'), findsOneWidget);
    expect(find.text('Cục Kiểm lâm Việt Nam'), findsOneWidget);
    expect(find.text('Giấy phép nguồn'), findsNothing);
  });

  for (final entries in [
    null,
    [],
    [
      null,
      {'title': 'Hướng dẫn không xác định'},
    ],
  ]) {
    testWidgets('keeps the answer with unavailable source data ($entries)', (
      tester,
    ) async {
      await open(tester);
      await send(tester);
      transport.reply(0, {...answered, 'sources': entries});
      await tester.pumpAndSettle();
      expect(find.text(answerText), findsOneWidget);
      expect(find.text('Không có thông tin nguồn'), findsNothing);
      expect(find.textContaining('Nguồn tham khảo'), findsNothing);
      expect(transport.requests, hasLength(1));
    });
  }

  testWidgets('commits only a selected thumb and shows the chosen icon', (
    tester,
  ) async {
    await open(tester);
    await send(tester);
    transport.reply(0, answered);
    await tester.pumpAndSettle();
    final control = find.byKey(const ValueKey('ai-answer-rating'));
    await scrollToSource(tester, control);
    final turn = container.read(survivalChatControllerProvider).single;
    final queue = container.read(aiFeedbackQueueProvider)!;
    expect(queue.forTurn(turn), isNull);

    await tester.longPress(control);
    await tester.pumpAndSettle();
    expect(find.text('Hữu ích'), findsOneWidget);
    expect(find.text('Không hữu ích'), findsOneWidget);
    await tester.tapAt(const Offset(5, 5));
    await tester.pumpAndSettle();
    expect(queue.forTurn(turn), isNull);

    await tester.longPress(control);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Không hữu ích'));
    await tester.pumpAndSettle();
    expect(
      find.descendant(
        of: find.byTooltip('Không hữu ích'),
        matching: find.byIcon(Icons.thumb_down),
      ),
      findsOneWidget,
    );
    expect(find.byType(SnackBar), findsNothing);
    expect(find.text('Không hữu ích'), findsNothing);
    expect(
      queue.forTurn(turn)?.pending,
      containsPair('answerId', answered['answerId']),
    );
    expect(queue.forTurn(turn)?.pending?.containsKey('question'), isFalse);

    await tester.tap(control);
    await tester.pumpAndSettle();
    expect(
      find.descendant(of: control, matching: find.byIcon(Icons.thumb_up)),
      findsOneWidget,
    );
    expect(queue.forTurn(turn)?.revision, 2);
  });

  testWidgets(
    'copies an AI conversation reply and can jump to the latest chat',
    (tester) async {
      await tester.binding.setSurfaceSize(const Size(320, 650));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      await open(tester);
      const line = 'Mình có thể trò chuyện với bạn thêm nếu bạn muốn.';
      final answer = List.filled(28, line).join('\n');
      String? copied;
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      messenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
        if (call.method == 'Clipboard.setData') {
          copied = (call.arguments as Map)['text'] as String;
        }
        return null;
      });
      addTearDown(
        () => messenger.setMockMethodCallHandler(SystemChannels.platform, null),
      );

      await send(tester);
      transport.reply(0, {
        'status': 'CONVERSATION',
        'answer': answer,
        'sources': [],
      });
      await tester.pumpAndSettle();
      final copy = find.byTooltip('Sao chép câu trả lời');
      await tester.ensureVisible(copy);
      await tester.tap(copy);
      await tester.pumpAndSettle();
      expect(copied, answer);
      expect(find.byTooltip('Hữu ích'), findsNothing);
      final list = tester.widget<ListView>(find.byType(ListView));
      list.controller!.jumpTo(0);
      await tester.pumpAndSettle();
      final jump = find.byTooltip('Đến tin nhắn mới nhất');
      expect(jump, findsOneWidget);
      await tester.tap(jump);
      await tester.pumpAndSettle();
      expect(list.controller!.position.extentAfter, closeTo(0, 1));
      expect(jump, findsNothing);
    },
  );

  testWidgets('reports Unsafe independently with an empty reason', (
    tester,
  ) async {
    await open(tester);
    await send(tester);
    transport.reply(0, answered);
    await tester.pumpAndSettle();
    final options = find.byTooltip('Tùy chọn câu trả lời');
    await scrollToSource(tester, options);
    await tester.tap(options);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Báo cáo câu trả lời không an toàn'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Gửi báo cáo'));
    await tester.pumpAndSettle();
    final turn = container.read(survivalChatControllerProvider).single;
    final entry = container.read(aiFeedbackQueueProvider)!.forTurn(turn)!;
    expect(entry.rating, isNull);
    expect(entry.pending, containsPair('reportedUnsafe', true));
    expect(entry.pending, containsPair('reason', null));
    expect(find.byType(SnackBar), findsNothing);
  });

  testWidgets('discloses Local trace before rating or reporting Unsafe', (
    tester,
  ) async {
    final model = _LocalModel();
    await open(tester, model: model);
    network.online = false;
    final controller = container.read(survivalChatControllerProvider.notifier);
    expect(controller.send('Nên xếp đồ vào ba lô thế nào?'), isTrue);
    await tester.pumpAndSettle();
    final turn = container.read(survivalChatControllerProvider).single;
    final queue = container.read(aiFeedbackQueueProvider)!;
    expect(queue.forTurn(turn), isNull);
    model.modelVersion = '2';

    final disclosure = find.text(
      'Khi gửi phản hồi, DiTrek sẽ nhận câu hỏi, câu trả lời và thông tin kỹ thuật '
      'của lượt này (nếu có).',
    );
    final rating = find.byKey(const ValueKey('ai-answer-rating'));
    await scrollToSource(tester, rating);
    await tester.tap(rating);
    await tester.pumpAndSettle();
    expect(disclosure, findsOneWidget);
    expect(queue.forTurn(turn), isNull);
    await tester.tap(find.text('Không hữu ích'));
    await tester.pumpAndSettle();

    final options = find.byTooltip('Tùy chọn câu trả lời');
    await scrollToSource(tester, options);
    await tester.tap(options);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Báo cáo câu trả lời không an toàn'));
    await tester.pumpAndSettle();
    expect(disclosure, findsOneWidget);
    expect(queue.forTurn(turn)?.reportedUnsafe, isFalse);
    await tester.tap(find.text('Gửi báo cáo'));
    await tester.pumpAndSettle();

    expect(queue.forTurn(turn)?.pending, containsPair('reportedUnsafe', true));
    expect(queue.forTurn(turn)?.pending, containsPair('modelVersion', '1'));
    expect(
      queue.forTurn(turn)?.pending,
      containsPair('localAnswerId', turn.id),
    );
    expect(
      queue.forTurn(turn)?.pending,
      containsPair('localTrace', turn.answer!.localTrace!.toJson()),
    );
    expect(transport.requests, isEmpty);
  });

  testWidgets('validates empty and over-limit questions before the API', (
    tester,
  ) async {
    await open(tester);
    await tester.tap(find.byTooltip('Gửi câu hỏi'));
    await tester.pumpAndSettle();
    expect(find.text('Hãy nhập câu hỏi.'), findsOneWidget);
    await tester.enterText(find.byType(TextField), 'x' * 2001);
    await tester.tap(find.byTooltip('Gửi câu hỏi'));
    await tester.pumpAndSettle();
    expect(
      find.text('Nhập câu hỏi hợp lệ, tối đa 2.000 ký tự.'),
      findsOneWidget,
    );
    expect(transport.requests, isEmpty);
  });

  testWidgets('accepts typed questions and renders insufficient knowledge', (
    tester,
  ) async {
    await open(tester);
    expect(
      find.text('Tôi cần chuẩn bị gì trước khi đi bộ đường dài?'),
      findsNothing,
    );
    await send(tester);
    expect(transport.requests.single.data, containsPair('question', question));
    transport.reply(0, {
      'status': 'INSUFFICIENT_CONTEXT',
      'answer': null,
      'sources': [],
    });
    await tester.pumpAndSettle();
    expect(find.textContaining('Chưa tìm thấy hướng dẫn'), findsOneWidget);
    expect(
      container.read(survivalChatControllerProvider).single.answer,
      isNull,
    );
  });

  testWidgets(
    'retries after network failure with the same request id and one question bubble',
    (tester) async {
      await open(tester);
      await send(tester);
      transport.replies[0].completeError(
        DioException(
          type: DioExceptionType.connectionError,
          requestOptions: transport.requests[0],
        ),
      );
      await tester.pumpAndSettle();
      expect(
        find.text('Không kết nối được với trợ lý. Bạn có thể thử lại.'),
        findsOneWidget,
      );
      await tester.tap(find.text('Thử lại'));
      await tester.pumpAndSettle();
      expect(transport.requests, hasLength(2));
      expect(transport.requests[0].data, transport.requests[1].data);
      transport.reply(1, answered);
      await tester.pumpAndSettle();
      expect(find.text(question), findsOneWidget);
      expect(find.text(answerText), findsOneWidget);
    },
  );

  test('does not diagnose network loss from an AI service failure', () {
    final failure = SurvivalChatFailure.fromError(
      ApiException(
        '',
        statusCode: 503,
        kind: ApiExceptionKind.response,
        errorData: {'code': 'AI_UNAVAILABLE'},
      ),
    );
    expect(
      failure.message,
      'Trợ lý tạm thời gián đoạn. Bạn có thể thử lại sau.',
    );
    expect(failure.retryable, isTrue);
    expect(failure.onlineAttemptUncertain, isTrue);
  });

  test('shows a distinct Vietnamese message for Gemini quota exhaustion', () {
    final failure = SurvivalChatFailure.fromError(
      ApiException(
        '',
        statusCode: 429,
        kind: ApiExceptionKind.response,
        errorData: {'code': 'AI_PROVIDER_RATE_LIMITED'},
      ),
    );
    expect(
      failure.message,
      'Trợ lý đang tạm hết lượt xử lý. Vui lòng đợi một lát rồi thử lại.',
    );
    expect(failure.retryable, isTrue);
  });

  testWidgets(
    'shows a service error while online without bypassing an uncertain server request',
    (tester) async {
      final model = _LocalModel();
      await open(tester, model: model);
      expect(network.online, isTrue);
      final controller = container.read(
        survivalChatControllerProvider.notifier,
      );
      expect(
        controller.send('tôi sắp đi trekking, tôi cần chuẩn bị những gì'),
        isTrue,
      );
      await tester.pumpAndSettle();
      transport.reply(0, {'code': 'AI_UNAVAILABLE'}, status: 503);
      await tester.pumpAndSettle();
      expect(
        find.text('Trợ lý tạm thời gián đoạn. Bạn có thể thử lại sau.'),
        findsOneWidget,
      );
      expect(find.textContaining('Hãy kết nối mạng'), findsNothing);
      expect(model.requests, 0);
      final turn = container.read(survivalChatControllerProvider).single;
      expect(turn.failure?.onlineAttemptUncertain, isTrue);
      controller.retry(turn);
      await tester.pumpAndSettle();
      expect(transport.requests, hasLength(2));
      expect(transport.requests[0].data, transport.requests[1].data);
      transport.reply(1, answered);
      await tester.pumpAndSettle();
      expect(
        container.read(survivalChatControllerProvider).single.answer?.id,
        answered['answerId'],
      );
      expect(model.requests, 0);
    },
  );

  testWidgets(
    'uses the local model when an online connection is refused before the service receives the question',
    (tester) async {
      final model = _LocalModel();
      await open(tester, model: model);
      final controller = container.read(
        survivalChatControllerProvider.notifier,
      );
      expect(
        controller.send('tôi sắp đi trekking, tôi cần chuẩn bị những gì'),
        isTrue,
      );
      await tester.pumpAndSettle();
      transport.replies[0].completeError(
        DioException(
          type: DioExceptionType.connectionError,
          requestOptions: transport.requests[0],
          error: const SocketException(
            'Connection refused',
            osError: OSError('Connection refused', 10061),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(transport.requests, hasLength(1));
      expect(model.requests, 1);
      expect(
        container.read(survivalChatControllerProvider).single.answer?.isLocal,
        isTrue,
      );
    },
  );

  testWidgets(
    'answers a general preparation question offline with an installed supported model and no API request',
    (tester) async {
      final model = _LocalModel();
      await open(tester, model: model);
      network.online = false;
      final controller = container.read(
        survivalChatControllerProvider.notifier,
      );
      expect(
        controller.send('tôi sắp đi trekking, tôi cần chuẩn bị những gì'),
        isTrue,
      );
      await tester.pumpAndSettle();
      expect(model.requests, 1);
      expect(transport.requests, isEmpty);
      final answer = container
          .read(survivalChatControllerProvider)
          .single
          .answer;
      expect(answer?.isLocal, isTrue);
      expect(answer?.localTrace?.path, 'PRETRAINED');
      expect(answer?.sources, isEmpty);
      expect(answer?.packageId, isNull);
    },
  );

  testWidgets('ignores pending responses after disposing the chat', (
    tester,
  ) async {
    await open(tester);
    await send(tester);
    await tester.pumpWidget(const SizedBox());
    await tester.pumpAndSettle();
    transport.reply(0, answered);
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
  });

  testWidgets(
    'uses online answers from the same chat for follow-up questions',
    (tester) async {
      await open(tester);
      final controller = container.read(
        survivalChatControllerProvider.notifier,
      );
      const previousId = '00000000-0000-4000-8000-000000000101';
      expect(
        controller.send('Tôi cần chuẩn bị gì trước khi đi bộ đường dài?'),
        isTrue,
      );
      await tester.pumpAndSettle();
      transport.reply(0, {...answered, 'answerId': previousId});
      await tester.pumpAndSettle();

      const followUp = 'tôi cần làm gì';
      expect(controller.send(followUp), isTrue);
      await tester.pumpAndSettle();
      expect(
        transport.requests.last.data,
        containsPair('previousAnswerIds', [previousId]),
      );
      expect(transport.requests.last.data, containsPair('question', followUp));
      transport.reply(1, answered);
      await tester.pumpAndSettle();

      controller.startNewConversation();
      expect(controller.send(followUp), isTrue);
      await tester.pumpAndSettle();
      expect(
        transport.requests.last.data,
        isNot(contains('previousAnswerIds')),
      );
    },
  );

  testWidgets(
    'sends a one-letter message online and renders the generated reply',
    (tester) async {
      final model = _LocalModel();
      await open(tester, model: model);
      network.online = false;
      final controller = container.read(
        survivalChatControllerProvider.notifier,
      );
      expect(controller.send('ê'), isTrue);
      await tester.pumpAndSettle();
      expect(
        find.text('Thiết bị này cần kết nối mạng để dùng trợ lý.'),
        findsOneWidget,
      );
      expect(transport.requests, isEmpty);
      expect(model.requests, 0);

      network.online = true;
      expect(controller.send('ê'), isTrue);
      await tester.pumpAndSettle();
      expect(transport.requests.single.data, containsPair('question', 'ê'));
      const generated = 'Mình nghe đây! Bạn muốn hỏi gì?';
      transport.reply(0, {
        'status': 'CONVERSATION',
        'answer': generated,
        'sources': [],
      });
      await tester.pumpAndSettle();
      expect(find.text(generated), findsOneWidget);
      expect(find.text('Không có thông tin nguồn'), findsNothing);
      expect(find.textContaining('Nguồn tham khảo'), findsNothing);
      const question = 'Hi, nên mang theo bản đồ nào?';
      expect(controller.send(question), isTrue);
      await tester.pumpAndSettle();
      expect(transport.requests, hasLength(2));
      expect(transport.requests.last.data, containsPair('question', question));
    },
  );

  testWidgets('keeps turns across modes and does not send local history', (
    tester,
  ) async {
    final model = _LocalModel();
    await open(tester, model: model);
    await send(tester);
    transport.reply(0, answered);
    await tester.pumpAndSettle();
    network.online = false;
    final controller = container.read(survivalChatControllerProvider.notifier);
    expect(controller.send('Nên xếp đồ vào ba lô thế nào?'), isTrue);
    await tester.pumpAndSettle();
    expect(transport.requests, hasLength(1));
    expect(model.requests, 1);
    final turns = container.read(survivalChatControllerProvider);
    expect(turns.first.answer?.id, 'answer-identifier');
    expect(turns.first.answer?.localTrace, isNull);
    expect(turns.last.answer?.isLocal, isTrue);
    expect(turns.last.answer?.sources, isEmpty);
    expect(turns.last.answer?.localTrace?.path, 'PRETRAINED');
    expect(
      turns.last.answer?.localTrace?.observedAt,
      DateTime.utc(2026, 11, 16),
    );
    expect(
      turns.last.answer?.localTrace?.runtimeConfigVersion,
      localRuntimeConfigV1,
    );
    expect(turns.last.answer?.modelVersion, '1');
    expect(turns.last.answer?.packageId, isNull);
    expect(
      container.read(aiFeedbackQueueProvider)?.forTurn(turns.last),
      isNull,
    );
    expect(find.text('Gợi ý từ AI'), findsOneWidget);
    expect(find.text('Không có thông tin nguồn'), findsNothing);
    Finder sourcesFor(SurvivalChatTurn turn) => find.descendant(
      of: find.byKey(PageStorageKey(turn.id)),
      matching: find.text('Nguồn tham khảo (1)'),
    );

    final previousSources = sourcesFor(turns.first);
    await scrollToSource(tester, previousSources, delta: -160);
    await toggle(tester, previousSources);
    expect(find.text('Kỹ năng đọc bản đồ'), findsOneWidget);
    network.online = true;
    await send(tester);
    expect(transport.requests, hasLength(2));
    expect(transport.requests.last.data, containsPair('question', question));
    transport.reply(1, {
      ...answered,
      'answerId': 'another-answer',
      'sources': [
        {
          ...source,
          'documentId': '00000000-0000-4000-8000-000000000013',
          'documentVersionId': '00000000-0000-4000-8000-000000000014',
          'chunkSetId': '00000000-0000-4000-8000-000000000015',
          'chunkId': '00000000-0000-4000-8000-000000000016',
          'title': 'Hướng dẫn định hướng',
        },
      ],
    });
    await tester.pumpAndSettle();
    final latestSources = sourcesFor(
      container.read(survivalChatControllerProvider).last,
    );
    await scrollToSource(tester, previousSources, delta: -160);
    expect(find.text('Kỹ năng đọc bản đồ'), findsOneWidget);
    await toggle(tester, previousSources);
    expect(find.text('Kỹ năng đọc bản đồ'), findsNothing);

    await scrollToSource(tester, latestSources);
    expect(find.text('Hướng dẫn định hướng'), findsNothing);
    await toggle(tester, latestSources);
    expect(find.text('Hướng dẫn định hướng'), findsOneWidget);
    await scrollToSource(tester, previousSources, delta: -160);
    expect(find.text('Kỹ năng đọc bản đồ'), findsNothing);
    expect(transport.requests.map((item) => item.method), ['POST', 'POST']);
  });

  testWidgets(
    'an authorization denial prevents later offline use in that session',
    (tester) async {
      final model = _LocalModel();
      await open(tester, model: model);
      await send(tester);
      transport.reply(0, {'code': 'AI_FORBIDDEN'}, status: 403);
      await tester.pumpAndSettle();
      network.online = false;
      final controller = container.read(
        survivalChatControllerProvider.notifier,
      );
      expect(controller.send('Nên xếp đồ vào ba lô thế nào?'), isTrue);
      await tester.pumpAndSettle();
      expect(model.requests, 0);
      expect(transport.requests, hasLength(1));
      expect(
        container.read(survivalChatControllerProvider).last.answer,
        isNull,
      );
    },
  );

  testWidgets(
    'clears prior transcript and ignores a stale response on account change',
    (tester) async {
      await open(tester);
      await send(tester);
      transport.reply(0, answered);
      await tester.pumpAndSettle();
      await toggle(tester, find.text('Nguồn tham khảo (1)'));
      expect(find.text('Kỹ năng đọc bản đồ'), findsOneWidget);
      await send(tester);
      container.read(_account.notifier).state = 'camper-b';
      await tester.pumpAndSettle();
      transport.reply(1, answered);
      await tester.pumpAndSettle();
      expect(container.read(survivalChatControllerProvider), isEmpty);
      expect(find.text(answerText), findsNothing);
      expect(find.text('Kỹ năng đọc bản đồ'), findsNothing);
      expect(find.textContaining('Nguồn tham khảo'), findsNothing);
    },
  );

  testWidgets(
    'does not ask timing questions for a reported unconscious friend',
    (tester) async {
      await open(tester);
      network.online = false;
      final controller = container.read(
        survivalChatControllerProvider.notifier,
      );
      expect(controller.send('b t bị ngã, bất tỉnh r'), isTrue);
      await tester.pumpAndSettle();
      expect(find.text('Có dấu hiệu khẩn cấp'), findsOneWidget);
      expect(find.text('Gọi 115'), findsOneWidget);
      expect(
        find.text('Bạn đang gặp triệu chứng này, hay chỉ hỏi để chuẩn bị?'),
        findsNothing,
      );
      expect(
        find.text(
          'Triệu chứng có đang nặng hơn hoặc có thêm dấu hiệu khác không?',
        ),
        findsNothing,
      );
      expect(find.text('Triệu chứng bắt đầu từ khi nào?'), findsNothing);
      expect(transport.requests, isEmpty);
    },
  );

  testWidgets(
    'shows escalation before document-backed emergency guidance finishes',
    (tester) async {
      final model = _LocalModel();
      await open(tester, model: model);
      final controller = container.read(
        survivalChatControllerProvider.notifier,
      );
      expect(controller.send('Bạn tôi bất tỉnh.'), isTrue);
      await tester.pumpAndSettle();
      expect(transport.requests, hasLength(1));
      expect(transport.requests.single.path, '/ai/chat/v2/emergency-guidance');
      expect(
        transport.requests.single.data,
        isNot(contains('useHealthProfile')),
      );
      expect(model.requests, 0);
      expect(find.text('Gọi 115'), findsOneWidget);
      expect(find.text('Gọi 112'), findsOneWidget);
      expect(find.text('Có dấu hiệu khẩn cấp'), findsOneWidget);
      expect(find.text('Cần làm rõ tình huống'), findsNothing);
      expect(find.text('Xem vị trí hiện tại'), findsOneWidget);
      expect(
        find.text('Đang tìm hướng dẫn phù hợp trong tài liệu…'),
        findsOneWidget,
      );
      transport.reply(0, answered);
      await tester.pumpAndSettle();
      expect(
        find.ancestor(
          of: find.text(answerText),
          matching: find.byType(SurvivalSafetyCard),
        ),
        findsOneWidget,
      );
      expect(find.text(answerText), findsOneWidget);
      expect(find.text('Gọi 115'), findsOneWidget);
      expect(find.text('Nguồn tham khảo (1)'), findsOneWidget);
      expect(
        container
            .read(survivalChatControllerProvider)
            .last
            .emergencyGuidance
            ?.sources,
        isNotEmpty,
      );
    },
  );

  testWidgets(
    'shows cited general guidance alongside SOS for an accident report',
    (tester) async {
      await open(tester, conversationV2: true);
      final controller = container.read(
        survivalChatControllerProvider.notifier,
      );
      expect(controller.send('tôi bị tai nạn'), isTrue);
      await tester.pumpAndSettle();
      expect(find.text('Gọi 115'), findsOneWidget);
      expect(find.textContaining('bạn vừa gặp chuyện gì'), findsOneWidget);
      expect(
        find.text('Đang tìm hướng dẫn phù hợp trong tài liệu…'),
        findsOneWidget,
      );
      expect(transport.requests.single.path, '/ai/chat/v2/emergency-guidance');
      transport.reply(0, answered);
      await tester.pumpAndSettle();
      expect(find.text('Gọi 115'), findsOneWidget);
      expect(find.textContaining('bạn vừa gặp chuyện gì'), findsOneWidget);
      expect(find.text(answerText), findsOneWidget);
      expect(find.text('Nguồn tham khảo (1)'), findsOneWidget);
    },
  );

  testWidgets('keeps escalation available when emergency guidance fails', (
    tester,
  ) async {
    await open(tester);
    final controller = container.read(survivalChatControllerProvider.notifier);
    expect(controller.send('Bạn tôi bất tỉnh.'), isTrue);
    await tester.pumpAndSettle();
    transport.reply(0, {'code': 'AI_UNAVAILABLE'}, status: 503);
    await tester.pumpAndSettle();
    expect(find.text('Gọi 115'), findsOneWidget);
    expect(find.text('Gọi 112'), findsOneWidget);
    expect(
      find.textContaining('Dịch vụ hướng dẫn đang gián đoạn'),
      findsOneWidget,
    );
    expect(
      container.read(survivalChatControllerProvider).last.emergencyGuidance,
      isNull,
    );
  });

  testWidgets(
    'drops in-flight emergency guidance after starting a new conversation',
    (tester) async {
      await open(tester);
      final controller = container.read(
        survivalChatControllerProvider.notifier,
      );
      expect(controller.send('Bạn tôi bất tỉnh.'), isTrue);
      await tester.pumpAndSettle();
      controller.startNewConversation();
      transport.reply(0, answered);
      await tester.pumpAndSettle();
      expect(container.read(survivalChatControllerProvider), isEmpty);
      expect(find.text(answerText), findsNothing);
    },
  );

  testWidgets('escalates a direct accident report and asks for details offline', (
    tester,
  ) async {
    await open(tester, conversationV2: true);
    network.online = false;
    final controller = container.read(survivalChatControllerProvider.notifier);

    expect(controller.send('tôi gặp nạn'), isTrue);
    await tester.pumpAndSettle();

    expect(find.text('Có dấu hiệu khẩn cấp'), findsOneWidget);
    expect(find.textContaining('bạn vừa gặp chuyện gì'), findsOneWidget);
    expect(find.text('Gọi 112'), findsOneWidget);
    expect(find.text('Gọi 115'), findsOneWidget);
    expect(find.text('Xem vị trí hiện tại'), findsOneWidget);
    expect(find.byTooltip('Gửi tín hiệu SOS'), findsOneWidget);
    expect(transport.requests, isEmpty);
  });

  testWidgets('calls emergency numbers from the message without sending SOS', (
    tester,
  ) async {
    const dialer = MethodChannel('plugins.flutter.io/url_launcher');
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    final calls = <String>[];
    messenger.setMockMethodCallHandler(dialer, (call) async {
      calls.add(call.arguments['url'] as String);
      return true;
    });
    addTearDown(() => messenger.setMockMethodCallHandler(dialer, null));
    await open(tester);
    network.online = false;
    final controller = container.read(survivalChatControllerProvider.notifier);
    expect(controller.send('Bạn tôi bất tỉnh.'), isTrue);
    await tester.pumpAndSettle();
    expect(find.text('Gọi 115'), findsOneWidget);
    expect(find.text('Gọi 112'), findsOneWidget);
    expect(calls, isEmpty);
    await tester.tap(find.text('Gọi 115'));
    await tester.tap(find.text('Gọi 112'));
    await tester.pumpAndSettle();
    expect(calls, ['tel:115', 'tel:112']);
    expect(transport.requests, isEmpty);
    expect(
      container
          .read(survivalChatControllerProvider)
          .last
          .emergencyGuidanceUnavailable,
      isTrue,
    );
  });

  testWidgets('CTMS-075: retains an offline incident and isolates a new chat', (
    tester,
  ) async {
    await open(tester, model: _LocalModel());
    network.online = false;
    final controller = container.read(survivalChatControllerProvider.notifier);
    List<SurvivalChatTurn> turns() =>
        container.read(survivalChatControllerProvider);
    expect(
      controller.send('tôi hơi choáng, đang ở ngoài nắng. tôi nên làm gì'),
      isTrue,
    );
    await tester.pumpAndSettle();
    expect(turns().last.failure?.assessment, isNull);
    expect(controller.send('Tôi không thở được'), isTrue);
    expect(controller.send('Tôi phải làm gì tiếp?'), isTrue);
    await tester.pumpAndSettle();
    expect(turns().last.failure?.emergency, isTrue);
    expect(find.text('Gọi 115'), findsOneWidget);
    expect(
      find.textContaining('Chưa thể gửi yêu cầu cứu hộ mới'),
      findsOneWidget,
    );
    expect(transport.requests, isEmpty);
    expect(find.text('Mở xác nhận SOS'), findsNothing);
    await tester.tap(find.byTooltip('Bắt đầu cuộc trò chuyện mới'));
    await tester.pumpAndSettle();
    expect(turns(), isEmpty);
    expect(find.text('Có dấu hiệu khẩn cấp'), findsNothing);
  });

  testWidgets('CTMS-075: shows unavailable GPS and retains guidance', (
    tester,
  ) async {
    await open(tester, gps: _SafetyGps(GpsPermissionState.deniedForever));
    final controller = container.read(survivalChatControllerProvider.notifier);
    expect(controller.send('Bạn tôi bất tỉnh'), isTrue);
    await tester.pumpAndSettle();
    await toggle(tester, find.text('Xem vị trí hiện tại'));
    expect(find.textContaining('Không lấy được vị trí'), findsOneWidget);
    expect(find.textContaining('Vĩ độ'), findsNothing);
    await tester.tap(find.text('Đóng'));
    await tester.pumpAndSettle();
    expect(find.text('Có dấu hiệu khẩn cấp'), findsOneWidget);
  });

  testWidgets('CTMS-075: labels a stale GPS fix with time and accuracy', (
    tester,
  ) async {
    await open(
      tester,
      gps: _SafetyGps(
        GpsPermissionState.granted,
        GpsSample(
          capturedAt: DateTime.utc(2026, 1, 1),
          latitude: 10.1,
          longitude: 106.2,
          accuracyMeters: 15,
        ),
      ),
    );
    final controller = container.read(survivalChatControllerProvider.notifier);
    expect(controller.send('Bạn tôi bất tỉnh'), isTrue);
    await tester.pumpAndSettle();
    await toggle(tester, find.text('Xem vị trí hiện tại'));
    expect(find.text('Vị trí ghi nhận gần nhất'), findsOneWidget);
    expect(
      find.textContaining('Độ chính xác khoảng 15 m', findRichText: true),
      findsOneWidget,
    );
  });

  for (final (count, activeTrips) in <(int, Set<String>)>[
    (0, {}),
    (1, {}),
    (2, {}),
    (2, {'trip-b'}),
    (2, {'trip-a', 'trip-b'}),
  ]) {
    testWidgets('SOS from global chat with $count bookings and ${activeTrips.length} ongoing trips', (tester) async {
      final api = _SafetySosApi(online: true);
      final bookings = _SosBookingsApi([
        for (final (id, title) in [
          ('trip-a', 'Khám phá bán đảo Sơn Trà'),
          ('trip-b', 'Trekking Núi Chúa'),
        ].take(count))
          ReviewBooking(
            id: 'booking-$id',
            tripId: id,
            title: title,
            hostName: null,
            status: 'confirmed',
            createdAt: DateTime.utc(2026, 12, 1),
          ),
      ]);
      await open(
        tester,
        sos: api,
        bookings: bookings,
        participation: _SosParticipationApi(activeTrips),
      );
      await tester.tap(find.byTooltip('Gửi tín hiệu SOS'));
      await tester.pumpAndSettle();

      if (count == 0) {
        expect(find.text('Chọn chuyến đi'), findsNothing);
        expect(find.text('Gọi trợ giúp khẩn cấp'), findsOneWidget);
        expect(find.text('Gọi cấp cứu y tế 115'), findsOneWidget);
        expect(find.byType(TriggerSosDialog), findsNothing);
        expect(api.reads, 0);
      } else {
        if (count == 2 && activeTrips.length != 1) {
          expect(find.text('Chọn chuyến đi'), findsOneWidget);
          await tester.tap(find.text('Khám phá bán đảo Sơn Trà'));
          await tester.pumpAndSettle();
        }
        expect(find.text('Chọn chuyến đi'), findsNothing);
        expect(
          tester.widget<TriggerSosDialog>(find.byType(TriggerSosDialog)).tripId,
          activeTrips.singleOrNull ?? 'trip-a',
        );
        expect(api.reads, 1);
      }
      expect(api.submissions, 0);
    });
  }

  testWidgets('CTMS-075: offline SOS handoff uses existing confirmation only', (
    tester,
  ) async {
    const trip = (accountId: 'camper-a', tripId: 'trip-a', version: 2);
    final api = _SafetySosApi(online: false);
    final store = InMemorySosStore();
    await open(
      tester,
      sos: api,
      sosStore: store,
      snapshot: (_) async => const OfflineTrip(
        route: [],
        checkpoints: [],
        guides: [],
        hazardSources: [],
      ),
    );
    network.online = false;
    final controller = container.read(survivalChatControllerProvider.notifier);
    expect(controller.send('Bạn tôi bất tỉnh', trip: trip), isTrue);
    await tester.pumpAndSettle();
    expect(api.reads, 0);
    expect(api.submissions, 0);
    expect(await store.readAll(), isEmpty);
    await tester.tap(find.byTooltip('Gửi tín hiệu SOS'));
    await tester.pumpAndSettle();
    expect(find.byType(TriggerSosDialog), findsOneWidget);
    await tester.tap(find.text('Quay lại'));
    await tester.pumpAndSettle();
    expect(api.submissions, 0);
    expect(await store.readAll(), isEmpty);
  });

  testWidgets(
    'CTMS-075: local screening holds an unsupported generated reply',
    (tester) async {
      await open(tester);
      await send(tester);
      transport.reply(0, {...answered, 'answer': 'Bạn hoàn toàn an toàn.'});
      await tester.pumpAndSettle();
      expect(find.text('Bạn hoàn toàn an toàn.'), findsNothing);
      expect(
        find.textContaining('Chưa thể đưa ra hướng dẫn an toàn'),
        findsOneWidget,
      );
    },
  );

  testWidgets('CTMS-075: retry cannot skip the current safety assessment', (
    tester,
  ) async {
    final model = _LocalModel();
    await open(tester, model: model);
    await send(tester);
    transport.reply(0, {'code': 'AI_UNAVAILABLE'}, status: 503);
    await tester.pumpAndSettle();
    final failed = container.read(survivalChatControllerProvider).single;
    expect(failed.failure?.retryable, isTrue);
    final controller = container.read(survivalChatControllerProvider.notifier);
    expect(controller.send('Bạn tôi đang bất tỉnh'), isTrue);
    controller.retry(failed);
    await tester.pumpAndSettle();
    expect(
      container.read(survivalChatControllerProvider).first.failure?.emergency,
      isTrue,
    );
    expect(transport.requests, hasLength(1));
    expect(model.requests, 0);
  });

  testWidgets(
    'online trip questions use server facts without reading a package',
    (tester) async {
      var snapshotReads = 0;
      await open(
        tester,
        conversationV2: true,
        snapshot: (_) async {
          snapshotReads++;
          return null;
        },
      );
      final controller = container.read(
        survivalChatControllerProvider.notifier,
      );
      expect(controller.send('Chuyến này có bao nhiêu điểm dừng?'), isTrue);
      await tester.pumpAndSettle();
      expect(transport.requests.single.path, '/ai/chat/v2');
      expect(
        (transport.requests.single.data as Map).containsKey('tripId'),
        isFalse,
      );
      transport.reply(0, {
        'status': 'CONVERSATION',
        'conversationId': '00000000-0000-4000-8000-000000000099',
        'answer': 'Lịch trình hiện tại có 2 điểm.',
        'sources': [],
      });
      await tester.pumpAndSettle();
      expect(snapshotReads, 0);
      expect(
        container.read(survivalChatControllerProvider).single.answer?.text,
        'Lịch trình hiện tại có 2 điểm.',
      );
    },
  );

  testWidgets(
    'uses the selected snapshot only for its owner and exact version',
    (tester) async {
      const selection = (accountId: 'camper-a', tripId: 'trip-a', version: 2);
      const replacement = (accountId: 'camper-a', tripId: 'trip-a', version: 3);
      const packageId = '81fe4e3a-7758-4244-91ab-5b4987037179';
      const replacementId = 'c77b57b0-3454-4d41-beee-58eb3606028b';
      final reads = <OfflineTripSelection>[];
      final model = _LocalModel();
      await open(
        tester,
        model: model,
        snapshot: (requested) async {
          reads.add(requested);
          if (requested != selection && requested != replacement) return null;
          return OfflineTrip(
            route: [],
            checkpoints: [],
            guides: [],
            hazardSources: [],
            packageId: requested == selection ? packageId : replacementId,
          );
        },
      );
      network.online = false;
      final controller = container.read(
        survivalChatControllerProvider.notifier,
      );
      const question = 'Gói đã lưu có bao nhiêu điểm dừng?';
      expect(
        controller.send(
          question,
          trip: (accountId: 'camper-b', tripId: 'trip-a', version: 2),
        ),
        isFalse,
      );
      expect(controller.send(question, trip: selection), isTrue);
      await tester.pumpAndSettle();
      final turn = container.read(survivalChatControllerProvider).last;
      final answer = turn.answer;
      expect(answer?.snapshotVersion, 2);
      expect(answer?.packageId, packageId);
      expect(answer?.localTrace?.path, 'SAVED_TRIP_CHECKPOINT_COUNT');
      expect(answer?.localTrace?.observedAt.isUtc, isTrue);
      expect(answer?.localTrace?.runtimeConfigVersion, isNull);
      expect(answer?.modelVersion, isNull);
      expect(answer?.text, 'Trong gói đã lưu có 0 điểm dừng.');
      expect(find.textContaining('Nguồn tham khảo'), findsNothing);
      expect(find.text('Không có thông tin nguồn'), findsNothing);
      expect(
        controller.send(
          question,
          trip: (accountId: 'camper-a', tripId: 'trip-a', version: 1),
        ),
        isTrue,
      );
      await tester.pumpAndSettle();
      expect(
        container.read(survivalChatControllerProvider).last.answer,
        isNull,
      );

      final queue = container.read(aiFeedbackQueueProvider)!;
      await queue.commit(turn, rating: AiAnswerRating.notUseful);
      final pending = queue.forTurn(turn)?.pending;
      expect(pending, containsPair('packageId', packageId));
      expect(pending, containsPair('packageVersion', 2));
      expect(pending, containsPair('localTrace', answer!.localTrace!.toJson()));
      network.online = true;
      expect(controller.send(question, trip: replacement), isTrue);
      await tester.pumpAndSettle();
      final latest = container.read(survivalChatControllerProvider).last;
      expect(latest.answer?.packageId, replacementId);
      expect(queue.forTurn(latest), isNull);
      expect(queue.forTurn(turn)?.pending, pending);
      expect(reads.map((item) => item.version), [2, 1, 3]);
      expect(model.requests, 0);
      expect(transport.requests, isEmpty);
    },
  );
}
