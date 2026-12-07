import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:pointer_interceptor/pointer_interceptor.dart';

import '../data/data_source.dart';
import '../data/mock_source.dart';
import '../models/models.dart';
import '../state/providers.dart';
import '../state/alert_effects.dart';
import '../state/alert_log.dart';
import 'floorplan_view.dart';
import 'labels.dart';
import 'settings_screen.dart';
import 'theme/theme.dart';
import 'viewer3d/viewer3d.dart';
import 'widgets/action_bar.dart';
import 'widgets/alerts.dart';
import 'widgets/drone_card.dart';
import 'widgets/effects.dart';
import 'widgets/ds_widgets.dart';
import 'widgets/overview.dart';
import 'widgets/person_list.dart';

enum _Dim { threeD, twoD }

/// Phone tabs; the tablet side panel uses the last three.
enum _Tab { map, drones, persons, overview, log }

const _standbyPhases = {'PRE_MAPPING', 'MAPPING', 'MAPPING_COMPLETE', 'READY_FOR_EMERGENCY'};

/// Home screen with the two faces from the design system (§7):
/// **Standby** dashboard and full-bleed **Emergency** view, switched on
/// `state.phase`. The building view keeps one [GlobalKey] while the layout
/// around it changes, so the 3D page (and its point cloud) is never rebuilt.
///
/// Tablet (≥ [wideFrom]): map with a side panel (Drones / Overzicht / Log).
/// Phone or portrait: a bottom tab bar (Kaart / Drones / Overzicht / Log).
class HomeScreen extends ConsumerStatefulWidget {
  /// The 3D view; replaceable in widget tests (no WebView there).
  final Widget? threeD;

  const HomeScreen({super.key, this.threeD});

  static const wideFrom = 900.0;
  static const panelWidth = 340.0;

  @override
  ConsumerState<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends ConsumerState<HomeScreen> {
  _Dim _dim = _Dim.threeD;
  ViewMode _mode = ViewMode.model;
  final _buildingKey = GlobalKey(debugLabel: 'building');

  /// Map fills the whole screen (standby chrome hidden, Android immersive).
  bool _fullscreen = false;

  _Tab _tab = _Tab.map; // phone
  _Tab _panelTab = _Tab.drones; // tablet side panel
  int _seenLog = 0; // newest log entry id that was on screen
  bool _wasEmergency = false;
  bool _personsOpen = false; // emergency: person list floating over the map

  void _setFullscreen(bool on) {
    setState(() => _fullscreen = on);
    SystemChrome.setEnabledSystemUIMode(on ? SystemUiMode.immersiveSticky : SystemUiMode.edgeToEdge);
  }

  @override
  void dispose() {
    if (_fullscreen) SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
    super.dispose();
  }

  /// Feedback on success or refusal comes back from the backend as an
  /// `Alert`; only a failed send (no connection) is reported here.
  Future<void> _send(Command cmd) async {
    try {
      await ref.read(dataSourceProvider).send(cmd);
    } catch (_) {
      ref.read(alertLogProvider.notifier).push(const Alert(level: 'warning', text: 'Niet verzonden: geen verbinding'));
    }
  }

  void _skipMapping() {
    final src = ref.read(dataSourceProvider);
    if (src is MockDataSource) src.skipToReady();
  }

  @override
  Widget build(BuildContext context) {
    ref.watch(alertEffectsProvider); // sound, flash, toasts for new alerts
    final status = ref.watch(connectionStatusProvider).value;
    final state = ref.watch(stateProvider).value;
    final map = ref.watch(mapProvider).value;
    final emergency = state != null && !_standbyPhases.contains(state.phase);
    final wide = MediaQuery.sizeOf(context).width >= HomeScreen.wideFrom;
    final pad = MediaQuery.sizeOf(context).width < 600 ? AppSpace.lg : AppSpace.xl;
    final phase = phaseStyle(state?.phase, coverage: state?.coverage ?? 0);
    final drones = state?.drones ?? const <Drone>[];

    // What is on screen.
    final standby = !emergency && !_fullscreen; // header + action bar
    final panel = wide && standby; // tablet side panel
    final tabs = !wide && !_fullscreen; // phone tab bar
    if (emergency && !_wasEmergency) _tab = _Tab.map; // alarm → show the map
    _wasEmergency = emergency;
    final tab = _fullscreen ? _Tab.map : _tab;

    // Log badge: entries newer than the last ones that were on screen.
    final log = ref.watch(alertLogProvider);
    final logVisible = panel ? _panelTab == _Tab.log : !wide && tab == _Tab.log;
    if (logVisible && log.isNotEmpty) _seenLog = log.first.id;
    final unread = log.where((e) => e.id > _seenLog).length;

    final building = _BuildingPanel(
      key: _buildingKey,
      emergency: emergency,
      fullBleed: !panel,
      toolbar: _Toolbar(
        dim: _dim,
        mode: _mode,
        onDim: (d) => setState(() => _dim = d),
        onMode: (m) => setState(() => _mode = m),
        fullscreen: emergency ? null : _fullscreen,
        onFullscreen: () => _setFullscreen(!_fullscreen),
      ),
      overlay: emergency
          ? _EmergencyOverlay(
              state: state,
              personsOpen: _personsOpen,
              onTogglePersons: () => setState(() => _personsOpen = !_personsOpen),
            )
          : _fullscreen
              ? Align(alignment: Alignment.bottomLeft, child: StatusChip(label: phase.label, color: phase.color, icon: phase.icon))
              : null,
      child: IndexedStack(
        index: _dim.index,
        sizing: StackFit.expand,
        children: [
          widget.threeD ?? Viewer3D(mode: _mode),
          const FloorplanView(),
        ],
      ),
    );

    final Widget body;
    if (wide) {
      body = AnimatedPadding(
        duration: AppMotion.modeSwitch,
        curve: Curves.easeInOutCubic,
        padding: panel ? EdgeInsets.fromLTRB(pad, 0, pad, AppSpace.md) : EdgeInsets.zero,
        child: panel
            ? Row(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Expanded(child: building),
                  const SizedBox(width: AppSpace.md),
                  SizedBox(
                    width: HomeScreen.panelWidth,
                    child: _SidePanel(
                      tab: _panelTab,
                      unread: unread,
                      onTab: (t) => setState(() => _panelTab = t),
                      drones: drones,
                      overview: OverviewPanel(state: state, map: map),
                    ),
                  ),
                ],
              )
            : building,
      );
    } else {
      final inset = EdgeInsets.all(pad);
      body = IndexedStack(
        index: tab.index,
        sizing: StackFit.expand,
        children: [
          building,
          _DroneList(drones, padding: inset),
          PersonList(padding: inset, onSelected: (_) => setState(() => _tab = _Tab.map)),
          OverviewPanel(state: state, map: map, padding: inset),
          EventLog(padding: inset),
        ],
      );
    }

    // The OS navigation bar is white: paint the bottom inset in the same
    // color (instead of letting the grey canvas show through as a strip).
    final bottomInset = MediaQuery.paddingOf(context).bottom;

    final scaffold = Scaffold(
      backgroundColor: emergency ? AppColors.canvasEmergency : AppColors.canvas,
      body: AnnotatedRegion<SystemUiOverlayStyle>(
        value: const SystemUiOverlayStyle(
          systemNavigationBarColor: AppColors.surface,
          systemNavigationBarDividerColor: AppColors.surface,
          systemNavigationBarIconBrightness: Brightness.dark,
          systemNavigationBarContrastEnforced: false,
        ),
        child: SafeArea(
          bottom: false,
          child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            AnimatedSwitcher(
              duration: AppMotion.modeSwitch,
              switchInCurve: Curves.easeInOutCubic,
              switchOutCurve: Curves.easeInOutCubic,
              child: emergency
                  ? _AlarmBar(key: const ValueKey('alarm'), state: state, map: map)
                  : !standby
                      ? const SizedBox(key: ValueKey('fullscreen'), width: double.infinity)
                      : Padding(
                          key: ValueKey('standby-$wide'),
                          padding: EdgeInsets.fromLTRB(pad, AppSpace.md, pad, wide ? 0 : AppSpace.md),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              _Header(
                                phase: phase,
                                status: status,
                                onCommand: _send,
                                onSkipMapping: _skipMapping,
                              ),
                              // Phone: the KPIs live in the Overzicht tab.
                              if (wide) ...[
                                const SizedBox(height: AppSpace.md),
                                _StandbyStats(state: state, map: map),
                                const SizedBox(height: AppSpace.md),
                              ],
                            ],
                          ),
                        ),
            ),
            CriticalBanner(padding: emergency || !standby ? AppSpace.xl : pad),
            Expanded(child: body),
            AnimatedSize(
              duration: AppMotion.modeSwitch,
              curve: Curves.easeInOutCubic,
              child: standby
                  ? StandbyActionBar(phase: state?.phase, coverage: state?.coverage ?? 0, onCommand: _send)
                  : const SizedBox(width: double.infinity),
            ),
            if (tabs) _BottomTabs(selected: tab, unread: unread, onChanged: (t) => setState(() => _tab = t)),
            if (bottomInset > 0) PointerInterceptor(child: Container(height: bottomInset, color: AppColors.surface)),
          ],
        ),
        ),
      ),
    );

    // Flash and toasts float over everything (and never take taps, except
    // the toasts themselves).
    return Stack(
      children: [
        scaffold,
        const Positioned.fill(child: CriticalFlash()),
        const Positioned.fill(child: ToastHost()),
      ],
    );
  }
}

// --- standby -----------------------------------------------------------------

class _Header extends StatelessWidget {
  final StatusStyle phase;
  final ConnectionStatus? status;
  final void Function(Command) onCommand;
  final VoidCallback onSkipMapping;

  const _Header({required this.phase, required this.status, required this.onCommand, required this.onSkipMapping});

  @override
  Widget build(BuildContext context) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.center,
      children: [
        Expanded(child: PhaseBanner(phase)),
        const SizedBox(width: AppSpace.md),
        _ConnectionChip(status),
        if (status == ConnectionStatus.mock) ...[
          const SizedBox(width: AppSpace.sm),
          _MockMenu(onCommand: onCommand, onSkipMapping: onSkipMapping),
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
        label: 'Gedockt',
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

/// Scenario shortcuts for mock mode only (the real buttons are in the action
/// bar; Land all and Reset get their own controls in #20).
class _MockMenu extends StatelessWidget {
  static const _skip = 'mock_skip_mapping';

  final void Function(Command) onCommand;
  final VoidCallback onSkipMapping;

  const _MockMenu({required this.onCommand, required this.onSkipMapping});

  @override
  Widget build(BuildContext context) {
    return PopupMenuButton<String>(
      tooltip: 'Mock-scenario',
      onSelected: (t) => t == _skip ? onSkipMapping() : onCommand(Command(t)),
      itemBuilder: (_) => [
        for (final (value, label) in const [
          (_skip, 'Mappen overslaan'),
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

/// Tablet side panel (§7.1): tabs Drones / Overzicht / Log.
class _SidePanel extends StatelessWidget {
  final _Tab tab;
  final int unread;
  final ValueChanged<_Tab> onTab;
  final List<Drone> drones;
  final Widget overview;

  const _SidePanel({
    required this.tab,
    required this.unread,
    required this.onTab,
    required this.drones,
    required this.overview,
  });

  static const _tabs = [_Tab.drones, _Tab.overview, _Tab.log];

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        DsSegmented<_Tab>(
          expand: true,
          segments: [
            (_Tab.drones, 'Drones', null),
            (_Tab.overview, 'Overzicht', null),
            (_Tab.log, unread > 0 ? 'Log $unread' : 'Log', null),
          ],
          selected: tab,
          onChanged: onTab,
        ),
        const SizedBox(height: AppSpace.md),
        Expanded(
          child: IndexedStack(
            index: _tabs.indexOf(tab),
            sizing: StackFit.expand,
            children: [_DroneList(drones), overview, const EventLog()],
          ),
        ),
      ],
    );
  }
}

class _DroneList extends StatelessWidget {
  final List<Drone> drones;
  final EdgeInsets padding;

  const _DroneList(this.drones, {this.padding = EdgeInsets.zero});

  @override
  Widget build(BuildContext context) {
    if (drones.isEmpty) {
      return Padding(padding: padding, child: Text('Geen drones', style: AppText.body));
    }
    return ListView.separated(
      padding: padding,
      itemCount: drones.length,
      separatorBuilder: (_, _) => const SizedBox(height: AppSpace.md),
      itemBuilder: (_, i) => DroneCard(drone: drones[i]),
    );
  }
}

/// Phone tab bar: Kaart / Drones / Overzicht / Log (with unread badge).
class _BottomTabs extends StatelessWidget {
  final _Tab selected;
  final int unread;
  final ValueChanged<_Tab> onChanged;

  const _BottomTabs({required this.selected, required this.unread, required this.onChanged});

  @override
  Widget build(BuildContext context) {
    const items = [
      (_Tab.map, Icons.map_outlined, 'Kaart'),
      (_Tab.drones, Icons.flight_outlined, 'Drones'),
      (_Tab.persons, Icons.person_pin_circle_outlined, 'Personen'),
      (_Tab.overview, Icons.dashboard_outlined, 'Overzicht'),
      (_Tab.log, Icons.list_alt, 'Log'),
    ];
    // Over the 3D view (an iframe on web) when the map tab is open.
    return PointerInterceptor(
      child: Container(
        decoration: const BoxDecoration(
          color: AppColors.surface,
          border: Border(top: BorderSide(color: AppColors.line)),
        ),
        child: Row(
          children: [
            for (final (tab, icon, label) in items)
              Expanded(
                child: Semantics(
                  button: true,
                  selected: tab == selected,
                  child: InkWell(
                    onTap: () => onChanged(tab),
                    child: AnimatedContainer(
                      duration: AppMotion.micro,
                      height: 60,
                      decoration: BoxDecoration(
                        border: Border(
                          top: BorderSide(color: tab == selected ? AppColors.primary : Colors.transparent, width: 2),
                        ),
                      ),
                      child: Column(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          Badge(
                            isLabelVisible: tab == _Tab.log && unread > 0,
                            label: Text('$unread'),
                            backgroundColor: AppColors.primary,
                            child: Icon(icon, color: tab == selected ? AppColors.ink : AppColors.inkTertiary),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            label,
                            style: AppText.label.copyWith(color: tab == selected ? AppColors.ink : AppColors.inkTertiary),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

// --- building panel --------------------------------------------------------------

class _Toolbar extends StatelessWidget {
  final _Dim dim;
  final ViewMode mode;
  final ValueChanged<_Dim> onDim;
  final ValueChanged<ViewMode> onMode;

  /// null = no fullscreen button (emergency view is full-bleed already).
  final bool? fullscreen;
  final VoidCallback onFullscreen;

  const _Toolbar({
    required this.dim,
    required this.mode,
    required this.onDim,
    required this.onMode,
    required this.fullscreen,
    required this.onFullscreen,
  });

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
        Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            DsSegmented<_Dim>(
              segments: const [(_Dim.threeD, '3D', null), (_Dim.twoD, '2D', null)],
              selected: dim,
              onChanged: onDim,
            ),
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

class _BuildingPanel extends StatelessWidget {
  final bool emergency;

  /// No card frame: emergency view or fullscreen.
  final bool fullBleed;
  final Widget toolbar;
  final Widget? overlay;
  final Widget child;

  const _BuildingPanel({super.key, required this.emergency, required this.fullBleed, required this.toolbar, required this.overlay, required this.child});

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

/// Emergency map overlay: the person list (when opened from the "Vast" chip)
/// above the floating KPI chips (§7.2).
class _EmergencyOverlay extends StatelessWidget {
  final StateData state;
  final bool personsOpen;
  final VoidCallback onTogglePersons;

  const _EmergencyOverlay({required this.state, required this.personsOpen, required this.onTogglePersons});

  @override
  Widget build(BuildContext context) {
    int count(String status) => state.persons.where((p) => p.discovered && p.status == status).length;
    final maxHeight = MediaQuery.sizeOf(context).height * 0.4;
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (personsOpen)
          Align(
            alignment: Alignment.centerLeft,
            child: PointerInterceptor(
              child: Container(
                width: HomeScreen.panelWidth,
                constraints: BoxConstraints(maxHeight: maxHeight),
                margin: const EdgeInsets.only(bottom: AppSpace.sm),
                decoration: BoxDecoration(
                  color: AppColors.canvas,
                  borderRadius: AppRadius.card,
                  boxShadow: AppShadow.overlay,
                ),
                child: const PersonList(padding: EdgeInsets.all(AppSpace.sm)),
              ),
            ),
          ),
        Wrap(
          spacing: AppSpace.sm,
          runSpacing: AppSpace.sm,
          children: [
            // Trapped persons always first and critical (§7.2).
            KpiChip(
              value: '${count('TRAPPED')}',
              label: 'Vast',
              icon: Icons.person_pin_circle_outlined,
              color: AppColors.critical,
              onTap: onTogglePersons,
              active: personsOpen,
            ),
            KpiChip(value: '${count('ESCORTED')}', label: 'Begeleid', icon: Icons.directions_walk, color: AppColors.primary),
            KpiChip(value: '${count('SAFE')}', label: 'Veilig', icon: Icons.verified_outlined, color: AppColors.success),
            KpiChip(value: '${(state.coverage * 100).round()} %', label: 'Gedekt', icon: Icons.layers_outlined),
          ],
        ),
      ],
    );
  }
}
