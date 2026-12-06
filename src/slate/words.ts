import { dateFromKey, daysBetween } from '../lib/insights'
import { formatMoney, formatShortTime } from '../lib/utils'
import type { Member } from '../types'

const longDay = new Intl.DateTimeFormat('en-CA', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' })
const monthDay = new Intl.DateTimeFormat('en-CA', { month: 'long', day: 'numeric', timeZone: 'UTC' })
const weekday = new Intl.DateTimeFormat('en-CA', { weekday: 'long', timeZone: 'UTC' })
const shortWeekday = new Intl.DateTimeFormat('en-CA', { weekday: 'short', timeZone: 'UTC' })

/** Keeps every time in a text on one line: "11:59 PM" never breaks before its PM. */
export const keepTime = (text: string) => text.replace(/(\d) ([AP]M)\b/g, '$1 $2')

/** A timed plan that is over, like this morning's lecture. A late chore is not "past": it is missed or in grace. */
export const isPast = (entry: { allDay?: boolean; kind: string; sortAt: number; state: string }, now: number) =>
  !entry.allDay && entry.kind !== 'chore' && entry.state !== 'grace' && entry.sortAt < now

/** A signed amount with a true minus sign: "+$12.00", "−$828.34". */
export const signedMoney = (cents: number) => formatMoney(cents, true).replace(/^-/, '−')

/** "11:59 PM", held together. */
export const clock = (value: string) => keepTime(formatShortTime(value))

/** Today, Tomorrow, Yesterday, or the weekday. */
export function dayTitle(dateKey: string, today: string) {
  const offset = daysBetween(today, dateKey)
  if (offset === 0) return 'Today'
  if (offset === 1) return 'Tomorrow'
  if (offset === -1) return 'Yesterday'
  return weekday.format(dateFromKey(dateKey))
}

/** The note under a day's title. It leaves out the weekday when the title already is one. */
export function dayNote(dateKey: string, today: string) {
  return Math.abs(daysBetween(today, dateKey)) <= 1
    ? longDay.format(dateFromKey(dateKey))
    : monthDay.format(dateFromKey(dateKey))
}

/** "Fri 4". */
export const shortDate = (dateKey: string) =>
  `${shortWeekday.format(dateFromKey(dateKey))} ${dateFromKey(dateKey).getUTCDate()}`

/** The name to greet someone by: the first word of their display name. */
export const firstName = (displayName: string) => displayName.trim().split(/\s+/)[0] || displayName

/** "Maya, Liam and Noah". */
export function listPeople(members: Pick<Member, 'displayName'>[]) {
  const list = members.map(member => member.displayName)
  return list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`
}

/**
 * Who sits on the other side of your balance, in one line: the roommates who
 * owe the house when it owes you, or the ones it owes when you owe it.
 */
export function counterpartLine(balanceCents: number, others: Array<{ member: Pick<Member, 'displayName'>; netCents: number }>) {
  if (!balanceCents || !others.length) return 'Nobody owes anybody'
  const amounts = [...new Set(others.map(other => Math.abs(other.netCents)))]
  const people = others.map(other => other.member)
  const one = others.length === 1
  if (balanceCents > 0) {
    return amounts.length === 1
      ? `${listPeople(people)} ${one ? 'owes' : 'owe'} ${formatMoney(amounts[0])}${one ? '' : ' each'}`
      : `${others.length} roommates owe the house`
  }
  return amounts.length === 1
    ? `${listPeople(people)} ${one ? 'is' : 'are'} owed ${formatMoney(amounts[0])}${one ? '' : ' each'}`
    : `${others.length} roommates are owed money`
}

/** The adds, with the ones for the page you are on first. */
export function orderAdds<T extends { to: string }>(adds: T[], pathname: string) {
  const here = (item: T) => item.to !== '/' && pathname.startsWith(item.to)
  return [...adds.filter(here), ...adds.filter(item => !here(item))]
}
