import 'dart:math';

import 'package:flutter/material.dart';

import '../models/models.dart';
import '../state/persons.dart';
import 'theme/tokens.dart';

/// Interpolated drone pose used for drawing.
class DronePose {
  final String id;
  final double x, y, yaw; // meters, degrees
  final Color led;
  final bool linkOk;
  final DroneMode mode; // crashed and lost get their own look

  const DronePose(this.id, this.x, this.y, this.yaw, this.led, this.linkOk, [this.mode = DroneMode.unknown]);
}

/// Where the map sits in a canvas of a given size: the painter draws with it
/// and taps are turned back into cells with it. Top 56 px stay free for the
/// toolbar.
class FloorplanLayout {
  static const pad = 24.0;
  static const top = 56.0;

  final MapData map;
  final double scale, dx, dy; // px per meter, left / top offset of the map
  final double worldW, worldH; // meters

  FloorplanLayout._(this.map, this.scale, this.dx, this.dy, this.worldW, this.worldH);

  /// Null when the map is empty or the canvas too small.
  static FloorplanLayout? of(MapData map, Size size) {
    if (map.width == 0 || map.height == 0) return null;
    final worldW = map.width * map.cellSize;
    final worldH = map.height * map.cellSize;
    final scale = min((size.width - pad * 2) / worldW, (size.height - pad * 2 - top) / worldH);
    if (scale <= 0) return null;
    return FloorplanLayout._(map, scale, (size.width - worldW * scale) / 2, top + (size.height - top - worldH * scale) / 2, worldW, worldH);
  }

  /// World meters (y up) → canvas pixels.
  Offset toScreen(double x, double y) => Offset(dx + x * scale, dy + (worldH - y) * scale);

  /// Canvas pixels → grid cell `[cx, cy]`, or null outside the map.
  List<int>? cellAt(Offset p) {
    final x = (p.dx - dx) / scale, y = worldH - (p.dy - dy) / scale;
    final cx = (x / map.cellSize).floor(), cy = (y / map.cellSize).floor();
    if (x < 0 || y < 0 || cx >= map.width || cy >= map.height) return null;
    return [cx, cy];
  }
}

/// Expanding red rings that confirm a tap-to-ignite: [t] runs 0..1.
class IgniteRipple {
  final List<int> cell;
  final double t;

  const IgniteRipple(this.cell, this.t);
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

  /// Person id highlighted from the priority list (pulsing ring + label).
  final String? selectedId;

  /// Drone whose route just changed: drawn thicker.
  final String? flashDroneId;

  /// 0..1 loop (1 s): dash movement of escort routes and the selection pulse.
  /// Null = reduced motion (solid lines, static ring).
  final double? phase;

  /// Tap-to-ignite confirmation, drawn while it animates.
  final IgniteRipple? ripple;

  /// Reduced motion: one static ring instead of two growing ones.
  final bool reduceMotion;

  /// 1 normally; lower while the data is out of date (drone dots fade, the
  /// map stays).
  final double droneOpacity;

  FloorplanPainter({
    required this.map,
    required this.state,
    required this.drones,
    this.emergency = false,
    this.selectedId,
    this.flashDroneId,
    this.phase,
    this.ripple,
    this.reduceMotion = false,
    this.droneOpacity = 1,
  });

  /// Escort = blue (`info`), firefighter = orange (`primary`) (§2.3).
  static const routeColors = {
    RouteKind.escort: AppColors.info,
    RouteKind.firefighter: AppColors.primary,
  };

  static const _cellColors = {
    CellType.floor: AppColors.surface,
    CellType.wall: AppColors.lineStrong,
    CellType.door: AppColors.surface,
    CellType.window: Color(0xFFBFD6F2),
    CellType.exit: AppColors.success,
  };
  static const _personColors = {
    PersonStatus.trapped: AppColors.critical,
    PersonStatus.unresponsive: AppColors.criticalPressed,
    PersonStatus.escorted: AppColors.primary,
    PersonStatus.safe: AppColors.success,
  };

  @override
  void paint(Canvas canvas, Size size) {
    canvas.drawRect(Offset.zero & size, Paint()..color = emergency ? AppColors.canvasEmergency : AppColors.canvas);
    if (map.width == 0 || map.height == 0) return;

    final layout = FloorplanLayout.of(map, size);
    if (layout == null) return;
    final (scale, dx, dy, worldW, worldH) = (layout.scale, layout.dx, layout.dy, layout.worldW, layout.worldH);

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
          HazardType.fire => (AppColors.critical, AppColors.fireOuter),
          HazardType.smoke => (AppColors.smoke, AppColors.smoke),
          HazardType.heat || HazardType.gas || HazardType.unknown => (AppColors.warning, AppColors.warning),
        };
        final alpha = h.type == HazardType.smoke ? 0.35 : 0.8;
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
      for (final r in s.routes) {
        _drawRoute(canvas, r, scale);
      }
      for (final p in s.persons.where((p) => p.discovered)) {
        final color = _personColors[p.status] ?? AppColors.critical;
        canvas.drawCircle(Offset(p.x, p.y), 0.42, Paint()..color = Colors.white);
        canvas.drawCircle(Offset(p.x, p.y), 0.34, Paint()..color = color);
        if (p.status == PersonStatus.unresponsive) {
          // Extra ring + cross: unresponsive must not read as plain "trapped".
          canvas.drawCircle(
              Offset(p.x, p.y),
              0.58,
              Paint()
                ..color = AppColors.criticalPressed
                ..style = PaintingStyle.stroke
                ..strokeWidth = 0.1);
          final cross = Paint()
            ..color = Colors.white
            ..strokeWidth = 0.07
            ..strokeCap = StrokeCap.round;
          canvas.drawLine(Offset(p.x - 0.14, p.y - 0.14), Offset(p.x + 0.14, p.y + 0.14), cross);
          canvas.drawLine(Offset(p.x - 0.14, p.y + 0.14), Offset(p.x + 0.14, p.y - 0.14), cross);
        }
      }
    }

    if (droneOpacity < 1) canvas.saveLayer(null, Paint()..color = Color.fromRGBO(0, 0, 0, droneOpacity));
    for (final d in drones) {
      _drawDrone(canvas, d);
    }
    if (droneOpacity < 1) canvas.restore();

    final sel = s?.persons.where((p) => p.discovered && p.id == selectedId).firstOrNull;
    if (sel != null) {
      final pulse = phase == null ? 0.0 : 0.5 + 0.5 * sin(phase! * 2 * pi);
      canvas.drawCircle(Offset(sel.x, sel.y), 0.75 + 0.12 * pulse,
          Paint()..color = Colors.white..style = PaintingStyle.stroke..strokeWidth = 5 / scale);
      canvas.drawCircle(Offset(sel.x, sel.y), 0.75 + 0.12 * pulse,
          Paint()..color = AppColors.ink..style = PaintingStyle.stroke..strokeWidth = 2.5 / scale);
    }

    final rp = ripple;
    if (rp != null) {
      final c = Offset((rp.cell[0] + 0.5) * cs, (rp.cell[1] + 0.5) * cs);
      for (final delay in reduceMotion ? const [0.0] : const [0.0, 0.25]) {
        final t = ((rp.t - delay) / (1 - delay)).clamp(0.0, 1.0);
        if (t <= 0 || t >= 1) continue;
        canvas.drawCircle(
          c,
          reduceMotion ? cs * 3 : cs * (1 + 5 * t),
          Paint()
            ..color = AppColors.critical.withValues(alpha: 1 - t)
            ..style = PaintingStyle.stroke
            ..strokeWidth = 3 / scale,
        );
      }
    }

    canvas.restore();

    // Room labels (§6.10: label style on a white 80 % pill), unflipped text.
    final toScreen = layout.toScreen;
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

    // Person priority badges (§6.10) and the selection callout, unflipped.
    for (final p in s?.persons.where((p) => p.discovered) ?? const <Person>[]) {
      final at = toScreen(p.x, p.y);
      if (p.priority > 0) _badge(canvas, '${p.priority}', at + const Offset(11, -11));
      if (p.id == selectedId) {
        _label(canvas, 'Prio ${p.priority > 0 ? p.priority : '–'} · ${roomNameAt(map, p.x, p.y)}', at + const Offset(0, 34));
      }
    }
  }

  void _badge(Canvas canvas, String text, Offset center) {
    final tp = TextPainter(
      text: TextSpan(text: text, style: AppText.overline.copyWith(color: Colors.white, fontWeight: FontWeight.w700)),
      textDirection: TextDirection.ltr,
    )..layout();
    final box = Rect.fromCenter(center: center, width: max(14, tp.width + 6), height: 14);
    canvas.drawRRect(RRect.fromRectAndRadius(box, const Radius.circular(2)), Paint()..color = AppColors.ink);
    tp.paint(canvas, box.center - Offset(tp.width / 2, tp.height / 2));
  }

  /// Route polyline (world meters, canvas is already scaled): white casing
  /// for legibility, then the colored line. Escort routes are dashed and run
  /// in the direction of travel; the firefighter route is solid (§2.3).
  void _drawRoute(Canvas canvas, RoutePath r, double scale) {
    if (r.points.length < 2) return;
    final color = routeColors[r.kind] ?? AppColors.ink;
    final flash = r.droneId != null && r.droneId == flashDroneId;
    final w = (flash ? 6.0 : 3.0) / scale;
    final dashed = r.kind == RouteKind.escort && phase != null;

    final path = Path()..moveTo(r.points.first[0], r.points.first[1]);
    for (final p in r.points.skip(1)) {
      path.lineTo(p[0], p[1]);
    }
    final casing = Paint()
      ..color = Colors.white
      ..style = PaintingStyle.stroke
      ..strokeWidth = w + 2 / scale
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;
    final line = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = w
      ..strokeCap = dashed ? StrokeCap.butt : StrokeCap.round
      ..strokeJoin = StrokeJoin.round;
    canvas.drawPath(path, casing);
    canvas.drawPath(dashed ? _dashed(path, 0.45, 0.3, phase! * 0.75) : path, line);

    // Arrow head at the end: direction of travel, also without motion.
    final a = r.points[r.points.length - 2], b = r.points.last;
    final ang = atan2(b[1] - a[1], b[0] - a[0]);
    final tip = Offset(b[0], b[1]);
    final head = Path()
      ..moveTo(tip.dx, tip.dy)
      ..lineTo(tip.dx - 0.5 * cos(ang - 0.45), tip.dy - 0.5 * sin(ang - 0.45))
      ..lineTo(tip.dx - 0.5 * cos(ang + 0.45), tip.dy - 0.5 * sin(ang + 0.45))
      ..close();
    canvas.drawPath(head, Paint()..color = color);
  }

  /// [path] cut into dashes; [shift] moves them forward (meters).
  static Path _dashed(Path path, double dash, double gap, double shift) {
    final out = Path();
    final period = dash + gap;
    for (final m in path.computeMetrics()) {
      var d = -(shift % period);
      while (d < m.length) {
        final a = max(0.0, d), b = min(m.length, d + dash);
        if (b > a) out.addPath(m.extractPath(a, b), Offset.zero);
        d += period;
      }
    }
    return out;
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
    if (d.mode == DroneMode.crashed) {
      // Red cross at the last position.
      final p = Paint()
        ..color = AppColors.critical
        ..style = PaintingStyle.stroke
        ..strokeWidth = 0.14
        ..strokeCap = StrokeCap.round;
      final halo = Paint()
        ..color = Colors.white
        ..style = PaintingStyle.stroke
        ..strokeWidth = 0.26
        ..strokeCap = StrokeCap.round;
      const r = half * 1.2;
      for (final paint in [halo, p]) {
        canvas.drawLine(Offset(d.x - r, d.y - r), Offset(d.x + r, d.y + r), paint);
        canvas.drawLine(Offset(d.x - r, d.y + r), Offset(d.x + r, d.y - r), paint);
      }
      return;
    }
    // A lost drone stays where it was last seen, faded.
    final lost = d.mode == DroneMode.lost;
    if (lost) canvas.saveLayer(null, Paint()..color = const Color.fromRGBO(0, 0, 0, 0.4));
    canvas.save();
    canvas.translate(d.x, d.y);
    canvas.rotate(d.yaw * pi / 180);
    final sq = Rect.fromCenter(center: Offset.zero, width: half * 2, height: half * 2);
    canvas.drawRect(sq.inflate(0.08), Paint()..color = Colors.white);
    canvas.drawRect(sq, Paint()..color = d.linkOk ? AppColors.primary : AppColors.inkTertiary);
    canvas.drawRect(const Rect.fromLTWH(half, -0.05, 0.3, 0.1), Paint()..color = AppColors.ink);
    canvas.restore();
    if (lost) canvas.restore();
  }

  @override
  bool shouldRepaint(FloorplanPainter old) =>
      old.map != map ||
      old.state != state ||
      old.drones != drones ||
      old.emergency != emergency ||
      old.selectedId != selectedId ||
      old.flashDroneId != flashDroneId ||
      old.droneOpacity != droneOpacity ||
      old.phase != phase;
}

Color parseHexColor(String hex) {
  final h = hex.replaceFirst('#', '');
  final v = int.tryParse(h.length == 6 ? 'FF$h' : h, radix: 16);
  return v == null ? Colors.black : Color(v);
}
