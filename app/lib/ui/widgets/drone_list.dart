import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../models/models.dart';
import '../../state/connection.dart';
import '../../state/providers.dart';
import '../labels.dart';
import '../theme/theme.dart';
import 'drone_card.dart';
import 'jury_controls.dart';

/// The drone cards (side panel, phone tab and the emergency overlay).
class DroneList extends ConsumerWidget {
  final List<Drone> drones;
  final EdgeInsets padding;

  const DroneList(this.drones, {super.key, this.padding = EdgeInsets.zero});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final map = ref.watch(mapProvider).value;
    final online = ref.watch(commandsEnabledProvider);
    if (drones.isEmpty) {
      return Padding(padding: padding, child: Text('Geen drones', style: AppText.body));
    }
    return ListView.separated(
      padding: padding,
      itemCount: drones.length,
      separatorBuilder: (_, _) => const SizedBox(height: AppSpace.md),
      itemBuilder: (_, i) => DroneCard(
        drone: drones[i],
        trailing: CutLinkMenu(drones[i], enabled: online),
        roomName: map != null && drones[i].mode == DroneMode.guidingFirefighters ? doorRoomName(drones[i], map) : null,
      ),
    );
  }
}
