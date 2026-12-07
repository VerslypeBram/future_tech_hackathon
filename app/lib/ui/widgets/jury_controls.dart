import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:pointer_interceptor/pointer_interceptor.dart';

import '../../models/models.dart';
import '../../state/connection.dart';
import '../../state/jury.dart';
import '../labels.dart';
import '../theme/theme.dart';
import 'ds_widgets.dart';

/// Big red *Alles landen* (hold 1 s) → `land_all`. Enabled while a drone
/// flies; busy while the backend is landing everything.
class LandAllButton extends ConsumerWidget {
  final StateData? state;
  final bool compact;
  final bool showHint;

  const LandAllButton({super.key, required this.state, this.compact = true, this.showHint = true});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return HoldButton(
      label: 'Alles landen',
      icon: Icons.flight_land,
      compact: compact,
      showHint: showHint,
      busy: state?.phase == 'LANDING_ALL' && state!.drones.any(isFlying),
      onConfirmed: canLandAll(state) && ref.watch(commandsEnabledProvider) ? () => sendCommand(ref, const Command('land_all')) : null,
    );
  }
}

/// Faults the jury can inject (`inject_fault`): (contract value, label, icon).
const injectableFaults = [
  ('motor', 'Motor uitvallen', Icons.settings_outlined),
  ('ranger', 'Afstandssensor stuk', Icons.sensors_off),
  ('flow', 'Flowsensor stuk', Icons.air),
  ('temp_sensor', 'Temperatuursensor stuk', Icons.thermostat),
  ('battery_empty', 'Batterij leeg', Icons.battery_0_bar),
];

/// `⋯` menu in the drone card header: *Verbinding verbreken* (asks for
/// confirmation) → `cut_link`, and *Fout injecteren* → `inject_fault` for
/// this drone.
class CutLinkMenu extends ConsumerWidget {
  static const _cut = 'cut_link';
  static const _faultPrefix = 'fault:';

  final Drone drone;

  /// False while there is no connection to send the command over.
  final bool enabled;

  const CutLinkMenu(this.drone, {super.key, this.enabled = true});

  /// Only a connected, flying drone has a link worth cutting.
  static bool canCut(Drone d) => d.linkOk && isFlying(d);

  /// A crashed drone is out of the mission until reset: nothing to break.
  static bool canInject(Drone d) => d.mode != 'CRASHED' && d.mode != 'LOST';

  PopupMenuItem<String> _item(String value, IconData icon, String text, {required bool on, Color? color}) {
    return PopupMenuItem(
      value: value,
      enabled: on,
      padding: EdgeInsets.zero,
      // The menu opens over the 3D view (iframe on web).
      child: PointerInterceptor(
        child: Container(
          height: 48,
          alignment: Alignment.centerLeft,
          padding: const EdgeInsets.symmetric(horizontal: AppSpace.lg),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(icon, size: 20, color: on ? color ?? AppColors.ink : AppColors.inkTertiary),
              const SizedBox(width: AppSpace.sm),
              Flexible(child: Text(text, maxLines: 1, overflow: TextOverflow.ellipsis)),
            ],
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return PopupMenuButton<String>(
      tooltip: 'Meer acties voor ${droneName(drone.id)}',
      icon: const Icon(Icons.more_horiz),
      onSelected: (value) async {
        if (value.startsWith(_faultPrefix)) {
          final fault = value.substring(_faultPrefix.length);
          await sendCommand(ref, Command('inject_fault', droneId: drone.id, fault: fault));
          return;
        }
        final ok = await confirmDialog(
          context,
          title: 'Verbinding met ${droneName(drone.id)} verbreken?',
          body: 'De drone ontvangt geen signaal meer en landt zelf.',
          action: 'Verbreken',
        );
        if (ok) await sendCommand(ref, Command(_cut, droneId: drone.id));
      },
      itemBuilder: (_) => [
        _item(_cut, Icons.wifi_off, 'Verbinding verbreken', on: canCut(drone) && enabled, color: AppColors.critical),
        const PopupMenuDivider(height: 1),
        PopupMenuItem<String>(
          enabled: false,
          height: 32,
          child: Text('FOUT INJECTEREN', style: AppText.overline),
        ),
        for (final (fault, label, icon) in injectableFaults)
          _item('$_faultPrefix$fault', icon, label, on: canInject(drone) && enabled),
      ],
    );
  }
}

/// Confirmation dialog for a risky action; true when confirmed.
Future<bool> confirmDialog(
  BuildContext context, {
  required String title,
  required String body,
  required String action,
}) async {
  final ok = await showDialog<bool>(
    context: context,
    builder: (ctx) => PointerInterceptor(
      child: AlertDialog(
        title: Text(title),
        content: Text(body),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Annuleren')),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: AppColors.critical, foregroundColor: Colors.white),
            onPressed: () => Navigator.pop(ctx, true),
            child: Text(action),
          ),
        ],
      ),
    ),
  );
  return ok ?? false;
}

/// Toolbar toggle *Brand stichten* (red when on).
class IgniteToggle extends ConsumerWidget {
  const IgniteToggle({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final on = ref.watch(igniteModeProvider);
    return PointerInterceptor(
      child: Material(
        color: on ? AppColors.critical : AppColors.surfaceMuted,
        borderRadius: AppRadius.card,
        child: IconButton(
          isSelected: on,
          color: on ? Colors.white : null,
          icon: const Icon(Icons.local_fire_department_outlined),
          selectedIcon: const Icon(Icons.local_fire_department, color: Colors.white),
          tooltip: on ? 'Brand stichten uitzetten' : 'Brand stichten: tik op de kaart',
          onPressed: ref.read(igniteModeProvider.notifier).toggle,
        ),
      ),
    );
  }
}

/// Hint under the toolbar while ignite mode is on.
class IgniteHint extends ConsumerWidget {
  const IgniteHint({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return PointerInterceptor(
      child: Material(
        color: AppColors.critical,
        borderRadius: AppRadius.card,
        child: InkWell(
          borderRadius: AppRadius.card,
          onTap: () => ref.read(igniteModeProvider.notifier).set(false),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: AppSpace.md, vertical: AppSpace.sm),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Icon(Icons.touch_app_outlined, color: Colors.white, size: 18),
                const SizedBox(width: AppSpace.sm),
                Flexible(child: Text('Tik op de kaart om brand te starten', style: AppText.label.copyWith(color: Colors.white))),
                const SizedBox(width: AppSpace.sm),
                const Icon(Icons.close, color: Colors.white, size: 18),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
