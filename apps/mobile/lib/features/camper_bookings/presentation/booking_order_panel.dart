import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_spacing.dart';
import '../../../core/theme/app_typography.dart';
import '../../../core/widgets/ctms_alert_banner.dart';
import '../../../core/widgets/ctms_button.dart';
import '../../../core/widgets/ctms_key_value_row.dart';
import '../../../core/widgets/ctms_section_card.dart';
import '../../camper/presentation/camper_explore_screen.dart';
import '../../trip_reviews/presentation/review_bookings_tab.dart';
import '../data/booking_invitations_api.dart';
import '../data/camper_bookings_api.dart';
import '../domain/camper_booking_models.dart';
import 'booking_members_card.dart';
import 'booking_payment_section.dart';
import 'booking_refund_card.dart';
import 'camper_booking_format.dart';
import 'cancel_booking_dialog.dart';

/// Payment (unpaid Booking), companion invitations, cancellation, and refund
/// cards for the Camper's "Đơn hàng" tab (mirrors web BookingDetailsPage).
class BookingOrderPanel extends ConsumerStatefulWidget {
  const BookingOrderPanel({
    super.key,
    required this.bookingId,
    this.initialCancellationResult,
  });

  final String bookingId;
  final CancelBookingResult? initialCancellationResult;

  @override
  ConsumerState<BookingOrderPanel> createState() => _BookingOrderPanelState();
}

class _BookingOrderPanelState extends ConsumerState<BookingOrderPanel> {
  CancelBookingResult? _cancellationResult;

  @override
  void initState() {
    super.initState();
    _cancellationResult = widget.initialCancellationResult;
  }

  String _refundStatusLabel(String? status) => switch (status) {
    'pending' => 'Hoàn tiền đang chờ xử lý, chưa hoàn tất.',
    'succeeded' => 'Hoàn tiền đã hoàn tất.',
    'failed' => 'Hoàn tiền thất bại. Đơn đặt chỗ vẫn đã hủy.',
    _ => 'Đang cập nhật trạng thái hoàn tiền.',
  };

  Widget _buildCancellationResultCard(CancelBookingResult result) {
    return Padding(
      padding: const EdgeInsets.only(bottom: AppSpacing.lg),
      child: CtmsSectionCard(
        title: 'Đã xác nhận hủy đơn đặt chỗ',
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const CtmsAlertBanner(
              severity: CtmsAlertSeverity.info,
              title: 'Đơn đã hủy — hoàn tiền theo quy trình xét duyệt',
              message:
                  'Đơn đặt chỗ không còn quyền tham gia chuyến đi. Nếu đủ điều kiện hoàn tiền theo chính sách, quản trị viên sẽ xét duyệt và chuyển tiền về tài khoản ngân hàng của bạn (theo dõi ở mục Hoàn tiền bên dưới).',
            ),
            if (result.cancelledAt != null) ...[
              const SizedBox(height: AppSpacing.sm),
              CtmsKeyValueRow(
                label: 'Thời điểm hủy',
                value: formatDateTime(result.cancelledAt!),
              ),
            ],
            if (result.refundAmount != null) ...[
              CtmsKeyValueRow(
                label: 'Số tiền hoàn theo máy chủ',
                value: formatVnd(result.refundAmount!),
              ),
              const SizedBox(height: AppSpacing.xs),
              Text(
                _refundStatusLabel(result.refundStatus),
                style: AppTypography.caption.copyWith(
                  color: AppColors.textSecondary,
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final bookingId = widget.bookingId;
    final booking = ref.watch(camperBookingProvider(bookingId)).valueOrNull;
    if (booking == null) return const SizedBox.shrink();
    if (booking.isCompanion) {
      return Padding(
        padding: const EdgeInsets.only(bottom: AppSpacing.lg),
        child: CtmsSectionCard(
          title: 'Thành viên đi cùng',
          child: Text(
            'Bạn tham gia chuyến đi này với tư cách thành viên được mời. Bạn có thể tải bản đồ ngoại tuyến, điểm danh và đồng bộ GPS bình thường.',
            style: AppTypography.body.copyWith(color: AppColors.textSecondary),
          ),
        ),
      );
    }
    final cancellationResult = _cancellationResult;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (booking.numPeople > 1)
          Padding(
            padding: const EdgeInsets.only(bottom: AppSpacing.lg),
            child: BookingMembersCard(bookingId: bookingId),
          ),
        if (booking.awaitingPayment)
          Padding(
            padding: const EdgeInsets.only(bottom: AppSpacing.lg),
            child: CtmsSectionCard(
              title: 'Thanh toán đơn đặt chỗ',
              child: BookingPaymentSection(
                booking: booking,
                onPaid: (_) {
                  ref.invalidate(camperBookingProvider(bookingId));
                  ref.invalidate(bookingMembersWorkspaceProvider(bookingId));
                  ref.invalidate(refundInfoProvider(bookingId));
                  ref.invalidate(reviewBookingsProvider);
                  ScaffoldMessenger.of(context).showSnackBar(
                    const SnackBar(
                      content: Text(
                        'Thanh toán thành công. Chỗ của bạn đã được xác nhận.',
                      ),
                    ),
                  );
                },
              ),
            ),
          ),
        if (cancellationResult != null)
          _buildCancellationResultCard(cancellationResult)
        else if (booking.status == 'cancelled')
          Padding(
            padding: const EdgeInsets.only(bottom: AppSpacing.lg),
            child: CtmsSectionCard(
              title: 'Đơn đã hủy',
              child: Text(
                'Đơn đặt chỗ đã hủy và không còn quyền tham gia chuyến đi. Theo dõi trạng thái xét duyệt và hoàn tiền bên dưới.',
                style: AppTypography.body.copyWith(
                  color: AppColors.textSecondary,
                ),
              ),
            ),
          ),
        BookingRefundCard(booking: booking),
        if (cancellationResult == null && booking.isCancelEligibleStatus)
          Padding(
            padding: const EdgeInsets.only(bottom: AppSpacing.lg),
            child: CtmsSectionCard(
              title: 'Hủy đặt chỗ trước chuyến đi',
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (booking.hasStarted) ...[
                    const CtmsAlertBanner(
                      severity: CtmsAlertSeverity.warning,
                      title: 'Chuyến đi đã bắt đầu',
                      message:
                          'Đã qua giờ khởi hành nên bạn không thể hủy đặt chỗ cho đơn này nữa.',
                    ),
                    const SizedBox(height: AppSpacing.md),
                    const CtmsButton(
                      label: 'Hủy đặt chỗ',
                      icon: Icons.cancel_outlined,
                      variant: CtmsButtonVariant.danger,
                      onPressed: null,
                    ),
                  ] else ...[
                    Text(
                      'Hủy đặt chỗ sẽ hủy chỗ của toàn bộ người trong đơn. Khoản hoàn (nếu có) được tính theo chính sách hủy và cần quản trị viên xét duyệt/chuyển tiền tại mục Hoàn tiền.',
                      style: AppTypography.body.copyWith(
                        color: AppColors.textSecondary,
                      ),
                    ),
                    const SizedBox(height: AppSpacing.md),
                    CtmsButton(
                      label: 'Hủy đặt chỗ',
                      icon: Icons.cancel_outlined,
                      variant: CtmsButtonVariant.danger,
                      onPressed: () async {
                        final result = await showCancelBookingDialog(
                          context,
                          bookingId: booking.id,
                        );
                        if (result == null) return;
                        if (mounted) {
                          setState(() => _cancellationResult = result);
                        }
                        ref.invalidate(camperBookingProvider(bookingId));
                        ref.invalidate(
                          bookingMembersWorkspaceProvider(bookingId),
                        );
                        ref.invalidate(refundInfoProvider(bookingId));
                        ref.invalidate(reviewBookingsProvider);
                        ref.invalidate(myBookedTripsProvider);
                      },
                    ),
                  ],
                ],
              ),
            ),
          ),
      ],
    );
  }
}
