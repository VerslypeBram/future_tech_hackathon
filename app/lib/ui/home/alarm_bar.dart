import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../models/models.dart';
import '../../state/mission.dart';
import '../../state/providers.dart';
import '../theme/theme.dart';

/// Critical bar (§2.4 / §7.2): alarm state, fire location and mm:ss elapsed
/// since the emergency started ([alarmStartedProvider]).
class AlarmBar extends ConsumerStatefulWidget {
  /// Hidden reset: long-press on the title, or the reset button.
  final VoidCallback onReset;

  const AlarmBar({super.key, required this.onReset});

  @override
  ConsumerState<AlarmBar> createState() => _AlarmBarState();
}

class _AlarmBarState extends ConsumerState<AlarmBar> {
  late final Timer _timer;

  @override
  void initState() {
    super.initState();
    // Only the clock changes between `State`s.
    _timer = Timer.periodic(const Duration(seconds: 1), (_) => setState(() {}));
  }

  @override
  void dispose() {
    _timer.cancel();
    super.dispose();
  }

  static String _mmss(Duration e) =>
      '${e.inMinutes.toString().padLeft(2, '0')}:${(e.inSeconds % 60).toString().padLeft(2, '0')}';

  @override
  Widget build(BuildContext context) {
    final started = ref.watch(alarmStartedProvider);
    final elapsed = started == null ? Duration.zero : DateTime.now().difference(started);
    final room = ref.watch(fireRoomProvider);
    final landing = ref.watch(stateProvider.select((s) => s.value?.phase == Phase.landingAll));
    final what = landing ? 'ALLES LANDEN' : room != null ? 'BRAND ${room.toUpperCase()}' : 'BRAND GEMELD';
    final live = ref.watch(liveDroneCountProvider);
    return Container(
      color: AppColors.critical,
      constraints: const BoxConstraints(minHeight: 56),
      padding: const EdgeInsets.symmetric(horizontal: AppSpace.xl, vertical: AppSpace.sm),
      child: Row(
        children: [
          const Icon(Icons.local_fire_department, color: Colors.white),
          const SizedBox(width: AppSpace.md),
          Expanded(
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onLongPress: widget.onReset, // hidden reset
              child: Text(
                'ALARM · $what · ${_mmss(elapsed)}',
                style: AppText.title.copyWith(
                  color: Colors.white,
                  fontFeatures: const [FontFeature.tabularFigures()],
                ),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
            ),
          ),
          const SizedBox(width: AppSpace.md),
          Container(width: 8, height: 8, decoration: const BoxDecoration(color: Colors.white, shape: BoxShape.circle)),
          const SizedBox(width: AppSpace.sm),
          Text('$live drones live', style: AppText.label.copyWith(color: Colors.white)),
          const SizedBox(width: AppSpace.sm),
          IconButton(
            icon: const Icon(Icons.restart_alt, color: Colors.white),
            tooltip: 'Scenario resetten',
            onPressed: widget.onReset,
          ),
        ],
      ),
    );
  }
}
