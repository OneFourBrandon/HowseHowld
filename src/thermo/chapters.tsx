import { ArrowDownUp, Fan as FanIcon, Flame, Power, RefreshCw, Snowflake, Wind, Zap } from 'lucide-react'
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { formatMoney } from '../lib/utils'
import {
  clamp,
  type Fan,
  historyTotals,
  type Mode,
  periodAfter,
  periodAt,
  STEP,
  type Thermostat,
  type ThermostatPatch,
  toStep,
} from './api'
import { Choice, Digits, type Option, Stepper, Switch } from './controls'
import { clock, degrees, spoken, statusLine } from './format'
import type { ChapterId } from './story'
import { warmthCss } from './warmth'

export interface ChapterProps {
  t: Thermostat
  set: (patch: ThermostatPatch) => void
  go: (id: ChapterId) => void
  house: string
  people: number
  /** False until the picture has arrived, so the first numbers can roll in with it. */
  ready: boolean
  nowMinutes: number
  /** The temperature under someone's thumb, before it has been saved. */
  onDraft: (celsius: number | null) => void
  /** A time of day being looked at in the schedule, in minutes, or null for the present. */
  preview: number | null
  onPreview: (minutes: number | null) => void
  picked: number | null
  onPick: (day: number | null) => void
}

const modeNames: Record<Mode, string> = { heat: 'Heat', cool: 'Cool', auto: 'Auto', off: 'Off' }
const fanNames: Record<Fan, string> = { auto: 'With the heating', low: 'Low', high: 'High', circulate: 'Circulate' }

const longDay = (date: string) =>
  new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })
const shortDay = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short' }).slice(0, 2)

function Arrive({ t, house, ready }: ChapterProps) {
  return (
    <>
      <p className="th-place">{house}, right now</p>
      <h1 className="th-now">
        <Digits value={ready ? degrees(t.indoor, t.unit) : t.unit === 'c' ? '00.0' : '00'} label={`${spoken(t.indoor, t.unit)} indoors`} />
        <span aria-hidden="true" className="th-deg">°</span>
      </h1>
      <p className="th-status" aria-live="polite">{statusLine(t)}</p>
      <p className="th-note">
        This is a preview. The house isn’t connected yet, so what you set here is kept on this device and the temperatures are simulated.
      </p>
    </>
  )
}

function Target({ t, set, go, onDraft, nowMinutes }: ChapterProps) {
  const [draft, setDraft] = useState<number | null>(null)
  const pending = useRef<number | null>(null)
  const timer = useRef(0)
  const value = draft ?? t.target

  // Dragging sends a change at most a few times a second; the picture follows the thumb the whole time.
  const commit = (asked: number, now = false) => {
    // Kept to the half degrees the house works in, as the save will be. A degree Fahrenheit lands
    // between them, and a thumb left there would never be caught up with.
    const celsius = clamp(toStep(asked), t.limits.min, t.limits.max)
    setDraft(celsius)
    onDraft(celsius)
    pending.current = celsius
    window.clearTimeout(timer.current)
    const send = () => {
      if (pending.current === null) return
      set({ target: pending.current })
      pending.current = null
    }
    if (now) send()
    else timer.current = window.setTimeout(send, 140)
  }
  // Once the saved temperature has caught up with the thumb, the thumb stops overriding it.
  useEffect(() => {
    if (draft !== null && pending.current === null && Math.abs(t.target - draft) < 0.01) {
      setDraft(null)
      onDraft(null)
    }
  }, [draft, onDraft, t.target])
  useEffect(() => () => window.clearTimeout(timer.current), [])

  const next = periodAfter(t.schedule.periods, nowMinutes)
  const gap = value - t.indoor
  // The distance to go, in the unit on show: a difference, so scaled and not shifted by 32.
  const apart = t.unit === 'f' ? (Math.abs(gap) * 1.8).toFixed(0) : Math.abs(gap).toFixed(1).replace(/\.0$/, '')
  return (
    <>
      <h2 className="th-title">Set the temperature</h2>
      <Stepper size="large" value={value} unit={t.unit} min={t.limits.min} max={t.limits.max} what="temperature" onChange={celsius => commit(celsius, true)} />
      <div className="th-ruler">
        <input
          className="th-ruler-input"
          type="range"
          min={t.limits.min}
          max={t.limits.max}
          step={STEP}
          value={value}
          aria-label="Temperature"
          aria-valuetext={spoken(value, t.unit)}
          style={{ '--th-fill-n': (value - t.limits.min) / (t.limits.max - t.limits.min) } as CSSProperties}
          onChange={event => commit(Number(event.currentTarget.value))}
        />
        <div className="th-ruler-ends" aria-hidden="true">
          <span>{degrees(t.limits.min, t.unit, 0)}°</span>
          <span>{degrees(t.limits.max, t.unit, 0)}°</span>
        </div>
      </div>
      <p className="th-body">
        {t.mode === 'off'
          ? `It is ${degrees(t.indoor, t.unit)}° indoors. Nothing will run until the mode is changed.`
          : Math.abs(gap) < 0.3
            ? `It is ${degrees(t.indoor, t.unit)}° indoors, right where you asked.`
            : `It is ${degrees(t.indoor, t.unit)}° indoors, ${apart} ${apart === '1' ? 'degree' : 'degrees'} ${gap > 0 ? 'under' : 'over'}.`}
      </p>
      {t.away.on ? (
        <p className="th-aside">
          Away is on, so the house is holding {degrees(t.away.floor, t.unit)}° instead.{' '}
          <button type="button" className="th-link" onClick={() => go('away')}>Change that</button>
        </p>
      ) : t.schedule.enabled && t.hold ? (
        <p className="th-aside">
          Holding until {clock(next.start)}, when {next.name.toLowerCase()} takes over at {degrees(next.target, t.unit)}°.{' '}
          <button type="button" className="th-link" onClick={() => set({ resume: true })}>Go back to the schedule</button>
        </p>
      ) : null}
    </>
  )
}

function ModeChapter({ t, set }: ChapterProps) {
  const target = `${degrees(t.target, t.unit)}°`
  const options: Array<Option<Mode>> = [
    { value: 'heat', name: 'Heat', detail: `Warm the house up to ${target}`, icon: <Flame /> },
    { value: 'cool', name: 'Cool', detail: `Bring the house down to ${target}`, icon: <Snowflake /> },
    { value: 'auto', name: 'Auto', detail: `Heat below ${degrees(t.target - 1, t.unit)}°, cool above ${degrees(t.target + 1, t.unit)}°`, icon: <ArrowDownUp /> },
    { value: 'off', name: 'Off', detail: 'Nothing runs unless the pipes are about to freeze', icon: <Power /> },
  ]
  return (
    <>
      <h2 className="th-title">Heat, cool, or leave it</h2>
      <Choice legend="Mode" options={options} value={t.mode} onChange={mode => set({ mode })} />
    </>
  )
}

function Air({ t, set }: ChapterProps) {
  const options: Array<Option<Fan>> = [
    { value: 'auto', name: 'With the heating', detail: 'The fan runs only while the house is heating or cooling', icon: <Zap /> },
    { value: 'low', name: 'Low', detail: 'A steady, quiet stir all day', icon: <Wind /> },
    { value: 'high', name: 'High', detail: 'Clears a stuffy house fast, and you will hear it', icon: <FanIcon /> },
    { value: 'circulate', name: 'Circulate', detail: 'Twenty minutes every hour, to even out the rooms', icon: <RefreshCw /> },
  ]
  return (
    <>
      <h2 className="th-title">Move the air</h2>
      <Choice legend="Fan" options={options} value={t.fan} onChange={fan => set({ fan })} />
      <p className="th-aside">Humidity indoors is {t.humidity}%.</p>
    </>
  )
}

function Rooms({ t, set }: ChapterProps) {
  return (
    <>
      <h2 className="th-title">Room by room</h2>
      <p className="th-body">Turn the heat off in a room nobody is using, and the others get there sooner.</p>
      <ul className="th-rooms">
        {t.rooms.map(room => (
          <li key={room.id} data-off={!room.heated || undefined}>
            <span className="th-room-dot" aria-hidden="true" style={{ background: warmthCss(room.temp) }} />
            <span className="th-room-name">{room.name}</span>
            <span className="th-room-temp">{degrees(room.temp, t.unit)}°</span>
            <Switch quiet label={`Heat the ${room.name.replace(/^Living room$/, 'living room').replace(/^Kitchen$/, 'kitchen')}`} on={room.heated} onChange={heated => set({ room: { id: room.id, heated } })} />
          </li>
        ))}
      </ul>
    </>
  )
}

function Day({ t, set, nowMinutes, preview, onPreview }: ChapterProps) {
  const ordered = [...t.schedule.periods].sort((a, b) => a.start - b.start)
  const shown = preview ?? nowMinutes
  const current = periodAt(ordered, shown)
  // Each period as a stretch of the day; the last one runs over midnight into the first.
  const spans = ordered.flatMap((period, i) => {
    const end = ordered[(i + 1) % ordered.length].start
    return end > period.start
      ? [{ period, from: period.start, to: end }]
      : [{ period, from: period.start, to: 1440 }, { period, from: 0, to: end }]
  })
  return (
    <>
      <h2 className="th-title">A day in the house</h2>
      <Switch label="Follow the schedule" on={t.schedule.enabled} onChange={enabled => set({ schedule: { enabled } })} />
      <div className="th-day" data-off={!t.schedule.enabled || undefined}>
        <div className="th-day-bar" aria-hidden="true">
          {spans.map(span => (
            <span
              key={`${span.period.id}-${span.from}`}
              data-on={span.period.id === current.id || undefined}
              style={{ left: `${(span.from / 1440) * 100}%`, width: `${((span.to - span.from) / 1440) * 100}%`, background: warmthCss(span.period.target) }}
            />
          ))}
          <i style={{ left: `${(nowMinutes / 1440) * 100}%` }} />
        </div>
        <input
          className="th-day-input"
          type="range"
          min={0}
          max={1425}
          step={15}
          value={Math.round(shown / 15) * 15}
          aria-label="Look at another time of day"
          aria-valuetext={`${clock(shown)}, ${current.name}`}
          onChange={event => onPreview(Number(event.currentTarget.value))}
        />
        <div className="th-day-hours" aria-hidden="true"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>
      </div>
      <p className="th-aside" aria-live="polite">
        {preview === null
          ? 'Drag along the day to watch it pass.'
          : <>At {clock(preview)} it is {current.name.toLowerCase()}, {degrees(current.target, t.unit)}°.{' '}
              <button type="button" className="th-link" onClick={() => onPreview(null)}>Back to now</button></>}
      </p>
      <ul className="th-periods" data-off={!t.schedule.enabled || undefined}>
        {ordered.map(period => (
          <li key={period.id} data-on={period.id === current.id || undefined}>
            <span className="th-period-name">{period.name}</span>
            <input
              className="th-time"
              type="time"
              step={900}
              value={clock(period.start)}
              aria-label={`${period.name} starts at`}
              onChange={event => {
                const [hours, minutes] = event.currentTarget.value.split(':').map(Number)
                if (Number.isFinite(hours) && Number.isFinite(minutes)) set({ schedule: { period: { id: period.id, start: hours * 60 + minutes } } })
              }}
            />
            <Stepper
              value={period.target}
              unit={t.unit}
              min={t.limits.min}
              max={t.limits.max}
              what={`${period.name.toLowerCase()} temperature`}
              onChange={target => set({ schedule: { period: { id: period.id, target } } })}
            />
          </li>
        ))}
      </ul>
    </>
  )
}

function Away({ t, set }: ChapterProps) {
  return (
    <>
      <h2 className="th-title">Nobody home</h2>
      <Switch label="Away" on={t.away.on} onChange={on => set({ away: { on } })} />
      <p className="th-body">
        While everyone is out, the house forgets the schedule and holds a low floor, warm enough that nothing freezes.
      </p>
      <div className="th-row">
        <span>Hold the house at</span>
        <Stepper value={t.away.floor} unit={t.unit} min={7} max={16} what="away temperature" onChange={floor => set({ away: { floor } })} />
      </div>
    </>
  )
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>{children}</dd>
    </div>
  )
}

function IceRecord({ t, people, picked, onPick }: ChapterProps) {
  const totals = historyTotals(t.history, people)
  const most = Math.max(...t.history.map(day => day.hours), 1)
  const day = picked === null ? null : t.history[picked]
  return (
    <>
      <h2 className="th-title">Two weeks, kept in ice</h2>
      <p className="th-body">Each band of the core is a day. The warmer it glows, the longer the heating ran.</p>
      <div className="th-bars" role="group" aria-label="Pick a day">
        {t.history.map((item, i) => (
          <button
            key={item.date}
            type="button"
            aria-pressed={picked === i}
            onClick={() => onPick(picked === i ? null : i)}
            style={{ '--th-bar-n': Math.max(0.12, item.hours / most), '--th-bar-color': warmthCss(14 + (item.hours / most) * 13) } as CSSProperties}
          >
            <span className="th-sr">{longDay(item.date)}, heating ran {item.hours} hours</span>
            <span aria-hidden="true">{shortDay(item.date)}</span>
          </button>
        ))}
      </div>
      <dl className="th-facts" aria-live="polite">
        {day ? (
          <>
            <Fact name={longDay(day.date)}>{degrees(day.outdoor, t.unit, 0)}° outside</Fact>
            <Fact name="Heating ran">{day.hours} hours</Fact>
            <Fact name="Used">{day.kwh} kWh</Fact>
            <Fact name="Cost">{formatMoney(day.costCents)}</Fact>
          </>
        ) : (
          <>
            <Fact name="Heating ran">{totals.hours} hours</Fact>
            <Fact name="Used">{totals.kwh} kWh</Fact>
            <Fact name="Cost">{formatMoney(totals.costCents)}</Fact>
            <Fact name={people > 1 ? `Your share of ${people}` : 'Your share'}>{formatMoney(totals.shareCents)}</Fact>
          </>
        )}
      </dl>
    </>
  )
}

function Summary({ t, go, nowMinutes }: ChapterProps) {
  const heated = t.rooms.filter(room => room.heated).length
  const period = periodAt(t.schedule.periods, nowMinutes)
  const next = periodAfter(t.schedule.periods, nowMinutes)
  const rows: Array<{ id: ChapterId; name: string; value: string }> = [
    { id: 'target', name: 'Temperature', value: `${degrees(t.target, t.unit)}°${t.hold ? ', held by hand' : ''}` },
    { id: 'mode', name: 'Mode', value: modeNames[t.mode] },
    { id: 'air', name: 'Fan', value: fanNames[t.fan] },
    { id: 'rooms', name: 'Rooms', value: heated === t.rooms.length ? `All ${heated} heated` : `${heated} of ${t.rooms.length} heated` },
    { id: 'day', name: 'Schedule', value: t.schedule.enabled ? `${period.name} until ${clock(next.start)}` : 'Not followed' },
    { id: 'away', name: 'Away', value: t.away.on ? `On, holding ${degrees(t.away.floor, t.unit)}°` : 'Off' },
  ]
  return (
    <>
      <h2 className="th-title">How the house is set</h2>
      <ul className="th-summary">
        {rows.map(row => (
          <li key={row.id}>
            <button type="button" onClick={() => go(row.id)}>
              <span>{row.name}</span>
              <span>{row.value}</span>
              <span className="th-sr">. Change</span>
            </button>
          </li>
        ))}
      </ul>
      <Link className="th-leave" to="/">Back to the house</Link>
    </>
  )
}

const VIEWS: Record<ChapterId, (props: ChapterProps) => ReactNode> = {
  arrive: Arrive,
  target: Target,
  mode: ModeChapter,
  air: Air,
  rooms: Rooms,
  day: Day,
  away: Away,
  record: IceRecord,
  summary: Summary,
}

/** The words and controls for one chapter of the story. */
export function Chapter({ id, ...props }: ChapterProps & { id: ChapterId }) {
  const View = VIEWS[id]
  return <View {...props} />
}
