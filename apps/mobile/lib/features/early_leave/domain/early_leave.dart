typedef EarlyLeaveJson = Map<String, Object?>;

EarlyLeaveJson _json(Object? value) => Map<String, Object?>.from(value! as Map);

enum EarlyLeaveStatus {
  pending,
  approved,
  declined,
  withdrawn;

  static EarlyLeaveStatus parse(Object? value) =>
      values.firstWhere((status) => status.name == value);
}

/// A Camper's request to leave the group by choice (BR-501).
class EarlyLeave {
  EarlyLeave.fromJson(EarlyLeaveJson json)
    : id = json['id'] as String,
      status = EarlyLeaveStatus.parse(json['status']),
      reason = json['reason'] as String,
      emergencyPhone = json['emergencyPhone'] as String,
      committedAt = json['committedAt'] as String,
      resolvedAt = json['resolvedAt'] as String?,
      resolvedByName = json['resolvedByName'] as String?,
      declineReason = json['declineReason'] as String?;

  final String id;
  final EarlyLeaveStatus status;
  final String reason;
  final String emergencyPhone;
  final String committedAt;
  final String? resolvedAt;
  final String? resolvedByName;
  final String? declineReason;

  bool get pending => status == EarlyLeaveStatus.pending;
}

typedef CommitmentItem = ({String code, String text});

/// The terms the server currently asks a Camper to accept.
class EarlyLeaveCommitment {
  EarlyLeaveCommitment.fromJson(EarlyLeaveJson json)
    : version = json['version'] as String,
      items = [
        for (final item in (json['items'] as List).map(_json))
          (code: item['code'] as String, text: item['text'] as String),
      ];

  final String version;
  final List<CommitmentItem> items;
}

class EarlyLeaveContext {
  EarlyLeaveContext.fromJson(EarlyLeaveJson json)
    : blockedReason = json['blockedReason'] as String?,
      commitment = EarlyLeaveCommitment.fromJson(_json(json['commitment'])),
      request = json['request'] == null
          ? null
          : EarlyLeave.fromJson(_json(json['request']));

  /// Why the Camper cannot ask now, or null when they can.
  final String? blockedReason;
  final EarlyLeaveCommitment commitment;

  /// The Camper's latest request.
  final EarlyLeave? request;
}

/// `0905 123 456` and `0905.123.456` are the same number; null when it is not a phone number.
String? normalizePhone(String value) {
  final phone = value.replaceAll(RegExp(r'[\s.\-()]'), '');
  return RegExp(r'^(0|\+84)\d{9,10}$').hasMatch(phone) ? phone : null;
}
