import 'dart:convert';

import 'emergency_safety_policy_data.dart';

enum BaselineDisposition { emergency, incidentReport, hold }

final _baseline =
    jsonDecode(emergencyBaselinePolicyJson) as Map<String, dynamic>;
final _unicode = (jsonDecode(emergencySafetyUnicodeJson) as Map)
    .cast<String, String>();

String get baselinePolicyVersion => _baseline['version'] as String;
const baselineProtocolId = 'emergency-baseline-escalation';
const incidentReportClarificationId = 'incident_report';

String joinIncidentContinuation(String question) => question.replaceAllMapped(
  RegExp(
    r'(^|\s)(ngã|nga|té|te|fell)\s*[,;]\s*(?=(?:(?:bất tỉnh|bat tinh|bấc tỉnh|bac tinh|mất ý thức|mat y thuc|unconscious|unresponsive)\b|(?![^.!?;,\n]{0,120}(?:điện thoại|dien thoai|phone|nhắn tin|nhan tin))(?:gọi|goi|lay|not responding)\b))',
    caseSensitive: false,
    unicode: true,
  ),
  (match) => '${match[1]}${match[2]} ',
);

bool currentSafetyReview(Object? value, DateTime now) {
  if (value is! Map || value['status'] != 'APPROVED') return false;
  final reviewer = value['reviewer'];
  final approval = value['approvedAt'];
  final expiry = value['expiresAt'];
  final references = value['sourceReferences'];
  final approvedAt = approval is String ? DateTime.tryParse(approval) : null;
  final expiresAt = expiry is String ? DateTime.tryParse(expiry) : null;
  return reviewer is String &&
      reviewer.trim().isNotEmpty &&
      approvedAt != null &&
      expiresAt != null &&
      !approvedAt.isAfter(now) &&
      expiresAt.isAfter(now) &&
      references is List &&
      references.isNotEmpty &&
      references.every((value) => value is String && value.trim().isNotEmpty);
}

Map<String, dynamic>? approvedBaselineCopy(String locale, {DateTime? now}) {
  if (!emergencyBaselineReleaseApproved ||
      !currentSafetyReview(_baseline['review'], now ?? DateTime.now())) {
    return null;
  }
  final locales = _baseline['locales'] as Map;
  return locales[locale.split('-').first == 'en' ? 'en' : 'vi']
      as Map<String, dynamic>;
}

BaselineDisposition? baselineDisposition(String question) {
  final text = question
      .toLowerCase()
      .split('')
      .map((char) => _unicode[char] ?? char)
      .join()
      .replaceAll(RegExp(r'[\u0300-\u036f]'), '')
      .replaceAll('đ', 'd');
  final clauses = joinIncidentContinuation(text).split(
    RegExp(
      r'[.!?;,\n。！？；，]+|\b(?:but|however|nhung|tuy nhien)\b|\b(?:and (?=now\b)|va (?=bay gio\b))',
    ),
  );
  Iterable<String> phrases(String key) =>
      (_baseline[key] as List).cast<String>();
  var hold = false;
  for (final clause in clauses) {
    final words = ' ${clause.replaceAll(RegExp(r'[^a-z0-9]+'), ' ').trim()} ';
    bool contains(String key) =>
        phrases(key).any((phrase) => words.contains(' $phrase '));
    if (contains('personalized')) hold = true;
    final nonActive =
        phrases('nonActive').any((phrase) => words.startsWith(' $phrase ')) ||
        [
          'yesterday',
          'hom qua',
          'da het',
        ].any((phrase) => words.contains(' $phrase '));
    if (nonActive && !contains('current')) {
      if (contains('contextual') &&
          RegExp(r'\b(?:not sure if|khong ro|khong chac)\b').hasMatch(words)) {
        hold = true;
      }
      continue;
    }
    bool affirmative(String key) => phrases(key).any((phrase) {
      final match = ' $phrase ';
      for (
        var at = words.indexOf(match);
        at >= 0;
        at = words.indexOf(match, at + 1)
      ) {
        final before = words.substring(0, at).trimRight();
        if (!phrases(
          'negation',
        ).any((negative) => before.endsWith(' $negative'))) {
          return true;
        }
      }
      return false;
    });
    if (affirmative('critical')) return BaselineDisposition.emergency;
    if (affirmative('contextual')) {
      if (contains('current')) return BaselineDisposition.emergency;
      hold = true;
    }
  }
  final report = text.replaceAll(RegExp(r'[^a-z0-9]+'), ' ').trim();
  if (phrases('incidentReports').contains(report)) {
    return BaselineDisposition.incidentReport;
  }
  return hold ? BaselineDisposition.hold : null;
}
