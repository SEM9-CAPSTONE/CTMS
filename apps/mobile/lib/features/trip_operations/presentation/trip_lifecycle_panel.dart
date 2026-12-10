import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_spacing.dart';
import '../../../core/widgets/ctms_button.dart';
import '../../../core/widgets/ctms_status_badge.dart';
import '../../group_status/application/group_status_controller.dart';
import '../../group_status/data/group_status_api.dart';
import '../../group_status/presentation/roll_call_screen.dart';
import '../../offline_packages/presentation/package_policy_copy.dart';
import '../application/trip_operations_providers.dart';
import '../data/trip_operations_api.dart';
import '../domain/operational_trip.dart';
import 'trip_operations_copy.dart';

class TripLifecyclePanel extends ConsumerStatefulWidget {
  const TripLifecyclePanel({super.key, required this.tripKey, this.onChanged});
  final TripOperationsKey tripKey;
  final ValueChanged<TripLifecycle>? onChanged;

  @override
  ConsumerState<TripLifecyclePanel> createState() => _TripLifecyclePanelState();
}

class _TripLifecyclePanelState extends ConsumerState<TripLifecyclePanel> {
  bool _busy = false;
  bool _confirming = false;

  /// BR-499: the Porter accounts for every member before the Trip can end.
  Future<void> _end() async {
    if (_busy || _confirming) return;
    final key = widget.tripKey;
    setState(() => _busy = true);
    try {
      // Confirmations saved without signal belong to this Trip: send them first.
      final saved = ref.read(groupStatusControllerProvider(key));
      await saved?.refresh();
      if (!mounted) return;
      if (saved != null && saved.pending.isNotEmpty) {
        setState(() => _busy = false);
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            backgroundColor: AppColors.statusDanger,
            content: Text(
              'Còn nội dung chưa gửi được. Hãy kết nối mạng rồi thử lại.',
            ),
          ),
        );
        return;
      }
      final group = await ref
          .read(groupStatusApiProvider)
          .fetch(key.accountId, key.tripId);
      if (!mounted) return;
      final members = await Navigator.of(context).push(
        MaterialPageRoute<List<Map<String, Object?>>>(
          builder: (_) => RollCallScreen(group: group),
        ),
      );
      if (!mounted) return;
      setState(() => _busy = false);
      if (members != null) await _transition(start: false, members: members);
    } catch (error) {
      if (!mounted) return;
      setState(() => _busy = false);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          backgroundColor: AppColors.statusDanger,
          content: Text(lifecycleError(error)),
        ),
      );
    }
  }

  Future<void> _start() async {
    if (_busy || _confirming) return;
    setState(() => _confirming = true);
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Bắt đầu chuyến đi'),
        content: const Text(
          'Xác nhận đoàn đã sẵn sàng khởi hành? Giờ bắt đầu sẽ được ghi nhận ngay.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Quay lại'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Bắt đầu chuyến đi'),
          ),
        ],
      ),
    );
    if (!mounted) return;
    setState(() => _confirming = false);
    if (confirmed == true) await _transition(start: true);
  }

  Future<void> _transition({
    required bool start,
    List<Map<String, Object?>>? members,
  }) async {
    final key = widget.tripKey;
    if (ref.read(porterOperationsAccountProvider) != key.accountId) return;
    setState(() => _busy = true);
    try {
      final result = await ref
          .read(tripOperationsApiProvider)
          .transition(
            key.accountId,
            key.tripId,
            start: start,
            members: members,
          );
      if (!mounted ||
          ref.read(porterOperationsAccountProvider) != key.accountId ||
          widget.tripKey != key) {
        return;
      }
      widget.onChanged?.call(result);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          backgroundColor: AppColors.statusSuccess,
          content: Text(
            start ? 'Đã bắt đầu chuyến đi.' : 'Đã kết thúc chuyến đi.',
          ),
        ),
      );
    } catch (error) {
      if (!mounted ||
          ref.read(porterOperationsAccountProvider) != key.accountId) {
        return;
      }
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          backgroundColor: AppColors.statusDanger,
          content: Text(lifecycleError(error)),
        ),
      );
    } finally {
      if (mounted) {
        ref.invalidate(tripLifecycleProvider(key));
        ref.invalidate(assignedOperationalTripsProvider(key.accountId));
        setState(() => _busy = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    if (ref.watch(porterOperationsAccountProvider) !=
        widget.tripKey.accountId) {
      return const Text('Vui lòng đăng nhập lại.');
    }
    return ref
        .watch(tripLifecycleProvider(widget.tripKey))
        .when(
          skipLoadingOnRefresh: false,
          loading: () => const Center(child: CircularProgressIndicator()),
          error: (error, _) => Column(
            children: [
              Text(lifecycleError(error)),
              TextButton(
                onPressed: () =>
                    ref.invalidate(tripLifecycleProvider(widget.tripKey)),
                child: const Text('Thử lại'),
              ),
            ],
          ),
          data: (trip) => Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Align(
                alignment: Alignment.centerLeft,
                child: CtmsStatusBadge(
                  label: trip.status.label,
                  status: trip.status == OperationalTripStatus.ongoing
                      ? CtmsStatus.success
                      : CtmsStatus.neutral,
                ),
              ),
              if (trip.actualStartedAt != null) ...[
                const SizedBox(height: AppSpacing.md),
                Text('Bắt đầu thực tế: ${packageTime(trip.actualStartedAt!)}'),
              ],
              if (trip.actualEndedAt != null) ...[
                const SizedBox(height: AppSpacing.sm),
                Text('Kết thúc thực tế: ${packageTime(trip.actualEndedAt!)}'),
              ],
              if (trip.startBlockedReason != null) ...[
                const SizedBox(height: AppSpacing.md),
                Text(lifecycleReason(trip.startBlockedReason)),
              ],
              if (trip.status == OperationalTripStatus.published ||
                  trip.canEnd) ...[
                const SizedBox(height: AppSpacing.lg),
                CtmsButton(
                  label: trip.status == OperationalTripStatus.published
                      ? 'Bắt đầu chuyến đi'
                      : 'Kết thúc chuyến đi',
                  isLoading: _busy,
                  onPressed:
                      !_busy && !_confirming && (trip.canStart || trip.canEnd)
                      ? (trip.canStart ? _start : _end)
                      : null,
                ),
              ],
            ],
          ),
        );
  }
}
