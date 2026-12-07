# Drone Ops — Design System & Guidelines

Design language for the Flutter tablet app (`/app`). Inspired by a clean,
architectural smart-building UI: light neutral surfaces, an isometric building
view as the hero, sharp rectangular cards, and one strong signal color —
**safety orange** — used sparingly so it always means something.

> **Core idea:** the app has two faces.
> **Standby** is a calm operations dashboard.
> **Emergency** turns the building view into the whole screen and makes
> every pixel serve one question: *where are the people, the fire and the
> drones right now?*

---

## 1. Principles

1. **Signal over decoration.** Orange is reserved for the primary action, the
   active selection and live drone/route markers. If everything is orange,
   nothing is.
2. **The building is the interface.** Information is placed *on* the map
   (markers, routes, callouts) before it is placed *next to* it.
3. **Calm until it matters.** Standby is quiet and neutral. Emergency raises
   contrast, size and motion — never the other way round.
4. **Glanceable under stress.** Every critical number must be readable in
   under one second from arm's length (tablet on a table or in a hand with
   gloves). Large numerals, short labels, no hidden state.
5. **Status is never color-only.** Always pair color with an icon, a label or
   a shape (WCAG 1.4.1). Smoke, gloves and colour-blind users exist.
6. **Architectural precision.** Square-ish corners, thin hairlines, a strict
   grid. It should feel like an engineering tool, not a consumer toy.

---

## 2. Color

### 2.1 Brand & neutrals

| Token              | Hex       | Use |
|--------------------|-----------|-----|
| `primary`          | `#FF5A1F` | Primary buttons, active selection, drone markers, focus ring |
| `primaryPressed`   | `#E04A12` | Pressed / hover state of primary |
| `primarySoft`      | `#FFE9E0` | Tinted backgrounds, selected list rows |
| `onPrimary`        | `#FFFFFF` | Text/icons on primary |
| `ink`              | `#111111` | Headlines, selected segment background, high-emphasis text |
| `inkSecondary`     | `#5B5B5B` | Body text, labels |
| `inkTertiary`      | `#8E8E8E` | Captions, overlines, disabled text |
| `line`             | `#E6E6E6` | Hairline borders, dividers |
| `lineStrong`       | `#CFCFCF` | Map walls, input borders |
| `surface`          | `#FFFFFF` | Cards, sheets |
| `surfaceMuted`     | `#F4F4F4` | Unselected segments, icon tiles |
| `canvas`           | `#EDEDED` | App background behind cards, map floor |

### 2.2 Semantic / status

Orange is the brand, **not** the danger color. Critical states use a distinct,
deeper red so the two never get confused on a fire map.

| Token        | Hex       | Meaning | Pair with |
|--------------|-----------|---------|-----------|
| `success`    | `#1F9D55` | Online, safe, connected, person SAFE | ● dot + label |
| `warning`    | `#F2A900` | Low battery, degraded link, unknown area | ▲ icon |
| `critical`   | `#D92D20` | Fire, trapped person, link lost, alarm | ■ / flame icon, bold label |
| `info`       | `#2F6FDE` | Neutral notices, escort route | ⓘ icon |
| `criticalSoft` | `#FDE8E7` | Background of critical banners/rows | — |

### 2.3 Map layer colors

| Element                | Color | Notes |
|------------------------|-------|-------|
| Known floor            | `#FFFFFF` | Unscanned cells are `canvas` with 40% opacity hatch |
| Walls                  | `#CFCFCF` fill, `#9A9A9A` top edge | Isometric extrusion, light from top-left |
| Exits                  | `success` | Green door icon + "EXIT" label |
| Drone                  | `primary` | Square marker with heading tick; leader line to callout card |
| Escort route           | `info` (blue), 3 px, animated dashes + arrow head | Direction of travel; white casing |
| Firefighter route      | `primary` (orange), 3 px solid + arrow head | White casing |
| Route changed          | same color, 6 px for 3 s | After "Route gewijzigd" |
| Selected person        | white + `ink` ring, pulsing | Tapped in the person list |
| Fire                   | `critical` → `#FF8A3D` radial | Pulsing, intensity = radius |
| Smoke                  | `#6B6B6B` @ 35% | Soft blob, no outline |
| Heat / gas             | `warning` hatched | |
| Person TRAPPED         | `critical` circle + person glyph | Priority number badge |
| Person ESCORTED        | `primary` ring | |
| Person SAFE            | `success` check | Fades to 50% after 10 s |

### 2.4 Emergency mode

The palette does **not** switch to dark. Instead:
- A 4 px `critical` top bar spans the screen with the alarm state and elapsed time.
- The canvas darkens slightly (`#E2E2E2`) so map markers pop.
- Non-essential chrome (greeting, avatar, stat cards) is hidden.

---

## 3. Typography

Font: **Montserrat** (geometric, wide, matches the inspiration) for display and
headings; **Inter** for body and numbers (tabular figures). Fall back to the
platform sans.

| Style          | Font / weight      | Size / line | Tracking | Use |
|----------------|--------------------|-------------|----------|-----|
| `display`      | Montserrat 600     | 40 / 48     | 0        | Big KPI numerals in emergency (people trapped) |
| `headline`     | Montserrat 600     | 24 / 32     | +0.5     | Screen titles, UPPERCASE allowed |
| `title`        | Montserrat 500     | 18 / 24     | 0        | Card titles ("Drone 2", room names) |
| `body`         | Inter 400          | 15 / 22     | 0        | Default text |
| `bodyStrong`   | Inter 600          | 15 / 22     | 0        | Values, emphasis |
| `metric`       | Inter 600, tabular | 20 / 24     | 0        | Stat values `2/2`, `87%` |
| `label`        | Inter 500          | 13 / 16     | +0.2     | Buttons, chips, stat captions |
| `overline`     | Inter 500          | 11 / 16     | +1.2     | UPPERCASE section labels ("STANDBY", "LIVE") |

Rules:
- Max two weights per card.
- UPPERCASE only for `overline`, segment labels and the main headline.
- Numbers that update live always use tabular figures so they don't jitter.
- UI copy is **Dutch** (existing app language); keep labels ≤ 2 words.

---

## 4. Spacing, grid & shape

- **Base unit 4.** Scale: `4 · 8 · 12 · 16 · 24 · 32 · 48`.
- **Card padding** 16 (compact) / 24 (default).
- **Gutters** between cards: 12.
- **Tablet grid:** 12 columns, 24 outer margin, 12 gutter.
- **Corner radius:** `2` for cards, buttons and segments; `0` for the
  emergency top bar; full round **only** for status dots and avatars.
  The sharp corners are part of the identity — do not round them up.
- **Borders over shadows.** Cards use a 1 px `line` border. One elevation
  only, for floating overlays on the map:
  `0 4 16 rgba(17,17,17,0.08)`.
- **Touch targets** ≥ 48×48; primary emergency actions ≥ 64 high.

---

## 5. Iconography

- Outline icons, 1.5 px stroke, 24 grid (Material Symbols *Outlined*, weight 300,
  or Lucide). Filled variants only for the selected/active state.
- Icon tiles: 48×48, `surfaceMuted` fill, `ink` icon. Active: `primary` fill,
  white icon.
- Domain icons: drone, flame, person, door/exit, battery, signal, thermometer,
  CO cloud, route.

---

## 6. Components

### 6.1 Header
Overline greeting/phase (`overline`, `inkTertiary`) above a `headline`
("STANDBY" / operator name). Right side: square 48 notification button with a
6 px `primary` dot when unread, and the connection chip.

### 6.2 Segmented control (floor / view switch)
Row of equal rectangles on `surfaceMuted`. Selected segment = `ink` background,
white UPPERCASE `label`. Used for floors (`ALLE · 3V · 2V · 1V · B1`) and
`3D / 2D`.

### 6.3 Cards
White, 1 px `line`, radius 2, padding 16–24. Header row: `title` + status chip
+ `⋯` overflow. A card anchored to a map object gets a **2 px `primary` top
border** and a 2 px vertical leader line to the marker (as in the inspiration).

### 6.4 Status chip
`● Online` — 8 px square/dot in status color + `label` in same color.
Variants: Online, Verbinden…, Offline, Mock, Laag batterij.

### 6.5 Stat strip
One card split into 3–4 cells by vertical hairlines. Each cell: icon (top),
`metric` value, `label` caption. Example: `3/3 Drones actief` ·
`92% Gedekt` · `0 Alarmen` · `12 Ruimtes`.

### 6.6 Buttons

| Variant     | Style | Use |
|-------------|-------|-----|
| Primary     | `primary` fill, white label, radius 2, 48 h | One per view |
| Secondary   | White fill, 1 px `ink` border, `ink` label | Next-best action |
| Icon tile   | 48×48 square (see §5) | Quick actions |
| Critical    | `critical` fill, white label, 64 h, **press-and-hold 1 s** with progress fill | Destructive / irreversible: *Alles landen*, *Alarm starten* |
| Ghost       | Text only, `inkSecondary` | Tertiary |

### 6.7 Action bar
Full-width `primary` block docked at the bottom (as "Quick Actions" in the
inspiration): overline title in white, a row of white icon tiles and one wide
white button with `ink` label for the main action.

### 6.8 Drone card
`title` drone ID + mode chip (`MAPPING`, `ESCORT`, `RETURNING`…), battery bar
(segmented, turns `warning` < 30 %, `critical` < 15 %), link indicator,
sensors row (temp °C, CO ppm). Optional live camera/scan thumbnail 16:9 with a
square snapshot button bottom-right.

### 6.9 Alert / event list
Rows with 4 px left border in level color, icon, text, relative time
("12 s geleden"). Critical alerts also appear as a top banner that must be
acknowledged; they never auto-dismiss.

### 6.10 Map markers & callouts
- Drone: 16 px `primary` square, 2 px white outline, heading tick.
  Selected → 24 px + leader line to callout card.
- Person: 20 px circle in status color with glyph and priority badge.
- Hazard: soft radial, never sharp-edged, so it reads as an area, not an object.
- Labels on the map: `label` style, white 80% pill behind text for legibility.

---

## 7. Screen modes

The home screen switches layout on `state.phase`.

| Phase(s) | Mode |
|----------|------|
| `PRE_MAPPING`, `MAPPING`, `MAPPING_COMPLETE`, `READY_FOR_EMERGENCY` | **Standby dashboard** |
| `ALARM` and every later emergency phase | **Emergency view** |
| `LANDING_ALL` | Emergency view, action bar replaced by landing progress |

Transition: 300 ms cross-fade + the building panel expands from its dashboard
slot to full screen (shared-element). Plays an audible cue once.

### 7.1 Standby dashboard (overview)

Purpose: readiness at a glance. Is the building mapped, are the drones
charged and docked, is the system online?

```
┌──────────────────────────────────────────────────────────────────┐
│ STANDBY                                  [● Verbonden]  [🔔]  [⚙]│
│ GEBOUW A · KLAAR VOOR NOODGEVAL                                  │
├──────────────────────────────────────────────────────────────────┤
│ [3/3 Drones gedockt] [100% Gekarteerd] [0 Alarmen] [12 Ruimtes]  │
├────────────────────────────────────┬─────────────────────────────┤
│                                    │ DRONES                      │
│   Building preview (3D, ~55%)      │ ┌ Drone 1  ● Gedockt  96% ┐ │
│   [ALLE][3V][2V][1V]   [3D][2D]    │ ┌ Drone 2  ● Gedockt  91% ┐ │
│                                    │ ┌ Drone 3  ▲ Laden    28% ┐ │
│                                    ├─────────────────────────────┤
│                                    │ RECENTE GEBEURTENISSEN      │
│                                    │ · Kaart goedgekeurd  2u     │
├────────────────────────────────────┴─────────────────────────────┤
│ SNELLE ACTIES  [⟳ Mappen] [✓ Kaart goedkeuren] [ Alarm testen ] │
└──────────────────────────────────────────────────────────────────┘
```

- Building view is present but **not** dominant (≈ 55 % width).
- Mapping progress shows as a `primary` progress bar in the stat strip while
  `MAPPING`.
- The action bar contains setup actions; the alarm trigger is a press-and-hold
  critical button.

### 7.2 Emergency view (building first)

Purpose: situational awareness and coordination. The building is the screen.

```
┌──────────────────────────────────────────────────────────────────┐
│▌ALARM · BRAND 2V · 04:12              ● 3 drones live   [■ ACK] │ ← critical bar
├──────────────────────────────────────────────────────────────────┤
│ [ALLE][3V][2V][1V]                                    [3D][2D]   │
│                                                                  │
│         Full-bleed isometric building                            │
│         · fire areas pulsing                                     │
│         · drones + routes (orange)          ┌─ Drone 2 ───────┐  │
│         · people (red / orange / green)  ───┤ ESCORT · 64%    │  │
│         · exits (green)                     │ 2 pers. → Uitg.B│  │
│                                             └─────────────────┘  │
│ ┌ 2 Vast ┐ ┌ 5 Veilig ┐ ┌ 1 Begeleid ┐ ┌ 78% Gedekt ┐            │ ← floating KPI chips
├──────────────────────────────────────────────────────────────────┤
│ [Drones ▾]  [Alarmen ▾]                  [ ■ Alles landen (hold)]│
└──────────────────────────────────────────────────────────────────┘
```

- Map takes ≥ 80 % of the screen. Everything else floats over it or lives in
  collapsible bottom sheets.
- Floating KPI chips use `display`/`metric` numerals; **trapped persons** is
  always first and `critical`.
- Tapping a drone/person opens its callout card with leader line; tapping
  empty map closes it.
- Floor segment auto-selects the floor with the highest-priority incident;
  a small `critical` dot marks other floors with incidents.
- Critical alerts appear as a top banner under the alarm bar and stack (max 3).

---

## 8. Motion

| Pattern | Duration | Curve |
|---------|----------|-------|
| Micro (press, chip) | 120 ms | `easeOut` |
| Card / sheet | 240 ms | `easeOutCubic` |
| Mode switch | 300 ms | `easeInOutCubic` |
| Fire pulse | 1.6 s loop | sine |
| Route dashes | 1 s loop | linear |
| Drone position | interpolate between ticks | linear |

No decorative motion in standby. Respect "reduce motion": replace pulses with
static intensity and dashes with solid lines.

---

## 9. Accessibility

- Text contrast ≥ 4.5:1 (`inkSecondary` on `surface` = 6.9:1 ✓).
  White on `primary` `#FF5A1F` is 3.1:1 → only use for ≥ 18 px semibold labels
  or icons; for smaller text on orange use `ink`.
- Never rely on red vs. green alone: pair with icon + label.
- All map objects are also reachable via the Drones / Alarmen lists.
- Hold-to-confirm actions show a visible progress fill and an undo toast when
  reversible.
- Support system text scaling up to 130 % without breaking layout.

---

## 10. Voice & copy

- Short, imperative, Dutch: *Kaart goedkeuren*, *Alles landen*, *Alarm bevestigen*.
- State facts, not feelings: "2 personen vast op 2V" — not "Opgelet!!".
- Times relative in lists ("12 s geleden"), absolute mm:ss on the alarm bar.
- Units always with a space: `64 %`, `21 °C`, `35 ppm`.

---

## 11. Flutter implementation

Put tokens in `lib/ui/theme/` and replace the current blue seed theme in
`main.dart`.

```dart
// lib/ui/theme/tokens.dart
import 'package:flutter/material.dart';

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

  static const success = Color(0xFF1F9D55);
  static const warning = Color(0xFFF2A900);
  static const critical = Color(0xFFD92D20);
  static const criticalSoft = Color(0xFFFDE8E7);
  static const info = Color(0xFF2F6FDE);
}

abstract final class AppSpace {
  static const xs = 4.0, sm = 8.0, md = 12.0, lg = 16.0, xl = 24.0, xxl = 32.0;
}

abstract final class AppRadius {
  static const card = BorderRadius.all(Radius.circular(2));
}

ThemeData buildAppTheme() {
  final scheme = ColorScheme.fromSeed(
    seedColor: AppColors.primary,
    brightness: Brightness.light,
  ).copyWith(
    primary: AppColors.primary,
    onPrimary: Colors.white,
    surface: AppColors.surface,
    onSurface: AppColors.ink,
    error: AppColors.critical,
    outline: AppColors.line,
  );

  const shape = RoundedRectangleBorder(borderRadius: AppRadius.card);

  return ThemeData(
    useMaterial3: true,
    colorScheme: scheme,
    scaffoldBackgroundColor: AppColors.canvas,
    fontFamily: 'Inter',
    cardTheme: const CardThemeData(
      color: AppColors.surface,
      elevation: 0,
      margin: EdgeInsets.zero,
      shape: RoundedRectangleBorder(
        borderRadius: AppRadius.card,
        side: BorderSide(color: AppColors.line),
      ),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        backgroundColor: AppColors.primary,
        foregroundColor: Colors.white,
        minimumSize: const Size(48, 48),
        shape: shape,
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        foregroundColor: AppColors.ink,
        side: const BorderSide(color: AppColors.ink),
        minimumSize: const Size(48, 48),
        shape: shape,
      ),
    ),
    dividerTheme: const DividerThemeData(color: AppColors.line, thickness: 1),
    appBarTheme: const AppBarTheme(
      backgroundColor: AppColors.canvas,
      foregroundColor: AppColors.ink,
      elevation: 0,
      scrolledUnderElevation: 0,
    ),
  );
}
```

Mode switch in `HomeScreen`:

```dart
const _standbyPhases = {
  'PRE_MAPPING', 'MAPPING', 'MAPPING_COMPLETE', 'READY_FOR_EMERGENCY',
};

final isEmergency = state != null && !_standbyPhases.contains(state.phase);

AnimatedSwitcher(
  duration: const Duration(milliseconds: 300),
  child: isEmergency
      ? const EmergencyView(key: ValueKey('emergency'))
      : const StandbyDashboard(key: ValueKey('standby')),
);
```

Keep the 3D viewer alive across the switch (it holds the point cloud): host it
once and move it between layouts with a `GlobalKey`, rather than rebuilding it.

---

## 12. Do / Don't

| Do | Don't |
|----|-------|
| Use orange for one primary action per view | Use orange for warnings or fire |
| Put info on the map with leader-line callouts | Cover the map with opaque panels in emergency |
| Keep corners at 2 px and borders at 1 px | Mix rounded pill cards with square ones |
| Pair every status color with icon + label | Show a red/green dot alone |
| Hold-to-confirm for irreversible actions | Single-tap *Alles landen* |
| Hide non-essential chrome in emergency | Show the greeting/avatar during an alarm |
