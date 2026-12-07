import * as THREE from 'three';

function canvasTexture(size: number, draw: (ctx: CanvasRenderingContext2D, s: number) => void) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** white, soft round falloff: glow halos, floor dots, light pools */
export const softDot = canvasTexture(128, (ctx, s) => {
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
});

/** spinning prop: faint disc, denser towards the blade tips, with a thin tip ring */
export const propBlur = canvasTexture(128, (ctx, s) => {
  const r = s / 2;
  const g = ctx.createRadialGradient(r, r, r * 0.12, r, r, r);
  g.addColorStop(0, 'rgba(255,255,255,0.05)');
  g.addColorStop(0.75, 'rgba(255,255,255,0.35)');
  g.addColorStop(0.93, 'rgba(255,255,255,0.6)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(r, r, r, 0, Math.PI * 2);
  ctx.fill();
});

/** sector sweep for SCANNING: bright leading edge fading backwards */
export const sweep = canvasTexture(256, (ctx, s) => {
  const r = s / 2;
  const steps = 60;
  const span = Math.PI / 2;
  for (let i = 0; i < steps; i++) {
    const a0 = (i / steps) * span, a1 = ((i + 1) / steps) * span + 0.01;
    ctx.fillStyle = `rgba(255,255,255,${((i + 1) / steps) ** 2 * 0.8})`;
    ctx.beginPath();
    ctx.moveTo(r, r);
    ctx.arc(r, r, r, -a1, -a0);
    ctx.closePath();
    ctx.fill();
  }
});
