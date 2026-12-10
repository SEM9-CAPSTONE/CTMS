import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/api/api_exception.dart';
import 'package:mobile/features/group_status/application/group_status_controller.dart';
import 'package:mobile/features/group_status/domain/group_status.dart';

import 'group_status_fakes.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  late FakeGroupStatusApi api;
  late MemoryGroupStatusStore store;

  GroupStatusController open() {
    final controller = GroupStatusController(
      accountId: 'porter',
      tripId: 'trip',
      api: api,
      store: store,
      pollInterval: const Duration(hours: 1),
    );
    addTearDown(controller.dispose);
    return controller;
  }

  final at = DateTime.utc(2026, 12, 10, 3);
  GroupAction loss() => GroupAction.deviceLoss(
    id: 'loss',
    memberId: 'member-1',
    reason: DeviceLossReason.damaged,
    note: ' Rơi xuống suối ',
    at: at,
  );
  GroupAction arrival() => GroupAction.arrival(
    id: 'arrival',
    memberId: 'member-1',
    checkpointId: 'cp-1',
    at: at,
    coordinates: [108.22, 16.1],
  );

  setUp(() {
    api = FakeGroupStatusApi();
    store = MemoryGroupStatusStore();
  });

  test('sends what the Porter verified', () async {
    expect(await open().submit(loss()), (GroupActionResult.sent, null));
    expect(api.sent.single.payload, {
      'id': 'loss',
      'memberId': 'member-1',
      'reason': 'damaged',
      'note': 'Rơi xuống suối',
      'verifiedInPerson': true,
      'reportedAt': '2026-12-10T03:00:00.000Z',
    });
    expect(store.value.pending, isEmpty);
  });

  test(
    'keeps actions without signal and sends them in order after a restart',
    () async {
      api
        ..sendFailure = networkFailure
        ..fetchFailure = networkFailure;
      final offline = GroupStatusController(
        accountId: 'porter',
        tripId: 'trip',
        api: api,
        store: store,
        pollInterval: const Duration(hours: 1),
      );
      expect((await offline.submit(loss())).$1, GroupActionResult.saved);
      expect((await offline.submit(arrival())).$1, GroupActionResult.saved);
      offline.dispose();

      api
        ..sendFailure = null
        ..fetchFailure = null;
      final online = open();
      await online.ready;
      expect(api.sent.map((action) => action.id), ['loss', 'arrival']);
      expect(api.sent.map((action) => action.payload['capturedOffline']), [
        true,
        true,
      ]);
      expect(api.sent.last.payload['arrivedAt'], '2026-12-10T03:00:00.000Z');
      expect(online.pending, isEmpty);
      expect(store.value.pending, isEmpty);
    },
  );

  test('shows saved actions on the last known group while offline', () async {
    await open().ready;
    api
      ..sendFailure = networkFailure
      ..fetchFailure = networkFailure;
    final controller = open();
    await controller.submit(loss());
    await controller.submit(arrival());
    final member = controller.members.first;
    expect(member.deviceLoss?.pending, isTrue);
    expect(member.arrivals, {'cp-1': ArrivalSource.pending});
    expect(controller.error, contains('Chưa kết nối được máy chủ'));
  });

  test('drops a refused action and explains it in Vietnamese', () async {
    api.sendFailure = ApiException(
      'Conflict',
      statusCode: 409,
      errorData: {'code': 'TRIP_NOT_ONGOING'},
    );
    final controller = open();
    expect(await controller.submit(loss()), (
      GroupActionResult.refused,
      'Chuyến đi không còn diễn ra nên không ghi nhận được.',
    ));
    expect(controller.pending, isEmpty);
    expect(controller.refusals, isEmpty);
  });

  test('reports an action refused later in the background', () async {
    api
      ..sendFailure = networkFailure
      ..fetchFailure = networkFailure;
    final controller = open();
    await controller.submit(loss());
    api
      ..fetchFailure = null
      ..sendFailure = ApiException('Not found', statusCode: 404);
    await controller.refresh();
    expect(controller.pending, isEmpty);
    expect(controller.refusals.single, contains('không còn được phân công'));
    controller.dismissRefusals();
    expect(controller.refusals, isEmpty);
  });

  test('a handover saved without signal never carries an unknown field', () {
    final handover = GroupAction.handover(
      stopId: 'stop',
      memberId: 'member-1',
      receiver: JourneyStopReceiver.medical,
      receiverName: 'Trạm y tế',
      note: '',
      at: at,
    );
    final restored = GroupAction.fromJson(handover.offline().toJson());
    expect(restored.id, 'handover-stop');
    expect(restored.stopId, 'stop');
    expect(restored.payload, {
      'receiverType': 'medical',
      'receiverName': 'Trạm y tế',
      'handedOverAt': '2026-12-10T03:00:00.000Z',
    });
  });

  test('never claims success when the phone cannot save', () async {
    final controller = open();
    await controller.ready;
    store.failWrites = true;
    expect((await controller.submit(loss())).$1, GroupActionResult.refused);
    expect(api.sent, isEmpty);
  });
}
