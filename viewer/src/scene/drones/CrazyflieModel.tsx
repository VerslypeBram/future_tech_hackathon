// Crazyflie 2.1 Brushless from primitives, at real size in meters:
// 100 mm motor-to-motor diagonal, PCB frame, 08028 motors, prop guards,
// landing legs, flow deck and a Color LED deck diffuser underneath.
// Origin is at the feet, nose along +x. The parent scales it for visibility.
import { useEffect, useMemo } from 'react';
import { RoundedBox } from '@react-three/drei';
import * as THREE from 'three';
import { propBlur, softDot } from './textures';

const ARM = 0.05; // center to motor (100 mm diagonal)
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

/** motor angles: X layout, front pair at +-45 deg */
const MOTORS = [45, -45, 135, -135].map((deg) => {
  const a = (deg * Math.PI) / 180;
  return { a, x: Math.cos(a) * ARM, z: -Math.sin(a) * ARM, front: Math.abs(deg) === 45, cw: deg === 45 || deg === -135 };
});

export interface CrazyflieMaterials {
  pcb: THREE.MeshStandardMaterial;
  motor: THREE.MeshStandardMaterial;
  cap: THREE.MeshStandardMaterial;
  capFront: THREE.MeshStandardMaterial;
  battery: THREE.MeshStandardMaterial;
  guard: THREE.MeshStandardMaterial;
  blade: THREE.MeshStandardMaterial;
  blur: THREE.MeshBasicMaterial;
  led: THREE.MeshStandardMaterial;
  halo: THREE.SpriteMaterial;
  /** everything that fades for the LOST ghost */
  body: THREE.Material[];
}

/** One material set per drone, so a lost drone can turn into a ghost on its own. */
export function useCrazyflieMaterials(): CrazyflieMaterials {
  const mats = useMemo(() => {
    const std = (p: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(p);
    const m = {
      pcb: std({ color: '#1c1f25', roughness: 0.55, metalness: 0.15 }),
      motor: std({ color: '#3a3f48', roughness: 0.35, metalness: 0.6 }),
      cap: std({ color: '#c9ced6', roughness: 0.35, metalness: 0.4 }),
      capFront: std({ color: '#f0f2f5', roughness: 0.4, metalness: 0.2, emissive: '#ffffff', emissiveIntensity: 0.25 }),
      battery: std({ color: '#3d4b63', roughness: 0.45, metalness: 0.3 }),
      guard: std({ color: '#e8ecf1', roughness: 0.5, metalness: 0 }),
      blade: std({ color: '#22252c', roughness: 0.5 }),
      blur: new THREE.MeshBasicMaterial({ color: '#30343c', map: propBlur, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }),
      led: std({ color: '#d9dde3', roughness: 0.3, emissive: '#000000', emissiveIntensity: 2.5, toneMapped: false, transparent: true, opacity: 0.95 }),
      halo: new THREE.SpriteMaterial({ map: softDot, color: '#000000', transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }),
      body: [] as THREE.Material[],
    };
    m.body = [m.pcb, m.motor, m.cap, m.capFront, m.battery, m.guard, m.blade];
    return m;
  }, []);
  useEffect(() => () => Object.values(mats).forEach((v) => v instanceof THREE.Material && v.dispose()), [mats]);
  return mats;
}

export interface CrazyflieRig {
  /** one group per prop, spun around y */
  props: THREE.Group[];
  /** blade meshes, hidden at speed */
  blades: THREE.Object3D[];
  /** blur discs, shown at speed */
  blurs: THREE.Object3D[];
}

export function CrazyflieModel({ mats, rig }: { mats: CrazyflieMaterials; rig: CrazyflieRig }) {
  rig.props.length = rig.blades.length = rig.blurs.length = 0;
  return (
    <group>
      {/* PCB: center plate + four arms */}
      <RoundedBox args={[0.034, PCB_T, 0.034]} radius={0.0007} smoothness={2} position={[0, PCB_Y, 0]} material={mats.pcb} castShadow />
      {MOTORS.map((m, i) => (
        <RoundedBox
          key={`arm${i}`}
          args={[ARM, PCB_T * 0.9, 0.0075]}
          radius={0.0006}
          smoothness={2}
          position={[m.x / 2, PCB_Y, m.z / 2]}
          rotation={[0, m.a, 0]}
          material={mats.pcb}
          castShadow
        />
      ))}

      {/* battery in its holder on top */}
      <RoundedBox args={[0.03, 0.0085, 0.0165]} radius={0.0025} smoothness={3} position={[-0.001, TOP + 0.0048, 0]} material={mats.battery} castShadow />

      {/* flow deck + Color LED deck diffuser underneath */}
      <RoundedBox args={[0.02, 0.0014, 0.02]} radius={0.0005} smoothness={2} position={[0, PCB_Y - 0.0035, 0]} material={mats.pcb} />
      <mesh position={[0, PCB_Y - 0.0058, 0]} material={mats.led}>
        <cylinderGeometry args={[0.0135, 0.0125, 0.0028, 32]} />
      </mesh>
      <sprite position={[0, PCB_Y - 0.006, 0]} scale={[0.09, 0.09, 1]} material={mats.halo} />

      {MOTORS.map((m, i) => (
        <group key={`m${i}`} position={[m.x, 0, m.z]}>
          {/* landing leg */}
          <mesh position={[0, LEG_H / 2, 0]} material={mats.motor} castShadow>
            <cylinderGeometry args={[0.0018, 0.0026, LEG_H, 10]} />
          </mesh>
          {/* motor bell + cap, front motors get a light cap so the heading reads */}
          <mesh position={[0, TOP + MOTOR_H / 2, 0]} material={mats.motor} castShadow>
            <cylinderGeometry args={[0.0058, 0.006, MOTOR_H, 24]} />
          </mesh>
          <mesh position={[0, TOP + MOTOR_H + 0.0008, 0]} material={m.front ? mats.capFront : mats.cap}>
            <cylinderGeometry args={[0.0042, 0.0056, 0.0016, 24]} />
          </mesh>
          {/* prop guard ring + strut back to the arm */}
          <mesh position={[0, GUARD_Y, 0]} rotation={[Math.PI / 2, 0, 0]} material={mats.guard} castShadow>
            <torusGeometry args={[GUARD_R, 0.0012, 8, 48]} />
          </mesh>
          <mesh position={[-Math.cos(m.a) * STRUT_C, GUARD_Y, Math.sin(m.a) * STRUT_C]} rotation={[0, m.a, 0]} material={mats.guard}>
            <boxGeometry args={[GUARD_R - 0.0055, 0.0016, 0.0022]} />
          </mesh>
          {/* prop */}
          <group
            position={[0, PROP_Y, 0]}
            rotation={[0, i * 0.7, 0]}
            ref={(g) => {
              if (g) {
                g.userData.dir = m.cw ? -1 : 1;
                rig.props[i] = g;
              }
            }}
          >
            <group ref={(g) => { if (g) rig.blades[i] = g; }}>
              <RoundedBox args={[PROP_R * 2, 0.0011, 0.0062]} radius={0.0005} smoothness={2} rotation={[0.18, 0, 0]} material={mats.blade} castShadow />
              <mesh material={mats.blade}>
                <cylinderGeometry args={[0.0022, 0.0022, 0.003, 12]} />
              </mesh>
            </group>
            <mesh ref={(o) => { if (o) rig.blurs[i] = o; }} rotation={[-Math.PI / 2, 0, 0]} material={mats.blur} visible={false}>
              <circleGeometry args={[PROP_R, 40]} />
            </mesh>
          </group>
        </group>
      ))}
    </group>
  );
}

/** height of the top of the model (for label placement), real meters */
export const MODEL_TOP = PROP_Y + 0.002;
/** height of the LED diffuser, real meters */
export const LED_Y = PCB_Y - 0.0058;
