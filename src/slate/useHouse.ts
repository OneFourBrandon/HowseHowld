import { createContext, useContext, useMemo } from 'react'
import { attentionCounts, attentionItems, moneyByMember, todayKey } from '../lib/insights'
import { useAppData } from '../state/AppDataContext'
import { useNow } from './hooks'
import type { Member } from '../types'

/**
 * What each roommate's avatar shows when they have no photo. One letter reads
 * as a monogram; two letters from a single name ("No", "Ma") read as words.
 * Roommates who share a first letter get their first two letters instead.
 */
export function monograms(members: Array<Pick<Member, 'id' | 'displayName' | 'initials'>>) {
  const first = (member: Pick<Member, 'displayName' | 'initials'>) =>
    (member.displayName.trim()[0] ?? member.initials[0] ?? '?').toUpperCase()
  const counts = new Map<string, number>()
  for (const member of members) counts.set(first(member), (counts.get(first(member)) ?? 0) + 1)
  // Two-letter candidates, best first: first and last initials, the first name's first
  // two letters, then the stored initials. Each roommate takes the first one nobody else
  // sharing their letter could also take.
  const candidates = (member: Pick<Member, 'displayName' | 'initials'>) => {
    const words = member.displayName.trim().split(/\s+/)
    const letter = first(member)
    return [
      words.length > 1 ? `${letter}${words[words.length - 1][0]?.toUpperCase() ?? ''}` : '',
      `${letter}${words[0].slice(1, 2).toLowerCase()}`,
      member.initials,
    ].filter(mark => mark.length > 1)
  }
  return new Map(members.map(member => {
    const letter = first(member)
    if ((counts.get(letter) ?? 0) < 2) return [member.id, letter]
    const rivals = members.filter(other => other !== member && first(other) === letter).flatMap(candidates)
    return [member.id, candidates(member).find(mark => !rivals.includes(mark)) ?? candidates(member)[0] ?? letter]
  }))
}

/** The signed-in member's view of the house: who they are, what they owe, what is waiting on them. */
export function useHouseValue() {
  const { data, demoMode } = useAppData()
  const now = useNow()
  const money = useMemo(() => moneyByMember(data, demoMode, now), [data, demoMode, now])
  const balances = useMemo(
    () => new Map([...money].map(([memberId, row]) => [memberId, row.netCents])),
    [money],
  )
  const attention = useMemo(() => attentionItems(data, now, balances), [balances, data, now])
  const counts = useMemo(() => attentionCounts(attention), [attention])
  const me = data.members.find(member => member.id === data.household.currentMemberId) ?? data.members[0]
  const today = todayKey(data, now)
  const marks = useMemo(() => monograms(data.members), [data.members])
  return useMemo(() => ({
    monograms: marks,
    now,
    today,
    me,
    isOwner: me?.role === 'owner',
    money,
    balances,
    attention,
    counts,
    actionCount: attention.filter(item => item.level === 'action').length,
  }), [attention, balances, counts, marks, me, money, now, today])
}

export type House = ReturnType<typeof useHouseValue>

/**
 * The shell works this out once and shares it, so the badges in the
 * navigation and the lists on the page always agree.
 */
export const HouseContext = createContext<House | null>(null)

export function useHouse(): House {
  const house = useContext(HouseContext)
  if (!house) throw new Error('useHouse must be used inside the slate shell.')
  return house
}
