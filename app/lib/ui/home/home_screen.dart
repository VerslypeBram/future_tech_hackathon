import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:pointer_interceptor/pointer_interceptor.dart';

import '../../models/models.dart';
import '../../state/alert_effects.dart';
import '../../state/alert_log.dart';
import '../../state/commands.dart';
import '../../state/connection.dart';
import '../../state/jury.dart';
import '../../state/mission.dart';
import '../../state/providers.dart';
import '../floorplan_view.dart';
import '../labels.dart';
import '../system_fullscreen.dart';
import '../theme/theme.dart';
import '../viewer3d/viewer3d.dart';
import '../widgets/action_bar.dart';
import '../widgets/alerts.dart';
import '../widgets/connection_banner.dart';
import '../widgets/drone_list.dart';
import '../widgets/ds_widgets.dart';
import '../widgets/effects.dart';
import '../widgets/jury_controls.dart';
import '../widgets/overview.dart';
import '../widgets/person_list.dart';
import 'alarm_bar.dart';
import 'bottom_tabs.dart';
import 'building_panel.dart';
import 'emergency_bar.dart';
import 'emergency_overlay.dart';
import 'side_panel.dart';
import 'standby_header.dart';

/// Home screen with the two faces from the design system (§7):
/// **Standby** dashboard and full-bleed **Emergency** view, switched on
/// `state.phase`. The building view keeps one [GlobalKey] while the layout
/// around it changes, so the 3D page (and its point cloud) is never rebuilt.
///
/// Tablet (≥ [wideFrom]): map with a side panel (Drones / Overzicht / Log).
/// Phone or portrait: a bottom tab bar (Kaart / Drones / Overzicht / Log).
///
/// This widget only decides the layout; the parts live in `ui/home/` and
/// read what they show from the providers themselves.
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
  ViewDim _dim = ViewDim.threeD;
  ViewMode _mode = ViewMode.model;
  final _buildingKey = GlobalKey(debugLabel: 'building');

  /// Demo mode: system bars hidden / browser fullscreen. In standby the
  /// header and action bar go too; in emergency everything stays (the safety
  /// controls must remain reachable).
  bool _fullscreen = false;

  HomeTab _tab = HomeTab.map; // phone
  HomeTab _panelTab = HomeTab.drones; // tablet side panel
  bool _personsOpen = false; // emergency: person list floating over the map
  bool _dronesOpen = false; // emergency: drone cards floating over the map

  void _setFullscreen(bool on) {
    setState(() => _fullscreen = on);
    setSystemFullscreen(on);
  }

  @override
  void dispose() {
    if (_fullscreen) setSystemFullscreen(false);
    super.dispose();
  }

  /// Hidden: long-press on the title (phase banner / alarm bar).
  Future<void> _confirmReset() async {
    final ok = await confirmDialog(
      context,
      title: 'Scenario resetten?',
      body: 'Alles begint opnieuw: kaart, brand en personen. Drones die vliegen worden gestopt.',
      action: 'Resetten',
    );
    if (ok && mounted) {
      setState(() => _personsOpen = _dronesOpen = false);
      await ref.read(commandsProvider).reset();
    }
  }

  @override
  Widget build(BuildContext context) {
    ref.watch(alertEffectsProvider); // sound, flash, toasts for new alerts
    // Alarm → show the map.
    ref.listen(emergencyProvider, (was, now) {
      if (now && was != true) setState(() => _tab = HomeTab.map);
    });

    final commands = ref.read(commandsProvider);
    final online = ref.watch(commandsEnabledProvider);
    final state = ref.watch(stateProvider).value;
    final map = ref.watch(mapProvider).value;
    final emergency = ref.watch(emergencyProvider);
    final width = MediaQuery.sizeOf(context).width;
    final wide = width >= HomeScreen.wideFrom;
    final pad = width < 600 ? AppSpace.lg : AppSpace.xl;
    final drones = state?.drones ?? const <Drone>[];

    // What is on screen.
    final standby = !emergency && !_fullscreen; // header + action bar
    final panel = wide && standby; // tablet side panel
    final tabs = !wide && !_fullscreen; // phone tab bar
    final tab = _fullscreen ? HomeTab.map : _tab;
    final igniteAvailable = online && state != null && state.phase.allowsIgnite;
    final igniteOn = ref.watch(igniteModeProvider) && igniteAvailable;

    // Log badge: entries newer than the last ones that were on screen. While
    // the log is open, everything in it counts as seen (marked after this
    // frame: providers do not change during build).
    final logVisible = panel ? _panelTab == HomeTab.log : !wide && tab == HomeTab.log;
    final unread = ref.watch(unreadLogCountProvider);
    if (logVisible && unread > 0) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) ref.read(logSeenProvider.notifier).markAllSeen();
      });
    }
    final badge = logVisible ? 0 : unread;

    final building = BuildingPanel(
      key: _buildingKey,
      emergency: emergency,
      fullBleed: !panel,
      toolbar: BuildingToolbar(
        dim: _dim,
        mode: _mode,
        onDim: (d) => setState(() => _dim = d),
        onMode: (m) => setState(() => _mode = m),
        fullscreen: _fullscreen,
        onFullscreen: () => _setFullscreen(!_fullscreen),
        ignite: igniteAvailable,
      ),
      igniteOn: igniteOn,
      overlay: emergency
          ? EmergencyOverlay(
              panelWidth: HomeScreen.panelWidth,
              personsOpen: _personsOpen,
              dronesOpen: _dronesOpen,
              onTogglePersons: () => setState(() {
                _personsOpen = !_personsOpen;
                _dronesOpen = false;
              }),
            )
          : _fullscreen
              ? _FullscreenOverlay(state: state)
              : null,
      child: IndexedStack(
        index: _dim.index,
        sizing: StackFit.expand,
        children: [
          widget.threeD ?? Viewer3D(mode: _mode, onCellTap: commands.tapCell),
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
                    child: SidePanel(
                      tab: _panelTab,
                      unread: badge,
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
          DroneList(drones, padding: inset),
          PersonList(padding: inset, onSelected: (_) => setState(() => _tab = HomeTab.map)),
          OverviewPanel(state: state, map: map, padding: inset),
          EventLog(padding: inset),
        ],
      );
    }

    // The OS navigation bar is white: paint the bottom inset in the same
    // color (instead of letting the grey canvas show through as a strip).
    final bottomInset = MediaQuery.paddingOf(context).bottom;
    final bannerPad = emergency || !standby ? AppSpace.xl : pad;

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
                    ? AlarmBar(key: const ValueKey('alarm'), onReset: _confirmReset)
                    : !standby
                        ? const SizedBox(key: ValueKey('fullscreen'), width: double.infinity)
                        : Padding(
                            key: ValueKey('standby-$wide'),
                            padding: EdgeInsets.fromLTRB(pad, AppSpace.md, pad, wide ? 0 : AppSpace.md),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                StandbyHeader(
                                  phase: phaseStyle(state?.phase, coverage: state?.coverage ?? 0, raw: state?.unknownPhase),
                                  status: ref.watch(connectionStatusProvider).value,
                                  onSkipMapping: commands.skipMockMapping,
                                  onReset: _confirmReset,
                                ),
                                // Phone: the KPIs live in the Overzicht tab.
                                if (wide) ...[
                                  const SizedBox(height: AppSpace.md),
                                  const StandbyStats(),
                                  const SizedBox(height: AppSpace.md),
                                ],
                              ],
                            ),
                          ),
              ),
              ConnectionBanner(padding: bannerPad),
              CriticalBanner(padding: bannerPad),
              // Toasts float over the content, just above the bottom bars.
              Expanded(
                child: Stack(
                  children: [
                    Positioned.fill(child: body),
                    const Positioned.fill(child: ToastHost()),
                  ],
                ),
              ),
              AnimatedSize(
                duration: AppMotion.modeSwitch,
                curve: Curves.easeInOutCubic,
                child: standby
                    ? StandbyActionBar(
                        phase: state?.phase,
                        coverage: state?.coverage ?? 0,
                        state: state,
                        enabled: online,
                        onCommand: commands.send,
                      )
                    : emergency
                        ? EmergencyBar(
                            state: state,
                            dronesOpen: _dronesOpen,
                            onToggleDrones: () => setState(() {
                              _dronesOpen = !_dronesOpen;
                              _personsOpen = false;
                            }),
                          )
                        : const SizedBox(width: double.infinity),
              ),
              if (tabs) BottomTabs(selected: tab, unread: badge, onChanged: (t) => setState(() => _tab = t)),
              if (bottomInset > 0) PointerInterceptor(child: Container(height: bottomInset, color: AppColors.surface)),
            ],
          ),
        ),
      ),
    );

    // The red flash floats over everything (and never takes taps).
    return Stack(
      children: [
        scaffold,
        const Positioned.fill(child: CriticalFlash()),
      ],
    );
  }
}

/// Standby in demo fullscreen: only the phase chip, and the safety stop
/// stays within reach.
class _FullscreenOverlay extends StatelessWidget {
  final StateData? state;

  const _FullscreenOverlay({required this.state});

  @override
  Widget build(BuildContext context) {
    final s = state;
    final phase = phaseStyle(s?.phase, coverage: s?.coverage ?? 0, raw: s?.unknownPhase);
    return Row(
      crossAxisAlignment: CrossAxisAlignment.end,
      children: [
        StatusChip(label: phase.label, color: phase.color, icon: phase.icon),
        const Spacer(),
        if (canLandAll(s)) SizedBox(width: 260, child: LandAllButton(state: s)),
      ],
    );
  }
}
