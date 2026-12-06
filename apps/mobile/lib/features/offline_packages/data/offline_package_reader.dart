import 'dart:convert';
import 'dart:typed_data';

import '../domain/offline_trip.dart';

/// Decodes schema 1 entries inside the integrity verifier's worker isolate.
OfflineTrip decodeOfflineTrip(
  Map<String, Uint8List> files, {
  String? packageId,
}) {
  Object? decode(String path) => jsonDecode(utf8.decode(files[path]!));

  final manifest = _object(decode('manifest.json'));
  final context = manifest['context'];
  DateTime? tripTime(String key) {
    final value = context is Map && context['tripId'] == manifest['tripId']
        ? context[key]
        : null;
    return value is String ? DateTime.tryParse(value) : null;
  }
  final route = _object(decode('route.geojson'));
  final geometry = _object(route['geometry']);
  final properties = _object(route['properties']);
  final manifestRoute = _object(manifest['route']);
  final routeId = _string(manifestRoute['routeId']);
  if (route['type'] != 'Feature' ||
      geometry['type'] != 'LineString' ||
      properties['routeId'] != routeId ||
      properties['fingerprint'] != _string(manifestRoute['fingerprint'])) {
    throw _invalid;
  }
  final positions = _list(geometry['coordinates']).map(_position).toList();
  if (positions.length < 2 || !positions.any((p) => p != positions.first)) {
    throw _invalid;
  }

  final checkpoints = _list(decode('checkpoints.json')).map((entry) {
    final checkpoint = _object(entry);
    final point = _object(checkpoint['location']);
    if (point['type'] != 'Point' || checkpoint['routeId'] != routeId) {
      throw _invalid;
    }
    return OfflineCheckpoint(
      name: _string(checkpoint['name'], allowEmpty: true),
      type: _string(checkpoint['type']),
      position: _position(point['coordinates']),
      instructions: _string(checkpoint['instructions'], allowEmpty: true),
    );
  });

  final waypoints = files.containsKey('waypoints.json')
      ? _list(decode('waypoints.json')).map((entry) {
          final waypoint = _object(entry);
          final point = _object(waypoint['location']);
          if (point['type'] != 'Point') throw _invalid;
          return OfflineCheckpoint(
            name: _string(waypoint['name'], allowEmpty: true),
            type: _string(waypoint['type']),
            position: _position(point['coordinates']),
            instructions: '',
            plannedAt: _date(waypoint['plannedAt']),
          );
        })
      : const <OfflineCheckpoint>[];
  final guides = _list(decode('guidance.json')).map(_guide);
  final hazards = _object(decode('hazards.geojson'));
  final warningFeatures = hazards['features'];
  final warnings = warningFeatures == null
      ? const <OfflineWarning>[]
      : _list(warningFeatures).map(_warning).nonNulls;
  return OfflineTrip(
    packageId: packageId,
    startsAt: tripTime('startsAt'),
    endsAt: tripTime('endsAt'),
    route: List.unmodifiable(positions),
    checkpoints: List.unmodifiable(checkpoints),
    waypoints: List.unmodifiable(waypoints),
    guides: List.unmodifiable(guides),
    warnings: List.unmodifiable(warnings),
    hazardSources: List.unmodifiable(
      _list(manifest['hazardSourceSummary']).map(_hazardSource),
    ),
  );
}

OfflineWarning? _warning(Object? entry) {
  final feature = _object(entry);
  final value = feature['properties'];
  if (value == null) return null;
  final properties = _object(value);
  final evidence = properties['evidence'];
  if (evidence != 'AUTHORITATIVE' && evidence != 'INFORMATIONAL') return null;
  final distance = properties['distanceMeters'];
  return OfflineWarning(
    source: _string(properties['sourceId']),
    hazardType: _string(properties['hazardType']),
    informational: evidence == 'INFORMATIONAL',
    limitations: List.unmodifiable(
      _list(properties['limitations'] ?? const []).map((code) => _string(code)),
    ),
    distanceMeters: distance is num && distance.isFinite && distance >= 0
        ? distance.toDouble()
        : null,
  );
}

OfflineGuide _guide(Object? entry) {
  final guide = _object(entry);
  final refs = _list(guide['pageRefs']).map((entry) {
    final ref = _object(entry);
    final page = ref['page'];
    if (page is! int || page < 1) throw _invalid;
    return (page: page, itemRef: _string(ref['itemRef']));
  });
  return OfflineGuide(
    topic: _string(guide['topic']),
    content: _string(guide['content']),
    sourceTitle: _string(guide['sourceTitle']),
    documentVersionId: _string(guide['documentVersionId']),
    attribution: _optionalString(guide['attribution']),
    sourceUrl: _optionalString(guide['sourceUrl']),
    pageRefs: List.unmodifiable(refs),
  );
}

OfflineHazardSource _hazardSource(Object? entry) {
  final source = _object(entry);
  return OfflineHazardSource(
    id: _string(source['sourceId'], allowEmpty: true),
    checkedAt: _date(source['checkedAt']),
    validUntil: _date(source['validUntil']),
    outcome: switch (source['outcome']) {
      'ACTIVE_ALERTS' => OfflineHazardOutcome.activeAlerts,
      'NO_ACTIVE_ALERT' => OfflineHazardOutcome.noActiveAlert,
      'UNKNOWN' => OfflineHazardOutcome.unknown,
      _ => throw _invalid,
    },
  );
}

OfflinePosition _position(Object? value) {
  final pair = _list(value);
  if (pair.length != 2) throw _invalid;
  final [longitude, latitude] = pair;
  if (longitude is! num ||
      !longitude.isFinite ||
      longitude.abs() > 180 ||
      latitude is! num ||
      !latitude.isFinite ||
      latitude.abs() > 90) {
    throw _invalid;
  }
  return (longitude: longitude.toDouble(), latitude: latitude.toDouble());
}

const _invalid = FormatException('Invalid schema 1 offline trip content');

Map<String, Object?> _object(Object? value) =>
    value is Map<String, Object?> ? value : throw _invalid;

List<Object?> _list(Object? value) => value is List ? value : throw _invalid;

String _string(Object? value, {bool allowEmpty = false}) =>
    value is String && (allowEmpty || value.trim().isNotEmpty)
    ? value
    : throw _invalid;

String? _optionalString(Object? value) =>
    value == null ? null : _string(value, allowEmpty: true);

// Optional source feeds can carry missing or invalid timestamps with UNKNOWN.
DateTime? _date(Object? value) =>
    value is String ? DateTime.tryParse(value) : null;
