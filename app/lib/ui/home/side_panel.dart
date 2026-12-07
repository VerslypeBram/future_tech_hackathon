import 'package:flutter/material.dart';

import '../../models/models.dart';
import '../widgets/alerts.dart';
import '../widgets/drone_list.dart';
import '../widgets/ds_widgets.dart';
import '../theme/theme.dart';
import 'bottom_tabs.dart';

/// Tablet side panel (§7.1): tabs Drones / Overzicht / Log.
class SidePanel extends StatelessWidget {
  final HomeTab tab;
  final int unread;
  final ValueChanged<HomeTab> onTab;
  final List<Drone> drones;
  final Widget overview;

  const SidePanel({
    super.key,
    required this.tab,
    required this.unread,
    required this.onTab,
    required this.drones,
    required this.overview,
  });

  static const _tabs = [HomeTab.drones, HomeTab.overview, HomeTab.log];

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        DsSegmented<HomeTab>(
          expand: true,
          segments: [
            (HomeTab.drones, 'Drones', null),
            (HomeTab.overview, 'Overzicht', null),
            (HomeTab.log, 'Log', null),
          ],
          selected: tab,
          onChanged: onTab,
          badges: {HomeTab.log: unread},
        ),
        const SizedBox(height: AppSpace.md),
        Expanded(
          child: IndexedStack(
            index: _tabs.indexOf(tab),
            sizing: StackFit.expand,
            children: [DroneList(drones), overview, const EventLog()],
          ),
        ),
      ],
    );
  }
}
