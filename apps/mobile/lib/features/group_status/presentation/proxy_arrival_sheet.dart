import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_spacing.dart';
import '../../../core/theme/app_typography.dart';
import '../../incidents/domain/trip_incident.dart' show newIncidentId;
import '../application/group_status_controller.dart';
import '../domain/group_status.dart';

/// Confirms checkpoints for one member whose phone is unusable.
class ProxyArrivalSheet extends ConsumerStatefulWidget {
  const ProxyArrivalSheet({
    super.key,
    required this.memberId,
    required this.controller,
  });
  final String memberId;
  final GroupStatusController controller;

  @override
  ConsumerState<ProxyArrivalSheet> createState() => _ProxyArrivalSheetState();
}

class _ProxyArrivalSheetState extends ConsumerState<ProxyArrivalSheet> {
  String? _busyCheckpoint;
  String? _message;
  bool _failed = false;

  Future<void> _confirm(GroupCheckpoint checkpoint) async {
    final at = DateTime.now();
    setState(() {
      _busyCheckpoint = checkpoint.id;
      _message = null;
    });
    final position = await ref.read(porterPositionProvider)();
    final (result, refusal) = await widget.controller.submit(
      GroupAction.arrival(
        id: newIncidentId(),
        memberId: widget.memberId,
        checkpointId: checkpoint.id,
        at: at,
        coordinates: position == null
            ? null
            : [position.longitude, position.latitude],
      ),
    );
    if (!mounted) return;
    setState(() {
      _busyCheckpoint = null;
      _failed = result == GroupActionResult.refused;
      _message = switch (result) {
        GroupActionResult.sent =>
          position == null
              ? 'Đã xác nhận thay, không kèm vị trí vì chưa có GPS.'
              : 'Đã xác nhận thay tại ${checkpoint.name}.',
        GroupActionResult.saved =>
          'Đã lưu trên máy. Ứng dụng sẽ gửi khi có mạng.',
        GroupActionResult.refused => refusal,
      };
    });
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: widget.controller,
    builder: (context, _) {
      final member = widget.controller.members
          .where((member) => member.id == widget.memberId)
          .firstOrNull;
      return SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(AppSpacing.lg),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                'Xác nhận thay: ${member?.name ?? ''}',
                style: AppTypography.h2,
              ),
              const SizedBox(height: AppSpacing.sm),
              const Text(
                'Chỉ xác nhận khi thành viên đang ở cùng bạn tại điểm kiểm tra.',
              ),
              if (_message != null) ...[
                const SizedBox(height: AppSpacing.sm),
                Text(
                  _message!,
                  style: AppTypography.bodyStrong.copyWith(
                    color: _failed
                        ? AppColors.statusDanger
                        : AppColors.statusSuccess,
                  ),
                ),
              ],
              const SizedBox(height: AppSpacing.sm),
              ..._route(member),
            ],
          ),
        ),
      );
    },
  );

  /// The checkpoints in walking order, so the Porter can match them to where they stand.
  List<Widget> _route(GroupMember? member) {
    final checkpoints = widget.controller.checkpoints;
    final next = checkpoints.indexWhere(
      (checkpoint) => member?.arrivals[checkpoint.id] == null,
    );
    return [
      for (final (index, checkpoint) in checkpoints.indexed)
        _row(
          checkpoint,
          member?.arrivals[checkpoint.id],
          number: index + 1,
          isNext: index == next,
          isLast: index == checkpoints.length - 1,
        ),
    ];
  }

  Widget _row(
    GroupCheckpoint checkpoint,
    ArrivalSource? source, {
    required int number,
    required bool isNext,
    required bool isLast,
  }) {
    final busy = _busyCheckpoint == checkpoint.id;
    final confirm = _busyCheckpoint == null ? () => _confirm(checkpoint) : null;
    final label = Text(busy ? 'Đang gửi...' : 'Xác nhận thay');
    return IntrinsicHeight(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Column(
            children: [
              _StepMarker(
                number: number,
                done: source != null,
                isFinish: checkpoint.isFinish,
              ),
              if (!isLast)
                const Expanded(
                  child: VerticalDivider(
                    width: 2,
                    thickness: 2,
                    color: AppColors.border,
                  ),
                ),
            ],
          ),
          const SizedBox(width: AppSpacing.md),
          Expanded(
            child: Padding(
              padding: const EdgeInsets.only(bottom: AppSpacing.xl),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  if (checkpoint.isStart || checkpoint.isFinish)
                    Text(
                      checkpoint.isStart ? 'Xuất phát' : 'Đích đến',
                      style: AppTypography.caption.copyWith(
                        color: AppColors.brandPrimary,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  Text(
                    '$number. ${checkpoint.name}',
                    style: AppTypography.bodyStrong,
                  ),
                  Text(
                    source?.label ??
                        (isNext ? 'Điểm tiếp theo' : 'Chưa xác nhận'),
                    style: AppTypography.caption,
                  ),
                ],
              ),
            ),
          ),
          if (source == null)
            Align(
              alignment: Alignment.topRight,
              child: isNext
                  ? FilledButton(onPressed: confirm, child: label)
                  : TextButton(onPressed: confirm, child: label),
            ),
        ],
      ),
    );
  }
}

/// Position on the route: its number, a flag at the destination, a tick once confirmed.
class _StepMarker extends StatelessWidget {
  const _StepMarker({
    required this.number,
    required this.done,
    required this.isFinish,
  });
  final int number;
  final bool done;
  final bool isFinish;

  @override
  Widget build(BuildContext context) => Container(
    width: 32,
    height: 32,
    alignment: Alignment.center,
    decoration: BoxDecoration(
      shape: BoxShape.circle,
      color: done ? AppColors.statusSuccess : AppColors.surface,
      border: Border.all(
        color: done ? AppColors.statusSuccess : AppColors.brandPrimary,
        width: 2,
      ),
    ),
    child: done
        ? const Icon(Icons.check, size: 18, color: Colors.white)
        : isFinish
        ? const Icon(Icons.flag, size: 18, color: AppColors.brandPrimary)
        : Text(
            '$number',
            style: AppTypography.bodyStrong.copyWith(
              color: AppColors.brandPrimary,
            ),
          ),
  );
}
