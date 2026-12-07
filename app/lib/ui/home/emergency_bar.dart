import 'package:flutter/material.dart';
import 'package:pointer_interceptor/pointer_interceptor.dart';

import '../../models/models.dart';
import '../theme/theme.dart';
import '../widgets/jury_controls.dart';

/// Bottom bar of the emergency view (§7.2): *Drones* on the left, the red
/// *Alles landen* (hold 1 s) on the right.
class EmergencyBar extends StatelessWidget {
  final StateData? state;
  final bool dronesOpen;
  final VoidCallback onToggleDrones;

  const EmergencyBar({super.key, required this.state, required this.dronesOpen, required this.onToggleDrones});

  @override
  Widget build(BuildContext context) {
    return PointerInterceptor(
      child: Container(
        decoration: const BoxDecoration(
          color: AppColors.surface,
          border: Border(top: BorderSide(color: AppColors.line)),
        ),
        padding: const EdgeInsets.symmetric(horizontal: AppSpace.lg, vertical: AppSpace.sm),
        child: Row(
          children: [
            OutlinedButton.icon(
              onPressed: onToggleDrones,
              style: OutlinedButton.styleFrom(
                minimumSize: const Size(48, 48),
                foregroundColor: AppColors.ink,
                side: BorderSide(color: AppColors.ink, width: dronesOpen ? 2 : 1),
                backgroundColor: dronesOpen ? AppColors.surfaceMuted : null,
                shape: const RoundedRectangleBorder(borderRadius: AppRadius.card),
              ),
              icon: const Icon(Icons.flight_outlined),
              label: Text('Drones', style: AppText.label),
            ),
            const Spacer(),
            Flexible(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 300),
                child: LandAllButton(state: state, showHint: MediaQuery.sizeOf(context).width >= 520),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
