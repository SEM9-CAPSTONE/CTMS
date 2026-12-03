import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../../core/theme/app_spacing.dart';
import '../../../../core/theme/app_typography.dart';

class SurvivalEmergencyContacts extends StatelessWidget {
  const SurvivalEmergencyContacts({super.key});

  static Future<void> show(BuildContext context) => showDialog<void>(
    context: context,
    builder: (context) => AlertDialog(
      title: const Text('Gọi trợ giúp khẩn cấp'),
      content: const SingleChildScrollView(child: SurvivalEmergencyContacts()),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(context).pop(),
          child: const Text('Đóng'),
        ),
      ],
    ),
  );

  Future<void> _dial(BuildContext context, String number) async {
    try {
      if (await launchUrl(Uri(scheme: 'tel', path: number))) return;
    } catch (_) {
      // The device may have no application that can open telephone links.
    }
    if (!context.mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(
          'Không mở được trình gọi. Hãy gọi $number từ điện thoại.',
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    mainAxisSize: MainAxisSize.min,
    children: [
      const Text(
        'Nếu có người đang gặp nguy hiểm, hãy gọi trợ giúp ngay. '
        'Nếu không gọi được, nhờ người gần đó gọi giúp.',
        style: AppTypography.bodyStrong,
      ),
      const SizedBox(height: AppSpacing.sm),
      Wrap(
        spacing: AppSpacing.sm,
        runSpacing: AppSpacing.sm,
        children: [
          FilledButton.icon(
            onPressed: () => _dial(context, '115'),
            icon: const Icon(Icons.call_outlined),
            label: const Text('Gọi cấp cứu y tế 115'),
          ),
          OutlinedButton.icon(
            onPressed: () => _dial(context, '112'),
            icon: const Icon(Icons.call_outlined),
            label: const Text('Gọi trợ giúp khẩn cấp 112'),
          ),
        ],
      ),
      const Text('Số khẩn cấp tại Việt Nam.'),
    ],
  );
}
