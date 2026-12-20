import '../../offline_map/domain/offline_map_models.dart';

/// Public, advisory incident information from the existing authorized trip API.
/// It never replaces a verified offline package or defines a closure.
class TripIncidentSnapshot {
  const TripIncidentSnapshot({
    required this.status,
    required this.asOf,
    required this.incidents,
  });

  static TripIncidentSnapshot? parse(Object? value) {
    if (value is! Map) return null;
    final status = value['status'];
    final asOf = value['asOf'];
    final entries = value['incidents'];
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
    );
  }

  final String status;
  final DateTime? asOf;
  final List<TripIncidentAdvisory> incidents;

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
    return incidents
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

  final String category;
  final String applicability;
  final String precision;
  final String reason;
  final Uri? source;
  final String? eventDate;
  final String? verificationStatus;

  /// Only exact, supported point/line geometry from the incident resolver.
  /// The map displays these as advisory, never a confirmed closure.
  final List<OfflineRoutePoint> mapPoints;

  static List<OfflineRoutePoint> _mapPoints(
    Map value,
    String category,
    String precision,
  ) {
    if (category != 'PHYSICAL' && category != 'PEDESTRIAN') return const [];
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
        precision == 'VERIFIED_POINT' && geometry['type'] == 'Point';
    final isLine =
        precision == 'VERIFIED_SEGMENT' && geometry['type'] == 'LineString';
    if (!isPoint && !isLine) return const [];
    if (coordinates is! List || (isLine && coordinates.length < 2))
      return const [];
    final raw = isPoint ? [coordinates] : coordinates;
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
