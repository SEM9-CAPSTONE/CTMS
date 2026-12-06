import 'dart:async';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'package:flutter/foundation.dart';
import 'package:web/web.dart' as web;

import '../domain/gps_tracking_models.dart';
import 'gps_location_source.dart';

/// Latest GPS fix received from the browser Geolocation API (watchPosition or getCurrentPosition).
GpsSample? _lastKnownBrowserSample;
bool _watchStarted = false;
bool _permissionDenied = false;

const _watchFreshness = Duration(seconds: 15);

GpsSample? _readLocalStorageOverride() {
  try {
    final customGps = web.window.localStorage.getItem('ctms_gps');
    if (customGps != null && customGps.isNotEmpty) {
      final parts = customGps.split(',');
      if (parts.length >= 2) {
        final lat = double.tryParse(parts[0].trim());
        final lon = double.tryParse(parts[1].trim());
        if (lat != null && lon != null) {
          final sample = GpsSample(
            capturedAt: DateTime.now().toUtc(),
            latitude: lat,
            longitude: lon,
            accuracyMeters: 5.0,
          );
          _lastKnownBrowserSample = sample;
          return sample;
        }
      }
    }
  } catch (_) {}
  return null;
}

GpsSample _sampleFromPosition(web.GeolocationPosition pos) {
  final coords = pos.coords;
  final altitude = coords.altitude?.toDouble();
  final tsMs = pos.timestamp;
  // Guard against non-epoch monotonic timestamps (< year 2000 in ms).
  final capturedAt = tsMs > 946684800000
      ? DateTime.fromMillisecondsSinceEpoch(tsMs, isUtc: true)
      : DateTime.now().toUtc();
  return GpsSample(
    capturedAt: capturedAt,
    latitude: coords.latitude.toDouble(),
    longitude: coords.longitude.toDouble(),
    accuracyMeters: coords.accuracy.toDouble(),
    altitudeMeters: altitude == null || altitude == 0 ? null : altitude,
  );
}

void _ensureWatchStarted() {
  if (_watchStarted) return;
  _watchStarted = true;
  try {
    web.window.navigator.geolocation.watchPosition(
      ((web.GeolocationPosition pos) {
        _permissionDenied = false;
        final sample = _sampleFromPosition(pos);
        debugPrint(
          '[GPS Web Watch] Success: lat=${sample.latitude}, lon=${sample.longitude}, acc=${sample.accuracyMeters}',
        );
        _lastKnownBrowserSample = sample;
      }).toJS,
      ((web.GeolocationPositionError err) {
        debugPrint(
          '[GPS Web Watch] Error: code=${err.code}, message=${err.message}',
        );
        if (err.code == 1) {
          _permissionDenied = true;
          _watchStarted = false;
        }
      }).toJS,
      web.PositionOptions(
        enableHighAccuracy: true,
        maximumAge: 5000,
        timeout: 15000,
      ),
    );
  } catch (e) {
    _watchStarted = false;
    debugPrint('[GPS Web Watch] Exception: $e');
  }
}

Future<String?> _queryBrowserPermissionState() async {
  try {
    final nav = web.window.navigator as JSObject;
    if (!nav.has('permissions')) return null;
    final perms = nav.getProperty<JSObject?>('permissions'.toJS);
    if (perms == null || !perms.has('query')) return null;
    final descriptor = JSObject()..setProperty('name'.toJS, 'geolocation'.toJS);
    final promise = perms.callMethod<JSPromise<JSObject>>('query'.toJS, descriptor);
    final status = await promise.toDart.timeout(const Duration(seconds: 2));
    return status.getProperty<JSString?>('state'.toJS)?.toDart;
  } catch (_) {
    return null;
  }
}

Future<GpsPermissionState> checkBrowserGeolocationPermission() async {
  if (_readLocalStorageOverride() != null) return GpsPermissionState.granted;
  if (_permissionDenied) return GpsPermissionState.deniedForever;

  final state = await _queryBrowserPermissionState();
  switch (state) {
    case 'granted':
      _permissionDenied = false;
      return GpsPermissionState.granted;
    case 'denied':
      _permissionDenied = true;
      return GpsPermissionState.deniedForever;
    case 'prompt':
      if (_lastKnownBrowserSample != null) {
        return GpsPermissionState.granted;
      }
      return GpsPermissionState.denied;
    default:
      // Safari versions without navigator.permissions support: proceed so getCurrentPosition
      // can trigger the native iOS prompt; error code 1 will flip _permissionDenied.
      return GpsPermissionState.granted;
  }
}

Future<GpsPermissionState> requestBrowserGeolocationPermission() async {
  if (_readLocalStorageOverride() != null) return GpsPermissionState.granted;
  _permissionDenied = false;

  final sample = await _getSinglePosition(
    enableHighAccuracy: true,
    timeoutMs: 12000,
    maximumAgeMs: 5000,
  );
  if (sample != null) {
    _lastKnownBrowserSample = sample;
    _ensureWatchStarted();
    return GpsPermissionState.granted;
  }
  if (_permissionDenied) {
    return GpsPermissionState.deniedForever;
  }
  // If prompt was accepted (or timed out waiting for satellite indoors), re-check browser state.
  final state = await _queryBrowserPermissionState();
  if (state == 'denied') {
    _permissionDenied = true;
    return GpsPermissionState.deniedForever;
  }
  if (state == 'granted') {
    _ensureWatchStarted();
    return GpsPermissionState.granted;
  }
  // Fallback retry with coarse accuracy so indoor devices still resolve permission.
  final coarse = await _getSinglePosition(
    enableHighAccuracy: false,
    timeoutMs: 8000,
    maximumAgeMs: 30000,
  );
  if (coarse != null) {
    _lastKnownBrowserSample = coarse;
    _ensureWatchStarted();
    return GpsPermissionState.granted;
  }
  return _permissionDenied
      ? GpsPermissionState.deniedForever
      : GpsPermissionState.denied;
}

Future<GpsSample?> _getSinglePosition({
  required bool enableHighAccuracy,
  required int timeoutMs,
  required int maximumAgeMs,
}) async {
  final completer = Completer<GpsSample?>();
  try {
    web.window.navigator.geolocation.getCurrentPosition(
      ((web.GeolocationPosition pos) {
        _permissionDenied = false;
        final sample = _sampleFromPosition(pos);
        debugPrint(
          '[GPS Web] Success (highAcc=$enableHighAccuracy): lat=${sample.latitude}, lon=${sample.longitude}, acc=${sample.accuracyMeters}',
        );
        _lastKnownBrowserSample = sample;
        if (!completer.isCompleted) {
          completer.complete(sample);
        }
      }).toJS,
      ((web.GeolocationPositionError err) {
        debugPrint(
          '[GPS Web] PositionError (highAcc=$enableHighAccuracy): code=${err.code}, message=${err.message}',
        );
        if (err.code == 1) {
          _permissionDenied = true;
          if (!completer.isCompleted) completer.complete(null);
          return;
        }
        // Brief grace window for watchPosition / DevTools Sensors callbacks.
        Future.delayed(const Duration(milliseconds: 300), () {
          if (!completer.isCompleted) {
            completer.complete(null);
          }
        });
      }).toJS,
      web.PositionOptions(
        enableHighAccuracy: enableHighAccuracy,
        timeout: timeoutMs,
        maximumAge: maximumAgeMs,
      ),
    );
  } catch (e, st) {
    debugPrint('[GPS Web] Caught exception: $e\n$st');
    if (!completer.isCompleted) {
      completer.complete(null);
    }
  }

  return completer.future.timeout(
    Duration(milliseconds: timeoutMs + 500),
    onTimeout: () => null,
  );
}

Future<GpsSample?> readBrowserGeolocation({
  Duration timeLimit = const Duration(seconds: 10),
}) async {
  // 1. Respect demo/testing localStorage override if present.
  final override = _readLocalStorageOverride();
  if (override != null) return override;

  if (_permissionDenied) return null;

  // 2. Return a fresh sample already received from watchPosition.
  final cached = _lastKnownBrowserSample;
  if (cached != null &&
      DateTime.now().toUtc().difference(cached.capturedAt).abs() <=
          _watchFreshness) {
    _ensureWatchStarted();
    return cached;
  }

  // 3. Actively request a high-accuracy fix with a realistic timeout for mobile browsers.
  final effectiveMs = timeLimit.inMilliseconds.clamp(8000, 20000);
  final highAcc = await _getSinglePosition(
    enableHighAccuracy: true,
    timeoutMs: effectiveMs,
    maximumAgeMs: 5000,
  );
  if (highAcc != null) {
    _ensureWatchStarted();
    return highAcc;
  }
  if (_permissionDenied) return null;

  // 4. Fallback to network/Wi-Fi accuracy when indoors or GPS satellite fix is slow.
  final coarse = await _getSinglePosition(
    enableHighAccuracy: false,
    timeoutMs: 6000,
    maximumAgeMs: 30000,
  );
  if (coarse != null) {
    _ensureWatchStarted();
    return coarse;
  }
  if (_permissionDenied) return null;

  // 5. Return any sample captured by watchPosition during the wait.
  return _lastKnownBrowserSample;
}

GpsSample? lastKnownBrowserGeolocation() {
  return _readLocalStorageOverride() ?? _lastKnownBrowserSample;
}
