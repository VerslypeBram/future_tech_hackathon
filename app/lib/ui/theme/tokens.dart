import 'package:flutter/material.dart';

/// Design tokens from `app/DESIGN_SYSTEM.md`.
abstract final class AppColors {
  static const primary = Color(0xFFFF5A1F);
  static const primaryPressed = Color(0xFFE04A12);
  static const primarySoft = Color(0xFFFFE9E0);
  static const ink = Color(0xFF111111);
  static const inkSecondary = Color(0xFF5B5B5B);
  static const inkTertiary = Color(0xFF8E8E8E);
  static const line = Color(0xFFE6E6E6);
  static const lineStrong = Color(0xFFCFCFCF);
  static const surface = Color(0xFFFFFFFF);
  static const surfaceMuted = Color(0xFFF4F4F4);
  static const canvas = Color(0xFFEDEDED);
  static const canvasEmergency = Color(0xFFE2E2E2);

  static const success = Color(0xFF1F9D55);
  static const warning = Color(0xFFF2A900);
  static const critical = Color(0xFFD92D20);
  static const criticalPressed = Color(0xFFA8231A); // hold-to-confirm progress fill
  static const criticalSoft = Color(0xFFFDE8E7);
  static const info = Color(0xFF2F6FDE);

  // Map layers (§2.3).
  static const wallTop = Color(0xFF9A9A9A);
  static const fireOuter = Color(0xFFFF8A3D);
  static const smoke = Color(0xFF6B6B6B);
}

abstract final class AppSpace {
  static const xs = 4.0, sm = 8.0, md = 12.0, lg = 16.0, xl = 24.0, xxl = 32.0, xxxl = 48.0;
}

abstract final class AppRadius {
  static const card = BorderRadius.all(Radius.circular(2));
}

abstract final class AppShadow {
  /// The only elevation: floating overlays on the map.
  static const overlay = [
    BoxShadow(color: Color(0x14111111), offset: Offset(0, 4), blurRadius: 16),
  ];
}

abstract final class AppMotion {
  static const micro = Duration(milliseconds: 120);
  static const card = Duration(milliseconds: 240);
  static const modeSwitch = Duration(milliseconds: 300);
}

/// Text styles (§3). Fonts are variable: the weight is set with a
/// [FontVariation] as well, so it also applies to the bundled variable fonts.
abstract final class AppText {
  static TextStyle _m(double size, double height, int weight, {double tracking = 0}) => TextStyle(
        fontFamily: 'Montserrat',
        fontSize: size,
        height: height / size,
        fontWeight: FontWeight.values[(weight ~/ 100) - 1],
        fontVariations: [FontVariation.weight(weight.toDouble())],
        letterSpacing: tracking,
        color: AppColors.ink,
      );

  static TextStyle _i(double size, double height, int weight, {double tracking = 0, bool tabular = false}) =>
      TextStyle(
        fontFamily: 'Inter',
        fontSize: size,
        height: height / size,
        fontWeight: FontWeight.values[(weight ~/ 100) - 1],
        fontVariations: [FontVariation.weight(weight.toDouble())],
        fontFeatures: tabular ? const [FontFeature.tabularFigures()] : null,
        letterSpacing: tracking,
        color: AppColors.ink,
      );

  static final display = _m(40, 48, 600);
  static final headline = _m(24, 32, 600, tracking: 0.5);
  static final title = _m(18, 24, 500);
  static final body = _i(15, 22, 400).copyWith(color: AppColors.inkSecondary);
  static final bodyStrong = _i(15, 22, 600);
  static final metric = _i(20, 24, 600, tabular: true);
  static final label = _i(13, 16, 500, tracking: 0.2);
  static final overline = _i(11, 16, 500, tracking: 1.2).copyWith(color: AppColors.inkTertiary);
}
