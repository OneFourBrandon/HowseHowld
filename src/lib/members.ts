import type { AppSnapshot, Member, UUID } from '../types'
import { canHandOver } from './away'

/** Someone in the house by id, or a stand-in for someone who has left it: only current roommates are loaded. */
export const memberOrFormer = (members: Member[], id: UUID): Member =>
  members.find(member => member.id === id) ?? { id, displayName: 'Former roommate', initials: '?', color: '#8a918d', active: false } as Member

/**
 * The demo's stand-in for the server (supabase/migrations/*_removed_roommate_chores.sql):
 * their chores go to the next roommate, and one only they did is shared by everyone left.
 */
export function removeRoommate(data: AppSnapshot, memberId: UUID, now = Date.now()): AppSnapshot {
  const members = data.members.filter(member => member.id !== memberId)
  const everyone = members.map(member => member.id)
  const nextAfter = (order: UUID[]) => {
    const place = order.indexOf(memberId)
    return [...order.slice(place + 1), ...order.slice(0, Math.max(place, 0))][0] ?? everyone[0]
  }
  return {
    ...data,
    members,
    tasks: data.tasks.map(task => {
      if (task.fixedMemberId !== memberId && !task.rotationMemberIds.includes(memberId)) return task
      const shared = task.assignmentMode === 'rotation' || task.assignmentMode === 'fixed'
      const rest = task.rotationMemberIds.filter(id => id !== memberId)
      return {
        ...task,
        assignmentMode: shared ? 'rotation' : task.assignmentMode,
        fixedMemberId: undefined,
        rotationMemberIds: shared && !rest.length ? everyone : rest,
        nextMemberId: task.nextMemberId === memberId ? nextAfter(task.rotationMemberIds) : task.nextMemberId,
      }
    }),
    occurrences: data.occurrences
      .filter(occurrence => occurrence.assigneeId !== memberId || occurrence.status !== 'assigned' || canHandOver(occurrence, now))
      .map(occurrence => {
        const theirs = occurrence.assigneeId === memberId && occurrence.status === 'assigned'
        const task = data.tasks.find(item => item.id === occurrence.taskId)
        return {
          ...occurrence,
          assigneeId: theirs ? nextAfter(task?.rotationMemberIds ?? []) : occurrence.assigneeId,
          coveringForId: theirs || occurrence.coveringForId === memberId ? undefined : occurrence.coveringForId,
          owedToId: theirs || occurrence.owedToId === memberId ? undefined : occurrence.owedToId,
        }
      }),
  }
}
