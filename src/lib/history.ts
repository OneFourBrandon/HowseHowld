import type { AuditEvent, Member, UUID } from '../types'
import { dateFromKey, daysBetween } from './insights'
import { dateKeyInTimeZone } from './utils'

/** The part of the house a change belongs to. Settings filters the history by it. */
export type HistoryArea = 'chores' | 'money' | 'calendar' | 'house'

export const HISTORY_AREAS: Array<{ value: HistoryArea; label: string }> = [
  { value: 'chores', label: 'Chores' },
  { value: 'money', label: 'Money' },
  { value: 'calendar', label: 'Calendar' },
  { value: 'house', label: 'House' },
]

/** What each audited table holds, in words a roommate would use. */
const RECORDS: Record<string, { noun: string; area: HistoryArea }> = {
  task_definitions: { noun: 'Chore', area: 'chores' },
  task_occurrences: { noun: 'Scheduled chore', area: 'chores' },
  infractions: { noun: 'Missed chore', area: 'chores' },
  chore_claims: { noun: 'Chore claim', area: 'chores' },
  expenses: { noun: 'Purchase', area: 'money' },
  settlements: { noun: 'Payment', area: 'money' },
  fund_payments: { noun: 'House fund payment', area: 'money' },
  household_bills: { noun: 'Bill', area: 'money' },
  household_bill_payments: { noun: 'Bill payment', area: 'money' },
  calendar_events: { noun: 'Calendar event', area: 'calendar' },
  driveway_state: { noun: 'Driveway order', area: 'house' },
  household_members: { noun: 'Roommate', area: 'house' },
}

const VERBS: Record<string, string> = { insert: 'added', update: 'changed', delete: 'deleted' }

/** The demo data names records in the singular ("expense"); the database uses table names. */
function recordOf(entityType: string) {
  const key = entityType.toLowerCase()
  return RECORDS[key] ?? RECORDS[`${key}s`]
}

export function historyArea(event: Pick<AuditEvent, 'entityType'>): HistoryArea {
  return recordOf(event.entityType)?.area ?? 'house'
}

/**
 * The line a person reads. Row triggers write summaries like "Task Occurrences update";
 * those become "Scheduled chore changed". Written summaries are kept as they are.
 */
export function historyTitle(event: Pick<AuditEvent, 'action' | 'entityType' | 'summary'>) {
  const match = /^[a-z_]+\.(insert|update|delete)$/.exec(event.action)
  const record = recordOf(event.entityType)
  if (!match || !record) return event.summary
  return `${record.noun} ${VERBS[match[1]]}`
}

/** One line in the history: a change, or a run of the same change by the same person on one day. */
export interface HistoryEntry {
  key: string
  title: string
  area: HistoryArea
  actorMemberId?: UUID
  dayKey: string
  /** The newest change in the run. */
  latestAt: string
  /** The oldest change in the run. Equal to latestAt for a single change. */
  earliestAt: string
  count: number
}

/** Newest first, with back-to-back repeats folded into one entry. */
export function historyEntries(events: AuditEvent[], timeZone: string): HistoryEntry[] {
  const sorted = [...events].sort((left, right) => right.createdAt.localeCompare(left.createdAt))
  const entries: HistoryEntry[] = []
  for (const event of sorted) {
    const title = historyTitle(event)
    const dayKey = dateKeyInTimeZone(new Date(event.createdAt), timeZone)
    const last = entries[entries.length - 1]
    if (last && last.title === title && last.actorMemberId === event.actorMemberId && last.dayKey === dayKey) {
      last.count += 1
      last.earliestAt = event.createdAt
      continue
    }
    entries.push({
      key: event.id,
      title,
      area: historyArea(event),
      actorMemberId: event.actorMemberId,
      dayKey,
      latestAt: event.createdAt,
      earliestAt: event.createdAt,
      count: 1,
    })
  }
  return entries
}

/** Entries under their day, in the order given. */
export function groupHistoryByDay(entries: HistoryEntry[]) {
  const days: Array<{ dayKey: string; entries: HistoryEntry[] }> = []
  for (const entry of entries) {
    const day = days[days.length - 1]
    if (day?.dayKey === entry.dayKey) day.entries.push(entry)
    else days.push({ dayKey: entry.dayKey, entries: [entry] })
  }
  return days
}

/** The snapshot loads this many audit rows; the page says so when it is full. */
export const SNAPSHOT_AUDIT_LIMIT = 100

export const HISTORY_PAGE_SIZE = 10

/** One page of entries, with the page number held inside the range. */
export function historyPage<T>(entries: T[], page: number, size = HISTORY_PAGE_SIZE) {
  const pageCount = Math.max(1, Math.ceil(entries.length / size))
  const current = Math.min(Math.max(0, page), pageCount - 1)
  const start = current * size
  return {
    page: current,
    pageCount,
    items: entries.slice(start, start + size),
    first: entries.length ? start + 1 : 0,
    last: Math.min(start + size, entries.length),
    total: entries.length,
  }
}

const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' })
const dayMonth = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
const dayMonthYear = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })

/** Today, Yesterday, the weekday within the week, then the date. */
export function historyDayLabel(dayKey: string, today: string) {
  const ago = daysBetween(dayKey, today)
  if (ago === 0) return 'Today'
  if (ago === 1) return 'Yesterday'
  if (ago > 1 && ago < 7) return weekday.format(dateFromKey(dayKey))
  return dayKey.slice(0, 4) === today.slice(0, 4)
    ? dayMonth.format(dateFromKey(dayKey))
    : dayMonthYear.format(dateFromKey(dayKey))
}

/** "3:43 PM" in the house's time zone, held together on one line. */
export function historyTime(value: string, timeZone: string) {
  return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone })
    .format(new Date(value))
    // ICU puts a narrow no-break space before AM/PM in newer runtimes and a plain space in older ones.
    .replace(/\s([AP]M)$/, '\u00a0$1')
}

/** Who made a change. Changes with no person were made by the app itself, such as a nightly rollover. */
export function historyActorName(actorMemberId: UUID | undefined, members: Pick<Member, 'id' | 'displayName'>[]) {
  if (!actorMemberId) return 'Automatic'
  return members.find(member => member.id === actorMemberId)?.displayName ?? 'Former roommate'
}

/** The detail line under an entry: who, when, and how many times. */
export function historyDetail(entry: HistoryEntry, members: Pick<Member, 'id' | 'displayName'>[], timeZone: string) {
  const who = historyActorName(entry.actorMemberId, members)
  const when = entry.count > 1
    ? `${entry.count} times, ${historyTime(entry.earliestAt, timeZone)} to ${historyTime(entry.latestAt, timeZone)}`
    : historyTime(entry.latestAt, timeZone)
  return `${who} · ${when}`
}

/** A full audit row, as the CSV download carries it. */
export interface AuditExportRow {
  id: UUID
  createdAt: string
  actorMemberId?: UUID
  action: string
  entityType: string
  entityId?: UUID
  summary: string
  before?: unknown
  after?: unknown
}

const CSV_COLUMNS = [
  'Date', 'Time', 'Timestamp (UTC)', 'Person', 'Area', 'Change', 'Summary',
  'Action', 'Record type', 'Record ID', 'Before', 'After',
]

/** Quotes a cell when it must be, and keeps a spreadsheet from running a cell as a formula. */
function csvCell(value: string) {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

const json = (value: unknown) => (value === undefined || value === null ? '' : JSON.stringify(value))

/** Every change as CSV, newest first, with a byte order mark so Excel reads it as UTF-8. */
export function historyCsv(rows: AuditExportRow[], members: Pick<Member, 'id' | 'displayName'>[], timeZone: string) {
  const areaLabel = new Map(HISTORY_AREAS.map(area => [area.value, area.label]))
  const sorted = [...rows].sort((left, right) => right.createdAt.localeCompare(left.createdAt))
  const lines = [CSV_COLUMNS, ...sorted.map(row => [
    dateKeyInTimeZone(new Date(row.createdAt), timeZone),
    historyTime(row.createdAt, timeZone).replace(/\s/g, ' '),
    new Date(row.createdAt).toISOString(),
    historyActorName(row.actorMemberId, members),
    areaLabel.get(historyArea(row)) ?? '',
    historyTitle(row),
    row.summary,
    row.action,
    row.entityType,
    row.entityId ?? '',
    json(row.before),
    json(row.after),
  ])]
  return `﻿${lines.map(line => line.map(csvCell).join(',')).join('\r\n')}\r\n`
}

/** Saves text as a file through the browser's download. */
export function downloadTextFile(filename: string, text: string, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  // Some browsers start the download after click() returns.
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
