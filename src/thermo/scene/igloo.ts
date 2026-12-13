import {
  BufferAttribute,
  BufferGeometry,
  type Color,
  DoubleSide,
  Mesh,
  MeshStandardMaterial,
  ShaderMaterial,
  UniformsLib,
  UniformsUtils,
  Vector3,
  type Vector4,
} from 'three'
import { noiseGlsl } from './glsl'
import { type CampLayout, type DomeSpec, MAX_DOMES, type Passage } from './layout'
import { noise2, seeded, TAU } from './util'

/**
 * The domes are built the way a real one is: blocks cut from wind-packed snow,
 * laid in one rising spiral that leans inward until a last block closes the top.
 * Every block is its own rounded, slightly uneven solid, so the seams between
 * them are real gaps that the lamplight inside can show through.
 */

interface Sink {
  positions: number[]
  normals: number[]
  /** x: 0 at a block's edge rising to 1 in its face. y: a random value per block. z: 1 on faces turned to the lamp. w: dome index. */
  block: number[]
  indices: number[]
}

interface BlockOptions {
  dome: number
  random: number
  /** Leave out the face turned to the room, where nothing can see it. */
  skipInner: boolean
  bevel: number
  detail: number
  /** Moves a finished vertex, for cutting the doorway through the wall. */
  carve?: (point: Vector3) => void
}

const corner = new Vector3()
const jx = new Vector3()
const jy = new Vector3()
const jz = new Vector3()
const world = new Vector3()
const normal = new Vector3()
const scratch = new Vector3()
const centre = new Vector3()

/** Points along one axis of a block, in metres from its centre: a rounded edge at each end and even steps between. */
function axisSamples(half: number, bevel: number, inner: number) {
  const r = Math.min(bevel, half * 0.45)
  const flat = half - r
  const samples = [-half, -flat - r * 0.414, -flat]
  for (let i = 1; i < inner; i += 1) samples.push(-flat + (2 * flat * i) / inner)
  samples.push(flat, flat + r * 0.414, half)
  return { samples, r }
}

/**
 * Adds one block. `corners` are its eight corners, indexed x + 2y + 4z, where
 * x runs along the course, y from the room side to the weather side, and z up
 * the wall. The block is a rounded box bent to fit those corners.
 */
function addBlock(sink: Sink, corners: Vector3[], options: BlockOptions) {
  const half = [
    (corners[1].distanceTo(corners[0]) + corners[7].distanceTo(corners[6])) / 4,
    (corners[2].distanceTo(corners[0]) + corners[7].distanceTo(corners[5])) / 4,
    (corners[4].distanceTo(corners[0]) + corners[7].distanceTo(corners[3])) / 4,
  ]
  if (Math.min(half[0], half[1], half[2]) < 0.015) return
  const axes = [
    axisSamples(half[0], options.bevel, options.detail + 1),
    axisSamples(half[1], options.bevel, 1),
    axisSamples(half[2], options.bevel, options.detail),
  ]
  const r = Math.min(axes[0].r, axes[1].r, axes[2].r)

  // Is the bent box right-handed? If not, every face is wound the other way.
  jx.copy(corners[1]).sub(corners[0])
  jy.copy(corners[2]).sub(corners[0])
  jz.copy(corners[4]).sub(corners[0])
  const flipped = scratch.copy(jx).cross(jy).dot(jz) < 0

  const local = [0, 0, 0]
  const core = [0, 0, 0]
  const dir = [0, 0, 0]
  const faces: Array<[number, number, number]> = [[0, 1, 2], [1, 2, 0], [2, 0, 1]]
  for (const [ua, va, wa] of faces) {
    for (const sign of [-1, 1]) {
      if (options.skipInner && wa === 1 && sign === -1) continue
      const us = axes[ua].samples
      const vs = axes[va].samples
      const start = sink.positions.length / 3
      for (const v of vs) {
        for (const u of us) {
          local[ua] = u
          local[va] = v
          local[wa] = sign * half[wa]
          let length = 0
          for (let a = 0; a < 3; a += 1) {
            const flat = half[a] - r
            core[a] = Math.min(flat, Math.max(-flat, local[a]))
            dir[a] = local[a] - core[a]
            length += dir[a] * dir[a]
          }
          length = Math.sqrt(length) || 1
          const qx = (core[0] + (dir[0] / length) * r) / half[0]
          const qy = (core[1] + (dir[1] / length) * r) / half[1]
          const qz = (core[2] + (dir[2] / length) * r) / half[2]

          world.set(0, 0, 0)
          jx.set(0, 0, 0)
          jy.set(0, 0, 0)
          jz.set(0, 0, 0)
          for (let c = 0; c < 8; c += 1) {
            const sx = c & 1 ? 1 : -1
            const sy = c & 2 ? 1 : -1
            const sz = c & 4 ? 1 : -1
            const wx = (1 + sx * qx) / 2
            const wy = (1 + sy * qy) / 2
            const wz = (1 + sz * qz) / 2
            corner.copy(corners[c])
            world.addScaledVector(corner, wx * wy * wz)
            jx.addScaledVector(corner, (sx / 2) * wy * wz / half[0])
            jy.addScaledVector(corner, wx * (sy / 2) * wz / half[1])
            jz.addScaledVector(corner, wx * wy * (sz / 2) / half[2])
          }
          // A normal follows the inverse transpose of the bend.
          normal.set(0, 0, 0)
          normal.addScaledVector(scratch.copy(jy).cross(jz), dir[0] / length)
          normal.addScaledVector(scratch.copy(jz).cross(jx), dir[1] / length)
          normal.addScaledVector(scratch.copy(jx).cross(jy), dir[2] / length)
          if (flipped) normal.negate()
          normal.normalize()

          // Hand-cut snow is never quite flat.
          const wobble = noise2(world.x * 3.1 + world.y * 2.3, world.z * 3.1 - world.y * 1.7, 5) - 0.5
          world.addScaledVector(normal, wobble * 0.016)
          options.carve?.(world)

          sink.positions.push(world.x, world.y, world.z)
          sink.normals.push(normal.x, normal.y, normal.z)
          const broad = wa === 1
          const edge = broad ? Math.min(half[0] - Math.abs(local[0]), half[2] - Math.abs(local[2])) : 0
          sink.block.push(Math.min(edge / 0.1, 1), options.random, broad && sign === -1 ? 1 : 0, options.dome)
        }
      }
      const columns = us.length
      const outward = (sign > 0) !== flipped
      for (let j = 0; j < vs.length - 1; j += 1) {
        for (let i = 0; i < columns - 1; i += 1) {
          const a = start + j * columns + i
          const b = a + 1
          const c = a + columns
          const d = c + 1
          if (outward) sink.indices.push(a, b, c, b, d, c)
          else sink.indices.push(a, c, b, b, c, d)
        }
      }
    }
  }
}

function jitter(point: Vector3, random: () => number, amount: number) {
  point.x += (random() - 0.5) * amount
  point.y += (random() - 0.5) * amount
  point.z += (random() - 0.5) * amount
  return point
}

/** A point on a dome's wall, `depth` metres in from its weather side. */
function onDome(spec: DomeSpec, theta: number, phi: number, depth: number, out: Vector3) {
  const ch = Math.cos(phi)
  const sh = Math.sin(phi)
  const x = spec.radius * ch * Math.sin(theta)
  const y = spec.height * sh
  const z = spec.radius * ch * Math.cos(theta)
  scratch.set(x / (spec.radius * spec.radius), y / (spec.height * spec.height), z / (spec.radius * spec.radius)).normalize()
  return out.set(spec.x + x - scratch.x * depth, y - scratch.y * depth, spec.z + z - scratch.z * depth)
}

const CAP_FROM = (74 * Math.PI) / 180
const CAP_TO = (83.5 * Math.PI) / 180

function buildDome(
  sink: Sink,
  panes: Sink,
  spec: DomeSpec,
  index: number,
  detail: number,
  carve?: (point: Vector3) => void,
  blocked?: (x: number, y: number, z: number) => boolean,
) {
  const random = seeded(101 + index * 977)
  const rise = CAP_FROM / spec.courses
  const end = TAU * (spec.courses + 1)
  const baseLength = spec.main ? 0.78 : 0.66
  const seam = 0.011
  const corners = Array.from({ length: 8 }, () => new Vector3())
  const options = (rnd: number): BlockOptions => ({
    dome: index,
    random: rnd,
    skipInner: !spec.main,
    bevel: 0.034,
    detail,
    carve,
  })

  let turn = 0
  while (turn < end - 0.02) {
    const middle = Math.min(Math.max(rise * (turn / TAU) - rise / 2, 0), CAP_FROM)
    const around = spec.radius * Math.cos(middle)
    let span = (baseLength * (0.84 + random() * 0.32)) / around
    if (end - (turn + span) < span * 0.45) span = end - turn
    const gap = seam / around
    const rnd = random()
    const proud = (random() - 0.35) * 0.022
    for (let ix = 0; ix < 2; ix += 1) {
      const at = ix === 0 ? turn + gap : turn + span - gap
      const top = Math.min(Math.max(rise * (at / TAU), 0.035), CAP_FROM) - seam / spec.height
      const bottom = Math.min(Math.max(rise * (at / TAU) - rise, 0), top - 0.03) + (rise * (at / TAU) > rise ? seam / spec.height : 0)
      for (let iz = 0; iz < 2; iz += 1) {
        const phi = iz === 0 ? bottom : top
        jitter(onDome(spec, at, phi, spec.thickness, corners[ix + 4 * iz]), random, 0.02)
        jitter(onDome(spec, at, phi, -proud, corners[ix + 2 + 4 * iz]), random, 0.02)
      }
    }
    // A block that would stand in the doorway is simply not laid.
    centre.set(0, 0, 0)
    for (const point of corners) centre.addScaledVector(point, 1 / 8)
    if (!blocked?.(centre.x, centre.y, centre.z)) addBlock(sink, corners, options(rnd))
    turn += span
  }

  // The closing course, and the key block that locks the dome.
  const closing = spec.main ? 6 : 5
  const offset = random() * TAU
  for (let i = 0; i < closing; i += 1) {
    const from = offset + (TAU * i) / closing
    const to = offset + (TAU * (i + 1)) / closing
    const gap = seam / (spec.radius * Math.cos(CAP_FROM))
    for (let ix = 0; ix < 2; ix += 1) {
      const at = ix === 0 ? from + gap : to - gap
      for (let iz = 0; iz < 2; iz += 1) {
        const phi = iz === 0 ? CAP_FROM + seam / spec.height : CAP_TO
        jitter(onDome(spec, at, phi, spec.thickness, corners[ix + 4 * iz]), random, 0.015)
        jitter(onDome(spec, at, phi, 0, corners[ix + 2 + 4 * iz]), random, 0.015)
      }
    }
    addBlock(sink, corners, options(random()))
  }
  const size = spec.radius * Math.cos(CAP_TO) + 0.05
  const top = spec.height * Math.sin(CAP_TO)
  const twist = random() * TAU
  for (let c = 0; c < 8; c += 1) {
    // Its broad faces are the top and the underside, so "weather side" is up.
    const sx = c & 1 ? 1 : -1
    const upper = (c & 2) !== 0
    const sz = c & 4 ? 1 : -1
    const lx = sx * size * (upper ? 0.82 : 1.02)
    const ly = sz * size * (upper ? 0.82 : 1.02)
    corners[c].set(
      spec.x + lx * Math.cos(twist) - ly * Math.sin(twist),
      top + (upper ? 0.085 : -spec.thickness * 0.8),
      spec.z + lx * Math.sin(twist) + ly * Math.cos(twist),
    )
  }
  addBlock(sink, corners, { ...options(random()), skipInner: false })

  // A pane of clear lake ice set into the wall as a window.
  const half = 0.19 / (spec.radius * 0.8)
  const low = spec.main ? 0.5 : 0.56
  for (let ix = 0; ix < 2; ix += 1) {
    const at = spec.windowAngle + (ix === 0 ? -half : half)
    for (let iz = 0; iz < 2; iz += 1) {
      const phi = low + iz * (0.34 / spec.height)
      onDome(spec, at, phi, 0.12, corners[ix + 4 * iz])
      onDome(spec, at, phi, -0.035, corners[ix + 2 + 4 * iz])
    }
  }
  addBlock(panes, corners, { dome: index, random: random(), skipInner: true, bevel: 0.03, detail: 1 })
}

/** A point on the outline of a passage: `s` runs 0..1 from the foot of one wall, over the vault, to the foot of the other. */
function outline(passage: Passage, s: number, depth: number, out: { x: number; y: number }) {
  const arc = Math.PI * passage.half
  const total = passage.leg * 2 + arc
  const at = s * total
  if (at < passage.leg) {
    out.x = -(passage.half + depth)
    out.y = at
  } else if (at > passage.leg + arc) {
    out.x = passage.half + depth
    out.y = total - at
  } else {
    const angle = Math.PI - (at - passage.leg) / passage.half
    out.x = Math.cos(angle) * (passage.half + depth)
    out.y = passage.leg + Math.sin(angle) * (passage.half + depth)
  }
  return out
}

function buildPassage(sink: Sink, passage: Passage, index: number, dome: number, detail: number, entrance: boolean) {
  const random = seeded(7001 + index * 131)
  const length = Math.hypot(passage.bx - passage.ax, passage.bz - passage.az)
  const dx = (passage.bx - passage.ax) / length
  const dz = (passage.bz - passage.az) / length
  const rings = Math.max(2, Math.round(length / 0.52))
  const corners = Array.from({ length: 8 }, () => new Vector3())
  const point = { x: 0, y: 0 }
  const arc = Math.PI * passage.half
  const total = passage.leg * 2 + arc
  const place = (s: number, depth: number, along: number, out: Vector3) => {
    outline(passage, s, depth, point)
    // Across the passage is to the right of its direction of travel.
    return out.set(passage.ax + dx * along - dz * point.x, point.y, passage.az + dz * along + dx * point.x)
  }
  for (let ring = 0; ring < rings; ring += 1) {
    const from = (length * ring) / rings
    const to = (length * (ring + 1)) / rings
    // The mouth of the entrance is framed by a slightly heavier arch.
    const mouth = entrance && ring === rings - 1
    const wall = passage.wall + (mouth ? 0.07 : 0)
    const stones = ring % 2 === 0 ? 5 : 6
    const cuts: number[] = [0]
    if (passage.leg > 0.2) cuts.push(passage.leg / total)
    for (let i = 1; i < stones; i += 1) {
      const share = ring % 2 === 0 ? i / stones : (i - 0.5) / (stones - 1)
      cuts.push((passage.leg + arc * share) / total)
    }
    if (passage.leg > 0.2) cuts.push((passage.leg + arc) / total)
    cuts.push(1)
    for (let i = 0; i < cuts.length - 1; i += 1) {
      const gap = 0.011 / total
      const proud = (random() - 0.4) * 0.02 + (mouth ? 0.02 : 0)
      for (let ix = 0; ix < 2; ix += 1) {
        const s = ix === 0 ? cuts[i] + gap : cuts[i + 1] - gap
        for (let iz = 0; iz < 2; iz += 1) {
          const along = iz === 0 ? from + 0.011 : to - 0.011 + (mouth ? 0.05 : 0)
          jitter(place(s, 0, along, corners[ix + 4 * iz]), random, 0.016)
          jitter(place(s, wall + proud, along, corners[ix + 2 + 4 * iz]), random, 0.016)
        }
      }
      addBlock(sink, corners, { dome, random: random(), skipInner: !entrance, bevel: 0.03, detail })
    }
  }
}

/** The glowing skin behind the blocks, seen only through the seams. */
function buildLiner(sink: Sink, layout: CampLayout, inDoorway: (x: number, y: number, z: number) => boolean) {
  const point = new Vector3()
  layout.domes.forEach((spec, index) => {
    const start = sink.positions.length / 3
    const around = 40
    const up = 14
    for (let j = 0; j <= up; j += 1) {
      for (let i = 0; i <= around; i += 1) {
        onDome(spec, (TAU * i) / around, (Math.PI / 2) * (j / up) * 0.985, spec.thickness * 0.6, point)
        sink.positions.push(point.x, point.y, point.z)
        sink.normals.push(0, 1, 0)
        sink.block.push(0, 0, 0, index)
      }
    }
    for (let j = 0; j < up; j += 1) {
      for (let i = 0; i < around; i += 1) {
        const a = start + j * (around + 1) + i
        const quad = [a, a + 1, a + around + 1, a + around + 2]
        const cx = (sink.positions[a * 3] + sink.positions[quad[3] * 3]) / 2
        const cy = (sink.positions[a * 3 + 1] + sink.positions[quad[3] * 3 + 1]) / 2
        const cz = (sink.positions[a * 3 + 2] + sink.positions[quad[3] * 3 + 2]) / 2
        if (spec.main && inDoorway(cx, cy, cz)) continue
        sink.indices.push(quad[0], quad[1], quad[2], quad[1], quad[3], quad[2])
      }
    }
  })
  const o = { x: 0, y: 0 }
  layout.passages.forEach((passage, index) => {
    const start = sink.positions.length / 3
    const length = Math.hypot(passage.bx - passage.ax, passage.bz - passage.az)
    const dx = (passage.bx - passage.ax) / length
    const dz = (passage.bz - passage.az) / length
    const across = 16
    // Stop short of the mouth, so the skin is never seen end-on from outside.
    const reach = index === 0 ? length - 0.12 : length
    for (let j = 0; j <= 1; j += 1) {
      for (let i = 0; i <= across; i += 1) {
        outline(passage, i / across, passage.wall * 0.55, o)
        const along = j * reach
        sink.positions.push(passage.ax + dx * along - dz * o.x, o.y, passage.az + dz * along + dx * o.x)
        sink.normals.push(0, 1, 0)
        sink.block.push(0, 0, 0, index === 0 ? 0 : index)
      }
    }
    for (let i = 0; i < across; i += 1) {
      const a = start + i
      sink.indices.push(a, a + 1, a + across + 1, a + 1, a + across + 2, a + across + 1)
    }
  })
}

function toGeometry(sink: Sink) {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(sink.positions), 3))
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(sink.normals), 3))
  geometry.setAttribute('aBlock', new BufferAttribute(new Float32Array(sink.block), 4))
  geometry.setIndex(new BufferAttribute(new Uint32Array(sink.indices), 1))
  geometry.computeBoundingSphere()
  return geometry
}

const newSink = (): Sink => ({ positions: [], normals: [], block: [], indices: [] })

const blockVertex = /* glsl */ `
attribute vec4 aBlock;
uniform vec4 uDome[${MAX_DOMES}];
uniform vec3 uDomeColor[${MAX_DOMES}];
varying vec4 vBlock;
varying vec3 vLamp;
varying vec2 vLampAt;
varying vec3 vWPos;
varying vec3 vWNormal;
`

const blockFragmentPars = /* glsl */ `
uniform vec3 uKeyDir;
uniform vec3 uKeyColor;
uniform float uSparkle;
varying vec4 vBlock;
varying vec3 vLamp;
varying vec2 vLampAt;
varying vec3 vWPos;
varying vec3 vWNormal;
${noiseGlsl}
float grain(vec3 p) {
  return vnoise3(p * 15.0) * 0.6 + vnoise3(p * 46.0) * 0.4;
}
`

const blockNormal = /* glsl */ `
vec3 nW = normalize(vWNormal);
float camDist = length(cameraPosition - vWPos);
{
  // The sawn face of a snow block: a fine, soft grain.
  float fine = 1.0 - smoothstep(4.0, 22.0, camDist);
  if (fine > 0.0) {
    float e = 0.012;
    float g0 = grain(vWPos);
    vec3 grad = vec3(grain(vWPos + vec3(e, 0.0, 0.0)), grain(vWPos + vec3(0.0, e, 0.0)), grain(vWPos + vec3(0.0, 0.0, e))) - g0;
    grad -= nW * dot(grad, nW);
    nW = normalize(nW - grad / e * 0.009 * fine);
  }
}
normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz);
`

const blockEmissive = /* glsl */ `
{
  float seam = vBlock.x;
  // Thin snow at the edges of a block lets the most light through.
  float edge = 1.0 - smoothstep(0.0, 0.7, seam);
  float body = 0.075 + 0.1 * vBlock.y + 0.06 * vnoise3(vWPos * 2.6);
  float reach = exp(-abs(vWPos.y - 0.9) * 0.34);
  float glow = (edge * (0.2 + 0.2 * vBlock.y) + body * 1.9) * reach;
  // The room side is lit by the lamp itself: brightest near it, with the joints between blocks in shadow.
  float lampDist = length(vWPos - vec3(vLampAt.x, 1.1, vLampAt.y));
  float room = (0.3 + 2.1 / (1.0 + lampDist * lampDist * 0.42)) * mix(0.45, 1.0, smoothstep(0.0, 0.5, seam));
  glow = mix(glow, room, vBlock.z);
  totalEmissiveRadiance += vLamp * glow;
}
`

const blockSparkle = /* glsl */ `
{
  vec3 toEye = normalize(cameraPosition - vWPos);
  float lod = floor(log2(max(camDist, 1.5) / 1.5));
  vec3 gp = vWPos * (170.0 / exp2(lod));
  float aa = 1.0;
  {
    vec3 rnd = hash33(floor(gp) + lod * 17.0);
    vec3 facet = normalize(nW + (rnd - 0.5) * 1.7);
    float g = pow(max(dot(facet, normalize(uKeyDir + toEye)), 0.0), 200.0);
    float dotMask = smoothstep(0.45, 0.1, length(fract(gp) - 0.5));
    float lit = clamp(dot(reflectedLight.directDiffuse, vec3(1.6)), 0.0, 1.0);
    outgoingLight += uKeyColor * g * dotMask * aa * step(0.6, rnd.z) * lit * uSparkle * 5.0;
  }
}
`

export interface CampUniforms {
  uDome: { value: Vector4[] }
  uDomeColor: { value: Color[] }
  uKeyDir: { value: Vector3 }
  uKeyColor: { value: Color }
  uSparkle: { value: number }
}

export function createCamp(layout: CampLayout, uniforms: CampUniforms, detail: number) {
  const blocks = newSink()
  const panes = newSink()
  const liner = newSink()

  // The doorway through the main dome's wall: anything inside it is pushed out to the middle of the tunnel wall.
  const entrance = layout.passages[0]
  const cutHalf = entrance.half + entrance.wall * 0.5
  const inDoorway = (x: number, y: number, z: number) =>
    z > 0.4 && Math.abs(x) < cutHalf && (y < entrance.leg || Math.hypot(x, y - entrance.leg) < cutHalf)
  const carve = (point: Vector3) => {
    if (!inDoorway(point.x, point.y, point.z)) return
    if (point.y <= entrance.leg) {
      point.x = (point.x < 0 ? -1 : 1) * cutHalf
    } else {
      const dy = point.y - entrance.leg
      const length = Math.hypot(point.x, dy) || 1
      point.x = (point.x / length) * cutHalf
      point.y = entrance.leg + (dy / length) * cutHalf
    }
  }

  layout.domes.forEach((spec, index) =>
    buildDome(blocks, panes, spec, index, detail, spec.main ? carve : undefined, spec.main ? inDoorway : undefined))
  layout.passages.forEach((passage, index) => buildPassage(blocks, passage, index, index === 0 ? 0 : index, detail, index === 0))
  buildLiner(liner, layout, inDoorway)

  const blockMaterial = new MeshStandardMaterial({ color: '#dfe9f3', roughness: 0.86, metalness: 0 })
  blockMaterial.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${blockVertex}`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vBlock = aBlock;
        int domeIndex = int(aBlock.w + 0.5);
        vLamp = uDomeColor[domeIndex] * uDome[domeIndex].w;
        vLampAt = uDome[domeIndex].xy;
        vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vWNormal = normalize(mat3(modelMatrix) * objectNormal);`,
      )
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${blockFragmentPars}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        diffuseColor.rgb *= (0.88 + 0.14 * vBlock.y) * mix(0.62, 1.0, smoothstep(0.0, 0.55, vBlock.x));`,
      )
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${blockNormal}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${blockEmissive}`)
      .replace('#include <opaque_fragment>', `${blockSparkle}\n#include <opaque_fragment>`)
  }
  blockMaterial.customProgramCacheKey = () => 'thermo-blocks'

  const glowUniforms = { uDome: uniforms.uDome, uDomeColor: uniforms.uDomeColor }
  const linerMaterial = new ShaderMaterial({
    side: DoubleSide,
    fog: true,
    uniforms: { ...UniformsUtils.clone(UniformsLib.fog), ...glowUniforms },
    vertexShader: /* glsl */ `
      attribute vec4 aBlock;
      uniform vec4 uDome[${MAX_DOMES}];
      uniform vec3 uDomeColor[${MAX_DOMES}];
      varying vec3 vLamp;
      #include <fog_pars_vertex>
      void main() {
        int domeIndex = int(aBlock.w + 0.5);
        vLamp = uDomeColor[domeIndex] * uDome[domeIndex].w;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vLamp;
      #include <fog_pars_fragment>
      void main() {
        gl_FragColor = vec4(vLamp * 1.5, 1.0);
        #include <fog_fragment>
      }
    `,
  })

  const paneMaterial = new ShaderMaterial({
    fog: true,
    uniforms: { ...UniformsUtils.clone(UniformsLib.fog), ...glowUniforms, uSky: uniforms.uKeyColor },
    vertexShader: /* glsl */ `
      attribute vec4 aBlock;
      uniform vec4 uDome[${MAX_DOMES}];
      uniform vec3 uDomeColor[${MAX_DOMES}];
      varying vec3 vLamp;
      varying vec3 vWPos;
      varying vec3 vWNormal;
      varying float vSeam;
      #include <fog_pars_vertex>
      void main() {
        int domeIndex = int(aBlock.w + 0.5);
        vLamp = uDomeColor[domeIndex] * uDome[domeIndex].w;
        vSeam = aBlock.x;
        vWPos = (modelMatrix * vec4(position, 1.0)).xyz;
        vWNormal = normalize(mat3(modelMatrix) * normal);
        vec4 mvPosition = viewMatrix * vec4(vWPos, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSky;
      varying vec3 vLamp;
      varying vec3 vWPos;
      varying vec3 vWNormal;
      varying float vSeam;
      ${noiseGlsl}
      #include <fog_pars_fragment>
      void main() {
        vec3 n = normalize(vWNormal);
        vec3 toEye = normalize(cameraPosition - vWPos);
        float rim = pow(1.0 - max(dot(n, toEye), 0.0), 3.0);
        // Frost creeps in from the frame and leaves the middle clear.
        float frost = fbm(vWPos.xy * 9.0 + vWPos.z * 7.0);
        float clear = smoothstep(0.15, 0.9, vSeam + frost * 0.5 - 0.2);
        vec3 col = vLamp * (1.1 + 2.6 * clear) * (0.75 + 0.5 * frost);
        col += vec3(0.5, 0.68, 0.9) * (0.05 + rim * 0.3) + uSky * rim * 0.12;
        gl_FragColor = vec4(col, 1.0);
        #include <fog_fragment>
      }
    `,
  })

  const blockMesh = new Mesh(toGeometry(blocks), blockMaterial)
  blockMesh.castShadow = true
  blockMesh.receiveShadow = true
  const linerMesh = new Mesh(toGeometry(liner), linerMaterial)
  const paneMesh = new Mesh(toGeometry(panes), paneMaterial)
  return { blockMesh, linerMesh, paneMesh }
}
