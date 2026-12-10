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
              for (final checkpoint in widget.controller.checkpoints)
                _row(checkpoint, member?.arrivals[checkpoint.id]),
            ],
          ),
        ),
      );
    },
  );

  Widget _row(GroupCheckpoint checkpoint, ArrivalSource? source) => ListTile(
    contentPadding: EdgeInsets.zero,
    title: Text(checkpoint.name),
    subtitle: Text(source?.label ?? 'Chưa xác nhận'),
    trailing: source != null
        ? const Icon(Icons.check_circle, color: AppColors.statusSuccess)
        : TextButton(
            onPressed: _busyCheckpoint == null
                ? () => _confirm(checkpoint)
                : null,
            child: Text(
              _busyCheckpoint == checkpoint.id
                  ? 'Đang gửi...'
                  : 'Xác nhận thay',
            ),
          ),
  );
}
