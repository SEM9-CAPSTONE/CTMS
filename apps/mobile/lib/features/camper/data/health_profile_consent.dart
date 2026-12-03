import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/api/api_client.dart';

class HealthProfileConsent {
  const HealthProfileConsent({
    required this.granted,
    required this.version,
    required this.notice,
  });

  factory HealthProfileConsent.fromJson(Map<String, dynamic>? data) {
    if (data == null ||
        data['granted'] is! bool ||
        data['version'] is! String ||
        data['notice'] is! String ||
        (data['notice'] as String).trim().isEmpty) {
      throw const FormatException('Invalid consent');
    }
    return HealthProfileConsent(
      granted: data['granted'] as bool,
      version: data['version'] as String,
      notice: data['notice'] as String,
    );
  }

  final bool granted;
  final String version;
  final String notice;
}

final healthProfileConsentProvider = FutureProvider.autoDispose
    .family<HealthProfileConsent, String>((ref, account) async {
      final response = await ref
          .watch(apiClientProvider)
          .get<Map<String, dynamic>>(
            '/ai/health-profile-consent',
            expectedUserId: account,
          );
      return HealthProfileConsent.fromJson(response.data);
    });
