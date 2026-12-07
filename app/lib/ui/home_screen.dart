import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:pointer_interceptor/pointer_interceptor.dart';

import '../data/data_source.dart';
import '../models/models.dart';
import '../state/providers.dart';
import 'floorplan_view.dart';
import 'settings_screen.dart';
import 'theme/theme.dart';
import 'viewer3d/viewer3d.dart';
import 'widgets/ds_widgets.dart';

enum _Dim { threeD, twoD }

const _standbyPhases = {'PRE_MAPPING', 'MAPPING', 'MAPPING_COMPLETE', 'READY_FOR_EMERGENCY'};

/// Home screen with the two faces from the design system (§7):
/// **Standby** dashboard and full-bleed **Emergency** view, switched on
/// `state.phase`. The building view stays at the same place in the widget
/// tree in both modes, so the 3D page (and its point cloud) is never rebuilt.
class HomeScreen extends ConsumerStatefulWidget {
  /// The 3D view; replaceable in widget tests (no WebView there).
  final Widget? threeD;

  const HomeScreen({super.key, this.threeD});

  @override
  ConsumerState<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends ConsumerState<HomeScreen> {
  _Dim _dim = _Dim.threeD;
  ViewMode _mode = ViewMode.model;

  void _send(Command cmd) => ref.read(dataSourceProvider).send(cmd);

  @override
  Widget build(BuildContext context) {
    final status = ref.watch(connectionStatusProvider).value;
    final state = ref.watch(stateProvider).value;
    final map = ref.watch(mapProvider).value;
    final emergency = state != null && !_standbyPhases.contains(state.phase);

    ref.listen(alertStreamProvider, (_, next) {
      if (next case AsyncData(:final value)) _showAlert(value, emergency: emergency);
    });

    final building = _BuildingPanel(
      emergency: emergency,
      toolbar: _Toolbar(
        dim: _dim,
        mode: _mode,
        onDim: (d) => setState(() => _dim = d),
        onMode: (m) => setState(() => _mode = m),
      ),
      overlay: emergency ? _KpiChips(state: state) : null,
      child: IndexedStack(
        index: _dim.index,
        sizing: StackFit.expand,
        children: [
          widget.threeD ?? Viewer3D(mode: _mode),
          const FloorplanView(),
        ],
      ),
    );

    return Scaffold(
      backgroundColor: emergency ? AppColors.canvasEmergency : AppColors.canvas,
      body: SafeArea(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            AnimatedSwitcher(
              duration: AppMotion.modeSwitch,
              switchInCurve: Curves.easeInOutCubic,
              switchOutCurve: Curves.easeInOutCubic,
              child: emergency
                  ? _AlarmBar(key: const ValueKey('alarm'), state: state, map: map)
                  : Padding(
                      key: const ValueKey('standby'),
                      padding: const EdgeInsets.fromLTRB(AppSpace.xl, AppSpace.lg, AppSpace.xl, 0),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          _Header(
                            phase: state?.phase,
                            status: status,
                            onCommand: _send,
                          ),
                          const SizedBox(height: AppSpace.lg),
                          _StandbyStats(state: state, map: map),
                          const SizedBox(height: AppSpace.md),
                        ],
                      ),
                    ),
            ),
            Expanded(
              child: AnimatedPadding(
                duration: AppMotion.modeSwitch,
                curve: Curves.easeInOutCubic,
                padding: emergency
                    ? EdgeInsets.zero
                    : const EdgeInsets.fromLTRB(AppSpace.xl, 0, AppSpace.xl, AppSpace.xl),
                child: building,
              ),
            ),
          ],
        ),
      ),
    );
  }

  void _showAlert(Alert a, {required bool emergency}) {
    final (color, icon) = switch (a.level) {
      'critical' => (AppColors.critical, Icons.warning_amber_rounded),
      'warning' => (AppColors.warning, Icons.change_history),
      _ => (AppColors.info, Icons.info_outline),
    };
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(
        backgroundColor: AppColors.surface,
        // Above the floating KPI chips in the emergency view.
        margin: EdgeInsets.fromLTRB(AppSpace.xl, 0, AppSpace.xl, emergency ? 88 : AppSpace.xl),
        duration: const Duration(seconds: 4),
        shape: RoundedRectangleBorder(
          borderRadius: AppRadius.card,
          side: BorderSide(color: color, width: 1),
        ),
        content: Row(
          children: [
            Icon(icon, color: color),
            const SizedBox(width: AppSpace.md),
            Expanded(child: Text(a.text, style: AppText.bodyStrong.copyWith(color: AppColors.ink))),
          ],
        ),
      ));
  }
}

// --- standby -----------------------------------------------------------------

String _phaseLine(String? phase) => switch (phase) {
      'PRE_MAPPING' => 'Nog niet gekarteerd',
      'MAPPING' => 'Kartering bezig',
      'MAPPING_COMPLETE' => 'Kaart wacht op goedkeuring',
      'READY_FOR_EMERGENCY' => 'Klaar voor noodgeval',
      null => 'Wachten op data',
      _ => phase,
    };

class _Header extends StatelessWidget {
  final String? phase;
  final ConnectionStatus? status;
  final void Function(Command) onCommand;

  const _Header({required this.phase, required this.status, required this.onCommand});

  @override
  Widget build(BuildContext context) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.center,
      children: [
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(_phaseLine(phase).toUpperCase(), style: AppText.overline, maxLines: 1, overflow: TextOverflow.ellipsis),
              Text('STANDBY', style: AppText.headline, maxLines: 1, overflow: TextOverflow.ellipsis),
            ],
          ),
        ),
        const SizedBox(width: AppSpace.md),
        _ConnectionChip(status),
        if (status == ConnectionStatus.mock) ...[
          const SizedBox(width: AppSpace.sm),
          _MockMenu(onCommand: onCommand),
        ],
        const SizedBox(width: AppSpace.sm),
        IconTile(
          icon: Icons.settings_outlined,
          tooltip: 'Instellingen',
          onPressed: () => Navigator.of(context).push(
            MaterialPageRoute(builder: (_) => const SettingsScreen()),
          ),
        ),
      ],
    );
  }
}

class _ConnectionChip extends StatelessWidget {
  final ConnectionStatus? status;

  const _ConnectionChip(this.status);

  @override
  Widget build(BuildContext context) {
    final (label, color) = switch (status) {
      ConnectionStatus.mock => ('Mock', AppColors.info),
      ConnectionStatus.connected => ('Verbonden', AppColors.success),
      ConnectionStatus.connecting => ('Verbinden…', AppColors.warning),
      ConnectionStatus.disconnected => ('Offline', AppColors.critical),
      null => ('…', AppColors.inkTertiary),
    };
    return StatusChip(label: label, color: color);
  }
}

class _StandbyStats extends StatelessWidget {
  final StateData? state;
  final MapData? map;

  const _StandbyStats({required this.state, required this.map});

  @override
  Widget build(BuildContext context) {
    final s = state;
    final drones = s?.drones ?? const [];
    final docked = drones.where((d) => d.mode == 'DOCKED').length;
    final incidents = s == null
        ? 0
        : s.hazards.where((h) => h.discovered && h.type == 'fire').length +
            s.persons.where((p) => p.discovered && p.status == 'TRAPPED').length;
    final rooms = map?.rooms.length ?? 0;
    final cov = s?.coverage ?? 0;
    return StatStrip(items: [
      StatItem(
        icon: Icons.flight_outlined,
        value: '$docked/${drones.length}',
        label: 'Drones gedockt',
      ),
      StatItem(
        icon: Icons.layers_outlined,
        value: '${(cov * 100).round()} %',
        label: 'Gekarteerd',
        progress: s?.phase == 'MAPPING' ? cov : null,
      ),
      StatItem(
        icon: Icons.local_fire_department_outlined,
        value: '$incidents',
        label: 'Incidenten',
        color: incidents > 0 ? AppColors.critical : null,
      ),
      StatItem(icon: Icons.meeting_room_outlined, value: '$rooms', label: 'Ruimtes'),
    ]);
  }
}

/// Scenario controls for mock mode only (the real buttons come in #18/#20).
class _MockMenu extends StatelessWidget {
  final void Function(Command) onCommand;

  const _MockMenu({required this.onCommand});

  @override
  Widget build(BuildContext context) {
    return PopupMenuButton<String>(
      tooltip: 'Mock-scenario',
      onSelected: (t) => onCommand(Command(t)),
      itemBuilder: (_) => [
        for (final (value, label) in const [
          ('trigger_alarm', 'Brand starten'),
          ('start_mapping', 'Opnieuw mappen'),
          ('approve_map', 'Kaart goedkeuren'),
          ('land_all', 'Alles landen'),
          ('reset', 'Reset scenario'),
        ])
          PopupMenuItem(
            value: value,
            padding: EdgeInsets.zero,
            // The menu opens over the 3D view (iframe on web).
            child: PointerInterceptor(
              child: Container(
                height: 48,
                alignment: Alignment.centerLeft,
                padding: const EdgeInsets.symmetric(horizontal: AppSpace.lg),
                child: Text(label),
              ),
            ),
          ),
      ],
      child: const IgnorePointer(child: IconTile(icon: Icons.science_outlined, tooltip: 'Mock-scenario', onPressed: _noop)),
    );
  }
}

void _noop() {}

// --- building panel --------------------------------------------------------------

class _Toolbar extends StatelessWidget {
  final _Dim dim;
  final ViewMode mode;
  final ValueChanged<_Dim> onDim;
  final ValueChanged<ViewMode> onMode;

  const _Toolbar({required this.dim, required this.mode, required this.onDim, required this.onMode});

  @override
  Widget build(BuildContext context) {
    return Wrap(
      spacing: AppSpace.sm,
      runSpacing: AppSpace.sm,
      alignment: WrapAlignment.spaceBetween,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        if (dim == _Dim.threeD)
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
        DsSegmented<_Dim>(
          segments: const [(_Dim.threeD, '3D', null), (_Dim.twoD, '2D', null)],
          selected: dim,
          onChanged: onDim,
        ),
      ],
    );
  }
}

class _BuildingPanel extends StatelessWidget {
  final bool emergency;
  final Widget toolbar;
  final Widget? overlay;
  final Widget child;

  const _BuildingPanel({required this.emergency, required this.toolbar, required this.overlay, required this.child});

  @override
  Widget build(BuildContext context) {
    return AnimatedContainer(
      duration: AppMotion.modeSwitch,
      curve: Curves.easeInOutCubic,
      decoration: BoxDecoration(
        color: emergency ? AppColors.canvasEmergency : AppColors.surface,
        borderRadius: emergency ? BorderRadius.zero : AppRadius.card,
        border: emergency ? null : Border.all(color: AppColors.line),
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
          if (overlay != null)
            Positioned(left: AppSpace.lg, right: AppSpace.lg, bottom: AppSpace.lg, child: overlay!),
        ],
      ),
    );
  }
}

// --- emergency ---------------------------------------------------------------------

/// Critical bar (§2.4 / §7.2): alarm state, fire location and mm:ss elapsed.
class _AlarmBar extends StatefulWidget {
  final StateData? state;
  final MapData? map;

  const _AlarmBar({super.key, required this.state, required this.map});

  @override
  State<_AlarmBar> createState() => _AlarmBarState();
}

class _AlarmBarState extends State<_AlarmBar> {
  final _started = DateTime.now();
  late final Timer _timer;

  @override
  void initState() {
    super.initState();
    _timer = Timer.periodic(const Duration(seconds: 1), (_) => setState(() {}));
  }

  @override
  void dispose() {
    _timer.cancel();
    super.dispose();
  }

  String? _fireRoom() {
    final s = widget.state, m = widget.map;
    if (s == null || m == null) return null;
    for (final h in s.hazards) {
      if (h.type != 'fire' || !h.discovered) continue;
      for (final r in m.rooms) {
        if (r.cells.any((c) => c[0] == h.cell[0] && c[1] == h.cell[1])) return r.name;
      }
    }
    return null;
  }

  @override
  Widget build(BuildContext context) {
    final e = DateTime.now().difference(_started);
    final mmss = '${e.inMinutes.toString().padLeft(2, '0')}:${(e.inSeconds % 60).toString().padLeft(2, '0')}';
    final room = _fireRoom();
    final phase = widget.state?.phase;
    final what = phase == 'LANDING_ALL' ? 'ALLES LANDEN' : room != null ? 'BRAND ${room.toUpperCase()}' : 'BRAND GEMELD';
    final live = widget.state?.drones.where((d) => d.mode != 'DOCKED' && d.mode != 'LANDED' && d.linkOk).length ?? 0;
    return Container(
      color: AppColors.critical,
      constraints: const BoxConstraints(minHeight: 56),
      padding: const EdgeInsets.symmetric(horizontal: AppSpace.xl, vertical: AppSpace.sm),
      child: Row(
        children: [
          const Icon(Icons.local_fire_department, color: Colors.white),
          const SizedBox(width: AppSpace.md),
          Expanded(
            child: Text(
              'ALARM · $what · $mmss',
              style: AppText.title.copyWith(
                color: Colors.white,
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
          ),
          const SizedBox(width: AppSpace.md),
          Container(width: 8, height: 8, decoration: const BoxDecoration(color: Colors.white, shape: BoxShape.circle)),
          const SizedBox(width: AppSpace.sm),
          Text('$live drones live', style: AppText.label.copyWith(color: Colors.white)),
        ],
      ),
    );
  }
}

class _KpiChips extends StatelessWidget {
  final StateData state;

  const _KpiChips({required this.state});

  @override
  Widget build(BuildContext context) {
    int count(String status) => state.persons.where((p) => p.discovered && p.status == status).length;
    return Wrap(
      spacing: AppSpace.sm,
      runSpacing: AppSpace.sm,
      children: [
        // Trapped persons always first and critical (§7.2).
        KpiChip(value: '${count('TRAPPED')}', label: 'Vast', icon: Icons.person_pin_circle_outlined, color: AppColors.critical),
        KpiChip(value: '${count('ESCORTED')}', label: 'Begeleid', icon: Icons.directions_walk, color: AppColors.primary),
        KpiChip(value: '${count('SAFE')}', label: 'Veilig', icon: Icons.verified_outlined, color: AppColors.success),
        KpiChip(value: '${(state.coverage * 100).round()} %', label: 'Gedekt', icon: Icons.layers_outlined),
      ],
    );
  }
}
