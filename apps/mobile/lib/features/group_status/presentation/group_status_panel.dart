import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_spacing.dart';
import '../../../core/theme/app_typography.dart';
import '../../../core/widgets/ctms_button.dart';
import '../../../core/widgets/ctms_section_card.dart';
import '../../../core/widgets/ctms_status_badge.dart';
import '../../incidents/domain/trip_incident.dart' show newIncidentId;
import '../../gps_tracking/domain/gps_tracking_models.dart';
import '../../offline_packages/presentation/package_policy_copy.dart';
import '../../trip_operations/application/trip_operations_providers.dart';
import '../application/group_status_controller.dart';
import '../domain/group_status.dart';
import 'device_loss_form.dart';
import 'early_leave_section.dart';
import 'injury_forms.dart';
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
        .where(
          (member) =>
              member.status != 'left' ||
              member.journeyStop != null ||
              member.earlyLeave != null,
        )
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

class _MemberTile extends ConsumerWidget {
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

  void _notifyResult(
    BuildContext context,
    (GroupActionResult, String?) outcome,
    String sent,
  ) => _notify(context, switch (outcome.$1) {
    GroupActionResult.sent => sent,
    GroupActionResult.saved => 'Đã lưu trên máy. Ứng dụng sẽ gửi khi có mạng.',
    GroupActionResult.refused => outcome.$2!,
  }, failed: outcome.$1 == GroupActionResult.refused);

  Future<void> _injured(BuildContext context, WidgetRef ref) async {
    // Locating takes a while; start now, while the Porter fills in the form.
    final locating = ref.read(porterPositionProvider)();
    final form = await showModalBottomSheet<InjuryInput>(
      context: context,
      isScrollControlled: true,
      builder: (_) => InjuryForm(memberName: member.name),
    );
    if (form == null) return;
    if (!context.mounted) return;
    // Rescuers need the location, so wait for it, but keep the Porter from ending the Trip meanwhile.
    final navigator = Navigator.of(context, rootNavigator: true);
    unawaited(
      showDialog<void>(
        context: context,
        barrierDismissible: false,
        builder: (_) => const PopScope(
          canPop: false,
          child: AlertDialog(
            content: Text('Đang lấy vị trí và gửi báo cáo...'),
          ),
        ),
      ),
    );
    final (GroupActionResult, String?) outcome;
    try {
      outcome = await _sendInjury(form, locating);
    } finally {
      navigator.pop();
    }
    if (!context.mounted) return;
    _notifyResult(
      context,
      outcome,
      form.stops
          ? 'Đã báo chủ chuyến: ${member.name} đang chờ cứu trợ.'
          : 'Đã báo sự cố của ${member.name} cho chủ chuyến.',
    );
  }

  Future<(GroupActionResult, String?)> _sendInjury(
    InjuryInput form,
    Future<GpsSample?> locating,
  ) async {
    final at = DateTime.now();
    final position = await locating
        .then<GpsSample?>((found) => found)
        .timeout(const Duration(seconds: 10), onTimeout: () => null);
    final incidentId = newIncidentId();
    final reported = await controller.submit(
      GroupAction.incident(
        id: incidentId,
        memberId: member.id,
        category: form.category,
        severity: form.severity,
        description: form.description,
        at: at,
        location: position == null
            ? null
            : {
                'latitude': position.latitude,
                'longitude': position.longitude,
                'accuracyMeters': position.accuracyMeters,
                'capturedAt': position.capturedAt.toUtc().toIso8601String(),
              },
      ),
    );
    if (!form.stops || reported.$1 == GroupActionResult.refused) {
      return reported;
    }
    return controller.submit(
      GroupAction.journeyStop(
        id: newIncidentId(),
        memberId: member.id,
        incidentId: incidentId,
        at: at,
      ),
    );
  }

  Future<void> _handOver(BuildContext context, JourneyStop stop) async {
    final form = await showModalBottomSheet<HandoverInput>(
      context: context,
      isScrollControlled: true,
      builder: (_) => HandoverForm(memberName: member.name),
    );
    if (form == null) return;
    final outcome = await controller.submit(
      GroupAction.handover(
        stopId: stop.id,
        memberId: member.id,
        receiver: form.receiver,
        receiverName: form.receiverName,
        note: form.note,
        at: DateTime.now(),
      ),
    );
    if (!context.mounted) return;
    _notifyResult(context, outcome, 'Đã ghi nhận bàn giao ${member.name}.');
  }

  Future<void> _resume(BuildContext context, JourneyStop stop) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Đi tiếp được'),
        content: Text(
          'Xác nhận ${member.name} đã ổn và tiếp tục hành trình cùng đoàn?',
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
    final failure = await controller.resumeJourney(stop.id);
    if (!context.mounted) return;
    _notify(
      context,
      failure ?? '${member.name} đã tiếp tục hành trình.',
      failed: failure != null,
    );
  }

  Future<void> _recover(BuildContext context) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Điện thoại dùng lại được'),
        content: Text(
          'Xác nhận điện thoại của ${member.name} đã hoạt động bình thường? Sau đó điện thoại sẽ tự ghi nhận các điểm kiểm tra.',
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
      failure ?? 'Đã ghi nhận điện thoại của ${member.name} dùng lại được.',
      failed: failure != null,
    );
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final loss = member.deviceLoss;
    final stop = member.journeyStop;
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
            if (stop != null)
              CtmsStatusBadge(
                label: stop.waiting ? 'Đang chờ cứu trợ' : 'Đã bàn giao',
                status: stop.waiting ? CtmsStatus.danger : CtmsStatus.neutral,
              ),
            if (member.earlyLeave != null)
              CtmsStatusBadge(
                label: member.askingToLeave
                    ? 'Xin rời đoàn sớm'
                    : 'Đã rời đoàn',
                status: member.askingToLeave
                    ? CtmsStatus.warning
                    : CtmsStatus.neutral,
              ),
            if (loss != null)
              CtmsStatusBadge(
                label: loss.reason.label,
                status: CtmsStatus.warning,
              )
            else if (member.status == 'registered')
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
        if (stop != null)
          Text(
            '${stop.waiting ? 'Dừng hành trình lúc ${packageTime(stop.stoppedAt)}' : 'Bàn giao cho ${stop.receiverName ?? 'người tiếp nhận'} lúc ${packageTime(stop.resolvedAt ?? stop.stoppedAt)}'}${stop.pending ? ', chờ gửi' : ''}',
            style: AppTypography.caption,
          ),
        if (member.earlyLeave != null && stop == null)
          EarlyLeaveSection(member: member, controller: controller),
        if (stop != null && stop.waiting) ...[
          const SizedBox(height: AppSpacing.sm),
          CtmsButton(
            label: 'Bàn giao người bị thương',
            icon: Icons.handshake_outlined,
            onPressed: () => _handOver(context, stop),
          ),
          if (!stop.pending)
            CtmsButton(
              label: 'Đã ổn, đi tiếp được',
              variant: CtmsButtonVariant.ghost,
              onPressed: () => _resume(context, stop),
            ),
        ] else if (member.joined && stop == null) ...[
          const SizedBox(height: AppSpacing.sm),
          CtmsButton(
            label: 'Báo bị thương hoặc ốm',
            icon: Icons.medical_services_outlined,
            variant: CtmsButtonVariant.secondary,
            onPressed: () => _injured(context, ref),
          ),
          const SizedBox(height: AppSpacing.sm),
          if (loss == null)
            CtmsButton(
              label: 'Báo sự cố điện thoại',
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
                label: 'Điện thoại dùng lại được',
                variant: CtmsButtonVariant.ghost,
                onPressed: () => _recover(context),
              ),
          ],
        ],
      ],
    );
  }
}
