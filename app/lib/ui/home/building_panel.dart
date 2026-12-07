import 'package:flutter/material.dart';
import 'package:pointer_interceptor/pointer_interceptor.dart';

import '../theme/theme.dart';
import '../viewer3d/viewer3d.dart';
import '../widgets/ds_widgets.dart';
import '../widgets/jury_controls.dart';

/// 3D page or 2D floorplan.
enum ViewDim { threeD, twoD }

class BuildingToolbar extends StatelessWidget {
  final ViewDim dim;
  final ViewMode mode;
  final ValueChanged<ViewDim> onDim;
  final ValueChanged<ViewMode> onMode;

  /// null = no fullscreen button (emergency view is full-bleed already).
  final bool? fullscreen;
  final VoidCallback onFullscreen;

  /// Show the *Brand stichten* toggle (READY_FOR_EMERGENCY and ALARM).
  final bool ignite;

  const BuildingToolbar({
    super.key,
    required this.dim,
    required this.mode,
    required this.onDim,
    required this.onMode,
    required this.fullscreen,
    required this.onFullscreen,
    required this.ignite,
  });

  @override
  Widget build(BuildContext context) {
    return Wrap(
      spacing: AppSpace.sm,
      runSpacing: AppSpace.sm,
      alignment: WrapAlignment.spaceBetween,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        if (dim == ViewDim.threeD)
          DsSegmented<ViewMode>(
            segments: const [
              (ViewMode.model, 'Model', null),
              (ViewMode.scan, 'Scan', null),
              (ViewMode.map, 'Kaart', null),
            ],
            selected: mode,
            onChanged: onMode,
          )
        else
          const SizedBox.shrink(),
        Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            DsSegmented<ViewDim>(
              segments: const [(ViewDim.threeD, '3D', null), (ViewDim.twoD, '2D', null)],
              selected: dim,
              onChanged: onDim,
            ),
            if (ignite) ...[
              const SizedBox(width: AppSpace.sm),
              const IgniteToggle(),
            ],
            if (fullscreen != null) ...[
              const SizedBox(width: AppSpace.sm),
              PointerInterceptor(
                child: Material(
                  color: AppColors.surfaceMuted,
                  borderRadius: AppRadius.card,
                  child: IconButton(
                    icon: Icon(fullscreen! ? Icons.fullscreen_exit : Icons.fullscreen),
                    tooltip: fullscreen! ? 'Volledig scherm sluiten' : 'Kaart op volledig scherm',
                    onPressed: onFullscreen,
                  ),
                ),
              ),
            ],
          ],
        ),
      ],
    );
  }
}

class BuildingPanel extends StatelessWidget {
  final bool emergency;

  /// No card frame: emergency view or fullscreen.
  final bool fullBleed;
  final Widget toolbar;
  final Widget? overlay;
  final Widget child;

  /// Ignite mode: red frame and a hint, taps start fires.
  final bool igniteOn;

  const BuildingPanel({super.key, required this.emergency, required this.fullBleed, required this.toolbar, required this.overlay, required this.child, required this.igniteOn});

  @override
  Widget build(BuildContext context) {
    return AnimatedContainer(
      duration: AppMotion.modeSwitch,
      curve: Curves.easeInOutCubic,
      decoration: BoxDecoration(
        color: emergency ? AppColors.canvasEmergency : AppColors.surface,
        borderRadius: fullBleed ? BorderRadius.zero : AppRadius.card,
        border: fullBleed ? null : Border.all(color: AppColors.line),
      ),
      clipBehavior: Clip.antiAlias,
      child: Stack(
        children: [
          Positioned.fill(child: child),
          // On web the 3D page is an iframe that would swallow taps on Flutter
          // widgets above it: PointerInterceptor keeps them clickable (no-op
          // on Android).
          Positioned(
            left: AppSpace.md,
            right: AppSpace.md,
            top: AppSpace.md,
            child: toolbar,
          ),
          if (igniteOn) ...[
            Positioned.fill(
              child: IgnorePointer(
                child: DecoratedBox(decoration: BoxDecoration(border: Border.all(color: AppColors.critical, width: 4))),
              ),
            ),
            const Positioned(left: AppSpace.lg, right: AppSpace.lg, top: 72, child: Center(child: IgniteHint())),
          ],
          if (overlay != null)
            Positioned(left: AppSpace.lg, right: AppSpace.lg, bottom: AppSpace.lg, child: overlay!),
        ],
      ),
    );
  }
}
