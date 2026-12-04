import type { Settlement } from '../types'

export interface SettleSuggestion {
  /** Who to pay: whoever is still owed most once your waiting payments count. */
  toMemberId?: string
  /** How much: as much as evens one of you up. None when your waiting payments already cover it. */
  amountCents?: number
  /** What you have sent that the person paid has not confirmed yet. */
  pendingCents: number
  /** Who those waiting payments went to, in the order they were sent. */
  pendingTo: string[]
}

/**
 * The payment Settle up fills in. Balances only move when a payment is confirmed, so a
 * payment you sent that is still waiting is taken off both what you owe and what its
 * payee is owed; otherwise the same debt would be suggested twice.
 *
 * `creditors` are the roommates the house owes, with their (positive) balances.
 */
export function settleSuggestion(
  meId: string,
  netCents: number,
  creditors: Array<{ memberId: string; netCents: number }>,
  settlements: Settlement[],
): SettleSuggestion {
  const waiting = settlements.filter(settlement => settlement.status === 'pending' && settlement.fromMemberId === meId)
  const pendingCents = waiting.reduce((sum, settlement) => sum + settlement.amountCents, 0)
  const pendingTo = [...new Set(waiting.map(settlement => settlement.toMemberId))]
  const sentTo = (memberId: string) => waiting
    .filter(settlement => settlement.toMemberId === memberId)
    .reduce((sum, settlement) => sum + settlement.amountCents, 0)

  const owe = -netCents - pendingCents
  if (netCents >= 0 || owe <= 0) return { pendingCents, pendingTo }

  const best = creditors
    .map(creditor => ({ memberId: creditor.memberId, cents: creditor.netCents - sentTo(creditor.memberId) }))
    .filter(creditor => creditor.cents > 0)
    .sort((left, right) => right.cents - left.cents)[0]
  if (!best) return { pendingCents, pendingTo }
  return { toMemberId: best.memberId, amountCents: Math.min(owe, best.cents), pendingCents, pendingTo }
}
