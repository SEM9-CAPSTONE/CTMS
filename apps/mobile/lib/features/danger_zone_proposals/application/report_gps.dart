import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:geolocator/geolocator.dart';
import '../../gps_tracking/application/gps_location_source.dart';
import '../../gps_tracking/domain/gps_tracking_models.dart';
import '../domain/danger_zone_report.dart';

/// Lỗi GPS do ứng dụng xác định; [message] đã là câu tiếng Việt hiển thị được.
class ReportGpsException implements Exception {
  const ReportGpsException(this.message);
  final String message;

  @override
  String toString() => message;
}

typedef ReportGpsReader = Future<ReportJson> Function();
final reportGpsReaderProvider = Provider<ReportGpsReader>(
  (ref) => () async {
    if (kIsWeb) {
      const source = GeolocatorLocationSource();
      var permission = await source.checkPermission();
      if (permission == GpsPermissionState.denied) {
        permission = await source.requestPermission();
      }
      if (permission == GpsPermissionState.serviceDisabled) {
        throw const ReportGpsException('Hãy bật GPS để ghi nhận vị trí.');
      }
      if (permission == GpsPermissionState.denied ||
          permission == GpsPermissionState.deniedForever) {
        throw const ReportGpsException(
          'Hãy cấp quyền vị trí trong cài đặt ứng dụng rồi thử lại.',
        );
      }
      final GpsSample sample;
      try {
        sample = await source.currentSample(
          timeLimit: const Duration(seconds: 15),
        );
      } catch (_) {
        throw const ReportGpsException(
          'Chưa lấy được vị trí mới. Vui lòng thử lại GPS.',
        );
      }
      if (!sample.latitude.isFinite ||
          !sample.longitude.isFinite ||
          !sample.accuracyMeters.isFinite ||
          sample.accuracyMeters < 0 ||
          DateTime.now().toUtc().difference(sample.capturedAt).abs() >
              const Duration(seconds: 30)) {
        throw const ReportGpsException(
          'Chưa lấy được vị trí mới. Vui lòng thử lại GPS.',
        );
      }
      return {
        'latitude': sample.latitude,
        'longitude': sample.longitude,
        'accuracyMeters': sample.accuracyMeters,
        'capturedAt': sample.capturedAt.toUtc().toIso8601String(),
      };
    }
    if (!await Geolocator.isLocationServiceEnabled()) {
      throw const ReportGpsException('Hãy bật GPS để ghi nhận vị trí.');
    }
    var permission = await Geolocator.checkPermission();
    if (permission == LocationPermission.denied) {
      permission = await Geolocator.requestPermission();
    }
    if (permission == LocationPermission.denied ||
        permission == LocationPermission.deniedForever) {
      throw const ReportGpsException(
        'Hãy cấp quyền vị trí trong cài đặt ứng dụng rồi thử lại.',
      );
    }
    final position = await Geolocator.getCurrentPosition(
      locationSettings: const LocationSettings(
        accuracy: LocationAccuracy.high,
        timeLimit: Duration(seconds: 15),
      ),
    );
    if (!position.latitude.isFinite ||
        !position.longitude.isFinite ||
        !position.accuracy.isFinite ||
        position.accuracy < 0 ||
        DateTime.now().difference(position.timestamp).abs() >
            const Duration(seconds: 30)) {
      throw const ReportGpsException(
        'Chưa lấy được vị trí mới. Vui lòng thử lại GPS.',
      );
    }
    return {
      'latitude': position.latitude,
      'longitude': position.longitude,
      'accuracyMeters': position.accuracy,
      'capturedAt': position.timestamp.toUtc().toIso8601String(),
    };
  },
);
