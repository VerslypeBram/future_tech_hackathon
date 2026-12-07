import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../data/mock_source.dart';
import '../../state/connection.dart';
import '../../state/providers.dart';
import '../theme/theme.dart';

/// "Verbinding verloren — data verouderd (x s)": shown while no `State`
/// arrives (or the connection is down). The map stays visible; the drone
/// dots fade and commands are disabled.
class ConnectionBanner extends ConsumerWidget {
  final double padding;

  const ConnectionBanner({super.key, this.padding = AppSpace.xl});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final outdated = ref.watch(dataOutdatedProvider);
    final age = ref.watch(freshnessProvider).ageSeconds;
    final src = ref.watch(dataSourceProvider);
    return AnimatedSize(
      duration: AppMotion.card,
      curve: Curves.easeOutCubic,
      alignment: Alignment.topCenter,
      child: !outdated
          ? const SizedBox(width: double.infinity)
          : Semantics(
              liveRegion: true,
              child: Container(
                decoration: const BoxDecoration(
                  color: AppColors.criticalSoft,
                  border: Border(
                    left: BorderSide(color: AppColors.critical, width: 4),
                    bottom: BorderSide(color: AppColors.surface),
                  ),
                ),
                padding: EdgeInsets.fromLTRB(padding - 4, AppSpace.xs, padding, AppSpace.xs),
                child: Row(
                  children: [
                    const Icon(Icons.wifi_off, color: AppColors.critical),
                    const SizedBox(width: AppSpace.sm),
                    Expanded(
                      child: Text(
                        'Verbinding verloren — data verouderd ($age s)',
                        key: const ValueKey('stale-banner-text'),
                        style: AppText.label.copyWith(color: AppColors.ink),
                      ),
                    ),
                    if (src is! MockDataSource)
                      TextButton(
                        style: TextButton.styleFrom(foregroundColor: AppColors.critical, textStyle: AppText.label),
                        onPressed: src.retryNow,
                        child: const Text('Nu opnieuw'),
                      ),
                  ],
                ),
              ),
            ),
    );
  }
}
