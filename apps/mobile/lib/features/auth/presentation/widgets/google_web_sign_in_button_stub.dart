import 'package:flutter/widgets.dart';

/// No-op stub for native (Android/iOS) and VM tests.
/// Native platforms keep using [SocialLoginButton] + `google_sign_in`.
class GoogleWebSignInButton extends StatelessWidget {
  const GoogleWebSignInButton({
    super.key,
    required this.clientId,
    required this.onCredential,
    this.disabled = false,
  });

  final String clientId;
  final ValueChanged<String> onCredential;
  final bool disabled;

  @override
  Widget build(BuildContext context) => const SizedBox.shrink();
}
