// HTML labels that follow 3D points (like drei's <Html> in the React viewer).
// Styles live in assets/viewer/index.html (.label, .dlabel, .plabel).
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';

export const labelRenderer = new CSS2DRenderer();
const el = labelRenderer.domElement;
el.style.position = 'absolute';
el.style.top = '0';
el.style.left = '0';
el.style.pointerEvents = 'none'; // taps and orbiting go to the canvas
document.body.appendChild(el);

/**
 * A label object; set its text/markup through `.element`. `anchor` 'bottom'
 * puts the label above its point, so it never covers what it labels.
 */
export function makeLabel(className, text = '', anchor = 'center') {
  const div = document.createElement('div');
  div.className = className;
  div.textContent = text;
  const obj = new CSS2DObject(div);
  obj.center.set(0.5, anchor === 'bottom' ? 1 : 0.5);
  return obj;
}

export const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
