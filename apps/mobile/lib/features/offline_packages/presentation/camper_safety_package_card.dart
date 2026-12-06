import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_spacing.dart';
import '../../../core/widgets/ctms_button.dart';
import '../application/package_download_controller.dart';
import '../domain/offline_package.dart';

class CamperSafetyPackageCard extends ConsumerWidget {
  const CamperSafetyPackageCard({
    super.key,
    required this.tripId,
    required this.tripTitle,
  });

  final String tripId;
  final String tripTitle;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    if (ref.watch(offlinePackageAccountProvider) == null) {
      return const SizedBox.shrink();
    }
    final download = ref.watch(packageDownloadControllerProvider(tripId));
    if (download.accessDenied) return const SizedBox.shrink();

    final candidate = download.package;
    final active = download.active;
    final updating =
        active != null &&
        candidate != null &&
        !active.sameArtifact(candidate) &&
        candidate.activationAllowed != false &&
        !download.replacementLocked;
    final ready = download.readyForOffline && !updating;
    final verifying =
        download.verification == PackageVerificationStatus.verifying;
    final transferring = download.downloading || download.downloadingBasemap;
    final progress = download.downloadingBasemap
        ? download.basemapProgress.clamp(0.0, 1.0)
        : download.local?.progress.clamp(0.0, 1.0);
    final preparing =
        download.preparing || (download.loading && candidate == null);
    final failure = download.basemapError != null || download.error != null
        ? 'Chưa tải được gói. Hãy thử lại.'
        : null;
    final canDownload =
        !download.loading &&
        !preparing &&
        !transferring &&
        !verifying &&
        !ready &&
        !download.replacementLocked &&
        candidate != null &&
        (candidate.activationAllowed != false || active != null) &&
        !download.awaitingActivation;
    final (message, icon, color) = switch ((
      transferring,
      verifying,
      ready,
      updating,
      preparing,
    )) {
      (true, _, _, _, _) => (
        progress == null
            ? 'Đang tải…'
            : 'Đang tải… ${(progress * 100).floor()}%',
        Icons.cloud_download_outlined,
        AppColors.brandPrimary,
      ),
      (_, false, true, _, _) => (
        'Sẵn sàng ngoại tuyến',
        Icons.check_circle_outline,
        AppColors.statusSuccess,
      ),
      (_, true, _, _, _) || (_, _, _, _, true) => (
        'Đang chuẩn bị…',
        Icons.cloud_outlined,
        AppColors.textSecondary,
      ),
      (_, _, _, true, _) => (
        failure ?? 'Có bản cập nhật',
        Icons.refresh,
        AppColors.statusWarning,
      ),
      _ => (
        failure ??
            (canDownload
                ? 'Lộ trình, điểm kiểm tra, điểm mốc, khu vực nguy hiểm và hướng dẫn an toàn.'
                : download.awaitingActivation
                ? 'Đang đồng bộ gói đã tải…'
                : 'Gói chưa sẵn sàng để tải.'),
        Icons.cloud_download_outlined,
        AppColors.brandPrimary,
      ),
    };
    final size = candidate?.sizeBytes;
    final sizeLabel = size == null
        ? ''
        : size < 1024 * 1024
        ? ' (${(size / 1024).ceil()} KB)'
        : ' (${(size / (1024 * 1024)).toStringAsFixed(1)} MB)';

    return Card(
      margin: const EdgeInsets.only(bottom: AppSpacing.lg),
      color: updating ? AppColors.statusWarningBg : AppColors.brandBg,
      child: Padding(
        padding: const EdgeInsets.all(AppSpacing.md),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            ListTile(
              contentPadding: EdgeInsets.zero,
              leading: Icon(icon, color: color),
              title: const Text('Gói an toàn'),
              subtitle: Text(message),
            ),
            if (transferring) LinearProgressIndicator(value: progress),
            if (canDownload)
              CtmsButton(
                label: '${updating ? 'Cập nhật gói' : 'Tải gói'}$sizeLabel',
                icon: updating ? Icons.refresh : Icons.download_outlined,
                onPressed: () => download.start(tripTitle: tripTitle),
              )
            else if (failure != null &&
                !ready &&
                !preparing &&
                !transferring &&
                !verifying)
              CtmsButton(
                label: 'Thử lại',
                variant: CtmsButtonVariant.secondary,
                onPressed: download.load,
              ),
          ],
        ),
      ),
    );
  }
}
