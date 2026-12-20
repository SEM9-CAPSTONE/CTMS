import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/api/api_exception.dart';
import 'package:mobile/features/group_status/data/group_status_api.dart';
import 'package:mobile/features/group_status/data/group_status_store.dart';
import 'package:mobile/features/group_status/domain/group_status.dart';

final networkFailure = ApiException(
  'Connection refused',
  kind: ApiExceptionKind.network,
);

Map<String, Object?> groupMember(
  String id,
  String name, {
  String status = 'joined',
  bool lost = false,
  String? stop,
  String? leave,
  Map<String, String> arrivals = const {},
}) => {
  'memberId': id,
  'displayName': name,
  'memberStatus': status,
  'deviceLoss': lost
      ? {
          'id': 'loss-$id',
          'memberId': id,
          'reason': 'lost',
          'reportedAt': '2026-12-10T03:00:00Z',
        }
      : null,
  'journeyStop': stop == null
      ? null
      : {
          'id': 'stop-$id',
          'status': stop,
          'stoppedAt': '2026-12-10T03:00:00Z',
          'receiverName': stop == 'handed_over' ? 'Trạm y tế Thọ Quang' : null,
          'resolvedAt': stop == 'handed_over' ? '2026-12-10T04:00:00Z' : null,
        },
  'earlyLeave': leave == null ? null : earlyLeaveJson(status: leave),
  'arrivals': [
    for (final entry in arrivals.entries)
      {'checkpointId': entry.key, 'source': entry.value},
  ],
};

Map<String, Object?> earlyLeaveJson({
  String status = 'pending',
  String? declineReason,
}) => {
  'id': 'leave-1',
  'status': status,
  'reason': 'Công ty có việc gấp',
  'emergencyPhone': '0905123456',
  'committedAt': '2026-12-20T03:00:00Z',
  'resolvedAt': status == 'pending' ? null : '2026-12-20T03:10:00Z',
  'resolvedByName': status == 'pending' ? null : 'Nguyễn Minh Sơn',
  'declineReason': declineReason,
};

Map<String, Object?> groupJson({
  int openSos = 0,
  List<Map<String, Object?>>? members,
}) => {
  'openSosCount': openSos,
  'checkpoints': [
    {'checkpointId': 'cp-1', 'name': 'Trạm nghỉ suối Đá', 'type': 'start'},
    {'checkpointId': 'cp-2', 'name': 'Đỉnh Bàn Cờ', 'type': 'finish'},
  ],
  'members':
      members ??
      [
        groupMember('member-1', 'Phạm Thu Trang'),
        groupMember('member-2', 'Vũ Đức Anh'),
      ],
};

class FakeGroupStatusApi implements GroupStatusApi {
  FakeGroupStatusApi([Map<String, Object?>? group])
    : group = group ?? groupJson();
  Map<String, Object?> group;
  Object? fetchFailure;
  Object? sendFailure;
  final sent = <GroupAction>[];
  final recovered = <String>[];

  @override
  Future<GroupStatus> fetch(String accountId, String tripId) async {
    if (fetchFailure != null) throw fetchFailure!;
    return GroupStatus.fromJson(group);
  }

  @override
  Future<void> send(String accountId, String tripId, GroupAction action) async {
    if (sendFailure != null) throw sendFailure!;
    sent.add(action);
  }

  @override
  Future<void> recoverDevice(
    String accountId,
    String tripId,
    String lossId,
  ) async => recovered.add(lossId);

  /// Request id to the decline reason, or null for an approval.
  final decided = <String, String?>{};

  @override
  Future<void> decideEarlyLeave(
    String accountId,
    String tripId,
    String requestId, {
    String? declineReason,
  }) async {
    if (sendFailure != null) throw sendFailure!;
    decided[requestId] = declineReason;
  }

  final resumed = <String>[];

  @override
  Future<void> resumeJourney(
    String accountId,
    String tripId,
    String stopId,
  ) async => resumed.add(stopId);
}

class MemoryGroupStatusStore implements GroupStatusStore {
  SavedGroupStatus value = const SavedGroupStatus();
  bool failWrites = false;

  @override
  Future<SavedGroupStatus> read(String accountId, String tripId) async => value;

  @override
  Future<void> write(
    String accountId,
    String tripId,
    SavedGroupStatus value,
  ) async {
    if (failWrites) throw StateError('Disk full');
    this.value = value;
  }
}

/// Opens the roll call, marks everyone safe and confirms.
Future<void> endTripWithEveryoneSafe(WidgetTester tester) async {
  await tester.ensureVisible(find.text('Kết thúc chuyến đi'));
  await tester.pumpAndSettle();
  await tester.tap(find.text('Kết thúc chuyến đi'));
  await tester.pumpAndSettle();
  final chips = find.widgetWithText(ChoiceChip, 'Có mặt an toàn');
  for (var i = 0; i < chips.evaluate().length; i++) {
    if (!tester.widget<ChoiceChip>(chips.at(i)).selected) {
      await tester.tap(chips.at(i));
      await tester.pumpAndSettle();
    }
  }
  await tester.tap(find.text('Kết thúc chuyến đi'));
  await tester.pumpAndSettle();
  await tester.tap(find.widgetWithText(FilledButton, 'Kết thúc chuyến đi'));
  await tester.pumpAndSettle();
}
