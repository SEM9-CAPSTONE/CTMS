import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_spacing.dart';
import '../../../core/theme/app_typography.dart';
import '../../../core/widgets/ctms_button.dart';
import '../../../core/widgets/ctms_section_card.dart';
import '../../../core/widgets/ctms_status_badge.dart';
import '../../incidents/domain/trip_incident.dart' show newIncidentId;
import '../../offline_packages/presentation/package_policy_copy.dart';
import '../../trip_operations/application/trip_operations_providers.dart';
import '../application/group_status_controller.dart';
import '../domain/group_status.dart';
import 'device_loss_form.dart';
import 'proxy_arrival_sheet.dart';

/// Porter's view of the group during an ongoing Trip (BR-498).
class GroupStatusPanel extends ConsumerWidget {
  const GroupStatusPanel({super.key, required this.tripKey});
  final TripOperationsKey tripKey;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final controller = ref.watch(groupStatusControllerProvider(tripKey));
    if (controller == null) return const SizedBox.shrink();
    final members = controller.members
        .where((member) => member.status != 'left')
        .toList();
    return Padding(
      padding: const EdgeInsets.only(bottom: AppSpacing.lg),
      child: CtmsSectionCard(
        title: 'Tình trạng đoàn',
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (controller.pending.isNotEmpty) ...[
              Text(
                '${controller.pending.length} nội dung đã lưu trên máy, đang chờ gửi khi có mạng.',
                style: AppTypography.caption.copyWith(
                  color: AppColors.statusWarning,
                ),
              ),
              const SizedBox(height: AppSpacing.md),
            ],
            if (controller.refusals.isNotEmpty) ...[
              Text(
                'Có nội dung đã lưu không được ghi nhận: ${controller.refusals.join(' ')}',
                style: AppTypography.caption.copyWith(
                  color: AppColors.statusDanger,
                ),
              ),
              TextButton(
                onPressed: controller.dismissRefusals,
                child: const Text('Đã hiểu'),
              ),
            ],
            if (!controller.hasGroup && controller.loading)
              const Center(child: CircularProgressIndicator())
            else if (!controller.hasGroup) ...[
              Text(controller.error ?? 'Chưa có thông tin đoàn.'),
              TextButton(
                onPressed: controller.refresh,
                child: const Text('Thử lại'),
              ),
            ] else if (members.isEmpty)
              const Text('Chuyến đi chưa có thành viên.')
            else ...[
              if (controller.error != null) ...[
                Text(
                  'Đang hiển thị thông tin đã lưu. ${controller.error}',
                  style: AppTypography.caption,
                ),
                const SizedBox(height: AppSpacing.md),
              ],
              for (final (index, member) in members.indexed) ...[
                if (index > 0) const Divider(height: AppSpacing.xxl),
                _MemberTile(member: member, controller: controller),
              ],
            ],
          ],
        ),
      ),
    );
  }
}

class _MemberTile extends StatelessWidget {
  const _MemberTile({required this.member, required this.controller});
  final GroupMember member;
  final GroupStatusController controller;

  void _notify(BuildContext context, String text, {bool failed = false}) {
    if (!context.mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        backgroundColor: failed
            ? AppColors.statusDanger
            : AppColors.statusSuccess,
        content: Text(text),
      ),
    );
  }

  Future<void> _report(BuildContext context) async {
    final form = await showModalBottomSheet<DeviceLossInput>(
      context: context,
      isScrollControlled: true,
      builder: (_) => DeviceLossForm(memberName: member.name),
    );
    if (form == null) return;
    final (result, message) = await controller.submit(
      GroupAction.deviceLoss(
        id: newIncidentId(),
        memberId: member.id,
        reason: form.reason,
        note: form.note,
        at: DateTime.now(),
      ),
    );
    if (!context.mounted) return;
    _notify(context, switch (result) {
      GroupActionResult.sent => 'Đã báo cho chủ chuyến: ${member.name}.',
      GroupActionResult.saved =>
        'Đã lưu trên máy. Ứng dụng sẽ gửi khi có mạng.',
      GroupActionResult.refused => message!,
    }, failed: result == GroupActionResult.refused);
  }

  Future<void> _recover(BuildContext context) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Đã có lại điện thoại'),
        content: Text(
          'Xác nhận ${member.name} đã dùng lại được điện thoại? Sau đó điện thoại sẽ tự ghi nhận các điểm kiểm tra.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Quay lại'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Xác nhận'),
          ),
        ],
      ),
    );
    if (confirmed != true) return;
    final failure = await controller.recoverDevice(member.deviceLoss!.id);
    if (!context.mounted) return;
    _notify(
      context,
      failure ?? 'Đã ghi nhận ${member.name} có lại điện thoại.',
      failed: failure != null,
    );
  }

  @override
  Widget build(BuildContext context) {
    final loss = member.deviceLoss;
    final passed = controller.checkpoints
        .where((checkpoint) => member.arrivals.containsKey(checkpoint.id))
        .length;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Wrap(
          spacing: AppSpacing.sm,
          runSpacing: AppSpacing.xs,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            Text(member.name, style: AppTypography.bodyStrong),
            if (loss != null)
              CtmsStatusBadge(
                label: loss.reason.label,
                status: CtmsStatus.warning,
              )
            else if (!member.joined)
              const CtmsStatusBadge(
                label: 'Chưa điểm danh',
                status: CtmsStatus.neutral,
              ),
          ],
        ),
        const SizedBox(height: AppSpacing.xs),
        Text(
          'Đã qua $passed/${controller.checkpoints.length} điểm kiểm tra',
          style: AppTypography.caption,
        ),
        if (loss != null)
          Text(
            loss.pending
                ? 'Đã báo lúc ${packageTime(loss.reportedAt)}, chờ gửi'
                : 'Đã báo chủ chuyến lúc ${packageTime(loss.reportedAt)}',
            style: AppTypography.caption,
          ),
        if (member.joined) ...[
          const SizedBox(height: AppSpacing.sm),
          if (loss == null)
            CtmsButton(
              label: 'Báo mất điện thoại',
              icon: Icons.phonelink_erase_outlined,
              variant: CtmsButtonVariant.secondary,
              onPressed: () => _report(context),
            )
          else ...[
            CtmsButton(
              label: 'Xác nhận điểm kiểm tra thay',
              icon: Icons.where_to_vote_outlined,
              onPressed: controller.checkpoints.isEmpty
                  ? null
                  : () => showModalBottomSheet<void>(
                      context: context,
                      isScrollControlled: true,
                      builder: (_) => ProxyArrivalSheet(
                        memberId: member.id,
                        controller: controller,
                      ),
                    ),
            ),
            if (!loss.pending)
              CtmsButton(
                label: 'Đã có lại điện thoại',
                variant: CtmsButtonVariant.ghost,
                onPressed: () => _recover(context),
              ),
          ],
        ],
      ],
    );
  }
}
