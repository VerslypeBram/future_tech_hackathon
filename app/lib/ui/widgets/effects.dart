import 'dart:math';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:pointer_interceptor/pointer_interceptor.dart';

import '../../state/alert_effects.dart';
import '../../state/persons.dart';
import '../../state/selection.dart';
import '../theme/theme.dart';
import 'alerts.dart';

/// Red frame that pulses 3 times over the whole screen for every new
/// critical alert (static for 1.2 s with "reduce motion"). Never blocks taps.
class CriticalFlash extends ConsumerStatefulWidget {
  const CriticalFlash({super.key});

  @override
  ConsumerState<CriticalFlash> createState() => _CriticalFlashState();
}

class _CriticalFlashState extends ConsumerState<CriticalFlash> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 1800));

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    ref.listen(criticalFlashProvider, (_, _) {
      if (MediaQuery.disableAnimationsOf(context)) {
        _c.duration = const Duration(milliseconds: 1200);
      } else {
        _c.duration = const Duration(milliseconds: 1800);
      }
      _c.forward(from: 0);
    });
    final reduce = MediaQuery.disableAnimationsOf(context);
    return IgnorePointer(
      child: ExcludeSemantics(
        child: AnimatedBuilder(
          animation: _c,
          builder: (context, _) {
            if (_c.isDismissed) return const SizedBox.shrink();
            final t = _c.value;
            // 3 pulses, fading out.
            final a = reduce ? 1 - t : (0.5 - 0.5 * cos(t * 3 * 2 * pi)) * (1 - t);
            return DecoratedBox(
              decoration: BoxDecoration(
                border: Border.all(color: AppColors.critical.withValues(alpha: a.clamp(0.0, 1.0)), width: 14),
                color: AppColors.critical.withValues(alpha: (a * 0.12).clamp(0.0, 1.0)),
              ),
              child: const SizedBox.expand(),
            );
          },
        ),
      ),
    );
  }
}

/// Info / warning toasts at the bottom right of the area it is placed in;
/// tap to dismiss. The home screen puts it over the content, so the toasts
/// sit just above the action, emergency or tab bar (never over them).
class ToastHost extends ConsumerWidget {
  const ToastHost({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final toasts = ref.watch(toastsProvider);
    if (toasts.isEmpty) return const SizedBox.shrink();
    return Align(
      alignment: Alignment.bottomRight,
      child: Padding(
        padding: const EdgeInsets.only(bottom: AppSpace.lg, right: AppSpace.lg, left: AppSpace.lg),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 360),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              for (final t in toasts)
                Padding(
                  key: ValueKey(t.id),
                  padding: const EdgeInsets.only(bottom: AppSpace.sm),
                  child: _ToastCard(t),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _ToastCard extends ConsumerWidget {
  final Toast toast;

  const _ToastCard(this.toast);

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final a = toast.alert;
    final (color, icon, level) = alertLevelStyle(a.level);
    return PointerInterceptor(
      child: Semantics(
        liveRegion: true,
        button: true,
        label: '$level: ${a.text}',
        child: Material(
          color: AppColors.surface,
          borderRadius: AppRadius.card,
          elevation: 3,
          child: InkWell(
            borderRadius: AppRadius.card,
            onTap: () {
              ref.read(toastsProvider.notifier).dismiss(toast.id);
              // A toast about a person ("Persoon gevonden…") shows them on the map.
              final id = a.targetId;
              if (id != null && ref.read(personListProvider).any((e) => e.person.id == id)) {
                ref.read(selectedTargetProvider.notifier).toggle(id);
              }
            },
            child: Container(
              decoration: BoxDecoration(border: Border(left: BorderSide(color: color, width: 4))),
              padding: const EdgeInsets.symmetric(horizontal: AppSpace.md, vertical: AppSpace.sm),
              child: Row(
                children: [
                  Icon(icon, color: color, size: 20),
                  const SizedBox(width: AppSpace.md),
                  Expanded(child: Text(a.text, style: AppText.bodyStrong, maxLines: 2, overflow: TextOverflow.ellipsis)),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
