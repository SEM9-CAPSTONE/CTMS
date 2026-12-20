import '../../../core/api/api_exception.dart';
import '../../offline_packages/presentation/package_policy_copy.dart';

String lifecycleReason(String? code) => switch (code) {
  'TRIP_START_TOO_EARLY' => 'Chưa đến giờ khởi hành dự kiến.',
  'TRIP_START_SCHEDULE_ENDED' =>
    'Đã qua lịch chuyến đi. Hãy liên hệ chủ chuyến để kiểm tra.',
  'TRIP_WEATHER_PAUSED' => 'Chuyến đang tạm dừng do thời tiết.',
  'TRIP_ROUTE_UNAVAILABLE' => 'Tuyến đường hiện chưa cho phép khởi hành.',
  'TRIP_INSUFFICIENT_PARTICIPANTS' =>
    'Chưa đủ số khách đã xác nhận để khởi hành.',
  'TRIP_SOS_OPEN' =>
    'Còn yêu cầu SOS chưa xử lý xong. Hãy liên hệ chủ chuyến để đóng SOS trước khi kết thúc.',
  'TRIP_MEMBER_AWAITING_RESCUE' =>
    'Còn thành viên đang chờ cứu trợ. Hãy bàn giao trước khi kết thúc chuyến đi.',
  'TRIP_EARLY_LEAVE_PENDING' =>
    'Còn yêu cầu rời đoàn chưa xử lý. Hãy xử lý trong phần Tình trạng đoàn trước khi kết thúc.',
  'TRIP_MEMBERS_UNACCOUNTED' =>
    'Danh sách đoàn đã thay đổi. Vui lòng điểm danh lại trước khi kết thúc.',
  'TRIP_LIFECYCLE_INVALID_STATE' =>
    'Trạng thái chuyến đã thay đổi. Vui lòng tải lại.',
  _ => packageReasonLabel(code),
};

String lifecycleError(Object error) {
  if (error is! ApiException) {
    return 'Chưa thể cập nhật chuyến đi. Vui lòng thử lại.';
  }
  if (error.kind == ApiExceptionKind.network ||
      error.kind == ApiExceptionKind.timeout) {
    return 'Cần kết nối mạng để xác nhận. Hãy tải lại trạng thái trước khi thử lại.';
  }
  if (error.statusCode == 401) {
    return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
  }
  if (error.statusCode == 403 || error.statusCode == 404) {
    return 'Bạn không còn được phân công phụ trách chuyến này.';
  }
  final body = error.errorData;
  if (body is Map && body['code'] is String) {
    return lifecycleReason(body['code'] as String);
  }
  return 'Chưa thể cập nhật chuyến đi. Vui lòng tải lại và thử lại.';
}
