import { type CSSProperties, type ReactNode, useEffect, useId, useMemo, useState } from 'react'
import {
  ArrowRightLeft,
  Building2,
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Droplets,
  Flame,
  Lightbulb,
  Pencil,
  PiggyBank,
  Plus,
  Receipt,
  ShieldCheck,
  Trash2,
  WalletMinimal,
  Wifi,
  Ellipsis,
} from 'lucide-react'
import { useLocation } from 'react-router-dom'
import { ExpenseCategoryIcon } from '../components/ExpenseCategoryIcon'
import { MemberMoneyDetails } from '../components/MemberMoneyDetails'
import { PurchaseDetails } from '../components/PurchaseDetails'
import { cn } from '../lib/cn'
import { getExpenseCategory } from '../lib/expenseCategories'
import { categoryTotals, shiftMonth, spendCurve, todayKey } from '../lib/insights'
import { billBreakdown, expenseBreakdown } from '../lib/shares'
import { memberOrFormer } from '../lib/members'
import type { SpendingCategory } from '../lib/spending'
import { dateKeyInTimeZone, formatMoney } from '../lib/utils'
import { useAppData } from '../state/AppDataContext'
import type { Expense, HouseholdBillCategory, Member, Settlement } from '../types'
import { AskDialog } from './AskDialog'
import { AreaChart } from './charts'
import { DrawnCheck } from './finish'
import { area, columnsLayout, fit } from './layout'
import { settleSuggestion } from './settle'
import { type Tone, balanceTone, standing, toneClass } from './tone'
import { Chip, Empty, Face, Faces, Meta, Panel, Popover, Segmented, Tile } from './ui'
import { useHouse } from './useHouse'
import { counterpartLine, listPeople, signedMoney } from './words'

const monthTitle = new Intl.DateTimeFormat('en-CA', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const monthName = new Intl.DateTimeFormat('en-CA', { month: 'long', timeZone: 'UTC' })
const dayLabel = new Intl.DateTimeFormat('en-CA', { weekday: 'long', month: 'long', day: 'numeric' })
const shortDay = new Intl.DateTimeFormat('en-CA', { month: 'short', day: 'numeric' })
const compactMoney = new Intl.NumberFormat('en-CA', {
  style: 'currency', currency: 'CAD', notation: 'compact', maximumFractionDigits: 1,
})

const monthDate = (month: string) => new Date(`${month}-01T12:00:00Z`)

function BillIcon({ category }: { category: HouseholdBillCategory }) {
  const props = { size: 18, strokeWidth: 1.75 }
  if (category === 'rent') return <Building2 {...props} />
  if (category === 'electricity') return <Lightbulb {...props} />
  if (category === 'water') return <Droplets {...props} />
  if (category === 'gas') return <Flame {...props} />
  if (category === 'internet') return <Wifi {...props} />
  if (category === 'insurance') return <ShieldCheck {...props} />
  return <Receipt {...props} />
}

const categoryTone = (category: SpendingCategory): Tone =>
  category === 'rent' ? 'brass' : category === 'utilities' || category === 'insurance' ? 'steel' : 'moss'

type Activity =
  | { kind: 'expense'; date: string; item: Expense }
  | { kind: 'settlement'; date: string; item: Settlement }

type Ask =
  | { type: 'delete-expense'; expense: Expense }
  | { type: 'delete-settlement'; settlement: Settlement; label: string }
  | { type: 'fund-payment' }

/** The slate layout for Money. The dialogs for bills, purchases and payments stay with MoneyPage. */
export function MoneyView({
  selectedMonth,
  onMonthChange,
  onSettle,
  onSettleWith,
  onAddPurchase,
  onAddBill,
  onEditBill,
}: {
  selectedMonth: string
  onMonthChange: (month: string) => void
  onSettle: () => void
  /** Opens the payment dialog filled in: who to pay and, when known, how much. */
  onSettleWith?: (toMemberId?: string, amountCents?: number) => void
  onAddPurchase: () => void
  onAddBill: () => void
  onEditBill: (id: string) => void
}) {
  const {
    data,
    busy,
    reverseExpense,
    confirmSettlement,
    deleteSettlement,
    proposeFundPayment,
    confirmFundPayment,
    openReceipt,
  } = useAppData()
  const { now, me, isOwner, money, balances } = useHouse()
  const { hash } = useLocation()
  const [detailId, setDetailId] = useState<string | null>(null)
  const [memberDetailId, setMemberDetailId] = useState<string | null>(null)
  const [activityFilter, setActivityFilter] = useState<'all' | 'expense' | 'settlement'>('all')
  const [showAllActivity, setShowAllActivity] = useState(false)
  const [expandedBillId, setExpandedBillId] = useState<string | null>(null)
  const [category, setCategory] = useState<SpendingCategory | null>(null)
  const [ask, setAsk] = useState<Ask | null>(null)
  const monthHeadingId = useId()

  // Arriving from the overview's next-bill card lands on the bills.
  useEffect(() => {
    if (hash === '#bills') document.getElementById('bills')?.scrollIntoView({ block: 'start' })
  }, [hash])

  const currentMonth = todayKey(data, now).slice(0, 7)
  // MoneyPage opens on the device's month, so that is the month this button goes back to.
  const device = new Date(now)
  const deviceMonth = `${device.getFullYear()}-${String(device.getMonth() + 1).padStart(2, '0')}`
  const memberById = (id?: string) => data.members.find(member => member.id === id)
  const selectedExpense = data.expenses.find(expense => expense.id === detailId)
  const detailMember = memberDetailId ? memberOrFormer(data.members, memberDetailId) : undefined

  const mine = money.get(me.id)
  const paidCents = mine?.paidCents ?? 0
  const usedCents = mine?.usedCents ?? 0
  const netCents = mine?.netCents ?? 0
  const side = standing(netCents)
  // The roommates on the other side of your balance, largest first. Nobody, when you are settled.
  const others = [...money]
    .filter(([memberId, row]) => memberId !== me.id && side !== 'settled'
      && standing(row.netCents) === (side === 'owed' ? 'owes' : 'owed'))
    .map(([memberId, row]) => ({ member: memberById(memberId), netCents: row.netCents }))
    .filter((other): other is { member: Member; netCents: number } => Boolean(other.member))
    .sort((left, right) => Math.abs(right.netCents) - Math.abs(left.netCents))
  // When you owe, the payment that does the most good, after the payments you sent that are still waiting.
  const suggestion = settleSuggestion(
    me.id,
    netCents,
    others.map(other => ({ memberId: other.member.id, netCents: other.netCents })),
    data.settlements,
  )
  const pendingNames = listPeople(suggestion.pendingTo.map(id => memberById(id)).filter((member): member is Member => Boolean(member)))
  const settle = (toMemberId?: string, amountCents?: number) => (onSettleWith ? onSettleWith(toMemberId, amountCents) : onSettle())

  const spending = useMemo(() => categoryTotals(data, selectedMonth), [data, selectedMonth])
  const curve = useMemo(() => spendCurve(data, selectedMonth, now), [data, now, selectedMonth])
  const previous = useMemo(() => spendCurve(data, shiftMonth(selectedMonth, -1), now), [data, now, selectedMonth])
  const compare = previous.totalCents > 0
    ? Array.from({ length: curve.days }, (_, index) => previous.cumulative[Math.min(index, previous.days - 1)])
    : undefined
  // Biggest first, so the list answers "where did it go" at a glance.
  const listed = (category ? spending.entries.filter(entry => entry.category === category) : [...spending.entries])
    .sort((left, right) => right.amountCents - left.amountCents)
  const dueDayByEntry = new Map(data.billPeriods.map(period => [
    `bill:${period.id}`,
    dateKeyInTimeZone(new Date(period.dueAt), data.household.timezone),
  ]))

  const maxBalance = Math.max(1, ...[...balances.values()].map(Math.abs))

  const activities = useMemo(() => {
    const combined: Activity[] = [
      ...data.expenses.map((item): Activity => ({ kind: 'expense', date: item.purchasedAt, item })),
      ...data.settlements.map((item): Activity => ({ kind: 'settlement', date: item.createdAt, item })),
    ]
    return combined
      .filter(activity => activityFilter === 'all' || activity.kind === activityFilter)
      .sort((left, right) => Date.parse(right.date) - Date.parse(left.date))
  }, [activityFilter, data.expenses, data.settlements])
  const visibleActivities = showAllActivity ? activities : activities.slice(0, 8)

  const selectedPeriods = data.billPeriods.filter(period => period.periodMonth.slice(0, 7) === selectedMonth)
  const totalFundOwed = data.balances.reduce((sum, balance) => sum + balance.fundOwedCents, 0)
  const myFundOwed = mine?.fundOwedCents ?? 0

  // On a desktop your balance and everyone's sit beside the activity and the penalty account;
  // the month's spending, bills and categories sit together underneath.
  // On a phone: your balance, the activity, everyone's balances and the penalty account (all
  // time), then the month under its own header.
  const pageLayout = columnsLayout({ left: [['left']], right: [['right']], bottom: [['month']], split: 5 })
  // The month keeps the page's 5/7 gutter: where it went on the left, the chart and bills on the right.
  const monthLayout = columnsLayout({ top: [['head']], left: [['month-left']], right: [['month-right']], split: 5 })

  return (
    <>
      {selectedExpense && <PurchaseDetails key={selectedExpense.id} expense={selectedExpense} onClose={() => setDetailId(null)} />}
      {detailMember && (
        <MemberMoneyDetails
          key={detailMember.id}
          member={detailMember}
          initialMonth={selectedMonth}
          netCents={balances.get(detailMember.id) ?? 0}
          onClose={() => setMemberDetailId(null)}
        />
      )}
      {ask?.type === 'delete-expense' && (
        <AskDialog
          title={`Delete ${ask.expense.title}?`}
          description="The charge is reversed for everyone it was split with. Your reason is kept in the house history."
          field={{ label: 'Why are you deleting it?', kind: 'text', placeholder: 'Entered twice, wrong amount…' }}
          confirmLabel="Delete charge"
          danger
          onConfirm={reason => reverseExpense(ask.expense.id, reason)}
          onClose={() => setAsk(null)}
        />
      )}
      {ask?.type === 'delete-settlement' && (
        <AskDialog
          title="Delete this payment?"
          description={`${ask.label}. Balances go back to what they were before it.`}
          field={{ label: 'Why are you deleting it?', kind: 'text', placeholder: 'Recorded by mistake…' }}
          confirmLabel="Delete payment"
          danger
          onConfirm={reason => deleteSettlement(ask.settlement.id, reason)}
          onClose={() => setAsk(null)}
        />
      )}
      {ask?.type === 'fund-payment' && (
        <AskDialog
          title="Record a penalty payment"
          description={`You owe ${formatMoney(myFundOwed)} to the penalty account. A roommate confirms the payment before it counts.`}
          field={{ label: 'Amount paid (CAD)', kind: 'money', placeholder: (myFundOwed / 100).toFixed(2) }}
          confirmLabel="Record payment"
          onConfirm={value => proposeFundPayment(Math.round(Number(value) * 100))}
          onClose={() => setAsk(null)}
        />
      )}

      <div className="sl-grid sl-areas sl-money sl-enter" style={pageLayout}>
        <div className="sl-col" style={area('left')}>
        <Panel
          style={area('balance', 1)}
          tone={balanceTone(netCents)}
          eyebrowTitle
          // One label over the figure, worded as on the overview. The region still reads "Your balance".
          title={(
            <>
              <span className="sr-only">Your balance: </span>
              {side === 'owed' ? 'The house owes you' : side === 'owes' ? 'You owe the house' : 'You’re settled up'}
            </>
          )}
        >
          <div className="sl-fit-box mt-1">
            <p className="sl-fig sl-fig-hero sl-fit" style={fit(formatMoney(Math.abs(netCents)))}>{formatMoney(Math.abs(netCents))}</p>
          </div>
          <p className="mt-3 text-(length:--sl-fs-meta) text-(--sl-ink-2)">
            You paid <b className="sl-num text-(--sl-ink)">{formatMoney(paidCents)}</b>
            <span className="mx-1.5" aria-hidden="true">·</span>
            your share <b className="sl-num text-(--sl-ink)">{formatMoney(usedCents)}</b>
          </p>
          {others.length > 0 && (
            <p className="mt-3 flex items-center gap-2.5 text-(length:--sl-fs-meta) text-(--sl-ink-2)">
              <Faces members={others.map(other => other.member)} />
              <span>{counterpartLine(netCents, others)}</span>
            </p>
          )}
          {suggestion.pendingCents > 0 && (
            <p className="mt-2 text-(length:--sl-fs-meta) text-(--sl-ink-2)">
              <b className="sl-num text-(--sl-ink)">{formatMoney(suggestion.pendingCents)}</b> you sent{pendingNames ? ` to ${pendingNames}` : ''} is waiting to be confirmed.
            </p>
          )}
          {/* The payer records a payment and the person paid confirms it, so what leads
              depends on which way the balance runs. */}
          {side === 'owes' ? (
            <div className="mt-5 flex flex-wrap gap-2 max-sm:[&>*]:flex-1">
              <button type="button" className="sl-btn sl-btn-primary" onClick={() => settle(suggestion.toMemberId, suggestion.amountCents)}>
                <ArrowRightLeft size={16} strokeWidth={1.75} /> Settle up
              </button>
              <button type="button" className="sl-btn sl-btn-secondary" onClick={onAddPurchase}>
                <Plus size={16} strokeWidth={2} /> Add purchase
              </button>
            </div>
          ) : (
            <>
              <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 max-sm:[&>.sl-btn]:flex-1">
                <button type="button" className="sl-btn sl-btn-primary" onClick={onAddPurchase}>
                  <Plus size={16} strokeWidth={2} /> Add purchase
                </button>
                <button type="button" className="sl-link" onClick={() => settle()}>
                  Record a payment you made
                </button>
              </div>
              {side === 'owed' && (
                <p className="mt-3 text-(length:--sl-fs-meta) text-(--sl-ink-2)">
                  When a roommate pays you back, they record it and you confirm it here.
                </p>
              )}
            </>
          )}
        </Panel>

        <Panel
          style={area('balances', 3)}
          flush
          title="Balances"
          note="Tap a roommate to see how it adds up"
        >
          <div className="sl-balances">
          <table className="sl-table mb-1.5">
            <thead className="max-sm:sr-only">
              <tr>
                <th>Roommate</th>
                <th className="is-num max-sm:hidden">Paid</th>
                <th className="is-num max-sm:hidden">Share</th>
                <th className="is-num">Balance</th>
              </tr>
            </thead>
            <tbody>
              {[...money].map(([memberId, row]) => {
                // Someone who moved out is listed for as long as money is still open with them.
                const member = memberOrFormer(data.members, memberId)
                if (!member.active && !row.netCents) return null
                const net = row.netCents
                const open = () => setMemberDetailId(member.id)
                return (
                  // The row stays a table row so its figures are read out. The button is the keyboard way in;
                  // clicking anywhere on the row is a shortcut for the mouse.
                  <tr key={member.id} className="is-link" onClick={open}>
                    <td>
                      <button
                        type="button"
                        className="sl-plain-btn flex items-center gap-3"
                        aria-label={`View balance for ${member.displayName}`}
                        onClick={event => {
                          event.stopPropagation()
                          open()
                        }}
                      >
                        <Face member={member} size={36} />
                        <span className="min-w-0">
                          <span className="sl-cell-main">{member.displayName}</span>
                          <span className="sl-cell-sub">{member.id === me.id ? 'You' : net > 0 ? 'Is owed' : net < 0 ? 'Owes' : 'Settled'}</span>
                        </span>
                      </button>
                    </td>
                    <td className="is-num sl-meta max-sm:hidden">{formatMoney(row.paidCents)}</td>
                    <td className="is-num sl-meta max-sm:hidden">{formatMoney(row.usedCents)}</td>
                    <td className="is-num">
                      <span className="flex items-center justify-end gap-3">
                        <span
                          className={cn('sl-diverge sl-desktop-only w-16!', net < 0 ? 'sl-tone-brick' : 'sl-tone-moss')}
                          data-side={net < 0 ? 'owes' : net > 0 ? 'owed' : 'even'}
                          style={{ '--value': `${(Math.abs(net) / maxBalance) * 50}%` } as CSSProperties}
                          aria-hidden="true"
                        ><i /></span>
                        <span className={cn('text-(length:--sl-fs-row) font-[600] whitespace-nowrap', net < 0 ? 'text-(--sl-brick)' : net > 0 ? 'text-(--sl-moss)' : 'text-(--sl-muted)')}>
                          {net === 0 ? 'Settled' : signedMoney(net)}
                        </span>
                      </span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          </div>
        </Panel>

        </div>

        <div className="sl-col" style={area('right')}>
        <Panel
          style={area('activity', 2)}
          flush
          title="Activity"
          tools={(
            <Segmented
              label="Filter activity"
              value={activityFilter}
              onChange={setActivityFilter}
              options={[{ value: 'all', label: 'All' }, { value: 'expense', label: 'Purchases' }, { value: 'settlement', label: 'Payments' }]}
            />
          )}
        >
          <div className="pb-1.5">
            {visibleActivities.map((activity, index) => {
              const earlier = visibleActivities[index - 1]
              const showDate = !earlier || new Date(earlier.date).toDateString() !== new Date(activity.date).toDateString()
              const dateBand = showDate && <h3 className={cn('sl-subhead', index > 0 && 'border-t border-(--sl-line)')}>{dayLabel.format(new Date(activity.date))}</h3>

              if (activity.kind === 'expense') {
                const expense = activity.item
                const breakdown = expenseBreakdown(expense, data.members, me.id)
                const payers = expense.payers.map(payer => memberById(payer.memberId)?.displayName).filter(Boolean)
                const canDelete = !expense.reversed && (expense.createdBy === me.id || isOwner)
                const open = () => setDetailId(expense.id)
                return (
                  <div key={`expense-${expense.id}`}>
                    {dateBand}
                    <div
                      // Phones drop the category tile so the title keeps its width beside the amount.
                      className={cn('sl-row grid-cols-[minmax(0,1fr)_auto_auto] gap-x-3 sm:grid-cols-[auto_minmax(0,1fr)_auto_auto]', expense.reversed && 'opacity-50')}
                      role="button"
                      tabIndex={0}
                      aria-label={`View breakdown for ${expense.title}`}
                      onClick={open}
                      onKeyDown={event => {
                        if (event.target !== event.currentTarget) return
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault()
                          open()
                        }
                      }}
                    >
                      <ExpenseCategoryIcon category={expense.category} className="size-9! rounded-[.6875rem]! max-sm:hidden! [&_svg]:size-[1.125rem]!" />
                      <div className="min-w-0">
                        <span className="sl-cell-main">{expense.title}{expense.reversed && ' (deleted)'}</span>
                        <span className="sl-cell-sub">
                          <Meta parts={[`${payers.join(' and ')} paid`, getExpenseCategory(expense.category).label.toLowerCase()]} />
                        </span>
                      </div>
                      <div className="sl-row-figure">
                        <span className="sl-num text-(length:--sl-fs-row) font-[600]">{formatMoney(expense.amountCents)}</span>
                        <span className="sl-cell-sub sl-num mt-0.5">yours {formatMoney(breakdown.mine?.owedCents ?? 0)}</span>
                      </div>
                      <div className="sl-row-tools">
                        {(expense.receiptPath || canDelete) && (
                          <RowMenu label={expense.title}>
                            {close => (
                              <>
                                {expense.receiptPath && (
                                  <button type="button" role="menuitem" className="sl-pop-item" aria-label={`Open receipt for ${expense.title}`} onClick={() => { close(); void openReceipt(expense.receiptPath!) }}>
                                    <Camera size={17} strokeWidth={1.75} /> Open receipt
                                  </button>
                                )}
                                {canDelete && (
                                  <button type="button" role="menuitem" className="sl-pop-item" data-danger aria-label={`Delete charge ${expense.title}`} onClick={() => { close(); setAsk({ type: 'delete-expense', expense }) }}>
                                    <Trash2 size={17} strokeWidth={1.75} /> Delete charge
                                  </button>
                                )}
                              </>
                            )}
                          </RowMenu>
                        )}
                      </div>
                    </div>
                  </div>
                )
              }

              const settlement = activity.item
              const from = memberOrFormer(data.members, settlement.fromMemberId)
              const to = memberOrFormer(data.members, settlement.toMemberId)
              const awaitingMe = settlement.toMemberId === me.id && settlement.status === 'pending'
              const working = busy === `settlement:${settlement.id}`
              const canDelete = settlement.fromMemberId === me.id || isOwner
              const label = `${from.displayName} paid ${to.id === me.id ? 'you' : to.displayName} ${formatMoney(settlement.amountCents)}`
              return (
                <div key={`settlement-${settlement.id}`}>
                  {dateBand}
                  <div className="sl-row grid-cols-[minmax(0,1fr)_auto_auto] gap-x-3 sm:grid-cols-[auto_minmax(0,1fr)_auto_auto]">
                    <Tile tone="steel" className="max-sm:hidden"><ArrowRightLeft size={18} strokeWidth={1.75} /></Tile>
                    <div className="min-w-0">
                      <span className="sl-cell-main">
                        {settlement.toMemberId === me.id ? `Payment from ${from.displayName}` : `Payment to ${to.displayName}`}
                      </span>
                      <span className="sl-cell-sub">{settlement.note || 'Direct payment'}</span>
                    </div>
                    <div className="sl-row-figure gap-1">
                      <span className="sl-num text-(length:--sl-fs-row) font-[600]">{formatMoney(settlement.amountCents)}</span>
                      {!awaitingMe && (
                        <Chip tone={settlement.status === 'confirmed' ? 'moss' : settlement.status === 'rejected' ? 'brick' : 'brass'}>
                          {settlement.status === 'confirmed' ? 'Confirmed' : settlement.status === 'rejected' ? 'Rejected' : 'Awaiting'}
                        </Chip>
                      )}
                    </div>
                    <div className="sl-row-tools">
                      {canDelete && (
                        <RowMenu label={settlement.toMemberId === me.id ? `payment from ${from.displayName}` : `payment to ${to.displayName}`}>
                          {close => (
                            <button
                              type="button"
                              role="menuitem"
                              className="sl-pop-item"
                              data-danger
                              disabled={busy === `settlement:delete:${settlement.id}`}
                              aria-label={`Delete payment from ${from.displayName} to ${to.displayName}`}
                              onClick={() => { close(); setAsk({ type: 'delete-settlement', settlement, label }) }}
                            >
                              <Trash2 size={17} strokeWidth={1.75} /> Delete payment
                            </button>
                          )}
                        </RowMenu>
                      )}
                    </div>
                    {awaitingMe && (
                      <div className="col-start-1 col-end-[-1] flex flex-wrap items-center gap-2 sm:col-start-2">
                        <button type="button" className="sl-btn sl-btn-act-soft sl-btn-sm" disabled={working} onClick={() => void confirmSettlement(settlement.id, true).catch(() => {})}>
                          <DrawnCheck size={15} /> Confirm
                        </button>
                        <button type="button" className="sl-btn sl-btn-ghost sl-btn-sm" disabled={working} onClick={() => void confirmSettlement(settlement.id, false).catch(() => {})}>
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
          {!activities.length && (
            <Empty icon={<WalletMinimal size={22} strokeWidth={1.75} />} title="No activity yet">
              Add a purchase above and it is split and tracked from here.
            </Empty>
          )}
          {activities.length > 8 && (
            <div className="border-t border-(--sl-line) px-(--sl-pad) py-3">
              <button type="button" className="sl-link" aria-expanded={showAllActivity} onClick={() => setShowAllActivity(shown => !shown)}>
                {showAllActivity ? 'Show fewer' : `Show all ${activities.length}`}
              </button>
            </div>
          )}
        </Panel>

        <Panel
          style={area('penalty', 4)}
          flush
          title="Penalty account"
          note="Fines from missed chores, kept apart from purchases"
          tools={myFundOwed > 0
            ? <button type="button" className="sl-btn sl-btn-secondary sl-btn-sm" onClick={() => setAsk({ type: 'fund-payment' })}>Record payment</button>
            : undefined}
        >
          <div className="flex items-center gap-3 px-(--sl-pad) pb-4">
            <Tile tone={totalFundOwed > 0 ? 'brass' : 'moss'}><PiggyBank size={18} strokeWidth={1.75} /></Tile>
            <div>
              <p className="text-(length:--sl-fs-row) font-[600]"><span className="sl-num">{formatMoney(totalFundOwed)}</span> outstanding</p>
              <p className="sl-meta mt-0.5">
                {totalFundOwed === 0 ? 'Nothing is owed to the account.'
                  : myFundOwed > 0 ? `${formatMoney(myFundOwed)} of it is yours.` : 'Owed across the house.'}
              </p>
            </div>
          </div>
          {data.fundPayments.length > 0 && (
            <div className="sl-rows border-t border-(--sl-line) pb-1.5">
              {data.fundPayments.map(payment => {
                const member = memberById(payment.memberId)
                const canConfirm = payment.memberId !== me.id && payment.status === 'pending'
                const working = busy === `fund:${payment.id}`
                return (
                  <div className="sl-row grid-cols-[auto_minmax(0,1fr)_auto]" key={payment.id}>
                    {member ? <Face member={member} size={28} /> : <span />}
                    <span className="min-w-0">{member?.displayName ?? 'A roommate'} paid <span className="sl-num sl-strong">{formatMoney(payment.amountCents)}</span></span>
                    {canConfirm ? (
                      <span className="flex flex-wrap justify-end gap-1.5">
                        <button type="button" className="sl-btn sl-btn-act-soft sl-btn-sm" disabled={working} onClick={() => void confirmFundPayment(payment.id, true).catch(() => {})}>Confirm</button>
                        <button type="button" className="sl-btn sl-btn-ghost sl-btn-sm" disabled={working} onClick={() => void confirmFundPayment(payment.id, false).catch(() => {})}>Reject</button>
                      </span>
                    ) : (
                      <Chip tone={payment.status === 'confirmed' ? 'moss' : payment.status === 'rejected' ? 'brick' : 'brass'}>
                        {payment.status === 'confirmed' ? 'Confirmed' : payment.status === 'rejected' ? 'Rejected' : 'Awaiting'}
                      </Chip>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </Panel>
        </div>

        {/* Everything for one month, under the switch that picks it. */}
        <div className="sl-month-group sl-grid sl-areas" style={{ ...area('month', 5), ...monthLayout }} role="group" aria-labelledby={monthHeadingId}>
          <div className="sl-month-switch" style={area('head', 0)}>
            <div className="min-w-0">
              <p className="sl-eyebrow">Spending and bills for</p>
              <p className="sl-month-switch-label" id={monthHeadingId} aria-live="polite">{monthTitle.format(monthDate(selectedMonth))}</p>
            </div>
            <div className="sl-month-switch-tools">
              {selectedMonth !== deviceMonth && (
                <button type="button" className="sl-link" onClick={() => onMonthChange(deviceMonth)}>This month</button>
              )}
              <button type="button" className="sl-icon-btn sl-icon-btn-filled" onClick={() => onMonthChange(shiftMonth(selectedMonth, -1))} aria-label="Previous month">
                <ChevronLeft size={19} strokeWidth={1.75} />
              </button>
              <button type="button" className="sl-icon-btn sl-icon-btn-filled" onClick={() => onMonthChange(shiftMonth(selectedMonth, 1))} aria-label="Next month">
                <ChevronRight size={19} strokeWidth={1.75} />
              </button>
            </div>
          </div>

          <div className="sl-col" style={area('month-left')}>
        <Panel
          style={area('where', 3)}
          title="Where it went"
          note={category ? 'Showing one category. Tap it again to clear.' : 'Tap a category to see what is in it'}
        >
          <div className="sl-cats" role="group" aria-label="Spending categories">
            {spending.categories.map(item => (
              <button
                type="button"
                key={item.category}
                className={cn('sl-cat', toneClass(categoryTone(item.category)))}
                data-dim={(category && category !== item.category) || undefined}
                aria-pressed={category === item.category}
                onClick={() => setCategory(category === item.category ? null : item.category)}
              >
                <span className="sl-cat-label">{item.label}<span>{Math.round(item.share * 100)}%</span></span>
                <span className="sl-cat-amount">{formatMoney(item.amountCents)}</span>
                <span className="sl-cat-track" aria-hidden="true">
                  <i style={{ '--value': `${item.share * 100}%` } as CSSProperties} />
                </span>
              </button>
            ))}
          </div>
          {!spending.categories.length && <Empty title="No spending to break down" />}
          {/* The bars answer "where did it go"; picking one lists what is in it. */}
          {category && listed.length > 0 && (
            <h3 className="sl-subhead mt-4 px-0!">In this category</h3>
          )}
          {category && listed.length > 0 && (
            <ul className="border-t border-(--sl-line)" aria-live="polite">
              {listed.slice(0, 6).map(entry => (
                <li key={entry.id} className="flex min-h-14 items-center justify-between gap-3 border-b border-(--sl-line) py-2.5">
                  <span className="min-w-0">
                    <span className="sl-cell-main font-[500]!">{entry.title}</span>
                    <span className="sl-cell-sub">
                      {dueDayByEntry.has(entry.id) ? 'Bill, due ' : ''}
                      {shortDay.format(new Date(`${dueDayByEntry.get(entry.id) ?? entry.date}T12:00:00`))}
                    </span>
                  </span>
                  <span className="sl-num sl-strong">{formatMoney(entry.amountCents)}</span>
                </li>
              ))}
            </ul>
          )}
          {category && listed.length > 6 && <p className="sl-meta mt-3">And {listed.length - 6} more this month.</p>}
          <p className="sl-meta mt-3">Leaves out deleted purchases, bills without a price, penalties and transfers.</p>
        </Panel>
          </div>

          <div className="sl-col" style={area('month-right')}>
        <Panel
          style={area('spend', 2)}
          title={`Spending in ${monthName.format(monthDate(selectedMonth))}`}
          note="Shared purchases and bills, as a running total"
        >
          <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="sl-fig">{formatMoney(curve.totalCents)}</span>
            {previous.totalCents > 0 && (
              <span className="sl-meta">{formatMoney(previous.totalCents)} in {monthName.format(monthDate(previous.month))}</span>
            )}
          </p>
          {curve.totalCents > 0 ? (
            <>
              <AreaChart
                className="mt-5"
                label={`Running total of spending in ${monthTitle.format(monthDate(selectedMonth))}, ${formatMoney(curve.totalCents)} in all`}
                values={curve.cumulative}
                through={curve.through}
                compare={compare}
                formatY={value => compactMoney.format(value / 100)}
                xLabels={[1, 8, 15, 22, curve.days].map(day => ({ at: day - 1, label: String(day) }))}
              />
              <ul className="sl-legend mt-4" aria-hidden="true">
                <li className="sl-tone-moss"><i className="sl-key-line sl-key-solid" />So far</li>
                {curve.through < curve.days && <li className="sl-tone-moss"><i className="sl-key-line" />Bills still to come</li>}
                {compare && <li><i className="sl-key-dots" />{monthName.format(monthDate(previous.month))}</li>}
              </ul>
            </>
          ) : (
            <Empty icon={<Receipt size={22} strokeWidth={1.75} />} title={selectedMonth > currentMonth ? 'Nothing is scheduled for this month yet' : 'Nothing spent this month'}>
              Purchases and bills with a price show up here.
            </Empty>
          )}
        </Panel>

        <Panel
          className="scroll-mt-20"
          style={area('bills', 1)}
          flush
          id="bills"
          title="Rent and utilities"
          note="Settled with direct payments"
          tools={data.bills.length ? <button type="button" className="sl-btn sl-btn-secondary sl-btn-sm" onClick={onAddBill}><Plus size={15} strokeWidth={2} /> Add bill</button> : undefined}
        >
          <div className="sl-rows pb-1.5">
            {data.bills.map(bill => {
              const period = selectedPeriods.find(item => item.billId === bill.id)
              const amount = period?.amountCents
              const pending = amount == null
              const breakdown = billBreakdown(bill, period, data.members, me.id)
              const payeeId = period?.payeeMemberId ?? bill.payeeMemberId
              const payee = memberById(payeeId)
              const expanded = expandedBillId === bill.id
              const toggle = () => setExpandedBillId(expanded ? null : bill.id)
              const myShare = payeeId === me.id ? 0 : breakdown.mine?.owedCents
              return (
                <div key={bill.id}>
                  <div
                    className="sl-row grid-cols-[auto_minmax(0,1fr)_auto_auto] gap-x-3"
                    role="button"
                    tabIndex={0}
                    aria-label={`View payment breakdown for ${bill.name}`}
                    aria-expanded={expanded}
                    onClick={event => {
                      if ((event.target as HTMLElement).closest('button')) return
                      toggle()
                    }}
                    onKeyDown={event => {
                      if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                        event.preventDefault()
                        toggle()
                      }
                    }}
                  >
                    <Tile tone={bill.category === 'rent' ? 'brass' : 'steel'}><BillIcon category={bill.category} /></Tile>
                    <div className="min-w-0">
                      <span className="sl-cell-main">{bill.name}</span>
                      <span className="sl-cell-sub">
                        Due {period ? shortDay.format(new Date(period.dueAt)) : `day ${bill.dueDay}`}, owed to {payeeId === me.id ? 'you' : payee?.displayName ?? 'the bill payer'}
                      </span>
                    </div>
                    <div className="sl-row-figure">
                      <span className={cn('sl-num text-(length:--sl-fs-row) font-[600]', pending && 'text-(--sl-muted)')}>
                        {pending ? (bill.requiresMonthlyPrice || period ? 'Pending' : 'No price') : formatMoney(amount)}
                      </span>
                      {/* "Owed to you" is already in the detail, so only a share needs saying. */}
                      {!pending && myShare != null && payeeId !== me.id && (
                        <span className="sl-cell-sub sl-num mt-0.5">Yours {formatMoney(myShare)}</span>
                      )}
                    </div>
                    <div className="-mr-1 flex items-center gap-1">
                      {isOwner && (
                        <button type="button" className="sl-icon-btn sl-icon-btn-sm sl-icon-btn-quiet" aria-label={`Edit ${bill.name}`} onClick={() => onEditBill(bill.id)}>
                          <Pencil size={16} strokeWidth={1.75} />
                        </button>
                      )}
                      {/* The whole row opens it; on a phone the chevron would only crowd the name. */}
                      <ChevronDown size={18} strokeWidth={1.75} className={cn('text-(--sl-muted) transition-transform max-sm:hidden', expanded && 'rotate-180')} aria-hidden="true" />
                    </div>
                  </div>
                  {expanded && (
                    <div className="px-(--sl-pad) pb-3">
                      <div className="sl-well grid px-4 py-3" aria-label={`${bill.name} payment breakdown`}>
                        <p className="sl-meta pb-2.5 leading-normal">
                          {pending
                            ? 'The price for this month has not been entered yet.'
                            : `Record a direct payment to ${payeeId === me.id ? 'yourself' : payee?.displayName ?? 'the bill payer'} with Settle up. Confirmed payments lower your balance.`}
                        </p>
                        {breakdown.shares.map(share => (
                          <div className="flex min-h-12 items-center gap-2.5 border-t border-(--sl-line)" key={share.member.id}>
                            <Face member={share.member} size={28} />
                            <span className="min-w-0 flex-1">
                              <span className="sl-cell-main font-[500]!">{share.member.displayName}</span>
                              <span className="sl-cell-sub mt-0!">{share.member.id === payeeId ? 'Pays the bill' : 'Owes their share'}</span>
                            </span>
                            <span className="sl-num text-right font-[600]">
                              {pending ? 'Pending' : formatMoney(share.member.id === payeeId ? 0 : share.owedCents)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
          {!data.bills.length && (
            <Empty
              icon={<Receipt size={22} strokeWidth={1.75} />}
              tone="brass"
              title="No monthly bills yet"
              action={<button type="button" className="sl-btn sl-btn-secondary sl-btn-sm" onClick={onAddBill}><Plus size={15} strokeWidth={2} /> Add bill</button>}
            >
              Add rent or a utility and each roommate’s share is worked out every month.
            </Empty>
          )}
        </Panel>

          </div>

        </div>

      </div>
    </>
  )
}

/** A row's less common actions, such as its receipt or deleting it, behind one button. */
function RowMenu({ label, children }: { label: string; children: (close: () => void) => ReactNode }) {
  return (
    <Popover
      trigger={({ open, toggle }) => (
        <button
          type="button"
          className="sl-icon-btn sl-icon-btn-sm sl-icon-btn-quiet"
          aria-expanded={open}
          aria-haspopup="menu"
          aria-label={`More for ${label}`}
          onClick={event => { event.stopPropagation(); toggle() }}
        >
          <Ellipsis size={18} strokeWidth={1.75} />
        </button>
      )}
    >
      {close => <div role="menu" aria-label={`More for ${label}`} onClick={event => event.stopPropagation()}>{children(close)}</div>}
    </Popover>
  )
}
