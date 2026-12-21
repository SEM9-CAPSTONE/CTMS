import '../../offline_map/domain/offline_map_models.dart';

/// Public, advisory incident information from the existing authorized trip API.
/// It never replaces a verified offline package or defines a closure.
class TripIncidentSnapshot {
  const TripIncidentSnapshot({
    required this.status,
    required this.asOf,
    required this.incidents,
    this.fieldStatus = 'UNAVAILABLE',
    this.fieldAsOf,
    this.fieldIncidents = const [],
  });

  static TripIncidentSnapshot? parse(Object? value) {
    if (value is! Map) return null;
    final status = value['status'];
    final asOf = value['asOf'];
    final entries = value['incidents'];
    final fieldEntries = value['fieldIncidents'];
    final fieldAsOf = value['fieldAsOf'];
    return TripIncidentSnapshot(
      status: status == 'CURRENT' || status == 'STALE'
          ? status as String
          : 'UNAVAILABLE',
      asOf: asOf is String ? DateTime.tryParse(asOf) : null,
      incidents: entries is List
          ? entries
                .whereType<Map>()
                .map(TripIncidentAdvisory.parse)
                .whereType<TripIncidentAdvisory>()
                .toList(growable: false)
          : const [],
      fieldStatus: value['fieldStatus'] == 'CURRENT'
          ? 'CURRENT'
          : 'UNAVAILABLE',
      fieldAsOf: fieldAsOf is String ? DateTime.tryParse(fieldAsOf) : null,
      fieldIncidents: fieldEntries is List
          ? fieldEntries
                .whereType<Map>()
                .map(TripIncidentAdvisory.parsePublishedField)
                .whereType<TripIncidentAdvisory>()
                .toList(growable: false)
          : const [],
    );
  }

  final String status;
  final DateTime? asOf;
  final List<TripIncidentAdvisory> incidents;
  final String fieldStatus;
  final DateTime? fieldAsOf;
  final List<TripIncidentAdvisory> fieldIncidents;

  List<TripIncidentAdvisory> mappedFor(
    OfflineRouteGeometry? displayed,
    OfflineRouteGeometry? assessed,
  ) {
    // Never attach route-specific geometry to a changed saved/offline route.
    if (displayed == null ||
        assessed == null ||
        displayed.routeId != assessed.routeId ||
        displayed.points.length != assessed.points.length)
      return const [];
    for (var i = 0; i < displayed.points.length; i++) {
      if (displayed.points[i].latitude != assessed.points[i].latitude ||
          displayed.points[i].longitude != assessed.points[i].longitude)
        return const [];
    }
    return [...incidents, ...fieldIncidents]
        .where((incident) => incident.mapPoints.isNotEmpty)
        .toList(growable: false);
  }
}

class TripIncidentAdvisory {
  const TripIncidentAdvisory({
    required this.category,
    required this.applicability,
    required this.precision,
    required this.reason,
    this.source,
    this.eventDate,
    this.verificationStatus,
    this.mapPoints = const [],
    this.observedAt,
    this.publishedRadiusMeters,
  });

  static TripIncidentAdvisory? parse(Map value) {
    final reason = value['reason'];
    final category = value['category'];
    final applicability = value['applicability'];
    final precision = value['precision'];
    if (reason is! String ||
        category is! String ||
        applicability is! String ||
        precision is! String ||
        applicability == 'NO_INTERSECTION')
      return null;
    final url = value['sourceUrl'];
    final source = url is String ? Uri.tryParse(url) : null;
    return TripIncidentAdvisory(
      category: category,
      applicability: applicability,
      precision: precision,
      reason: reason,
      source:
          source != null &&
              source.scheme == 'https' &&
              source.host.isNotEmpty &&
              source.userInfo.isEmpty &&
              !source.hasQuery
          ? source
          : null,
      eventDate: value['eventDate'] is String
          ? value['eventDate'] as String
          : null,
      verificationStatus: value['verificationStatus'] is String
          ? value['verificationStatus'] as String
          : null,
      mapPoints: _mapPoints(value, category, precision),
    );
  }

  /// Only the separately published Admin zone is map geometry. Never parse
  /// raw field observations, their private IDs, photos or GPS as hazard markers.
  static TripIncidentAdvisory? parsePublishedField(Map value) {
    if (value['source'] != 'CTMS' ||
        value['verificationStatus'] != 'ADMIN_VERIFIED' ||
        value['geometryRole'] != 'ADMIN_VERIFIED_ZONE')
      return null;
    final geometry = value['geometry'];
    final kind = geometry is Map ? geometry['type'] : null;
    final precision = switch (kind) {
      'Point' => 'ADMIN_ZONE_POINT',
      'Polygon' => 'ADMIN_ZONE_AREA',
      _ => 'UNRESOLVED',
    };
    final reason = value['reason'];
    final category = value['category'];
    final applicability = value['applicability'];
    if (reason is! String ||
        category is! String ||
        applicability is! String ||
        applicability == 'NO_INTERSECTION')
      return null;
    final observed = value['observedAt'];
    final radius = value['radiusMeters'];
    return TripIncidentAdvisory(
      category: category,
      applicability: applicability,
      precision: precision,
      reason: reason,
      verificationStatus: 'ADMIN_VERIFIED',
      observedAt: observed is String ? DateTime.tryParse(observed) : null,
      publishedRadiusMeters: radius is num && radius.isFinite && radius > 0
          ? radius.toDouble()
          : null,
      mapPoints: _mapPoints(value, category, precision),
    );
  }

  final String category;
  final String applicability;
  final String precision;
  final String reason;
  final Uri? source;
  final String? eventDate;
  final String? verificationStatus;
  final DateTime? observedAt;
  final double? publishedRadiusMeters;

  /// Only exact, supported point/line geometry from the incident resolver.
  /// The map displays these as advisory, never a confirmed closure.
  final List<OfflineRoutePoint> mapPoints;

  static List<OfflineRoutePoint> _mapPoints(
    Map value,
    String category,
    String precision,
  ) {
    final publishedZone =
        value['source'] == 'CTMS' &&
        value['verificationStatus'] == 'ADMIN_VERIFIED' &&
        value['geometryRole'] == 'ADMIN_VERIFIED_ZONE';
    if (category != 'PHYSICAL' && category != 'PEDESTRIAN' && !publishedZone)
      return const [];
    if ([
      'HISTORICAL',
      'RECOVERED',
      'EXPIRED',
      'CONFLICTING',
    ].contains(value['lifecycleStatus']))
      return const [];
    final geometry = value['geometry'];
    if (geometry is! Map) return const [];
    final coordinates = geometry['coordinates'];
    final isPoint =
        (precision == 'VERIFIED_POINT' ||
            (publishedZone && precision == 'ADMIN_ZONE_POINT')) &&
        geometry['type'] == 'Point';
    final isLine =
        precision == 'VERIFIED_SEGMENT' && geometry['type'] == 'LineString';
    // The existing advisory path renderer draws a supported closed boundary.
    // Complex polygons remain textual rather than silently dropping holes.
    final isArea =
        publishedZone &&
        precision == 'ADMIN_ZONE_AREA' &&
        geometry['type'] == 'Polygon' &&
        coordinates is List &&
        coordinates.length == 1 &&
        coordinates.first is List;
    if (!isPoint && !isLine && !isArea) return const [];
    if (coordinates is! List || (isLine && coordinates.length < 2))
      return const [];
    final raw = isPoint
        ? [coordinates]
        : isArea
        ? coordinates.first as List
        : coordinates;
    if (isArea &&
        (raw.length < 4 ||
            raw.first is! List ||
            raw.last is! List ||
            (raw.first as List).length != 2 ||
            (raw.last as List).length != 2 ||
            (raw.first as List)[0] != (raw.last as List)[0] ||
            (raw.first as List)[1] != (raw.last as List)[1]))
      return const [];
    final result = <OfflineRoutePoint>[];
    for (final position in raw) {
      if (position is! List || position.length != 2) return const [];
      final lon = position[0];
      final lat = position[1];
      if (lon is! num ||
          lat is! num ||
          !lon.isFinite ||
          !lat.isFinite ||
          lon < 102 ||
          lon > 118 ||
          lat < 8 ||
          lat > 24)
        return const [];
      result.add(
        OfflineRoutePoint(latitude: lat.toDouble(), longitude: lon.toDouble()),
      );
    }
    return result;
  }
}
