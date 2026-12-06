import 'package:flutter/foundation.dart';

import '../domain/gps_tracking_models.dart';
import 'gps_location_source.dart';

Future<GpsPermissionState> checkBrowserGeolocationPermission() async {
  return GpsPermissionState.granted;
}

Future<GpsPermissionState> requestBrowserGeolocationPermission() async {
  return GpsPermissionState.granted;
}

Future<GpsSample?> readBrowserGeolocation({
  Duration timeLimit = const Duration(seconds: 10),
}) async {
  debugPrint('[GPS STUB] readBrowserGeolocation called from STUB!');
  return null;
}

GpsSample? lastKnownBrowserGeolocation() => null;
