// One drone: interpolated pose, Crazyflie model with spinning props, Color LED
// deck glow, the light cone (escort, lit door), floor markers per mode and a mode label.
// Everything updates in useFrame from the interpolation buffer, so the 10 Hz
// state never re-renders React.
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html, Line } from '@react-three/drei';
import * as THREE from 'three';
import type { Line2 } from 'three-stdlib';
import type { SimMap } from '../../types';
import { latestDrone, samplePose, type Pose } from './interp';
import { AIRBORNE, GUIDING_MOVING_LABEL, MODE_STYLE, isLost } from './modes';
import { CrazyflieModel, LED_Y, MODEL_TOP, useCrazyflieMaterials, type CrazyflieRig } from './CrazyflieModel';
import { dockFrames, padCenter } from './dockFrame';
import { softDot, sweep } from './textures';

const CONE_ANGLE = 0.42; // half angle of the light cone, rad
const SCAN_R = 1.5; // visual footprint under a mapping drone (the mock scans up to 3 m by line of sight)
const PROP_RPM = 60; // visual rad/s at full speed (looks right with the blur)
const FLOOR_Y = 0.02;

const BLACK = new THREE.Color('#000000');
const tmpColor = new THREE.Color();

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
        // clamp: pow() of a slightly negative interpolated uv is NaN, and one NaN pixel turns the whole bloom pass black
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

/** unit cone, apex at y = 1, base radius tan(CONE_ANGLE) at y = 0 */
const coneGeo = new THREE.ConeGeometry(Math.tan(CONE_ANGLE), 1, 48, 1, true).translate(0, 0.5, 0);
const tetherGeo = new THREE.CylinderGeometry(0.006, 0.006, 1, 6).translate(0, 0.5, 0);

interface Props {
  id: string;
  map: SimMap;
  scale: number;
  phase: number; // per-drone offset for bobbing
}

export function Drone({ id, map, scale, phase }: Props) {
  const mats = useCrazyflieMaterials();
  const rig = useMemo<CrazyflieRig>(() => ({ props: [], blades: [], blurs: [] }), []);
  const coneMat = useMemo(makeConeMaterial, []);

  const root = useRef<THREE.Group>(null); // position + yaw
  const tilt = useRef<THREE.Group>(null); // visual bank, bob
  const model = useRef<THREE.Group>(null);
  const label = useRef<HTMLDivElement>(null);
  const spot = useRef<THREE.SpotLight>(null);
  const ledLight = useRef<THREE.PointLight>(null);
  const ground = useRef<THREE.Group>(null);
  const dot = useRef<THREE.Mesh>(null);
  const tether = useRef<THREE.Mesh>(null);
  const ring = useRef<THREE.Mesh>(null);
  const sweepMesh = useRef<THREE.Mesh>(null);
  const cone = useRef<THREE.Mesh>(null);
  const pool = useRef<THREE.Mesh>(null);
  const returnLine = useRef<Line2>(null);
  const spotTarget = useMemo(() => new THREE.Object3D(), []);

  const st = useRef({
    pose: { x: 0, y: 0, z: 0, yaw: 0 } as Pose,
    has: false,
    lostPose: null as Pose | null,
    vel: new THREE.Vector3(),
    prev: new THREE.Vector3(),
    spin: 0,
    escort: 0,
    ghost: false,
    labelKey: '',
  });

  const frames = useMemo(() => dockFrames(map), [map]);

  useFrame(({ clock }, dtRaw) => {
    const dt = Math.min(dtRaw, 0.1);
    const s = st.current;
    const d = latestDrone(id);
    const r = root.current;
    if (!d || !r || !tilt.current || !model.current) return;
    if (!samplePose(id, s.pose)) return;
    const t = clock.elapsedTime;
    const style = MODE_STYLE[d.mode] ?? MODE_STYLE.MAPPING;
    const lost = isLost(d.mode, d.linkOk);
    const airborne = AIRBORNE.has(d.mode) && !lost;

    // LOST: freeze at the last known pose
    if (lost) s.lostPose ??= { ...s.pose };
    else s.lostPose = null;
    const p = s.lostPose ?? s.pose;

    // near a dock, slide onto the pad drawn against the wall (the dock point may be off the wall)
    let ox = 0, oy = 0;
    for (const f of frames) {
      const dist = Math.hypot(p.x - f.dock.x, p.y - f.dock.y, p.z - f.dock.z);
      if (dist < 1) {
        const [px, py] = padCenter(f, scale);
        const w = THREE.MathUtils.smoothstep(1 - dist, 0, 1);
        ox = (px - f.dock.x) * w;
        oy = (py - f.dock.y) * w;
        break;
      }
    }
    const wx = p.x + ox, wy = p.y + oy;
    r.position.set(wx, p.z, -wy);
    r.rotation.y = p.yaw;

    // velocity (three coords) for the bank angle
    if (s.has && dt > 0) {
      const v = new THREE.Vector3(r.position.x - s.prev.x, r.position.y - s.prev.y, r.position.z - s.prev.z).divideScalar(dt);
      s.vel.lerp(v, 1 - Math.exp(-6 * dt));
    }
    s.prev.copy(r.position);
    s.has = true;

    // bank towards the direction of travel (body frame), plus a gentle hover bob
    const c = Math.cos(p.yaw), sn = Math.sin(p.yaw);
    const fwd = s.vel.x * c - s.vel.z * sn; // three -z is world +y
    const right = s.vel.x * sn + s.vel.z * c;
    const k = airborne ? 0.12 : 0;
    const tg = tilt.current;
    tg.rotation.z = THREE.MathUtils.damp(tg.rotation.z, THREE.MathUtils.clamp(-fwd * k, -0.3, 0.3), 8, dt);
    tg.rotation.x = THREE.MathUtils.damp(tg.rotation.x, THREE.MathUtils.clamp(right * k, -0.3, 0.3), 8, dt);
    tg.position.y = THREE.MathUtils.damp(tg.position.y, airborne ? Math.sin(t * 2.1 + phase) * 0.015 : 0, 4, dt);
    model.current.scale.setScalar(scale);

    // props: spin up/down, swap blades for the blur disc at speed
    s.spin = THREE.MathUtils.damp(s.spin, lost ? 0 : style.spin, lost ? 50 : 2.5, dt);
    for (let i = 0; i < rig.props.length; i++) {
      const g = rig.props[i];
      g.rotation.y += (g.userData.dir as number) * s.spin * PROP_RPM * dt;
      rig.blades[i].visible = s.spin < 0.55;
      rig.blurs[i].visible = s.spin > 0.15;
    }
    mats.blur.opacity = THREE.MathUtils.clamp((s.spin - 0.15) * 1.6, 0, 0.85);

    // LOST ghost
    if (lost !== s.ghost) {
      s.ghost = lost;
      for (const m of mats.body) {
        m.transparent = lost;
        m.opacity = lost ? 0.35 : 1;
        m.depthWrite = !lost;
        m.needsUpdate = true;
      }
    }

    // Color LED deck: drone LED color, red blink when lost
    const blink = Math.sin(t * Math.PI * 3) > 0;
    const ledOn = lost ? blink : d.led.toLowerCase() !== '#000000';
    tmpColor.set(lost ? '#ff1a3c' : d.led);
    mats.led.emissive.copy(ledOn ? tmpColor : BLACK);
    mats.halo.color.copy(tmpColor);
    mats.halo.opacity = ledOn ? 0.9 : 0;
    if (ledLight.current) {
      ledLight.current.color.copy(tmpColor);
      ledLight.current.intensity = ledOn && !lost ? 0.6 : 0;
    }

    // light cone: real spotlight + soft cone + pool on the floor. Escorting drones always shine; a guiding drone
    // only once it hangs in front of the fire door and turns its LED deck on (#23: off while flying there).
    const doorLit = d.mode === 'GUIDING_FIREFIGHTERS' && !lost && ledOn;
    const lit = (d.mode === 'ESCORTING_PERSON' && !lost) || doorLit;
    s.escort = THREE.MathUtils.damp(s.escort, lit ? 1 : 0, 3, dt);
    const h = Math.max(0.05, p.z + tg.position.y + LED_Y * scale);
    const lightColor = d.led.toLowerCase() === '#000000' ? tmpColor.set('#fff6e0') : tmpColor;
    if (spot.current) {
      spot.current.intensity = 14 * s.escort;
      spot.current.color.copy(lightColor);
      spot.current.visible = s.escort > 0.01;
    }
    if (cone.current) {
      cone.current.visible = s.escort > 0.01;
      cone.current.position.set(wx, 0, -wy);
      cone.current.scale.setScalar(h);
      coneMat.uniforms.uColor.value.copy(lightColor);
      coneMat.uniforms.uOpacity.value = s.escort;
    }

    // floor markers
    const gnd = ground.current;
    if (gnd) {
      gnd.position.set(wx, FLOOR_Y, -wy);
      const showGround = airborne && p.z > 0.25;
      if (dot.current) {
        dot.current.visible = showGround;
        (dot.current.material as THREE.MeshBasicMaterial).color.set(style.color);
      }
      if (tether.current) {
        tether.current.visible = showGround;
        tether.current.scale.set(1, Math.max(0.01, p.z - FLOOR_Y), 1);
        (tether.current.material as THREE.MeshBasicMaterial).color.set(style.color);
      }
      if (ring.current) {
        ring.current.visible = d.mode === 'MAPPING' && !lost;
        const ph = (t * 0.6 + phase) % 1;
        ring.current.scale.setScalar(0.35 + ph * 0.65);
        (ring.current.material as THREE.MeshBasicMaterial).opacity = 0.45 * (1 - ph);
      }
      if (sweepMesh.current) {
        sweepMesh.current.visible = d.mode === 'SCANNING' && !lost;
        sweepMesh.current.rotation.z = -t * 2.4;
      }
      if (pool.current) {
        pool.current.visible = s.escort > 0.01;
        const pr = Math.tan(CONE_ANGLE) * h * 1.15;
        pool.current.scale.set(pr * 2, pr * 2, 1);
        const pm = pool.current.material as THREE.MeshBasicMaterial;
        pm.color.copy(lightColor);
        pm.opacity = 0.55 * s.escort;
      }
    }

    // RETURNING: dashed line to the nearest dock pad
    const ln = returnLine.current;
    if (ln) {
      const returning = d.mode === 'RETURNING' && !lost;
      ln.visible = returning;
      if (returning && frames.length) {
        let best = frames[0], bd = Infinity;
        for (const f of frames) {
          const dd = Math.hypot(p.x - f.dock.x, p.y - f.dock.y);
          if (dd < bd) { bd = dd; best = f; }
        }
        const [px, py] = padCenter(best, scale);
        ln.geometry.setPositions([wx, p.z + 0.02, -wy, px, best.dock.z + 0.05, -py]);
        ln.computeLineDistances();
        (ln.material as THREE.Material & { color: THREE.Color }).color.set(style.color);
      }
    }

    // label: rebuild the markup only when what it shows changes
    const el = label.current;
    if (el) {
      const bat = Math.round(d.battery * 100);
      const compact = d.mode === 'DOCKED' && !lost;
      const color = lost ? MODE_STYLE.LOST.color : style.color;
      const guiding = d.mode === 'GUIDING_FIREFIGHTERS' && !lost;
      const text = lost ? MODE_STYLE.LOST.label : guiding && !doorLit ? GUIDING_MOVING_LABEL : style.label;
      const key = `${compact}|${text}|${color}|${bat}|${doorLit}`;
      if (key !== s.labelKey) {
        s.labelKey = key;
        el.className = `dlabel${compact ? ' compact' : ''}${lost ? ' lost' : ''}${bat <= 25 ? ' low' : ''}${doorLit ? ' lit' : ''}`;
        el.style.setProperty('--c', color);
        el.innerHTML = compact
          ? `<span class="dl-dot"></span><b>${id}</b>`
          : `<span class="dl-dot"></span><b>${id}</b><span class="dl-mode">${text}</span><span class="dl-bat" title="${bat}%"><i style="width:${bat}%"></i></span>`;
      }
    }
  });

  return (
    <>
      <group ref={root}>
        <group ref={tilt}>
          <group ref={model}>
            <CrazyflieModel mats={mats} rig={rig} />
          </group>
          <pointLight ref={ledLight} position={[0, LED_Y * scale - 0.05, 0]} intensity={0} distance={1.6} decay={2} />
          <spotLight
            ref={spot}
            position={[0, LED_Y * scale, 0]}
            target={spotTarget}
            angle={CONE_ANGLE}
            penumbra={0.55}
            distance={8}
            decay={1.4}
            intensity={0}
          />
          <primitive object={spotTarget} position={[0, -10, 0]} />
        </group>
        <Html position={[0, MODEL_TOP * scale + 0.28, 0]} center zIndexRange={[20, 10]}>
          <div ref={label} className="dlabel" />
        </Html>
      </group>

      <mesh ref={cone} geometry={coneGeo} material={coneMat} visible={false} renderOrder={2} />

      <group ref={ground}>
        <mesh ref={dot} rotation={[-Math.PI / 2, 0, 0]} renderOrder={1}>
          <planeGeometry args={[0.55, 0.55]} />
          <meshBasicMaterial map={softDot} transparent opacity={0.75} depthWrite={false} />
        </mesh>
        <mesh ref={tether} geometry={tetherGeo}>
          <meshBasicMaterial transparent opacity={0.28} depthWrite={false} />
        </mesh>
        <mesh ref={ring} rotation={[-Math.PI / 2, 0, 0]} visible={false} renderOrder={1}>
          <ringGeometry args={[SCAN_R - 0.05, SCAN_R, 72]} />
          <meshBasicMaterial color={MODE_STYLE.MAPPING.color} transparent opacity={0.4} depthWrite={false} />
        </mesh>
        <mesh ref={sweepMesh} rotation={[-Math.PI / 2, 0, 0]} visible={false} renderOrder={1}>
          <planeGeometry args={[SCAN_R * 2, SCAN_R * 2]} />
          <meshBasicMaterial map={sweep} color={MODE_STYLE.SCANNING.color} transparent opacity={0.55} depthWrite={false} />
        </mesh>
        <mesh ref={pool} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.005, 0]} visible={false} renderOrder={1}>
          <planeGeometry args={[1, 1]} />
          <meshBasicMaterial map={softDot} transparent opacity={0} depthWrite={false} blending={THREE.AdditiveBlending} />
        </mesh>
      </group>

      <Line ref={returnLine} points={[[0, 0, 0], [0, 0, 0]]} color={MODE_STYLE.RETURNING.color} lineWidth={2} dashed dashSize={0.25} gapSize={0.18} visible={false} />
    </>
  );
}
