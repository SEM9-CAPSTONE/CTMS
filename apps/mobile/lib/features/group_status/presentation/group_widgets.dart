import 'package:flutter/material.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/widgets/ctms_button.dart';

/// One answer out of several; the chosen one must be obvious outdoors.
class GroupChoiceChip extends StatelessWidget {
  const GroupChoiceChip({
    super.key,
    required this.label,
    required this.selected,
    required this.onSelected,
  });
  final String label;
  final bool selected;
  final VoidCallback onSelected;

  @override
  Widget build(BuildContext context) => ChoiceChip(
    label: Text(label),
    selected: selected,
    selectedColor: AppColors.brandPrimary,
    checkmarkColor: Colors.white,
    labelStyle: TextStyle(
      color: selected ? Colors.white : AppColors.textPrimary,
      fontWeight: selected ? FontWeight.w700 : FontWeight.w400,
    ),
    onSelected: (_) => onSelected(),
  );
}

/// [CtmsButton] keeps its solid colour when disabled, so fade it here.
class GroupSubmitButton extends StatelessWidget {
  const GroupSubmitButton({
    super.key,
    required this.label,
    required this.onPressed,
  });
  final String label;
  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) => Opacity(
    opacity: onPressed == null ? 0.45 : 1,
    child: CtmsButton(label: label, onPressed: onPressed),
  );
}
