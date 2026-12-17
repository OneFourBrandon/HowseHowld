import { Color } from 'three'

export const TAU = Math.PI * 2
export const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value))
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
export const invLerp = (a: number, b: number, value: number) => clamp((value - a) / (b - a))
export const smoothstep = (a: number, b: number, value: number) => {
  const t = invLerp(a, b, value)
  return t * t * (3 - 2 * t)
}
/** Frame-rate independent approach to a target. `rate` is roughly "per second". */
export const damp = (current: number, target: number, rate: number, dt: number) =>
  lerp(current, target, 1 - Math.exp(-rate * dt))

/** A small deterministic generator, so the world is built the same on every visit. */
export function seeded(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const hash2 = (x: number, y: number, seed: number) => {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1274126177)) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10)

/** Smooth value noise in 0..1. */
export function noise2(x: number, y: number, seed = 0) {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const u = fade(x - xi)
  const v = fade(y - yi)
  return lerp(
    lerp(hash2(xi, yi, seed), hash2(xi + 1, yi, seed), u),
    lerp(hash2(xi, yi + 1, seed), hash2(xi + 1, yi + 1, seed), u),
    v,
  )
}

export function fbm2(x: number, y: number, octaves: number, seed = 0) {
  let sum = 0
  let amplitude = 0.5
  let total = 0
  for (let i = 0; i < octaves; i += 1) {
    sum += amplitude * noise2(x, y, seed + i * 17)
    total += amplitude
    amplitude *= 0.5
    // Rotate each octave so the grid never lines up with itself.
    const nx = x * 1.6 + y * 1.2
    y = y * 1.6 - x * 1.2
    x = nx
  }
  return sum / total
}

/** Sharp-crested noise for mountain ridges, 0..1. */
export function ridged2(x: number, y: number, octaves: number, seed = 0) {
  let sum = 0
  let amplitude = 0.5
  let total = 0
  let weight = 1
  for (let i = 0; i < octaves; i += 1) {
    let n = 1 - Math.abs(noise2(x, y, seed + i * 31) * 2 - 1)
    n *= n * weight
    weight = clamp(n * 1.6)
    sum += amplitude * n
    total += amplitude
    amplitude *= 0.5
    const nx = x * 1.7 + y * 1.1
    y = y * 1.7 - x * 1.1
    x = nx
  }
  return sum / total
}

/** A colour ramp through sRGB hex stops, returned in the renderer's working space. */
export function ramp(stops: Array<[number, string]>) {
  const colours = stops.map(([at, hex]) => [at, new Color(hex)] as const)
  return (value: number, out = new Color()) => {
    if (value <= colours[0][0]) return out.copy(colours[0][1])
    for (let i = 1; i < colours.length; i += 1) {
      if (value <= colours[i][0]) {
        const [a, from] = colours[i - 1]
        const [b, to] = colours[i]
        return out.copy(from).lerp(to, (value - a) / (b - a))
      }
    }
    return out.copy(colours[colours.length - 1][1])
  }
}
