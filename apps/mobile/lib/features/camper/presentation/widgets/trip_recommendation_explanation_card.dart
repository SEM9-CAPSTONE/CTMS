import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../core/theme/app_colors.dart';
import '../../../../core/theme/app_radius.dart';
import '../../../../core/theme/app_spacing.dart';
import '../../../../core/theme/app_typography.dart';
import '../../../../core/widgets/ctms_button.dart';
import '../../../../core/api/api_exception.dart';
import '../../data/trip_recommendations_api.dart';
import '../../domain/trip_recommendation.dart';
import 'health_consent_required.dart';
import 'trip_health_assessment_view.dart';
import 'trip_explanation_section_tile.dart';

/// "Vì sao gợi ý chuyến này cho bạn" on a Trip opened from the suggestions. Starts collapsed so
/// the Trip details stay scannable; renders nothing when the Trip is not in the latest suggestions.
class TripRecommendationExplanationCard extends ConsumerStatefulWidget {
  const TripRecommendationExplanationCard({super.key, required this.tripId});

  final String tripId;

  @override
  ConsumerState<TripRecommendationExplanationCard> createState() =>
      _TripRecommendationExplanationCardState();
}

class _TripRecommendationExplanationCardState
    extends ConsumerState<TripRecommendationExplanationCard> {
  bool _expanded = false;

  @override
  Widget build(BuildContext context) {
    final explanation = ref.watch(
      tripRecommendationExplanationProvider(widget.tripId),
    );
    if (explanation case AsyncData(value: null)) return const SizedBox.shrink();
    if (explanation.error case ApiException(
      statusCode: 403,
      errorData: {'code': 'HEALTH_CONSENT_REQUIRED'},
    )) {
      return HealthConsentRequired(
        onRetry: () =>
            ref.invalidate(tripRecommendationExplanationProvider(widget.tripId)),
      );
    }

    return Container(
      margin: const EdgeInsets.only(bottom: AppSpacing.lg),
      padding: const EdgeInsets.all(AppSpacing.cardPadding),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: AppRadius.cardBorderRadius,
        border: Border.all(color: AppColors.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          InkWell(
            onTap: () => setState(() => _expanded = !_expanded),
            borderRadius: BorderRadius.circular(12),
            child: Row(
              children: [
                const Icon(
                  Icons.auto_awesome_rounded,
                  color: AppColors.brandPrimary,
                ),
                const SizedBox(width: AppSpacing.sm),
                Expanded(
                  child: Text(
                    'Vì sao gợi ý chuyến này cho bạn',
                    style: AppTypography.h3,
                  ),
                ),
                Text(
                  _expanded ? 'Thu gọn' : 'Xem chi tiết',
                  style: AppTypography.caption.copyWith(
                    color: AppColors.brandPrimary,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(width: 2),
                AnimatedRotation(
                  turns: _expanded ? 0.5 : 0,
                  duration: const Duration(milliseconds: 200),
                  child: const Icon(
                    Icons.keyboard_arrow_down_rounded,
                    color: AppColors.brandPrimary,
                    size: 20,
                  ),
                ),
              ],
            ),
          ),
          if (explanation.hasError) ...[
            const SizedBox(height: AppSpacing.md),
            Text(
              'Không tải được lý do gợi ý.',
              style: AppTypography.bodyStrong,
            ),
            const SizedBox(height: AppSpacing.sm),
            CtmsButton(
              label: 'Thử lại',
              onPressed: () => ref.invalidate(
                tripRecommendationExplanationProvider(widget.tripId),
              ),
            ),
          ] else if (_expanded) ...[
            const SizedBox(height: AppSpacing.md),
            ...explanation.when(
              skipLoadingOnRefresh: false,
              loading: () => const [
                Center(
                  child: CircularProgressIndicator(
                    semanticsLabel: 'Đang tải lý do gợi ý',
                  ),
                ),
              ],
              error: (_, _) => const [],
              data: (value) => [
                if (value!.healthAssessment != null)
                  TripHealthAssessmentView(assessment: value.healthAssessment!),
                for (final section in value.sections)
                  if (value.healthAssessment == null ||
                      section.kind != 'fitness')
                    TripExplanationSectionTile(section: section),
                if (value.hasDisplaySummary)
                  Container(
                    width: double.infinity,
                    margin: const EdgeInsets.only(bottom: AppSpacing.sm),
                    padding: const EdgeInsets.all(AppSpacing.md),
                    decoration: BoxDecoration(
                      color: AppColors.brandPrimary,
                      borderRadius: AppRadius.cardBorderRadius,
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'Kết luận',
                          style: AppTypography.caption.copyWith(
                            color: Colors.white.withValues(alpha: 0.8),
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          value.summary,
                          style: AppTypography.bodyStrong.copyWith(
                            color: Colors.white,
                          ),
                        ),
                      ],
                    ),
                  ),
                if (value.aiInsight != null &&
                    value.aiInsight!.insight.isNotEmpty)
                  Container(
                    width: double.infinity,
                    margin: const EdgeInsets.only(bottom: AppSpacing.md),
                    padding: const EdgeInsets.all(AppSpacing.md),
                    decoration: BoxDecoration(
                      color: const Color(0xFFF6FAF7),
                      borderRadius: AppRadius.cardBorderRadius,
                      border: Border.all(color: const Color(0xFFD6E5D9)),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'Phân tích cá nhân hóa từ AI',
                          style: AppTypography.caption.copyWith(
                            color: AppColors.brandPrimary,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                        const SizedBox(height: AppSpacing.xs),
                        Text(
                          value.aiInsight!.insight,
                          style: AppTypography.body,
                        ),
                        if (value.aiInsight!.preparationTips.isNotEmpty) ...[
                          const SizedBox(height: AppSpacing.sm),
                          Text(
                            'Gợi ý chuẩn bị',
                            style: AppTypography.caption.copyWith(
                              color: AppColors.brandPrimary,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                          const SizedBox(height: 4),
                          for (final tip in value.aiInsight!.preparationTips)
                            Padding(
                              padding: const EdgeInsets.only(bottom: 4),
                              child: Text(
                                '• $tip',
                                style: AppTypography.caption,
                              ),
                            ),
                        ],
                        if (value.aiInsight!.cautionNote != null &&
                            value.aiInsight!.cautionNote!.isNotEmpty) ...[
                          const SizedBox(height: AppSpacing.xs),
                          Text(
                            value.aiInsight!.cautionNote!,
                            style: AppTypography.caption.copyWith(
                              color: const Color(0xFF92400E),
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                if (!value.healthConsidered)
                  Text(
                    'Bật chia sẻ hồ sơ sức khỏe để gợi ý xét thêm thể lực và bệnh nền của bạn. '
                    'Thông tin sức khỏe chỉ được dùng trong hệ thống, không gửi cho dịch vụ AI.',
                    style: AppTypography.caption,
                  ),
              ],
            ),
          ],
        ],
      ),
    );
  }
}
