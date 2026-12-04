import 'package:flutter/material.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_radius.dart';
import '../../../core/theme/app_spacing.dart';
import '../../../core/theme/app_typography.dart';
import '../domain/cancellation_policy_tiers.dart';

/// System cancellation and refund rules, shown on every Trip detail
/// whether the Trip is open, booked or finished.
class TripCancellationPolicyCard extends StatelessWidget {
  const TripCancellationPolicyCard({
    super.key,
    required this.cancellationPolicy,
    this.isLoading = false,
  });

  /// The Trip's `cancellationPolicy` as returned by the API.
  final Object? cancellationPolicy;
  final bool isLoading;

  @override
  Widget build(BuildContext context) {
    final tiers = camperCancellationTiers(cancellationPolicy);
    final bodyStyle = AppTypography.body.copyWith(
      color: AppColors.textSecondary,
    );
    final sectionStyle = AppTypography.bodyStrong.copyWith(
      color: AppColors.textPrimary,
      fontWeight: FontWeight.w800,
    );

    return Container(
      margin: const EdgeInsets.only(bottom: AppSpacing.lg),
      padding: const EdgeInsets.all(AppSpacing.cardPadding),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: AppRadius.cardBorderRadius,
        border: Border.all(color: AppColors.border),
        boxShadow: AppColors.cardShadowSm,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'Chính sách hoàn hủy',
            style: AppTypography.h3.copyWith(
              color: AppColors.textPrimary,
              fontWeight: FontWeight.w800,
            ),
          ),
          const SizedBox(height: AppSpacing.md),
          Text('Khi bạn hủy đặt chỗ', style: sectionStyle),
          const SizedBox(height: AppSpacing.sm),
          if (tiers != null)
            for (final tier in tiers)
              Container(
                width: double.infinity,
                margin: const EdgeInsets.only(bottom: AppSpacing.sm),
                padding: const EdgeInsets.symmetric(
                  horizontal: AppSpacing.md,
                  vertical: AppSpacing.sm,
                ),
                decoration: BoxDecoration(
                  color: AppColors.surfaceMuted,
                  borderRadius: AppRadius.controlBorderRadius,
                ),
                child: Text(tier, style: bodyStyle),
              )
          else
            Padding(
              padding: const EdgeInsets.only(bottom: AppSpacing.sm),
              child: Text(
                isLoading
                    ? 'Đang tải mức hoàn tiền của chuyến đi...'
                    : 'Chưa có thông tin mức hoàn tiền cho chuyến đi này.',
                style: bodyStyle.copyWith(color: AppColors.textMuted),
              ),
            ),
          Text('Sau giờ khởi hành không thể tự hủy đặt chỗ.', style: bodyStyle),
          const SizedBox(height: AppSpacing.lg),
          Text(
            'Khi chuyến đi bị hủy bởi chủ chuyến hoặc hệ thống',
            style: sectionStyle,
          ),
          const SizedBox(height: AppSpacing.sm),
          Text(
            'Nếu chuyến đi bị hủy vì thời tiết xấu, không đủ người tham gia, '
            'thiếu người dẫn đường hoặc chủ chuyến hủy, bạn được hoàn 100% số '
            'tiền đã thanh toán. Nếu chuyến dời lịch, bạn chọn đi ngày mới hoặc '
            'hủy và được hoàn 100%.',
            style: bodyStyle,
          ),
          const SizedBox(height: AppSpacing.md),
          Text(
            'Tiền hoàn được xác nhận chuyển khoản sau khi quản trị viên xử lý.',
            style: AppTypography.caption.copyWith(color: AppColors.textMuted),
          ),
        ],
      ),
    );
  }
}
