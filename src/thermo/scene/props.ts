import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Group,
  type Material,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  ShaderMaterial,
  SphereGeometry,
  UniformsLib,
  UniformsUtils,
  Vector3,
} from 'three'
import type { CampLayout } from './layout'
import type { Ground } from './terrain'
import { seeded } from './util'

/**
 * The things people leave around a camp: the lantern hung in the living room,
 * a weather mast, a pair of skis for each person who lives here, and marker
 * flags along the path in.
 */
export class Props {
  readonly group = new Group()
  /** The top of the weather mast, where the outdoor reading comes from. */
  readonly mastTop = new Vector3()
  private readonly lantern: MeshBasicMaterial
  private readonly beacon: MeshBasicMaterial
  private readonly rotor = new Group()
  private readonly vane = new Group()
  private readonly flags: ShaderMaterial
  private readonly owned: Array<{ dispose: () => void }> = []

  constructor(layout: CampLayout, ground: Ground, memberColors: string[]) {
    const add = <T extends Mesh>(mesh: T, parent: Group = this.group) => {
      parent.add(mesh)
      this.owned.push(mesh.geometry, mesh.material as Material)
      return mesh
    }
    const dark = new MeshStandardMaterial({ color: '#3a4553', metalness: 0.45, roughness: 0.5 })
    const steel = new MeshStandardMaterial({ color: '#c4cdd8', metalness: 0.6, roughness: 0.36 })
    const snow = new MeshStandardMaterial({ color: '#e9f0f7', roughness: 0.95 })
    this.owned.push(dark, steel, snow)

    // Lantern: the one light you can see from the path, through the entrance.
    this.lantern = new MeshBasicMaterial({ color: '#ffffff', fog: false })
    const bulb = add(new Mesh(new SphereGeometry(0.085, 20, 14), this.lantern))
    bulb.position.set(0, 1.02, 0.2)
    const hanger = add(new Mesh(new CylinderGeometry(0.004, 0.004, 1.3, 6), dark))
    hanger.position.set(0, 1.76, 0.2)
    const hood = add(new Mesh(new CylinderGeometry(0.03, 0.11, 0.06, 20), dark))
    hood.position.set(0, 1.13, 0.2)

    // Weather mast.
    const mast = new Group()
    const mx = layout.mast.x
    const mz = layout.mast.z
    const base = ground(mx, mz)
    mast.position.set(mx, base, mz)
    const height = 4.3
    const pole = add(new Mesh(new CylinderGeometry(0.026, 0.038, height, 14), dark), mast)
    pole.position.y = height / 2
    pole.castShadow = true
    const random = seeded(4242)
    for (let i = 0; i < 3; i += 1) {
      const a = (i / 3) * Math.PI * 2 + 0.5
      const ax = Math.sin(a) * 1.9
      const az = Math.cos(a) * 1.9
      const foot = ground(mx + ax, mz + az) - base
      const top = 3.1
      const length = Math.hypot(ax, top - foot, az)
      const wire = add(new Mesh(new CylinderGeometry(0.0035, 0.0035, length, 5), steel), mast)
      wire.position.set(ax / 2, (top + foot) / 2, az / 2)
      wire.lookAt(mast.position.x + ax, base + foot, mast.position.z + az)
      wire.rotateX(Math.PI / 2)
      const peg = add(new Mesh(new CylinderGeometry(0.012, 0.008, 0.3, 6), dark), mast)
      peg.position.set(ax, foot + 0.08, az)
    }
    const arm = add(new Mesh(new CylinderGeometry(0.012, 0.012, 0.9, 8), dark), mast)
    arm.rotation.z = Math.PI / 2
    arm.position.y = height - 0.25
    // Spinning cups on one end of the cross-arm, a vane on the other.
    this.rotor.position.set(-0.45, height - 0.13, 0)
    const hub = add(new Mesh(new CylinderGeometry(0.02, 0.02, 0.2, 10), steel), this.rotor)
    hub.position.y = -0.05
    for (let i = 0; i < 3; i += 1) {
      const spoke = new Group()
      spoke.rotation.y = (i / 3) * Math.PI * 2
      const rod = add(new Mesh(new CylinderGeometry(0.005, 0.005, 0.18, 6), steel), spoke)
      rod.rotation.z = Math.PI / 2
      rod.position.x = 0.09
      const cupMaterial = new MeshStandardMaterial({ color: '#c8d2dd', metalness: 1, roughness: 0.3, side: DoubleSide })
      const cup = add(new Mesh(new SphereGeometry(0.05, 14, 8, 0, Math.PI), cupMaterial), spoke)
      cup.position.x = 0.19
      this.rotor.add(spoke)
    }
    this.vane.position.set(0.45, height - 0.13, 0)
    const shaft = add(new Mesh(new CylinderGeometry(0.006, 0.006, 0.42, 6), steel), this.vane)
    shaft.rotation.z = Math.PI / 2
    const tail = add(new Mesh(new BoxGeometry(0.16, 0.1, 0.004), steel), this.vane)
    tail.position.x = -0.2
    const nose = add(new Mesh(new SphereGeometry(0.018, 8, 6), dark), this.vane)
    nose.position.x = 0.21
    mast.add(this.rotor, this.vane)
    // A louvred screen for the thermometer, and a solar panel to run it.
    const screen = add(new Mesh(new BoxGeometry(0.3, 0.36, 0.24), new MeshStandardMaterial({ color: '#dfe6ee', roughness: 0.7 })), mast)
    screen.position.set(0, 1.72, 0.06)
    screen.castShadow = true
    for (let i = 0; i < 5; i += 1) {
      const slat = add(new Mesh(new BoxGeometry(0.32, 0.012, 0.26), dark), mast)
      slat.position.set(0, 1.58 + i * 0.07, 0.06)
    }
    const roof = add(new Mesh(new SphereGeometry(1, 16, 8), snow), mast)
    roof.scale.set(0.19, 0.05, 0.16)
    roof.position.set(0, 1.92, 0.06)
    const panel = add(
      new Mesh(new BoxGeometry(0.56, 0.36, 0.018), new MeshPhysicalMaterial({ color: '#0c1a33', metalness: 0.6, roughness: 0.18, clearcoat: 1 })),
      mast,
    )
    panel.position.set(0, 2.55, -0.12)
    panel.rotation.x = 0.75
    this.beacon = new MeshBasicMaterial({ color: '#ff3b2f', fog: false })
    const lamp = add(new Mesh(new SphereGeometry(0.028, 10, 8), this.beacon), mast)
    lamp.position.y = height + 0.03
    this.group.add(mast)
    this.mastTop.set(mx, base + 1.9, mz)

    // Skis and poles, stood in the snow by the door: one pair each.
    const colors = memberColors.length ? memberColors.slice(0, 6) : ['#e26d4f']
    // They lean against the living room wall beside the entrance, tips resting on the snow blocks.
    const home = layout.domes[0]
    colors.forEach((hex, i) => {
      const rack = new Group()
      const around = 0.5 + i * 0.135 + (random() - 0.5) * 0.02
      const out = home.radius + 0.2
      const x = home.x + Math.sin(around) * out
      const z = home.z + Math.cos(around) * out
      rack.position.set(x, ground(x, z) - 0.1, z)
      rack.rotation.order = 'YXZ'
      rack.rotation.set(-0.36 - random() * 0.05, around + (random() - 0.5) * 0.16, (random() - 0.5) * 0.05)
      // A little of their own colour as glow: warm light off the wall behind them reaches them all night.
      const paint = new MeshPhysicalMaterial({ color: new Color(hex), roughness: 0.4, clearcoat: 0.6, emissive: new Color(hex), emissiveIntensity: 0.16 })
      this.owned.push(paint)
      for (const side of [-1, 1]) {
        const ski = new Mesh(new BoxGeometry(0.066, 1.56, 0.011), paint)
        ski.position.set(side * 0.044, 0.78, side * 0.008)
        ski.rotation.z = side * 0.014
        ski.castShadow = true
        const tip = new Mesh(new BoxGeometry(0.062, 0.13, 0.011), paint)
        tip.position.set(side * 0.046, 1.615, side * 0.008 + 0.02)
        tip.rotation.x = 0.36
        rack.add(ski, tip)
        this.owned.push(ski.geometry, tip.geometry)
      }
      const stick = add(new Mesh(new CylinderGeometry(0.007, 0.005, 1.2, 6), steel), rack)
      stick.position.set(0.13, 0.6, 0.03)
      stick.rotation.z = -0.05
      const grip = add(new Mesh(new CylinderGeometry(0.012, 0.011, 0.12, 8), dark), rack)
      grip.position.set(0.1, 1.24, 0.03)
      grip.rotation.z = -0.05
      this.group.add(rack)
    })

    // Marker flags along the path.
    const flagGeometry = new BufferGeometry()
    const positions: number[] = []
    const seeds: number[] = []
    const uvs: number[] = []
    const index: number[] = []
    const trail = layout.trails[0]
    const wands: Array<[number, number]> = []
    for (let i = 1; i < trail.length; i += 1) {
      const [ax, az] = trail[i - 1]
      const [bx, bz] = trail[i]
      const steps = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az) / 3.4))
      for (let s = 0; s < steps; s += 1) {
        const t = (s + 0.5) / steps
        // All down the one side of the path, the way a marked route is set out.
        const nx = -(bz - az)
        const nz = bx - ax
        const length = Math.hypot(nx, nz) || 1
        const wx = ax + (bx - ax) * t + (nx / length) * 0.95
        const wz = az + (bz - az) * t + (nz / length) * 0.95
        // None right in front of the entrance, where one would stand between the door and anyone looking at it.
        // And none far out along the path, where the camera stands to take in the whole camp.
        if (Math.hypot(wx - layout.passages[0].bx, wz - layout.passages[0].bz) > 3.6 && Math.hypot(wx, wz) < 12.5) wands.push([wx, wz])
      }
    }
    const cane = new MeshStandardMaterial({ color: '#8a7a55', roughness: 0.8 })
    this.owned.push(cane)
    wands.forEach(([x, z], i) => {
      const y = ground(x, z)
      const tall = 1.15 + random() * 0.25
      const wand = new Mesh(new CylinderGeometry(0.008, 0.01, tall + 0.2, 6), cane)
      wand.position.set(x, y + tall / 2 - 0.1, z)
      wand.rotation.set((random() - 0.5) * 0.14, 0, (random() - 0.5) * 0.14)
      wand.castShadow = true
      this.group.add(wand)
      this.owned.push(wand.geometry)
      const start = positions.length / 3
      const columns = 6
      for (let row = 0; row <= 1; row += 1) {
        for (let c = 0; c <= columns; c += 1) {
          const u = c / columns
          // A pennant: full height at the wand, narrowing to a point.
          positions.push(x, y + tall - 0.03 - row * 0.17 * (1 - u) - u * 0.085, z)
          uvs.push(u, row)
          seeds.push(i * 1.7)
        }
      }
      for (let c = 0; c < columns; c += 1) {
        const a = start + c
        index.push(a, a + columns + 1, a + 1, a + 1, a + columns + 1, a + columns + 2)
      }
    })
    flagGeometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
    flagGeometry.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2))
    flagGeometry.setAttribute('aSeed', new BufferAttribute(new Float32Array(seeds), 1))
    flagGeometry.setIndex(index)
    this.flags = new ShaderMaterial({
      side: DoubleSide,
      fog: true,
      uniforms: {
        ...UniformsUtils.clone(UniformsLib.fog),
        uTime: { value: 0 },
        uWind: { value: 1 },
        uLight: { value: new Color() },
      },
      vertexShader: /* glsl */ `
        attribute float aSeed;
        uniform float uTime;
        uniform float uWind;
        varying float vShade;
        #include <fog_pars_vertex>
        void main() {
          vec3 p = position;
          float reach = uv.x * 0.34;
          float wave = sin(uv.x * 7.0 - uTime * (5.0 + uWind * 3.0) + aSeed) * 0.035 * uv.x * (0.6 + uWind);
          // Flags stream downwind.
          p.x += reach * 0.82 + wave * 0.57;
          p.z += reach * 0.57 - wave * 0.82;
          p.y -= uv.x * uv.x * 0.06 / (0.5 + uWind);
          vShade = 0.75 + wave * 6.0;
          vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uLight;
        varying float vShade;
        #include <fog_pars_fragment>
        void main() {
          gl_FragColor = vec4(vec3(0.95, 0.2, 0.08) * (uLight + 0.07) * vShade, 1.0);
          #include <fog_fragment>
        }
      `,
    })
    const flagMesh = new Mesh(flagGeometry, this.flags)
    flagMesh.frustumCulled = false
    this.group.add(flagMesh)
    this.owned.push(flagGeometry, this.flags)
  }

  update(time: number, wind: number, lamp: Color, lampPower: number, ambient: Color) {
    this.lantern.color.copy(lamp).multiplyScalar(2 + lampPower * 9)
    this.rotor.rotation.y = -time * (2.2 + wind * 5)
    this.vane.rotation.y = -0.96 + Math.sin(time * 0.7) * 0.12 + Math.sin(time * 1.9) * 0.04
    // One short flash every couple of seconds.
    const blink = Math.max(0, 1 - ((time % 2.4) / 0.14))
    this.beacon.color.setRGB(0.25 + blink * 9, 0.02 + blink * 0.6, 0.02 + blink * 0.3)
    this.flags.uniforms.uTime.value = time
    this.flags.uniforms.uWind.value = wind
    this.flags.uniforms.uLight.value.copy(ambient)
  }

  dispose() {
    for (const item of this.owned) item.dispose()
  }
}
