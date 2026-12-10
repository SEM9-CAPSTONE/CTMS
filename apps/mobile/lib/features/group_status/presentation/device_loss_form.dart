import 'package:flutter/material.dart';

import '../../../core/theme/app_spacing.dart';
import '../../../core/theme/app_typography.dart';
import '../domain/group_status.dart';
import 'group_widgets.dart';

typedef DeviceLossInput = ({DeviceLossReason reason, String note});

class DeviceLossForm extends StatefulWidget {
  const DeviceLossForm({super.key, required this.memberName});
  final String memberName;

  @override
  State<DeviceLossForm> createState() => _DeviceLossFormState();
}

class _DeviceLossFormState extends State<DeviceLossForm> {
  DeviceLossReason? _reason;
  bool _met = false;
  final _note = TextEditingController();

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => SafeArea(
    child: SingleChildScrollView(
      padding: EdgeInsets.fromLTRB(
        AppSpacing.lg,
        AppSpacing.xl,
        AppSpacing.lg,
        AppSpacing.lg + MediaQuery.viewInsetsOf(context).bottom,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            'Sự cố điện thoại: ${widget.memberName}',
            style: AppTypography.h2,
          ),
          const SizedBox(height: AppSpacing.sm),
          const Text(
            'Dùng khi điện thoại của thành viên không tự ghi nhận được điểm kiểm tra. Chủ chuyến sẽ được báo rằng vị trí của họ có thể không còn đúng, và bạn có thể xác nhận điểm kiểm tra thay.',
          ),
          const SizedBox(height: AppSpacing.lg),
          Wrap(
            spacing: AppSpacing.sm,
            children: [
              for (final reason in DeviceLossReason.values)
                GroupChoiceChip(
                  label: reason.label,
                  selected: _reason == reason,
                  onSelected: () => setState(() => _reason = reason),
                ),
            ],
          ),
          const SizedBox(height: AppSpacing.md),
          TextField(
            controller: _note,
            maxLength: 500,
            maxLines: 2,
            decoration: const InputDecoration(
              labelText: 'Ghi chú (không bắt buộc)',
            ),
          ),
          CheckboxListTile(
            contentPadding: EdgeInsets.zero,
            controlAffinity: ListTileControlAffinity.leading,
            value: _met,
            onChanged: (value) => setState(() => _met = value ?? false),
            title: const Text(
              'Tôi đã gặp trực tiếp và thành viên này vẫn an toàn',
            ),
          ),
          const SizedBox(height: AppSpacing.md),
          GroupSubmitButton(
            label: 'Gửi báo cáo',
            onPressed: _reason == null || !_met
                ? null
                : () => Navigator.pop(context, (
                    reason: _reason!,
                    note: _note.text,
                  )),
          ),
        ],
      ),
    ),
  );
}
