import { type PerspectiveCamera, Vector3 } from 'three'
import { clamp, lerp, smoothstep } from './util'

/**
 * One camera position. A story chapter has two: `wide` for a screen that is
 * wider than it is tall, and `tall` for a phone held upright, where the
 * subject sits in the upper part of the screen and the controls below it.
 */
export interface Shot {
  pos: [number, number, number]
  look: [number, number, number]
  /** Vertical field of view, degrees. */
  fov: number
  /** How strongly things off the plane of focus blur. 0 is everything sharp. */
  aperture: number
  /** Moves the whole picture across the screen, as a fraction of its size: +x is right, +y is up. */
  shift: [number, number]
}

export interface Framing {
  wide: Shot
  tall: Shot
}

interface Pose {
  pos: Vector3
  look: Vector3
  fov: number
  aperture: number
  shiftX: number
  shiftY: number
}

const pose = (): Pose => ({ pos: new Vector3(), look: new Vector3(), fov: 40, aperture: 0, shiftX: 0, shiftY: 0 })

function catmull(a: number, b: number, c: number, d: number, t: number) {
  const t2 = t * t
  const t3 = t2 * t
  return 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (3 * b - a - 3 * c + d) * t3)
}

/** The camera rests for the first and last part of each stretch between two chapters. */
export const REST = 0.2

export function travel(t: number) {
  const x = clamp((t - REST) / (1 - REST * 2))
  return x * x * x * (x * (x * 6 - 15) + 10)
}

export class Rig {
  /** Distance from the camera to what it is looking at, for focus. */
  focus = 10
  aperture = 0
  private readonly framings: Framing[]
  private readonly poses: Pose[]
  private readonly current = pose()
  private readonly right = new Vector3()
  private readonly up = new Vector3()
  private readonly forward = new Vector3()
  private readonly eye = new Vector3()
  private readonly pointer = { x: 0, y: 0 }

  constructor(framings: Framing[]) {
    this.framings = framings
    this.poses = framings.map(pose)
  }

  private blend(tall: number) {
    this.framings.forEach((framing, i) => {
      const out = this.poses[i]
      const a = framing.wide
      const b = framing.tall
      out.pos.set(lerp(a.pos[0], b.pos[0], tall), lerp(a.pos[1], b.pos[1], tall), lerp(a.pos[2], b.pos[2], tall))
      out.look.set(lerp(a.look[0], b.look[0], tall), lerp(a.look[1], b.look[1], tall), lerp(a.look[2], b.look[2], tall))
      out.fov = lerp(a.fov, b.fov, tall)
      out.aperture = lerp(a.aperture, b.aperture, tall)
      out.shiftX = lerp(a.shift[0], b.shift[0], tall)
      out.shiftY = lerp(a.shift[1], b.shift[1], tall)
    })
  }

  /**
   * Places the camera for a point in the story. `progress` counts chapters:
   * 2.5 is halfway between the third and the fourth.
   */
  apply(
    camera: PerspectiveCamera,
    progress: number,
    width: number,
    height: number,
    time: number,
    pointer: { x: number; y: number },
    dt: number,
    ground: (x: number, z: number) => number,
  ) {
    const aspect = width / height
    this.blend(smoothstep(1.12, 0.78, aspect))
    const last = this.poses.length - 1
    const p = clamp(progress, 0, last)
    const index = Math.min(Math.floor(p), last - 1)
    const t = travel(p - index)
    const at = (i: number) => this.poses[clamp(index + i, 0, last)]
    const [a, b, c, d] = [at(-1), at(0), at(1), at(2)]
    const out = this.current
    out.pos.set(
      catmull(a.pos.x, b.pos.x, c.pos.x, d.pos.x, t),
      catmull(a.pos.y, b.pos.y, c.pos.y, d.pos.y, t),
      catmull(a.pos.z, b.pos.z, c.pos.z, d.pos.z, t),
    )
    out.look.set(
      catmull(a.look.x, b.look.x, c.look.x, d.look.x, t),
      catmull(a.look.y, b.look.y, c.look.y, d.look.y, t),
      catmull(a.look.z, b.look.z, c.look.z, d.look.z, t),
    )
    out.fov = lerp(b.fov, c.fov, t)
    out.aperture = lerp(b.aperture, c.aperture, t)
    out.shiftX = lerp(b.shiftX, c.shiftX, t)
    out.shiftY = lerp(b.shiftY, c.shiftY, t)

    const distance = out.pos.distanceTo(out.look)
    this.forward.copy(out.look).sub(out.pos).normalize()
    this.right.crossVectors(this.forward, camera.up).normalize()
    this.up.crossVectors(this.right, this.forward)

    // A slow handheld drift, and a little parallax under the pointer.
    const rate = 1 - Math.exp(-3 * dt)
    this.pointer.x += (pointer.x - this.pointer.x) * rate
    this.pointer.y += (pointer.y - this.pointer.y) * rate
    const sway = distance * 0.011
    const dx = Math.sin(time * 0.21) * sway + Math.sin(time * 0.37 + 1.3) * sway * 0.4 + this.pointer.x * distance * 0.03
    const dy = Math.cos(time * 0.17 + 0.6) * sway * 0.7 + this.pointer.y * distance * 0.018
    this.eye.copy(out.pos).addScaledVector(this.right, dx).addScaledVector(this.up, dy)
    this.eye.y = Math.max(this.eye.y, ground(this.eye.x, this.eye.z) + 0.35)

    camera.position.copy(this.eye)
    camera.lookAt(out.look)
    camera.fov = out.fov
    camera.aspect = aspect
    camera.setViewOffset(width, height, -out.shiftX * width, out.shiftY * height, width, height)
    camera.updateMatrixWorld()
    this.focus = distance
    this.aperture = out.aperture
  }
}
