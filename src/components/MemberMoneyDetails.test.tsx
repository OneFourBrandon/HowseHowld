import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { demoSnapshot } from '../data/demo'
import { cents, toIso } from '../lib/utils'
import { MemberMoneyDetails } from './MemberMoneyDetails'

const { state } = vi.hoisted(() => ({ state: { data: {} as typeof demoSnapshot } }))
vi.mock('../state/AppDataContext', () => ({ useAppData: () => state }))

describe('member money details', () => {
  it('hides zero history rows but includes real spending with zero net balance in categories', () => {
    state.data = structuredClone(demoSnapshot)
    const member = state.data.members[0]
    state.data.expenses = [{ ...state.data.expenses[0], title: 'Solo takeout', category: 'dining',
      purchasedAt: toIso(new Date('2026-10-10T16:00:00Z')), amountCents: cents(2500),
      payers: [{ memberId: member.id, amountCents: cents(2500) }], beneficiaries: [{ memberId: member.id, amountCents: cents(2500) }] }]
    state.data.billPeriods = [{ ...state.data.billPeriods[0], amountCents: undefined }]
    state.data.infractions = []
    render(<MemberMoneyDetails member={member} netCents={0} initialMonth="2026-10" onClose={() => {}} />)
    expect(screen.getByText('No non-zero activity yet.')).toBeVisible()
    expect(screen.queryByText('Monthly rent')).not.toBeInTheDocument()
    expect(screen.queryByText('Received from Noah')).not.toBeInTheDocument()
    const summary = within(screen.getByRole('region', { name: 'Monthly spending' }))
    fireEvent.click(summary.getByRole('button', { name: /Dining out/ }))
    expect(summary.getByText('Solo takeout')).toBeVisible()
    expect(summary.getByText('Dining out · $25.00')).toBeVisible()
    fireEvent.change(summary.getByLabelText('Spending month'), { target: { value: '2026-09' } })
    expect(summary.queryByText('Solo takeout')).not.toBeInTheDocument()
    expect(summary.getByText('No spending in dining out this month.')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Payments' }))
    expect(screen.getByText('No non-zero payments yet.')).toBeVisible()
  })

  it('shows a penalty once it is charged, and each roommate their share of it', () => {
    state.data = structuredClone(demoSnapshot)
    const [me, missed] = state.data.members
    state.data.expenses = []
    state.data.billPeriods = []
    state.data.settlements = []
    state.data.choreClaims = []
    const upheld = { ...state.data.infractions[0], memberId: missed.id, taskTitle: 'Dishes', amountCents: cents(1000), status: 'upheld' as const }
    state.data.infractions = [{ ...upheld, penaltyShares: undefined }]
    const waiting = render(<MemberMoneyDetails member={missed} netCents={0} onClose={() => {}} />)
    expect(screen.getByText('not charged yet')).toBeVisible()
    expect(screen.queryByText(/Other ledger adjustments/)).not.toBeInTheDocument()
    waiting.unmount()

    state.data.infractions = [{ ...upheld, penaltyShares: [{ memberId: me.id, amountCents: cents(334) }] }]
    const charged = render(<MemberMoneyDetails member={missed} netCents={-1000} onClose={() => {}} />)
    expect(screen.queryByText('not charged yet')).not.toBeInTheDocument()
    expect(screen.queryByText(/Other ledger adjustments/)).not.toBeInTheDocument()
    charged.unmount()

    render(<MemberMoneyDetails member={me} netCents={334} onClose={() => {}} />)
    expect(screen.getByText('Missed: Dishes')).toBeVisible()
    expect(screen.getByText(`Share of ${missed.displayName}’s $10.00 penalty`)).toBeVisible()
    expect(screen.queryByText(/Other ledger adjustments/)).not.toBeInTheDocument()
  })
})
