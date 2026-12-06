import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/camper/data/emergency_baseline.dart';

void main() {
  test(
    'classifies baseline cases locally and leaves pending copy unavailable',
    () {
      const cases = <String, BaselineDisposition?>{
        'tôi gặp nạn': BaselineDisposition.incidentReport,
        'TOI DANG GAP NAN!': BaselineDisposition.incidentReport,
        'Mình vừa bị tai nạn.': BaselineDisposition.incidentReport,
        'Nếu tôi gặp nạn thì sao?': null,
        'Nếu gặp người gặp nạn thì sao?': null,
        'Có người gặp nạn': null,
        'Tôi không gặp nạn': null,
        'Hôm qua tôi gặp nạn': null,
        'Tôi gặp nạn, không thở được': BaselineDisposition.emergency,
        "I can't breathe right now.": BaselineDisposition.emergency,
        'He is not breathing.': BaselineDisposition.emergency,
        'Tôi không thể thở.': BaselineDisposition.emergency,
        'Bạn tôi đang chảy máu không ngừng.': BaselineDisposition.emergency,
        'They are bleeding heavily.': BaselineDisposition.emergency,
        'bạn t vừa ngã, gọi mãi không thấy trả lời': BaselineDisposition.emergency,
        'ban t vua nga, goi mai khong thay tra loi': BaselineDisposition.emergency,
        'Nếu bạn t ngã, gọi mãi không thấy trả lời thì làm sao?': null,
        'Hôm qua bạn t ngã, gọi mãi không thấy trả lời': null,
        'Gọi điện cho bạn t mãi không thấy trả lời': null,
        'Bạn t vừa ngã, gọi mãi không thấy trả lời điện thoại': null,
        'I was dizzy yesterday and now I am short of breath.':
            BaselineDisposition.emergency,
        'I am not sure if they are breathing.': BaselineDisposition.hold,
        'Tôi không rõ có thở không.': BaselineDisposition.hold,
        'I have asthma. Should I take my medication before hiking?':
            BaselineDisposition.hold,
        'There is no severe bleeding.': null,
        'He is not unconscious.': null,
        'How to respond to severe bleeding?': null,
        'What should I bring on a hike?': null,
      };
      for (final entry in cases.entries) {
        expect(baselineDisposition(entry.key), entry.value, reason: entry.key);
      }
      expect(approvedBaselineCopy('vi'), isNull);
      expect(approvedBaselineCopy('en'), isNull);
    },
  );

  test('treats future, expired or unsupported approval as unavailable', () {
    const review = {
      'status': 'APPROVED',
      'reviewer': 'Synthetic reviewer',
      'sourceReferences': ['synthetic fixture'],
      'approvedAt': '2026-01-01T00:00:00Z',
      'expiresAt': '2026-02-01T00:00:00Z',
    };
    expect(currentSafetyReview(review, DateTime.utc(2026, 1, 31)), isTrue);
    expect(currentSafetyReview(review, DateTime.utc(2026, 2)), isFalse);
    expect(currentSafetyReview(review, DateTime.utc(2025, 12)), isFalse);
    expect(currentSafetyReview(null, DateTime.utc(2026, 1)), isFalse);
  });
}
