import 'package:flutter/material.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_spacing.dart';
import '../../../core/theme/app_typography.dart';
import '../../../core/widgets/ctms_button.dart';
import '../../offline_packages/presentation/package_policy_copy.dart';
import '../application/group_status_controller.dart';
import '../domain/group_status.dart';

/// The Porter decides on a Camper's request to leave, after meeting them (BR-501).
class EarlyLeaveSection extends StatefulWidget {
  const EarlyLeaveSection({
    super.key,
    required this.member,
    required this.controller,
  });
  final GroupMember member;
  final GroupStatusController controller;

  @override
  State<EarlyLeaveSection> createState() => _EarlyLeaveSectionState();
}

class _EarlyLeaveSectionState extends State<EarlyLeaveSection> {
  bool _busy = false;

  Future<void> _decide({required bool approve}) async {
    final name = widget.member.name;
    // Null when cancelled; empty for an approval.
    final reason = await showDialog<String>(
      context: context,
      builder: (_) => _DecisionDialog(name: name, approve: approve),
    );
    if (reason == null || !mounted) return;
    final messenger = ScaffoldMessenger.of(context);
    setState(() => _busy = true);
    final failure = await widget.controller.decideEarlyLeave(
      widget.member.earlyLeave!.id,
      declineReason: approve ? null : reason,
    );
    messenger.showSnackBar(
      SnackBar(
        backgroundColor: failure == null
            ? AppColors.statusSuccess
            : AppColors.statusDanger,
        content: Text(
          failure ??
              (approve
                  ? 'Đã xác nhận $name rời đoàn và báo chủ chuyến.'
                  : 'Đã ghi nhận chưa đồng ý. $name vẫn đi cùng đoàn.'),
        ),
      ),
    );
    if (mounted) setState(() => _busy = false);
  }

  @override
  Widget build(BuildContext context) {
    final request = widget.member.earlyLeave!;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const SizedBox(height: AppSpacing.xs),
        Text(
          request.pending
              ? 'Đã cam kết lúc ${packageTime(request.committedAt)}'
              : 'Rời đoàn lúc ${packageTime(request.resolvedAt!)}',
          style: AppTypography.caption,
        ),
        Text('Lý do: ${request.reason}'),
        Text('Người thân: ${request.emergencyPhone}'),
        if (request.pending) ...[
          const SizedBox(height: AppSpacing.sm),
          CtmsButton(
            label: 'Xác nhận cho rời đoàn',
            icon: Icons.logout,
            isLoading: _busy,
            onPressed: _busy ? null : () => _decide(approve: true),
          ),
          CtmsButton(
            label: 'Chưa đồng ý',
            variant: CtmsButtonVariant.ghost,
            onPressed: _busy ? null : () => _decide(approve: false),
          ),
        ],
      ],
    );
  }
}

class _DecisionDialog extends StatefulWidget {
  const _DecisionDialog({required this.name, required this.approve});
  final String name;
  final bool approve;

  @override
  State<_DecisionDialog> createState() => _DecisionDialogState();
}

class _DecisionDialogState extends State<_DecisionDialog> {
  final _reason = TextEditingController();
  bool _met = false;

  @override
  void dispose() {
    _reason.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final ready = widget.approve ? _met : _reason.text.trim().isNotEmpty;
    return AlertDialog(
      title: Text(widget.approve ? 'Xác nhận cho rời đoàn' : 'Chưa đồng ý'),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: widget.approve
              ? [
                  Text(
                    '${widget.name} sẽ rời đoàn và điện thoại ngừng gửi vị trí. Không thể hoàn tác.',
                  ),
                  CheckboxListTile(
                    contentPadding: EdgeInsets.zero,
                    controlAffinity: ListTileControlAffinity.leading,
                    value: _met,
                    onChanged: (value) => setState(() => _met = value ?? false),
                    title: const Text(
                      'Tôi đã gặp trực tiếp và thấy thành viên này đủ điều kiện tự về',
                    ),
                  ),
                ]
              : [
                  Text(
                    '${widget.name} sẽ thấy lý do và tiếp tục đi cùng đoàn.',
                  ),
                  TextField(
                    controller: _reason,
                    maxLength: 500,
                    maxLines: 3,
                    minLines: 1,
                    onChanged: (_) => setState(() {}),
                    decoration: const InputDecoration(labelText: 'Lý do'),
                  ),
                ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Quay lại'),
        ),
        FilledButton(
          onPressed: ready
              ? () => Navigator.pop(context, _reason.text.trim())
              : null,
          child: Text(widget.approve ? 'Cho rời đoàn' : 'Gửi'),
        ),
      ],
    );
  }
}
