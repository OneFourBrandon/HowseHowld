import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Mesh,
  MeshStandardMaterial,
  Vector3,
  Vector4,
} from 'three'
import { noiseGlsl } from './glsl'
import { type CampLayout, MAX_DOMES, toSegment, WIND } from './layout'
import { clamp, fbm2, noise2, ridged2, smoothstep } from './util'

export type Ground = (x: number, z: number) => number

/** How trodden the snow is at a point, 0..1. */
function trodden(layout: CampLayout, x: number, z: number) {
  let nearest = Infinity
  for (const trail of layout.trails) {
    for (let i = 1; i < trail.length; i += 1) {
      const d = toSegment(x, z, trail[i - 1][0], trail[i - 1][1], trail[i][0], trail[i][1]).distance
      if (d < nearest) nearest = d
    }
  }
  return nearest
}

/** The height of the snow anywhere in the world. Domes and passages stand on flat floors at zero. */
export function createGround(layout: CampLayout): Ground {
  const entrance = layout.passages[0]
  return (x, z) => {
    const r = Math.hypot(x, z)
    let h = (fbm2(x * 0.016 + 3.1, z * 0.016 - 7.2, 4, 11) - 0.5) * 9 * smoothstep(18, 85, r)
    h += (fbm2(x * 0.06 + 40, z * 0.06 + 9, 3, 5) - 0.5) * 1.1 * smoothstep(10, 36, r)
    h += (fbm2(x * 0.2, z * 0.2, 3, 77) - 0.5) * 0.2
    // Low ridges the wind has combed into the open snow.
    const along = x * WIND.x + z * WIND.z
    const across = -x * WIND.z + z * WIND.x
    h += (ridged2(along * 0.045, across * 0.3, 3, 23) - 0.3) * 0.17 * smoothstep(6, 24, r)

    let floor = 1
    for (const dome of layout.domes) {
      const dx = x - dome.x
      const dz = z - dome.z
      const distance = Math.hypot(dx, dz) || 1e-6
      const out = Math.max(distance - dome.radius, 0)
      const windward = Math.max(-(dx * WIND.x + dz * WIND.z) / distance, 0)
      let drift = (dome.main ? 0.2 : 0.16) * (1 + 1.1 * windward) * Math.exp(-out / (0.75 + 0.5 * windward))
      // A tail of snow settles in the calm air behind each dome.
      const lee = dx * WIND.x + dz * WIND.z
      const off = -dx * WIND.z + dz * WIND.x
      drift += 0.06 * Math.exp(-(off * off) / (dome.radius * 0.62) ** 2)
        * Math.exp(-Math.max(lee - dome.radius, 0) / (dome.radius * 1.5))
        * smoothstep(dome.radius * 0.5, dome.radius * 1.15, lee)
      h += drift
      floor *= smoothstep(dome.radius - 0.5, dome.radius - 0.08, distance)
    }
    for (const passage of layout.passages) {
      const { distance } = toSegment(x, z, passage.ax, passage.az, passage.bx, passage.bz)
      const outer = passage.half + passage.wall
      h += 0.11 * Math.exp(-Math.max(distance - outer, 0) / 0.42)
      floor *= smoothstep(passage.half * 0.7, outer - 0.04, distance)
    }
    h *= floor

    // The way in is kept shovelled, with the cleared snow banked either side.
    const clear = toSegment(x, z, entrance.bx, entrance.bz - 0.4, entrance.bx, entrance.bz + 2.7)
    const shovelled = smoothstep(entrance.half + 0.75, entrance.half + 0.15, clear.distance)
    h = h * (1 - shovelled) + 0.02 * shovelled
    h += 0.09 * Math.exp(-(((clear.distance - entrance.half - 0.85) / 0.3) ** 2)) * smoothstep(0, 0.25, clear.t)

    const trail = trodden(layout, x, z)
    h -= 0.065 * smoothstep(0.62, 0.14, trail) * (1 - shovelled)
    h += 0.022 * Math.exp(-(((trail - 0.66) / 0.17) ** 2))

    for (const post of [layout.instrument, layout.mast]) {
      const d = Math.hypot(x - post.x, z - post.z)
      h += 0.07 * Math.exp(-(d * d) / 0.3)
    }
    return h
  }
}

/** Sample positions along one axis: evenly fine between `a` and `b`, then growing out to ±`reach`. */
function axis(a: number, b: number, reach: number, step: number, outer: number) {
  const grow = (span: number) => {
    // Find the ratio that makes `outer` growing steps cover the span.
    let lo = 1
    let hi = 2
    for (let i = 0; i < 40; i += 1) {
      const q = (lo + hi) / 2
      let total = 0
      let s = step
      for (let j = 0; j < outer; j += 1) {
        s *= q
        total += s
      }
      if (total < span) lo = q
      else hi = q
    }
    return (lo + hi) / 2
  }
  const out: number[] = []
  const left = grow(a + reach)
  const lefts: number[] = []
  let s = step
  let at = a
  for (let j = 0; j < outer; j += 1) {
    s *= left
    at -= s
    lefts.push(at)
  }
  out.push(...lefts.reverse())
  const count = Math.round((b - a) / step)
  for (let i = 0; i <= count; i += 1) out.push(a + ((b - a) * i) / count)
  const right = grow(reach - b)
  s = step
  at = b
  for (let j = 0; j < outer; j += 1) {
    s *= right
    at += s
    out.push(at)
  }
  return out
}

const snowVertex = /* glsl */ `
attribute vec2 aMask;
varying vec2 vMask;
varying vec3 vWPos;
varying vec3 vWNormal;
`

const snowFragmentPars = /* glsl */ `
uniform float uTime;
uniform vec4 uDome[${MAX_DOMES}];
uniform vec3 uDomeColor[${MAX_DOMES}];
uniform vec4 uWindow[${MAX_DOMES}];
uniform vec4 uDoor;
uniform vec3 uInst;
uniform vec3 uInstColor;
uniform vec3 uKeyDir;
uniform vec3 uKeyColor;
uniform float uSparkle;
varying vec2 vMask;
varying vec3 vWPos;
varying vec3 vWNormal;
${noiseGlsl}

float snowField(vec2 p, float rows, float fine) {
  vec2 q = vec2(dot(p, vec2(${WIND.x}, ${WIND.z})) * 0.28, dot(p, vec2(${-WIND.z}, ${WIND.x})) * 1.7);
  float h = (vnoise(q) + 0.5 * vnoise(q * 2.3 + 9.0)) * 0.022 * rows;
  h += (vnoise(p * 6.0) * 0.007 + vnoise(p * 23.0) * 0.0016) * fine;
  return h;
}

// Crystals that catch the light. The grid they sit on coarsens with distance, so a glint is
// always about a pixel across instead of dissolving into noise.
float glints(vec3 wpos, vec3 n, vec3 v, vec3 l, float dist, float seed) {
  float level = log2(max(dist, 1.5) / 1.5);
  float base = floor(level);
  float blend = level - base;
  vec3 h = normalize(l + v);
  float total = 0.0;
  for (int k = 0; k < 2; k++) {
    float lod = base + float(k);
    vec2 gp = wpos.xz * (190.0 / exp2(lod));
    vec3 rnd = hash33(vec3(floor(gp), lod * 7.0 + seed));
    vec3 facet = normalize(n + (rnd - 0.5) * 1.7);
    float g = pow(max(dot(facet, h), 0.0), 160.0);
    float dotMask = smoothstep(0.4, 0.1, length(fract(gp) - 0.5 - (rnd.xy - 0.5) * 0.4));
    total += g * dotMask * step(0.4, rnd.z) * (k == 0 ? 1.0 - blend : blend);
  }
  return total;
}
`

const snowNormal = /* glsl */ `
vec3 nW = normalize(vWNormal);
float camDist = length(cameraPosition - vWPos);
float packed = vMask.x;
{
  float fine = (1.0 - smoothstep(5.0, 24.0, camDist)) * (1.0 - packed * 0.7);
  float rows = (1.0 - smoothstep(30.0, 130.0, camDist)) * (1.0 - packed);
  float e = 0.05 + camDist * 0.004;
  float h0 = snowField(vWPos.xz, rows, fine);
  float hx = snowField(vWPos.xz + vec2(e, 0.0), rows, fine);
  float hz = snowField(vWPos.xz + vec2(0.0, e), rows, fine);
  nW = normalize(nW - vec3(hx - h0, 0.0, hz - h0) / e);
}
normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz);
`

const snowLights = /* glsl */ `
vec3 keyLit = reflectedLight.directDiffuse;
vec3 pools = vec3(0.0);
vec3 warmDir = vec3(0.0, 1.0, 0.0);
for (int i = 0; i < ${MAX_DOMES}; i++) {
  vec4 dome = uDome[i];
  if (dome.w > 0.0) {
    vec2 away = vWPos.xz - dome.xy;
    float dist = length(away);
    float outside = max(dist - dome.z, 0.0);
    vec3 from = normalize(vec3(-away.x, dome.z * 0.45, -away.y));
    float facing = clamp(dot(nW, from) * 1.5 + 0.25, 0.0, 1.5);
    float aura = exp(-outside / 0.7) * 0.13 * smoothstep(dome.z - 0.5, dome.z + 0.05, dist) * facing;
    float inside = (1.0 - smoothstep(dome.z - 0.6, dome.z - 0.22, dist)) * 0.9;
    vec4 pane = uWindow[i];
    float pd = length(vWPos.xz - pane.xy);
    float spill = pane.w * exp(-(pd * pd) / (pane.z * pane.z));
    pools += uDomeColor[i] * dome.w * (aura + inside + spill);
  }
}
{
  // Lamplight thrown out of the entrance, widening as it goes.
  vec2 dv = vWPos.xz - uDoor.xy;
  float along = dv.y;
  float spread = 0.52 + max(along, 0.0) * 0.46;
  float beam = exp(-(dv.x * dv.x) / (spread * spread));
  beam *= along > 0.0 ? exp(-along / 2.6) / (1.0 + along * 0.22) : smoothstep(-2.6, -0.2, along) * 0.5 + 0.5;
  vec3 from = normalize(vec3(-dv.x, 0.55, -dv.y - 0.6));
  float facing = clamp(dot(nW, from) * 1.6 + 0.2, 0.0, 1.6);
  warmDir = from;
  pools += uDomeColor[0] * uDome[0].w * uDoor.z * beam * facing;
}
{
  vec2 dv = vWPos.xz - uInst.xy;
  float dist = length(dv);
  vec3 from = normalize(vec3(-dv.x, 0.9, -dv.y));
  pools += uInstColor * uInst.z * exp(-dist / 0.75) * clamp(dot(nW, from) * 1.3 + 0.3, 0.0, 1.4);
}
reflectedLight.directDiffuse += pools * diffuseColor.rgb * RECIPROCAL_PI;
reflectedLight.indirectDiffuse *= vMask.y;
`

const snowSparkle = /* glsl */ `
{
  vec3 toEye = normalize(cameraPosition - vWPos);
  float lit = clamp(dot(keyLit, vec3(1.6)), 0.0, 1.0);
  float cold = glints(vWPos, nW, toEye, uKeyDir, camDist, 0.0);
  float warm = glints(vWPos, nW, toEye, warmDir, camDist, 3.0);
  float nearFade = 1.0 - packed * 0.85;
  outgoingLight += uKeyColor * cold * lit * uSparkle * 9.0 * nearFade;
  outgoingLight += pools * warm * uSparkle * 3.0 * nearFade;
}
`

export interface TerrainUniforms {
  uTime: { value: number }
  uDome: { value: Vector4[] }
  uDomeColor: { value: Color[] }
  uWindow: { value: Vector4[] }
  uDoor: { value: Vector4 }
  uInst: { value: Vector3 }
  uInstColor: { value: Color }
  uKeyDir: { value: Vector3 }
  uKeyColor: { value: Color }
  uSparkle: { value: number }
}

export function createTerrain(layout: CampLayout, ground: Ground, fineStep: number) {
  const xs = axis(-17, 17, 210, fineStep, 46)
  const zs = axis(-11, 26, 210, fineStep, 46)
  const nx = xs.length
  const nz = zs.length
  const positions = new Float32Array(nx * nz * 3)
  const normals = new Float32Array(nx * nz * 3)
  const masks = new Float32Array(nx * nz * 2)
  const normal = new Vector3()
  let p = 0
  let m = 0
  for (let j = 0; j < nz; j += 1) {
    for (let i = 0; i < nx; i += 1) {
      const x = xs[i]
      const z = zs[j]
      const h = ground(x, z)
      positions[p] = x
      positions[p + 1] = h
      positions[p + 2] = z
      const e = Math.max(0.05, Math.min(xs[Math.min(i + 1, nx - 1)] - xs[Math.max(i - 1, 0)], 4) * 0.25)
      normal.set(ground(x - e, z) - ground(x + e, z), 2 * e, ground(x, z - e) - ground(x, z + e)).normalize()
      normals[p] = normal.x
      normals[p + 1] = normal.y
      normals[p + 2] = normal.z
      p += 3

      // Sky light is shut out where the snow meets a wall.
      let open = 1
      for (const dome of layout.domes) {
        const d = Math.hypot(x - dome.x, z - dome.z) - dome.radius
        if (d > -0.2) open *= 1 - 0.5 * Math.exp(-Math.max(d, 0) / 0.55)
      }
      for (const passage of layout.passages) {
        const d = toSegment(x, z, passage.ax, passage.az, passage.bx, passage.bz).distance - passage.half - passage.wall
        if (d > -0.1) open *= 1 - 0.4 * Math.exp(-Math.max(d, 0) / 0.4)
      }
      masks[m] = smoothstep(0.6, 0.16, trodden(layout, x, z)) * (0.75 + 0.25 * noise2(x * 5, z * 5, 3))
      masks[m + 1] = clamp(open, 0.25, 1)
      m += 2
    }
  }
  const index = new Uint32Array((nx - 1) * (nz - 1) * 6)
  let k = 0
  for (let j = 0; j < nz - 1; j += 1) {
    for (let i = 0; i < nx - 1; i += 1) {
      const a = j * nx + i
      const b = a + 1
      const c = a + nx
      const d = c + 1
      index[k] = a
      index[k + 1] = c
      index[k + 2] = b
      index[k + 3] = b
      index[k + 4] = c
      index[k + 5] = d
      k += 6
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new BufferAttribute(normals, 3))
  geometry.setAttribute('aMask', new BufferAttribute(masks, 2))
  geometry.setIndex(new BufferAttribute(index, 1))
  geometry.computeBoundingSphere()

  const entrance = layout.passages[0]
  const uniforms: TerrainUniforms = {
    uTime: { value: 0 },
    uDome: { value: Array.from({ length: MAX_DOMES }, () => new Vector4()) },
    uDomeColor: { value: Array.from({ length: MAX_DOMES }, () => new Color()) },
    uWindow: { value: Array.from({ length: MAX_DOMES }, () => new Vector4()) },
    uDoor: { value: new Vector4(entrance.bx, entrance.bz, 1.15, 0) },
    uInst: { value: new Vector3(layout.instrument.x, layout.instrument.z, 0) },
    uInstColor: { value: new Color() },
    uKeyDir: { value: new Vector3(0, 1, 0) },
    uKeyColor: { value: new Color() },
    uSparkle: { value: 1 },
  }
  layout.domes.forEach((dome, i) => {
    uniforms.uDome.value[i].set(dome.x, dome.z, dome.radius, 0)
    const reach = dome.radius + 0.95
    uniforms.uWindow.value[i].set(
      dome.x + Math.sin(dome.windowAngle) * reach,
      dome.z + Math.cos(dome.windowAngle) * reach,
      1.05,
      dome.main ? 0.5 : 0.7,
    )
  })

  const material = new MeshStandardMaterial({ color: '#e9f0f7', roughness: 0.92, metalness: 0 })
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${snowVertex}`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vMask = aMask;
        vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vWNormal = normalize(mat3(modelMatrix) * objectNormal);`,
      )
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${snowFragmentPars}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${snowNormal}`)
      // Trodden snow is denser, so a little darker and bluer.
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        diffuseColor.rgb *= mix(vec3(1.0), vec3(0.8, 0.86, 0.93), vMask.x);`,
      )
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${snowLights}`)
      .replace('#include <opaque_fragment>', `${snowSparkle}\n#include <opaque_fragment>`)
  }
  material.customProgramCacheKey = () => 'thermo-snow'

  const mesh = new Mesh(geometry, material)
  mesh.receiveShadow = true
  return { mesh, uniforms }
}

/** A ring of distant mountains. It is lowest where the sun travels, so the short day is never hidden. */
export function createMountains() {
  const segments = 560
  const rings = 64
  const inner = 100
  const outer = 690
  const count = (segments + 1) * (rings + 1)
  const positions = new Float32Array(count * 3)
  const colors = new Float32Array(count * 3)
  const height = (x: number, z: number) => {
    const r = Math.hypot(x, z)
    const azimuth = Math.atan2(x, -z)
    const rise = smoothstep(inner + 10, 300, r)
    // A pass in the range, behind the camp and a little to the right.
    const pass = 1 - 0.72 * Math.exp(-(((azimuth - 0.4) / 0.6) ** 2))
    const massif = 0.5 + 0.9 * fbm2(Math.sin(azimuth) * 1.6 + 5, Math.cos(azimuth) * 1.6, 2, 91)
    const big = ridged2(x * 0.0032 + 11, z * 0.0032 + 4, 4, 57)
    const crag = ridged2(x * 0.011 + 2, z * 0.011 + 7, 4, 13)
    return (big ** 1.15 * 0.72 + crag * 0.28 * (0.35 + big)) * 108 * rise * pass * massif - 3
  }
  let p = 0
  for (let j = 0; j <= rings; j += 1) {
    const t = j / rings
    const r = inner + (outer - inner) * (t * 0.45 + t * t * 0.55)
    for (let i = 0; i <= segments; i += 1) {
      const a = (i / segments) * Math.PI * 2
      const x = Math.sin(a) * r
      const z = Math.cos(a) * r
      positions[p] = x
      positions[p + 1] = height(x, z)
      positions[p + 2] = z
      p += 3
    }
  }
  const index = new Uint32Array(segments * rings * 6)
  let k = 0
  for (let j = 0; j < rings; j += 1) {
    for (let i = 0; i < segments; i += 1) {
      const a = j * (segments + 1) + i
      const b = a + 1
      const c = a + segments + 1
      const d = c + 1
      index[k] = a
      index[k + 1] = c
      index[k + 2] = b
      index[k + 3] = b
      index[k + 4] = c
      index[k + 5] = d
      k += 6
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setIndex(new BufferAttribute(index, 1))
  geometry.computeVertexNormals()

  // Bare rock shows through on the steep faces.
  const normals = geometry.getAttribute('normal')
  const snow = new Color('#dfe9f4')
  const rock = new Color('#2a3140')
  const mixed = new Color()
  for (let i = 0; i < count; i += 1) {
    const x = positions[i * 3]
    const y = positions[i * 3 + 1]
    const z = positions[i * 3 + 2]
    const steep = smoothstep(0.86, 0.62, normals.getY(i))
    const patchy = fbm2(x * 0.03, z * 0.03 + y * 0.05, 3, 3)
    mixed.copy(snow).lerp(rock, clamp(steep * (0.45 + patchy) * smoothstep(8, 30, y)))
    colors[i * 3] = mixed.r
    colors[i * 3 + 1] = mixed.g
    colors[i * 3 + 2] = mixed.b
  }
  geometry.setAttribute('color', new BufferAttribute(colors, 3))
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 })
  const mesh = new Mesh(geometry, material)
  mesh.matrixAutoUpdate = false
  return mesh
}
