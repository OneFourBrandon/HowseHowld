import { format, formatDistanceToNowStrict, isToday, isTomorrow } from 'date-fns'
import type { ISODateTime, MoneyCents, TaskOccurrenceStatus } from '../types'

export type TaskCompletionAvailability = 'early' | 'available' | 'expired'

export function cents(value: number): MoneyCents {
  return Math.round(value) as MoneyCents
}

export function formatMoney(value: MoneyCents | number, showSign = false) {
  const amount = Number(value) / 100
  return new Intl.NumberFormat('en-CA', {
    style: 'currency',
    currency: 'CAD',
    signDisplay: showSign ? 'always' : 'auto',
  }).format(amount)
}

/** Keeps a typed amount to digits and at most two decimals. */
export const sanitizeCurrencyInput = (value: string) => {
  const cleaned = value.replace(/[^\d.]/g, '')
  const decimalIndex = cleaned.indexOf('.')
  if (decimalIndex < 0) return cleaned
  const whole = cleaned.slice(0, decimalIndex)
  const fraction = cleaned.slice(decimalIndex + 1).replaceAll('.', '').slice(0, 2)
  return `${whole}.${fraction}`
}

export function formatDateTime(value: ISODateTime | string) {
  const date = new Date(value)
  const day = isToday(date)
    ? 'Today'
    : isTomorrow(date)
      ? 'Tomorrow'
      : format(date, 'EEE, MMM d')
  return `${day} · ${format(date, 'h:mm a')}`
}

/** "today at 3:59 AM", for use mid-sentence. */
export function formatInlineDateTime(value: ISODateTime | string) {
  return formatDateTime(value)
    .replace(' · ', ' at ')
    .replace(/^Today/, 'today')
    .replace(/^Tomorrow/, 'tomorrow')
}

export function formatShortTime(value: ISODateTime | string) {
  return format(new Date(value), 'h:mm a')
}

export function dateKeyInTimeZone(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? ''
  return `${value('year')}-${value('month')}-${value('day')}`
}

export function taskCompletionAvailability(
  scheduledDate: string,
  dueAt: ISODateTime | string,
  timeZone: string,
  now = new Date(),
  graceMinutes = 0,
): TaskCompletionAvailability {
  const today = dateKeyInTimeZone(now, timeZone)
  if (today < scheduledDate) return 'early'
  // The grace period can run past midnight, so its end is the only cutoff.
  if (now.getTime() > new Date(dueAt).getTime() + graceMinutes * 60_000) return 'expired'
  return 'available'
}

export function nextOpenOccurrencePerTask<
  T extends { taskId: string; dueAt: string; status: TaskOccurrenceStatus },
>(occurrences: T[]) {
  const nextByTask = new Map<string, T>()

  for (const occurrence of occurrences) {
    if (occurrence.status !== 'assigned') continue
    const current = nextByTask.get(occurrence.taskId)
    if (!current || new Date(occurrence.dueAt).getTime() < new Date(current.dueAt).getTime()) {
      nextByTask.set(occurrence.taskId, occurrence)
    }
  }

  return [...nextByTask.values()].sort(
    (a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime(),
  )
}

export function timeUntil(value: ISODateTime | string) {
  return formatDistanceToNowStrict(new Date(value), { addSuffix: true })
}

export function splitEvenly(totalCents: number, memberIds: string[]) {
  if (!memberIds.length) return []
  const base = Math.floor(totalCents / memberIds.length)
  let remainder = totalCents - base * memberIds.length
  return [...memberIds]
    .sort()
    .map((memberId) => ({
      memberId,
      amountCents: cents(base + (remainder-- > 0 ? 1 : 0)),
    }))
}

export function blockerIds(orderedVehicleIds: string[], targetVehicleId: string, width = 1) {
  const index = orderedVehicleIds.indexOf(targetVehicleId)
  return index <= 0 ? [] : orderedVehicleIds.slice(0, index).filter((_, position) => position % width === index % width)
}

export function nextRotationMember(memberIds: string[], existingOccurrences: number) {
  if (!memberIds.length) return null
  return memberIds[Math.max(0, existingOccurrences) % memberIds.length]
}

export function resolvePeerVote(upholdVotes: number, excuseVotes: number) {
  if (upholdVotes >= 2) return 'upheld' as const
  if (excuseVotes >= 2) return 'excused' as const
  return 'disputed' as const
}

export function isLedgerBalanced(amounts: number[]) {
  return amounts.reduce((total, amount) => total + amount, 0) === 0
}

export function initials(name: string) {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('')
}

export function uid(prefix = 'id') {
  return `${prefix}-${crypto.randomUUID()}`
}

export function toIso(date: Date): ISODateTime {
  return date.toISOString() as ISODateTime
}
