import { type CSSProperties, useMemo, useState } from 'react'
import { CalendarPlus, Check } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { EmailRecovery } from '../components/EmailRecovery'
import { addDateKeyDays, graceMinutesOf } from '../lib/chores'
import { cn } from '../lib/cn'
import { blockingVehicles, slotsFor } from '../lib/driveway'
import {
  buildAgenda,
  choreCounts,
  dateFromKey,
  memberStats,
  onTimeRate,
  weekRange,
} from '../lib/insights'
import { intentState } from '../lib/intent'
import { formatMoney, formatShortTime, taskCompletionAvailability } from '../lib/utils'
import { useAppData } from '../state/AppDataContext'
import type { Member } from '../types'
import { AgendaRow } from './AgendaRow'
import { AttentionRow } from './Attention'
import { DrivewayMini, SegmentBar, WeekStrip } from './charts'
import { DrawnCheck } from './finish'
import { buildLede } from './lede'
import { balanceTone } from './tone'
import { Bar, Chip, Empty, Face, Faces, Panel, ToggleChip, Widget } from './ui'
import { useFinish } from './useFinish'
import { useHouse } from './useHouse'
import { counterpartLine, dayNote, dayTitle, shortDate } from './words'

const shortMonthDay = new Intl.DateTimeFormat('en-CA', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const percent = (value: number | null) => (value === null ? 'No record' : `${Math.round(value * 100)}%`)

export function OverviewPage() {
  const { data, busy, completeOccurrence } = useAppData()
  const { now, today, me, money, balances, attention, actionCount } = useHouse()
  const navigate = useNavigate()
  const [mineOnly, setMineOnly] = useState(false)
  const [selected, setSelected] = useState(today)
  const [tracked, setTracked] = useState(today)
  // At midnight, follow the new day if the old today was showing.
  if (tracked !== today) {
    setTracked(today)
    if (selected === tracked) setSelected(today)
  }

  const features = data.household.enabledFeatures
  const hasChores = features.includes('chores')
  const hasMoney = features.includes('money')
  const hasDriveway = features.includes('driveway')
  const hasCalendar = features.includes('calendar')
  const memberById = (id?: string) => data.members.find(member => member.id === id)

  const agenda = useMemo(() => buildAgenda(data, now), [data, now])
  const scoped = useMemo(() => (mineOnly ? agenda.filter(entry => entry.mine) : agenda), [agenda, mineOnly])
  const dayEntries = scoped.filter(entry => entry.dateKey === selected)
  const laterThisWeek = scoped
    .filter(entry => entry.dateKey > selected && entry.dateKey <= addDateKeyDays(selected, 7) && entry.state !== 'done')
    .slice(0, 4)
  // The next thing still to happen today has its time in ember: it is "now".
  const nextId = selected === today
    ? dayEntries.find(entry => !entry.allDay && entry.state !== 'done' && entry.state !== 'missed' && entry.sortAt >= now)?.id
    : undefined

  const week = weekRange(today)
  const thisWeek = choreCounts(data, week.start, week.end, now)
  const month = choreCounts(data, addDateKeyDays(today, -29), today, now)
  const rate = onTimeRate(month)

  const stats = useMemo(() => memberStats(data, now, balances), [balances, data, now])
  const myBalance = balances.get(me.id) ?? 0
  const others = [...money]
    .filter(([memberId, row]) => memberId !== me.id && (myBalance > 0 ? row.netCents < 0 : row.netCents > 0))
    .map(([memberId, row]) => ({ member: memberById(memberId), netCents: row.netCents }))
    .filter((other): other is { member: Member; netCents: number } => Boolean(other.member))

  const nextBill = agenda.find(entry => entry.kind === 'bill' && entry.mine && entry.state === 'ahead')
  const billPeriod = nextBill ? data.billPeriods.find(period => `bill-${period.id}` === nextBill.id) : undefined
  const bill = data.bills.find(item => item.id === billPeriod?.billId)
  const collects = (billPeriod?.payeeMemberId ?? bill?.payeeMemberId) === me.id

  const slots = slotsFor(data)
  const myVehicles = data.vehicles.filter(vehicle => vehicle.ownerMemberId === me.id)
  const myParked = myVehicles.find(vehicle => slots.some(slot => slot.vehicleId === vehicle.id))
  const myBlockers = myParked ? blockingVehicles(slots, myParked.id) : []

  const hour = new Date(now).getHours()
  const lede = buildLede({ name: me.displayName, hour, attention, balanceCents: hasMoney ? myBalance : null })

  // The widgets beside the balance. One alone takes the whole row.
  const smallWidgets = [hasDriveway && 'way-out', hasMoney && 'bill'].filter(Boolean) as string[]
  const rowThree = [hasChores && 'chores', ...smallWidgets].filter(Boolean) as string[]
  // On a desktop these share the third row in equal parts.
  const rowThreeAt = (key: string) => {
    const width = 12 / Math.max(1, rowThree.length)
    return { '--lg-col': `${rowThree.indexOf(key) * width + 1} / span ${width}` } as CSSProperties
  }

  return (
    <div className="sl-grid sl-overview sl-enter">
      <div className={cn('sl-lede-wrap col-span-12 lg:row-start-1', hasMoney ? 'lg:col-span-8' : 'lg:col-span-12')}>
        <p className="sl-lede">
          {lede.map((piece, index) => (typeof piece === 'string'
            ? <span key={index}>{piece}</span>
            : <b key={index} className={cn(piece.tone && `sl-tone-${piece.tone}`)} data-tone={piece.tone}>{piece.strong}</b>))}
        </p>
      </div>

      <Panel
        id="needs-you"
        className="col-span-12 scroll-mt-20 lg:col-span-5 lg:row-start-2"
        flush
        title="Needs you"
        note={attention.length ? 'Most urgent first' : undefined}
        tools={actionCount > 0 ? <Chip tone="ember">{actionCount} to do</Chip> : undefined}
      >
        {/* Prompts a device-only account to add a recovery email. Renders nothing once that is done. */}
        <div className="sl-embed sl-embed-inline"><EmailRecovery reminder /></div>
        <div className="sl-rows pb-1.5">
          {attention.map(item => <AttentionRow key={item.id} item={item} />)}
        </div>
        {!attention.length && (
          <Empty icon={<Check size={22} strokeWidth={1.75} />} tone="moss" title="You’re all clear">
            Chores, votes and payments that need you show up here.
          </Empty>
        )}
      </Panel>

      {(hasMoney || smallWidgets.length > 0) && (
        <div className="sl-widgets col-span-12 lg:contents">
          {hasMoney && (
            <Widget
              className="sl-span-2 lg:col-span-4 lg:col-start-9 lg:row-start-1"
              to="/money"
              tone={balanceTone(myBalance)}
              size="display"
              eyebrow={myBalance > 0 ? 'The house owes you' : myBalance < 0 ? 'You owe the house' : 'All settled'}
              value={formatMoney(Math.abs(myBalance))}
              label={`Your money: ${myBalance > 0 ? 'the house owes you' : myBalance < 0 ? 'you owe the house' : 'you are settled up,'} ${formatMoney(Math.abs(myBalance))}`}
              note={(
                <span className="mt-1.5 flex items-center gap-2.5">
                  <Faces members={others.map(other => other.member)} size={28} />
                  <span>{counterpartLine(myBalance, others)}</span>
                </span>
              )}
            />
          )}
          {hasDriveway && (
            <Widget
              className={cn('sl-row-three', smallWidgets.length === 1 && 'sl-span-2')}
              style={rowThreeAt('way-out')}
              to="/driveway"
              tone={myBlockers.length ? 'brass' : myParked ? 'moss' : undefined}
              eyebrow="Your way out"
              value={myBlockers.length ? myBlockers.length : myParked ? 'Clear' : myVehicles.length ? 'Not parked' : 'No car'}
              note={myBlockers.length ? `${myBlockers.length === 1 ? 'car' : 'cars'} in your way`
                : myParked ? 'Path to the street'
                  : myVehicles.length ? 'Your car isn’t in the driveway' : 'Add yours on Driveway'}
              label={`Your way out: ${myBlockers.length ? `${myBlockers.length} ${myBlockers.length === 1 ? 'car' : 'cars'} in your way`
                : myParked ? 'clear path to the street' : myVehicles.length ? 'your car is not in the driveway' : 'no car added'}`}
            >
              {slots.length > 0 && (
                <span className="grid shrink-0 justify-items-center gap-1.5">
                  <span className="sl-street">Street</span>
                  <DrivewayMini
                    slots={slots}
                    vehicles={data.vehicles}
                    members={data.members}
                    mineIds={myParked ? [myParked.id] : []}
                    highlightVehicleIds={myBlockers}
                  />
                </span>
              )}
            </Widget>
          )}
          {hasMoney && (
            <Widget
              className={cn('sl-row-three', smallWidgets.length === 1 && 'sl-span-2')}
              style={rowThreeAt('bill')}
              to="/money#bills"
              eyebrow={nextBill && bill ? `${bill.name} · due ${nextBill.dateKey === today ? 'today' : shortDate(nextBill.dateKey)}` : 'Next bill'}
              value={!nextBill ? 'None' : billPeriod?.amountCents == null ? 'Pending' : formatMoney(billPeriod.amountCents)}
              note={!nextBill ? 'No bills due soon'
                : billPeriod?.amountCents == null ? 'Price not entered yet'
                  : collects ? 'You collect it' : `Your share ${formatMoney(nextBill.amountCents ?? 0)}`}
              label={nextBill && bill
                ? `Next bill: ${bill.name}, due ${shortDate(nextBill.dateKey)}, ${billPeriod?.amountCents == null ? 'price pending'
                  : `${formatMoney(billPeriod.amountCents)}, ${collects ? 'you collect it' : `your share ${formatMoney(nextBill.amountCents ?? 0)}`}`}`
                : 'Next bill: none due soon'}
            />
          )}
        </div>
      )}

      <Panel
        className="col-span-12 lg:col-span-7 lg:col-start-6 lg:row-start-2"
        flush
        title={dayTitle(selected, today)}
        note={dayNote(selected, today)}
        tools={(
          <>
            {selected !== today && (
              <button type="button" className="sl-link" onClick={() => setSelected(today)}>Back to today</button>
            )}
            <ToggleChip pressed={mineOnly} onChange={setMineOnly}>Just mine</ToggleChip>
          </>
        )}
      >
        <WeekStrip selected={selected} today={today} entries={scoped} onSelect={setSelected} />
        <div className="sl-rows border-t border-(--sl-line)">
          {dayEntries.map(entry => <TodayRow key={entry.id} entry={entry} next={entry.id === nextId} busy={busy} now={now} complete={completeOccurrence} person={memberById(entry.memberId)} />)}
        </div>
        {!dayEntries.length && (
          <Empty
            icon={<CalendarPlus size={22} strokeWidth={1.75} />}
            tone="steel"
            title={mineOnly ? 'Nothing of yours on this day' : 'Nothing on this day'}
            action={hasCalendar ? (
              <button type="button" className="sl-btn sl-btn-secondary sl-btn-sm" onClick={() => navigate('/calendar', intentState('new-event'))}>
                Add event
              </button>
            ) : undefined}
          >
            {hasCalendar ? 'Pick another day above, or add an event.' : 'Pick another day above.'}
          </Empty>
        )}
        {laterThisWeek.length > 0 && (
          <>
            <h3 className="sl-subhead border-t border-(--sl-line)">Later this week</h3>
            <div className="sl-rows pb-1.5">
              {laterThisWeek.map(entry => (
                <AgendaRow
                  key={`later-${entry.id}`}
                  entry={entry}
                  person={memberById(entry.memberId)}
                  when={shortDate(entry.dateKey)}
                  onPick={() => setSelected(entry.dateKey)}
                />
              ))}
            </div>
          </>
        )}
      </Panel>

      {hasChores && (
        <Panel
          className="sl-row-three"
          style={rowThreeAt('chores')}
          title="Chores this week"
          note={`${shortMonthDay.format(dateFromKey(week.start))} – ${shortMonthDay.format(dateFromKey(week.end))}`}
          tools={(
            <>
              {rate !== null && <span className="sl-meta">{percent(rate)} on time</span>}
              <Link className="sl-link" to="/chores">Open chores</Link>
            </>
          )}
        >
          <SegmentBar counts={thisWeek} label="Chores this week" />
          <ul className="sl-legend mt-3.5" aria-hidden="true">
            <li><i className="sl-key" style={{ background: 'var(--sl-moss-fill)' }} /><b>{thisWeek.done}</b> done</li>
            {thisWeek.grace > 0 && <li><i className="sl-key" style={{ background: 'var(--sl-brass-fill)' }} /><b>{thisWeek.grace}</b> in grace</li>}
            <li><i className="sl-key" data-fill="outline" /><b>{thisWeek.open}</b> to do</li>
            <li><i className="sl-key" style={{ background: 'var(--sl-brick-fill)' }} /><b>{thisWeek.missed}</b> missed</li>
          </ul>
        </Panel>
      )}

      {(hasChores || hasMoney) && (
        <Panel className="col-span-12 lg:row-start-4" flush title="Roommates" note={hasChores ? 'Chores over the last 30 days' : undefined}>
          <div
            className="sl-mates"
            data-chores={hasChores || undefined}
            data-money={hasMoney || undefined}
          >
            <div className="sl-mates-row sl-mates-head sl-desktop-only" aria-hidden="true">
              <span />
              <span>Roommate</span>
              {hasChores && <span>On time</span>}
              {hasChores && <span>Next up</span>}
              {hasMoney && <span className="text-right">Balance</span>}
              {hasChores && <span>Standing</span>}
            </div>
            {stats.map(stat => {
              const decided = stat.counts.done + stat.counts.missed
              const balance = stat.balanceCents
              const sub = [
                stat.member.id === me.id ? 'You' : undefined,
                hasChores ? (decided ? `${stat.counts.done} of ${decided} on time` : 'No chores decided yet') : undefined,
                hasChores && stat.openReviews > 0 ? `${stat.openReviews} under review` : undefined,
              ].filter(Boolean).join(' · ')
              return (
                <div className="sl-mates-row" key={stat.member.id}>
                  <Face member={stat.member} size={36} />
                  <span className="min-w-0">
                    <span className="sl-cell-main">{stat.member.displayName}</span>
                    {sub && <span className="sl-cell-sub">{sub}</span>}
                  </span>
                  {hasChores && (
                    <span className="sl-desktop-only flex items-center gap-2.5">
                      {stat.onTime === null ? <span className="sl-meta">No record</span> : (
                        <>
                          <Bar value={stat.onTime} tone={stat.onTime >= .8 ? 'moss' : stat.onTime >= .5 ? 'brass' : 'brick'} />
                          <span className="sl-num sl-meta">{percent(stat.onTime)}</span>
                        </>
                      )}
                    </span>
                  )}
                  {hasChores && (
                    <span className="sl-desktop-only min-w-0">
                      {stat.next ? (
                        <>
                          <span className="sl-cell-main sl-truncate text-(length:--sl-fs-body) font-[480]!">{stat.next.taskTitle}</span>
                          <span className="sl-cell-sub">{dayTitle(stat.next.scheduledDate, today)}, {formatShortTime(stat.next.dueAt)}</span>
                        </>
                      ) : <span className="sl-meta">Nothing assigned</span>}
                    </span>
                  )}
                  {hasMoney && (
                    <span className="sl-row-figure">
                      <span className={cn('sl-num text-(length:--sl-fs-row) font-[600]', balance < 0 ? 'text-(--sl-brick)' : balance > 0 ? 'text-(--sl-moss)' : 'text-(--sl-muted)')}>
                        {balance === 0 ? '$0.00' : formatMoney(balance, true)}
                      </span>
                      <span className="sl-cell-sub mt-0!">{balance < 0 ? 'owes' : balance > 0 ? 'is owed' : 'settled'}</span>
                    </span>
                  )}
                  {hasChores && (
                    <span className="sl-desktop-only">
                      {stat.openReviews > 0 ? <Chip tone="brass">{stat.openReviews} under review</Chip>
                        : stat.counts.missed > 0 ? <Chip tone="brick">{stat.counts.missed} missed</Chip>
                          : stat.counts.total > 0 ? <Chip tone="moss">On track</Chip>
                            : <Chip>No chores yet</Chip>}
                    </span>
                  )}
                </div>
              )
            })}
          </div>
        </Panel>
      )}
    </div>
  )
}

/** A row on the Today card, with Mark done for your own chores. */
function TodayRow({
  entry,
  next,
  person,
  busy,
  now,
  complete,
}: {
  entry: ReturnType<typeof buildAgenda>[number]
  next: boolean
  person?: Member
  busy: string | null
  now: number
  complete: (occurrenceId: string) => Promise<unknown>
}) {
  const { data } = useAppData()
  const occurrence = entry.occurrence
  const finish = useFinish(async () => {
    if (occurrence) await complete(occurrence.id)
  })
  let action
  if (occurrence && entry.mine && occurrence.status === 'assigned') {
    const availability = taskCompletionAvailability(
      occurrence.scheduledDate, occurrence.dueAt, data.household.timezone, new Date(now), graceMinutesOf(data.household),
    )
    const available = availability === 'available'
    action = (
      <button
        type="button"
        className="sl-btn sl-btn-act-soft sl-btn-sm"
        disabled={!available || busy === `complete:${occurrence.id}` || finish.leaving}
        data-working={finish.drawing || undefined}
        title={available ? undefined
          : availability === 'expired' ? 'The time to finish this chore has passed'
            : 'You can mark this done on its scheduled day'}
        aria-label={`Mark done: ${entry.title}`}
        onClick={finish.start}
      >
        <DrawnCheck size={15} /> Done
      </button>
    )
  }
  return <AgendaRow entry={entry} person={person} next={next} action={action} leaving={finish.leaving} />
}
