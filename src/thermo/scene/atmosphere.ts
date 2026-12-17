import { Color, Vector3 } from 'three'
import { clamp, lerp, smoothstep, TAU } from './util'

/**
 * Everything the sky decides for the rest of the world at a given hour:
 * where the sun and moon are, and the colour and strength of every light.
 *
 * The station sits far enough north that a winter day is a few hours of low
 * sun between two long twilights. Azimuth is squeezed so the whole arc stays
 * inside one wide shot.
 */
export interface Atmosphere {
  hour: number
  sunElevation: number
  sunDir: Vector3
  moonDir: Vector3
  zenith: Color
  horizon: Color
  glow: Color
  skyLight: Color
  sunColor: Color
  /** 0 in daylight, 1 once the stars are out. */
  night: number
  sunPower: number
  moonPower: number
  ambient: number
  fogDensity: number
  exposure: number
  /** The direction and colour of whichever body is casting shadows. */
  keyDir: Vector3
  keyColor: Color
  keyPower: number
}

interface Stop {
  at: number
  zenith: string
  horizon: string
  glow: string
  /** The colour of the light the whole sky gives. */
  light: string
  sun: string
  sunPower: number
  ambient: number
  fog: number
  exposure: number
}

// Keyed by the sun's elevation in degrees.
const stops: Stop[] = [
  { at: -16, zenith: '#02060f', horizon: '#0a1b30', glow: '#0c1d38', light: '#2b4c8f', sun: '#ff6a3c', sunPower: 0, ambient: 0.62, fog: 0.0019, exposure: 1.18 },
  { at: -10, zenith: '#040a1c', horizon: '#11264a', glow: '#27275c', light: '#2f4f95', sun: '#ff6a3c', sunPower: 0, ambient: 0.66, fog: 0.0019, exposure: 1.16 },
  { at: -5, zenith: '#0b1a40', horizon: '#4e4577', glow: '#f0683f', light: '#5a5f9e', sun: '#ff6a3c', sunPower: 0, ambient: 0.74, fog: 0.0018, exposure: 1.1 },
  { at: -1.5, zenith: '#17305f', horizon: '#b98199', glow: '#ff9a55', light: '#9a8fb4', sun: '#ff7847', sunPower: 0.5, ambient: 0.85, fog: 0.0016, exposure: 1.04 },
  { at: 2.5, zenith: '#2a558f', horizon: '#eebfa4', glow: '#ffd29a', light: '#c9c4d6', sun: '#ffb070', sunPower: 2.3, ambient: 1.0, fog: 0.0014, exposure: 0.98 },
  { at: 10, zenith: '#3a78bb', horizon: '#c8dff0', glow: '#fff1d8', light: '#c2daf7', sun: '#fff0dc', sunPower: 3.3, ambient: 1.12, fog: 0.0013, exposure: 0.92 },
]

const NOON = 12.5
const SUN_AZIMUTH_AT_NOON = 20
const MOON_AZIMUTH = -40
const MOON_ELEVATION = 12.5
const moonColor = new Color('#b7ceff')

const colors = stops.map(stop => ({
  zenith: new Color(stop.zenith),
  horizon: new Color(stop.horizon),
  glow: new Color(stop.glow),
  light: new Color(stop.light),
  sun: new Color(stop.sun),
}))

/** A direction from azimuth (0 is straight behind the camp, positive to the right) and elevation, in degrees. */
function direction(azimuth: number, elevation: number, out: Vector3) {
  const az = (azimuth * Math.PI) / 180
  const el = (elevation * Math.PI) / 180
  return out.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el))
}

export function sunElevationAt(hour: number) {
  return -14 + 24 * Math.cos((TAU * (hour - NOON)) / 24)
}

export function createAtmosphere(): Atmosphere {
  return {
    hour: 0,
    sunElevation: 0,
    sunDir: new Vector3(),
    moonDir: direction(MOON_AZIMUTH, MOON_ELEVATION, new Vector3()),
    zenith: new Color(),
    horizon: new Color(),
    glow: new Color(),
    skyLight: new Color(),
    sunColor: new Color(),
    night: 1,
    sunPower: 0,
    moonPower: 0,
    ambient: 0,
    fogDensity: 0,
    exposure: 1,
    keyDir: new Vector3(),
    keyColor: new Color(),
    keyPower: 0,
  }
}

export function updateAtmosphere(out: Atmosphere, hour: number) {
  const wrapped = ((hour % 24) + 24) % 24
  const elevation = sunElevationAt(wrapped)
  // The shortest way round from noon, so the sun sets on one side and rises on the other.
  const fromNoon = ((wrapped - NOON + 36) % 24) - 12
  direction(SUN_AZIMUTH_AT_NOON + fromNoon * 8, elevation, out.sunDir)
  out.hour = wrapped
  out.sunElevation = elevation

  let index = 1
  while (index < stops.length - 1 && elevation > stops[index].at) index += 1
  const a = stops[index - 1]
  const b = stops[index]
  const t = clamp((elevation - a.at) / (b.at - a.at))
  out.zenith.copy(colors[index - 1].zenith).lerp(colors[index].zenith, t)
  out.horizon.copy(colors[index - 1].horizon).lerp(colors[index].horizon, t)
  out.glow.copy(colors[index - 1].glow).lerp(colors[index].glow, t)
  out.skyLight.copy(colors[index - 1].light).lerp(colors[index].light, t)
  out.sunColor.copy(colors[index - 1].sun).lerp(colors[index].sun, t)
  out.sunPower = lerp(a.sunPower, b.sunPower, t)
  out.ambient = lerp(a.ambient, b.ambient, t)
  out.fogDensity = lerp(a.fog, b.fog, t)
  out.exposure = lerp(a.exposure, b.exposure, t)
  out.night = smoothstep(-2.5, -11, elevation)
  out.moonPower = 1.55 * smoothstep(-3, -9, elevation)

  // One light casts shadows. It changes hands in the middle of twilight, when neither body is casting much.
  if (out.sunPower > out.moonPower) {
    out.keyDir.copy(out.sunDir)
    out.keyColor.copy(out.sunColor)
    out.keyPower = out.sunPower
  } else {
    out.keyDir.copy(out.moonDir)
    out.keyColor.copy(moonColor)
    out.keyPower = out.moonPower
  }
  return out
}
