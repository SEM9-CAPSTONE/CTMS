import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../checkpoint_arrivals/application/checkpoint_arrival_controller.dart';
import '../../checkpoint_arrivals/data/checkpoint_arrival_store.dart';
import '../../gps_tracking/application/gps_tracking_controller.dart';
import '../../gps_tracking/domain/gps_tracking_models.dart';
import '../../offline_packages/application/offline_trip_providers.dart';
import '../../offline_packages/domain/offline_trip.dart';
import '../../route_deviation/application/route_deviation_controller.dart';
import '../../route_deviation/domain/route_deviation_models.dart';
import '../data/survival_chat_api.dart';
import '../data/survival_local_policy_v1.dart';
import '../data/survival_web_knowledge_pack.dart' show normalizeVietnameseText;

const offlineRealtimeRuntimeConfigV1 = 'ctms-069-offline-realtime-v1';
const offlineLocationStaleMinutes = 15;

final _offlineWeatherPattern = RegExp(
  r'\b(?:thoi tiet|du bao|mua bao|con bao|ap thap|mua|gio|nhiet do|tam nhin|dong set|'
  r'weather|forecast|rain(?:fall)?|wind|temperature|visibility|storm)\b',
);

final _offlineLocationPattern = RegExp(
  r'\b(?:vi tri(?: hien tai| cua toi| cua minh)?|toa do|dang o dau|'
  r'toi o dau|minh o dau|gps|lech tuyen|di dung duong|'
  r'on route|off route|my location|current location|where am i|coordinates?)\b',
);

final _offlineCheckpointPattern = RegExp(
  r'\b(?:(?:diem|checkpoint|tram)(?:\s+\w+){0,3}\s+tiep theo|'
  r'tien do(?: chuyen| checkpoint)?|da (?:qua|den|check ?in)|'
  r'con bao nhieu (?:diem|checkpoint)|lich trinh|diem dung|'
  r'next (?:stop|checkpoint)|checkpoint progress|completed checkpoints?|itinerary)\b',
);

final _offlineAlertsPattern = RegExp(
  r'\b(?:canh bao|thong bao khan|su co|vung nguy hiem|duong(?:\s+\w+){0,5}\s+(?:mo|dong)|'
  r'tinh trang sos|alerts?|warnings?|broadcasts?|incidents?|danger zones?)\b',
);

final _offlineSurvivalGuidancePattern = RegExp(
  r'\b(?:so cuu|cap cuu|ran can|chay mau|bong gan|ha than nhiet|say nang|'
  r'dau hieu canh bao|(?:bao|gui|chia se) (?:vi tri|toa do) (?:cho|khi)|'
  r'tru mua|(?:dung|neo|chang) leu|phong rop|soc nhiet|trat khop|run.{0,12}vi lanh|'
  r'loc nuoc|uong thuoc|lieu thuoc|first aid|cpr|snakebite|bleeding|'
  r'hypothermia|heatstroke|purify water|medicine|dosage|treatment)\b',
);

String _realtimeText(String question) => normalizeVietnameseText(
  question.replaceAll(RegExp('giờ', caseSensitive: false), ' '),
).replaceAll(RegExp(r'\b(?:bay gio|gio (?:lam sao|phai lam))\b'), ' ');

/// True when the user asks about live/operational trip status while offline.
/// Leaves `savedCheckpointQuestionV1` and survival/first-aid questions to their
/// dedicated deterministic and knowledge-pack handlers.
bool asksAboutOfflineRealtime(String question) {
  if (savedCheckpointQuestionV1.hasMatch(question.trim())) return false;
  final text = _realtimeText(question);
  if (_offlineSurvivalGuidancePattern.hasMatch(text)) return false;
  final weatherText = text.replaceAll(
    RegExp(
      r'\b(?:mua mua|ao mua|chong mua|che mua|troi mua (?=(?:nen |can )?(?:mang|dem|chuan bi)\b))\b',
    ),
    ' ',
  );
  return _offlineWeatherPattern.hasMatch(weatherText) ||
      RegExp(r'\bbão\b', caseSensitive: false).hasMatch(question) ||
      _offlineLocationPattern.hasMatch(text) ||
      _offlineCheckpointPattern.hasMatch(text) ||
      _offlineAlertsPattern.hasMatch(text);
}

class OfflineRealtimeSnapshot {
  const OfflineRealtimeSnapshot({
    required this.accountId,
    required this.now,
    this.tripSelection,
    this.trip,
    this.latestGps,
    this.deviation,
    this.arrivals,
  });

  final String accountId;
  final DateTime now;
  final OfflineTripSelection? tripSelection;
  final OfflineTrip? trip;
  final LocalGpsLog? latestGps;
  final RouteDeviationRecord? deviation;
  final CheckpointArrivalRecord? arrivals;
}

String _formatVietnamTime(DateTime value) {
  final vn = value.toUtc().add(const Duration(hours: 7));
  String two(int n) => n.toString().padLeft(2, '0');
  return '${two(vn.hour)}:${two(vn.minute)} ${two(vn.day)}/${two(vn.month)}/${vn.year} (giờ Việt Nam)';
}

String _formatAge(Duration age) {
  final totalMinutes = age.inMinutes < 0 ? 0 : age.inMinutes;
  if (totalMinutes < 60) return '$totalMinutes phút trước';
  final hours = totalMinutes ~/ 60;
  final minutes = totalMinutes % 60;
  return minutes > 0 ? '$hours giờ $minutes phút trước' : '$hours giờ trước';
}

/// Deterministic, 0-network-call answer resolver for offline realtime questions.
/// Always discloses offline limitations, timestamps (UTC+7), package version,
/// and staleness — never guesses live weather, alerts, or missing GPS.
SurvivalChatAnswer? resolveOfflineRealtimeAnswer(
  String question,
  OfflineRealtimeSnapshot snapshot,
) {
  if (!asksAboutOfflineRealtime(question)) return null;
  final text = _realtimeText(question);
  final selection = snapshot.tripSelection;
  final authorizedTrip =
      selection != null && selection.accountId == snapshot.accountId
      ? snapshot.trip
      : null;
  final packageVersion = authorizedTrip != null ? selection?.version : null;
  final packageId = authorizedTrip?.packageId;
  final packageLabel = packageVersion != null
      ? ' (gói ngoại tuyến v$packageVersion)'
      : '';

  // 1. Live alerts / broadcasts / danger zones / road status
  if (_offlineAlertsPattern.hasMatch(text)) {
    final buffer = StringBuffer(
      '[Ngoại tuyến] Thiết bị đang mất mạng nên không thể nhận thông báo khẩn cấp mới từ Host/Porter hay cảnh báo trực tuyến mới phát sinh. Mình không suy đoán tình trạng cảnh báo hiện tại.',
    );
    if (authorizedTrip == null) {
      buffer.write(
        '\nHiện cũng chưa có gói chuyến đi ngoại tuyến nào được xác thực trên máy để tra cứu cảnh báo đóng gói sẵn.',
      );
    } else {
      final warnings = authorizedTrip.warnings;
      final hazards = authorizedTrip.hazardSources;
      if (warnings.isNotEmpty) {
        buffer.write('\nCảnh báo đóng gói sẵn$packageLabel:');
        for (final w in warnings.take(3)) {
          final dist = w.distanceMeters != null
              ? ' (~${w.distanceMeters!.round()} m)'
              : '';
          buffer.write('\n• ${w.hazardType} (${w.source})$dist');
        }
      }
      if (hazards.isNotEmpty) {
        for (final h in hazards.take(3)) {
          final checked = h.checkedAt != null
              ? _formatVietnamTime(h.checkedAt!)
              : 'chưa rõ mốc kiểm tra';
          final expired =
              h.validUntil != null && snapshot.now.isAfter(h.validUntil!);
          buffer.write(
            '\n• Nguồn ${h.id}: kiểm tra lúc $checked${expired ? ' (ĐÃ HẾT HẠN hiệu lực — không còn phản ánh tình trạng hiện tại)' : ''}.',
          );
        }
      } else if (warnings.isEmpty) {
        buffer.write(
          '\nTrong gói chuyến đi đã lưu$packageLabel không có cảnh báo đóng gói sẵn nào.',
        );
      }
    }
    return SurvivalChatAnswer.local(
      buffer.toString(),
      snapshotVersion: packageVersion,
      packageId: packageId,
      localTrace: SurvivalLocalTrace.offlineRealtimeContext(snapshot.now),
    );
  }

  // 2. Live weather / forecast
  if (_offlineWeatherPattern.hasMatch(text)) {
    final buffer = StringBuffer(
      '[Ngoại tuyến] Thiết bị đang mất mạng nên không thể cập nhật dữ liệu thời tiết trực tiếp hoặc dự báo mới nhất. Mình không suy đoán tình hình thời tiết lúc này.',
    );
    if (authorizedTrip == null) {
      buffer.write(
        '\nBạn cũng chưa có gói chuyến đi ngoại tuyến nào trên máy để kiểm tra mốc cảnh báo thời tiết trước đó.',
      );
    } else if (authorizedTrip.hazardSources.isNotEmpty) {
      buffer.write(
        '\nThông tin nguồn cảnh báo đã lưu trước khi mất mạng$packageLabel:',
      );
      for (final h in authorizedTrip.hazardSources.take(3)) {
        final checked = h.checkedAt != null
            ? _formatVietnamTime(h.checkedAt!)
            : 'chưa rõ mốc kiểm tra';
        final expired =
            h.validUntil != null && snapshot.now.isAfter(h.validUntil!);
        final outcomeText = switch (h.outcome) {
          OfflineHazardOutcome.activeAlerts => 'có cảnh báo tại mốc kiểm tra',
          OfflineHazardOutcome.noActiveAlert =>
            'chưa ghi nhận cảnh báo tại mốc kiểm tra',
          OfflineHazardOutcome.unknown => 'không rõ trạng thái',
        };
        buffer.write(
          '\n• ${h.id}: $outcomeText lúc $checked${expired ? ' (ĐÃ HẾT HẠN — cần kết nối mạng để cập nhật lại)' : ''}.',
        );
      }
    } else {
      buffer.write(
        '\nGói chuyến đi đã lưu$packageLabel không có dữ liệu thời tiết trực tiếp. Hãy quan sát điều kiện thực tế tại chỗ và tìm nơi trú ẩn an toàn nếu thời tiết xấu.',
      );
    }
    return SurvivalChatAnswer.local(
      buffer.toString(),
      snapshotVersion: packageVersion,
      packageId: packageId,
      localTrace: SurvivalLocalTrace.offlineRealtimeContext(snapshot.now),
    );
  }

  // 3. Local GPS location & route deviation
  if (_offlineLocationPattern.hasMatch(text)) {
    final gps = authorizedTrip != null ? snapshot.latestGps : null;
    if (authorizedTrip == null) {
      return SurvivalChatAnswer.local(
        '[Ngoại tuyến] Chưa tìm thấy gói chuyến đi đã lưu thuộc tài khoản của bạn nên không thể tra cứu vị trí GPS theo chuyến. Mình không suy đoán vị trí hiện tại.',
        localTrace: SurvivalLocalTrace.offlineRealtimeContext(snapshot.now),
      );
    }
    if (gps == null) {
      return SurvivalChatAnswer.local(
        '[Ngoại tuyến] Chưa có bản ghi GPS nào được lưu cục bộ trên máy cho chuyến này$packageLabel. Mình không suy đoán vị trí hiện tại; hãy bật GPS trên thiết bị để ghi nhận tọa độ.',
        snapshotVersion: packageVersion,
        packageId: packageId,
        localTrace: SurvivalLocalTrace.offlineRealtimeContext(snapshot.now),
      );
    }
    final age = snapshot.now.difference(gps.eventTime);
    final isStale =
        age.inMilliseconds >
        const Duration(minutes: offlineLocationStaleMinutes).inMilliseconds;
    final coords =
        '${gps.latitude.toStringAsFixed(5)}, ${gps.longitude.toStringAsFixed(5)}';
    final syncNote = gps.syncState == GpsLogSyncState.pending
        ? ' (ghi nhận cục bộ trên thiết bị, chưa đồng bộ mạng)'
        : '';
    final deviation = snapshot.deviation;
    final routeStatus = switch (deviation?.navigation) {
      RouteNavigationState.offRoute =>
        'Trạng thái tuyến cục bộ: CẢNH BÁO LỆCH TUYẾN.',
      _ when deviation?.quality == GpsQualityState.degraded =>
        'Trạng thái tuyến cục bộ: Tín hiệu GPS yếu/gián đoạn.',
      _ => 'Trạng thái tuyến cục bộ: Đang đi đúng tuyến theo dữ liệu đã lưu.',
    };
    final staleWarning = isStale
        ? ' Lưu ý: dữ liệu GPS này đã cũ (${_formatAge(age)}), có thể chưa phản ánh đúng vị trí hiện tại.'
        : '';
    return SurvivalChatAnswer.local(
      '[Ngoại tuyến] Vị trí GPS gần nhất trên thiết bị$packageLabel: $coords (sai số ±${gps.accuracyMeters.round()} m), ghi nhận lúc ${_formatVietnamTime(gps.eventTime)}$syncNote. $routeStatus$staleWarning',
      snapshotVersion: packageVersion,
      packageId: packageId,
      localTrace: SurvivalLocalTrace.offlineRealtimeContext(snapshot.now),
    );
  }

  // 4. Local checkpoint progress / next checkpoint / itinerary
  if (_offlineCheckpointPattern.hasMatch(text)) {
    if (authorizedTrip == null) {
      return SurvivalChatAnswer.local(
        '[Ngoại tuyến] Chưa tìm thấy gói chuyến đi đã lưu thuộc tài khoản của bạn nên không thể tra cứu lịch trình hoặc tiến độ checkpoint.',
        localTrace: SurvivalLocalTrace.offlineRealtimeContext(snapshot.now),
      );
    }
    final stops = authorizedTrip.itinerary.isNotEmpty
        ? authorizedTrip.itinerary
        : authorizedTrip.checkpoints;
    if (stops.isEmpty) {
      return SurvivalChatAnswer.local(
        '[Ngoại tuyến] Gói chuyến đi đã lưu$packageLabel chưa có danh sách checkpoint để xác định tiến độ.',
        snapshotVersion: packageVersion,
        packageId: packageId,
        localTrace: SurvivalLocalTrace.offlineRealtimeContext(snapshot.now),
      );
    }

    final record = snapshot.arrivals;
    final hasValidArrivals =
        record != null &&
        (record.userId.isEmpty || record.userId == snapshot.accountId) &&
        record.arrivals.isNotEmpty;

    final reachedIds = hasValidArrivals
        ? record.reachedCheckpointIds
        : const <String>{};
    final contextCheckpoints = record?.context?.checkpoints ?? const [];
    final reachedNames = <String>{
      for (final cp in contextCheckpoints)
        if (reachedIds.contains(cp.id) && cp.name.trim().isNotEmpty)
          normalizeVietnameseText(cp.name),
    };

    int completedCount = 0;
    OfflineCheckpoint? nextStop;
    for (var i = 0; i < stops.length; i++) {
      final stop = stops[i];
      final normalizedStopName = normalizeVietnameseText(stop.name);
      final matchedByName = reachedNames.contains(normalizedStopName);
      final matchedByIndex =
          reachedNames.isEmpty && i < reachedIds.length && hasValidArrivals;
      if (matchedByName || matchedByIndex) {
        completedCount++;
      } else {
        nextStop ??= stop;
      }
    }

    final latestArrival = hasValidArrivals
        ? record.arrivals.reduce(
            (a, b) => a.confirmedAt.isAfter(b.confirmedAt) ? a : b,
          )
        : null;
    final pendingNote = hasValidArrivals && record.pendingCount > 0
        ? ' (ghi nhận cục bộ trên thiết bị, chưa đồng bộ mạng)'
        : '';
    final lastLine = latestArrival != null
        ? ' Check-in gần nhất lúc ${_formatVietnamTime(latestArrival.confirmedAt)}$pendingNote.'
        : ' Chưa có ghi nhận check-in cục bộ nào trên thiết bị.';
    final nextLine = nextStop != null
        ? ' Điểm tiếp theo theo gói đã lưu: ${nextStop.name}${nextStop.plannedAt != null ? ' (dự kiến ${_formatVietnamTime(nextStop.plannedAt!)})' : ''}.'
        : ' Bạn đã đi qua tất cả các điểm dừng trong gói chuyến đi này.';

    return SurvivalChatAnswer.local(
      '[Ngoại tuyến] Tiến độ cục bộ$packageLabel: $completedCount/${stops.length} điểm dừng.$lastLine$nextLine',
      snapshotVersion: packageVersion,
      packageId: packageId,
      localTrace: SurvivalLocalTrace.offlineRealtimeContext(snapshot.now),
    );
  }

  return null;
}

typedef ResolveOfflineRealtimeAnswer =
    Future<SurvivalChatAnswer?> Function({
      required String accountId,
      required String question,
      OfflineTripSelection? tripSelection,
      OfflineTrip? trip,
    });

/// Clock provider allowing deterministic offline evaluation runs (CTMS-098).
final offlineRealtimeNowProvider = Provider<DateTime Function()>(
  (ref) => DateTime.now,
);

/// Purely local Riverpod seam used by `SurvivalChatController` when offline.
/// Never performs network I/O; silently degrades missing stores to null.
final offlineRealtimeAnswerProvider = Provider<ResolveOfflineRealtimeAnswer>((
  ref,
) {
  return ({
    required String accountId,
    required String question,
    OfflineTripSelection? tripSelection,
    OfflineTrip? trip,
  }) async {
    if (!asksAboutOfflineRealtime(question)) return null;

    LocalGpsLog? latestGps;
    RouteDeviationRecord? deviation;
    CheckpointArrivalRecord? arrivals;

    final authorizedSelection =
        tripSelection != null && tripSelection.accountId == accountId
        ? tripSelection
        : null;
    if (authorizedSelection != null && trip != null) {
      final tripId = authorizedSelection.tripId;
      try {
        final logs = await ref.read(gpsLogStoreProvider).read(tripId);
        if (logs.isNotEmpty) {
          latestGps = logs.reduce(
            (a, b) => a.eventTime.isAfter(b.eventTime) ? a : b,
          );
        }
      } catch (_) {}
      try {
        deviation = await ref.read(routeDeviationStoreProvider).read(tripId);
      } catch (_) {}
      try {
        arrivals = await ref.read(checkpointArrivalStoreProvider).read(tripId);
      } catch (_) {}
    }

    return resolveOfflineRealtimeAnswer(
      question,
      OfflineRealtimeSnapshot(
        accountId: accountId,
        now: ref.read(offlineRealtimeNowProvider)(),
        tripSelection: authorizedSelection,
        trip: authorizedSelection != null ? trip : null,
        latestGps: latestGps,
        deviation: deviation,
        arrivals: arrivals,
      ),
    );
  };
});
