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
  State<SurvivalEmergencyAction> createState() =>
      _SurvivalEmergencyActionState();
}

class _SurvivalEmergencyActionState extends State<SurvivalEmergencyAction>
    with SingleTickerProviderStateMixin {
  late final AnimationController _pulse = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 900),
    value: 1,
  );
  late final Animation<double> _expansion = Tween<double>(
    begin: 0.76,
    end: 1,
  ).animate(CurvedAnimation(parent: _pulse, curve: Curves.easeInOut));

  void _syncPulse() {
    final media = MediaQuery.maybeOf(context);
    if (widget.active &&
        media?.disableAnimations != true &&
        media?.accessibleNavigation != true &&
        TickerMode.valuesOf(context).enabled) {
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
    padding: EdgeInsets.zero,
    constraints: const BoxConstraints.tightFor(width: 48, height: 48),
    tooltip: 'Gửi tín hiệu SOS',
    onPressed: widget.onPressed,
    icon: Semantics(
      label: widget.active ? 'Có dấu hiệu khẩn cấp' : null,
      child: SizedBox.square(
        dimension: 48,
        child: Stack(
          alignment: Alignment.center,
          children: [
            if (widget.active)
              ExcludeSemantics(
                child: IgnorePointer(
                  child: RepaintBoundary(
                    child: ScaleTransition(
                      key: const ValueKey('sos-alert-rings'),
                      scale: _expansion,
                      child: Stack(
                        alignment: Alignment.center,
                        children: [
                          for (final ring in const [
                            (44.0, 0.10),
                            (35.0, 0.15),
                            (27.0, 0.20),
                          ])
                            Container(
                              width: ring.$1,
                              height: ring.$1,
                              decoration: BoxDecoration(
                                shape: BoxShape.circle,
                                color: AppColors.statusDanger.withValues(
                                  alpha: ring.$2,
                                ),
                              ),
                            ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            Icon(
              Icons.emergency_outlined,
              size: 24,
              color: widget.active ? AppColors.statusDanger : null,
            ),
          ],
        ),
      ),
    ),
  );
}
