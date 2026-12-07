import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:pointer_interceptor/pointer_interceptor.dart';

import '../labels.dart';
import '../theme/theme.dart';

/// §6.4 Status chip: small square in the status color + label in that color.
class StatusChip extends StatelessWidget {
  final String label;
  final Color color;
  final IconData? icon;

  const StatusChip({super.key, required this.label, required this.color, this.icon});

  @override
  Widget build(BuildContext context) {
    return Container(
      height: 32,
      padding: const EdgeInsets.symmetric(horizontal: AppSpace.md),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: AppRadius.card,
        border: Border.all(color: AppColors.line),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (icon != null)
            Icon(icon, size: 16, color: color)
          else
            Container(width: 8, height: 8, decoration: BoxDecoration(color: color, shape: BoxShape.circle)),
          const SizedBox(width: AppSpace.sm),
          Text(label, style: AppText.label.copyWith(color: color)),
        ],
      ),
    );
  }
}

/// §6.2 Segmented control: equal rectangles on `surfaceMuted`; the selected
/// one is `ink` with a white UPPERCASE label.
class DsSegmented<T> extends StatelessWidget {
  final List<(T, String, IconData?)> segments;
  final T selected;
  final ValueChanged<T> onChanged;

  /// Fill the available width with equal segments (labels may ellipsize).
  final bool expand;

  /// Count shown as a small pill after a segment's label (e.g. unread log
  /// entries). Segments without an entry, or with 0, show none.
  final Map<T, int> badges;

  const DsSegmented({
    super.key,
    required this.segments,
    required this.selected,
    required this.onChanged,
    this.expand = false,
    this.badges = const {},
  });

  @override
  Widget build(BuildContext context) {
    // Often floats over the 3D view (an iframe on web): keep it tappable.
    return PointerInterceptor(child: _bar());
  }

  Widget _bar() {
    return Container(
      decoration: const BoxDecoration(color: AppColors.surfaceMuted, borderRadius: AppRadius.card),
      padding: const EdgeInsets.all(2),
      child: Row(
        mainAxisSize: expand ? MainAxisSize.max : MainAxisSize.min,
        children: [
          for (final (value, label, icon) in segments)
            if (expand)
              Expanded(
                child: _Segment(label: label, icon: icon, badge: badges[value] ?? 0, selected: value == selected, onTap: () => onChanged(value)),
              )
            else
              _Segment(label: label, icon: icon, badge: badges[value] ?? 0, selected: value == selected, onTap: () => onChanged(value)),
        ],
      ),
    );
  }
}

class _Segment extends StatelessWidget {
  final String label;
  final IconData? icon;
  final int badge;
  final bool selected;
  final VoidCallback onTap;

  const _Segment({required this.label, required this.icon, required this.badge, required this.selected, required this.onTap});

  @override
  Widget build(BuildContext context) {
    final fg = selected ? Colors.white : AppColors.inkSecondary;
    return Semantics(
      button: true,
      selected: selected,
      child: InkWell(
        onTap: onTap,
        borderRadius: AppRadius.card,
        child: AnimatedContainer(
          duration: AppMotion.micro,
          curve: Curves.easeOut,
          constraints: const BoxConstraints(minHeight: 44, minWidth: 56),
          padding: const EdgeInsets.symmetric(horizontal: AppSpace.md),
          decoration: BoxDecoration(color: selected ? AppColors.ink : Colors.transparent, borderRadius: AppRadius.card),
          alignment: Alignment.center,
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (icon != null) ...[Icon(icon, size: 16, color: fg), const SizedBox(width: AppSpace.xs)],
              Flexible(
                child: Text(label.toUpperCase(), style: AppText.label.copyWith(color: fg), maxLines: 1, overflow: TextOverflow.ellipsis),
              ),
              if (badge > 0) ...[
                const SizedBox(width: AppSpace.xs),
                Container(
                  constraints: const BoxConstraints(minWidth: 20, minHeight: 20),
                  padding: const EdgeInsets.symmetric(horizontal: 6),
                  decoration: const BoxDecoration(color: AppColors.primary, borderRadius: BorderRadius.all(Radius.circular(10))),
                  alignment: Alignment.center,
                  child: Text('$badge', style: AppText.label.copyWith(color: Colors.white, fontSize: 12, height: 1)),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

/// §5 Icon tile: 48×48 square, `surfaceMuted` fill, `ink` icon.
class IconTile extends StatelessWidget {
  final IconData icon;
  final String tooltip;
  final VoidCallback? onPressed;

  const IconTile({super.key, required this.icon, required this.tooltip, this.onPressed});

  @override
  Widget build(BuildContext context) => IconButton(icon: Icon(icon), tooltip: tooltip, onPressed: onPressed);
}

/// One cell of a stat strip (§6.5).
class StatItem {
  final IconData icon;
  final String value;
  final String label;
  final Color? color;

  /// 0..1 → thin primary progress bar under the value (e.g. while mapping).
  final double? progress;

  const StatItem({required this.icon, required this.value, required this.label, this.color, this.progress});
}

/// §6.5 Stat strip, compact: one card split into cells by vertical hairlines,
/// each cell one line (icon · value · label). 2 columns on narrow widths.
class StatStrip extends StatelessWidget {
  final List<StatItem> items;

  const StatStrip({super.key, required this.items});

  @override
  Widget build(BuildContext context) {
    return Card(
      child: LayoutBuilder(builder: (context, c) {
        final perRow = c.maxWidth < 560 ? 2 : items.length;
        final rows = <List<StatItem>>[
          for (var i = 0; i < items.length; i += perRow) items.sublist(i, (i + perRow).clamp(0, items.length)),
        ];
        return Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            for (final (ri, row) in rows.indexed) ...[
              if (ri > 0) const Divider(height: 1),
              IntrinsicHeight(
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    for (final (i, item) in row.indexed) ...[
                      if (i > 0) const VerticalDivider(width: 1, color: AppColors.line),
                      Expanded(child: _StatCell(item)),
                    ],
                  ],
                ),
              ),
            ],
          ],
        );
      }),
    );
  }
}

class _StatCell extends StatelessWidget {
  final StatItem item;

  const _StatCell(this.item);

  @override
  Widget build(BuildContext context) {
    final color = item.color ?? AppColors.ink;
    return Column(
      mainAxisSize: MainAxisSize.min,
      mainAxisAlignment: MainAxisAlignment.center,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: AppSpace.md, vertical: AppSpace.md),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.center,
            children: [
              Icon(item.icon, size: 18, color: item.color ?? AppColors.inkSecondary),
              const SizedBox(width: AppSpace.sm),
              Text(item.value, style: AppText.metric.copyWith(color: color), maxLines: 1),
              const SizedBox(width: AppSpace.sm),
              Flexible(
                child: Text(
                  item.label,
                  style: AppText.label.copyWith(color: AppColors.inkSecondary),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
            ],
          ),
        ),
        if (item.progress != null) LinearProgressIndicator(value: item.progress, minHeight: 3),
      ],
    );
  }
}

/// Floating KPI chip on the map (emergency view, §7.2).
class KpiChip extends StatelessWidget {
  final String value;
  final String label;
  final IconData icon;
  final Color color;

  /// Makes the chip a button (the "Vast" chip opens the person list).
  final VoidCallback? onTap;

  /// Shown as pressed / open (e.g. its panel is open).
  final bool active;

  const KpiChip({
    super.key,
    required this.value,
    required this.label,
    required this.icon,
    this.color = AppColors.ink,
    this.onTap,
    this.active = false,
  });

  @override
  Widget build(BuildContext context) {
    final chip = _chip();
    return PointerInterceptor(
      child: onTap == null
          ? chip
          : Semantics(
              button: true,
              selected: active,
              child: GestureDetector(behavior: HitTestBehavior.opaque, onTap: onTap, child: chip),
            ),
    );
  }

  Widget _chip() {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: AppSpace.lg, vertical: AppSpace.sm),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: AppRadius.card,
        border: Border(top: BorderSide(color: color, width: 2)),
        boxShadow: AppShadow.overlay,
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 20, color: color),
          const SizedBox(width: AppSpace.sm),
          Text(value, style: AppText.metric.copyWith(color: color)),
          const SizedBox(width: AppSpace.sm),
          Text(label, style: AppText.label.copyWith(color: AppColors.inkSecondary)),
          if (onTap != null) ...[
            const SizedBox(width: AppSpace.xs),
            Icon(active ? Icons.expand_more : Icons.expand_less, size: 18, color: AppColors.inkTertiary),
          ],
        ],
      ),
    );
  }
}

/// Phase banner in the standby header (issue #18): 4 px left border in the
/// phase color, icon, hint line (overline) and the phase as a title that
/// wraps to 2 lines instead of being cut off on narrow screens.
class PhaseBanner extends StatelessWidget {
  final StatusStyle style;

  const PhaseBanner(this.style, {super.key});

  @override
  Widget build(BuildContext context) {
    return Semantics(
      container: true,
      label: 'Fase: ${style.label}. ${style.hint}',
      excludeSemantics: true,
      child: AnimatedContainer(
        duration: AppMotion.card,
        curve: Curves.easeOutCubic,
        padding: const EdgeInsets.only(left: AppSpace.md),
        decoration: BoxDecoration(border: Border(left: BorderSide(color: style.color, width: 4))),
        child: Row(
          children: [
            Icon(style.icon, color: style.color, size: 24),
            const SizedBox(width: AppSpace.sm),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    style.hint.toUpperCase(),
                    style: AppText.overline.copyWith(fontFeatures: const [FontFeature.tabularFigures()]),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                  Text(
                    style.label,
                    style: AppText.title.copyWith(fontWeight: FontWeight.w600, fontVariations: const [FontVariation.weight(600)]),
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// §6.8 Battery bar: 10 segments + percentage. `warning` below 30 %,
/// `critical` below 15 %, with an alert icon (never color only).
class BatteryBar extends StatelessWidget {
  final double level; // 0..1

  const BatteryBar(this.level, {super.key});

  static Color colorFor(double level) => level < 0.15
      ? AppColors.critical
      : level < 0.30
          ? AppColors.warning
          : AppColors.ink;

  @override
  Widget build(BuildContext context) {
    final l = level.clamp(0.0, 1.0);
    final pct = (l * 100).round();
    final color = colorFor(l);
    final filled = (l * 10).ceil();
    return Semantics(
      label: 'Batterij $pct procent',
      excludeSemantics: true,
      child: Row(
        children: [
          Icon(l < 0.30 ? Icons.battery_alert : Icons.battery_std, size: 18, color: color),
          const SizedBox(width: AppSpace.sm),
          Expanded(
            child: Row(
              children: [
                for (var i = 0; i < 10; i++) ...[
                  if (i > 0) const SizedBox(width: 2),
                  Expanded(
                    child: Container(height: 8, color: i < filled ? color : AppColors.surfaceMuted),
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(width: AppSpace.sm),
          Text('$pct %', style: AppText.bodyStrong.copyWith(color: color, fontFeatures: const [FontFeature.tabularFigures()])),
        ],
      ),
    );
  }
}

/// §6.6 Critical button: press and hold [hold] to confirm, with a visible
/// progress fill. For irreversible actions (*Alarm starten*, *Alles landen*).
class HoldButton extends StatefulWidget {
  final String label;
  final IconData icon;

  /// null = disabled.
  final VoidCallback? onConfirmed;
  final bool busy;
  final Duration hold;

  /// 48 high with the hint on the same line, instead of 64 high.
  final bool compact;

  /// Compact only: show the "HOUD 1 S" hint (leave out when narrow).
  final bool showHint;

  const HoldButton({
    super.key,
    required this.label,
    required this.icon,
    required this.onConfirmed,
    this.busy = false,
    this.hold = const Duration(seconds: 1),
    this.compact = false,
    this.showHint = true,
  });

  @override
  State<HoldButton> createState() => _HoldButtonState();
}

class _HoldButtonState extends State<HoldButton> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: widget.hold)
    ..addStatusListener((s) {
      if (s == AnimationStatus.completed) {
        HapticFeedback.heavyImpact();
        _c.value = 0;
        widget.onConfirmed?.call();
      }
    });

  bool get _enabled => widget.onConfirmed != null && !widget.busy;

  void _cancel() {
    if (_c.isAnimating) _c.reverse();
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    const fg = Colors.white;
    return Semantics(
      button: true,
      enabled: _enabled,
      label: '${widget.label}, ingedrukt houden',
      onLongPress: _enabled ? widget.onConfirmed : null,
      excludeSemantics: true,
      child: Listener(
        onPointerDown: _enabled ? (_) => _c.forward() : null,
        onPointerUp: (_) => _cancel(),
        onPointerCancel: (_) => _cancel(),
        child: AnimatedOpacity(
          duration: AppMotion.micro,
          opacity: _enabled || widget.busy ? 1 : 0.45,
          child: Container(
            constraints: BoxConstraints(minHeight: widget.compact ? 48 : 64, minWidth: 160),
            decoration: BoxDecoration(
              color: AppColors.critical,
              borderRadius: AppRadius.card,
              border: Border.all(color: fg, width: 2),
            ),
            clipBehavior: Clip.antiAlias,
            child: Stack(
              alignment: Alignment.center,
              children: [
                Positioned.fill(
                  child: AnimatedBuilder(
                    animation: _c,
                    builder: (_, _) => FractionallySizedBox(
                      alignment: Alignment.centerLeft,
                      widthFactor: _c.value,
                      child: const ColoredBox(color: AppColors.criticalPressed),
                    ),
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: AppSpace.lg, vertical: AppSpace.sm),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      if (widget.busy)
                        const SizedBox.square(dimension: 20, child: CircularProgressIndicator(strokeWidth: 2, color: fg))
                      else
                        Icon(widget.icon, color: fg),
                      const SizedBox(width: AppSpace.sm),
                      if (widget.compact) ...[
                        Flexible(
                          child: Text(widget.label, style: AppText.bodyStrong.copyWith(color: fg), maxLines: 1, overflow: TextOverflow.ellipsis),
                        ),
                        // The hint only when it fits entirely.
                        if (widget.showHint) ...[
                          const SizedBox(width: AppSpace.sm),
                          Text('HOUD 1 S', style: AppText.overline.copyWith(color: fg), maxLines: 1),
                        ],
                      ] else
                        Flexible(
                          child: Column(
                            mainAxisSize: MainAxisSize.min,
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(widget.label, style: AppText.bodyStrong.copyWith(color: fg), maxLines: 1, overflow: TextOverflow.ellipsis),
                              Text('1 S VASTHOUDEN', style: AppText.overline.copyWith(color: fg), maxLines: 1, overflow: TextOverflow.ellipsis),
                            ],
                          ),
                        ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
