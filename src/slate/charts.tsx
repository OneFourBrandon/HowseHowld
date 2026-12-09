import { type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { addDateKeyDays } from '../lib/chores'
import { cn } from '../lib/cn'
import { type AgendaEntry, type GridCell, dateFromKey, weekRange } from '../lib/insights'
import type { DrivewaySlot, Member, Vehicle } from '../types'
import { readableOn } from './color'
import { axisMax } from './kinds'
import { type DayMark, type SegmentCounts, dayMarks, describeDay, describeSegments, segmentStates } from './marks'
import { type Tone, toneClass } from './tone'
import { HouseContext } from './useHouse'

/*
 * Slate's charts count real things. Solid has happened, an outline (or a dashed
 * line) is still to come, brick is a missed chore, and ember is today. Nothing
 * here needs a legend to decode a texture.
 */

const fullDay = new Intl.DateTimeFormat('en-CA', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' })
const initial = new Intl.DateTimeFormat('en-CA', { weekday: 'narrow', timeZone: 'UTC' })

export function DayDots({ marks, className }: { marks: DayMark[]; className?: string }) {
  return (
    <span className={cn('sl-dots', className)} aria-hidden="true">
      {marks.map((mark, index) => (
        <i key={index} className={cn('sl-mark-dot', toneClass(mark.tone))} data-fill={mark.fill} />
      ))}
    </span>
  )
}

/**
 * A week, Monday to Sunday, as seven day buttons with a dot per kind of thing.
 * The arrows and a sideways swipe move a week; the arrow keys move a day.
 */
export function WeekStrip({
  selected,
  today,
  entries,
  onSelect,
}: {
  selected: string
  today: string
  entries: AgendaEntry[]
  onSelect: (dateKey: string) => void
}) {
  const { start } = weekRange(selected)
  const days = Array.from({ length: 7 }, (_, index) => addDateKeyDays(start, index))
  const strip = useRef<HTMLDivElement>(null)
  const keyed = useRef(false)
  const swipe = useRef<{ x: number; y: number } | null>(null)
  // When the last swipe ended. The tap that ends a swipe is not a pick, but touch
  // browsers often send no click at all after one, so this only holds for a moment.
  const swipedAt = useRef(0)

  // After the keyboard moves the selection, focus follows it, into the next week if need be.
  useEffect(() => {
    if (!keyed.current) return
    keyed.current = false
    strip.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus()
  }, [selected])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key]
    const target = step !== undefined ? addDateKeyDays(selected, step)
      : event.key === 'Home' ? days[0] : event.key === 'End' ? days[6] : undefined
    if (!target) return
    event.preventDefault()
    keyed.current = true
    onSelect(target)
  }

  const onPointerDown = (event: PointerEvent) => {
    // Every new press starts fresh, whatever it is pressed with.
    swipedAt.current = 0
    swipe.current = event.pointerType === 'mouse' ? null : { x: event.clientX, y: event.clientY }
  }
  const onPointerUp = (event: PointerEvent) => {
    const start = swipe.current
    swipe.current = null
    if (!start) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      swipedAt.current = Date.now()
      onSelect(addDateKeyDays(selected, dx < 0 ? 7 : -7))
    }
  }

  return (
    <div className="sl-week">
      <button type="button" className="sl-icon-btn sl-icon-btn-sm" aria-label="Previous week" onClick={() => onSelect(addDateKeyDays(selected, -7))}>
        <ChevronLeft size={18} strokeWidth={1.75} />
      </button>
      <div
        ref={strip}
        className="sl-week-days"
        role="group"
        aria-label="Pick a day"
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={() => { swipe.current = null }}
        onClickCapture={event => {
          // The tap that ended a swipe is not a pick.
          if (swipedAt.current && Date.now() - swipedAt.current < 500) event.stopPropagation()
          swipedAt.current = 0
        }}
      >
        {days.map(dateKey => {
          const dayEntries = entries.filter(entry => entry.dateKey === dateKey)
          const date = dateFromKey(dateKey)
          const isSelected = dateKey === selected
          return (
            <button
              type="button"
              key={dateKey}
              className="sl-week-day"
              data-today={dateKey === today || undefined}
              data-past={dateKey < today || undefined}
              aria-pressed={isSelected}
              aria-label={describeDay(dateKey, dayEntries)}
              tabIndex={isSelected ? 0 : -1}
              onClick={() => onSelect(dateKey)}
            >
              <span className="sl-week-initial" aria-hidden="true">{initial.format(date)}</span>
              <span className="sl-week-date" aria-hidden="true">{date.getUTCDate()}</span>
              <DayDots marks={dayMarks(dayEntries)} />
            </button>
          )
        })}
      </div>
      <button type="button" className="sl-icon-btn sl-icon-btn-sm" aria-label="Next week" onClick={() => onSelect(addDateKeyDays(selected, 7))}>
        <ChevronRight size={18} strokeWidth={1.75} />
      </button>
    </div>
  )
}

/** A bar with one segment for each chore. Past 28 it becomes one continuous stacked bar. */
export function SegmentBar({ counts, label }: { counts: SegmentCounts; label: string }) {
  const states = segmentStates(counts)
  const total = states.length
  if (!total) return <div className="sl-segments" role="img" aria-label={`${label}: nothing scheduled`}><i data-state="empty" /></div>
  if (total > 28) {
    return (
      <div className="sl-segments sl-segments-stacked" role="img" aria-label={`${label}: ${describeSegments(counts)}`}>
        {(['done', 'grace', 'open', 'missed'] as const).map(state => counts[state] > 0 && (
          <i key={state} data-state={state} style={{ flexGrow: counts[state] }} />
        ))}
      </div>
    )
  }
  return (
    <div className="sl-segments" role="img" aria-label={`${label}: ${describeSegments(counts)}`}>
      {states.map((state, index) => <i key={index} data-state={state} />)}
    </div>
  )
}

/**
 * Who did what, a row per roommate and a cell per day. `weeks` holds one or
 * two runs of seven days; the earlier of two is left out on phones. Hovering,
 * focusing or tapping a day with chores names them in a small card.
 */
export function WeekGrid({
  weeks,
  rows,
  today,
  renderLabel,
  nameOf = member => member.displayName,
}: {
  weeks: string[][]
  rows: Array<{ member: Member; cells: GridCell[] }>
  today: string
  renderLabel: (member: Member) => ReactNode
  /** What the card over a day calls the roommate. */
  nameOf?: (member: Member) => string
}) {
  const [peek, setPeek] = useState<{ key: string; cell: GridCell; who: string; anchor: DOMRect } | null>(null)
  // Whether the card was already open when the press began. A tap focuses the day, which
  // opens the card, before the click arrives, so the click cannot tell from `peek` alone.
  const openAtPress = useRef(false)
  const cellFor = (row: { cells: GridCell[] }, dateKey: string): GridCell =>
    row.cells.find(cell => cell.dateKey === dateKey) ?? { dateKey, done: 0, missed: 0, open: 0, chores: [] }
  const earlier = (index: number) => weeks.length > 1 && index < weeks.length - 1

  useEffect(() => {
    if (!peek) return
    const close = () => setPeek(null)
    const onKey = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape') close() }
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [peek])

  return (
    <div className="sl-wgrid" style={{ '--weeks': weeks.length } as CSSProperties}>
      <div className="sl-wgrid-row sl-wgrid-axis" aria-hidden="true">
        <div />
        {weeks.map((week, index) => (
          <div className="sl-wgrid-week" key={week[0]} data-earlier={earlier(index) || undefined}>
            {week.map(dateKey => (
              <span key={dateKey} data-today={dateKey === today || undefined}>{initial.format(dateFromKey(dateKey))}</span>
            ))}
          </div>
        ))}
      </div>
      {rows.map(row => (
        <div className="sl-wgrid-row" key={row.member.id} role="group" aria-label={`${row.member.displayName}'s chores by day`}>
          <div className="sl-wgrid-label">{renderLabel(row.member)}</div>
          {weeks.map((week, index) => (
            <div className="sl-wgrid-week" key={week[0]} data-earlier={earlier(index) || undefined}>
              {week.map(dateKey => {
                const cell = cellFor(row, dateKey)
                const state = cell.missed ? 'missed' : cell.open ? 'open' : cell.done ? 'done' : 'none'
                const total = cell.chores.length || cell.done + cell.missed + cell.open
                const key = `${row.member.id}:${dateKey}`
                const label = `${fullDay.format(dateFromKey(dateKey))}: ${
                  total === 0 ? 'no chores'
                    : cell.chores.length
                      ? cell.chores.map(chore => `${chore.title}, ${choreStateWords[chore.state]}`).join('; ')
                      : [cell.done && `${cell.done} done`, cell.missed && `${cell.missed} missed`, cell.open && `${cell.open} to do`]
                          .filter(Boolean).join(', ')}`
                const show = (target: HTMLElement) =>
                  setPeek({ key, cell, who: nameOf(row.member), anchor: target.getBoundingClientRect() })
                const hide = () => setPeek(current => (current?.key === key ? null : current))
                const peekable = cell.chores.length > 0
                return (
                  <i
                    key={dateKey}
                    className="sl-wgrid-cell"
                    data-state={state}
                    data-today={dateKey === today || undefined}
                    data-active={peek?.key === key || undefined}
                    role="img"
                    aria-label={label}
                    tabIndex={peekable ? 0 : undefined}
                    onPointerEnter={peekable ? event => { if (event.pointerType === 'mouse') show(event.currentTarget) } : undefined}
                    onPointerLeave={peekable ? event => { if (event.pointerType === 'mouse') hide() } : undefined}
                    onFocus={peekable ? event => show(event.currentTarget) : undefined}
                    onBlur={peekable ? hide : undefined}
                    onPointerDown={peekable ? () => { openAtPress.current = peek?.key === key } : undefined}
                    onClick={peekable ? event => {
                      if (openAtPress.current) setPeek(null)
                      else show(event.currentTarget)
                    } : undefined}
                  >
                    {total > 1 && <span aria-hidden="true">{total}</span>}
                  </i>
                )
              })}
            </div>
          ))}
        </div>
      ))}
      {peek && <CellPeek cell={peek.cell} who={peek.who} anchor={peek.anchor} />}
    </div>
  )
}

const choreStateWords = { done: 'done', missed: 'missed', open: 'to do' } as const

/** The card over a grid day: which chores, and how each went. */
function CellPeek({ cell, who, anchor }: { cell: GridCell; who: string; anchor: DOMRect }) {
  const ref = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<{ left: number; top: number; below: boolean } | null>(null)

  useLayoutEffect(() => {
    const card = ref.current
    if (!card) return
    // .5rem and .75rem, so the card keeps its distance when the page scales up on a large screen.
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
    const gap = rem / 2
    const margin = rem * .75
    const { width, height } = card.getBoundingClientRect()
    const centre = anchor.left + anchor.width / 2
    const left = Math.min(Math.max(centre - width / 2, margin), window.innerWidth - width - margin)
    const below = anchor.top - gap - height < margin
    setPlace({ left, top: below ? anchor.bottom + gap : anchor.top - gap - height, below })
  }, [anchor])

  return createPortal(
    <div
      ref={ref}
      className="sl-wgrid-peek"
      role="tooltip"
      data-placement={place?.below ? 'bottom' : 'top'}
      style={place ? { left: place.left, top: place.top } : { left: 0, top: 0, visibility: 'hidden' }}
    >
      <p className="sl-wgrid-peek-head">
        <span>{fullDay.format(dateFromKey(cell.dateKey))}</span>
        <span className="sl-wgrid-peek-who">{who}</span>
      </p>
      <ul>
        {cell.chores.map(chore => (
          <li key={chore.id} data-state={chore.state}>
            <i aria-hidden="true" />
            <span className="sl-wgrid-peek-title">{chore.title}</span>
            <span className="sl-wgrid-peek-state">{choreStateWords[chore.state]}</span>
          </li>
        ))}
      </ul>
    </div>,
    document.body,
  )
}

/**
 * A running total through a period. What has happened is a solid line over a
 * soft fill; what is already scheduled for the rest of the period is a dashed
 * line with no fill. Today is an ember dot. An optional dotted line gives last
 * period for comparison. Shapes stretch to the box; labels are HTML so they never distort.
 */
export function AreaChart({
  values,
  through,
  compare,
  tone = 'moss',
  formatY,
  xLabels,
  label,
  className,
}: {
  /** One value per step, for the whole period. */
  values: number[]
  /** How many steps have happened. The rest are drawn as still ahead. */
  through: number
  compare?: number[]
  tone?: Tone
  formatY: (value: number) => string
  xLabels: Array<{ at: number; label: string }>
  label: string
  className?: string
}) {
  const gradientId = useId()
  const steps = Math.max(values.length, 2)
  const happened = Math.max(0, Math.min(through, values.length))
  const top = axisMax(Math.max(1, ...values, ...(compare ?? [])))
  const x = (index: number) => (index / (steps - 1)) * 100
  const y = (value: number) => 100 - (value / top) * 100
  const points = values.map((value, index) => [x(index), y(value)] as const)
  const path = (series: ReadonlyArray<readonly [number, number]>) => series
    .map(([px, py], index) => `${index === 0 ? 'M' : 'L'}${px.toFixed(2)} ${py.toFixed(2)}`)
    .join(' ')

  const solid = points.slice(0, happened)
  const joint = Math.max(0, happened - 1)
  const inProgress = happened > 0 && happened < values.length
  const ahead = happened < values.length ? points.slice(happened ? joint : 0) : []
  const ticks = [1, .5, 0]
  // "Today" takes the place of any tick within two days of it.
  const labels = inProgress
    ? [...xLabels.filter(item => Math.abs(item.at - joint) > 2), { at: joint, label: 'Today', today: true }]
        .sort((left, right) => left.at - right.at)
    : xLabels

  return (
    <div className={cn('sl-chart', toneClass(tone), className)} role="img" aria-label={label}>
      <div className="sl-chart-plot">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="var(--tone)" stopOpacity=".28" />
              <stop offset="1" stopColor="var(--tone)" stopOpacity="0" />
            </linearGradient>
          </defs>
          {ticks.map(tick => (
            <line key={tick} className="sl-chart-grid" x1="0" x2="100" y1={100 - tick * 100} y2={100 - tick * 100} />
          ))}
          {compare && compare.length > 1 && (
            <path className="sl-chart-compare" d={path(compare.map((value, index) => [x(index), y(value)] as const))} />
          )}
          {solid.length > 1 && (
            <>
              <path d={`${path(solid)} L${solid[solid.length - 1][0].toFixed(2)} 100 L0 100 Z`} fill={`url(#${gradientId})`} />
              <path className="sl-chart-line" d={path(solid)} />
            </>
          )}
          {ahead.length > 1 && <path className="sl-chart-line sl-chart-line-ahead" d={path(ahead)} />}
        </svg>
        {inProgress && (
          <span
            className="sl-chart-cursor"
            style={{ left: `${points[joint][0]}%`, '--at': `${points[joint][1]}%` } as CSSProperties}
            aria-hidden="true"
          />
        )}
      </div>
      <div className="sl-chart-y" aria-hidden="true">
        {ticks.map(tick => <span key={tick}>{formatY(top * tick)}</span>)}
      </div>
      <div className="sl-chart-x" aria-hidden="true">
        {labels.map(item => (
          <span
            key={`${item.at}-${item.label}`}
            data-today={'today' in item || undefined}
            data-edge={item.at <= 0 ? 'start' : item.at >= steps - 1 ? 'end' : undefined}
            style={{ left: `${x(item.at)}%` }}
          >
            {item.label}
          </span>
        ))}
      </div>
    </div>
  )
}

/**
 * The driveway in miniature, street at the top as on the full board. Cars are
 * drawn in their own colour; yours is ringed in ember and the ones in your way in brass.
 */
export function DrivewayMini({
  slots,
  vehicles,
  members,
  mineIds = [],
  highlightVehicleIds = [],
  size = 'md',
  className,
}: {
  slots: DrivewaySlot[]
  vehicles: Vehicle[]
  members: Member[]
  mineIds?: string[]
  highlightVehicleIds?: string[]
  size?: 'md' | 'lg'
  className?: string
}) {
  const house = useContext(HouseContext)
  if (!slots.length) return null
  const columns = Math.max(1, ...slots.map(slot => slot.x + slot.width))
  return (
    <div
      className={cn('sl-lot', className)}
      data-size={size}
      style={{ '--cols': columns } as CSSProperties}
      role="img"
      aria-label={`Driveway, ${slots.filter(slot => slot.vehicleId).length} of ${slots.length} slots taken`}
    >
      {slots.map(slot => {
        const vehicle = vehicles.find(item => item.id === slot.vehicleId)
        const owner = members.find(member => member.id === vehicle?.ownerMemberId)
        return (
          <span
            key={slot.id}
            className="sl-lot-slot"
            data-empty={!vehicle || undefined}
            data-kind={slot.kind}
            data-mine={(vehicle && mineIds.includes(vehicle.id)) || undefined}
            data-highlight={(vehicle && highlightVehicleIds.includes(vehicle.id)) || undefined}
            title={vehicle ? `${vehicle.label}${owner ? `, ${owner.displayName}` : ''}` : 'Empty slot'}
            style={{
              gridColumn: `${slot.x + 1} / span ${slot.width}`,
              gridRow: `${slot.y + 1} / span ${slot.height}`,
              '--car': vehicle?.color,
              color: vehicle ? readableOn(vehicle.color) : undefined,
            } as CSSProperties}
          >
            {owner ? (house?.monograms.get(owner.id) ?? owner.initials) : null}
          </span>
        )
      })}
    </div>
  )
}
