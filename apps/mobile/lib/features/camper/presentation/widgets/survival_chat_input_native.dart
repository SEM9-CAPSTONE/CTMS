import 'package:flutter/material.dart';

import '../../../../core/theme/app_colors.dart';
import '../../../../core/theme/app_spacing.dart';
import '../../../../core/theme/app_typography.dart';

class SurvivalChatInput extends StatefulWidget {
  const SurvivalChatInput({
    super.key,
    required this.controller,
    required this.onChanged,
    required this.onSubmitted,
    this.errorText,
  });

  final TextEditingController controller;
  final ValueChanged<String> onChanged;
  final ValueChanged<String> onSubmitted;
  final String? errorText;

  @override
  State<SurvivalChatInput> createState() => _SurvivalChatInputState();
}

class _SurvivalChatInputState extends State<SurvivalChatInput> {
  // Use the outline layout for vertical centering. The composer paints the border.
  static const _border = OutlineInputBorder(borderSide: BorderSide.none);

  final _focus = FocusNode();

  @override
  void dispose() {
    _focus.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => TextField(
    controller: widget.controller,
    focusNode: _focus,
    minLines: 1,
    maxLines: 5,
    keyboardType: TextInputType.multiline,
    textAlignVertical: TextAlignVertical.center,
    textInputAction: TextInputAction.send,
    onChanged: widget.onChanged,
    onSubmitted: widget.onSubmitted,
    onTapOutside: (_) => _focus.unfocus(),
    style: AppTypography.body.copyWith(color: AppColors.textPrimary),
    decoration: InputDecoration(
      constraints: const BoxConstraints(minHeight: 48),
      hintText: 'Hỏi trợ lý sinh tồn...',
      hintMaxLines: 1,
      errorText: widget.errorText,
      hintStyle: AppTypography.body.copyWith(color: AppColors.textSecondary),
      border: _border,
      enabledBorder: _border,
      focusedBorder: _border,
      errorBorder: _border,
      focusedErrorBorder: _border,
      filled: false,
      contentPadding: const EdgeInsets.symmetric(
        horizontal: AppSpacing.sm,
        vertical: AppSpacing.sm,
      ),
    ),
  );
}
