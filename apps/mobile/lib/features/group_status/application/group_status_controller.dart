import 'dart:async';

import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/api/api_exception.dart';
import '../../gps_tracking/application/gps_location_source.dart';
import '../../gps_tracking/domain/gps_tracking_models.dart';
import '../../trip_operations/application/trip_operations_providers.dart';
import '../data/group_status_api.dart';
import '../data/group_status_store.dart';
import '../domain/group_status.dart';

/// What happened to a Porter action: the server has it, the phone keeps it, or it was refused.
enum GroupActionResult { sent, saved, refused }

bool isRetryableGroupError(Object error) {
  if (error is! ApiException) return true;
  final status = error.statusCode;
  return status == null ||
      status == 401 ||
      status == 408 ||
      status == 429 ||
      status >= 500;
}

String groupStatusError(Object error) {
  if (error is ApiException) {
    final body = error.errorData;
    final code = body is Map ? body['code'] : null;
    final message = switch (code) {
      'TRIP_NOT_ONGOING' =>
        'Chuyến đi không còn diễn ra nên không ghi nhận được.',
      'TRIP_MEMBER_NOT_FOUND' =>
        'Thành viên này chưa điểm danh hoặc không còn trong đoàn.',
      'TRIP_NOT_ACCESSIBLE' =>
        'Bạn không còn được phân công phụ trách chuyến này.',
      'INJURED_MEMBER_NOT_FOUND' =>
        'Chưa ghi nhận được dừng hành trình. Thành viên phải đã điểm danh và có sự cố được ghi nhận.',
      'JOURNEY_STOP_ALREADY_RESOLVED' =>
        'Tình trạng của thành viên này đã được cập nhật trước đó.',
      'MEMBER_AWAITING_RESCUE' =>
        'Thành viên đang chờ cứu trợ. Hãy bàn giao thay vì cho rời đoàn.',
      'MEMBER_SOS_OPEN' =>
        'Thành viên còn SOS chưa xử lý xong nên chưa thể rời đoàn.',
      'EARLY_LEAVE_ALREADY_RESOLVED' || 'MEMBER_ALREADY_LEFT' =>
        'Yêu cầu rời đoàn này đã được xử lý hoặc đã rút lại.',
      'DEVICE_LOSS_TIME_INVALID' || 'JOURNEY_STOP_TIME_INVALID' =>
        'Giờ trên điện thoại chưa đúng. Hãy chỉnh lại giờ rồi thử lại.',
      _ => null,
    };
    if (message != null) return message;
    if (error.statusCode == 401) {
      return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
    }
    if (error.statusCode == 403 || error.statusCode == 404) {
      return 'Bạn không còn được phân công phụ trách chuyến này.';
    }
    if (error.statusCode == 400 || error.statusCode == 422) {
      return 'Thông tin chưa hợp lệ. Vui lòng kiểm tra lại.';
    }
    if (error.kind == ApiExceptionKind.network ||
        error.kind == ApiExceptionKind.timeout) {
      return 'Chưa kết nối được máy chủ. Vui lòng thử lại khi có mạng.';
    }
  }
  return 'Chưa cập nhật được tình trạng đoàn. Vui lòng thử lại.';
}

class GroupStatusController extends ChangeNotifier with WidgetsBindingObserver {
  GroupStatusController({
    required this.accountId,
    required this.tripId,
    required this.api,
    required this.store,
    Duration pollInterval = const Duration(seconds: 30),
  }) {
    WidgetsBinding.instance.addObserver(this);
    ready = _load();
    _timer = Timer.periodic(pollInterval, (_) => unawaited(refresh()));
  }

  final String accountId;
  final String tripId;
  final GroupStatusApi api;
  final GroupStatusStore store;

  /// Completes once the phone's saved copy and the first server read are done.
  late final Future<void> ready;

  GroupStatus? _group;
  List<GroupAction> pending = const [];
  String? error;
  bool loading = true;
  Timer? _timer;
  bool _disposed = false;
  Future<void>? _running;
  final Map<String, Object> _refusals = {};

  /// Saved actions the server refused while they were sent in the background.
  List<String> get refusals => _refusals.values.map(groupStatusError).toList();

  void dismissRefusals() {
    _refusals.clear();
    _changed();
  }

  List<GroupCheckpoint> get checkpoints => _group?.checkpoints ?? const [];
  bool get hasGroup => _group != null;

  /// Server members with the actions still waiting on this phone applied.
  List<GroupMember> get members => [
    for (final member in _group?.members ?? const <GroupMember>[])
      member.withPending(
        deviceLoss: pending
            .where(
              (action) =>
                  action.kind == GroupActionKind.deviceLoss &&
                  action.memberId == member.id,
            )
            .map(
              (action) => DeviceLoss(
                id: action.id,
                reason: DeviceLossReason.parse(action.payload['reason']),
                reportedAt: action.payload['reportedAt']! as String,
                pending: true,
              ),
            )
            .firstOrNull,
        journeyStop: _pendingStop(member),
        checkpointIds: pending
            .where(
              (action) =>
                  action.kind == GroupActionKind.arrival &&
                  action.memberId == member.id,
            )
            .map((action) => action.checkpointId!),
      ),
  ];

  /// The member's journey stop once the actions saved on this phone are counted.
  JourneyStop? _pendingStop(GroupMember member) {
    JourneyStop? result;
    for (final action in pending.where((item) => item.memberId == member.id)) {
      if (action.kind == GroupActionKind.journeyStop) {
        result = JourneyStop(
          id: action.id,
          waiting: true,
          stoppedAt: action.payload['stoppedAt']! as String,
          pending: true,
        );
      } else if (action.kind == GroupActionKind.handover) {
        final at = action.payload['handedOverAt']! as String;
        result = JourneyStop(
          id: action.stopId!,
          waiting: false,
          stoppedAt: (result ?? member.journeyStop)?.stoppedAt ?? at,
          receiverName: action.payload['receiverName'] as String?,
          resolvedAt: at,
          pending: true,
        );
      }
    }
    return result;
  }

  void _changed() {
    if (!_disposed) notifyListeners();
  }

  Future<void> _load() async {
    try {
      final saved = await store.read(accountId, tripId);
      _group = saved.group;
      pending = saved.pending;
    } catch (_) {
      // A damaged copy must not stop the Porter from reading the server.
    }
    _changed();
    await _run();
  }

  Future<void> _save() => store.write(
    accountId,
    tripId,
    SavedGroupStatus(group: _group, pending: pending),
  );

  Future<void> refresh() => ready.then((_) => _run());

  /// Sends waiting actions in order, then reads the group. Never runs twice at once.
  Future<void> _run() =>
      _running ??= _synchronize().whenComplete(() => _running = null);

  Future<void> _synchronize() async {
    try {
      for (final action in List.of(pending)) {
        if (_disposed) return;
        try {
          await api.send(accountId, tripId, action);
        } catch (failure) {
          if (isRetryableGroupError(failure)) rethrow;
          _refusals[action.id] = failure;
        }
        pending = pending.where((item) => item.id != action.id).toList();
        await _save();
        _changed();
      }
      if (_disposed) return;
      _group = await api.fetch(accountId, tripId);
      error = null;
      await _save();
    } catch (failure) {
      error = groupStatusError(failure);
    } finally {
      loading = false;
      _changed();
    }
  }

  /// Keeps the action on the phone first, so a crash or lost signal cannot drop it.
  Future<(GroupActionResult, String?)> submit(GroupAction action) async {
    await ready;
    // Let an in-flight pass finish; it took its list of actions before this one.
    await _running;
    pending = [...pending, action];
    try {
      await _save();
    } catch (_) {
      pending = pending.where((item) => item.id != action.id).toList();
      return (
        GroupActionResult.refused,
        'Không lưu được trên điện thoại. Vui lòng thử lại.',
      );
    }
    _changed();
    await _run();
    final refusal = _refusals.remove(action.id);
    if (refusal != null) {
      _changed();
      return (GroupActionResult.refused, groupStatusError(refusal));
    }
    if (!pending.any((item) => item.id == action.id)) {
      return (GroupActionResult.sent, null);
    }
    pending = [
      for (final item in pending) item.id == action.id ? item.offline() : item,
    ];
    await _save();
    return (GroupActionResult.saved, null);
  }

  Future<String?> recoverDevice(String lossId) =>
      _online(() => api.recoverDevice(accountId, tripId, lossId));

  Future<String?> resumeJourney(String stopId) =>
      _online(() => api.resumeJourney(accountId, tripId, stopId));

  Future<String?> decideEarlyLeave(String requestId, {String? declineReason}) =>
      _online(
        () => api.decideEarlyLeave(
          accountId,
          tripId,
          requestId,
          declineReason: declineReason,
        ),
      );

  Future<String?> _online(Future<void> Function() request) async {
    try {
      await request();
      await refresh();
      return null;
    } catch (failure) {
      return groupStatusError(failure);
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) unawaited(refresh());
  }

  @override
  void dispose() {
    _disposed = true;
    _timer?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }
}

final groupStatusControllerProvider = ChangeNotifierProvider.autoDispose
    .family<GroupStatusController?, TripOperationsKey>((ref, key) {
      if (ref.watch(porterOperationsAccountProvider) != key.accountId) {
        return null;
      }
      return GroupStatusController(
        accountId: key.accountId,
        tripId: key.tripId,
        api: ref.watch(groupStatusApiProvider),
        store: ref.watch(groupStatusStoreProvider),
      );
    });

/// Where the Porter is, or null when the phone cannot tell.
final porterPositionProvider = Provider<Future<GpsSample?> Function()>(
  (ref) => () async {
    try {
      const source = GeolocatorLocationSource();
      var permission = await source.checkPermission();
      if (permission == GpsPermissionState.denied) {
        permission = await source.requestPermission();
      }
      if (permission != GpsPermissionState.granted) return null;
      return await source.currentSample(timeLimit: const Duration(seconds: 10));
    } catch (_) {
      return null;
    }
  },
);
