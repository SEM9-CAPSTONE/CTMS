import 'package:flutter/material.dart';

import '../../../core/theme/app_spacing.dart';
import '../../../core/theme/app_typography.dart';
import '../../incidents/domain/trip_incident.dart';
import '../domain/group_status.dart';
import 'group_widgets.dart';

typedef InjuryInput = ({
  String category,
  String severity,
  String description,
  bool stops,
});

typedef HandoverInput = ({
  JourneyStopReceiver receiver,
  String receiverName,
  String note,
});

class _SheetBody extends StatelessWidget {
  const _SheetBody({required this.title, required this.children});
  final String title;
  final List<Widget> children;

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
          Text(title, style: AppTypography.h2),
          const SizedBox(height: AppSpacing.lg),
          ...children,
        ],
      ),
    ),
  );
}

class InjuryForm extends StatefulWidget {
  const InjuryForm({super.key, required this.memberName});
  final String memberName;

  @override
  State<InjuryForm> createState() => _InjuryFormState();
}

class _InjuryFormState extends State<InjuryForm> {
  static const _categories = ['injury', 'illness'];
  String _category = _categories.first;
  String? _severity;
  bool? _stops;
  final _description = TextEditingController();

  @override
  void dispose() {
    _description.dispose();
    super.dispose();
  }

  bool get _complete =>
      _severity != null &&
      _stops != null &&
      _description.text.trim().isNotEmpty;

  @override
  Widget build(BuildContext context) => _SheetBody(
    title: 'Báo bị thương hoặc ốm: ${widget.memberName}',
    children: [
      Wrap(
        spacing: AppSpacing.sm,
        children: [
          for (final category in _categories)
            GroupChoiceChip(
              label: incidentCategories[category]!,
              selected: _category == category,
              onSelected: () => setState(() => _category = category),
            ),
        ],
      ),
      const SizedBox(height: AppSpacing.md),
      const Text('Mức độ', style: AppTypography.bodyStrong),
      Wrap(
        spacing: AppSpacing.sm,
        children: [
          for (final entry in incidentSeverities.entries)
            GroupChoiceChip(
              label: entry.value,
              selected: _severity == entry.key,
              onSelected: () => setState(() => _severity = entry.key),
            ),
        ],
      ),
      const SizedBox(height: AppSpacing.md),
      TextField(
        controller: _description,
        maxLength: incidentDescriptionMaxLength,
        maxLines: 3,
        decoration: const InputDecoration(
          labelText: 'Tình trạng và sơ cứu đã thực hiện',
        ),
        onChanged: (_) => setState(() {}),
      ),
      const SizedBox(height: AppSpacing.sm),
      const Text('Có đi tiếp được không?', style: AppTypography.bodyStrong),
      Wrap(
        spacing: AppSpacing.sm,
        children: [
          GroupChoiceChip(
            label: 'Không thể đi tiếp',
            selected: _stops == true,
            onSelected: () => setState(() => _stops = true),
          ),
          GroupChoiceChip(
            label: 'Vẫn đi tiếp được',
            selected: _stops == false,
            onSelected: () => setState(() => _stops = false),
          ),
        ],
      ),
      if (_stops == true)
        const Padding(
          padding: EdgeInsets.only(top: AppSpacing.sm),
          child: Text(
            'Hãy ở lại cùng thành viên này đến khi bàn giao cho người cứu trợ. Vị trí của bạn sẽ được gửi cho chủ chuyến. Nếu nguy hiểm tính mạng, hãy gọi 115 hoặc 112 ngay.',
          ),
        ),
      const SizedBox(height: AppSpacing.lg),
      GroupSubmitButton(
        label: 'Gửi báo cáo',
        onPressed: !_complete
            ? null
            : () => Navigator.pop<InjuryInput>(context, (
                category: _category,
                severity: _severity!,
                description: _description.text,
                stops: _stops!,
              )),
      ),
    ],
  );
}

class HandoverForm extends StatefulWidget {
  const HandoverForm({super.key, required this.memberName});
  final String memberName;

  @override
  State<HandoverForm> createState() => _HandoverFormState();
}

class _HandoverFormState extends State<HandoverForm> {
  JourneyStopReceiver? _receiver;
  final _name = TextEditingController();
  final _note = TextEditingController();

  @override
  void dispose() {
    _name.dispose();
    _note.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => _SheetBody(
    title: 'Bàn giao: ${widget.memberName}',
    children: [
      const Text(
        'Sau khi bàn giao, thành viên này rời đoàn và điện thoại của họ ngừng gửi vị trí. Không thể hoàn tác.',
      ),
      const SizedBox(height: AppSpacing.md),
      const Text('Bàn giao cho', style: AppTypography.bodyStrong),
      Wrap(
        spacing: AppSpacing.sm,
        children: [
          for (final receiver in JourneyStopReceiver.values)
            GroupChoiceChip(
              label: receiver.label,
              selected: _receiver == receiver,
              onSelected: () => setState(() => _receiver = receiver),
            ),
        ],
      ),
      const SizedBox(height: AppSpacing.md),
      TextField(
        key: const ValueKey('receiver-name'),
        controller: _name,
        maxLength: 150,
        decoration: const InputDecoration(
          labelText: 'Tên người hoặc đơn vị tiếp nhận',
        ),
        onChanged: (_) => setState(() {}),
      ),
      TextField(
        controller: _note,
        maxLength: 500,
        maxLines: 2,
        decoration: const InputDecoration(
          labelText: 'Ghi chú (không bắt buộc)',
        ),
      ),
      const SizedBox(height: AppSpacing.md),
      GroupSubmitButton(
        label: 'Xác nhận bàn giao',
        onPressed: _receiver == null || _name.text.trim().isEmpty
            ? null
            : () => Navigator.pop<HandoverInput>(context, (
                receiver: _receiver!,
                receiverName: _name.text,
                note: _note.text,
              )),
      ),
    ],
  );
}
