import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/api/api_exception.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_radius.dart';
import '../../../core/theme/app_spacing.dart';
import '../../../core/theme/app_typography.dart';
import '../../../core/widgets/ctms_alert_banner.dart';
import '../../../core/widgets/ctms_button.dart';
import '../data/camper_bookings_api.dart';
import '../domain/camper_booking_models.dart';
import 'bank_accounts_screen.dart';
import 'camper_booking_format.dart';

/// Opens the camper pre-trip booking cancellation confirmation dialog.
/// Returns [CancelBookingResult] when the cancellation succeeded, or `null` if dismissed.
Future<CancelBookingResult?> showCancelBookingDialog(
  BuildContext context, {
  required String bookingId,
  String? tripTitle,
}) {
  return showDialog<CancelBookingResult>(
    context: context,
    barrierDismissible: false,
    builder: (_) => _CancelBookingDialog(
      bookingId: bookingId,
      tripTitle: tripTitle,
    ),
  );
}

String cancelBookingSuccessMessage(CancelBookingResult result) {
  final amount = result.refundAmount;
  if (amount != null && amount > 0) {
    return 'Đã hủy đặt chỗ. Khoản hoàn dự kiến: ${formatVnd(amount)} (theo dõi tại mục Hoàn tiền).';
  }
  return 'Đã hủy đặt chỗ thành công.';
}

class _CancelBookingDialog extends ConsumerStatefulWidget {
  const _CancelBookingDialog({
    required this.bookingId,
    this.tripTitle,
  });

  final String bookingId;
  final String? tripTitle;

  @override
  ConsumerState<_CancelBookingDialog> createState() =>
      _CancelBookingDialogState();
}

class _CancelBookingDialogState extends ConsumerState<_CancelBookingDialog> {
  final _reasonController = TextEditingController();
  bool _submitting = false;
  String? _fieldError;
  String? _submitError;

  @override
  void dispose() {
    _reasonController.dispose();
    super.dispose();
  }

  String _friendlyError(Object error) {
    if (error is ApiException) {
      switch (error.statusCode) {
        case 401:
          return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
        case 403:
          return 'Chỉ chủ đơn đặt chỗ mới có quyền hủy đơn này.';
        case 404:
          return 'Không tìm thấy đơn đặt chỗ.';
        case 409:
          final msg = error.message.toLowerCase();
          if (msg.contains('unsupported cancellation policy') ||
              msg.contains('invalid cancellation policy')) {
            return 'Đơn đặt chỗ này chưa có chính sách hủy hợp lệ. Vui lòng liên hệ hỗ trợ.';
          }
          if (msg.contains('started') ||
              msg.contains('cutoff') ||
              msg.contains('does not permit cancellation') ||
              msg.contains('no longer open')) {
            return 'Chuyến đi đã bắt đầu hoặc đã quá thời hạn cho phép hủy theo chính sách.';
          }
          if (msg.contains('unambiguous eligible succeeded charge')) {
            return 'Không tìm thấy giao dịch thanh toán hợp lệ cho đơn đặt chỗ này.';
          }
          if (msg.contains('not eligible')) {
            return 'Đơn đặt chỗ này hiện không đủ điều kiện để hủy.';
          }
          return 'Không thể hủy đơn đặt chỗ lúc này. Vui lòng tải lại để kiểm tra trạng thái mới nhất.';
        case 422:
          return 'Lý do hủy không hợp lệ. Vui lòng nhập lý do ngắn gọn (tối đa 255 ký tự).';
      }
      if (error.kind == ApiExceptionKind.network ||
          error.kind == ApiExceptionKind.timeout) {
        return 'Kết nối mạng bị gián đoạn. Vui lòng kiểm tra kết nối và thử lại.';
      }
    }
    return 'Không thể gửi yêu cầu hủy đặt chỗ. Vui lòng thử lại.';
  }

  Future<void> _openBankAccounts() async {
    await Navigator.of(context).push(
      MaterialPageRoute<void>(builder: (_) => const BankAccountsScreen()),
    );
    if (!mounted) return;
    ref.invalidate(bankAccountsProvider);
  }

  Future<void> _submit(List<BankAccount>? accounts) async {
    if (accounts == null || accounts.isEmpty) {
      setState(() {
        _submitError =
            'Bạn cần thiết lập tài khoản ngân hàng nhận tiền hoàn trước khi hủy đặt chỗ.';
      });
      return;
    }
    final reason = _reasonController.text.trim();
    if (reason.isEmpty) {
      setState(() {
        _fieldError = 'Vui lòng nhập lý do hủy đặt chỗ.';
        _submitError = null;
      });
      return;
    }
    if (reason.length > 255) {
      setState(() {
        _fieldError = 'Lý do hủy tối đa 255 ký tự.';
        _submitError = null;
      });
      return;
    }

    setState(() {
      _submitting = true;
      _fieldError = null;
      _submitError = null;
    });

    try {
      final result = await ref
          .read(camperBookingsApiProvider)
          .cancelBooking(widget.bookingId, reason: reason);
      if (!mounted) return;
      Navigator.of(context).pop(result);
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _submitting = false;
        _submitError = _friendlyError(error);
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final accountsAsync = ref.watch(bankAccountsProvider);
    final accounts = accountsAsync.valueOrNull;
    final hasBankAccount = accounts != null && accounts.isNotEmpty;
    final defaultAccount = hasBankAccount
        ? (accounts.where((item) => item.isDefault).firstOrNull ??
              accounts.first)
        : null;
    final canSubmit = !_submitting && hasBankAccount;

    return Dialog(
      insetPadding: const EdgeInsets.symmetric(
        horizontal: AppSpacing.lg,
        vertical: AppSpacing.xl,
      ),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 460),
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(AppSpacing.xl),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    child: Text(
                      'Hủy đặt chỗ trước chuyến đi',
                      style: AppTypography.h3.copyWith(
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                  IconButton(
                    tooltip: 'Đóng',
                    visualDensity: VisualDensity.compact,
                    onPressed: _submitting
                        ? null
                        : () => Navigator.of(context).pop(),
                    icon: const Icon(Icons.close),
                  ),
                ],
              ),
              if (widget.tripTitle != null && widget.tripTitle!.isNotEmpty) ...[
                const SizedBox(height: AppSpacing.xs),
                Text(
                  widget.tripTitle!,
                  style: AppTypography.bodyStrong.copyWith(
                    color: AppColors.brandPrimary,
                  ),
                ),
              ],
              const SizedBox(height: AppSpacing.sm),
              Text(
                'Khi xác nhận, toàn bộ đơn đặt chỗ sẽ bị hủy và người tham gia trong đơn không còn quyền tham gia chuyến đi. Tiền hoàn (nếu có) được tính theo chính sách hủy áp dụng cho đơn này.',
                style: AppTypography.body.copyWith(
                  color: AppColors.textSecondary,
                ),
              ),
              const SizedBox(height: AppSpacing.md),
              if (accountsAsync.isLoading)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: AppSpacing.sm),
                  child: Row(
                    children: [
                      const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      ),
                      const SizedBox(width: AppSpacing.sm),
                      Expanded(
                        child: Text(
                          'Đang kiểm tra tài khoản ngân hàng nhận hoàn tiền…',
                          style: AppTypography.caption.copyWith(
                            color: AppColors.textSecondary,
                          ),
                        ),
                      ),
                    ],
                  ),
                )
              else if (accountsAsync.hasError)
                CtmsAlertBanner(
                  severity: CtmsAlertSeverity.warning,
                  title: 'Không kiểm tra được tài khoản ngân hàng',
                  message:
                      'Vui lòng thử lại để xác minh tài khoản nhận hoàn tiền trước khi hủy đặt chỗ.',
                  actions: [
                    CtmsButton(
                      label: 'Thử lại',
                      variant: CtmsButtonVariant.soft,
                      onPressed: () => ref.invalidate(bankAccountsProvider),
                    ),
                  ],
                )
              else if (!hasBankAccount) ...[
                CtmsAlertBanner(
                  severity: CtmsAlertSeverity.warning,
                  title: 'Chưa có tài khoản ngân hàng',
                  message:
                      'Bạn cần thiết lập ít nhất một tài khoản ngân hàng nhận tiền hoàn trước khi hủy đặt chỗ.',
                  actions: [
                    CtmsButton(
                      label: 'Thiết lập tài khoản ngân hàng',
                      icon: Icons.account_balance_outlined,
                      variant: CtmsButtonVariant.primary,
                      onPressed: _submitting ? null : _openBankAccounts,
                    ),
                  ],
                ),
              ] else ...[
                Container(
                  padding: const EdgeInsets.all(AppSpacing.md),
                  decoration: BoxDecoration(
                    color: AppColors.brandLightSurface,
                    borderRadius: AppRadius.cardBorderRadius,
                    border: Border.all(color: AppColors.brandLightBorder),
                  ),
                  child: Row(
                    children: [
                      const Icon(
                        Icons.account_balance_outlined,
                        size: 20,
                        color: AppColors.brandPrimary,
                      ),
                      const SizedBox(width: AppSpacing.sm),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'Tài khoản nhận hoàn tiền',
                              style: AppTypography.caption.copyWith(
                                color: AppColors.textSecondary,
                              ),
                            ),
                            Text(
                              '${defaultAccount!.bankName} · ${defaultAccount.maskedNumber}',
                              style: AppTypography.bodyStrong,
                            ),
                          ],
                        ),
                      ),
                      TextButton(
                        onPressed: _submitting ? null : _openBankAccounts,
                        child: const Text('Quản lý'),
                      ),
                    ],
                  ),
                ),
              ],
              const SizedBox(height: AppSpacing.md),
              TextField(
                controller: _reasonController,
                enabled: canSubmit,
                maxLength: 255,
                maxLines: 3,
                textInputAction: TextInputAction.done,
                decoration: InputDecoration(
                  labelText: 'Lý do hủy đặt chỗ (bắt buộc)',
                  hintText: 'Ví dụ: Thay đổi lịch trình cá nhân',
                  alignLabelWithHint: true,
                  border: const OutlineInputBorder(),
                  errorText: _fieldError,
                ),
                onChanged: (_) {
                  if (_fieldError != null) {
                    setState(() => _fieldError = null);
                  }
                },
              ),
              if (_submitError != null) ...[
                const SizedBox(height: AppSpacing.sm),
                CtmsAlertBanner(
                  severity: CtmsAlertSeverity.danger,
                  title: 'Không thể hủy đặt chỗ',
                  message: _submitError!,
                ),
              ],
              const SizedBox(height: AppSpacing.lg),
              Wrap(
                alignment: WrapAlignment.end,
                spacing: AppSpacing.sm,
                runSpacing: AppSpacing.sm,
                children: [
                  CtmsButton(
                    label: 'Giữ đơn',
                    variant: CtmsButtonVariant.secondary,
                    onPressed: _submitting
                        ? null
                        : () => Navigator.of(context).pop(),
                  ),
                  CtmsButton(
                    label: 'Xác nhận hủy',
                    variant: CtmsButtonVariant.danger,
                    isLoading: _submitting,
                    onPressed: canSubmit ? () => _submit(accounts) : null,
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
