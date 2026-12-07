// Design tokens of the tablet app (app/DESIGN_SYSTEM.md, app/lib/ui/theme/tokens.dart),
// in one place for the viewer. The CSS reads them as variables (--primary, --space-md, ...),
// written onto :root by applyTheme(); TS code (phase colours, Leva) imports them directly.

export const colors = {
  primary: '#FF5A1F',
  primaryPressed: '#E04A12',
  primarySoft: '#FFE9E0',
  ink: '#111111',
  inkSecondary: '#5B5B5B',
  inkTertiary: '#8E8E8E',
  line: '#E6E6E6',
  lineStrong: '#CFCFCF',
  surface: '#FFFFFF',
  surfaceMuted: '#F4F4F4',
  canvas: '#EDEDED',
  canvasEmergency: '#E2E2E2',

  success: '#1F9D55',
  warning: '#F2A900',
  critical: '#D92D20',
  criticalPressed: '#A8231A',
  criticalSoft: '#FDE8E7',
  info: '#2F6FDE',
} as const;

/** Base unit 4: 4 · 8 · 12 · 16 · 24 · 32 · 48 (px). */
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, xxxl: 48 } as const;

/** Sharp corners are part of the identity: 2 px for cards, buttons and segments. */
export const radius = { card: 2 } as const;

/** The only elevation: floating overlays on the map. */
export const shadow = { overlay: '0 4px 16px rgba(17, 17, 17, 0.08)' } as const;

export const motion = { micro: '120ms', card: '240ms', modeSwitch: '300ms' } as const;

export const fonts = {
  display: "'Montserrat', system-ui, sans-serif",
  body: "'Inter', system-ui, sans-serif",
} as const;

const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** Writes the tokens onto :root as CSS variables. */
export function applyTheme(root: HTMLElement = document.documentElement) {
  for (const [k, v] of Object.entries(colors)) root.style.setProperty(`--${kebab(k)}`, v);
  for (const [k, v] of Object.entries(space)) root.style.setProperty(`--space-${k}`, `${v}px`);
  root.style.setProperty('--radius', `${radius.card}px`);
  root.style.setProperty('--shadow-overlay', shadow.overlay);
  for (const [k, v] of Object.entries(motion)) root.style.setProperty(`--motion-${kebab(k)}`, v);
  root.style.setProperty('--font-display', fonts.display);
  root.style.setProperty('--font-body', fonts.body);
}

/** Leva panel in the same light, sharp style. */
export const levaTheme = {
  colors: {
    elevation1: colors.surfaceMuted, // title bar
    elevation2: colors.surface, // panel
    elevation3: colors.surfaceMuted, // inputs
    accent1: colors.primary,
    accent2: colors.primaryPressed,
    accent3: colors.primary,
    highlight1: colors.inkTertiary,
    highlight2: colors.inkSecondary,
    highlight3: colors.ink,
    vivid1: colors.warning,
    folderWidgetColor: colors.inkTertiary,
    folderTextColor: colors.ink,
    toolTipBackground: colors.ink,
    toolTipText: colors.surface,
  },
  radii: { xs: `${radius.card}px`, sm: `${radius.card}px`, lg: `${radius.card}px` },
  fonts: { mono: fonts.body, sans: fonts.body },
  fontSizes: { root: '12px', toolTip: '12px' },
  sizes: { rootWidth: '320px', controlWidth: '170px' },
  shadows: { level1: shadow.overlay, level2: shadow.overlay },
  borderWidths: { root: '1px', input: '1px', focus: '1px', hover: '1px', active: '1px', folder: '1px' },
};
