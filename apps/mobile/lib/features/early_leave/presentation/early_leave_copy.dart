import '../../../core/api/api_exception.dart';

/// Why a Camper cannot ask to leave now; null when there is nothing useful to say.
String? earlyLeaveBlock(Object? code) => switch (code) {
  'MEMBER_NOT_CHECKED_IN' =>
    'Bạn chưa được điểm danh nên chưa thể xin rời đoàn. Hãy gặp Porter.',
  'MEMBER_AWAITING_RESCUE' =>
    'Bạn đang chờ cứu trợ. Hãy ở lại và đợi Porter bàn giao.',
  'MEMBER_SOS_OPEN' =>
    'Yêu cầu SOS của bạn chưa xử lý xong nên chưa thể xin rời đoàn.',
  _ => null,
};

String earlyLeaveError(Object error) {
  if (error is ApiException) {
    final body = error.errorData;
    final code = body is Map ? body['code'] : null;
    final message =
        earlyLeaveBlock(code) ??
        switch (code) {
          'TRIP_NOT_ONGOING' => 'Chuyến đi không còn diễn ra.',
          'MEMBER_ALREADY_LEFT' => 'Bạn đã rời đoàn.',
          'EARLY_LEAVE_PENDING' =>
            'Bạn đã có yêu cầu đang chờ Porter xác nhận.',
          'EARLY_LEAVE_ALREADY_RESOLVED' =>
            'Porter đã xử lý yêu cầu này trước đó.',
          'EARLY_LEAVE_COMMITMENT_CHANGED' =>
            'Nội dung cam kết vừa được cập nhật. Hãy quay lại và mở lại màn hình này để đọc bản mới.',
          _ => null,
        };
    if (message != null) return message;
    if (error.statusCode == 401) {
      return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
    }
    if (error.statusCode == 400 || error.statusCode == 422) {
      return 'Thông tin chưa hợp lệ. Vui lòng kiểm tra lại.';
    }
    if (error.kind == ApiExceptionKind.network ||
        error.kind == ApiExceptionKind.timeout) {
      return 'Cần có mạng để gửi. Nếu không có mạng, hãy báo trực tiếp cho Porter.';
    }
  }
  return 'Chưa thực hiện được. Vui lòng thử lại.';
}
