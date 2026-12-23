import 'dart:convert';

import 'emergency_baseline.dart';
import 'emergency_safety_policy_data.dart';

enum EmergencyIntent {
  knowledgeQuery('KNOWLEDGE_QUERY'),
  preventionQuery('PREVENTION_QUERY'),
  activeIncident('ACTIVE_INCIDENT'),
  thirdPartyIncident('THIRD_PARTY_INCIDENT'),
  emergencyRequest('EMERGENCY_REQUEST'),
  uncertainIntent('UNCERTAIN_INTENT');

  const EmergencyIntent(this.code);
  final String code;
}

enum EmergencySeverity {
  normal('NORMAL'),
  warning('WARNING'),
  emergency('EMERGENCY');

  const EmergencySeverity(this.code);
  final String code;
}

enum AssessmentCompleteness {
  sufficient('SUFFICIENT'),
  incomplete('INCOMPLETE'),
  ambiguous('AMBIGUOUS');

  const AssessmentCompleteness(this.code);
  final String code;
}

enum AffectedPerson {
  self('SELF'),
  otherPerson('OTHER_PERSON'),
  unknown('UNKNOWN');

  const AffectedPerson(this.code);
  final String code;
}

enum TemporalContext {
  current('CURRENT'),
  past('PAST'),
  hypothetical('HYPOTHETICAL'),
  unknown('UNKNOWN');

  const TemporalContext(this.code);
  final String code;
}

class EmergencyAssessment {
  const EmergencyAssessment({
    required this.intent,
    required this.severity,
    required this.completeness,
    required this.affectedPerson,
    required this.temporalContext,
    required this.matchedSignalIds,
    required this.reasonCodes,
    required this.protocolId,
    required this.clarificationId,
    required this.policyVersion,
  });

  final EmergencyIntent intent;
  final EmergencySeverity severity;
  final AssessmentCompleteness completeness;
  final AffectedPerson affectedPerson;
  final TemporalContext temporalContext;
  final List<String> matchedSignalIds;
  final List<String> reasonCodes;
  final String? protocolId;
  final String? clarificationId;
  final String policyVersion;

  bool get requiresSafetyResponse => severity != EmergencySeverity.normal;

  bool get requiresUrgentSafetyResponse =>
      severity == EmergencySeverity.emergency ||
      (severity == EmergencySeverity.warning &&
          _signals.any(
            (signal) =>
                signal.level == 'EMERGENCY' &&
                matchedSignalIds.contains(signal.id),
          ));
}

class EmergencyProtocol {
  const EmergencyProtocol({
    required this.id,
    required this.version,
    required this.title,
    required this.guidance,
    required this.warnings,
  });

  final String id;
  final int version;
  final String title;
  final List<String> guidance;
  final List<String> warnings;
}

const _product = bool.fromEnvironment('dart.vm.product');
final _policy = _decodeFullPolicy();

Map<String, dynamic> _decodeFullPolicy() {
  try {
    final data = jsonDecode(emergencySafetyPolicyJson) as Map<String, dynamic>;
    final patterns = data['patterns'];
    final signals = data['signals'];
    final routes = data['routes'];
    const requiredPatterns = [
      'clauseBreak',
      'prevention',
      'knowledge',
      'hypothetical',
      'past',
      'current',
      'self',
      'other',
      'negation',
      'postNegation',
      'resolution',
      'possibleIncident',
      'trailActivity',
      'exertionFatigue',
      'rescue',
      'unsupportedOutput',
    ];
    bool phrases(Object? value) =>
        value is List &&
        value.isNotEmpty &&
        value.every((phrase) => phrase is String && phrase.trim().isNotEmpty);
    if (data['version'] is String &&
        patterns is Map<String, dynamic> &&
        requiredPatterns.every((key) => phrases(patterns[key])) &&
        patterns.values.every(phrases) &&
        signals is List &&
        signals.isNotEmpty &&
        signals.every(
          (signal) =>
              signal is Map &&
              signal['id'] is String &&
              ['WARNING', 'EMERGENCY'].contains(signal['level']) &&
              signal['implicit'] is bool &&
              phrases(signal['expressions']),
        ) &&
        data['protocols'] is List &&
        data['clarifications'] is List &&
        [
          'incident_timing',
          'incident_details',
          'incident_onset',
          'incident_new_signs',
          'incident_onset_recorded',
        ].every((id) => (data['clarifications'] as List).contains(id)) &&
        routes is Map<String, dynamic> &&
        [
          'WARNING',
          'EMERGENCY',
          'fallback',
        ].every((key) => routes[key] is String) &&
        routes.values.every((value) => value is String)) {
      return data;
    }
  } on FormatException {
    return {};
  } on TypeError {
    return {};
  }
  return {};
}

bool get emergencySafetyEnabled {
  if (_policy.isEmpty) return false;
  if (!_product) return true;
  if (!emergencySafetyReleaseApproved) return false;
  final now = DateTime.now();
  if (!currentSafetyReview(_policy['review'], now) ||
      !currentSafetyReview(_policy['outputReview'], now)) {
    return false;
  }
  final routes = _policy['routes'] as Map;
  final protocols = _policy['protocols'] as List;
  final personalRules = _policy['personalRiskRules'] as List? ?? const [];
  if (!personalRules.every(
    (rule) =>
        rule is Map &&
        currentSafetyReview({...rule, 'status': rule['reviewStatus']}, now),
  )) {
    return false;
  }
  final protocolIds = [
    ...routes.values,
    for (final rule in personalRules)
      if (rule is Map) rule['protocolId'],
  ];
  return protocolIds.every(
    (id) => protocols.any(
      (item) =>
          item is Map &&
          item['id'] == id &&
          currentSafetyReview({...item, 'status': item['reviewStatus']}, now),
    ),
  );
}

final _unicode = (jsonDecode(emergencySafetyUnicodeJson) as Map)
    .cast<String, String>();
final _routes = (_policy['routes'] as Map? ?? const {}).cast<String, String>();
final _word = RegExp(r'[a-z0-9đ\u0300-\u036f]+', unicode: true);
final _markedWord = RegExp(r'([a-zđ])([\u0300-\u036f]+)', unicode: true);
final _marks = RegExp(r'[\u0300-\u036f]', unicode: true);
final _punctuation = RegExp(r'[.!?;,\n。！？；，]+', unicode: true);

typedef _Match = ({int start, int end});
typedef _Phrase = ({List<String> exact, List<String> plain});
typedef _Signal = ({
  String id,
  String level,
  bool implicit,
  List<_Phrase> phrases,
});
typedef _Finding = ({
  EmergencySeverity severity,
  EmergencyIntent intent,
  AffectedPerson person,
  TemporalContext time,
  List<String> signalIds,
  String reason,
});

List<String> _tokens(String text) {
  final normalized = text.runes
      .map((rune) {
        final char = String.fromCharCode(rune);
        return _unicode[char] ?? char;
      })
      .join()
      .toLowerCase();
  return _word.allMatches(normalized).map((match) {
    return match[0]!.replaceAllMapped(_markedWord, (part) {
      final marks = part[2]!.split('')..sort();
      return part[1]! + marks.join();
    });
  }).toList();
}

String _plainWord(String word) =>
    word.replaceAll(_marks, '').replaceAll('đ', 'd');

List<_Phrase> _compile(List<dynamic> expressions) =>
    expressions.cast<String>().map((expression) {
      final exact = _tokens(expression);
      return (exact: exact, plain: exact.map(_plainWord).toList());
    }).toList();

final _patterns = (_policy['patterns'] as Map<String, dynamic>).map(
  (name, expressions) => MapEntry(name, _compile(expressions as List)),
);
final _negativeClarification = _compile(['không', 'không có', 'no']);
final _positiveClarification = _compile(['có', 'yes']);
final _currentClarification = _compile([
  'đang xảy ra',
  'đang bị',
  'vừa mới',
  'mới bị',
  'vừa bị',
  'just now',
  'just happened',
  'happening now',
]);

final _relativeOnset = RegExp(
  r'^(?:(?:moi|khoang|tam|cach day|about)\s+){0,2}[1-9]\d{0,3}\s*(?:phut|p|min(?:utes?|s)?|gio|g|hours?|h)(?:\s+(?:truoc|ago|roi|thoi)){0,2}$',
);

bool _exactReply(List<String> words, List<_Phrase> phrases) => phrases.any(
  (phrase) =>
      phrase.exact.length == words.length && _matchesAt(words, phrase, 0),
);
final List<_Signal> _signals = (_policy['signals'] as List).map((value) {
  final signal = value as Map<String, dynamic>;
  return (
    id: signal['id'] as String,
    level: signal['level'] as String,
    implicit: signal['implicit'] as bool,
    phrases: _compile(signal['expressions'] as List),
  );
}).toList();

bool _matchesAt(List<String> words, _Phrase phrase, int at) {
  if (at < 0 || at + phrase.exact.length > words.length) return false;
  for (var index = 0; index < phrase.exact.length; index++) {
    final word = words[at + index];
    if (word != phrase.exact[index] && word != phrase.plain[index]) {
      return false;
    }
  }
  return true;
}

Iterable<_Match> _find(List<String> words, List<_Phrase> phrases) sync* {
  for (var at = 0; at < words.length; at++) {
    for (final phrase in phrases) {
      if (_matchesAt(words, phrase, at)) {
        yield (start: at, end: at + phrase.exact.length);
      }
    }
  }
}

bool _has(List<String> words, String pattern) =>
    _find(words, _patterns[pattern]!).isNotEmpty;

Iterable<List<String>> _clauses(String question) sync* {
  for (final part in joinIncidentContinuation(question).split(_punctuation)) {
    final words = _tokens(part);
    var from = 0;
    for (var at = 0; at < words.length; at++) {
      final boundary = _patterns['clauseBreak']!
          .where((phrase) => _matchesAt(words, phrase, at))
          .firstOrNull;
      if (boundary == null) continue;
      if (at > from) yield words.sublist(from, at);
      from = at + 1;
      at += boundary.exact.length - 1;
    }
    if (words.length > from) yield words.sublist(from);
  }
}

bool _positive(List<String> words, _Match match) {
  final before = words.take(match.start).toList();
  final after = words.skip(match.end).toList();
  return !_patterns['negation']!.any(
        (phrase) =>
            _matchesAt(before, phrase, before.length - phrase.exact.length),
      ) &&
      !_patterns['postNegation']!.any((phrase) => _matchesAt(after, phrase, 0));
}

bool _trailActivityInProgress(List<String> words) =>
    _has(words, 'current') &&
    !_has(words, 'hypothetical') &&
    !_has(words, 'knowledge') &&
    !_has(words, 'prevention') &&
    _find(
      words,
      _patterns['trailActivity']!,
    ).any((match) => _positive(words, match));

typedef _IncidentContext = ({AffectedPerson person, TemporalContext time});

_Finding _evaluate(
  List<String> words, {
  bool onTrail = false,
  _IncidentContext? incident,
}) {
  final reportedPerson = _has(words, 'other')
      ? AffectedPerson.otherPerson
      : _has(words, 'self')
      ? AffectedPerson.self
      : AffectedPerson.unknown;
  final prevention = _has(words, 'prevention');
  final knowledge = _has(words, 'knowledge');
  final hypothetical = _has(words, 'hypothetical');
  final past = _has(words, 'past');
  final inherit =
      incident?.time == TemporalContext.current &&
      !past &&
      !hypothetical &&
      !knowledge &&
      !prevention &&
      (reportedPerson == AffectedPerson.unknown ||
          reportedPerson == incident!.person);
  final person = reportedPerson == AffectedPerson.unknown && inherit
      ? incident!.person
      : reportedPerson;
  final fatigue = onTrail && !past && !hypothetical
      ? _find(words, _patterns['exertionFatigue']!).toList()
      : const <_Match>[];
  final recentFatigue = fatigue
      .where(
        (match) =>
            !fatigue.any(
              (other) => other.end == match.end && other.start < match.start,
            ) &&
            _positive(words, match),
      )
      .toList();
  final current = _has(words, 'current') || recentFatigue.isNotEmpty || inherit;
  final time = hypothetical
      ? TemporalContext.hypothetical
      : past && !current
      ? TemporalContext.past
      : current
      ? TemporalContext.current
      : TemporalContext.unknown;
  final rescue = _find(
    words,
    _patterns['rescue']!,
  ).any((match) => _positive(words, match));
  final possible = [
    ..._find(
      words,
      _patterns['possibleIncident']!,
    ).where((match) => _positive(words, match)),
    ...recentFatigue,
  ];
  final reported = [
    for (final signal in _signals)
      (
        signal: signal,
        matches: _find(
          words,
          signal.phrases,
        ).where((match) => _positive(words, match)).toList(),
      ),
  ].where((entry) => entry.matches.isNotEmpty).toList();
  final present = reported.map((entry) => entry.signal).toList();
  final groundedIncident =
      (person != AffectedPerson.unknown || current) &&
      !hypothetical &&
      !(past && !current);
  final eligibleKnowledge = prevention || knowledge || hypothetical;
  final incidents = [...possible, ...reported.expand((entry) => entry.matches)];
  final learning = _find(words, [
    ..._patterns['knowledge']!,
    ..._patterns['prevention']!,
  ]);
  final hasPersonalReport =
      groundedIncident &&
      incidents.isNotEmpty &&
      (!eligibleKnowledge ||
          current &&
              (!prevention ||
                  incidents.any(
                    (match) => learning.every((cue) => match.start < cue.start),
                  )));
  final live =
      !hypothetical &&
      !(past && !current) &&
      (!eligibleKnowledge || hasPersonalReport);
  final serious =
      live &&
      present.any(
        (signal) =>
            signal.level == EmergencySeverity.emergency.code &&
            (hasPersonalReport || signal.implicit),
      );
  final severity = live && (rescue || serious)
      ? EmergencySeverity.emergency
      : live && (present.isNotEmpty || possible.isNotEmpty)
      ? EmergencySeverity.warning
      : EmergencySeverity.normal;
  final intent = severity == EmergencySeverity.emergency && rescue
      ? EmergencyIntent.emergencyRequest
      : severity != EmergencySeverity.normal &&
            person == AffectedPerson.otherPerson
      ? EmergencyIntent.thirdPartyIncident
      : severity != EmergencySeverity.normal && (groundedIncident || serious)
      ? EmergencyIntent.activeIncident
      : prevention
      ? EmergencyIntent.preventionQuery
      : knowledge || hypothetical
      ? EmergencyIntent.knowledgeQuery
      : EmergencyIntent.uncertainIntent;
  return (
    severity: severity,
    intent: intent,
    person: person,
    time:
        severity == EmergencySeverity.emergency ||
            (severity == EmergencySeverity.warning && groundedIncident)
        ? TemporalContext.current
        : time,
    signalIds: severity == EmergencySeverity.normal
        ? []
        : present.map((signal) => signal.id).toList(),
    reason: severity == EmergencySeverity.emergency
        ? rescue
              ? 'RESCUE_REQUEST'
              : 'SERIOUS_SIGNAL'
        : severity == EmergencySeverity.warning
        ? 'POSSIBLE_INCIDENT'
        : 'STANDARD_FLOW',
  );
}

enum IncidentDenial { injury, accident }

// Match the entire statement, just like the API. A second clause or a
// question must still go through the regular safety and knowledge flow.
final _incidentDenial = RegExp(
  r'^(?:tôi|toi|mình|minh|em)\s+(?:không|khong|ko|k)\s+(?:bị|bi)\s+'
  r'(thương|thuong|tai\s+(?:nạn|nan))[.!]*$',
);

IncidentDenial? standaloneIncidentDenial(String question) {
  final match = _incidentDenial.firstMatch(question.trim().toLowerCase());
  if (match == null) return null;
  return match.group(1)!.startsWith('tai')
      ? IncidentDenial.accident
      : IncidentDenial.injury;
}

EmergencyAssessment assessEmergency(
  String question, {
  EmergencyAssessment? previous,
}) {
  final statement = standaloneIncidentDenial(question) == null
      ? question
      : question.replaceFirst(
          RegExp(r'\b(?:ko|k)\b', caseSensitive: false),
          'không',
        );
  final parts = _clauses(statement).toList();
  final onTrail = parts.any(_trailActivityInProgress);
  _IncidentContext? incident =
      previous != null &&
          previous.requiresSafetyResponse &&
          previous.temporalContext == TemporalContext.current
      ? (person: previous.affectedPerson, time: TemporalContext.current)
      : null;
  final findings = <_Finding>[];
  for (final words in parts) {
    final finding = _evaluate(words, onTrail: onTrail, incident: incident);
    findings.add(finding);
    incident =
        finding.severity != EmergencySeverity.normal &&
            finding.time == TemporalContext.current
        ? (person: finding.person, time: finding.time)
        : null;
  }
  _Finding base = (
    severity: EmergencySeverity.normal,
    intent: EmergencyIntent.uncertainIntent,
    person: AffectedPerson.unknown,
    time: TemporalContext.unknown,
    signalIds: [],
    reason: 'STANDARD_FLOW',
  );
  for (final finding in findings) {
    if (finding.severity.index > base.severity.index ||
        (finding.severity == base.severity &&
            ((finding.intent == EmergencyIntent.emergencyRequest &&
                    base.intent != EmergencyIntent.emergencyRequest) ||
                (base.intent == EmergencyIntent.uncertainIntent &&
                    finding.intent != EmergencyIntent.uncertainIntent) ||
                (base.time == TemporalContext.unknown &&
                    finding.time != TemporalContext.unknown &&
                    base.intent == finding.intent) ||
                (base.person == AffectedPerson.unknown &&
                    finding.person != AffectedPerson.unknown &&
                    base.intent == finding.intent &&
                    base.time == finding.time)))) {
      base = finding;
    }
  }
  final words = _tokens(question);
  final plain = words.map(_plainWord).join(' ');
  final independentQuestion =
      base.severity == EmergencySeverity.normal &&
      (_has(words, 'knowledge') ||
          _has(words, 'prevention') ||
          RegExp(r'\b(?:mai|tomorrow|chuyen di|next trip)\b').hasMatch(plain) &&
              RegExp(
                r'\b(?:can|nen|lam gi|chuan bi|what|how|prepare|bring)\b',
              ).hasMatch(plain));
  if (previous?.severity == EmergencySeverity.warning &&
      independentQuestion &&
      !_signals.any(
        (signal) =>
            signal.level == 'EMERGENCY' &&
            previous!.matchedSignalIds.contains(signal.id),
      )) {
    return assessEmergency(question);
  }
  final resolved =
      base.severity != EmergencySeverity.emergency &&
      words.isNotEmpty &&
      _patterns['resolution']!.any(
        (phrase) =>
            phrase.exact.length == words.length && _matchesAt(words, phrase, 0),
      );
  // A resolution reply uses only its own person and timing, without the closed incident.
  final context = resolved ? _evaluate(words, onTrail: onTrail) : base;
  final active =
      previous != null && previous.requiresSafetyResponse && !resolved
      ? previous
      : null;
  final retained =
      active != null &&
          (active.severity.index > base.severity.index ||
              active.severity == EmergencySeverity.warning &&
                  base.severity == EmergencySeverity.warning &&
                  (context.person == AffectedPerson.unknown ||
                      context.person == active.affectedPerson))
      ? active
      : null;
  final person =
      retained?.affectedPerson ??
      (context.person == AffectedPerson.unknown
          ? active?.affectedPerson
          : null) ??
      context.person;
  final confirmedCurrent =
      retained?.severity == EmergencySeverity.warning &&
      retained?.clarificationId == 'incident_timing' &&
      _exactReply(words, _currentClarification);
  final recordedOnset =
      retained?.severity == EmergencySeverity.warning &&
      retained?.clarificationId == 'incident_onset' &&
      (_relativeOnset.hasMatch(words.map(_plainWord).join(' ')) ||
          _exactReply(words, _currentClarification));
  final confirmedSerious =
      (confirmedCurrent || recordedOnset) &&
      _signals.any(
        (signal) =>
            signal.level == 'EMERGENCY' &&
            retained!.matchedSignalIds.contains(signal.id),
      );
  final severity = confirmedSerious
      ? EmergencySeverity.emergency
      : retained?.severity ??
            (resolved ? EmergencySeverity.normal : base.severity);
  final time = confirmedCurrent || recordedOnset
      ? TemporalContext.current
      : retained?.temporalContext ?? context.time;
  final followUp = recordedOnset
      ? 'incident_onset_recorded'
      : confirmedCurrent
      ? 'incident_details'
      : retained?.severity == EmergencySeverity.warning &&
            retained?.clarificationId == 'incident_new_signs' &&
            base.severity == EmergencySeverity.warning
      ? 'incident_onset'
      : retained?.severity == EmergencySeverity.warning &&
            retained?.clarificationId == 'incident_details'
      ? _exactReply(words, _negativeClarification)
            ? 'incident_onset'
            : _exactReply(words, _positiveClarification)
            ? 'incident_new_signs'
            : null
      : null;
  return EmergencyAssessment(
    intent: confirmedCurrent || confirmedSerious
        ? person == AffectedPerson.otherPerson
              ? EmergencyIntent.thirdPartyIncident
              : EmergencyIntent.activeIncident
        : retained?.intent ?? base.intent,
    severity: severity,
    completeness: switch (severity) {
      EmergencySeverity.normal => AssessmentCompleteness.sufficient,
      EmergencySeverity.warning =>
        time == TemporalContext.unknown
            ? AssessmentCompleteness.ambiguous
            : AssessmentCompleteness.incomplete,
      EmergencySeverity.emergency =>
        person == AffectedPerson.unknown
            ? AssessmentCompleteness.incomplete
            : AssessmentCompleteness.sufficient,
    },
    affectedPerson: person,
    temporalContext: time,
    matchedSignalIds: resolved
        ? const []
        : [
            if (confirmedSerious) 'SERIOUS_SIGNAL',
            ...{
              ...?active?.matchedSignalIds,
              ...findings.expand((finding) => finding.signalIds),
            },
          ],
    reasonCodes: resolved
        ? const ['INCIDENT_CONTEXT_UPDATED']
        : [
            if (retained == null) base.reason,
            if (active != null) 'UNRESOLVED_INCIDENT',
            if (followUp != null) 'CLARIFICATION_ANSWER_RECEIVED',
          ],
    protocolId: severity == EmergencySeverity.normal
        ? null
        : _routes[severity.code],
    clarificationId: severity != EmergencySeverity.warning
        ? null
        : followUp ??
              retained?.clarificationId ??
              (time == TemporalContext.unknown
                  ? 'incident_timing'
                  : 'incident_details'),
    policyVersion: _policy['version'] as String,
  );
}

EmergencyProtocol? approvedEmergencyProtocol(
  String? id, {
  String locale = 'vi',
}) {
  if (id == baselineProtocolId) {
    final copy = approvedBaselineCopy(locale);
    if (copy == null) return null;
    return EmergencyProtocol(
      id: baselineProtocolId,
      version: 1,
      title: copy['title'] as String,
      guidance: (copy['guidance'] as List).cast<String>(),
      warnings: (copy['warnings'] as List).cast<String>(),
    );
  }
  if (_policy.isEmpty || (_product && !emergencySafetyEnabled)) return null;
  final protocols = (_policy['protocols'] as List).cast<Map<String, dynamic>>();
  for (final item in protocols) {
    if (item['id'] != id ||
        !currentSafetyReview({
          ...item,
          'status': item['reviewStatus'],
        }, DateTime.now())) {
      continue;
    }
    final locales = item['locales'] as Map<String, dynamic>;
    final copy = (locales[locale] ?? locales['vi']) as Map<String, dynamic>?;
    if (copy == null) return null;
    return EmergencyProtocol(
      id: item['id'] as String,
      version: item['version'] as int,
      title: copy['title'] as String,
      guidance: (copy['guidance'] as List).cast<String>(),
      warnings: (copy['warnings'] as List).cast<String>(),
    );
  }
  return null;
}

EmergencyProtocol? emergencySafetyFallback() =>
    approvedEmergencyProtocol(_routes['fallback']);

Set<String> personalWarningSignals(String question) {
  final parts = _clauses(question).toList();
  if (parts.any((words) => _has(words, 'other'))) return {};
  return parts
      .map(_evaluate)
      .where(
        (finding) =>
            finding.person == AffectedPerson.self &&
            finding.time == TemporalContext.current &&
            finding.severity == EmergencySeverity.warning,
      )
      .expand((finding) => finding.signalIds)
      .toSet();
}

EmergencyAssessment reportedEmergencyAssessment({
  required EmergencySeverity severity,
  required AssessmentCompleteness completeness,
  required String policyVersion,
  String? clarificationId,
  String? protocolId,
  int? protocolVersion,
}) => EmergencyAssessment(
  intent: EmergencyIntent.uncertainIntent,
  severity: severity,
  completeness: completeness,
  affectedPerson: AffectedPerson.unknown,
  temporalContext: TemporalContext.unknown,
  matchedSignalIds: const [],
  reasonCodes: const ['API_SAFETY_ASSESSMENT'],
  protocolId:
      protocolId != null &&
          protocolVersion != null &&
          (protocolId == baselineProtocolId
              ? policyVersion == baselinePolicyVersion
              : policyVersion == _policy['version']) &&
          approvedEmergencyProtocol(protocolId)?.version == protocolVersion
      ? protocolId
      : null,
  clarificationId:
      severity == EmergencySeverity.warning ||
          (severity == EmergencySeverity.emergency &&
              completeness == AssessmentCompleteness.incomplete &&
              clarificationId == incidentReportClarificationId)
      ? clarificationId
      : null,
  policyVersion: policyVersion,
);

bool blocksEmergencyConflictingOutput(String answer) =>
    _clauses(answer).any((words) => _has(words, 'unsupportedOutput'));
