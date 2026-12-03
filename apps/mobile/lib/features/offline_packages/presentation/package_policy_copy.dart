import 'package:intl/intl.dart';
import 'package:timezone/data/latest.dart' as data;
import 'package:timezone/timezone.dart' as tz;
import '../domain/package_policy.dart';

/// Source validation is a server decision, distinct from file integrity or network sync.
String packageSourceLabel(PackagePolicy? policy) {
  if (policy == null) {
    return 'Chưa kiểm tra được tình trạng dữ liệu với máy chủ.';
  }
  if (policy.sourceState == 'current') {
    if (policy.sourceWarningCodes.any(
      (code) =>
          code.startsWith('HAZARD_FEED_') ||
          code == 'VERIFIED_ZONE_VALIDITY_MISSING',
    )) {
      return 'Gói có thể sử dụng. Dữ liệu cảnh báo nguy hiểm chưa được cập nhật đầy đủ.';
    }
    return 'Gói khớp với dữ liệu hiện có trên máy chủ.';
  }
  if (policy.sourceState == 'expired') {
    return 'Dữ liệu đã hết hiệu lực hoặc có thay đổi. Cần cập nhật gói.';
  }
  final reasons = policy.sourceReasonCodes.toSet();
  final messages = [
    if (reasons.any(
      (code) =>
          code.startsWith('HAZARD_FEED_') ||
          code == 'VERIFIED_ZONE_VALIDITY_MISSING',
    ))
      'Máy chủ chưa xác minh được dữ liệu cảnh báo nguy hiểm cho chuyến đi.',
  ];
  if (messages.isNotEmpty) return messages.join(' ');
  return 'Máy chủ chưa xác minh được dữ liệu của gói còn hiệu lực.';
}

final _vietnam = (() {
  data.initializeTimeZones();
  return tz.getLocation('Asia/Ho_Chi_Minh');
})();

/// Presentation only: never use formatted device time for freshness decisions.
String packageTime(String value, {bool timeOnly = false}) {
  final instant = DateTime.tryParse(value);
  if (instant == null) return 'Chưa xác định';
  return DateFormat(
    timeOnly ? 'HH:mm' : 'dd/MM/yyyy HH:mm',
  ).format(tz.TZDateTime.from(instant, _vietnam));
}

const packageReasonLabels = <String, String>{
  'PACKAGE_TRIP_MISMATCH': 'Gói không thuộc chuyến này.',
  'PACKAGE_HASH_MISMATCH': 'Gói bị lỗi. Hãy tải lại.',
  'PACKAGE_ARTIFACT_UNAVAILABLE': 'Chưa có gói dùng được. Liên hệ chủ chuyến.',
  'PACKAGE_UPDATE_REQUIRED': 'Cần tải bản bắt buộc trước.',
  'PACKAGE_VERSION_LOCKED': 'Đang dùng bản đã khóa cho chuyến này.',
  'PACKAGE_TRIP_NOT_PUBLISHED': 'Chuyến này không còn cho phép thay gói.',
  'DEPARTURE_RESPONSIBLE_PORTER_REQUIRED':
      'Chỉ người hỗ trợ được phân công mới được xác nhận.',
  'PACKAGE_ACTIVATION_REQUIRED': 'Cần kích hoạt gói trên thiết bị trước.',
  'PACKAGE_DEPARTURE_NOT_READY': 'Người hỗ trợ cần xác nhận gói trước khi đi.',
  'SOURCE_FRESHNESS_UNAVAILABLE': 'Chưa biết dữ liệu có còn mới không.',
  'PACKAGE_SOURCE_EXPIRED': 'Dữ liệu đã hết hạn. Liên hệ chủ chuyến.',
  'NO_REQUIRED_PACKAGE': 'Chuyến này không yêu cầu gói bắt buộc.',
  'PACKAGE_DEPARTURE_READY': 'Thiết bị phụ trách đã được xác nhận.',
};
String packageReasonLabel(String? code) =>
    packageReasonLabels[code] ??
    'Chưa thể khởi hành, vui lòng liên hệ chủ chuyến.';
