import {
  BackSide,
  BufferAttribute,
  BufferGeometry,
  Color,
  Matrix4,
  Mesh,
  type PerspectiveCamera,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
} from 'three'
import type { Atmosphere } from './atmosphere'
import { noiseGlsl } from './glsl'
import { smoothstep } from './util'

const vertex = /* glsl */ `
varying vec2 vNdc;
void main() {
  vNdc = position.xy;
  gl_Position = vec4(position.xy, 1.0, 1.0);
}
`

const fragment = /* glsl */ `
uniform mat4 uInvProj;
uniform mat4 uCamWorld;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGlow;
uniform vec3 uFog;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uDogA;
uniform vec3 uDogB;
uniform vec3 uMoonDir;
uniform vec3 uAuroraLow;
uniform vec3 uAuroraHigh;
uniform float uTime;
uniform float uNight;
uniform float uSunVisible;
uniform float uMoonVisible;
uniform float uAurora;
varying vec2 vNdc;

${noiseGlsl}

vec3 stars(vec3 d, float scale, float density) {
  vec3 p = d * scale;
  // Never let a star fall below a pixel, or it shimmers as the camera moves.
  float px = max(fwidth(p.x), max(fwidth(p.y), fwidth(p.z)));
  vec3 cell = floor(p);
  vec3 rnd = hash33(cell);
  vec3 offset = (rnd - 0.5) * 0.6;
  float dist = length(fract(p) - 0.5 - offset);
  float size = max(0.05 + rnd.x * 0.05, px * 1.15);
  float core = smoothstep(size, 0.0, dist);
  float bright = pow(rnd.z, density) * (0.05 * 0.05) / (size * size) * 22.0;
  float twinkle = 0.72 + 0.28 * sin(uTime * (1.5 + rnd.y * 3.5) + rnd.x * 40.0);
  vec3 tint = mix(vec3(0.72, 0.84, 1.0), vec3(1.0, 0.9, 0.78), rnd.y);
  return tint * core * bright * twinkle;
}

vec3 aurora(vec3 d, float dither) {
  if (d.y < 0.03 || uAurora < 0.004) return vec3(0.0);
  const float low = 70.0;
  const float high = 175.0;
  float t0 = low / d.y;
  float t1 = high / d.y;
  float dt = (t1 - t0) / float(AURORA_STEPS);
  float t = t0 + dt * dither;
  vec3 sum = vec3(0.0);
  for (int i = 0; i < AURORA_STEPS; i++) {
    vec3 p = d * t;
    float hgt = (p.y - low) / (high - low);
    vec2 q = p.xz * 0.0045;
    float warp = vnoise(q * 0.8 + vec2(uTime * 0.016, 3.0)) * 2.0 - 1.0;
    float sheet = 0.0;
    for (int k = 0; k < 3; k++) {
      float fk = float(k);
      float centre = -0.72 - fk * 0.58
        + 0.36 * sin(q.x * (1.15 + fk * 0.35) + fk * 2.4 + uTime * (0.045 + fk * 0.012))
        + 0.3 * warp;
      float across = (q.y - centre) / (0.055 + fk * 0.02);
      float band = exp(-across * across);
      // Fine vertical rays that drift along the curtain.
      float ray = vnoise(vec2(q.x * 24.0 + fk * 7.3 + warp * 2.0, uTime * 0.3 + fk * 5.0));
      ray = 0.16 + 0.84 * ray * ray * ray;
      float lift = 0.1 * vnoise(vec2(q.x * 3.0 + fk * 11.0, uTime * 0.05));
      float h = hgt - lift;
      float profile = smoothstep(0.0, 0.035, h) * exp(-max(h, 0.0) * (2.3 + fk * 0.7) / (0.45 + ray));
      // Each curtain is an arc with two ends, not a wall across the whole sky.
      float reachX = exp(-pow((q.x - 0.5 + fk * 0.9) / (1.9 - fk * 0.3), 4.0));
      sheet += band * ray * profile * reachX * (1.0 - fk * 0.22);
    }
    vec3 tint = mix(uAuroraLow, uAuroraHigh, smoothstep(0.02, 0.62, hgt));
    sum += tint * sheet * dt * exp(-t * 0.0013);
    t += dt;
  }
  sum *= 0.12 * smoothstep(0.03, 0.2, d.y);
  // Looking along a curtain piles it up; let that saturate instead of burning out.
  return sum / (1.0 + dot(sum, vec3(0.3, 0.6, 0.1)) * 0.9);
}

void main() {
  vec4 view = uInvProj * vec4(vNdc, 1.0, 1.0);
  vec3 d = normalize((uCamWorld * vec4(view.xyz / view.w, 0.0)).xyz);

  float up = max(d.y, 0.0);
  float toHorizon = 1.0 - up;
  vec3 col = mix(uZenith, uHorizon, pow(toHorizon, 4.2));

  // Twilight gathers on the side the sun is on.
  vec2 sunSide = normalize(uSunDir.xz + vec2(1e-5));
  float facing = max(dot(normalize(d.xz + vec2(1e-5)), sunSide), 0.0);
  col += uGlow * pow(toHorizon, 7.0) * (0.22 + 0.9 * pow(facing, 3.0));
  col = mix(col, uFog, pow(toHorizon, 26.0) * 0.9);

  float aboveHorizon = smoothstep(-0.012, 0.012, d.y);

  // Sun, and the ice-crystal halo that cold air puts around it.
  float sd = dot(d, uSunDir);
  float sunAngle = acos(clamp(sd, -1.0, 1.0));
  float sunDisc = smoothstep(0.0165, 0.0135, sunAngle);
  vec3 sun = uSunColor * (sunDisc * 55.0 + exp(-sunAngle * 28.0) * 2.4 + exp(-sunAngle * 5.0) * 0.35);
  float haloRing = exp(-pow((sunAngle - 0.384) / 0.017, 2.0));
  vec3 haloTint = mix(vec3(1.0, 0.52, 0.36), vec3(0.62, 0.82, 1.0), smoothstep(0.365, 0.405, sunAngle));
  vec3 halo = haloTint * haloRing * 0.2;
  float dogA = exp(-pow(acos(clamp(dot(d, uDogA), -1.0, 1.0)) / 0.034, 2.0));
  float dogB = exp(-pow(acos(clamp(dot(d, uDogB), -1.0, 1.0)) / 0.034, 2.0));
  halo += vec3(1.0, 0.86, 0.7) * (dogA + dogB) * 0.55;
  col += (sun + halo * uSunColor) * uSunVisible * aboveHorizon;

  // Moon.
  float md = dot(d, uMoonDir);
  float moonAngle = acos(clamp(md, -1.0, 1.0));
  const float moonRadius = 0.02;
  vec3 moon = vec3(0.0);
  if (moonAngle < moonRadius * 1.2) {
    vec3 mx = normalize(cross(vec3(0.0, 1.0, 0.0), uMoonDir));
    vec3 my = cross(uMoonDir, mx);
    vec2 q = vec2(dot(d, mx), dot(d, my)) / moonRadius;
    float r = length(q);
    vec3 n = vec3(q, sqrt(max(1.0 - r * r, 0.0)));
    float lit = smoothstep(-0.2, 0.3, dot(n, normalize(vec3(-0.62, 0.3, 0.72))));
    float maria = 0.72 + 0.28 * fbm(q * 2.1 + 7.0);
    moon = vec3(0.86, 0.92, 1.0) * smoothstep(1.0, 0.93, r) * (0.035 + lit) * maria * 2.5;
  }
  moon += vec3(0.55, 0.7, 1.0) * (exp(-moonAngle * 26.0) * 0.22 + exp(-moonAngle * 5.0) * 0.03);
  moon += vec3(0.6, 0.75, 1.0) * exp(-pow((moonAngle - 0.384) / 0.02, 2.0)) * 0.03;
  col += moon * uMoonVisible * aboveHorizon;

  if (uNight > 0.004 && d.y > -0.02) {
    float extinction = smoothstep(0.0, 0.22, d.y);
    vec3 field = stars(d, 170.0, 7.0) + stars(d.zxy, 390.0, 10.0) * 0.8;
    // A faint river of unresolved stars.
    float river = exp(-pow(dot(d, normalize(vec3(0.62, 0.5, 0.6))) * 3.4, 2.0));
    field += vec3(0.5, 0.6, 0.9) * river * (0.012 + 0.03 * fbm(d.xz * 6.0 + d.y * 4.0));
    col += field * uNight * extinction;
    // Interleaved gradient noise hides the steps of the march far better than white noise.
    float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    col += aurora(d, dither) * uAurora;
  }

  gl_FragColor = vec4(col, 1.0);
}
`

// A plain version of the same sky, for the reflections on glass, ice and metal.
const envFragment = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGlow;
uniform vec3 uGround;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uMoonDir;
uniform vec3 uAuroraLow;
uniform float uSunVisible;
uniform float uMoonVisible;
uniform float uAurora;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float toHorizon = 1.0 - max(d.y, 0.0);
  vec3 col = mix(uZenith, uHorizon, pow(toHorizon, 4.2));
  vec2 sunSide = normalize(uSunDir.xz + vec2(1e-5));
  float facing = max(dot(normalize(d.xz + vec2(1e-5)), sunSide), 0.0);
  col += uGlow * pow(toHorizon, 7.0) * (0.22 + 0.9 * pow(facing, 3.0));
  col += uSunColor * (exp(-acos(clamp(dot(d, uSunDir), -1.0, 1.0)) * 9.0) * 14.0) * uSunVisible;
  col += vec3(0.6, 0.75, 1.0) * (exp(-acos(clamp(dot(d, uMoonDir), -1.0, 1.0)) * 9.0) * 1.6) * uMoonVisible;
  // The aurora as one broad smear, enough to tint a reflection.
  float band = exp(-pow((d.y - 0.42) / 0.2, 2.0)) * smoothstep(0.3, -0.6, d.z);
  col += uAuroraLow * band * uAurora * 0.14;
  col = mix(col, uGround, smoothstep(0.02, -0.08, d.y));
  gl_FragColor = vec4(col, 1.0);
}
`

const envVertex = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

export interface SkyMood {
  /** 0..1, how strong the aurora is tonight. */
  aurora: number
  auroraLow: Color
  auroraHigh: Color
}

const HALO_ANGLE = 0.384
const up = new Vector3(0, 1, 0)

export class Sky {
  readonly mesh: Mesh<BufferGeometry, ShaderMaterial>
  /** A sphere with the plain sky on its inside, rendered once in a while into the reflection map. */
  readonly envMesh: Mesh<SphereGeometry, ShaderMaterial>
  readonly fog = new Color()
  private readonly ground = new Color()

  constructor(auroraSteps: number) {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))
    const material = new ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: fragment,
      defines: { AURORA_STEPS: auroraSteps },
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uInvProj: { value: new Matrix4() },
        uCamWorld: { value: new Matrix4() },
        uZenith: { value: new Color() },
        uHorizon: { value: new Color() },
        uGlow: { value: new Color() },
        uFog: { value: this.fog },
        uSunDir: { value: new Vector3() },
        uSunColor: { value: new Color() },
        uDogA: { value: new Vector3() },
        uDogB: { value: new Vector3() },
        uMoonDir: { value: new Vector3() },
        uAuroraLow: { value: new Color() },
        uAuroraHigh: { value: new Color() },
        uTime: { value: 0 },
        uNight: { value: 1 },
        uSunVisible: { value: 0 },
        uMoonVisible: { value: 1 },
        uAurora: { value: 1 },
      },
    })
    this.mesh = new Mesh(geometry, material)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = -1000

    const uniforms = material.uniforms
    this.envMesh = new Mesh(
      new SphereGeometry(50, 32, 16),
      new ShaderMaterial({
        vertexShader: envVertex,
        fragmentShader: envFragment,
        side: BackSide,
        depthWrite: false,
        uniforms: {
          uZenith: uniforms.uZenith,
          uHorizon: uniforms.uHorizon,
          uGlow: uniforms.uGlow,
          uGround: { value: this.ground },
          uSunDir: uniforms.uSunDir,
          uSunColor: uniforms.uSunColor,
          uMoonDir: uniforms.uMoonDir,
          uAuroraLow: uniforms.uAuroraLow,
          uSunVisible: uniforms.uSunVisible,
          uMoonVisible: uniforms.uMoonVisible,
          uAurora: uniforms.uAurora,
        },
      }),
    )
  }

  update(camera: PerspectiveCamera, atmosphere: Atmosphere, time: number, mood: SkyMood) {
    const u = this.mesh.material.uniforms
    u.uInvProj.value.copy(camera.projectionMatrixInverse)
    u.uCamWorld.value.copy(camera.matrixWorld)
    u.uZenith.value.copy(atmosphere.zenith)
    u.uHorizon.value.copy(atmosphere.horizon)
    u.uGlow.value.copy(atmosphere.glow)
    u.uSunDir.value.copy(atmosphere.sunDir)
    u.uSunColor.value.copy(atmosphere.sunColor)
    u.uMoonDir.value.copy(atmosphere.moonDir)
    u.uTime.value = time
    u.uNight.value = atmosphere.night
    u.uSunVisible.value = smoothstep(-2.2, 0.6, atmosphere.sunElevation)
    u.uMoonVisible.value = smoothstep(1.5, -6, atmosphere.sunElevation)
    u.uAurora.value = mood.aurora * smoothstep(-4, -12, atmosphere.sunElevation)
    u.uAuroraLow.value.copy(mood.auroraLow)
    u.uAuroraHigh.value.copy(mood.auroraHigh)

    // Sun dogs sit on the halo, level with the sun.
    const spread = HALO_ANGLE / Math.max(Math.cos((atmosphere.sunElevation * Math.PI) / 180), 0.3)
    u.uDogA.value.copy(atmosphere.sunDir).applyAxisAngle(up, spread)
    u.uDogB.value.copy(atmosphere.sunDir).applyAxisAngle(up, -spread)

    // Distance fades to the colour of the sky where it meets the ground.
    this.fog.copy(atmosphere.horizon).lerp(atmosphere.zenith, 0.22)
    this.ground.copy(atmosphere.horizon).lerp(atmosphere.zenith, 0.5).multiplyScalar(0.55 + atmosphere.ambient * 0.35)
  }

  dispose() {
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
    this.envMesh.geometry.dispose()
    this.envMesh.material.dispose()
  }
}
