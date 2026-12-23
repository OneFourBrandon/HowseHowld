import { describe, expect, it } from 'vitest'
import { demoSnapshot } from '../data/demo'
import type { AppSnapshot, ISODateTime } from '../types'
import { removeRoommate } from './members'

const now = new Date('2026-12-22T15:00:00Z').getTime()

/** The demo house, with Brandon's one open turn on a rotating chore. */
function house(dueAt = '2026-12-28T04:59:00Z'): AppSnapshot {
  const data = structuredClone(demoSnapshot)
  return {
    ...data,
    tasks: data.tasks.filter(task => task.id === 'task-kitchen'),
    occurrences: data.occurrences.filter(item => item.id === 'occ-kitchen-today').map(item => ({ ...item, dueAt: dueAt as ISODateTime })),
  }
}

describe('removing a roommate in the demo', () => {
  it('hands their turn to the next in the order and takes them out of it', () => {
    const left = removeRoommate(house(), 'member-brandon', now)
    expect(left.members.map(member => member.id)).not.toContain('member-brandon')
    expect(left.occurrences[0].assigneeId).toBe('member-maya')
    expect(left.tasks[0].rotationMemberIds).toEqual(['member-maya', 'member-liam', 'member-noah'])
  })

  it('wraps around the order', () => {
    const data = house()
    data.occurrences[0].assigneeId = 'member-noah'
    expect(removeRoommate(data, 'member-noah', now).occurrences[0].assigneeId).toBe('member-brandon')
  })

  it('shares a chore only they did between everyone left', () => {
    const data = house()
    data.tasks[0] = { ...data.tasks[0], assignmentMode: 'fixed', fixedMemberId: 'member-brandon', rotationMemberIds: ['member-brandon'], nextMemberId: 'member-brandon' }
    const left = removeRoommate(data, 'member-brandon', now)
    expect(left.tasks[0]).toMatchObject({ assignmentMode: 'rotation', rotationMemberIds: ['member-maya', 'member-liam', 'member-noah'], nextMemberId: 'member-maya' })
    expect(left.occurrences[0].assigneeId).toBe('member-maya')
  })

  it('drops a turn due too soon to hand over', () => {
    expect(removeRoommate(house('2026-12-22T16:00:00Z'), 'member-brandon', now).occurrences).toEqual([])
  })

  it('leaves everyone else’s turns alone, apart from covering for them', () => {
    const data = house()
    data.occurrences[0].coveringForId = 'member-liam'
    expect(removeRoommate(data, 'member-liam', now).occurrences[0]).toMatchObject({ assigneeId: 'member-brandon', coveringForId: undefined })
  })
})
