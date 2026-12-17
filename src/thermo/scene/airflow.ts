import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, DoubleSide, Mesh, ShaderMaterial } from 'three'
import type { CampLayout } from './layout'
import { seeded, TAU } from './util'

/**
 * The fan, made visible: ribbons of air that wind up around the living room
 * and out through the vent, and loops that run round the other rooms when the
 * fan is set to circulate.
 */
export class Airflow {
  readonly mesh: Mesh<BufferGeometry, ShaderMaterial>

  constructor(layout: CampLayout) {
    const random = seeded(2718)
    const positions: number[] = []
    const tangents: number[] = []
    const along: number[] = []
    const side: number[] = []
    const seeds: number[] = []
    const kinds: number[] = []
    const index: number[] = []

    const ribbon = (path: (u: number) => [number, number, number], segments: number, kind: number) => {
      const start = positions.length / 3
      const seed = random()
      for (let i = 0; i <= segments; i += 1) {
        const u = i / segments
        const p = path(u)
        const q = path(Math.min(u + 0.004, 1))
        const o = path(Math.max(u - 0.004, 0))
        for (const s of [-1, 1]) {
          positions.push(p[0], p[1], p[2])
          tangents.push(q[0] - o[0], q[1] - o[1], q[2] - o[2])
          along.push(u)
          side.push(s)
          seeds.push(seed)
          kinds.push(kind)
        }
        if (i < segments) {
          const a = start + i * 2
          index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
        }
      }
    }

    const main = layout.domes[0]
    for (let i = 0; i < 12; i += 1) {
      const from = random() * TAU
      const turns = 0.9 + random() * 0.8
      const lift = 0.2 + random() * 0.5
      const wide = 0.2 + random() * 0.35
      ribbon(u => {
        const y = lift + u * (main.height + 2.2 - lift)
        // Hug the dome on the way up, then gather over the vent and leave with the steam.
        const shell = Math.sqrt(Math.max(1 - (y / (main.height + 0.45)) ** 2, 0)) * (main.radius + wide)
        const radius = Math.max(shell, 0.12 + Math.max(y - main.height, 0) * 0.35)
        const angle = from + u * turns * TAU
        const drift = Math.max(y - main.height, 0) ** 2 * 0.16
        return [main.x + Math.sin(angle) * radius + drift * 0.82, y, main.z + Math.cos(angle) * radius + drift * 0.57]
      }, 90, 0)
    }
    layout.domes.slice(1).forEach(dome => {
      for (let i = 0; i < 3; i += 1) {
        const from = random() * TAU
        const high = 0.35 + i * 0.42 + random() * 0.15
        const wide = 0.16 + random() * 0.2
        ribbon(u => {
          const angle = from + u * TAU
          const y = high + Math.sin(u * TAU * 2 + from) * 0.12
          const radius = Math.sqrt(Math.max(1 - (y / (dome.height + 0.3)) ** 2, 0.05)) * (dome.radius + wide)
          return [dome.x + Math.sin(angle) * radius, y, dome.z + Math.cos(angle) * radius]
        }, 64, 1)
      }
    })

    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
    geometry.setAttribute('aTangent', new BufferAttribute(new Float32Array(tangents), 3))
    geometry.setAttribute('aAlong', new BufferAttribute(new Float32Array(along), 1))
    geometry.setAttribute('aSide', new BufferAttribute(new Float32Array(side), 1))
    geometry.setAttribute('aSeed', new BufferAttribute(new Float32Array(seeds), 1))
    geometry.setAttribute('aKind', new BufferAttribute(new Float32Array(kinds), 1))
    geometry.setIndex(index)

    const material = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      blending: AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        /** How far the air has travelled; it advances faster on a higher fan. */
        uPhase: { value: 0 },
        uStrength: { value: 0 },
        uLoops: { value: 0 },
        uCool: { value: new Color('#bfe6ff') },
        uWarm: { value: new Color() },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aTangent;
        attribute float aAlong;
        attribute float aSide;
        attribute float aSeed;
        attribute float aKind;
        uniform float uPhase;
        uniform float uStrength;
        uniform float uLoops;
        varying float vAcross;
        varying float vGlow;
        varying float vAlong;
        void main() {
          vec4 world = modelMatrix * vec4(position, 1.0);
          vec3 toEye = normalize(cameraPosition - world.xyz);
          vec3 wide = normalize(cross(normalize(aTangent), toEye));
          float head = fract(uPhase * (0.55 + aSeed * 0.5) + aSeed * 7.0);
          float behind = fract(head - aAlong + 1.0);
          // A bright front with a long tail thinning out behind it.
          float pulse = pow(1.0 - behind, 3.2) * smoothstep(0.0, 0.02, behind);
          float ends = aKind < 0.5 ? smoothstep(0.0, 0.08, aAlong) * smoothstep(1.0, 0.72, aAlong) : 1.0;
          vGlow = pulse * ends * uStrength * (aKind < 0.5 ? 1.0 : uLoops);
          vAcross = aSide;
          vAlong = aAlong;
          world.xyz += wide * aSide * (0.028 + 0.11 * pulse);
          gl_Position = projectionMatrix * viewMatrix * world;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uCool;
        uniform vec3 uWarm;
        varying float vAcross;
        varying float vGlow;
        varying float vAlong;
        void main() {
          float across = 1.0 - abs(vAcross);
          across = across * across * (3.0 - 2.0 * across);
          // Warm where it leaves the walls, cooling as it climbs away.
          vec3 tint = mix(uWarm, uCool, smoothstep(0.25, 0.95, vAlong));
          gl_FragColor = vec4(tint * across * across * vGlow * 0.6, 1.0);
        }
      `,
    })
    this.mesh = new Mesh(geometry, material)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 4
  }

  dispose() {
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}
