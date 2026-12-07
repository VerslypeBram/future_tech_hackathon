// Scan reveal for the live floor while the drones map it.
//
// Every wall piece / floor tile is one instance with a float `aReveal`: the
// clock time it was first scanned, or UNKNOWN. The shader hides unknown
// instances entirely (no ghost: a real building has no plan up front), then
// plays the reveal: a cyan scan line climbs the wall leaving a sparse
// point-cloud speckle, which fills in to the solid wall colour. One draw call,
// and the attribute only changes when knownCells grows.
import * as THREE from 'three';

export const UNKNOWN = 1e9;
/** seconds for the scan line to climb a wall */
export const RISE = 0.7;
/** seconds after that for the point cloud to fill in to solid */
export const SOLIDIFY = 0.8;
/** max random delay per piece, so a scanned area sweeps in instead of popping as a block */
export const STAGGER = 0.35;

const SCAN = new THREE.Color('#38d6ff');

export type ScanUniforms = { uTime: { value: number } };

const HEAD = /* glsl */ `
  attribute float aReveal;
  uniform float uTime;
`;

/** Collapses instances that are not scanned yet, so they draw nothing (also in the shadow pass). */
const COLLAPSE = /* glsl */ `
  #include <begin_vertex>
  if (aReveal > uTime) transformed = vec3(0.0);
`;

/**
 * MeshStandardMaterial with the reveal. `wall` plays the climbing scan line and speckle;
 * otherwise (floor tiles) it only flashes cyan and fades to the base colour.
 */
export function makeScanMaterial(params: THREE.MeshStandardMaterialParameters, wall: boolean): { material: THREE.MeshStandardMaterial; depth: THREE.MeshDepthMaterial; uniforms: ScanUniforms } {
  const uniforms: ScanUniforms = { uTime: { value: 0 } };
  const material = new THREE.MeshStandardMaterial(params);
  material.onBeforeCompile = (s) => {
    s.uniforms.uTime = uniforms.uTime;
    s.uniforms.uScan = { value: SCAN };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\n${HEAD}\nvarying float vAge;\nvarying float vH;`)
      .replace('#include <begin_vertex>', `${COLLAPSE}\n  vAge = uTime - aReveal;\n  vH = position.y + 0.5;`);
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\nuniform vec3 uScan;\nvarying float vAge;\nvarying float vH;\n` +
          `float scanHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }`,
      )
      .replace(
        '#include <color_fragment>',
        wall
          ? /* glsl */ `
  #include <color_fragment>
  float front = vAge / ${RISE.toFixed(3)} * 1.1;
  if (vH > front) discard;
  float solid = clamp((vAge - ${RISE.toFixed(3)}) / ${SOLIDIFY.toFixed(3)}, 0.0, 1.0);
  // point cloud: keep a sparse set of 2x2 pixel dots, more of them as the wall solidifies
  float keep = mix(0.22, 1.01, solid * solid);
  if (scanHash(floor(gl_FragCoord.xy / 2.0)) > keep) discard;
  float band = smoothstep(0.14, 0.0, front - vH) * step(vAge, ${(RISE * 1.2).toFixed(3)});
  diffuseColor.rgb = mix(uScan, diffuseColor.rgb, solid);
  `
          : /* glsl */ `
  #include <color_fragment>
  float solid = clamp(vAge / ${SOLIDIFY.toFixed(3)}, 0.0, 1.0);
  float band = 0.0;
  diffuseColor.rgb = mix(uScan, diffuseColor.rgb, solid);
  `,
      )
      .replace(
        '#include <emissivemap_fragment>',
        // HDR scan line for the bloom pass, a soft cyan while it is still a point cloud
        `#include <emissivemap_fragment>\n  totalEmissiveRadiance += uScan * (band * 3.0 + (1.0 - solid) * ${wall ? '0.6' : '0.35'});`,
      );
  };
  // keeps three from reusing a program compiled without the patch
  material.customProgramCacheKey = () => (wall ? 'scan-wall' : 'scan-tile');

  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  depth.onBeforeCompile = (s) => {
    s.uniforms.uTime = uniforms.uTime;
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${HEAD}`).replace('#include <begin_vertex>', COLLAPSE);
  };
  depth.customProgramCacheKey = () => 'scan-depth';
  return { material, depth, uniforms };
}
