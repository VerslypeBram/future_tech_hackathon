import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:pointer_interceptor/pointer_interceptor.dart';

import '../../models/models.dart';
import '../../state/persons.dart';
import '../../state/providers.dart';
import '../theme/theme.dart';
import '../widgets/drone_list.dart';
import '../widgets/ds_widgets.dart';
import '../widgets/person_list.dart';

/// Emergency map overlay (§7.2): the person list or the drone cards (when
/// opened) above the floating KPI chips.
class EmergencyOverlay extends ConsumerWidget {
  final bool personsOpen;
  final bool dronesOpen;
  final VoidCallback onTogglePersons;

  /// Width of the floating person / drone panel.
  final double panelWidth;

  const EmergencyOverlay({
    super.key,
    required this.personsOpen,
    required this.dronesOpen,
    required this.onTogglePersons,
    required this.panelWidth,
  });

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final persons = ref.watch(personCountsProvider);
    final coverage = ref.watch(stateProvider.select((s) => s.value?.coverage ?? 0));
    final drones = ref.watch(stateProvider.select((s) => s.value?.drones ?? const <Drone>[]));
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (personsOpen)
          FloatingPanel(width: panelWidth, child: const PersonList(padding: EdgeInsets.all(AppSpace.sm))),
        if (dronesOpen)
          FloatingPanel(width: panelWidth, child: DroneList(drones, padding: const EdgeInsets.all(AppSpace.sm))),
        Wrap(
          spacing: AppSpace.sm,
          runSpacing: AppSpace.sm,
          children: [
            // Persons that still need rescue always first and critical (§7.2).
            KpiChip(
              value: '${persons.needRescue}',
              label: 'Vast',
              icon: Icons.person_pin_circle_outlined,
              color: AppColors.critical,
              onTap: onTogglePersons,
              active: personsOpen,
            ),
            KpiChip(value: '${persons.escorted}', label: 'Begeleid', icon: Icons.directions_walk, color: AppColors.primary),
            KpiChip(value: '${persons.safe}', label: 'Veilig', icon: Icons.verified_outlined, color: AppColors.success),
            KpiChip(value: '${(coverage * 100).round()} %', label: 'Gedekt', icon: Icons.layers_outlined),
          ],
        ),
      ],
    );
  }
}

/// A card floating over the map, left-aligned, at most 40 % of the screen
/// high. Over the 3D view (an iframe on web) it must keep its taps.
class FloatingPanel extends StatelessWidget {
  final double width;
  final Widget child;

  const FloatingPanel({super.key, required this.width, required this.child});

  @override
  Widget build(BuildContext context) {
    return Align(
      alignment: Alignment.centerLeft,
      child: PointerInterceptor(
        child: Container(
          width: width,
          constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * 0.4),
          margin: const EdgeInsets.only(bottom: AppSpace.sm),
          decoration: const BoxDecoration(
            color: AppColors.canvas,
            borderRadius: AppRadius.card,
            boxShadow: AppShadow.overlay,
          ),
          child: child,
        ),
      ),
    );
  }
}
