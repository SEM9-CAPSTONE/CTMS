import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/camper/data/emergency_safety_engine.dart';
import 'package:mobile/features/camper/data/emergency_safety_policy_data.dart';
import 'package:mobile/features/camper/data/emergency_sos_status.dart';
import 'package:mobile/features/sos/domain/sos_alert.dart';

void main() {
  test('only urgent signals interrupt grounded symptom conversation', () {
    expect(
      assessEmergency('tôi đau đầu').requiresUrgentSafetyResponse,
      isFalse,
    );
    expect(
      assessEmergency('hơi buồn nôn').requiresUrgentSafetyResponse,
      isFalse,
    );
    expect(
      assessEmergency('bạn tôi bất tỉnh').requiresUrgentSafetyResponse,
      isTrue,
    );
    expect(
      assessEmergency('Tôi không thở được').requiresUrgentSafetyResponse,
      isTrue,
    );
    expect(assessEmergency('bất tỉnh').requiresUrgentSafetyResponse, isTrue);
  });
  test(
    'an independent planning question leaves a mild warning but not an emergency',
    () {
      final warning = assessEmergency('tôi đau đầu');
      expect(
        assessEmergency(
          'mai trekking tôi cần làm gì',
          previous: warning,
        ).severity,
        EmergencySeverity.normal,
      );
      final emergency = assessEmergency('bạn tôi bất tỉnh');
      expect(
        assessEmergency(
          'mai trekking tôi cần làm gì',
          previous: emergency,
        ).severity,
        EmergencySeverity.emergency,
      );
    },
  );
  test('repeating a symptom preserves the current clarification step', () {
    final warning = assessEmergency('tôi đau đầu');
    final onset = assessEmergency('không', previous: warning);
    expect(
      assessEmergency('tôi đau đầu', previous: onset).clarificationId,
      'incident_onset',
    );
    final recorded = assessEmergency('vừa mới', previous: onset);
    expect(
      assessEmergency('tôi đau đầu', previous: recorded).clarificationId,
      'incident_onset_recorded',
    );
  });
  for (final question in [
    'b t vừa ngã, nằm bất tỉnh r',
    'b t vua nga, dang nam bat tinh r',
    'Bạn tôi vừa bị té. Nằm bất tỉnh rồi',
  ]) {
    test('retains an active incident through descriptive words: $question', () {
      final result = assessEmergency(question);
      expect(result.severity, EmergencySeverity.emergency);
      expect(result.affectedPerson, AffectedPerson.otherPerson);
      expect(result.matchedSignalIds, contains('unresponsive'));
      expect(result.clarificationId, isNull);
    });
  }
  test('retains the incident subject in the next symptom report', () {
    final previous = assessEmergency('Bạn tôi vừa bị ngã');
    final result = assessEmergency('nằm bất tỉnh rồi', previous: previous);
    expect(result.severity, EmergencySeverity.emergency);
    expect(result.affectedPerson, AffectedPerson.otherPerson);
    for (final question in [
      'Nếu nằm bất tỉnh thì sao?',
      'Hôm qua nằm bất tỉnh',
      'không bất tỉnh',
    ]) {
      expect(
        assessEmergency(question, previous: previous).severity,
        isNot(EmergencySeverity.emergency),
      );
    }
  });
  for (final question in [
    'b t bị ngã, bất tỉnh r',
    'b t bi nga, bat tinh r',
    'bạn tôi bị ngã, bất tỉnh',
    'b t bị ngã, bất tỉnh tôi đang gọi điện thoại cấp cứu',
  ]) {
    test(
      'retains the reported person in an unresponsive continuation: $question',
      () {
        final result = assessEmergency(question);
        expect(result.severity, EmergencySeverity.emergency);
        expect(result.affectedPerson, AffectedPerson.otherPerson);
        expect(result.clarificationId, isNull);
      },
    );
  }
  for (final reply in ['Đang xảy ra', 'vừa mới', 'just now']) {
    test('escalates a confirmed serious signal: $reply', () {
      final unclear = assessEmergency('Unconscious');
      expect(unclear.severity, EmergencySeverity.warning);
      final result = assessEmergency(reply, previous: unclear);
      expect(result.severity, EmergencySeverity.emergency);
      expect(result.temporalContext, TemporalContext.current);
      expect(result.clarificationId, isNull);
    });
  }
  test('records a recent mild onset without repeating the question', () {
    final warning = assessEmergency('hơi choáng');
    final current = assessEmergency('Đang xảy ra', previous: warning);
    final onset = assessEmergency('Không', previous: current);
    final result = assessEmergency('vừa mới', previous: onset);
    expect(result.severity, EmergencySeverity.warning);
    expect(result.clarificationId, 'incident_onset_recorded');
  });
  for (final question in [
    'bạn t vừa ngã, gọi mãi không thấy trả lời',
    'ban t vua nga, goi mai khong thay tra loi',
    'bạn tôi vừa té, lay gọi không phản ứng',
  ]) {
    test('detects a nonresponsive person after a fall: $question', () {
      final result = assessEmergency(question);
      expect(result.severity, EmergencySeverity.emergency);
      expect(result.affectedPerson, AffectedPerson.otherPerson);
      expect(result.matchedSignalIds, contains('unresponsive'));
    });
  }
  for (final question in [
    'Nếu bạn t ngã, gọi mãi không thấy trả lời thì làm sao?',
    'Hôm qua bạn t ngã, gọi mãi không thấy trả lời',
    'Bạn t không ngã, gọi mãi không thấy trả lời',
    'Gọi điện cho bạn t mãi không thấy trả lời',
    'Bạn t vừa ngã, gọi mãi không thấy trả lời điện thoại',
  ]) {
    test('does not promote a nonactive or phone report: $question', () {
      expect(
        assessEmergency(question).severity,
        isNot(EmergencySeverity.emergency),
      );
    });
  }
  final fixtures =
      jsonDecode(
            File(
              '../../services/api/src/modules/ai-answers/emergency-safety.engine-fixtures.json',
            ).readAsStringSync(),
          )
          as Map<String, dynamic>;

  for (final value in fixtures['scenarios'] as List) {
    final scenario = value as Map<String, dynamic>;
    test('engineering-only parity: ${scenario['name']}', () {
      EmergencyAssessment? previous;
      for (final value in scenario['turns'] as List) {
        final turn = value as Map<String, dynamic>;
        final assessment = assessEmergency(
          turn['question'] as String,
          previous: previous,
        );
        expect({
          'intent': assessment.intent.code,
          'severity': assessment.severity.code,
          'completeness': assessment.completeness.code,
          'affectedPerson': assessment.affectedPerson.code,
          'temporalContext': assessment.temporalContext.code,
          'matchedSignalIds': assessment.matchedSignalIds,
          'reasonCodes': assessment.reasonCodes,
          'protocolId': assessment.protocolId,
          'clarificationId': assessment.clarificationId,
          'policyVersion': assessment.policyVersion,
        }, turn['expected']);
        previous = assessment;
      }
    });
  }

  test('pending protocols never supply instructions or release approval', () {
    expect(emergencySafetyReleaseApproved, isFalse);
    expect(approvedEmergencyProtocol('emergency-essential'), isNull);
    expect(emergencySafetyFallback(), isNull);
  });

  test('withholds unsupported SOS, safety and live-condition claims', () {
    for (final text in [
      'Cứu hộ đang đến.',
      'Your coordinates are 12, 30.',
      'Bạn hoàn toàn an toàn.',
      'The trail is currently open.',
    ]) {
      expect(blocksEmergencyConflictingOutput(text), isTrue);
    }
  });

  test('does not conflate queued, accepted and acknowledged SOS states', () {
    final time = DateTime.utc(2026, 10, 1);
    final pending = LocalSosAlert(
      id: 'same-sos',
      tripId: 'trip',
      senderId: 'camper',
      emergencyType: 'medical',
      eventTime: time,
    );
    SosAlert server(String state) => SosAlert(
      id: 'same-sos',
      tripId: 'trip',
      senderId: 'camper',
      emergencyType: 'medical',
      status: state,
      eventTime: time,
    );
    expect(emergencySosStatus([pending], []), contains('chờ gửi'));
    expect(
      emergencySosStatus([pending], [server('active')]),
      contains('chưa xác nhận'),
    );
    expect(
      emergencySosStatus([pending], [server('acknowledged')]),
      'Chủ chuyến đã xác nhận SOS.',
    );
    expect(
      emergencySosStatus([pending], [server('cancelled')]),
      'SOS đã được hủy.',
    );
    expect(
      emergencySosStatus([pending], [server('closed')]),
      'SOS đã được đóng.',
    );
    expect(
      emergencySosStatus([
        pending.delivery(syncState: SosSyncState.failed),
      ], []),
      'Chưa gửi được SOS.',
    );
  });
}
