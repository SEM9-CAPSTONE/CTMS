import 'package:flutter/material.dart';

import '../../../../core/theme/app_colors.dart';

/// The attention cue never sends SOS. The callback opens the existing confirmation.
class SurvivalEmergencyAction extends StatefulWidget {
  const SurvivalEmergencyAction({
    super.key,
    required this.active,
    required this.onPressed,
  });

  final bool active;
  final VoidCallback? onPressed;

  @override
  State<SurvivalEmergencyAction> createState() => _SurvivalEmergencyActionState();
}

class _SurvivalEmergencyActionState extends State<SurvivalEmergencyAction>
    with SingleTickerProviderStateMixin {
  late final AnimationController _pulse = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1100),
    value: 1,
  );
  late final Animation<double> _opacity = Tween<double>(begin: 0.4, end: 1)
      .animate(CurvedAnimation(parent: _pulse, curve: Curves.easeInOut));

  void _syncPulse() {
    final media = MediaQuery.maybeOf(context);
    if (widget.active &&
        media?.disableAnimations != true &&
        media?.accessibleNavigation != true &&
        TickerMode.of(context)) {
      if (!_pulse.isAnimating) _pulse.repeat(reverse: true);
    } else {
      _pulse.stop();
      _pulse.value = 1;
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _syncPulse();
  }

  @override
  void didUpdateWidget(covariant SurvivalEmergencyAction oldWidget) {
    super.didUpdateWidget(oldWidget);
    _syncPulse();
  }

  @override
  void dispose() {
    _pulse.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => IconButton(
    tooltip: 'Gửi tín hiệu SOS',
    onPressed: widget.onPressed,
    icon: Semantics(
      label: widget.active ? 'Có dấu hiệu khẩn cấp' : null,
      child: FadeTransition(
        opacity: _opacity,
        child: Icon(
          Icons.emergency_outlined,
          color: widget.active ? AppColors.statusDanger : null,
        ),
      ),
    ),
  );
}
