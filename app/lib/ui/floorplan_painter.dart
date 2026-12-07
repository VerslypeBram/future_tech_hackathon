import 'dart:math';

import 'package:flutter/material.dart';

import '../models/models.dart';
import 'theme/tokens.dart';

/// Interpolated drone pose used for drawing.
class DronePose {
  final String id;
  final double x, y, yaw; // meters, degrees
  final Color led;
  final bool linkOk;

  const DronePose(this.id, this.x, this.y, this.yaw, this.led, this.linkOk);
}

/// Top-down floorplan (2D fallback of the 3D view), map layer colors from
/// the design system §2.3. World x → right, world y → up (as seen from
/// above, matching the 3D view). Only cells in `knownCells` are drawn, plus
/// only *discovered* hazards and persons.
class FloorplanPainter extends CustomPainter {
  final MapData map;
  final StateData? state;
  final List<DronePose> drones;
  final bool emergency;

  FloorplanPainter({required this.map, required this.state, required this.drones, this.emergency = false});

  static const _cellColors = {
    CellType.floor: AppColors.surface,
    CellType.wall: AppColors.lineStrong,
    CellType.door: AppColors.surface,
    CellType.window: Color(0xFFBFD6F2),
    CellType.exit: AppColors.success,
  };
  static const _personColors = {
    'TRAPPED': AppColors.critical,
    'ESCORTED': AppColors.primary,
    'SAFE': AppColors.success,
  };

  @override
  void paint(Canvas canvas, Size size) {
    canvas.drawRect(Offset.zero & size, Paint()..color = emergency ? AppColors.canvasEmergency : AppColors.canvas);
    if (map.width == 0 || map.height == 0) return;

    const pad = 24.0;
    final worldW = map.width * map.cellSize;
    final worldH = map.height * map.cellSize;
    final scale = min((size.width - pad * 2) / worldW, (size.height - pad * 2 - 56) / worldH);
    if (scale <= 0) return;
    final dx = (size.width - worldW * scale) / 2;
    final dy = 56 + (size.height - 56 - worldH * scale) / 2;

    canvas.save();
    canvas.translate(dx, dy + worldH * scale);
    // World y points up (same as the 3D view / contract axes), so flip.
    canvas.scale(scale, -scale);

    final cs = map.cellSize;
    final known = state?.knownCells ?? const <int>{};

    // Unscanned area: canvas with a 40 % hatch (§2.3).
    final hatch = Paint()
      ..color = AppColors.lineStrong.withValues(alpha: 0.4)
      ..strokeWidth = 1 / scale;
    canvas.save();
    canvas.clipRect(Rect.fromLTWH(0, 0, worldW, worldH));
    for (var t = -worldH; t < worldW; t += 0.4) {
      canvas.drawLine(Offset(t, 0), Offset(t + worldH, worldH), hatch);
    }
    canvas.restore();

    final paints = {for (final e in _cellColors.entries) e.key: Paint()..color = e.value};
    for (final idx in known) {
      if (idx < 0 || idx >= map.cells.length) continue;
      final v = map.cells[idx];
      final p = paints[v];
      if (p == null) continue;
      final cx = idx % map.width, cy = idx ~/ map.width;
      // Slight overlap avoids hairline gaps between cells.
      final r = Rect.fromLTWH(cx * cs, cy * cs, cs + 0.01, cs + 0.01);
      canvas.drawRect(r, p);
    }

    final s = state;
    if (s != null) {
      for (final h in s.hazards.where((h) => h.discovered)) {
        final c = Offset((h.cell[0] + 0.5) * cs, (h.cell[1] + 0.5) * cs);
        final r = cs * (1.2 + 1.6 * h.intensity);
        final (inner, outer) = switch (h.type) {
          'fire' => (AppColors.critical, AppColors.fireOuter),
          'smoke' => (AppColors.smoke, AppColors.smoke),
          _ => (AppColors.warning, AppColors.warning),
        };
        final alpha = h.type == 'smoke' ? 0.35 : 0.8;
        canvas.drawCircle(
          c,
          r,
          Paint()
            ..shader = RadialGradient(colors: [
              inner.withValues(alpha: alpha),
              outer.withValues(alpha: alpha * 0.6),
              outer.withValues(alpha: 0),
            ], stops: const [0, 0.55, 1])
                .createShader(Rect.fromCircle(center: c, radius: r)),
        );
      }
      for (final p in s.persons.where((p) => p.discovered)) {
        final color = _personColors[p.status] ?? AppColors.critical;
        canvas.drawCircle(Offset(p.x, p.y), 0.42, Paint()..color = Colors.white);
        canvas.drawCircle(Offset(p.x, p.y), 0.34, Paint()..color = color);
      }
    }

    for (final d in drones) {
      _drawDrone(canvas, d);
    }

    canvas.restore();

    // Room labels (§6.10: label style on a white 80 % pill), unflipped text.
    Offset toScreen(double x, double y) => Offset(dx + x * scale, dy + (worldH - y) * scale);
    for (final r in map.rooms) {
      if (r.cells.isEmpty || !r.cells.any((c) => known.contains(c[1] * map.width + c[0]))) continue;
      var sx = 0.0, sy = 0.0;
      for (final c in r.cells) {
        sx += c[0];
        sy += c[1];
      }
      final center = toScreen((sx / r.cells.length + 0.5) * cs, (sy / r.cells.length + 0.5) * cs);
      _label(canvas, r.name, center);
    }
  }

  void _label(Canvas canvas, String text, Offset center) {
    final tp = TextPainter(
      text: TextSpan(text: text, style: AppText.label.copyWith(color: AppColors.ink)),
      textDirection: TextDirection.ltr,
    )..layout();
    final box = Rect.fromCenter(center: center, width: tp.width + 16, height: tp.height + 8);
    canvas.drawRRect(
      RRect.fromRectAndRadius(box, const Radius.circular(2)),
      Paint()..color = Colors.white.withValues(alpha: 0.8),
    );
    tp.paint(canvas, box.topLeft + const Offset(8, 4));
  }

  /// §6.10: 16 px primary square, 2 px white outline, heading tick.
  void _drawDrone(Canvas canvas, DronePose d) {
    const half = 0.28;
    canvas.save();
    canvas.translate(d.x, d.y);
    canvas.rotate(d.yaw * pi / 180);
    final sq = Rect.fromCenter(center: Offset.zero, width: half * 2, height: half * 2);
    canvas.drawRect(sq.inflate(0.08), Paint()..color = Colors.white);
    canvas.drawRect(sq, Paint()..color = d.linkOk ? AppColors.primary : AppColors.inkTertiary);
    canvas.drawRect(Rect.fromLTWH(half, -0.05, 0.3, 0.1), Paint()..color = AppColors.ink);
    canvas.restore();
  }

  @override
  bool shouldRepaint(FloorplanPainter old) =>
      old.map != map || old.state != state || old.drones != drones || old.emergency != emergency;
}

Color parseHexColor(String hex) {
  final h = hex.replaceFirst('#', '');
  final v = int.tryParse(h.length == 6 ? 'FF$h' : h, radix: 16);
  return v == null ? Colors.black : Color(v);
}
