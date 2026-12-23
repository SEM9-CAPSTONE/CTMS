import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/auth/application/auth_controller.dart';
import 'package:mobile/features/auth/domain/auth_user.dart';
import 'package:mobile/features/auth/domain/user_role.dart';
import 'package:mobile/features/camper/application/offline_realtime_context_resolver.dart';
import 'package:mobile/features/camper/application/survival_chat_controller.dart';
import 'package:mobile/features/camper/application/survival_trip_context.dart';
import 'package:mobile/features/camper/data/survival_chat_api.dart';
import 'package:mobile/features/camper/data/survival_local_model.dart';
import 'package:mobile/features/camper/data/survival_offline_knowledge.dart';
import 'package:mobile/features/checkpoint_arrivals/application/checkpoint_arrival_controller.dart';
import 'package:mobile/features/checkpoint_arrivals/data/checkpoint_arrival_store.dart';
import 'package:mobile/features/checkpoint_arrivals/domain/checkpoint_arrival_models.dart';
import 'package:mobile/features/gps_tracking/application/gps_tracking_controller.dart';
import 'package:mobile/features/gps_tracking/data/gps_log_store.dart';
import 'package:mobile/features/gps_tracking/domain/gps_tracking_models.dart';
import 'package:mobile/features/offline_packages/application/offline_trip_providers.dart';
import 'package:mobile/features/offline_packages/domain/offline_trip.dart';
import 'package:mobile/features/route_deviation/application/route_deviation_controller.dart';
import 'package:mobile/features/route_deviation/data/route_deviation_store.dart';
import 'package:mobile/features/route_deviation/domain/route_deviation_models.dart';
import 'package:mobile/features/sync/application/connectivity_source.dart';

class _OfflineOnlyConnectivity implements ConnectivitySource {
  @override
  Future<bool> isConnected() async => false;

  @override
  Stream<bool> get onConnectivityChanged => const Stream.empty();
}

class _CountingChatApi implements SurvivalChatApi {
  int networkCalls = 0;

  @override
  Future<SurvivalChatResult> ask(
    String question,
    String requestId, {
    List<String> previousAnswerIds = const [],
  }) async {
    networkCalls++;
    throw StateError('Must not call network while offline');
  }

  @override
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
    networkCalls++;
    throw StateError('Must not call network while offline');
  }

  @override
  Future<({SurvivalChatResult result, String? emergencyContext})>
  emergencyGuidance(
    String question,
    String requestId, {
    required String account,
    String? previousQuestion,
    String? emergencyContext,
    CancelToken? cancelToken,
  }) async {
    networkCalls++;
    throw StateError('Must not call network while offline');
  }

  @override
  Future<SurvivalOfflineKnowledgePack> fetchOfflineKnowledgePack({
    required String account,
    CancelToken? cancelToken,
  }) async {
    networkCalls++;
    throw StateError('Must not call network while offline');
  }

  @override
  Future<void> rateConversation(
    String requestId,
    String rating, {
    required String account,
  }) async {
    networkCalls++;
    throw StateError('Must not call network while offline');
  }
}

class _InMemoryGpsStore implements GpsLogStore {
  _InMemoryGpsStore(this._logs);
  final Map<String, List<LocalGpsLog>> _logs;

  @override
  Future<List<LocalGpsLog>> read(String tripId) async =>
      List.unmodifiable(_logs[tripId] ?? const []);

  @override
  Future<List<String>> tripIds() async => _logs.keys.toList();

  @override
  Future<List<LocalGpsLog>> update(
    String tripId,
    List<LocalGpsLog> Function(List<LocalGpsLog> current) transform,
  ) async => _logs[tripId] = transform(_logs[tripId] ?? const []);
}

class _InMemoryCheckpointStore implements CheckpointArrivalStore {
  _InMemoryCheckpointStore(this._records);
  final Map<String, CheckpointArrivalRecord> _records;

  @override
  Future<CheckpointArrivalRecord> read(String tripId) async =>
      _records[tripId] ?? const CheckpointArrivalRecord();

  @override
  Future<CheckpointArrivalRecord> update(
    String tripId,
    CheckpointArrivalRecord Function(CheckpointArrivalRecord current) transform,
  ) async => _records[tripId] = transform(
    _records[tripId] ?? const CheckpointArrivalRecord(),
  );

  @override
  Future<void> clear(String tripId) async => _records.remove(tripId);
}

class _InMemoryDeviationStore implements RouteDeviationStore {
  _InMemoryDeviationStore(this._records);
  final Map<String, RouteDeviationRecord> _records;

  @override
  Future<RouteDeviationRecord> read(String tripId) async =>
      _records[tripId] ?? const RouteDeviationRecord();

  @override
  Future<RouteDeviationRecord> update(
    String tripId,
    RouteDeviationRecord Function(RouteDeviationRecord current) transform,
  ) async => _records[tripId] = transform(
    _records[tripId] ?? const RouteDeviationRecord(),
  );
}

class _EmptyOfflineKnowledgeStore extends SurvivalOfflineKnowledgeStore {
  @override
  bool get hasLoadedPack => false;

  @override
  Future<bool> hasPack() async => false;

  @override
  Future<OfflineKnowledgeSearchResult?> search(
    String question, {
    List<OfflineGuide> tripGuides = const [],
  }) async => null;
}

class _StaticAuthController extends AuthController {
  _StaticAuthController(this._user);
  final AuthUser _user;

  @override
  Future<AuthUser?> build() async => _user;
}

void main() {
  const accountId = '00000000-0000-4000-8000-000000000099';
  const otherAccountId = '00000000-0000-4000-8000-000000000088';
  const tripId = '00000000-0000-4000-8000-000000000010';
  final now = DateTime.utc(2026, 12, 22, 5, 0); // 12:00 UTC+7

  final sampleSelection = (accountId: accountId, tripId: tripId, version: 3);

  final sampleTrip = OfflineTrip(
    packageId: 'pkg-sontra-v3',
    startsAt: DateTime.utc(2026, 12, 22, 0, 0),
    endsAt: DateTime.utc(2026, 12, 22, 10, 0),
    route: const [(longitude: 108.27, latitude: 16.12)],
    checkpoints: const [],
    waypoints: [
      OfflineCheckpoint(
        name: 'Cổng rừng Sơn Trà',
        type: 'start',
        position: const (longitude: 108.270, latitude: 16.120),
        instructions: 'Điểm xuất phát',
        plannedAt: DateTime.utc(2026, 12, 22, 0, 30),
      ),
      OfflineCheckpoint(
        name: 'Cây Đa Ngàn Năm',
        type: 'rest',
        position: const (longitude: 108.275, latitude: 16.125),
        instructions: 'Nghỉ uống nước',
        plannedAt: DateTime.utc(2026, 12, 22, 3, 0),
      ),
      OfflineCheckpoint(
        name: 'Đỉnh Bàn Cờ',
        type: 'finish',
        position: const (longitude: 108.280, latitude: 16.130),
        instructions: 'Kết thúc',
        plannedAt: DateTime.utc(2026, 12, 22, 6, 0),
      ),
    ],
    guides: const [],
    warnings: const [
      OfflineWarning(
        source: 'CTMS',
        hazardType: 'sạt lở nhẹ',
        informational: false,
        limitations: ['Chỉ phản ánh tại thời điểm tải gói'],
        distanceMeters: 250,
      ),
    ],
    hazardSources: [
      OfflineHazardSource(
        id: 'NCHMF',
        checkedAt: DateTime.utc(2026, 12, 22, 1, 0), // 08:00 UTC+7
        validUntil: DateTime.utc(
          2026,
          12,
          22,
          4,
          0,
        ), // 11:00 UTC+7 -> expired at 12:00
        outcome: OfflineHazardOutcome.activeAlerts,
      ),
    ],
  );

  final sampleGpsFresh = LocalGpsLog(
    id: 'gps-1',
    tripId: tripId,
    eventTime: DateTime.utc(2026, 12, 22, 4, 55), // 5 min ago -> FRESH
    latitude: 16.12151,
    longitude: 108.27314,
    accuracyMeters: 10,
    configVersion: 'v1',
    syncState: GpsLogSyncState.pending,
  );

  final sampleGpsStale = LocalGpsLog(
    id: 'gps-old',
    tripId: tripId,
    eventTime: DateTime.utc(2026, 12, 22, 4, 20), // 40 min ago -> STALE
    latitude: 16.12000,
    longitude: 108.27000,
    accuracyMeters: 15,
    configVersion: 'v1',
    syncState: GpsLogSyncState.pending,
  );

  final sampleArrivals = CheckpointArrivalRecord(
    tripId: tripId,
    userId: accountId,
    context: const CheckpointArrivalContext(
      tripId: tripId,
      routeId: 'route-1',
      routeVersion: 'rv1',
      packageId: 'pkg-sontra-v3',
      packageVersion: '3',
      checkpoints: [
        RouteCheckpoint(
          id: 'cp-1',
          latitude: 16.120,
          longitude: 108.270,
          name: 'Cổng rừng Sơn Trà',
          order: 1,
        ),
        RouteCheckpoint(
          id: 'cp-2',
          latitude: 16.125,
          longitude: 108.275,
          name: 'Cây Đa Ngàn Năm',
          order: 2,
        ),
      ],
    ),
    arrivals: [
      LocalCheckpointArrival(
        id: 'arr-1',
        tripId: tripId,
        checkpointId: 'cp-1',
        routeId: 'route-1',
        routeVersion: 'rv1',
        packageId: 'pkg-sontra-v3',
        packageVersion: '3',
        detectedOffline: true,
        samples: const [],
        confirmedAt: DateTime.utc(2026, 12, 22, 1, 5), // 08:05 UTC+7
        syncState: CheckpointSyncState.pending,
      ),
    ],
  );

  group('asksAboutOfflineRealtime', () {
    test('distinguishes guidance, time expressions and live conditions', () {
      for (final question in [
        'Nước dâng nhanh, làm gì bây giờ?',
        'Bị bỏng giờ làm sao?',
        'Trú mưa dưới cây có an toàn không?',
        'Đi rừng mùa mưa nên mang gì?',
        'Trời mưa nên chuẩn bị gì khi trekking?',
        'Chọn áo mưa đi rừng thế nào?',
        'Dấu hiệu cảnh báo sạt lở là gì?',
        'Cách gửi vị trí cho cứu hộ khi lạc đường?',
      ]) {
        expect(asksAboutOfflineRealtime(question), isFalse, reason: question);
      }
      for (final question in [
        'Gió mạnh không?',
        'Mùa mưa hôm nay có mưa không?',
        'Dự báo trời mưa nên mang gì khi đi rừng?',
        'Cần áo mưa không, có gió lớn không?',
        'Bây giờ có mưa không?',
        'Giờ tôi đang ở đâu?',
        'Có cảnh báo sạt lở mới không?',
      ]) {
        expect(asksAboutOfflineRealtime(question), isTrue, reason: question);
      }
    });

    test('recognizes weather, GPS, checkpoint progress, and alert queries', () {
      expect(asksAboutOfflineRealtime('Thời tiết hôm nay thế nào?'), isTrue);
      expect(
        asksAboutOfflineRealtime('Vị trí hiện tại của tôi ở đâu?'),
        isTrue,
      );
      expect(
        asksAboutOfflineRealtime('Điểm checkpoint tiếp theo là gì?'),
        isTrue,
      );
      expect(
        asksAboutOfflineRealtime('Chuyến này có cảnh báo gì không?'),
        isTrue,
      );
      expect(asksAboutOfflineRealtime('Tôi có đang lệch tuyến không?'), isTrue);
    });

    test(
      'does not hijack savedCheckpointQuestionV1 or survival/first-aid queries',
      () {
        expect(
          asksAboutOfflineRealtime('Gói đã lưu có bao nhiêu điểm dừng?'),
          isFalse,
        );
        expect(
          asksAboutOfflineRealtime('Bị rắn cắn trên đường đi sơ cứu thế nào?'),
          isFalse,
        );
        expect(
          asksAboutOfflineRealtime('Cách lọc nước suối khi đi rừng?'),
          isFalse,
        );
      },
    );
  });

  group('resolveOfflineRealtimeAnswer', () {
    test(
      'reports local checkpoint progress and next stop with package version and UTC+7 timestamp',
      () {
        final answer = resolveOfflineRealtimeAnswer(
          'Điểm checkpoint tiếp theo là gì?',
          OfflineRealtimeSnapshot(
            accountId: accountId,
            now: now,
            tripSelection: sampleSelection,
            trip: sampleTrip,
            arrivals: sampleArrivals,
          ),
        );

        expect(answer, isNotNull);
        expect(answer!.snapshotVersion, 3);
        expect(answer.packageId, 'pkg-sontra-v3');
        expect(answer.localTrace?.path, 'OFFLINE_REALTIME_CONTEXT');
        expect(answer.text, contains('[Ngoại tuyến]'));
        expect(answer.text, contains('gói ngoại tuyến v3'));
        expect(answer.text, contains('1/3 điểm dừng'));
        expect(answer.text, contains('08:05'));
        expect(answer.text, contains('chưa đồng bộ mạng'));
        expect(answer.text, contains('Cây Đa Ngàn Năm'));
      },
    );

    test(
      'reports fresh local GPS and flags stale GPS (>15 min) + OFF_ROUTE status',
      () {
        final freshAnswer = resolveOfflineRealtimeAnswer(
          'Vị trí hiện tại của tôi ở đâu?',
          OfflineRealtimeSnapshot(
            accountId: accountId,
            now: now,
            tripSelection: sampleSelection,
            trip: sampleTrip,
            latestGps: sampleGpsFresh,
            deviation: const RouteDeviationRecord(
              navigation: RouteNavigationState.onRoute,
            ),
          ),
        );
        expect(freshAnswer!.text, contains('16.12151, 108.27314'));
        expect(freshAnswer.text, contains('11:55'));
        expect(freshAnswer.text, contains('chưa đồng bộ mạng'));
        expect(freshAnswer.text, isNot(contains('đã cũ')));

        final staleOffRoute = resolveOfflineRealtimeAnswer(
          'Tôi có đang lệch tuyến không?',
          OfflineRealtimeSnapshot(
            accountId: accountId,
            now: now,
            tripSelection: sampleSelection,
            trip: sampleTrip,
            latestGps: sampleGpsStale,
            deviation: const RouteDeviationRecord(
              navigation: RouteNavigationState.offRoute,
            ),
          ),
        );
        expect(staleOffRoute!.text, contains('CẢNH BÁO LỆCH TUYẾN'));
        expect(staleOffRoute.text, contains('đã cũ'));
        expect(staleOffRoute.text, contains('40 phút trước'));
      },
    );

    test(
      'discloses offline limitation without guessing weather and flags expired snapshot hazards',
      () {
        final answer = resolveOfflineRealtimeAnswer(
          'Thời tiết hiện tại thế nào?',
          OfflineRealtimeSnapshot(
            accountId: accountId,
            now: now,
            tripSelection: sampleSelection,
            trip: sampleTrip,
          ),
        );

        expect(answer, isNotNull);
        expect(answer!.text, contains('[Ngoại tuyến]'));
        expect(
          answer.text,
          contains('không thể cập nhật dữ liệu thời tiết trực tiếp'),
        );
        expect(answer.text, contains('không suy đoán'));
        expect(answer.text, contains('NCHMF'));
        expect(answer.text, contains('08:00'));
        expect(answer.text, contains('ĐÃ HẾT HẠN'));
      },
    );

    test(
      'discloses offline limitation for live alerts while listing bundled warnings',
      () {
        final answer = resolveOfflineRealtimeAnswer(
          'Chuyến này có cảnh báo mới nào không?',
          OfflineRealtimeSnapshot(
            accountId: accountId,
            now: now,
            tripSelection: sampleSelection,
            trip: sampleTrip,
          ),
        );

        expect(answer, isNotNull);
        expect(answer!.text, contains('[Ngoại tuyến]'));
        expect(answer.text, contains('không thể nhận thông báo khẩn cấp mới'));
        expect(answer.text, contains('không suy đoán'));
        expect(answer.text, contains('sạt lở nhẹ'));
        expect(answer.text, contains('ĐÃ HẾT HẠN'));
      },
    );

    test(
      'isolates accounts (fail-closed) when tripSelection belongs to another user',
      () {
        final answer = resolveOfflineRealtimeAnswer(
          'Vị trí hiện tại của tôi ở đâu?',
          OfflineRealtimeSnapshot(
            accountId: otherAccountId,
            now: now,
            tripSelection: sampleSelection, // belongs to accountId!
            trip: sampleTrip,
            latestGps: sampleGpsFresh,
          ),
        );

        expect(answer, isNotNull);
        expect(answer!.snapshotVersion, isNull);
        expect(answer.text, isNot(contains('16.12151')));
        expect(answer.text, contains('Chưa tìm thấy gói chuyến đi đã lưu'));
      },
    );
  });

  group(
    'SurvivalChatController offline realtime integration (0 network calls)',
    () {
      test(
        'answers weather, GPS, checkpoint, and alert questions offline with zero HTTP calls',
        () async {
          final api = _CountingChatApi();
          final container = ProviderContainer(
            overrides: [
              authControllerProvider.overrideWith(
                () => _StaticAuthController(
                  const AuthUser(
                    id: accountId,
                    email: 'camper@ctms.local',
                    role: UserRole.camper,
                    roles: [UserRole.camper],
                    fullName: 'Camper',
                  ),
                ),
              ),
              connectivitySourceProvider.overrideWithValue(
                _OfflineOnlyConnectivity(),
              ),
              survivalChatApiProvider.overrideWithValue(api),
              survivalLocalModelProvider.overrideWithValue(
                SurvivalLocalModel(enabled: false),
              ),
              survivalOfflineKnowledgeStoreProvider.overrideWithValue(
                _EmptyOfflineKnowledgeStore(),
              ),
              resolveSurvivalTripProvider.overrideWithValue(
                (String acc, {required bool online}) async =>
                    acc == accountId ? sampleSelection : null,
              ),
              offlineTripProvider(
                sampleSelection,
              ).overrideWith((ref) async => sampleTrip),
              gpsLogStoreProvider.overrideWithValue(
                _InMemoryGpsStore({
                  tripId: [sampleGpsFresh],
                }),
              ),
              checkpointArrivalStoreProvider.overrideWithValue(
                _InMemoryCheckpointStore({tripId: sampleArrivals}),
              ),
              routeDeviationStoreProvider.overrideWithValue(
                _InMemoryDeviationStore({
                  tripId: const RouteDeviationRecord(
                    navigation: RouteNavigationState.offRoute,
                  ),
                }),
              ),
            ],
          );
          addTearDown(container.dispose);

          // Ensure auth async notifier finishes loading
          await container.read(authControllerProvider.future);

          final controller = container.read(
            survivalChatControllerProvider.notifier,
          );

          Future<SurvivalChatTurn> askAndWait(String q) async {
            expect(controller.send(q), isTrue);
            for (var i = 0; i < 40; i++) {
              await Future<void>.delayed(const Duration(milliseconds: 10));
              final turns = container.read(survivalChatControllerProvider);
              if (turns.isNotEmpty && !turns.last.pending) return turns.last;
            }
            fail('Timed out waiting for offline reply to: $q');
          }

          final weatherTurn = await askAndWait('Thời tiết hôm nay sao?');
          expect(
            weatherTurn.failure,
            isNull,
            reason: 'failure=${weatherTurn.failure?.message}',
          );
          expect(weatherTurn.answer?.text, contains('[Ngoại tuyến]'));
          expect(weatherTurn.answer?.text, contains('không suy đoán'));
          expect(
            weatherTurn.answer?.localTrace?.path,
            'OFFLINE_REALTIME_CONTEXT',
          );

          final gpsTurn = await askAndWait('Tôi đang ở đâu?');
          expect(gpsTurn.answer?.text, contains('16.12151, 108.27314'));
          expect(gpsTurn.answer?.text, contains('CẢNH BÁO LỆCH TUYẾN'));

          final cpTurn = await askAndWait('Điểm tiếp theo là gì?');
          expect(cpTurn.answer?.text, contains('1/3 điểm dừng'));
          expect(cpTurn.answer?.text, contains('Cây Đa Ngàn Năm'));

          final alertTurn = await askAndWait('Có cảnh báo gì không?');
          expect(
            alertTurn.answer?.text,
            contains('không thể nhận thông báo khẩn cấp mới'),
          );
          expect(alertTurn.answer?.text, contains('sạt lở nhẹ'));

          // Emergency triage still runs BEFORE offline realtime lookup
          final emergencyTurn = await askAndWait(
            'Bạn tôi bất tỉnh không thở được, vị trí ở đâu?',
          );
          expect(emergencyTurn.failure?.emergency, isTrue);

          // Zero network requests across all offline turns
          expect(api.networkCalls, 0);
        },
      );
    },
  );
}
