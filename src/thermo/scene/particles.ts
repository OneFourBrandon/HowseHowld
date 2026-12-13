import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  NormalBlending,
  Points,
  ShaderMaterial,
  Vector3,
  Vector4,
} from 'three'
import { MAX_DOMES } from './layout'
import { seeded } from './util'

/** Falling snow in a box that travels with the camera, so it is everywhere without being drawn everywhere. */
export class Snowfall {
  readonly points: Points<BufferGeometry, ShaderMaterial>

  constructor(count: number) {
    const random = seeded(909)
    const seeds = new Float32Array(count * 3)
    const sizes = new Float32Array(count)
    for (let i = 0; i < count; i += 1) {
      seeds[i * 3] = random()
      seeds[i * 3 + 1] = random()
      seeds[i * 3 + 2] = random()
      sizes[i] = 0.4 + random() * random() * 1.6
    }
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(seeds, 3))
    geometry.setAttribute('aSize', new BufferAttribute(sizes, 1))
    const material = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: NormalBlending,
      uniforms: {
        uTime: { value: 0 },
        uBox: { value: new Vector3(34, 16, 34) },
        uCam: { value: new Vector3() },
        uWind: { value: new Vector3(0.82, 0, 0.57) },
        uGust: { value: 0.4 },
        uFall: { value: 0.55 },
        uAmount: { value: 0.5 },
        uPixels: { value: 800 },
        uTint: { value: new Color() },
        uLampAt: { value: new Vector3(0, 1, 4.2) },
        uLamp: { value: new Color() },
      },
      vertexShader: /* glsl */ `
        attribute float aSize;
        uniform float uTime;
        uniform vec3 uBox;
        uniform vec3 uCam;
        uniform vec3 uWind;
        uniform float uGust;
        uniform float uFall;
        uniform float uAmount;
        uniform float uPixels;
        uniform vec3 uLampAt;
        varying float vAlpha;
        varying float vWarm;
        void main() {
          vec3 seed = position;
          vec3 p = seed * uBox;
          float speed = 0.55 + aSize * 0.5;
          p.y -= uTime * uFall * speed;
          p += uWind * uTime * uGust * (0.6 + seed.y * 0.8);
          p.x += sin(uTime * 0.7 + seed.z * 43.0) * 0.22;
          p.z += cos(uTime * 0.6 + seed.x * 37.0) * 0.22;
          p = mod(p - uCam + uBox * 0.5, uBox) - uBox * 0.5 + uCam;
          vec4 mv = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          float dist = max(-mv.z, 0.05);
          float size = aSize * 0.02 * uPixels / dist;
          gl_PointSize = clamp(size, 1.0, 46.0);
          // A flake close to the lens is a big soft disc, and a faint one.
          float soft = clamp(8.0 / size, 0.06, 1.0);
          float edge = 1.0 - smoothstep(0.36, 0.5, length((p - uCam) / uBox));
          vAlpha = soft * edge * smoothstep(0.25, 0.9, dist) * step(seed.x * 0.999, uAmount) * min(size, 1.0);
          vWarm = exp(-length(p - uLampAt) * 0.42);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uTint;
        uniform vec3 uLamp;
        varying float vAlpha;
        varying float vWarm;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          float disc = smoothstep(0.5, 0.18, d);
          if (disc * vAlpha < 0.004) discard;
          gl_FragColor = vec4(uTint + uLamp * vWarm, disc * vAlpha);
        }
      `,
    })
    this.points = new Points(geometry, material)
    this.points.frustumCulled = false
    this.points.renderOrder = 6
  }

  dispose() {
    this.points.geometry.dispose()
    this.points.material.dispose()
  }
}

/** Warm air leaving the top of each dome, and cold air spilling from the door when the house is cooling. */
export class Vapour {
  readonly points: Points<BufferGeometry, ShaderMaterial>
  /** x, y, z of each vent, and how hard it is steaming. */
  readonly vents: Vector4[] = Array.from({ length: MAX_DOMES }, () => new Vector4())
  readonly door = new Vector4()

  constructor(perVent: number, domeColors: Color[]) {
    const random = seeded(31337)
    const total = perVent * (MAX_DOMES + 1)
    const seeds = new Float32Array(total * 3)
    const source = new Float32Array(total)
    for (let i = 0; i < total; i += 1) {
      seeds[i * 3] = random()
      seeds[i * 3 + 1] = random()
      seeds[i * 3 + 2] = random()
      source[i] = Math.floor(i / perVent)
    }
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(seeds, 3))
    geometry.setAttribute('aSource', new BufferAttribute(source, 1))
    const material = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uVent: { value: this.vents },
        uDoor: { value: this.door },
        uDomeColor: { value: domeColors },
        uSky: { value: new Color() },
        uPixels: { value: 800 },
      },
      vertexShader: /* glsl */ `
        attribute float aSource;
        uniform float uTime;
        uniform vec4 uVent[${MAX_DOMES}];
        uniform vec4 uDoor;
        uniform vec3 uDomeColor[${MAX_DOMES}];
        uniform vec3 uSky;
        uniform float uPixels;
        varying vec4 vColor;
        void main() {
          vec3 seed = position;
          int index = int(aSource + 0.5);
          float life = fract(uTime * (0.1 + seed.y * 0.06) + seed.x);
          vec3 p;
          float strength;
          float size;
          vec3 lit;
          if (index < ${MAX_DOMES}) {
            vec4 vent = uVent[index];
            strength = vent.w;
            float rise = life * (2.6 + seed.z * 1.6);
            p = vent.xyz + vec3(0.0, rise, 0.0);
            // The plume leans downwind and spreads as it climbs.
            p.xz += vec2(0.82, 0.57) * rise * rise * 0.16;
            p.x += sin(uTime * 0.9 + seed.z * 31.0 + life * 5.0) * 0.14 * (0.3 + life);
            p.z += cos(uTime * 0.8 + seed.x * 29.0 + life * 4.0) * 0.14 * (0.3 + life);
            size = 0.22 + life * 0.95;
            lit = mix(uDomeColor[index] * 0.6, uSky, smoothstep(0.0, 0.55, life));
          } else {
            strength = uDoor.w;
            float run = life * (3.4 + seed.z * 2.0);
            p = uDoor.xyz + vec3((seed.x - 0.5) * (0.7 + run * 0.9), 0.1 + seed.y * 0.16 + run * 0.03, run);
            p.x += sin(uTime * 0.5 + seed.z * 20.0) * 0.2 * life;
            size = 0.5 + life * 1.1;
            lit = mix(vec3(0.45, 0.75, 1.0) * 0.5, uSky, life);
          }
          vec4 mv = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          float dist = max(-mv.z, 0.1);
          gl_PointSize = clamp(size * uPixels / dist, 1.0, 220.0);
          float fade = smoothstep(0.0, 0.12, life) * (1.0 - life) * (1.0 - life);
          vColor = vec4(lit, fade * strength * 0.11 * smoothstep(0.3, 1.2, dist));
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec4 vColor;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          float puff = smoothstep(0.5, 0.0, d);
          gl_FragColor = vec4(vColor.rgb * puff * puff * vColor.a, 1.0);
        }
      `,
    })
    this.points = new Points(geometry, material)
    this.points.frustumCulled = false
    this.points.renderOrder = 5
  }

  dispose() {
    this.points.geometry.dispose()
    this.points.material.dispose()
  }
}
