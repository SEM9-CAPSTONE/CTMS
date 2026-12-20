import 'package:flutter/material.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_spacing.dart';
import '../../../core/theme/app_typography.dart';
import '../../../core/widgets/ctms_alert_banner.dart';
import '../domain/group_status.dart';
import 'group_widgets.dart';

enum _Outcome {
  safe('safe', 'Có mặt an toàn'),
  leftEarly('left_early', 'Rời đoàn sớm'),
  absent('absent', 'Không tham gia');

  const _Outcome(this.code, this.label);
  final String code;
  final String label;
}

/// Final roll call before ending a Trip (BR-499). Pops the outcomes to send, or null.
class RollCallScreen extends StatefulWidget {
  const RollCallScreen({super.key, required this.group});
  final GroupStatus group;

  @override
  State<RollCallScreen> createState() => _RollCallScreenState();
}

class _RollCallScreenState extends State<RollCallScreen> {
  final Map<String, _Outcome> _outcomes = {};
  final Map<String, String> _reasons = {};

  late final List<GroupMember> _awaiting = widget.group.members
      .where((member) => member.awaitingRescue)
      .toList();
  late final List<GroupMember> _asking = widget.group.members
      .where((member) => member.askingToLeave && !member.awaitingRescue)
      .toList();
  late final List<GroupMember> _members = widget.group.accountable
      .where((member) => !member.awaitingRescue)
      .toList();

  bool _done(GroupMember member) {
    final outcome = _outcomes[member.id];
    return outcome == _Outcome.safe ||
        (outcome != null && (_reasons[member.id] ?? '').trim().isNotEmpty);
  }

  /// Why the Trip cannot end yet, or null.
  String? get _blocked {
    if (widget.group.openSosCount > 0) {
      return 'Còn yêu cầu SOS chưa xử lý xong. Hãy liên hệ chủ chuyến để đóng SOS.';
    }
    if (_awaiting.isNotEmpty) return 'Chưa bàn giao người chờ cứu trợ.';
    if (_asking.isNotEmpty) return 'Chưa xử lý yêu cầu rời đoàn.';
    final missing = _members.where((member) => !_done(member)).length;
    return missing == 0 ? null : 'Còn $missing thành viên chưa rõ tình trạng.';
  }

  String get _awaitingMessage =>
      '${_awaiting.map((member) => member.name).join(', ')} đang chờ cứu trợ. Hãy bàn giao trong phần Tình trạng đoàn trước khi kết thúc.';

  Future<void> _submit() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Kết thúc chuyến đi'),
        content: const Text(
          'Giờ kết thúc sẽ được ghi nhận ngay và không thể hoàn tác.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Quay lại'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Kết thúc chuyến đi'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    Navigator.pop<List<Map<String, Object?>>>(context, [
      for (final member in _members)
        {
          'memberId': member.id,
          'outcome': _outcomes[member.id]!.code,
          if (_outcomes[member.id] != _Outcome.safe)
            'reason': _reasons[member.id]!.trim(),
        },
    ]);
  }

  @override
  Widget build(BuildContext context) {
    final blocked = _blocked;
    return Scaffold(
      appBar: AppBar(title: const Text('Điểm danh trước khi kết thúc')),
      body: ListView(
        padding: const EdgeInsets.all(AppSpacing.lg),
        children: [
          const Text(
            'Chọn tình trạng thực tế của từng thành viên. Điểm kiểm tra chưa qua không ảnh hưởng đến việc kết thúc.',
          ),
          if (widget.group.openSosCount > 0) ...[
            const SizedBox(height: AppSpacing.lg),
            const CtmsAlertBanner(
              severity: CtmsAlertSeverity.danger,
              title: 'Chưa thể kết thúc chuyến đi',
              message:
                  'Còn yêu cầu SOS chưa xử lý xong. Hãy liên hệ chủ chuyến để đóng SOS.',
            ),
          ],
          if (_awaiting.isNotEmpty) ...[
            const SizedBox(height: AppSpacing.lg),
            CtmsAlertBanner(
              severity: CtmsAlertSeverity.danger,
              title: 'Còn thành viên chờ cứu trợ',
              message: _awaitingMessage,
            ),
          ],
          if (_asking.isNotEmpty) ...[
            const SizedBox(height: AppSpacing.lg),
            CtmsAlertBanner(
              severity: CtmsAlertSeverity.warning,
              title: 'Còn yêu cầu rời đoàn chưa xử lý',
              message:
                  '${_asking.map((member) => member.name).join(', ')} đang xin rời đoàn. Hãy xác nhận hoặc từ chối trong phần Tình trạng đoàn trước khi kết thúc.',
            ),
          ],
          const SizedBox(height: AppSpacing.lg),
          if (_members.isEmpty && _awaiting.isEmpty)
            const Text('Không có thành viên nào cần điểm danh.'),
          for (final member in _members) _card(member),
          const SizedBox(height: AppSpacing.sm),
          const Text(
            'Nếu có người thất lạc hoặc bị thương, hãy báo sự cố và chưa kết thúc chuyến đi.',
          ),
        ],
      ),
      bottomNavigationBar: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(AppSpacing.lg),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (blocked != null) ...[
                Text(
                  blocked,
                  textAlign: TextAlign.center,
                  style: AppTypography.caption,
                ),
                const SizedBox(height: AppSpacing.sm),
              ],
              GroupSubmitButton(
                label: 'Kết thúc chuyến đi',
                onPressed: blocked == null ? _submit : null,
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _card(GroupMember member) {
    final outcome = _outcomes[member.id];
    return Card(
      margin: const EdgeInsets.only(bottom: AppSpacing.md),
      color: AppColors.surface,
      child: Padding(
        padding: const EdgeInsets.all(AppSpacing.lg),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(member.name, style: AppTypography.bodyStrong),
            if (member.deviceLoss != null)
              Text(
                member.deviceLoss!.reason.label,
                style: AppTypography.caption,
              ),
            if (!member.joined)
              const Text(
                'Chưa điểm danh đầu chuyến',
                style: AppTypography.caption,
              ),
            const SizedBox(height: AppSpacing.sm),
            Wrap(
              spacing: AppSpacing.sm,
              children: [
                for (final option in _Outcome.values)
                  if (option != _Outcome.absent || !member.joined)
                    GroupChoiceChip(
                      label: option.label,
                      selected: outcome == option,
                      onSelected: () =>
                          setState(() => _outcomes[member.id] = option),
                    ),
              ],
            ),
            if (outcome != null && outcome != _Outcome.safe)
              Padding(
                padding: const EdgeInsets.only(top: AppSpacing.md),
                child: TextFormField(
                  key: ValueKey('reason-${member.id}'),
                  initialValue: _reasons[member.id],
                  maxLength: 500,
                  decoration: const InputDecoration(labelText: 'Lý do'),
                  onChanged: (value) =>
                      setState(() => _reasons[member.id] = value),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
