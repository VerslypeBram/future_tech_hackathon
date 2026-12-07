import 'package:flutter/material.dart';
import 'package:pointer_interceptor/pointer_interceptor.dart';

import '../theme/theme.dart';

/// Phone tabs; the tablet side panel uses drones / overview / log.
enum HomeTab { map, drones, persons, overview, log }

/// Phone tab bar: Kaart / Drones / Overzicht / Log (with unread badge).
class BottomTabs extends StatelessWidget {
  final HomeTab selected;
  final int unread;
  final ValueChanged<HomeTab> onChanged;

  const BottomTabs({super.key, required this.selected, required this.unread, required this.onChanged});

  @override
  Widget build(BuildContext context) {
    const items = [
      (HomeTab.map, Icons.map_outlined, 'Kaart'),
      (HomeTab.drones, Icons.flight_outlined, 'Drones'),
      (HomeTab.persons, Icons.person_pin_circle_outlined, 'Personen'),
      (HomeTab.overview, Icons.dashboard_outlined, 'Overzicht'),
      (HomeTab.log, Icons.list_alt, 'Log'),
    ];
    // Over the 3D view (an iframe on web) when the map tab is open.
    return PointerInterceptor(
      child: DecoratedBox(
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
                            isLabelVisible: tab == HomeTab.log && unread > 0,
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
