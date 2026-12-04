/// Describes the refund tiers a Camper gets when cancelling their own Booking.
///
/// Display only: the Booking's policy snapshot stays authoritative on the
/// server. Returns null when the policy is missing or in an unknown format.
List<String>? camperCancellationTiers(Object? policy) {
  if (policy is! Map) return null;

  final rawRules = policy['rules'];
  if (policy['version'] == 1 && rawRules is List && rawRules.isNotEmpty) {
    final rules = <({num minHours, num percent})>[];
    for (final raw in rawRules) {
      if (raw is! Map) return _textPolicy(policy);
      final minHours = raw['minHoursBeforeTrip'];
      final percent = raw['refundPercent'];
      if (minHours is! num ||
          percent is! num ||
          !minHours.isFinite ||
          !percent.isFinite ||
          minHours < 0 ||
          percent < 0 ||
          percent > 100) {
        return _textPolicy(policy);
      }
      rules.add((minHours: minHours, percent: percent));
    }
    rules.sort((a, b) => b.minHours.compareTo(a.minHours));

    return [
      for (var i = 0; i < rules.length; i++)
        '${_timing(rules[i].minHours, i == 0 ? null : rules[i - 1].minHours)}: '
            '${rules[i].percent == 0 ? 'không hoàn tiền' : 'hoàn ${_number(rules[i].percent)}%'}',
    ];
  }

  return _textPolicy(policy);
}

String _timing(num minHours, num? upper) {
  if (upper == null) {
    return minHours == 0
        ? 'Trước giờ khởi hành'
        : 'Trước giờ khởi hành ít nhất ${_number(minHours)} giờ';
  }
  return minHours == 0
      ? 'Dưới ${_number(upper)} giờ'
      : 'Từ ${_number(minHours)} đến dưới ${_number(upper)} giờ';
}

String _number(num value) =>
    value == value.roundToDouble() ? value.toInt().toString() : '$value';

List<String>? _textPolicy(Map<dynamic, dynamic> policy) {
  final text = policy['policy'];
  return text is String && text.trim().isNotEmpty ? [text.trim()] : null;
}
