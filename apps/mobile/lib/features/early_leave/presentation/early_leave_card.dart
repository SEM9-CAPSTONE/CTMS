import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/api/api_exception.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_spacing.dart';
import '../../../core/widgets/ctms_button.dart';
import '../../../core/widgets/ctms_section_card.dart';
import '../../auth/application/auth_controller.dart';
import '../../offline_packages/presentation/package_policy_copy.dart';
import '../data/early_leave_api.dart';
import '../domain/early_leave.dart';
import 'early_leave_copy.dart';
import 'early_leave_form_screen.dart';

/// Lets a Camper ask to leave an ongoing Trip and follow the Porter's decision (BR-501).
class EarlyLeaveCard extends ConsumerStatefulWidget {
  const EarlyLeaveCard({super.key, required this.tripId});
  final String tripId;

  @override
  ConsumerState<EarlyLeaveCard> createState() => _EarlyLeaveCardState();
}

class _EarlyLeaveCardState extends ConsumerState<EarlyLeaveCard> {
  Timer? _poll;
  EarlyLeaveKey? _key;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _poll = Timer.periodic(const Duration(seconds: 20), (_) => _refresh());
  }

  @override
  void dispose() {
    _poll?.cancel();
    super.dispose();
  }

  void _refresh() {
    final key = _key;
    if (mounted && key != null) ref.invalidate(earlyLeaveProvider(key));
  }

  void _notify(String text, {bool failed = false}) =>
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          backgroundColor: failed
              ? AppColors.statusDanger
              : AppColors.statusSuccess,
          content: Text(text),
        ),
      );

  Future<void> _ask(EarlyLeaveKey key, EarlyLeaveCommitment commitment) async {
    final sent = await Navigator.of(context).push(
      MaterialPageRoute<bool>(
        builder: (_) =>
            EarlyLeaveFormScreen(leaveKey: key, commitment: commitment),
      ),
    );
    if (!mounted) return;
    _refresh();
    if (sent == true) _notify('Đã gửi yêu cầu. Hãy gặp Porter để xác nhận.');
  }

  Future<void> _withdraw(EarlyLeaveKey key, EarlyLeave request) async {
    setState(() => _busy = true);
    try {
      await ref
          .read(earlyLeaveApiProvider)
          .withdraw(key.accountId, key.tripId, request.id);
      if (mounted) _notify('Đã rút yêu cầu. Bạn tiếp tục đi cùng đoàn.');
    } catch (error) {
      if (mounted) _notify(earlyLeaveError(error), failed: true);
    } finally {
      if (mounted) {
        setState(() => _busy = false);
        _refresh();
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final accountId = ref.watch(authControllerProvider).asData?.value?.id;
    if (accountId == null) return const SizedBox.shrink();
    final key = _key = (accountId: accountId, tripId: widget.tripId);
    final state = ref.watch(earlyLeaveProvider(key));
    final leave = state.valueOrNull;
    if (leave == null) {
      final error = state.error;
      // Not a member of this Trip, or still loading: there is nothing to offer.
      if (error == null || (error is ApiException && error.statusCode == 404)) {
        return const SizedBox.shrink();
      }
      return _section([
        Text(earlyLeaveError(error)),
        TextButton(onPressed: _refresh, child: const Text('Thử lại')),
      ]);
    }
    final request = leave.request;
    if (request?.status == EarlyLeaveStatus.approved) {
      return _section([
        Text(
          'Bạn đã rời đoàn lúc ${packageTime(request!.resolvedAt!)}. ${request.resolvedByName ?? 'Porter'} đã xác nhận.',
        ),
        const SizedBox(height: AppSpacing.xs),
        const Text('Nếu gặp nguy hiểm trên đường về, bạn vẫn gửi được SOS.'),
      ]);
    }
    final block = earlyLeaveBlock(leave.blockedReason);
    if (request != null && request.pending) {
      return _section([
        Text(
          block ??
              'Đã gửi yêu cầu lúc ${packageTime(request.committedAt)}. Hãy gặp Porter để xác nhận. Trước lúc đó, bạn vẫn thuộc đoàn.',
        ),
        const SizedBox(height: AppSpacing.md),
        CtmsButton(
          label: 'Rút lại yêu cầu',
          variant: CtmsButtonVariant.secondary,
          isLoading: _busy,
          onPressed: _busy ? null : () => _withdraw(key, request),
        ),
      ]);
    }
    if (block != null) return _section([Text(block)]);
    if (leave.blockedReason != null) return const SizedBox.shrink();
    return _section([
      if (request?.status == EarlyLeaveStatus.declined) ...[
        Text('Porter chưa đồng ý: ${request!.declineReason}'),
        const SizedBox(height: AppSpacing.sm),
      ],
      const Text(
        'Dùng khi bạn có việc bận và muốn tự quay về. Bạn cần cam kết và được Porter xác nhận.',
      ),
      const SizedBox(height: AppSpacing.md),
      CtmsButton(
        label: 'Xin rời đoàn sớm',
        icon: Icons.logout,
        variant: CtmsButtonVariant.secondary,
        onPressed: () => _ask(key, leave.commitment),
      ),
    ]);
  }

  Widget _section(List<Widget> children) => Padding(
    padding: const EdgeInsets.only(bottom: AppSpacing.lg),
    child: CtmsSectionCard(
      title: 'Rời đoàn sớm',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: children,
      ),
    ),
  );
}
