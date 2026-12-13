import {
  type Camera,
  Color,
  DepthTexture,
  HalfFloatType,
  LinearFilter,
  type PerspectiveCamera,
  type Scene,
  ShaderMaterial,
  UnsignedIntType,
  Vector2,
  type WebGLRenderer,
  WebGLRenderTarget,
} from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { noiseGlsl } from './glsl'

const quadVertex = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`

const cocGlsl = /* glsl */ `
#include <packing>
uniform sampler2D tDepth;
uniform float uNear;
uniform float uFar;
uniform float uFocus;
uniform float uAperture;
uniform float uMaxBlur;
// Blur radius in half-resolution pixels. Negative in front of the plane of focus.
float circleOfConfusion(vec2 uv) {
  float z = -perspectiveDepthToViewZ(texture2D(tDepth, uv).x, uNear, uFar);
  float coc = (1.0 / uFocus - 1.0 / z) * uAperture;
  return clamp(coc, -uMaxBlur, uMaxBlur);
}
`

/** Half-size copy of the picture with each pixel's blur radius in alpha. */
const downFragment = /* glsl */ `
uniform sampler2D tColor;
uniform vec2 uTexel;
varying vec2 vUv;
${cocGlsl}
void main() {
  vec3 sum = vec3(0.0);
  float weight = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 uv = vUv + (vec2(float(i % 2), float(i / 2)) - 0.5) * uTexel;
    vec3 c = texture2D(tColor, uv).rgb;
    // Weighting by brightness keeps a single hot pixel from flickering once it is blurred.
    float w = 1.0 / (1.0 + max(c.r, max(c.g, c.b)));
    sum += c * w;
    weight += w;
  }
  gl_FragColor = vec4(sum / weight, circleOfConfusion(vUv));
}
`

const gatherFragment = /* glsl */ `
uniform sampler2D tHalf;
uniform vec2 uTexel;
uniform float uMaxBlur;
varying vec2 vUv;
void main() {
  vec4 centre = texture2D(tHalf, vUv);
  float centreSize = abs(centre.a);
  vec3 color = centre.rgb;
  float total = 1.0;
  float radius = 0.7;
  float angle = 0.0;
  for (int i = 0; i < 90; i++) {
    if (radius >= uMaxBlur) break;
    vec4 tap = texture2D(tHalf, vUv + vec2(cos(angle), sin(angle)) * uTexel * radius);
    float size = abs(tap.a);
    // Something behind the centre cannot smear across what is sharp in front of it.
    if (tap.a > centre.a) size = min(size, centreSize * 2.0);
    float m = smoothstep(radius - 0.5, radius + 0.5, size);
    color += mix(color / total, tap.rgb, m);
    total += 1.0;
    radius += 0.7 / radius;
    angle += 2.39996323;
  }
  gl_FragColor = vec4(color / total, centreSize);
}
`

const composeFragment = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tBlur;
varying vec2 vUv;
${cocGlsl}
void main() {
  vec3 sharp = texture2D(tColor, vUv).rgb;
  #ifdef DEPTH_OF_FIELD
    vec4 blur = texture2D(tBlur, vUv);
    // With the lens stopped right down the blur buffer is not redrawn, so it must not be read.
    float amount = smoothstep(0.5, 2.2, max(abs(circleOfConfusion(vUv)), blur.a * 0.6)) * step(0.0001, uAperture);
    gl_FragColor = vec4(mix(sharp, blur.rgb, amount), 1.0);
  #else
    gl_FragColor = vec4(sharp, 1.0);
  #endif
}
`

const finalFragment = /* glsl */ `
#include <tonemapping_pars_fragment>
uniform sampler2D tColor;
uniform float uTime;
uniform float uExposure;
uniform float uAberration;
uniform float uVignette;
uniform float uGrain;
uniform float uFade;
uniform float uAspect;
uniform vec3 uFadeColor;
uniform vec3 uShadowTint;
uniform vec3 uLightTint;
varying vec2 vUv;
${noiseGlsl}
void main() {
  vec2 c = vUv - 0.5;
  float r2 = dot(c, c);
  // The edge of a real lens splits colour a little.
  vec2 shift = c * r2 * uAberration;
  vec3 col = vec3(
    texture2D(tColor, vUv + shift).r,
    texture2D(tColor, vUv).g,
    texture2D(tColor, vUv - shift).b
  ) * uExposure;

  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col *= mix(uShadowTint, uLightTint, smoothstep(0.02, 0.6, luma));

  float edge = length(c * vec2(min(uAspect, 1.6), 1.0)) * 1.25;
  col *= 1.0 - uVignette * smoothstep(0.35, 1.05, edge);

  col = ACESFilmicToneMapping(col);
  col = sRGBTransferOETF(vec4(col, 1.0)).rgb;

  // Grain, which also breaks up the banding a dark sky would otherwise show.
  float n = hash12(gl_FragCoord.xy + fract(uTime * 7.0) * vec2(113.0, 71.0)) - 0.5;
  col += n * (uGrain + 1.5 / 255.0);
  col = mix(col, uFadeColor, uFade);
  gl_FragColor = vec4(col, 1.0);
}
`

export interface Grade {
  time: number
  exposure: number
  /** Distance to the plane of focus, in metres. */
  focus: number
  /** 0 turns depth of field off for the frame. */
  aperture: number
  fade: number
  shadowTint: Color
  lightTint: Color
}

export interface PipelineOptions {
  samples: number
  depthOfField: boolean
  bloom: boolean
}

/** Scene → depth of field → bloom → lens and film. */
export class Pipeline {
  private readonly scene: WebGLRenderTarget
  private readonly halfA: WebGLRenderTarget
  private readonly halfB: WebGLRenderTarget
  private readonly full: WebGLRenderTarget
  private readonly quad = new FullScreenQuad()
  private readonly down: ShaderMaterial
  private readonly gather: ShaderMaterial
  private readonly compose: ShaderMaterial
  private readonly final: ShaderMaterial
  private readonly bloom: UnrealBloomPass | null
  private readonly options: PipelineOptions
  private readonly size = new Vector2(1, 1)

  constructor(options: PipelineOptions) {
    this.options = options
    const target = (samples = 0) =>
      new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false })
    this.scene = new WebGLRenderTarget(1, 1, {
      type: HalfFloatType,
      samples: options.samples,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      depthTexture: new DepthTexture(1, 1, UnsignedIntType),
    })
    this.halfA = target()
    this.halfB = target()
    this.full = target()

    const depth = {
      tDepth: { value: this.scene.depthTexture },
      uNear: { value: 0.1 },
      uFar: { value: 1000 },
      uFocus: { value: 10 },
      uAperture: { value: 0 },
      uMaxBlur: { value: 9 },
    }
    const material = (fragmentShader: string, uniforms: ShaderMaterial['uniforms'], defines = {}) =>
      new ShaderMaterial({ vertexShader: quadVertex, fragmentShader, uniforms, defines, depthTest: false, depthWrite: false, toneMapped: false })
    this.down = material(downFragment, { ...depth, tColor: { value: this.scene.texture }, uTexel: { value: new Vector2() } })
    this.gather = material(gatherFragment, {
      tHalf: { value: this.halfA.texture },
      uTexel: { value: new Vector2() },
      uMaxBlur: depth.uMaxBlur,
    })
    this.compose = material(
      composeFragment,
      { ...depth, tColor: { value: this.scene.texture }, tBlur: { value: this.halfB.texture } },
      options.depthOfField ? { DEPTH_OF_FIELD: '' } : {},
    )
    this.final = material(finalFragment, {
      tColor: { value: this.full.texture },
      uTime: { value: 0 },
      uExposure: { value: 1 },
      uAberration: { value: 0.007 },
      uVignette: { value: 0.42 },
      uGrain: { value: 0.028 },
      uFade: { value: 1 },
      uAspect: { value: 1 },
      uFadeColor: { value: new Color('#04070f').convertLinearToSRGB() },
      uShadowTint: { value: new Color(1, 1, 1) },
      uLightTint: { value: new Color(1, 1, 1) },
    })
    this.bloom = options.bloom ? new UnrealBloomPass(new Vector2(1, 1), 0.42, 0.5, 1.0) : null
  }

  setSize(width: number, height: number) {
    this.size.set(width, height)
    this.scene.setSize(width, height)
    this.full.setSize(width, height)
    const hw = Math.max(1, Math.round(width / 2))
    const hh = Math.max(1, Math.round(height / 2))
    this.halfA.setSize(hw, hh)
    this.halfB.setSize(hw, hh)
    this.down.uniforms.uTexel.value.set(1 / width, 1 / height)
    this.gather.uniforms.uTexel.value.set(1 / hw, 1 / hh)
    this.final.uniforms.uAspect.value = width / height
    this.bloom?.setSize(width, height)
  }

  render(renderer: WebGLRenderer, scene: Scene, camera: Camera, grade: Grade) {
    const lens = camera as PerspectiveCamera
    renderer.setRenderTarget(this.scene)
    renderer.render(scene, camera)

    const blurred = this.options.depthOfField && grade.aperture > 0.0005
    for (const pass of [this.down, this.compose]) {
      pass.uniforms.uNear.value = lens.near
      pass.uniforms.uFar.value = lens.far
      pass.uniforms.uFocus.value = grade.focus
      // The radius is counted in half-size pixels, so it scales with the picture.
      pass.uniforms.uAperture.value = blurred ? grade.aperture * this.size.y * 0.5 : 0
    }
    if (blurred) {
      this.quad.material = this.down
      renderer.setRenderTarget(this.halfA)
      this.quad.render(renderer)
      this.quad.material = this.gather
      renderer.setRenderTarget(this.halfB)
      this.quad.render(renderer)
    }
    this.quad.material = this.compose
    renderer.setRenderTarget(this.full)
    this.quad.render(renderer)

    this.bloom?.render(renderer, this.full, this.full, 0, false)

    const u = this.final.uniforms
    u.uTime.value = grade.time
    u.uExposure.value = grade.exposure
    u.uFade.value = grade.fade
    u.uShadowTint.value.copy(grade.shadowTint)
    u.uLightTint.value.copy(grade.lightTint)
    this.quad.material = this.final
    renderer.setRenderTarget(null)
    this.quad.render(renderer)
  }

  dispose() {
    this.scene.depthTexture?.dispose()
    for (const target of [this.scene, this.halfA, this.halfB, this.full]) target.dispose()
    for (const material of [this.down, this.gather, this.compose, this.final]) material.dispose()
    this.bloom?.dispose()
    this.quad.dispose()
  }
}
