import 'package:flutter/material.dart';
import 'package:pointer_interceptor/pointer_interceptor.dart';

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

  const DsSegmented({super.key, required this.segments, required this.selected, required this.onChanged});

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
        mainAxisSize: MainAxisSize.min,
        children: [
          for (final (value, label, icon) in segments)
            _Segment(
              label: label,
              icon: icon,
              selected: value == selected,
              onTap: () => onChanged(value),
            ),
        ],
      ),
    );
  }
}

class _Segment extends StatelessWidget {
  final String label;
  final IconData? icon;
  final bool selected;
  final VoidCallback onTap;

  const _Segment({required this.label, required this.icon, required this.selected, required this.onTap});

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
              Text(label.toUpperCase(), style: AppText.label.copyWith(color: fg)),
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

/// §6.5 Stat strip: one card split into cells by vertical hairlines.
/// Falls back to a 2-column grid on narrow widths.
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
              if (ri > 0) const Divider(),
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
    return Padding(
      padding: const EdgeInsets.all(AppSpace.lg),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(item.icon, size: 20, color: item.color ?? AppColors.inkSecondary),
          const SizedBox(height: AppSpace.sm),
          Text(item.value, style: AppText.metric.copyWith(color: color), maxLines: 1, overflow: TextOverflow.ellipsis),
          const SizedBox(height: AppSpace.xs),
          Text(item.label, style: AppText.label.copyWith(color: AppColors.inkSecondary), maxLines: 1, overflow: TextOverflow.ellipsis),
          if (item.progress != null) ...[
            const SizedBox(height: AppSpace.sm),
            ClipRRect(
              borderRadius: AppRadius.card,
              child: LinearProgressIndicator(value: item.progress, minHeight: 4),
            ),
          ],
        ],
      ),
    );
  }
}

/// Floating KPI chip on the map (emergency view, §7.2).
class KpiChip extends StatelessWidget {
  final String value;
  final String label;
  final IconData icon;
  final Color color;

  const KpiChip({super.key, required this.value, required this.label, required this.icon, this.color = AppColors.ink});

  @override
  Widget build(BuildContext context) {
    return PointerInterceptor(child: _chip());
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
        ],
      ),
    );
  }
}
