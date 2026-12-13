import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  DataTexture,
  Group,
  type Material,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PointLight,
  RepeatWrapping,
  RGBAFormat,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
} from 'three'
import { damp, fbm2 } from './util'

export const CORE_DAYS = 14
const LENGTH = 2.24
const RADIUS = 0.088
const HEIGHT = 0.74

/** A soft cloudy texture, for the frost on a surface of ice. */
function frost(size: number) {
  const data = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      // Sampled on a torus, so the texture tiles without a seam.
      const u = (x / size) * Math.PI * 2
      const v = (y / size) * Math.PI * 2
      const n = fbm2(Math.cos(u) * 1.4 + Math.sin(v) * 0.6 + 4, Math.sin(u) * 1.4 + Math.cos(v) * 2.2 + 9, 4, 71)
      const value = Math.round(Math.min(1, Math.max(0, (n - 0.25) * 1.9)) * 255)
      data.set([value, value, value, 255], (y * size + x) * 4)
    }
  }
  const texture = new DataTexture(data, size, size, RGBAFormat)
  texture.wrapS = RepeatWrapping
  texture.wrapT = RepeatWrapping
  texture.needsUpdate = true
  return texture
}

/**
 * The record of the last two weeks, as a core drilled from the ice: one band
 * for each day, glowing warmer the longer the heat ran.
 */
export class IceCore {
  readonly group = new Group()
  private readonly bands: Array<{ mesh: Mesh<CylinderGeometry, ShaderMaterial>; glow: number }> = []
  private readonly owned: Array<{ dispose: () => void }> = []
  private readonly local = new Vector3()

  constructor(x: number, y: number, z: number, angle: number, glass: boolean) {
    const add = <T extends Mesh>(mesh: T) => {
      this.group.add(mesh)
      this.owned.push(mesh.geometry, mesh.material as Material)
      return mesh
    }
    const texture = frost(128)
    texture.repeat.set(3, 1)
    this.owned.push(texture)
    const ice = glass
      ? new MeshPhysicalMaterial({
          color: '#eef8ff',
          roughness: 0.34,
          specularIntensity: 0.55,
          roughnessMap: texture,
          bumpMap: texture,
          bumpScale: 0.6,
          metalness: 0,
          transmission: 1,
          thickness: 0.16,
          ior: 1.31,
          attenuationColor: new Color('#9fd6ff'),
          attenuationDistance: 0.5,
          envMapIntensity: 0.9,
        })
      : new MeshPhysicalMaterial({
          color: '#cfe9ff',
          roughness: 0.2,
          roughnessMap: texture,
          transparent: true,
          opacity: 0.34,
          depthWrite: false,
          envMapIntensity: 2,
        })
    const coreGeometry = new CylinderGeometry(RADIUS, RADIUS, LENGTH, 56, 1)
    coreGeometry.rotateZ(Math.PI / 2)
    const core = add(new Mesh(coreGeometry, ice))
    core.position.y = HEIGHT
    core.renderOrder = 2
    core.castShadow = true

    // What each day left behind, sealed inside.
    const step = LENGTH / CORE_DAYS
    for (let day = 0; day < CORE_DAYS; day += 1) {
      const geometry = new CylinderGeometry(RADIUS * 0.56, RADIUS * 0.56, step * 0.82, 24, 1)
      geometry.rotateZ(Math.PI / 2)
      // Lit from within: brightest through the middle, and layered like the snowfall that made it.
      const material = new ShaderMaterial({
        uniforms: { uColor: { value: new Color() } },
        vertexShader: /* glsl */ `
          varying vec3 vNormal;
          varying vec3 vView;
          varying float vAlong;
          void main() {
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vNormal = normalMatrix * normal;
            vView = -mv.xyz;
            vAlong = position.x;
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform vec3 uColor;
          varying vec3 vNormal;
          varying vec3 vView;
          varying float vAlong;
          void main() {
            float facing = clamp(dot(normalize(vNormal), normalize(vView)), 0.0, 1.0);
            float layers = 0.8 + 0.2 * sin(vAlong * 310.0 + sin(vAlong * 83.0) * 2.4);
            gl_FragColor = vec4(uColor * (0.2 + 1.0 * facing * facing) * layers, 1.0);
          }
        `,
      })
      const mesh = new Mesh(geometry, material)
      mesh.position.set(-LENGTH / 2 + step * (day + 0.5), HEIGHT, 0)
      this.group.add(mesh)
      this.owned.push(geometry, material)
      this.bands.push({ mesh, glow: 0 })
    }

    // The saw cuts between one day and the next, frosted white.
    const cut = new MeshStandardMaterial({ color: '#f4f9ff', roughness: 0.9, emissive: '#6f8fb8', emissiveIntensity: 0.12 })
    this.owned.push(cut)
    for (let day = 0; day <= CORE_DAYS; day += 1) {
      const geometry = new CylinderGeometry(RADIUS * 1.012, RADIUS * 1.012, day % 7 === 0 ? 0.008 : 0.0035, 40, 1, true)
      geometry.rotateZ(Math.PI / 2)
      const ring = new Mesh(geometry, cut)
      ring.position.set(-LENGTH / 2 + step * day, HEIGHT, 0)
      this.group.add(ring)
      this.owned.push(geometry)
    }

    // A cradle of two trestles.
    const metal = new MeshStandardMaterial({ color: '#b08f66', metalness: 0, roughness: 0.78 })
    const snow = new MeshStandardMaterial({ color: '#e9f0f7', roughness: 0.95 })
    this.owned.push(metal, snow)
    for (const at of [-0.72, 0.72]) {
      for (const lean of [-1, 1]) {
        const leg = add(new Mesh(new BoxGeometry(0.035, 0.86, 0.035), metal))
        leg.position.set(at, 0.36, lean * 0.14)
        leg.rotation.x = lean * 0.36
        leg.castShadow = true
      }
      const saddle = add(new Mesh(new BoxGeometry(0.07, 0.03, 0.3), metal))
      saddle.position.set(at, HEIGHT - RADIUS - 0.02, 0)
      const cap = add(new Mesh(new SphereGeometry(1, 12, 6), snow))
      cap.scale.set(0.05, 0.016, 0.1)
      cap.position.set(at, HEIGHT - RADIUS + 0.004, 0.13)
    }
    // A storm lantern left in the snow behind it, to read the core by.
    const lantern = new Group()
    lantern.position.set(-0.5, 0.02, -0.72)
    const body = new Mesh(new CylinderGeometry(0.055, 0.065, 0.05, 18), metal)
    body.position.y = 0.025
    const flame = new Mesh(new CylinderGeometry(0.04, 0.045, 0.13, 18), new MeshBasicMaterial({ color: new Color(2.4, 1.15, 0.42), fog: false }))
    flame.position.y = 0.115
    const lid = new Mesh(new CylinderGeometry(0.02, 0.06, 0.04, 18), metal)
    lid.position.y = 0.2
    lantern.add(body, flame, lid)
    this.owned.push(body.geometry, flame.geometry, flame.material, lid.geometry)
    const glow = new PointLight('#ffb066', 0.85, 5.5, 2)
    glow.position.set(0, 0.2, 0)
    lantern.add(glow)
    this.group.add(lantern)

    this.group.position.set(x, y, z)
    this.group.rotation.y = angle
  }

  /** `days` runs oldest to newest, each 0..1. `colour` gives the tint for a day's warmth. */
  update(dt: number, days: number[], picked: number | null, colour: (value: number, out: Color) => Color) {
    this.bands.forEach((band, day) => {
      const value = days[day] ?? 0
      const lift = picked === null ? 1 : picked === day ? 1.9 : 0.42
      band.glow = damp(band.glow, (0.22 + value * 1.3) * lift, 6, dt)
      colour(value, band.mesh.material.uniforms.uColor.value).multiplyScalar(band.glow)
    })
  }

  /** A point just above the middle of a day's band, in the world. */
  dayAt(day: number, out: Vector3) {
    const step = LENGTH / CORE_DAYS
    this.local.set(-LENGTH / 2 + step * (day + 0.5), HEIGHT + RADIUS, 0)
    return out.copy(this.local).applyMatrix4(this.group.matrixWorld)
  }

  dispose() {
    for (const item of this.owned) item.dispose()
  }
}
