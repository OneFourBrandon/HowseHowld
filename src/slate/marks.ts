import { type AgendaEntry, type AgendaKind, dateFromKey } from '../lib/insights'
import { kindLabel, kindTone } from './kinds'
import type { Tone } from './tone'

const fullDay = new Intl.DateTimeFormat('en-CA', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' })

/** "Thursday, December 3: 1 chore, 2 events", for a day's button. */
export function describeDay(dateKey: string, entries: Pick<AgendaEntry, 'kind'>[]) {
  const counts = new Map<AgendaKind, number>()
  for (const entry of entries) counts.set(entry.kind, (counts.get(entry.kind) ?? 0) + 1)
  const parts = [...counts.entries()].map(([kind, count]) => `${count} ${kindLabel[kind][count === 1 ? 0 : 1]}`)
  return `${fullDay.format(dateFromKey(dateKey))}: ${parts.length ? parts.join(', ') : 'nothing scheduled'}`
}

export interface DayMark {
  tone: Tone
  /** Solid has happened, hollow is all still ahead, missed is a chore nobody finished. */
  fill: 'solid' | 'hollow' | 'missed'
}

// Classes and exams share a colour, so they share a mark.
const MARK_ORDER: AgendaKind[][] = [['chore'], ['bill'], ['event'], ['class', 'exam'], ['exit']]

/** One mark per kind of thing on a day, at most `max`, in a fixed order. */
export function dayMarks(entries: Pick<AgendaEntry, 'kind' | 'state'>[], max = 3): DayMark[] {
  const marks: DayMark[] = []
  for (const kinds of MARK_ORDER) {
    const group = entries.filter(entry => kinds.includes(entry.kind))
    if (!group.length) continue
    const fill = group.some(entry => entry.state === 'missed') ? 'missed'
      : group.every(entry => entry.state === 'ahead' || entry.state === 'grace') ? 'hollow' : 'solid'
    marks.push({ tone: fill === 'missed' ? 'brick' : kindTone[kinds[0]], fill })
  }
  return marks.slice(0, max)
}

export interface SegmentCounts {
  done: number
  grace: number
  open: number
  missed: number
}

/** One segment per chore: done, then in grace, then to do, then missed. */
export function segmentStates(counts: SegmentCounts) {
  return [
    ...Array<'done'>(counts.done).fill('done'),
    ...Array<'grace'>(counts.grace).fill('grace'),
    ...Array<'open'>(counts.open).fill('open'),
    ...Array<'missed'>(counts.missed).fill('missed'),
  ]
}

export function describeSegments(counts: SegmentCounts) {
  const parts = [
    `${counts.done} done`,
    counts.grace ? `${counts.grace} in grace` : '',
    `${counts.open} to do`,
    `${counts.missed} missed`,
  ].filter(Boolean)
  return parts.join(', ')
}
