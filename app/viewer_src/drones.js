// Drones, ported from the React viewer (/viewer/src/scene/drones): a Crazyflie
// 2.1 Brushless built from primitives (true size, scaled up), spinning props
// with a blur disc, Color LED deck glow, bank and hover bob, a light cone while
// escorting or lighting a door, floor markers per mode and a label with mode
// and battery. Poses are interpolated between the 10 Hz states (interp below).
//
// App extras: EMERGENCY_LANDING, FAULT and CRASHED (lying tipped over with a
// red cross under it); LOST or a dropped link freezes the drone as a ghost
// with a blinking red LED.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { propBlur, softDot, sweep } from '../../viewer/src/scene/drones/textures.ts';
import { dockFrames, padCenter } from '../../viewer/src/scene/drones/dockFrame.ts';
import { makeLabel } from './labels.js';
import { GUIDING_MOVING_LABEL, MODE_STYLE, UNKNOWN_MODE } from './theme.js';

export const DRONE_SCALE = 4; // a Crazyflie is 10 cm across: true size is a few pixels in a building
const CONE_ANGLE = 0.42; // half angle of the light cone, rad
const SCAN_R = 1.5; // footprint under a mapping drone
const PROP_RPM = 60; // visual rad/s at full speed
const FLOOR_Y = 0.02;
const DEG = Math.PI / 180;

// ---------- interpolation (viewer interp.ts) ----------
// Each drone is drawn RENDER_DELAY in the past, blended between the two states
// around that moment. Sample times come from state.tick (100 ms), so network
// jitter does not show as jitter on screen.

const TICK_S = 0.1;
const RENDER_DELAY = 0.12;
const MAX_EXTRAPOLATE = 0.2;
const SNAP_DIST = 6;
const MAX_SAMPLES = 20;
const tracks = new Map();
let lastTick = -Infinity, offset = Infinity, lastArrival = 0;
const now = () => performance.now() / 1000;

function ingest(state) {
  const t = now();
  if (state.tick < lastTick) {
    tracks.clear(); // reset or restart
    offset = Infinity;
  }
  if (state.tick === lastTick) return;
  lastTick = state.tick;
  const ts = state.tick * TICK_S;
  offset = Math.min(t - ts, offset + (t - lastArrival) * 0.05);
  if (!Number.isFinite(offset)) offset = t - ts;
  lastArrival = t;
  for (const d of state.drones || []) {
    let tr = tracks.get(d.id);
    if (!tr) tracks.set(d.id, (tr = { samples: [], latest: d }));
    tr.latest = d;
    const prev = tr.samples[tr.samples.length - 1];
    let yaw = (d.yaw || 0) * DEG; // contract: degrees
    if (prev) {
      yaw = prev.yaw + Math.atan2(Math.sin(yaw - prev.yaw), Math.cos(yaw - prev.yaw));
      if (Math.hypot(d.x - prev.x, d.y - prev.y, d.z - prev.z) > SNAP_DIST) tr.samples.length = 0;
    }
    tr.samples.push({ ts, x: d.x, y: d.y, z: d.z, yaw });
    if (tr.samples.length > MAX_SAMPLES) tr.samples.shift();
  }
}

function samplePose(id, out) {
  const s = tracks.get(id)?.samples;
  if (!s?.length) return null;
  const rt = now() - offset - RENDER_DELAY;
  let a = s[0], b = s[0], k = 0;
  if (rt > s[0].ts && s.length > 1) {
    if (rt >= s[s.length - 1].ts) {
      b = s[s.length - 1];
      a = s[s.length - 2];
      k = 1 + Math.min(rt - b.ts, MAX_EXTRAPOLATE) / (b.ts - a.ts || TICK_S);
    } else {
      for (let i = s.length - 1; i > 0; i--) {
        if (s[i - 1].ts <= rt) {
          a = s[i - 1];
          b = s[i];
          k = (rt - a.ts) / (b.ts - a.ts || TICK_S);
          break;
        }
      }
    }
  }
  out.x = a.x + (b.x - a.x) * k;
  out.y = a.y + (b.y - a.y) * k;
  out.z = a.z + (b.z - a.z) * k;
  out.yaw = a.yaw + (b.yaw - a.yaw) * k;
  return out;
}

// ---------- Crazyflie model (viewer CrazyflieModel.tsx), real meters ----------

const ARM = 0.05;
const LEG_H = 0.013;
const PCB_Y = LEG_H + 0.0008;
const PCB_T = 0.0016;
const TOP = PCB_Y + PCB_T / 2;
const MOTOR_H = 0.009;
const PROP_Y = TOP + MOTOR_H + 0.0025;
const PROP_R = 0.027;
const GUARD_R = 0.031;
const GUARD_Y = PROP_Y - 0.004;
const STRUT_C = (GUARD_R + 0.0055) / 2;
const MODEL_TOP = PROP_Y + 0.002;
const LED_Y = PCB_Y - 0.0058;
const MOTORS = [45, -45, 135, -135].map((deg) => {
  const a = deg * DEG;
  return { a, x: Math.cos(a) * ARM, z: -Math.sin(a) * ARM, front: Math.abs(deg) === 45, cw: deg === 45 || deg === -135 };
});

const G = {
  pcb: new RoundedBoxGeometry(0.034, PCB_T, 0.034, 2, 0.0007),
  arm: new RoundedBoxGeometry(ARM, PCB_T * 0.9, 0.0075, 2, 0.0006),
  battery: new RoundedBoxGeometry(0.03, 0.0085, 0.0165, 3, 0.0025),
  deck: new RoundedBoxGeometry(0.02, 0.0014, 0.02, 2, 0.0005),
  led: new THREE.CylinderGeometry(0.0135, 0.0125, 0.0028, 32),
  leg: new THREE.CylinderGeometry(0.0018, 0.0026, LEG_H, 10),
  motor: new THREE.CylinderGeometry(0.0058, 0.006, MOTOR_H, 24),
  cap: new THREE.CylinderGeometry(0.0042, 0.0056, 0.0016, 24),
  guard: new THREE.TorusGeometry(GUARD_R, 0.0012, 8, 48),
  strut: new THREE.BoxGeometry(GUARD_R - 0.0055, 0.0016, 0.0022),
  blade: new RoundedBoxGeometry(PROP_R * 2, 0.0011, 0.0062, 2, 0.0005),
  hub: new THREE.CylinderGeometry(0.0022, 0.0022, 0.003, 12),
  blur: new THREE.CircleGeometry(PROP_R, 40),
};

function makeMaterials() {
  const std = (p) => new THREE.MeshStandardMaterial(p);
  const m = {
    pcb: std({ color: '#1c1f25', roughness: 0.55, metalness: 0.15 }),
    motor: std({ color: '#3a3f48', roughness: 0.35, metalness: 0.6 }),
    cap: std({ color: '#c9ced6', roughness: 0.35, metalness: 0.4 }),
    capFront: std({ color: '#f0f2f5', roughness: 0.4, metalness: 0.2, emissive: '#ffffff', emissiveIntensity: 0.25 }),
    battery: std({ color: '#3d4b63', roughness: 0.45, metalness: 0.3 }),
    guard: std({ color: '#e8ecf1', roughness: 0.5 }),
    blade: std({ color: '#22252c', roughness: 0.5 }),
    blur: new THREE.MeshBasicMaterial({ color: '#30343c', map: propBlur, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }),
    led: std({ color: '#d9dde3', roughness: 0.3, emissive: '#000000', emissiveIntensity: 2.5, transparent: true, opacity: 0.95 }),
    halo: new THREE.SpriteMaterial({ map: softDot, color: '#000000', transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }),
  };
  m.body = [m.pcb, m.motor, m.cap, m.capFront, m.battery, m.guard, m.blade];
  return m;
}

function buildModel(mats) {
  const g = new THREE.Group();
  const mesh = (geo, mat, x = 0, y = 0, z = 0, shadow = true) => {
    const o = new THREE.Mesh(geo, mat);
    o.position.set(x, y, z);
    o.castShadow = shadow;
    return o;
  };
  g.add(mesh(G.pcb, mats.pcb, 0, PCB_Y, 0));
  for (const m of MOTORS) {
    const arm = mesh(G.arm, mats.pcb, m.x / 2, PCB_Y, m.z / 2);
    arm.rotation.y = m.a;
    g.add(arm);
  }
  g.add(mesh(G.battery, mats.battery, -0.001, TOP + 0.0048, 0));
  g.add(mesh(G.deck, mats.pcb, 0, PCB_Y - 0.0035, 0, false));
  g.add(mesh(G.led, mats.led, 0, LED_Y, 0, false));
  const halo = new THREE.Sprite(mats.halo);
  halo.position.y = PCB_Y - 0.006;
  halo.scale.set(0.09, 0.09, 1);
  g.add(halo);
  const rig = { props: [], blades: [], blurs: [] };
  MOTORS.forEach((m, i) => {
    const mg = new THREE.Group();
    mg.position.set(m.x, 0, m.z);
    mg.add(mesh(G.leg, mats.motor, 0, LEG_H / 2, 0));
    mg.add(mesh(G.motor, mats.motor, 0, TOP + MOTOR_H / 2, 0));
    mg.add(mesh(G.cap, m.front ? mats.capFront : mats.cap, 0, TOP + MOTOR_H + 0.0008, 0, false));
    const guard = mesh(G.guard, mats.guard, 0, GUARD_Y, 0);
    guard.rotation.x = Math.PI / 2;
    const strut = mesh(G.strut, mats.guard, -Math.cos(m.a) * STRUT_C, GUARD_Y, Math.sin(m.a) * STRUT_C, false);
    strut.rotation.y = m.a;
    mg.add(guard, strut);
    const prop = new THREE.Group();
    prop.position.y = PROP_Y;
    prop.rotation.y = i * 0.7;
    prop.userData.dir = m.cw ? -1 : 1;
    const blades = new THREE.Group();
    const blade = mesh(G.blade, mats.blade);
    blade.rotation.x = 0.18;
    blades.add(blade, mesh(G.hub, mats.blade, 0, 0, 0, false));
    const blur = mesh(G.blur, mats.blur, 0, 0, 0, false);
    blur.rotation.x = -Math.PI / 2;
    blur.visible = false;
    prop.add(blades, blur);
    mg.add(prop);
    rig.props.push(prop);
    rig.blades.push(blades);
    rig.blurs.push(blur);
    g.add(mg);
  });
  return { model: g, rig };
}

// ---------- effects ----------

/** Additive cone, brightest near the drone, fading to the floor and at its rim. */
function makeConeMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color('#ffffff') }, uOpacity: { value: 0 } },
    vertexShader: /* glsl */ `
      varying float vH;
      varying float vRim;
      void main() {
        vH = uv.y;
        vec3 n = normalize(normalMatrix * normal);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vRim = abs(dot(n, normalize(-mv.xyz)));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying float vH;
      varying float vRim;
      void main() {
        // clamp: pow() of a slightly negative uv is NaN, and one NaN pixel blacks out the bloom pass
        float a = pow(clamp(vH, 0.0, 1.0), 1.6) * 0.55 + 0.04;
        a *= smoothstep(0.0, 0.6, vRim);
        gl_FragColor = vec4(uColor, a * uOpacity);
      }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
}

const coneGeo = new THREE.ConeGeometry(Math.tan(CONE_ANGLE), 1, 48, 1, true).translate(0, 0.5, 0);
const tetherGeo = new THREE.CylinderGeometry(0.006, 0.006, 1, 6).translate(0, 0.5, 0);
const flatPlane = (w) => new THREE.PlaneGeometry(w, w).rotateX(-Math.PI / 2);
const dotGeo = flatPlane(0.55), sweepGeo = flatPlane(SCAN_R * 2), poolGeo = flatPlane(1);
const ringGeo = new THREE.RingGeometry(SCAN_R - 0.05, SCAN_R, 72).rotateX(-Math.PI / 2);
const crossGeo = (() => {
  const a = new THREE.PlaneGeometry(0.9, 0.12).rotateX(-Math.PI / 2).rotateY(Math.PI / 4);
  const b = a.clone().rotateY(Math.PI / 2);
  const g = new THREE.BufferGeometry();
  const pos = [...a.attributes.position.array, ...b.attributes.position.array];
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex([...a.index.array, ...[...b.index.array].map((i) => i + 4)]);
  return g;
})();

const BLACK = new THREE.Color('#000000');
const WARM = new THREE.Color('#fff6e0');
const LOST_RED = new THREE.Color('#ff1a3c');
const damp = THREE.MathUtils.damp;

// ---------- one drone ----------

function createDrone(id, scene, phase, resolution) {
  const mats = makeMaterials();
  const { model, rig } = buildModel(mats);
  model.scale.setScalar(DRONE_SCALE);
  const root = new THREE.Group(); // position + yaw
  const tilt = new THREE.Group(); // bank, bob, crash
  tilt.add(model);
  root.add(tilt);
  const label = makeLabel('dlabel', '', 'bottom');
  label.position.y = MODEL_TOP * DRONE_SCALE + 0.15;
  root.add(label);

  const coneMat = makeConeMaterial();
  const cone = new THREE.Mesh(coneGeo, coneMat);
  cone.visible = false;
  cone.renderOrder = 2;

  const basic = (p) => new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, ...p });
  const ground = new THREE.Group();
  const dot = new THREE.Mesh(dotGeo, basic({ map: softDot, opacity: 0.75 }));
  const tether = new THREE.Mesh(tetherGeo, basic({ opacity: 0.28 }));
  const ring = new THREE.Mesh(ringGeo, basic({ color: MODE_STYLE.MAPPING.color, opacity: 0.4 }));
  const sweepMesh = new THREE.Mesh(sweepGeo, basic({ map: sweep, color: MODE_STYLE.SCANNING.color, opacity: 0.55 }));
  const pool = new THREE.Mesh(poolGeo, basic({ map: softDot, opacity: 0, blending: THREE.AdditiveBlending }));
  pool.position.y = 0.005;
  const cross = new THREE.Mesh(crossGeo, basic({ color: MODE_STYLE.CRASHED.color, opacity: 0.85, side: THREE.DoubleSide }));
  for (const o of [dot, ring, sweepMesh, pool, cross]) {
    o.renderOrder = 1;
    o.visible = false;
  }
  ground.add(dot, tether, ring, sweepMesh, pool, cross);

  const returnMat = new LineMaterial({ color: MODE_STYLE.RETURNING.color, linewidth: 2, dashed: true, dashSize: 0.25, gapSize: 0.18, resolution });
  const returnLine = new Line2(new LineGeometry().setPositions([0, 0, 0, 0, 0.01, 0]), returnMat);
  returnLine.visible = false;

  scene.add(root, cone, ground, returnLine);

  const st = {
    pose: { x: 0, y: 0, z: 0, yaw: 0 }, has: false, frozen: null,
    vel: new THREE.Vector3(), prev: new THREE.Vector3(),
    spin: 0, light: 0, ghost: false, labelKey: '',
  };
  const tmp = new THREE.Color(), v = new THREE.Vector3();

  function update(t, dt, frames) {
    const tr = tracks.get(id);
    const d = tr?.latest;
    if (!d || !samplePose(id, st.pose)) return;
    const style = MODE_STYLE[d.mode] ?? UNKNOWN_MODE;
    const lost = d.mode === 'LOST' || d.linkOk === false;
    const crashed = d.mode === 'CRASHED';
    const airborne = !!style.air && !lost;

    // LOST: freeze at the last known pose
    if (lost) st.frozen ??= { ...st.pose };
    else st.frozen = null;
    const p = st.frozen ?? st.pose;

    // near a dock, slide onto the pad drawn against the wall
    let ox = 0, oy = 0;
    for (const f of frames) {
      const dist = Math.hypot(p.x - f.dock.x, p.y - f.dock.y, p.z - f.dock.z);
      if (dist < 1) {
        const [px, py] = padCenter(f, DRONE_SCALE);
        const w = THREE.MathUtils.smoothstep(1 - dist, 0, 1);
        ox = (px - f.dock.x) * w;
        oy = (py - f.dock.y) * w;
        break;
      }
    }
    const wx = p.x + ox, wy = p.y + oy;
    root.position.set(wx, p.z, -wy);
    root.rotation.y = p.yaw;

    if (st.has && dt > 0) {
      v.subVectors(root.position, st.prev).divideScalar(dt);
      st.vel.lerp(v, 1 - Math.exp(-6 * dt));
    }
    st.prev.copy(root.position);
    st.has = true;

    // bank towards the direction of travel, gentle hover bob; a crashed drone lies on its side
    const c = Math.cos(p.yaw), sn = Math.sin(p.yaw);
    const fwd = st.vel.x * c - st.vel.z * sn;
    const right = st.vel.x * sn + st.vel.z * c;
    const k = airborne ? 0.12 : 0;
    const bankZ = crashed ? 1.15 : THREE.MathUtils.clamp(-fwd * k, -0.3, 0.3);
    tilt.rotation.z = damp(tilt.rotation.z, bankZ, crashed ? 5 : 8, dt);
    tilt.rotation.x = damp(tilt.rotation.x, crashed ? 0.3 : THREE.MathUtils.clamp(right * k, -0.3, 0.3), 8, dt);
    tilt.position.y = damp(tilt.position.y, airborne ? Math.sin(t * 2.1 + phase) * 0.015 : crashed ? 0.12 : 0, 4, dt);

    // props: spin up/down, blades swap for the blur disc at speed
    st.spin = damp(st.spin, lost ? 0 : style.spin, lost || crashed ? 50 : 2.5, dt);
    rig.props.forEach((g, i) => {
      g.rotation.y += g.userData.dir * st.spin * PROP_RPM * dt;
      rig.blades[i].visible = st.spin < 0.55;
      rig.blurs[i].visible = st.spin > 0.15;
    });
    mats.blur.opacity = THREE.MathUtils.clamp((st.spin - 0.15) * 1.6, 0, 0.85);

    // ghost while lost
    if (lost !== st.ghost) {
      st.ghost = lost;
      for (const m of mats.body) {
        m.transparent = lost;
        m.opacity = lost ? 0.35 : 1;
        m.depthWrite = !lost;
        m.needsUpdate = true;
      }
    }

    // Color LED deck: the drone's LED colour, red blink when lost or crashed
    const alarm = lost || crashed;
    const led = (d.led || '#000000').toLowerCase();
    const ledOn = alarm ? Math.sin(t * Math.PI * 3) > 0 : led !== '#000000';
    tmp.set(alarm ? LOST_RED : led);
    mats.led.emissive.copy(ledOn ? tmp : BLACK);
    mats.halo.color.copy(tmp);
    mats.halo.opacity = ledOn ? 0.9 : 0;

    // light cone + pool: escorting always shines; a guiding drone once it hangs at the door with its LED on
    const doorLit = d.mode === 'GUIDING_FIREFIGHTERS' && !lost && ledOn;
    const lit = (d.mode === 'ESCORTING_PERSON' && !lost) || doorLit;
    st.light = damp(st.light, lit ? 1 : 0, 3, dt);
    const h = Math.max(0.05, p.z + tilt.position.y + LED_Y * DRONE_SCALE);
    const lightColor = led === '#000000' ? WARM : tmp;
    cone.visible = st.light > 0.01;
    cone.position.set(wx, 0, -wy);
    cone.scale.setScalar(h);
    coneMat.uniforms.uColor.value.copy(lightColor);
    coneMat.uniforms.uOpacity.value = st.light;

    // floor markers
    ground.position.set(wx, FLOOR_Y, -wy);
    const showGround = airborne && p.z > 0.25;
    dot.visible = tether.visible = showGround;
    dot.material.color.set(style.color);
    tether.material.color.set(style.color);
    tether.scale.set(1, Math.max(0.01, p.z - FLOOR_Y), 1);
    ring.visible = d.mode === 'MAPPING' && !lost;
    const ph = (t * 0.6 + phase) % 1;
    ring.scale.setScalar(0.35 + ph * 0.65);
    ring.material.opacity = 0.45 * (1 - ph);
    sweepMesh.visible = d.mode === 'SCANNING' && !lost;
    sweepMesh.rotation.y = t * 2.4;
    pool.visible = st.light > 0.01;
    const pr = Math.tan(CONE_ANGLE) * h * 1.15;
    pool.scale.set(pr * 2, 1, pr * 2);
    pool.material.color.copy(lightColor);
    pool.material.opacity = 0.55 * st.light;
    cross.visible = crashed;

    // RETURNING: dashed line to the nearest dock pad
    const returning = d.mode === 'RETURNING' && !lost && frames.length > 0;
    returnLine.visible = returning;
    if (returning) {
      let best = frames[0], bd = Infinity;
      for (const f of frames) {
        const dd = Math.hypot(p.x - f.dock.x, p.y - f.dock.y);
        if (dd < bd) { bd = dd; best = f; }
      }
      const [px, py] = padCenter(best, DRONE_SCALE);
      returnLine.geometry.setPositions([wx, p.z + 0.02, -wy, px, best.dock.z + 0.05, -py]);
      returnLine.computeLineDistances();
    }

    // label: rebuilt only when what it shows changes
    const bat = Math.round((d.battery ?? 0) * 100);
    const compact = d.mode === 'DOCKED' && !lost;
    const color = lost ? MODE_STYLE.LOST.color : style.color;
    const guiding = d.mode === 'GUIDING_FIREFIGHTERS' && !lost;
    const text = lost ? MODE_STYLE.LOST.label : guiding && !doorLit ? GUIDING_MOVING_LABEL : style === UNKNOWN_MODE ? d.mode : style.label;
    const key = `${compact}|${text}|${color}|${bat}|${doorLit}|${crashed}`;
    if (key !== st.labelKey) {
      st.labelKey = key;
      const el = label.element;
      el.className = `dlabel${compact ? ' compact' : ''}${lost ? ' lost' : ''}${crashed ? ' crashed' : ''}${bat <= 25 ? ' low' : ''}${doorLit ? ' lit' : ''}`;
      el.style.setProperty('--c', color);
      const safeId = String(id).replace(/[<>&"]/g, '');
      el.innerHTML = compact
        ? `<span class="dl-dot"></span><b>${safeId}</b>`
        : `<span class="dl-dot"></span><b>${safeId}</b><span class="dl-mode">${String(text).replace(/[<>&"]/g, '')}</span><span class="dl-bat"><i style="width:${bat}%"></i></span>`;
    }
  }

  function dispose() {
    scene.remove(root, cone, ground, returnLine);
    label.element.remove();
    for (const m of Object.values(mats)) if (m instanceof THREE.Material) m.dispose();
    coneMat.dispose();
    for (const o of [dot, tether, ring, sweepMesh, pool, cross]) o.material.dispose();
    returnLine.geometry.dispose();
    returnMat.dispose();
  }

  return { update, dispose };
}

// ---------- all drones ----------

export function createDrones(scene, resolution) {
  const drones = new Map();
  let frames = [];
  let n = 0;
  return {
    setMap(map) {
      frames = map ? dockFrames(map) : [];
    },
    onState(state) {
      ingest(state);
      const seen = new Set();
      for (const d of state.drones || []) {
        seen.add(d.id);
        if (!drones.has(d.id)) drones.set(d.id, createDrone(d.id, scene, (n++ * 1.7) % 6.28, resolution));
      }
      for (const [id, o] of drones) {
        if (seen.has(id)) continue;
        o.dispose();
        drones.delete(id);
        tracks.delete(id);
      }
    },
    update(t, dt) {
      for (const o of drones.values()) o.update(t, dt, frames);
    },
  };
}
