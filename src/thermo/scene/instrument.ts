import {
  BoxGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  InstancedMesh,
  LatheGeometry,
  type Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  PointLight,
  ShaderMaterial,
  Shape,
  SphereGeometry,
  SRGBColorSpace,
  TorusGeometry,
  Vector2,
  Vector3,
} from 'three'
import { damp } from './util'

/**
 * The thermostat itself, as a field instrument stood in the snow: a glass
 * column whose liquid shows the temperature indoors, and a brass collar that
 * slides to the temperature being asked for. One side of the scale reads
 * Celsius and the other Fahrenheit, as on any thermometer.
 */
export const SCALE_MIN = 10
export const SCALE_MAX = 30
const Y_MIN = 0.66
const PER_DEGREE = 0.1
const NUMERAL_WIDTH = 0.086
const FONT = '"Hanken Grotesk Variable", "Segoe UI", system-ui, sans-serif'

export const heightOf = (celsius: number) => Y_MIN + (celsius - SCALE_MIN) * PER_DEGREE

export interface InstrumentState {
  target: number
  indoor: number
  min: number
  max: number
  fahrenheit: boolean
  accent: Color
  liquid: Color
}

export class Instrument {
  readonly group = new Group()
  readonly light = new PointLight('#ffffff', 0, 6, 2)
  /** Where the collar is, in the world, for anything that wants to point at it. */
  readonly collarAt = new Vector3()
  private readonly collar = new Group()
  private readonly column: Mesh
  private readonly meniscus: Mesh
  private readonly liquid: ShaderMaterial
  private readonly marker: MeshBasicMaterial
  private readonly clampMin: Mesh
  private readonly clampMax: Mesh
  private readonly celsius: Mesh<PlaneGeometry, MeshBasicMaterial>
  private readonly fahrenheit: Mesh<PlaneGeometry, MeshBasicMaterial>
  private readonly owned: Array<{ dispose: () => void }> = []
  private level = 0
  private target = 0
  private velocity = 0
  private settled = false

  constructor(x: number, y: number, z: number, glass: boolean) {
    const add = <T extends Mesh>(mesh: T, parent: Group = this.group) => {
      parent.add(mesh)
      this.owned.push(mesh.geometry, mesh.material as Material)
      return mesh
    }
    // Metals are kept partly matt: under a night sky a pure mirror has nothing to show.
    const metal = new MeshPhysicalMaterial({ color: '#34404f', metalness: 0.55, roughness: 0.46, clearcoat: 0.3, clearcoatRoughness: 0.35 })
    const brass = new MeshStandardMaterial({ color: '#dfae6c', metalness: 0.7, roughness: 0.3 })
    const steel = new MeshStandardMaterial({ color: '#c3ccd8', metalness: 0.65, roughness: 0.34 })
    const enamel = new MeshPhysicalMaterial({ color: '#f1f3f1', metalness: 0, roughness: 0.38, clearcoat: 0.6, clearcoatRoughness: 0.25 })
    const ink = new MeshStandardMaterial({ color: '#17212d', roughness: 0.6 })
    const snow = new MeshStandardMaterial({ color: '#e9f0f7', roughness: 0.95 })
    this.owned.push(metal, brass, steel, snow, enamel, ink)

    // Footing and spine.
    const plinth = add(new Mesh(new CylinderGeometry(0.33, 0.39, 0.24, 56), metal))
    plinth.position.y = 0.1
    const rim = add(new Mesh(new TorusGeometry(0.33, 0.011, 12, 72), brass))
    rim.rotation.x = Math.PI / 2
    rim.position.y = 0.222

    const plate = new Shape()
    const w = 0.275
    const d = 0.034
    const r = 0.028
    plate.moveTo(-w + r, -d)
    plate.lineTo(w - r, -d)
    plate.quadraticCurveTo(w, -d, w, -d + r)
    plate.lineTo(w, d - r)
    plate.quadraticCurveTo(w, d, w - r, d)
    plate.lineTo(-w + r, d)
    plate.quadraticCurveTo(-w, d, -w, d - r)
    plate.lineTo(-w, -d + r)
    plate.quadraticCurveTo(-w, -d, -w + r, -d)
    const spineGeometry = new ExtrudeGeometry(plate, {
      depth: 2.72,
      bevelEnabled: true,
      bevelSize: 0.006,
      bevelThickness: 0.006,
      bevelSegments: 3,
      curveSegments: 10,
    })
    spineGeometry.rotateX(-Math.PI / 2)
    const spine = add(new Mesh(spineGeometry, metal))
    spine.position.set(0, 0.2, -0.1)
    spine.castShadow = true
    plinth.castShadow = true
    // The scale is fired onto a white enamel plate set into the spine.
    const scalePlate = add(new Mesh(new BoxGeometry(w * 2 - 0.04, 2.5, 0.006), enamel))
    scalePlate.position.set(0, heightOf(20) + 0.02, -0.1 + d + 0.007)
    const face = -0.1 + d + 0.0112

    // A cup under the bulb and a cap over the top of the tube, both fixed to the spine.
    const cup = add(new Mesh(new CylinderGeometry(0.168, 0.12, 0.09, 40, 1, true), steel))
    cup.position.set(0, 0.3, 0)
    const cap = add(new Mesh(new CylinderGeometry(0.07, 0.07, 0.07, 32), steel))
    cap.position.set(0, 2.9, 0)
    const arm = add(new Mesh(new BoxGeometry(0.09, 0.05, 0.11), steel))
    arm.position.set(0, 2.9, -0.06)

    // Glass: a bulb drawn up into a long tube.
    const profile: Vector2[] = []
    const bulb = 0.152
    const bore = 0.056
    for (let i = 0; i <= 20; i += 1) {
      const a = -Math.PI / 2 + (i / 20) * (Math.PI * 0.78)
      profile.push(new Vector2(Math.max(Math.cos(a) * bulb, 0.0005), 0.44 + Math.sin(a) * bulb))
    }
    for (let i = 1; i <= 8; i += 1) {
      const t = i / 8
      const from = profile[20]
      const ease = t * t * (3 - 2 * t)
      profile.push(new Vector2(from.x + (bore - from.x) * ease, from.y + (0.66 - from.y) * t))
    }
    profile.push(new Vector2(bore, 2.8))
    for (let i = 1; i <= 8; i += 1) {
      const a = (i / 8) * (Math.PI / 2)
      profile.push(new Vector2(Math.max(Math.cos(a) * bore, 0.0005), 2.8 + Math.sin(a) * bore))
    }
    const glassMaterial = glass
      ? new MeshPhysicalMaterial({
          color: '#f2f9ff',
          metalness: 0,
          roughness: 0.04,
          transmission: 1,
          thickness: 0.06,
          ior: 1.48,
          attenuationColor: new Color('#cfe9ff'),
          attenuationDistance: 0.9,
          specularIntensity: 1,
          envMapIntensity: 1.6,
        })
      : new MeshPhysicalMaterial({
          color: '#cfe6ff',
          metalness: 0,
          roughness: 0.05,
          transparent: true,
          opacity: 0.2,
          depthWrite: false,
          envMapIntensity: 2,
        })
    const tube = add(new Mesh(new LatheGeometry(profile, 48), glassMaterial))
    tube.renderOrder = 2

    // The liquid.
    // Dyed spirit behind glass: bright through its middle, darker toward its edges.
    this.liquid = new ShaderMaterial({
      uniforms: { uColor: { value: new Color() } },
      vertexShader: /* glsl */ `
        varying vec3 vNormal;
        varying vec3 vView;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vNormal = normalMatrix * normal;
          vView = -mv.xyz;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        varying vec3 vNormal;
        varying vec3 vView;
        void main() {
          float facing = clamp(dot(normalize(vNormal), normalize(vView)), 0.0, 1.0);
          gl_FragColor = vec4(uColor * (0.3 + 0.95 * facing * facing), 1.0);
        }
      `,
    })
    this.owned.push(this.liquid)
    const pool = new Mesh(new SphereGeometry(0.128, 32, 20), this.liquid)
    pool.position.y = 0.44
    this.group.add(pool)
    this.owned.push(pool.geometry)
    const columnGeometry = new CylinderGeometry(0.035, 0.035, 1, 24, 1, true)
    columnGeometry.translate(0, 0.5, 0)
    this.column = new Mesh(columnGeometry, this.liquid)
    this.column.position.y = 0.5
    this.meniscus = new Mesh(new SphereGeometry(0.035, 20, 12), this.liquid)
    this.group.add(this.column, this.meniscus)
    this.owned.push(columnGeometry, this.meniscus.geometry)

    // Graduations cut into the spine: Celsius on the right, Fahrenheit on the left.
    const marks: Array<{ x: number; y: number; length: number }> = []
    for (let half = SCALE_MIN * 2; half <= SCALE_MAX * 2; half += 1) {
      const value = half / 2
      const length = value % 5 === 0 ? 0.078 : value % 1 === 0 ? 0.046 : 0.026
      marks.push({ x: 0.085 + length / 2, y: heightOf(value), length })
    }
    for (let f = 50; f <= 86; f += 1) {
      const length = f % 10 === 0 ? 0.078 : f % 5 === 0 ? 0.05 : 0.026
      marks.push({ x: -(0.085 + length / 2), y: heightOf(((f - 32) * 5) / 9), length })
    }
    const ticks = new InstancedMesh(new BoxGeometry(1, 0.0046, 0.002), ink, marks.length)
    const matrix = new Matrix4()
    marks.forEach((mark, i) => {
      matrix.makeScale(mark.length, 1, 1).setPosition(mark.x, mark.y, face)
      ticks.setMatrixAt(i, matrix)
    })
    this.group.add(ticks)
    this.owned.push(ticks.geometry)

    // Numerals, drawn once the typeface has loaded.
    const numerals = (align: 'left' | 'right') => {
      const material = new MeshBasicMaterial({ transparent: true, depthWrite: false, color: '#111a25' })
      const mesh = add(new Mesh(new PlaneGeometry(NUMERAL_WIDTH, 2.3), material))
      mesh.position.set(align === 'right' ? 0.212 : -0.212, heightOf(20) + 0.02, face + 0.0015)
      return mesh
    }
    this.celsius = numerals('right')
    this.fahrenheit = numerals('left')
    this.paint()
    if (typeof document !== 'undefined' && document.fonts?.load) {
      void document.fonts.load(`600 40px ${FONT}`).then(() => this.paint(), () => {})
    }

    // The collar that marks the temperature asked for.
    const ring = add(new Mesh(new TorusGeometry(0.074, 0.017, 18, 56), brass), this.collar)
    ring.rotation.x = Math.PI / 2
    const band = add(new Mesh(new CylinderGeometry(0.079, 0.079, 0.02, 48, 1, true), steel), this.collar)
    band.position.y = 0.028
    const band2 = add(new Mesh(new CylinderGeometry(0.079, 0.079, 0.02, 48, 1, true), steel), this.collar)
    band2.position.y = -0.028
    this.marker = new MeshBasicMaterial({ color: '#ffffff', fog: false })
    this.owned.push(this.marker)
    const glow = add(new Mesh(new TorusGeometry(0.094, 0.0038, 8, 64), this.marker), this.collar)
    glow.rotation.x = Math.PI / 2
    for (const side of [-1, 1]) {
      const pointer = add(new Mesh(new BoxGeometry(0.09, 0.008, 0.008), this.marker), this.collar)
      pointer.position.set(side * 0.128, 0, face + 0.004)
    }
    this.group.add(this.collar)

    // Stops at the lowest and highest temperature the house allows.
    const stop = () => {
      const mesh = add(new Mesh(new TorusGeometry(0.064, 0.0055, 10, 48), steel))
      mesh.rotation.x = Math.PI / 2
      return mesh
    }
    this.clampMin = stop()
    this.clampMax = stop()

    // Snow where it would settle.
    const drift = add(new Mesh(new SphereGeometry(1, 24, 12), snow))
    drift.scale.set(0.25, 0.05, 0.06)
    drift.position.set(0, 2.94, -0.1)
    const heap = add(new Mesh(new SphereGeometry(1, 28, 14), snow))
    heap.scale.set(0.5, 0.1, 0.44)
    heap.position.set(0.05, 0.03, -0.12)

    this.light.position.set(0, 1.4, 0.7)
    this.group.add(this.light)
    this.group.position.set(x, y, z)
    this.group.rotation.y = 0.36
  }

  /** Draws the numbers for both scales. */
  private paint() {
    const draw = (mesh: Mesh<PlaneGeometry, MeshBasicMaterial>, values: Array<[number, string]>, align: 'left' | 'right', unit: string) => {
      const canvas = document.createElement('canvas')
      canvas.height = 4096
      const k = canvas.height / 2.3
      canvas.width = Math.ceil(NUMERAL_WIDTH * k)
      const context = canvas.getContext('2d')
      if (!context) return
      const middle = heightOf(20) + 0.02
      context.fillStyle = '#ffffff'
      context.textBaseline = 'middle'
      context.textAlign = align === 'right' ? 'left' : 'right'
      const edge = align === 'right' ? 6 : canvas.width - 6
      context.font = `600 ${Math.round(0.05 * k)}px ${FONT}`
      for (const [celsius, label] of values) {
        context.fillText(label, edge, canvas.height / 2 - (heightOf(celsius) - middle) * k)
      }
      context.font = `500 ${Math.round(0.036 * k)}px ${FONT}`
      context.globalAlpha = 0.75
      context.fillText(unit, edge, canvas.height / 2 - (heightOf(SCALE_MAX) + 0.085 - middle) * k)
      const texture = new CanvasTexture(canvas)
      texture.colorSpace = SRGBColorSpace
      texture.anisotropy = 8
      mesh.material.map?.dispose()
      mesh.material.map = texture
      mesh.material.needsUpdate = true
    }
    draw(this.celsius, [10, 15, 20, 25, 30].map(value => [value, String(value)]), 'right', '°C')
    draw(this.fahrenheit, [50, 60, 70, 80].map(value => [((value - 32) * 5) / 9, String(value)]), 'left', '°F')
  }

  update(dt: number, time: number, state: InstrumentState) {
    if (!this.settled) {
      this.level = state.indoor
      this.target = state.target
      this.settled = true
    }
    // The collar has weight: it overshoots a little and settles.
    const pull = (state.target - this.target) * 90 - this.velocity * 13
    this.velocity += pull * dt
    this.target += this.velocity * dt
    this.level = damp(this.level, state.indoor, 1.6, dt)

    const top = heightOf(Math.min(Math.max(this.level, SCALE_MIN - 0.6), SCALE_MAX + 0.4))
    this.column.scale.y = Math.max(top - 0.5, 0.01)
    this.meniscus.position.y = top
    this.collar.position.y = heightOf(Math.min(Math.max(this.target, SCALE_MIN), SCALE_MAX))
    this.clampMin.position.y = heightOf(state.min) - 0.05
    this.clampMax.position.y = heightOf(state.max) + 0.05

    const breathe = 1 + Math.sin(time * 1.7) * 0.05
    this.liquid.uniforms.uColor.value.copy(state.liquid).multiplyScalar(1.7 * breathe)
    this.marker.color.copy(state.accent).multiplyScalar(2.6)
    this.light.color.copy(state.liquid)
    this.light.intensity = 0.42 * breathe
    this.light.position.y = Math.min(top, 2.2)
    this.celsius.material.opacity = state.fahrenheit ? 0.42 : 1
    this.fahrenheit.material.opacity = state.fahrenheit ? 1 : 0.42
    this.collar.getWorldPosition(this.collarAt)
  }

  dispose() {
    for (const item of this.owned) item.dispose()
    this.celsius.material.map?.dispose()
    this.fahrenheit.material.map?.dispose()
  }
}
