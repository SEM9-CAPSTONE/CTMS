import '../../early_leave/domain/early_leave.dart';

typedef GroupJson = Map<String, Object?>;

GroupJson _json(Object? value) => Map<String, Object?>.from(value! as Map);
List<GroupJson> _list(Object? value) =>
    (value as List? ?? const []).map(_json).toList();

enum DeviceLossReason {
  lost('lost', 'Mất điện thoại'),
  damaged('damaged', 'Điện thoại hỏng'),
  outOfBattery('out_of_battery', 'Hết pin'),
  noGps('no_gps', 'Không bắt được GPS');

  const DeviceLossReason(this.code, this.label);
  final String code;
  final String label;

  static DeviceLossReason parse(Object? value) =>
      values.firstWhere((reason) => reason.code == value, orElse: () => lost);
}

class DeviceLoss {
  const DeviceLoss({
    required this.id,
    required this.reason,
    required this.reportedAt,
    this.pending = false,
  });

  factory DeviceLoss.fromJson(GroupJson json) => DeviceLoss(
    id: json['id'] as String,
    reason: DeviceLossReason.parse(json['reason']),
    reportedAt: json['reportedAt'] as String,
  );

  final String id;
  final DeviceLossReason reason;
  final String reportedAt;

  /// Saved on this phone, not yet received by the server.
  final bool pending;
}

enum JourneyStopReceiver {
  medical('medical', 'Y tế'),
  rescue('rescue', 'Cứu hộ'),
  host('host', 'Chủ chuyến'),
  family('family', 'Người nhà');

  const JourneyStopReceiver(this.code, this.label);
  final String code;
  final String label;
}

/// A member who cannot continue (BR-500).
class JourneyStop {
  const JourneyStop({
    required this.id,
    required this.waiting,
    required this.stoppedAt,
    this.receiverName,
    this.resolvedAt,
    this.pending = false,
  });

  factory JourneyStop.fromJson(GroupJson json) => JourneyStop(
    id: json['id'] as String,
    waiting: json['status'] == 'waiting',
    stoppedAt: json['stoppedAt'] as String,
    receiverName: json['receiverName'] as String?,
    resolvedAt: json['resolvedAt'] as String?,
  );

  final String id;

  /// Waiting for rescue; otherwise already handed over.
  final bool waiting;
  final String stoppedAt;
  final String? receiverName;
  final String? resolvedAt;

  /// Saved on this phone, not yet received by the server.
  final bool pending;
}

class GroupCheckpoint {
  GroupCheckpoint.fromJson(GroupJson json)
    : id = json['checkpointId'] as String,
      name = json['name'] as String,
      // Absent from a copy saved before the server sent it.
      _type = json['type'] as String?;
  final String id;
  final String name;
  final String? _type;

  bool get isStart => _type == 'start';
  bool get isFinish => _type == 'finish';
}

enum ArrivalSource {
  automatic('Điện thoại tự ghi nhận'),
  porterGroup('Porter xác nhận'),
  porterProxy('Porter xác nhận thay'),
  pending('Chờ gửi');

  const ArrivalSource(this.label);
  final String label;

  static ArrivalSource parse(Object? value) => switch (value) {
    'automatic' => automatic,
    'porter_proxy' => porterProxy,
    _ => porterGroup,
  };
}

class GroupMember {
  const GroupMember({
    required this.id,
    required this.name,
    required this.status,
    required this.arrivals,
    this.deviceLoss,
    this.journeyStop,
    this.earlyLeave,
  });

  factory GroupMember.fromJson(GroupJson json) {
    final name = (json['displayName'] as String?)?.trim() ?? '';
    return GroupMember(
      id: json['memberId'] as String,
      name: name.isEmpty ? 'Thành viên đi cùng đoàn' : name,
      status: json['memberStatus'] as String,
      deviceLoss: json['deviceLoss'] == null
          ? null
          : DeviceLoss.fromJson(_json(json['deviceLoss'])),
      journeyStop: json['journeyStop'] == null
          ? null
          : JourneyStop.fromJson(_json(json['journeyStop'])),
      earlyLeave: json['earlyLeave'] == null
          ? null
          : EarlyLeave.fromJson(_json(json['earlyLeave'])),
      arrivals: {
        for (final arrival in _list(json['arrivals']))
          arrival['checkpointId'] as String: ArrivalSource.parse(
            arrival['source'],
          ),
      },
    );
  }

  final String id;
  final String name;
  final String status;
  final DeviceLoss? deviceLoss;
  final JourneyStop? journeyStop;

  /// A request to leave that awaits the Porter, or was approved.
  final EarlyLeave? earlyLeave;

  /// Checkpoint id to how the arrival is known.
  final Map<String, ArrivalSource> arrivals;

  bool get joined => status == 'joined';
  bool get awaitingRescue => journeyStop?.waiting ?? false;
  bool get askingToLeave => earlyLeave?.pending ?? false;

  GroupMember withPending({
    DeviceLoss? deviceLoss,
    JourneyStop? journeyStop,
    Iterable<String> checkpointIds = const [],
  }) => GroupMember(
    id: id,
    name: name,
    status: status,
    deviceLoss: this.deviceLoss ?? deviceLoss,
    journeyStop: journeyStop ?? this.journeyStop,
    earlyLeave: earlyLeave,
    arrivals: {
      for (final id in checkpointIds) id: ArrivalSource.pending,
      ...arrivals,
    },
  );
}

class GroupStatus {
  GroupStatus.fromJson(this.source)
    : openSosCount = (source['openSosCount'] as num?)?.toInt() ?? 0,
      checkpoints = _list(
        source['checkpoints'],
      ).map(GroupCheckpoint.fromJson).toList(),
      members = _list(source['members']).map(GroupMember.fromJson).toList();

  final GroupJson source;
  final int openSosCount;
  final List<GroupCheckpoint> checkpoints;
  final List<GroupMember> members;

  /// Members the Porter must account for before ending the Trip.
  List<GroupMember> get accountable => members
      .where((member) => member.joined || member.status == 'registered')
      .toList();
}

enum GroupActionKind { deviceLoss, arrival, incident, journeyStop, handover }

/// A Porter action kept on the phone until the server accepts it.
class GroupAction {
  const GroupAction({
    required this.kind,
    required this.memberId,
    required this.payload,
    this.checkpointId,
    this.stopId,
  });

  factory GroupAction.deviceLoss({
    required String id,
    required String memberId,
    required DeviceLossReason reason,
    required String note,
    required DateTime at,
  }) => GroupAction(
    kind: GroupActionKind.deviceLoss,
    memberId: memberId,
    payload: {
      'id': id,
      'memberId': memberId,
      'reason': reason.code,
      if (note.trim().isNotEmpty) 'note': note.trim(),
      'verifiedInPerson': true,
      'reportedAt': at.toUtc().toIso8601String(),
    },
  );

  /// [coordinates] is `[longitude, latitude]` of the Porter, absent when unknown.
  factory GroupAction.arrival({
    required String id,
    required String memberId,
    required String checkpointId,
    required DateTime at,
    List<double>? coordinates,
  }) => GroupAction(
    kind: GroupActionKind.arrival,
    memberId: memberId,
    checkpointId: checkpointId,
    payload: {
      'syncId': id,
      'memberIds': [memberId],
      'arrivedAt': at.toUtc().toIso8601String(),
      if (coordinates != null)
        'location': {'type': 'Point', 'coordinates': coordinates},
    },
  );

  /// An injury or illness report naming the member.
  factory GroupAction.incident({
    required String id,
    required String memberId,
    required String category,
    required String severity,
    required String description,
    required DateTime at,
    GroupJson? location,
  }) => GroupAction(
    kind: GroupActionKind.incident,
    memberId: memberId,
    payload: {
      'id': id,
      'memberId': memberId,
      'category': category,
      'severity': severity,
      'description': description.trim(),
      'occurredAt': at.toUtc().toIso8601String(),
      'location': location,
    },
  );

  /// Must be queued after the [GroupAction.incident] it refers to.
  factory GroupAction.journeyStop({
    required String id,
    required String memberId,
    required String incidentId,
    required DateTime at,
  }) => GroupAction(
    kind: GroupActionKind.journeyStop,
    memberId: memberId,
    payload: {
      'id': id,
      'incidentId': incidentId,
      'stoppedAt': at.toUtc().toIso8601String(),
    },
  );

  factory GroupAction.handover({
    required String stopId,
    required String memberId,
    required JourneyStopReceiver receiver,
    required String receiverName,
    required String note,
    required DateTime at,
  }) => GroupAction(
    kind: GroupActionKind.handover,
    memberId: memberId,
    stopId: stopId,
    payload: {
      'receiverType': receiver.code,
      'receiverName': receiverName.trim(),
      if (note.trim().isNotEmpty) 'note': note.trim(),
      'handedOverAt': at.toUtc().toIso8601String(),
    },
  );

  factory GroupAction.fromJson(GroupJson json) => GroupAction(
    kind: GroupActionKind.values.byName(json['kind'] as String),
    memberId: json['memberId'] as String,
    checkpointId: json['checkpointId'] as String?,
    stopId: json['stopId'] as String?,
    payload: _json(json['payload']),
  );

  final GroupActionKind kind;
  final String memberId;
  final String? checkpointId;

  /// The journey stop a [GroupActionKind.handover] resolves.
  final String? stopId;
  final GroupJson payload;

  String get id =>
      (payload['id'] ?? payload['syncId'] ?? 'handover-$stopId') as String;

  /// A handover carries only its own time; the API has no offline marker for it.
  GroupAction offline() => kind == GroupActionKind.handover
      ? this
      : GroupAction(
          kind: kind,
          memberId: memberId,
          checkpointId: checkpointId,
          payload: {...payload, 'capturedOffline': true},
        );

  GroupJson toJson() => {
    'kind': kind.name,
    'memberId': memberId,
    'checkpointId': checkpointId,
    'stopId': stopId,
    'payload': payload,
  };
}
