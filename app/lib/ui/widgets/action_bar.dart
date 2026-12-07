import 'dart:async';

import 'package:flutter/material.dart';

import '../../models/models.dart';
import '../../state/jury.dart';
import '../labels.dart';
import '../theme/theme.dart';
import 'ds_widgets.dart';
import 'jury_controls.dart';

/// §6.7 Action bar of the standby dashboard, compact (one row): one step
/// button that follows the phase (Start mapping → Approve map) and the
/// press-and-hold Trigger alarm. Each command is only enabled in the phase
/// the backend accepts it in ([commandPhase]). While a drone flies (the
/// mapping flight), the red *Alles landen* takes the place of the alarm
/// button: Trigger alarm is not possible then anyway.
class StandbyActionBar extends StatefulWidget {
  final String? phase;
  final double coverage;
  final StateData? state;
  final void Function(Command) onCommand;

  /// False while there is no connection: the step and alarm buttons are
  /// disabled (commands are never queued).
  final bool enabled;

  const StandbyActionBar({super.key, required this.phase, this.coverage = 0, this.state, this.enabled = true, required this.onCommand});

  /// A sent command stays "busy" until the phase changes, at most this long.
  static const busyTimeout = Duration(seconds: 3);

  @override
  State<StandbyActionBar> createState() => _StandbyActionBarState();
}

class _StandbyActionBarState extends State<StandbyActionBar> {
  String? _pending;
  Timer? _timeout;

  @override
  void didUpdateWidget(StandbyActionBar old) {
    super.didUpdateWidget(old);
    if (old.phase != widget.phase) _clear();
  }

  @override
  void dispose() {
    _timeout?.cancel();
    super.dispose();
  }

  void _clear() {
    _timeout?.cancel();
    _pending = null;
  }

  void _run(String type) {
    setState(() => _pending = type);
    _timeout?.cancel();
    _timeout = Timer(StandbyActionBar.busyTimeout, () {
      if (mounted) setState(_clear);
    });
    widget.onCommand(Command(type));
  }

  /// The callback for [type], or null (disabled) in the wrong phase or
  /// while another command is pending.
  VoidCallback? _action(String type) =>
      widget.enabled && _pending == null && widget.phase == commandPhase[type] ? () => _run(type) : null;

  @override
  Widget build(BuildContext context) {
    // The step the mapping flow is at: (command or null, label, icon).
    final (String? type, String label, IconData icon) = switch (widget.phase) {
      'PRE_MAPPING' => ('start_mapping', 'Mappen starten', Icons.radar),
      'MAPPING' => (null, 'Karteren… ${(widget.coverage * 100).round()} %', Icons.radar),
      'MAPPING_COMPLETE' => ('approve_map', 'Kaart goedkeuren', Icons.check),
      'READY_FOR_EMERGENCY' => (null, 'Kaart goedgekeurd', Icons.verified_outlined),
      _ => (null, 'Wachten op data', Icons.hourglass_empty),
    };
    final step = _BarButton(
      icon: icon,
      label: label,
      busy: type != null && _pending == type,
      onPressed: type == null ? null : _action(type),
    );
    Widget alarm({required bool hint}) => canLandAll(widget.state)
        ? LandAllButton(state: widget.state, showHint: hint)
        : HoldButton(
          label: 'Alarm starten',
          icon: Icons.local_fire_department_outlined,
          busy: _pending == 'trigger_alarm',
          onConfirmed: _action('trigger_alarm'),
          compact: true,
          showHint: hint,
        );

    return Container(
      color: AppColors.primary,
      padding: const EdgeInsets.symmetric(horizontal: AppSpace.lg, vertical: AppSpace.sm),
      child: LayoutBuilder(builder: (context, c) {
        final wide = c.maxWidth >= 640;
        return Row(
          children: [
            Expanded(child: step),
            const SizedBox(width: AppSpace.sm),
            if (wide) SizedBox(width: 300, child: alarm(hint: true)) else Expanded(child: alarm(hint: c.maxWidth >= 520)),
          ],
        );
      }),
    );
  }
}

/// White button with an `ink` label on the orange action bar (§6.7).
class _BarButton extends StatelessWidget {
  final IconData icon;
  final String label;
  final bool busy;
  final VoidCallback? onPressed;

  const _BarButton({required this.icon, required this.label, required this.busy, required this.onPressed});

  @override
  Widget build(BuildContext context) {
    return FilledButton.icon(
      onPressed: onPressed,
      style: FilledButton.styleFrom(
        backgroundColor: AppColors.surface,
        foregroundColor: AppColors.ink,
        disabledBackgroundColor: AppColors.surface.withValues(alpha: 0.45),
        disabledForegroundColor: AppColors.ink.withValues(alpha: 0.45),
        minimumSize: const Size(48, 48),
        padding: const EdgeInsets.symmetric(horizontal: AppSpace.lg),
        textStyle: AppText.label,
      ),
      icon: busy
          ? const SizedBox.square(dimension: 16, child: CircularProgressIndicator(strokeWidth: 2, color: AppColors.ink))
          : Icon(icon, size: 20),
      label: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis),
    );
  }
}
