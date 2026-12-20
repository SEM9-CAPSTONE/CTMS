import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_spacing.dart';
import '../../../core/theme/app_typography.dart';
import '../../../core/widgets/ctms_alert_banner.dart';
import '../../group_status/presentation/group_widgets.dart';
import '../../incidents/domain/trip_incident.dart' show newIncidentId;
import '../data/early_leave_api.dart';
import '../domain/early_leave.dart';
import 'early_leave_copy.dart';

/// The Camper states why they leave and accepts every commitment (BR-501). Pops true once sent.
class EarlyLeaveFormScreen extends ConsumerStatefulWidget {
  const EarlyLeaveFormScreen({
    super.key,
    required this.leaveKey,
    required this.commitment,
  });
  final EarlyLeaveKey leaveKey;
  final EarlyLeaveCommitment commitment;

  @override
  ConsumerState<EarlyLeaveFormScreen> createState() =>
      _EarlyLeaveFormScreenState();
}

class _EarlyLeaveFormScreenState extends ConsumerState<EarlyLeaveFormScreen> {
  // Kept for every attempt, so a retry after a lost reply is the same request.
  final String _id = newIncidentId();
  final _reason = TextEditingController();
  final _phone = TextEditingController();
  final Set<String> _accepted = {};
  bool _sending = false;

  @override
  void dispose() {
    _reason.dispose();
    _phone.dispose();
    super.dispose();
  }

  bool get _complete =>
      _reason.text.trim().isNotEmpty &&
      normalizePhone(_phone.text) != null &&
      _accepted.length == widget.commitment.items.length;

  Future<void> _submit() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Xác nhận cam kết'),
        content: const Text(
          'Cam kết sẽ được lưu lại và không thể sửa. Bạn chỉ rời đoàn sau khi Porter gặp bạn và xác nhận. Trước lúc đó, hãy ở lại cùng đoàn.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Quay lại'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Tôi cam kết'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    setState(() => _sending = true);
    try {
      await ref
          .read(earlyLeaveApiProvider)
          .request(widget.leaveKey.accountId, widget.leaveKey.tripId, {
            'id': _id,
            'reason': _reason.text.trim(),
            'emergencyPhone': normalizePhone(_phone.text),
            'commitmentVersion': widget.commitment.version,
            'acceptedItems': _accepted.toList(),
          });
      if (mounted) Navigator.pop(context, true);
    } catch (error) {
      if (!mounted) return;
      setState(() => _sending = false);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          backgroundColor: AppColors.statusDanger,
          content: Text(earlyLeaveError(error)),
        ),
      );
    }
  }

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: !_sending,
    child: Scaffold(
      appBar: AppBar(title: const Text('Xin rời đoàn sớm')),
      body: ListView(
        padding: const EdgeInsets.all(AppSpacing.lg),
        children: [
          const CtmsAlertBanner(
            severity: CtmsAlertSeverity.warning,
            title: 'Nếu bạn bị thương hoặc gặp nguy hiểm',
            message:
                'Đừng dùng mục này. Hãy gửi SOS hoặc báo ngay cho Porter để được cứu trợ.',
          ),
          const SizedBox(height: AppSpacing.lg),
          TextField(
            controller: _reason,
            enabled: !_sending,
            maxLength: 500,
            maxLines: 3,
            onChanged: (_) => setState(() {}),
            decoration: const InputDecoration(labelText: 'Lý do rời đoàn'),
          ),
          const SizedBox(height: AppSpacing.sm),
          TextField(
            controller: _phone,
            enabled: !_sending,
            keyboardType: TextInputType.phone,
            onChanged: (_) => setState(() {}),
            decoration: InputDecoration(
              labelText: 'Số điện thoại người thân',
              helperText: 'Porter và chủ chuyến dùng khi cần liên hệ khẩn cấp.',
              errorText:
                  _phone.text.trim().length >= 9 &&
                      normalizePhone(_phone.text) == null
                  ? 'Số điện thoại chưa đúng.'
                  : null,
            ),
          ),
          const SizedBox(height: AppSpacing.xl),
          const Text('Cam kết của bạn', style: AppTypography.h3),
          const SizedBox(height: AppSpacing.xs),
          const Text('Đọc và chọn từng mục để tiếp tục.'),
          for (final item in widget.commitment.items)
            CheckboxListTile(
              contentPadding: EdgeInsets.zero,
              controlAffinity: ListTileControlAffinity.leading,
              value: _accepted.contains(item.code),
              onChanged: _sending
                  ? null
                  : (value) => setState(
                      () => value == true
                          ? _accepted.add(item.code)
                          : _accepted.remove(item.code),
                    ),
              title: Text(item.text),
            ),
        ],
      ),
      bottomNavigationBar: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(AppSpacing.lg),
          child: GroupSubmitButton(
            label: _sending ? 'Đang gửi...' : 'Gửi yêu cầu cho Porter',
            onPressed: _complete && !_sending ? _submit : null,
          ),
        ),
      ),
    ),
  );
}
