import {
  Color,
  DirectionalLight,
  FogExp2,
  HemisphereLight,
  PCFShadowMap,
  PerspectiveCamera,
  PMREMGenerator,
  PointLight,
  Scene,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
  type WebGLRenderTarget,
} from 'three'
import { CHAPTERS, chapterIndex, FRAMINGS } from '../story'
import { warmthRgb } from '../warmth'
import { Airflow } from './airflow'
import { type Atmosphere, createAtmosphere, updateAtmosphere } from './atmosphere'
import { IceCore } from './icecore'
import { createCamp } from './igloo'
import { Instrument } from './instrument'
import { type CampLayout, layoutCamp } from './layout'
import { Snowfall, Vapour } from './particles'
import { Pipeline } from './post'
import { Props } from './props'
import { Rig } from './rig'
import { Sky } from './sky'
import { createGround, createMountains, createTerrain, type Ground, type TerrainUniforms } from './terrain'
import { clamp, damp, lerp, ramp, smoothstep } from './util'

export type Tier = 'high' | 'mid' | 'low'

interface Quality {
  samples: number
  depthOfField: boolean
  bloom: boolean
  auroraSteps: number
  blockDetail: number
  terrainStep: number
  shadowSize: number
  /** The most pixels the picture is drawn at, before it is scaled up to the screen. */
  pixels: number
  minPixels: number
  /** Real refraction through glass and ice. It costs a second pass over the scene. */
  glass: boolean
  flakes: number
}

const QUALITY: Record<Tier, Quality> = {
  high: { samples: 4, depthOfField: true, bloom: true, auroraSteps: 32, blockDetail: 2, terrainStep: 0.16, shadowSize: 2048, pixels: 2.9e6, minPixels: 1.1e6, glass: true, flakes: 7000 },
  mid: { samples: 2, depthOfField: false, bloom: true, auroraSteps: 14, blockDetail: 1, terrainStep: 0.24, shadowSize: 1024, pixels: 1.5e6, minPixels: 0.6e6, glass: false, flakes: 3600 },
  low: { samples: 0, depthOfField: false, bloom: false, auroraSteps: 9, blockDetail: 1, terrainStep: 0.34, shadowSize: 0, pixels: 0.9e6, minPixels: 0.45e6, glass: false, flakes: 1800 },
}

export interface SceneInput {
  /** The temperature being held, °C. */
  target: number
  indoor: number
  mode: 'heat' | 'cool' | 'auto' | 'off'
  running: 'heating' | 'cooling' | 'idle'
  fan: 'auto' | 'low' | 'high' | 'circulate'
  away: boolean
  /** One per dome, the living room first. */
  rooms: Array<{ temp: number; heated: boolean }>
  /** The hour the sky is showing, 0..24. */
  hour: number
  /** The lowest and highest temperature the house allows. */
  min: number
  max: number
  fahrenheit: boolean
  /** How hard the heating worked on each of the last days, oldest first, 0..1. */
  history: number[]
  /** A day of the history singled out, if any. */
  pickedDay: number | null
}

export interface FrameInfo {
  progress: number
  time: number
}

export interface WorldOptions {
  canvas: HTMLCanvasElement
  tier: Tier
  /** Hold everything still: no drift, no falling snow, and the camera cuts between chapters. */
  calm: boolean
  roomIds: string[]
  /** One colour per person in the house, for the skis by the door. */
  memberColors: string[]
  input: SceneInput
}

const auroraLow = ramp([[15, '#3df0c0'], [20, '#4ff5a0'], [23.5, '#c8f08a'], [27, '#ff7fa0']])
const auroraHigh = ramp([[15, '#4d6bff'], [21, '#7a5cff'], [27, '#ff5f9e']])
const lampRamp = ramp([[15, '#bfe2ff'], [18, '#ffd9a0'], [21, '#ffa64d'], [24, '#ff7e33'], [27, '#ff5a26']])
const coreRamp = ramp([[0, '#3aa8ff'], [0.3, '#8fd2ff'], [0.5, '#fff0d2'], [0.72, '#ffb04f'], [1, '#ff5f2e']])
/** The colour of something lit only by the sky and the sun or moon. */
function daylight(out: Color, atmosphere: Atmosphere, sky: number, key: number) {
  const a = atmosphere.ambient * sky
  const k = atmosphere.keyPower * key
  out.r = atmosphere.skyLight.r * a + atmosphere.keyColor.r * k
  out.g = atmosphere.skyLight.g * a + atmosphere.keyColor.g * k
  out.b = atmosphere.skyLight.b * a + atmosphere.keyColor.b * k
  return out
}

/** The dyed spirit in the instrument: blue when the house is cold, amber to red as it warms. */
const spiritRamp = ramp([[13, '#2f9dff'], [17.5, '#63c3ff'], [19.6, '#ffab3d'], [22.5, '#ff7626'], [26, '#ff4326']])
const coolLamp = new Color('#8fdcff')
const emberLamp = new Color('#ff8a4a')

export class World {
  onFrame: ((info: FrameInfo) => void) | null = null
  onContextLost: (() => void) | null = null
  /** Called once, a few frames in, with how long a frame takes on this device in milliseconds. */
  onMeasured: ((frameMs: number) => void) | null = null
  readonly layout: CampLayout
  readonly ground: Ground

  private readonly renderer: WebGLRenderer
  private readonly scene = new Scene()
  private readonly camera = new PerspectiveCamera(40, 1, 0.12, 1800)
  private readonly rig: Rig
  private readonly pipeline: Pipeline
  private readonly sky: Sky
  private readonly atmosphere: Atmosphere = createAtmosphere()
  private readonly key = new DirectionalLight()
  private readonly hemisphere = new HemisphereLight()
  private readonly doorLight = new PointLight('#ffb070', 0, 11, 2)
  private readonly fog = new FogExp2(0x000000, 0.003)
  private readonly terrain: TerrainUniforms
  private readonly instrument: Instrument
  private readonly props: Props
  private readonly snowfall: Snowfall
  private readonly vapour: Vapour
  private readonly airflow: Airflow
  private readonly core: IceCore
  private readonly accent = new Color()
  private readonly liquid = new Color()
  private readonly flagLight = new Color()
  private readonly vents: number[]
  private mist = 0
  private breeze = 0
  private storm = 0
  private readonly pmrem: PMREMGenerator
  private readonly envScene = new Scene()
  private envTarget: WebGLRenderTarget | null = null
  private envStamp = { hour: -99, warmth: -99, at: -99 }
  private readonly quality: Quality
  private readonly calm: boolean
  private readonly disposables: Array<{ dispose: () => void }> = []

  private input: SceneInput
  private readonly lamps: Array<{ color: Color; power: number }>
  private readonly mood = { aurora: 1, auroraLow: new Color(), auroraHigh: new Color() }
  private readonly shadowTint = new Color(1, 1, 1)
  private readonly lightTint = new Color(1, 1, 1)
  private readonly pointer = { x: 0, y: 0 }
  private readonly projected = new Vector3()
  private warmth = 21
  private hour: number
  private goal = 0
  private progress = 0
  private time = 0
  private fade = 1
  private fadeGoal = 0
  private last = 0
  private width = 1
  private height = 1
  private pixels: number
  private slow = 0
  private fast = 0
  private drawn = 0
  private samples: number[] | null = []
  private running = false
  private disposed = false
  private readonly scratch = new Color()

  constructor(options: WorldOptions) {
    const { canvas, tier } = options
    this.quality = QUALITY[tier]
    this.calm = options.calm
    this.input = options.input
    this.hour = options.input.hour
    this.warmth = options.input.target
    this.pixels = this.quality.pixels

    const renderer = new WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
    })
    renderer.outputColorSpace = SRGBColorSpace
    renderer.shadowMap.enabled = this.quality.shadowSize > 0
    renderer.shadowMap.type = PCFShadowMap
    renderer.setClearColor(0x04070f, 1)
    this.renderer = renderer
    canvas.addEventListener('webglcontextlost', this.handleLost)

    this.layout = layoutCamp(options.roomIds)
    this.ground = createGround(this.layout)
    this.lamps = this.layout.domes.map(() => ({ color: new Color(), power: 0 }))

    this.sky = new Sky(this.quality.auroraSteps)
    this.scene.add(this.sky.mesh)
    this.envScene.add(this.sky.envMesh)
    this.pmrem = new PMREMGenerator(renderer)
    this.scene.fog = this.fog

    const terrain = createTerrain(this.layout, this.ground, this.quality.terrainStep)
    this.terrain = terrain.uniforms
    const mountains = createMountains()
    const camp = createCamp(
      this.layout,
      {
        uDome: terrain.uniforms.uDome,
        uDomeColor: terrain.uniforms.uDomeColor,
        uKeyDir: terrain.uniforms.uKeyDir,
        uKeyColor: terrain.uniforms.uKeyColor,
        uSparkle: terrain.uniforms.uSparkle,
      },
      this.quality.blockDetail,
    )
    for (const mesh of [terrain.mesh, mountains, camp.blockMesh, camp.linerMesh, camp.paneMesh]) {
      this.scene.add(mesh)
      this.disposables.push(mesh.geometry, mesh.material)
    }

    const { instrument, core } = this.layout
    this.instrument = new Instrument(instrument.x, this.ground(instrument.x, instrument.z) - 0.04, instrument.z, this.quality.glass)
    this.props = new Props(this.layout, this.ground, options.memberColors)
    this.snowfall = new Snowfall(this.quality.flakes)
    this.vapour = new Vapour(tier === 'low' ? 16 : 34, terrain.uniforms.uDomeColor.value)
    this.airflow = new Airflow(this.layout)
    this.core = new IceCore(core.x, this.ground(core.x, core.z) - 0.03, core.z, core.angle, this.quality.glass)
    this.vents = this.layout.domes.map(() => 0)
    this.scene.add(this.instrument.group, this.props.group, this.snowfall.points, this.vapour.points, this.airflow.mesh, this.core.group)
    this.disposables.push(this.instrument, this.props, this.snowfall, this.vapour, this.airflow, this.core)
    this.core.group.updateMatrixWorld(true)

    const shadow = this.key.shadow
    this.key.castShadow = this.quality.shadowSize > 0
    shadow.mapSize.set(this.quality.shadowSize || 1, this.quality.shadowSize || 1)
    shadow.camera.left = -17
    shadow.camera.right = 17
    shadow.camera.top = 17
    shadow.camera.bottom = -15
    shadow.camera.near = 5
    shadow.camera.far = 130
    shadow.bias = -0.0005
    shadow.normalBias = 0.035
    shadow.radius = 3.5
    this.key.target.position.set(0, 0, 3)
    this.doorLight.position.set(0, 0.85, 3.5)
    this.scene.add(this.key, this.key.target, this.hemisphere, this.doorLight)

    this.rig = new Rig(CHAPTERS.map(chapter => FRAMINGS[chapter.id]))
    this.pipeline = new Pipeline({
      samples: this.quality.samples,
      depthOfField: this.quality.depthOfField,
      bloom: this.quality.bloom,
    })
    this.snap()
  }

  /** Bring every eased value to where it is heading, so the first frame is already settled. */
  private snap() {
    this.progress = this.goal
    this.hour = this.input.hour
    this.warmth = this.input.target
    this.layout.domes.forEach((_, i) => {
      const lamp = this.lampFor(i)
      this.lamps[i].color.copy(lamp.color)
      this.lamps[i].power = lamp.power
    })
  }

  setInput(input: SceneInput) {
    this.input = input
  }

  /** Where the story is, in chapters. */
  setProgress(progress: number, immediate = false) {
    this.goal = progress
    if (immediate || this.calm) this.progress = progress
  }

  setPointer(x: number, y: number) {
    this.pointer.x = x
    this.pointer.y = y
  }

  /** Fade the picture to night and back, for arriving and leaving. */
  setCurtain(closed: boolean, immediate = false) {
    this.fadeGoal = closed ? 1 : 0
    if (immediate) this.fade = this.fadeGoal
  }

  resize(width: number, height: number) {
    if (this.disposed) return
    this.width = Math.max(1, width)
    this.height = Math.max(1, height)
    this.applySize()
  }

  private applySize() {
    const device = Math.min(window.devicePixelRatio || 1, 2)
    const wanted = this.width * this.height * device * device
    const scale = device * Math.min(1, Math.sqrt(this.pixels / wanted))
    const w = Math.max(2, Math.round(this.width * scale))
    const h = Math.max(2, Math.round(this.height * scale))
    this.renderer.setSize(w, h, false)
    this.pipeline.setSize(w, h)
  }

  start() {
    if (this.running || this.disposed) return
    this.running = true
    this.last = performance.now()
    this.renderer.setAnimationLoop(this.frame)
  }

  stop() {
    this.running = false
    this.renderer.setAnimationLoop(null)
  }

  /** Draw one frame now, whether or not the loop is running. */
  renderOnce() {
    this.frame(performance.now())
  }

  /** Where a point in the world lands on the screen, in CSS pixels. */
  toScreen(x: number, y: number, z: number, out: { x: number; y: number; visible: boolean }) {
    this.projected.set(x, y, z).project(this.camera)
    out.x = (this.projected.x * 0.5 + 0.5) * this.width
    out.y = (-this.projected.y * 0.5 + 0.5) * this.height
    out.visible = this.projected.z < 1 && this.projected.z > -1
    return out
  }

  private handleLost = (event: Event) => {
    event.preventDefault()
    this.stop()
    this.onContextLost?.()
  }

  /** The colour and strength of the lamp in one dome. */
  private lampFor(index: number) {
    const { mode, running, away, rooms, target } = this.input
    const room = rooms[index] ?? rooms[0]
    const color = this.scratch
    let power = 1
    if (mode === 'cool') {
      color.copy(coolLamp)
      power = running === 'cooling' ? 0.95 : 0.8
    } else {
      lampRamp(room.heated ? target : target - 3, color)
      power = running === 'heating' ? 1.12 : 0.92
    }
    if (mode === 'off') {
      color.copy(emberLamp)
      power = 0.09
    } else if (!room.heated) {
      power = 0.1
    } else if (away) {
      power *= 0.3
    }
    return { color, power }
  }

  private frame = (now: number) => {
    if (this.disposed) return
    const elapsed = now - this.last
    const dt = clamp(elapsed / 1000, 0, 0.1)
    this.last = now
    if (!this.calm) this.time += dt
    const input = this.input

    this.progress = this.calm ? this.goal : damp(this.progress, this.goal, 5.2, dt)
    this.fade = damp(this.fade, this.fadeGoal, 2.4, dt)
    this.warmth = damp(this.warmth, input.target, 2.2, dt)

    // The clock turns the short way round, so a preview of the day never spins the sky backwards through noon.
    const turn = ((input.hour - this.hour + 36) % 24) - 12
    this.hour += Math.abs(turn) < 0.001 ? turn : turn * (1 - Math.exp(-3.2 * dt))
    const atmosphere = updateAtmosphere(this.atmosphere, this.hour)

    // Lamps.
    const flicker = 1 + Math.sin(this.time * 7.3) * 0.012 + Math.sin(this.time * 12.7 + 1.1) * 0.009
    this.layout.domes.forEach((_, i) => {
      const lamp = this.lampFor(i)
      const current = this.lamps[i]
      current.color.lerp(lamp.color, 1 - Math.exp(-2.6 * dt))
      current.power = damp(current.power, lamp.power, 2.2, dt)
      this.terrain.uDomeColor.value[i].copy(current.color)
      this.terrain.uDome.value[i].w = current.power * flicker
    })
    const main = this.lamps[0]
    this.doorLight.color.copy(main.color)
    this.doorLight.intensity = main.power * 1.8 * flicker

    // Sky and light.
    const cold = input.mode === 'off' ? 1.15 : input.mode === 'cool' ? 1.25 : 0.95
    this.mood.aurora = damp(this.mood.aurora, cold, 1.2, dt)
    auroraLow(this.warmth, this.mood.auroraLow)
    auroraHigh(this.warmth, this.mood.auroraHigh)
    this.key.position.copy(atmosphere.keyDir).multiplyScalar(60).add(this.key.target.position)
    this.key.color.copy(atmosphere.keyColor)
    this.key.intensity = atmosphere.keyPower
    this.hemisphere.color.copy(atmosphere.skyLight).lerp(this.mood.auroraLow, 0.05 * atmosphere.night * this.mood.aurora)
    this.hemisphere.groundColor.copy(atmosphere.skyLight).multiplyScalar(0.3)
    this.hemisphere.intensity = atmosphere.ambient
    this.terrain.uKeyDir.value.copy(atmosphere.keyDir)
    this.terrain.uKeyColor.value.copy(atmosphere.keyColor).multiplyScalar(atmosphere.keyPower)
    this.terrain.uTime.value = this.time

    this.rig.apply(this.camera, this.progress, this.width, this.height, this.time, this.pointer, dt, this.ground)
    this.sky.update(this.camera, atmosphere, this.time, this.mood)
    this.fog.color.copy(this.sky.fog)
    this.fog.density = atmosphere.fogDensity
    this.refreshReflections(now)
    this.furnish(dt, atmosphere, flicker)

    // A warm house grades the picture a touch warmer; a cold one, cooler.
    const warm = smoothstep(17, 26, this.warmth) - 0.45
    this.shadowTint.setRGB(1 - warm * 0.03, 1, 1 + warm * 0.035)
    this.lightTint.setRGB(1 + warm * 0.05, 1 + warm * 0.012, 1 - warm * 0.05)
    this.pipeline.render(this.renderer, this.scene, this.camera, {
      time: this.time,
      exposure: atmosphere.exposure,
      focus: this.rig.focus,
      aperture: this.rig.aperture,
      fade: this.fade,
      shadowTint: this.shadowTint,
      lightTint: this.lightTint,
    })

    this.adapt(elapsed)
    this.measure(elapsed)
    this.onFrame?.({ progress: this.progress, time: this.time })
  }

  /** Times a handful of frames once the shaders are compiled, so the page can tell a device that cannot keep up. */
  private measure(elapsed: number) {
    if (!this.samples) return
    this.drawn += 1
    // The first frames compile every shader, and say nothing about the ones after them.
    if (this.drawn <= 3) return
    this.samples.push(elapsed)
    // Three frames this long are answer enough (the middle one will be slow whatever follows); no need
    // to sit through the rest.
    const hopeless = this.samples.filter(ms => ms > 700).length >= 3
    if (this.samples.length < 5 && !hopeless) return
    // The middle one, so a single hitch does not condemn a device that is otherwise fine.
    const sorted = [...this.samples].sort((a, b) => a - b)
    this.samples = null
    this.onMeasured?.(sorted[sorted.length >> 1])
  }

  /** Everything in the camp that moves or glows: the instrument, the weather, the air and the record. */
  private furnish(dt: number, atmosphere: Atmosphere, flicker: number) {
    const input = this.input
    const main = this.lamps[0]
    const [ar, ag, ab] = warmthRgb(this.warmth)
    this.accent.setRGB(ar / 255, ag / 255, ab / 255, SRGBColorSpace)
    spiritRamp(input.indoor, this.liquid)
    this.instrument.update(dt, this.time, {
      target: input.target,
      indoor: input.indoor,
      min: input.min,
      max: input.max,
      fahrenheit: input.fahrenheit,
      accent: this.accent,
      liquid: this.liquid,
    })
    this.terrain.uInst.value.z = 0.7
    this.terrain.uInstColor.value.copy(this.liquid)

    // Weather: it blows harder and snows more when the heating is off.
    this.storm = damp(this.storm, input.mode === 'off' ? 1 : 0, 0.8, dt)
    const pixels = this.renderer.domElement.height / (2 * Math.tan((this.camera.fov * Math.PI) / 360))
    const snow = this.snowfall.points.material.uniforms
    snow.uTime.value = this.time
    snow.uCam.value.copy(this.camera.position)
    snow.uPixels.value = pixels
    snow.uAmount.value = lerp(0.42, 1, this.storm)
    snow.uGust.value = lerp(0.5, 1.7, this.storm)
    snow.uFall.value = lerp(0.5, 0.8, this.storm)
    daylight(snow.uTint.value, atmosphere, 0.75, 0.3)
    snow.uLamp.value.copy(main.color).multiplyScalar(main.power * 1.4)

    // Steam from each vent while its room is being heated, and cold air from the door when the house is cooling.
    const vapour = this.vapour.points.material.uniforms
    this.layout.domes.forEach((dome, i) => {
      const room = input.rooms[i] ?? input.rooms[0]
      const working = input.mode !== 'off' && room.heated && !input.away
      const goal = !working ? 0.04 : input.running === 'heating' ? 1 : input.mode === 'cool' ? 0.1 : 0.32
      this.vents[i] = damp(this.vents[i], goal, 1.1, dt)
      this.vapour.vents[i].set(dome.x, dome.height + 0.08, dome.z, this.vents[i])
    })
    this.mist = damp(this.mist, input.mode === 'cool' ? (input.running === 'cooling' ? 1 : 0.55) : 0, 1, dt)
    const entrance = this.layout.passages[0]
    this.vapour.door.set(entrance.bx, 0, entrance.bz - 0.2, this.mist)
    vapour.uTime.value = this.time
    vapour.uPixels.value = pixels
    daylight(vapour.uSky.value, atmosphere, 0.9, 0.35)

    // The fan. It shows most in its own chapter and stays a hint everywhere else.
    const fan = input.mode === 'off' && input.fan === 'auto'
      ? 0
      : input.fan === 'high' ? 1 : input.fan === 'low' ? 0.5 : input.fan === 'circulate' ? 0.72 : input.running === 'idle' ? 0.2 : 0.55
    this.breeze = damp(this.breeze, fan, 1.6, dt)
    const near = 1 - smoothstep(0.35, 1.1, Math.abs(this.progress - chapterIndex('air')))
    const air = this.airflow.mesh.material.uniforms
    air.uPhase.value += dt * (0.05 + this.breeze * 0.3)
    air.uStrength.value = this.breeze * near
    air.uLoops.value = damp(air.uLoops.value, input.fan === 'circulate' ? 1 : 0.12, 2, dt)
    air.uWarm.value.copy(this.accent)

    daylight(this.flagLight, atmosphere, 0.5, 0.28)
    this.props.update(this.time, lerp(0.35, 1, this.storm), main.color, main.power * flicker, this.flagLight)
    this.core.update(dt, input.history, input.pickedDay, coreRamp)
  }

  /** The place on screen of the top of a dome, for its label. */
  domeAt(index: number, out: { x: number; y: number; visible: boolean }) {
    const dome = this.layout.domes[index]
    if (dome) return this.toScreen(dome.x, dome.height + 0.55, dome.z, out)
    out.visible = false
    return out
  }

  /** The place on screen of one day's band in the ice core. */
  dayAt(day: number, out: { x: number; y: number; visible: boolean }) {
    this.core.dayAt(day, this.projected)
    return this.toScreen(this.projected.x, this.projected.y, this.projected.z, out)
  }

  /** Reflections follow the sky, but only need redrawing when it has visibly changed. */
  private refreshReflections(now: number) {
    const stamp = this.envStamp
    if (
      this.envTarget
      && (now - stamp.at < 350 || (Math.abs(this.hour - stamp.hour) < 0.12 && Math.abs(this.warmth - stamp.warmth) < 0.4))
    ) return
    const previous = this.envTarget
    this.envTarget = this.pmrem.fromScene(this.envScene, 0, 1, 200)
    this.scene.environment = this.envTarget.texture
    this.scene.environmentIntensity = lerp(0.4, 0.6, 1 - this.atmosphere.night)
    previous?.dispose()
    stamp.at = now
    stamp.hour = this.hour
    stamp.warmth = this.warmth
  }

  /** Give up resolution before giving up smoothness, and take it back when there is room. */
  private adapt(elapsed: number) {
    if (this.calm || elapsed <= 0 || elapsed > 250) return
    if (elapsed > 24) {
      this.slow += 1
      this.fast = 0
    } else if (elapsed < 15) {
      this.fast += 1
      this.slow = Math.max(0, this.slow - 1)
    }
    if (this.slow > 24 && this.pixels > this.quality.minPixels) {
      this.pixels = Math.max(this.quality.minPixels, this.pixels * 0.82)
      this.slow = 0
      this.applySize()
    } else if (this.fast > 360 && this.pixels < this.quality.pixels) {
      this.pixels = Math.min(this.quality.pixels, this.pixels * 1.12)
      this.fast = 0
      this.applySize()
    }
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.stop()
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleLost)
    for (const item of this.disposables) item.dispose()
    this.sky.dispose()
    this.pipeline.dispose()
    this.envTarget?.dispose()
    this.pmrem.dispose()
    this.key.shadow.map?.dispose()
    this.renderer.dispose()
  }
}
