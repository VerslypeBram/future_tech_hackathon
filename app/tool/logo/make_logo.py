"""Draws the app logo: a quadcopter (top view) with a flame in its body.

One geometry, three outputs in assets/logo/:
  logo.svg             editable vector master (rounded square)
  icon.png             1024 px full-bleed icon (legacy Android, web)
  icon_foreground.png  1024 px transparent, scaled into the adaptive-icon
                       safe zone (Android 8+; background = primary orange)
  icon_monochrome.png  same, single colour alpha mask (Android 13 themed icons)

and the platform icons generated from them:
  android/app/src/main/res  ic_launcher (legacy), adaptive icon with
                            foreground, background colour and monochrome
  web/                      favicon, Icon-192/512 and the maskable ones

Run from app/:  python tool/logo/make_logo.py
Colours are the design tokens (lib/ui/theme/tokens.dart).
"""
import math
from pathlib import Path

from PIL import Image, ImageDraw

PRIMARY = "#FF5A1F"  # AppColors.primary
WHITE = "#FFFFFF"
APP = Path(__file__).resolve().parents[2]
OUT = APP / "assets" / "logo"
RES = APP / "android" / "app" / "src" / "main" / "res"
WEB = APP / "web"
DENSITIES = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}

# Geometry in units around the centre (0, 0); the full icon is 1024 wide.
ARM = 215  # rotor centre offset on both axes
ARM_W = 64  # arm stroke width
ROTOR_R = 118  # rotor ring outer radius
ROTOR_W = 42  # ring width
HUB_R = 24  # rotor hub dot
BODY_R = 158  # central body
# Arms stop inside the rotor ring (not through it): end as a fraction of ARM.
ARM_END = (ARM * math.sqrt(2) - ROTOR_R + ROTOR_W / 2) / (ARM * math.sqrt(2))
# Flame (cubic béziers), centred in the body.
FLAME = [
    ((0, -118),),
    ((34, -72), (98, -30), (98, 34)),
    ((98, 88), (54, 120), (0, 120)),
    ((-54, 120), (-98, 88), (-98, 34)),
    ((-98, -12), (-60, -42), (-38, -88)),
    ((-22, -52), (-6, -44), (0, -118)),
]
INNER = [
    ((0, 8),),
    ((20, 36), (42, 56), (42, 80)),
    ((42, 102), (23, 114), (0, 114)),
    ((-23, 114), (-42, 102), (-42, 80)),
    ((-42, 56), (-20, 36), (0, 8)),
]


def bezier_points(path, steps=40):
    pts = [path[0][0]]
    for c1, c2, end in path[1:]:
        p0 = pts[-1]
        for i in range(1, steps + 1):
            t = i / steps
            mt = 1 - t
            pts.append(tuple(
                mt**3 * p0[k] + 3 * mt * mt * t * c1[k] + 3 * mt * t * t * c2[k] + t**3 * end[k] for k in (0, 1)
            ))
    return pts


def svg_path(path):
    d = f"M{path[0][0][0]},{path[0][0][1]}"
    for c1, c2, end in path[1:]:
        d += f" C{c1[0]},{c1[1]} {c2[0]},{c2[1]} {end[0]},{end[1]}"
    return d + " Z"


def draw(size, scale, fg, flame, bg=None):
    """Renders at 4× and downsamples, for smooth edges."""
    ss = 4
    n = size * ss
    img = Image.new("RGBA", (n, n), bg or (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    u = n / 1024 * scale
    c = n / 2

    def P(x, y):
        return (c + x * u, c + y * u)

    def circle(x, y, r, **kw):
        (cx, cy) = P(x, y)
        d.ellipse([cx - r * u, cy - r * u, cx + r * u, cy + r * u], **kw)

    for sx, sy in ((1, 1), (-1, -1), (1, -1), (-1, 1)):
        d.line([P(0, 0), P(sx * ARM * ARM_END, sy * ARM * ARM_END)], fill=fg, width=round(ARM_W * u))
    for sx in (1, -1):
        for sy in (1, -1):
            circle(sx * ARM, sy * ARM, ROTOR_R, outline=fg, width=round(ROTOR_W * u))
            circle(sx * ARM, sy * ARM, HUB_R, fill=fg)
    circle(0, 0, BODY_R, fill=fg)
    d.polygon([P(*p) for p in bezier_points(FLAME)], fill=flame)
    d.polygon([P(*p) for p in bezier_points(INNER)], fill=fg)
    return img.resize((size, size), Image.LANCZOS)


def write_svg():
    arms = "".join(
        f'<line x1="0" y1="0" x2="{sx * ARM * ARM_END:.1f}" y2="{sy * ARM * ARM_END:.1f}"/>' for sx, sy in ((1, 1), (-1, -1), (1, -1), (-1, 1))
    )
    rotors = "".join(
        f'<circle cx="{sx * ARM}" cy="{sy * ARM}" r="{ROTOR_R - ROTOR_W / 2}" fill="none" stroke-width="{ROTOR_W}"/>'
        f'<circle cx="{sx * ARM}" cy="{sy * ARM}" r="{HUB_R}" stroke="none"/>'
        for sx in (1, -1) for sy in (1, -1)
    )
    svg = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
  <rect width="1024" height="1024" rx="224" fill="{PRIMARY}"/>
  <g transform="translate(512 512)" fill="{WHITE}" stroke="{WHITE}">
    <g stroke-width="{ARM_W}">{arms}</g>
    {rotors}
    <circle r="{BODY_R}" stroke="none"/>
    <path d="{svg_path(FLAME)}" fill="{PRIMARY}" stroke="none"/>
    <path d="{svg_path(INNER)}" stroke="none"/>
  </g>
</svg>
"""
    (OUT / "logo.svg").write_text(svg, encoding="utf-8")


def install_android(icon, foreground, monochrome):
    for name, k in DENSITIES.items():
        mip = RES / f"mipmap-{name}"
        mip.mkdir(exist_ok=True)
        icon.resize((round(48 * k),) * 2, Image.LANCZOS).save(mip / "ic_launcher.png")
        draw_dir = RES / f"drawable-{name}"
        draw_dir.mkdir(exist_ok=True)
        size = (round(108 * k),) * 2  # adaptive layers are 108 dp
        foreground.resize(size, Image.LANCZOS).save(draw_dir / "ic_launcher_foreground.png")
        monochrome.resize(size, Image.LANCZOS).save(draw_dir / "ic_launcher_monochrome.png")
    anydpi = RES / "mipmap-anydpi-v26"
    anydpi.mkdir(exist_ok=True)
    (anydpi / "ic_launcher.xml").write_text(
        """<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background"/>
    <foreground android:drawable="@drawable/ic_launcher_foreground"/>
    <monochrome android:drawable="@drawable/ic_launcher_monochrome"/>
</adaptive-icon>
""",
        encoding="utf-8",
    )
    (RES / "values" / "ic_launcher_background.xml").write_text(
        f"""<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">{PRIMARY}</color>
</resources>
""",
        encoding="utf-8",
    )


def install_web(icon):
    icon.resize((32, 32), Image.LANCZOS).save(WEB / "favicon.png")
    for n in (192, 512):
        icon.resize((n, n), Image.LANCZOS).save(WEB / "icons" / f"Icon-{n}.png")
        # Maskable: full bleed, content inside the 80 % safe circle.
        draw(n, 0.74, WHITE, PRIMARY, bg=PRIMARY).save(WEB / "icons" / f"Icon-maskable-{n}.png")


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    write_svg()
    icon = draw(1024, 1.0, WHITE, PRIMARY, bg=PRIMARY)
    # Adaptive icons crop to a 66 % circle: keep the drone well inside it.
    foreground = draw(1024, 0.74, WHITE, PRIMARY)
    # Themed icons only use the alpha: the flame is cut out of the body.
    monochrome = draw(1024, 0.74, WHITE, (0, 0, 0, 0))
    icon.save(OUT / "icon.png")
    foreground.save(OUT / "icon_foreground.png")
    monochrome.save(OUT / "icon_monochrome.png")
    install_android(icon, foreground, monochrome)
    install_web(icon)
    print("written to", OUT, RES, WEB)
