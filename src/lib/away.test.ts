import { describe, expect, it } from 'vitest'
import { demoSnapshot } from '../data/demo'
import type { AppSnapshot, ISODateTime } from '../types'
import { absenceOf, awayDay, awayMembers, handOverChores, isAwayOn, swapNote } from './away'

const trip = { awayFrom: '2026-12-26', backOn: '2027-01-04' }
const now = new Date('2026-12-22T15:00:00Z').getTime()

/** The demo house, with its one open rotating chore due on Dec 27 and assigned to Brandon. */
function house(members: Partial<Record<string, { awayFrom: string; backOn: string }>>): AppSnapshot {
  const data = structuredClone(demoSnapshot)
  return {
    ...data,
    members: data.members.map(member => ({ ...member, ...members[member.id] })),
    occurrences: data.occurrences.filter(item => item.id === 'occ-kitchen-today')
      .map(item => ({ ...item, scheduledDate: '2026-12-27', dueAt: '2026-12-28T04:59:00Z' as ISODateTime })),
  }
}
const kitchen = (data: AppSnapshot) => data.occurrences[0]

describe('being away', () => {
  it('runs from the day you leave to the day before you are back', () => {
    expect(['2026-12-25', '2026-12-26', '2027-01-03', '2027-01-04'].map(day => isAwayOn(trip, day))).toEqual([false, true, true, false])
    expect(isAwayOn({}, '2026-12-26')).toBe(false)
  })

  it('ends by itself on the return date', () => {
    expect(absenceOf(trip, '2026-12-22')).toBe('planned')
    expect(absenceOf(trip, '2026-12-26')).toBe('away')
    expect(absenceOf(trip, '2027-01-03')).toBe('away')
    expect(absenceOf(trip, '2027-01-04')).toBeNull()
    expect(absenceOf({}, '2026-12-26')).toBeNull()
  })

  it('names the day', () => {
    expect(awayDay('2027-01-04')).toBe('Mon, Jan 4')
  })

  it('lists you first, then whoever leaves soonest', () => {
    const data = house({
      'member-brandon': trip,
      'member-liam': { awayFrom: '2026-12-28', backOn: '2027-01-02' },
      'member-noah': { awayFrom: '2026-12-23', backOn: '2026-12-30' },
      'member-maya': { awayFrom: '2026-12-01', backOn: '2026-12-10' },
    })
    expect(awayMembers(data.members, '2026-12-22', 'member-brandon').map(member => member.displayName)).toEqual(['Brandon', 'Noah', 'Liam'])
  })

  it('says whose turn a swapped chore is', () => {
    const names = (swap: Parameters<typeof swapNote>[0]) => swapNote(swap, demoSnapshot.members, 'member-brandon')
    expect(names({ coveringForId: 'member-maya' })).toBe('Covering for Maya')
    expect(names({ coveringForId: 'member-brandon' })).toBe('Covering for you')
    expect(names({ owedToId: 'member-maya' })).toBe('Owed to Maya')
    expect(names({ owedToId: 'member-who-left' })).toBe('Owed to a former roommate')
    expect(names({})).toBeUndefined()
  })
})

describe('handing chores over in the demo', () => {
  it('gives a chore to the next roommate who is home, and back again', () => {
    const covered = handOverChores(house({ 'member-brandon': trip, 'member-maya': trip }), now)
    expect(kitchen(covered)).toMatchObject({ assigneeId: 'member-liam', coveringForId: 'member-brandon' })
    const home = handOverChores({ ...covered, members: demoSnapshot.members }, now)
    expect(kitchen(home).assigneeId).toBe('member-brandon')
    expect(kitchen(home).coveringForId).toBeUndefined()
  })

  it('leaves chores outside the trip, and ones due within three hours, alone', () => {
    expect(kitchen(handOverChores(house({ 'member-brandon': { awayFrom: '2026-12-28', backOn: '2027-01-04' } }), now)).assigneeId).toBe('member-brandon')
    const lateNotice = new Date('2026-12-28T02:30:00Z').getTime()
    expect(kitchen(handOverChores(house({ 'member-brandon': trip }), lateNotice)).assigneeId).toBe('member-brandon')
  })
})
