import type { AppSnapshot, Member, TaskOccurrence, UUID } from '../types'
import { addDateKeyDays } from './chores'
import { dateKeyInTimeZone } from './utils'

/*
 * Being away from the house. The server hands chores over and swaps the turns
 * back (supabase/migrations/*_away_mode.sql); this is what the app needs to say
 * who is away, and to act the same way in the demo.
 */

/** A chore due sooner than this stays with whoever had it. The server uses the same limit. */
export const HANDOVER_NOTICE_HOURS = 3

/** How far ahead the server schedules chores. */
export const PLANNED_DAYS = 30

const shortDay = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })

/** "Sun, Jan 4". */
export const awayDay = (dateKey: string) => shortDay.format(new Date(`${dateKey}T12:00:00Z`))

type Absence = Pick<Member, 'awayFrom' | 'backOn'>

/** Home again on the `backOn` day itself, without anyone switching anything. */
export function isAwayOn(member: Absence, dateKey: string) {
  return Boolean(member.awayFrom && member.backOn && dateKey >= member.awayFrom && dateKey < member.backOn)
}

/** Whether a roommate is away now, is going to be, or neither. */
export function absenceOf(member: Absence, today: string): 'away' | 'planned' | null {
  if (!member.awayFrom || !member.backOn || member.backOn <= today) return null
  return member.awayFrom <= today ? 'away' : 'planned'
}

/** Everyone who is away or about to be, you first. */
export function awayMembers(members: Member[], today: string, currentMemberId: UUID) {
  return members
    .filter(member => member.active && absenceOf(member, today))
    .sort((a, b) => Number(b.id === currentMemberId) - Number(a.id === currentMemberId)
      || (a.awayFrom ?? '').localeCompare(b.awayFrom ?? ''))
}

export function canHandOver(occurrence: Pick<TaskOccurrence, 'status' | 'dueAt'>, now: number) {
  return occurrence.status === 'assigned' && new Date(occurrence.dueAt).getTime() > now + HANDOVER_NOTICE_HOURS * 3_600_000
}

/**
 * What a trip means for the chores you have now: which ones someone covers, which
 * wait because nobody who does them is home, and which are too close to hand over.
 */
export function tripEffect(data: AppSnapshot, trip: Absence, now: number) {
  const me = data.household.currentMemberId
  const today = dateKeyInTimeZone(new Date(now), data.household.timezone)
  const effect: Record<'covered' | 'waiting' | 'staying', TaskOccurrence[]> = { covered: [], waiting: [], staying: [] }
  for (const occurrence of data.occurrences) {
    if (occurrence.status !== 'assigned') continue
    const handedOver = occurrence.coveringForId === me
    if (occurrence.assigneeId !== me && !handedOver) continue
    if (!handedOver && !canHandOver(occurrence, now)) {
      // One from before you leave counts too when you leave today: it can still be late.
      const relevant = isAwayOn(trip, occurrence.scheduledDate) || (trip.awayFrom! <= today && occurrence.scheduledDate < trip.backOn!)
      if (relevant) effect.staying.push(occurrence)
      continue
    }
    if (!isAwayOn(trip, occurrence.scheduledDate)) continue
    const task = data.tasks.find(item => item.id === occurrence.taskId)
    const someoneHome = data.members.some(member => member.id !== me && member.active
      && (task?.assignmentMode !== 'rotation' || task.rotationMemberIds.includes(member.id))
      && !isAwayOn(member, occurrence.scheduledDate))
    effect[someoneHome ? 'covered' : 'waiting'].push(occurrence)
  }
  return effect
}

/**
 * Whether the trip has a day when nobody who does one of your chores is home. The
 * server takes chores that are already paused off the schedule, so they cannot be counted.
 */
export function tripPauses(data: AppSnapshot, trip: Absence) {
  const me = data.household.currentMemberId
  const others = data.members.filter(member => member.active && member.id !== me)
  const helpers = data.tasks
    .filter(task => task.active && (task.assignmentMode === 'rotation' ? task.rotationMemberIds.includes(me) : task.fixedMemberId === me))
    .map(task => (task.assignmentMode === 'rotation' ? others.filter(member => task.rotationMemberIds.includes(member.id)) : others))
  for (let day = trip.awayFrom!; day < trip.backOn!; day = addDateKeyDays(day, 1)) {
    if (helpers.some(group => group.every(member => isAwayOn(member, day)))) return true
  }
  return false
}

/** "Covering for Maya", "Owed to Maya" when making up a turn Maya covered, or "Moved from Sun, Jan 4". */
export function swapNote(
  occurrence: Pick<TaskOccurrence, 'coveringForId' | 'owedToId' | 'postponedFrom'>,
  members: Pick<Member, 'id' | 'displayName'>[],
  currentMemberId: UUID,
) {
  const name = (id: UUID) => (id === currentMemberId ? 'you' : members.find(member => member.id === id)?.displayName ?? 'a former roommate')
  return [
    occurrence.coveringForId && `Covering for ${name(occurrence.coveringForId)}`,
    occurrence.owedToId && `Owed to ${name(occurrence.owedToId)}`,
    occurrence.postponedFrom && `Moved from ${awayDay(occurrence.postponedFrom)}`,
  ].filter(Boolean).join(' · ') || undefined
}

/**
 * The demo's stand-in for the server: open chores go to the next roommate who is
 * home, and return to their owner once they are.
 */
export function handOverChores(data: AppSnapshot, now = Date.now()): AppSnapshot {
  const isHome = (id: UUID, dateKey: string) => data.members.some(member => member.id === id && member.active && !isAwayOn(member, dateKey))
  return {
    ...data,
    occurrences: data.occurrences.map(occurrence => {
      if (!canHandOver(occurrence, now)) return occurrence
      const ownerId = occurrence.coveringForId ?? occurrence.assigneeId
      if (isHome(ownerId, occurrence.scheduledDate)) return { ...occurrence, assigneeId: ownerId, coveringForId: undefined }
      const task = data.tasks.find(item => item.id === occurrence.taskId)
      const order = task?.assignmentMode === 'rotation' ? task.rotationMemberIds : data.members.map(member => member.id)
      const place = order.indexOf(ownerId)
      const cover = [...order.slice(place + 1), ...order.slice(0, Math.max(place, 0))].find(id => isHome(id, occurrence.scheduledDate))
      return cover ? { ...occurrence, assigneeId: cover, coveringForId: ownerId } : occurrence
    }),
  }
}
