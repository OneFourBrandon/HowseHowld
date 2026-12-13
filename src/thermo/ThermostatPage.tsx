import '@fontsource-variable/bodoni-moda/opsz.css'
import '@fontsource-variable/hanken-grotesk/wght.css'
import './thermo.css'
import { ArrowLeft } from 'lucide-react'
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAppData } from '../state/AppDataContext'
import { goalOf, type Thermostat } from './api'
import { Chapter, type ChapterProps } from './chapters'
import { clock, degrees } from './format'
import { sunElevationAt } from './scene/atmosphere'
import { type SceneInput, type Tier, World } from './scene/World'
import { activeChapter, CHAPTER_SPAN, CHAPTERS, type ChapterId, chapterIndex, presence } from './story'
import { useThermostat } from './useThermostat'
import { warmthRgb } from './warmth'

const NIGHT = '#060b16'
/** Which side of the picture each chapter's words sit on, opposite whatever the camera is looking at. */
const SIDES: Record<ChapterId, 'left' | 'right'> = {
  arrive: 'left',
  target: 'right',
  mode: 'left',
  air: 'left',
  rooms: 'right',
  day: 'left',
  away: 'left',
  record: 'right',
  summary: 'left',
}

/** Slower than this per frame, about five a second, and the picture is a slideshow that holds up every tap. */
const SLOW_FRAME = 200

/** How much picture this device can draw, or null when it cannot draw one at all. */
function pickTier(): Tier | null {
  try {
    const gl = document.createElement('canvas').getContext('webgl2')
    if (!gl) return null
    const info = gl.getExtension('WEBGL_debug_renderer_info')
    const renderer = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : ''
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    if (/swiftshader|llvmpipe|software|basic render/i.test(renderer)) return 'low'
    const memory = (navigator as { deviceMemory?: number }).deviceMemory ?? 8
    if (window.matchMedia('(pointer: coarse)').matches || memory <= 4 || (navigator.hardwareConcurrency ?? 8) <= 4) return 'mid'
    return 'high'
  } catch {
    return null
  }
}

function sceneInput(t: Thermostat, hour: number, draft: number | null, picked: number | null): SceneInput {
  const most = Math.max(...t.history.map(day => day.hours), 1)
  return {
    target: draft ?? goalOf(t),
    indoor: t.indoor,
    mode: t.mode,
    running: t.running,
    fan: t.fan,
    away: t.away.on,
    rooms: t.rooms.map(room => ({ temp: room.temp, heated: room.heated })),
    hour,
    min: t.limits.min,
    max: t.limits.max,
    fahrenheit: t.unit === 'f',
    history: t.history.map(day => day.hours / most),
    pickedDay: picked,
  }
}

export function ThermostatPage() {
  const { data } = useAppData()
  const [params] = useSearchParams()
  const members = useMemo(() => data.members.filter(member => member.active), [data.members])
  const seed = useMemo(
    () => ({ householdId: data.household.id, members: members.map(({ id, displayName }) => ({ id, displayName })) }),
    [data.household.id, members],
  )
  const { thermostat: t, set, failed } = useThermostat(seed)

  const root = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const firstStop = useRef<HTMLDivElement>(null)
  const sections = useRef<Array<HTMLElement | null>>([])
  const tags = useRef<Array<HTMLElement | null>>([])
  const dayTag = useRef<HTMLDivElement>(null)
  const fill = useRef<HTMLSpanElement>(null)
  const world = useRef<World | null>(null)
  const pickedRef = useRef<number | null>(null)

  const [active, setActive] = useState(0)
  const [ready, setReady] = useState(false)
  // A picture is drawn unless this device cannot, in which case the same controls are laid out as a plain page.
  const [flat, setFlat] = useState(false)
  /** Set once the picture has been timed and found too slow: draw a lighter one, or none. */
  const [limit, setLimit] = useState<'low' | 'none' | null>(null)
  const [draft, setDraft] = useState<number | null>(null)
  const [preview, setPreview] = useState<number | null>(null)
  const [picked, setPicked] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 20_000)
    return () => window.clearInterval(timer)
  }, [])
  const date = new Date(now)
  const nowMinutes = date.getHours() * 60 + date.getMinutes()
  // `?hour=21.5` pins the sky to one time of day, for screenshots and tests.
  const pinned = params.get('hour')
  const liveHour = pinned !== null && Number.isFinite(Number(pinned)) ? Number(pinned) : nowMinutes / 60
  const onSchedule = CHAPTERS[active].id === 'day'
  const hour = onSchedule && preview !== null ? preview / 60 : liveHour
  const daylight = sunElevationAt(hour) > -2.5

  const hasThermostat = Boolean(t)
  const roomIds = t?.rooms.map(room => room.id).join('|') ?? ''
  const colors = useMemo(() => members.map(member => member.color).join('|'), [members])

  const input = useMemo(() => (t ? sceneInput(t, hour, draft, picked) : null), [draft, hour, picked, t])
  const inputRef = useRef(input)
  useEffect(() => {
    inputRef.current = input
    pickedRef.current = picked
    if (input) world.current?.setInput(input)
  }, [input, picked])

  /** Places every chapter, the scale and the labels for a point in the story. */
  const place = useCallback((progress: number) => {
    sections.current.forEach((section, i) => {
      if (!section) return
      const shown = presence(progress, i)
      section.style.opacity = String(shown)
      section.style.visibility = shown < 0.002 ? 'hidden' : 'visible'
      section.style.setProperty('--th-drift', `${(1 - shown) * (progress > i ? -1 : 1) * 1.4}rem`)
      section.toggleAttribute('inert', shown < 0.6)
    })
    if (fill.current) fill.current.style.setProperty('--th-progress', String(progress / (CHAPTERS.length - 1)))
    setActive(current => (current === activeChapter(progress) ? current : activeChapter(progress)))

    const scene = world.current
    const point = { x: 0, y: 0, visible: false }
    const rooms = presence(progress, chapterIndex('rooms'))
    tags.current.forEach((tag, i) => {
      if (!tag) return
      if (scene && rooms > 0.002) scene.domeAt(i, point)
      tag.style.opacity = scene && rooms > 0.002 && point.visible ? String(rooms) : '0'
      tag.style.transform = `translate3d(${point.x.toFixed(1)}px, ${point.y.toFixed(1)}px, 0) translate(-50%, -100%)`
    })
    const record = presence(progress, chapterIndex('record'))
    if (dayTag.current) {
      const day = pickedRef.current
      if (scene && day !== null && record > 0.002) scene.dayAt(day, point)
      dayTag.current.style.opacity = scene && day !== null && record > 0.002 && point.visible ? String(record) : '0'
      dayTag.current.style.transform = `translate3d(${point.x.toFixed(1)}px, ${point.y.toFixed(1)}px, 0) translate(-50%, -100%)`
    }
  }, [])

  const progressNow = useCallback(() => {
    const span = firstStop.current?.offsetHeight || window.innerHeight * CHAPTER_SPAN
    return Math.min(CHAPTERS.length - 1, Math.max(0, window.scrollY / span))
  }, [])

  // The page takes over the whole window: its own night-coloured chrome, no scrollbar, and chapters to settle on.
  useEffect(() => {
    const html = document.documentElement
    const meta = document.querySelector('meta[name="theme-color"]')
    const before = meta?.getAttribute('content') ?? null
    html.classList.add('th-active')
    meta?.setAttribute('content', NIGHT)
    window.scrollTo(0, 0)
    return () => {
      html.classList.remove('th-active')
      if (before !== null) meta?.setAttribute('content', before)
      window.scrollTo(0, 0)
    }
  }, [])

  // The world, once there is a house to show in it.
  useEffect(() => {
    if (!hasThermostat || !canvas.current) return
    const tier = limit === 'none' ? null : limit ?? pickTier()
    let scene: World | null = null
    if (tier) {
      try {
        scene = new World({
          canvas: canvas.current,
          tier,
          calm: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
          roomIds: roomIds.split('|'),
          memberColors: colors.split('|').filter(Boolean),
          input: inputRef.current as SceneInput,
        })
      } catch {
        scene = null
      }
    }
    if (!scene) {
      setFlat(true)
      setReady(true)
      return
    }
    setFlat(false)
    world.current = scene
    if (import.meta.env.DEV) Object.assign(window, { __thermo: scene })
    const size = () => scene.resize(window.innerWidth, window.innerHeight)
    const scroll = () => scene.setProgress(progressNow())
    const pointer = (event: PointerEvent) => {
      if (event.pointerType === 'mouse') scene.setPointer((event.clientX / window.innerWidth) * 2 - 1, (event.clientY / window.innerHeight) * 2 - 1)
    }
    const visible = () => (document.hidden ? scene.stop() : scene.start())
    scene.onFrame = info => place(info.progress)
    // What the device looks like is a guess; how fast it draws is not. One that cannot keep the picture
    // moving gets a lighter one, and failing that the plain page.
    const began = performance.now()
    let reveal = 0
    scene.onMeasured = frame => {
      if (frame > SLOW_FRAME) {
        setLimit(tier !== 'low' && frame <= SLOW_FRAME * 4 ? 'low' : 'none')
        return
      }
      // One breath of darkness while the first frames compile, then the camp fades up out of the night.
      reveal = window.setTimeout(() => {
        scene.setCurtain(false)
        setReady(true)
      }, Math.max(0, 350 - (performance.now() - began)))
    }
    scene.onContextLost = () => {
      // The picture is gone for good (a phone often takes it back while the tab is in the background),
      // so the world goes too. Left alive, it would start drawing again and hide the plain page's chapters.
      world.current = null
      scene.dispose()
      setFlat(true)
      setReady(true)
    }
    size()
    scene.setProgress(progressNow(), true)
    scene.setCurtain(true, true)
    scene.start()
    window.addEventListener('resize', size)
    window.addEventListener('scroll', scroll, { passive: true })
    window.addEventListener('pointermove', pointer, { passive: true })
    document.addEventListener('visibilitychange', visible)
    return () => {
      window.clearTimeout(reveal)
      window.removeEventListener('resize', size)
      window.removeEventListener('scroll', scroll)
      window.removeEventListener('pointermove', pointer)
      document.removeEventListener('visibilitychange', visible)
      world.current = null
      scene.dispose()
    }
  }, [colors, hasThermostat, limit, place, progressNow, roomIds])

  // Without a picture the chapters are an ordinary column, and all of them can be used at once.
  useEffect(() => {
    if (!flat) {
      place(progressNow())
      return
    }
    sections.current.forEach(section => {
      if (!section) return
      section.removeAttribute('inert')
      section.removeAttribute('style')
    })
  }, [flat, hasThermostat, place, progressNow])

  // A handle for the screenshot script, in development only.
  useEffect(() => {
    if (import.meta.env.DEV) Object.assign(window, { __thermoSet: set })
  }, [set])

  // Leaving the schedule puts the sky back to the present.
  useEffect(() => {
    if (!onSchedule) setPreview(null)
  }, [onSchedule])

  const go = useCallback((id: ChapterId) => {
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (flat) {
      sections.current[chapterIndex(id)]?.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' })
      return
    }
    const span = firstStop.current?.offsetHeight || window.innerHeight * CHAPTER_SPAN
    window.scrollTo({ top: chapterIndex(id) * span, behavior: calm ? 'auto' : 'smooth' })
  }, [flat])

  const [r, g, b] = warmthRgb(t ? draft ?? goalOf(t) : 21)
  // On snow in daylight the accent is deepened so it still reads as a colour.
  const accent = daylight ? `rgb(${Math.round(r * 0.72)} ${Math.round(g * 0.42)} ${Math.round(b * 0.28)})` : `rgb(${r} ${g} ${b})`
  const style = { '--th-accent': accent, '--th-chapters': CHAPTERS.length, '--th-span': CHAPTER_SPAN } as CSSProperties

  const props: ChapterProps | null = t
    ? {
        t,
        set,
        go,
        house: data.household.name,
        people: Math.max(1, members.length),
        ready,
        nowMinutes,
        onDraft: setDraft,
        preview: onSchedule ? preview : null,
        onPreview: setPreview,
        picked,
        onPick: setPicked,
      }
    : null
  const pickedDay = t && picked !== null ? t.history[picked] : null

  return (
    <div
      ref={root}
      className="th-root"
      style={style}
      data-sky={daylight ? 'day' : 'night'}
      data-ready={ready || undefined}
      data-flat={flat || undefined}
      data-chapter={CHAPTERS[active].id}
    >
      <canvas ref={canvas} className="th-canvas" aria-hidden="true" />
      {!flat && (
        <div className="th-track" aria-hidden="true">
          {CHAPTERS.map((chapter, i) => <div key={chapter.id} ref={i === 0 ? firstStop : undefined} className="th-stop" />)}
        </div>
      )}

      <header className="th-top">
        <Link className="th-back" to="/" aria-label={`Back to ${data.household.name}`}>
          <ArrowLeft aria-hidden="true" />
          <span>{data.household.name}</span>
        </Link>
        <p className="th-top-title">Thermostat</p>
        <div className="th-top-end">
          {t && <p className="th-outside">{degrees(t.outdoor, t.unit, 0)}° outside</p>}
          {t && (
            <div className="th-units" role="group" aria-label="Units">
              <button type="button" aria-pressed={t.unit === 'c'} onClick={() => set({ unit: 'c' })}>°C<span className="th-sr">, Celsius</span></button>
              <button type="button" aria-pressed={t.unit === 'f'} onClick={() => set({ unit: 'f' })}>°F<span className="th-sr">, Fahrenheit</span></button>
            </div>
          )}
        </div>
      </header>

      {!flat && (
        <nav className="th-rail" aria-label="Chapters">
          <span ref={fill} className="th-rail-fill" aria-hidden="true" />
          <ol>
            {CHAPTERS.map((chapter, i) => (
              <li key={chapter.id}>
                <button type="button" aria-current={i === active ? 'step' : undefined} onClick={() => go(chapter.id)}>
                  <span className="th-rail-tick" aria-hidden="true" />
                  <span className="th-rail-name">{chapter.name}</span>
                </button>
              </li>
            ))}
          </ol>
        </nav>
      )}

      <main className="th-stage">
        {props && CHAPTERS.map((chapter, i) => (
          <section
            key={chapter.id}
            ref={element => { sections.current[i] = element }}
            className="th-chapter"
            data-side={SIDES[chapter.id]}
            data-id={chapter.id}
            aria-label={chapter.name}
          >
            <div className="th-panel"><Chapter id={chapter.id} {...props} /></div>
          </section>
        ))}
      </main>

      {!flat && t && (
        <div className="th-tags" aria-hidden="true">
          {t.rooms.map((room, i) => (
            <div key={room.id} ref={element => { tags.current[i] = element }} className="th-tag" data-off={!room.heated || undefined}>
              <b>{degrees(room.temp, t.unit)}°</b>
              <span>{room.name}</span>
            </div>
          ))}
          <div ref={dayTag} className="th-tag th-tag-day">
            {pickedDay && <><b>{pickedDay.hours} h</b><span>{new Date(`${pickedDay.date}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span></>}
          </div>
        </div>
      )}

      {!flat && <p className="th-hint" aria-hidden="true" data-gone={active > 0 || undefined}><span />Scroll to walk the house</p>}
      {failed && <p className="th-failed" role="alert">That change didn’t save. Try it again.</p>}
      <div className="th-veil" role="status">{ready ? '' : 'Opening the house…'}</div>
      {preview !== null && onSchedule && <p className="th-clock" aria-hidden="true">{clock(preview)}</p>}
    </div>
  )
}
