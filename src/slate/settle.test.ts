import { describe, expect, it } from 'vitest'
import { cents } from '../lib/utils'
import type { ISODateTime, Settlement } from '../types'
import { settleSuggestion } from './settle'

const payment = (toMemberId: string, amountCents: number, status: Settlement['status'] = 'pending', fromMemberId = 'me'): Settlement => ({
  id: `${fromMemberId}-${toMemberId}-${amountCents}-${status}`,
  fromMemberId,
  toMemberId,
  amountCents: cents(amountCents),
  status,
  createdAt: '2026-12-01T12:00:00Z' as ISODateTime,
})

describe('settleSuggestion', () => {
  const creditors = [{ memberId: 'liam', netCents: 3000 }, { memberId: 'maya', netCents: 1000 }]

  it('pays whoever is owed most, as much as evens one of you up', () => {
    expect(settleSuggestion('me', -2500, creditors, [])).toEqual({ toMemberId: 'liam', amountCents: 2500, pendingCents: 0, pendingTo: [] })
    expect(settleSuggestion('me', -5000, creditors, [])).toMatchObject({ toMemberId: 'liam', amountCents: 3000 })
  })

  it('does not suggest a debt again while your payment for it waits to be confirmed', () => {
    expect(settleSuggestion('me', -2500, creditors, [payment('liam', 2500)]))
      .toEqual({ pendingCents: 2500, pendingTo: ['liam'] })
  })

  it('suggests only what is left after a waiting payment, to whoever is still owed most', () => {
    // 1500 of 4000 is on its way to Liam: 2500 left to pay, and Liam is still owed 1500, Maya 1000.
    expect(settleSuggestion('me', -4000, creditors, [payment('liam', 1500)]))
      .toEqual({ toMemberId: 'liam', amountCents: 1500, pendingCents: 1500, pendingTo: ['liam'] })
    // With 2500 sent to Liam, Maya is owed more than he still is.
    expect(settleSuggestion('me', -4000, creditors, [payment('liam', 2500)]))
      .toEqual({ toMemberId: 'maya', amountCents: 1000, pendingCents: 2500, pendingTo: ['liam'] })
  })

  it('ignores confirmed, rejected and other people’s payments', () => {
    const others = [payment('liam', 2500, 'confirmed'), payment('liam', 2500, 'rejected'), payment('liam', 2500, 'pending', 'noah')]
    expect(settleSuggestion('me', -2500, creditors, others)).toEqual({ toMemberId: 'liam', amountCents: 2500, pendingCents: 0, pendingTo: [] })
  })

  it('suggests nothing when you are settled or owed, but still reports what is waiting', () => {
    expect(settleSuggestion('me', 0, creditors, [])).toEqual({ pendingCents: 0, pendingTo: [] })
    expect(settleSuggestion('me', 1200, [], [payment('liam', 500)])).toEqual({ pendingCents: 500, pendingTo: ['liam'] })
  })

  it('suggests no amount when nobody is owed any more', () => {
    expect(settleSuggestion('me', -2500, [], [])).toEqual({ pendingCents: 0, pendingTo: [] })
    expect(settleSuggestion('me', -2500, [{ memberId: 'liam', netCents: 2500 }], [payment('liam', 2500), payment('maya', 100)]))
      .toEqual({ pendingCents: 2600, pendingTo: ['liam', 'maya'] })
  })
})
