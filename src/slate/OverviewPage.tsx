import { useMemo, useState } from 'react'
import { CalendarPlus, Check } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { EmailRecovery } from '../components/EmailRecovery'
import { absenceOf, awayDay } from '../lib/away'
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
import { formatMoney, taskCompletionAvailability } from '../lib/utils'
import { useAppData } from '../state/AppDataContext'
import type { Member } from '../types'
import { AgendaRow } from './AgendaRow'
import { AttentionList } from './Attention'
import { DrivewayMini, SegmentBar, WeekStrip } from './charts'
import { DrawnCheck } from './finish'
import { area, columnsLayout } from './layout'
import { buildLede } from './lede'
import { balanceTone, standing } from './tone'
import { Bar, Chip, Empty, Face, Faces, Meta, Panel, Segmented, Widget } from './ui'
import { useFinish } from './useFinish'
import { useHouse } from './useHouse'
import { clock, counterpartLine, dayNote, dayTitle, firstName, isPast, shortDate, signedMoney } from './words'

const shortMonthDay = new Intl.DateTimeFormat('en-CA', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const percent = (value: number | null) => (value === null ? 'No record' : `${Math.round(value * 100)}%`)

/** "today", "tomorrow" or "on Saturday", to follow "next". */
function dueWhen(dateKey: string, today: string) {
  const day = dayTitle(dateKey, today)
  return day === 'Today' || day === 'Tomorrow' ? day.toLowerCase() : `on ${day}`
}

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
  // The card is about this week, so its rate is too.
  const rate = onTimeRate(thisWeek)

  const stats = useMemo(() => memberStats(data, now, balances), [balances, data, now])
  const myBalance = balances.get(me.id) ?? 0
  const mySide = standing(myBalance)
  // The roommates on the other side of your balance. Nobody, when you are settled.
  const others = [...money]
    .filter(([memberId, row]) => memberId !== me.id && mySide !== 'settled'
      && standing(row.netCents) === (mySide === 'owed' ? 'owes' : 'owed'))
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
  // The balance has its own card beside the sentence, so the sentence leaves money out.
  const lede = buildLede({ name: firstName(me.displayName), hour, attention, balanceCents: null })

  // The small widgets sit two up. One alone takes the whole row.
  const smallWidgets = [hasDriveway && 'wayout', hasMoney && 'bill'].filter(Boolean) as string[]
  // On a desktop, what needs you stacks on the left beside the day on the right. On a
  // phone: the sentence, what needs you, money and the way out, the day, then the rest.
  const layout = columnsLayout({
    // One split for the whole page: the balance sits over the day, on the same gutter.
    top: [hasMoney ? [['lede', 7], ['balance', 5]] : ['lede']],
    left: [['left']],
    right: [['right']],
    split: 7,
    bottom: hasChores || hasMoney ? [['mates']] : [],
  })

  return (
    <div className="sl-grid sl-areas sl-overview sl-enter" style={layout}>
      <div className="sl-lede-wrap" style={area('lede')}>
        <p className="sl-lede">
          {lede.map((piece, index) => (typeof piece === 'string'
            ? <span key={index}>{piece}</span>
            : <b key={index} className={cn(piece.tone && `sl-tone-${piece.tone}`)} data-tone={piece.tone}>{piece.strong}</b>))}
        </p>
      </div>

      {hasMoney && (
        <Widget
          style={area('balance', 2)}
          to="/money"
          tone={balanceTone(myBalance)}
          size="display"
          eyebrow={mySide === 'owed' ? 'The house owes you' : mySide === 'owes' ? 'You owe the house' : 'All settled'}
          value={formatMoney(Math.abs(myBalance))}
          label={mySide === 'settled' ? 'Your money: you are settled up'
            : `Your money: ${mySide === 'owed' ? 'the house owes you' : 'you owe the house'} ${formatMoney(Math.abs(myBalance))}`}
          // When you owe or are owed but nobody is on the other side (they left), say nothing rather than "Nobody owes anybody".
          note={(mySide === 'settled' || others.length > 0) && (
            <span className="mt-1.5 flex items-center gap-2.5">
              <Faces members={others.map(other => other.member)} size={28} />
              <span>{counterpartLine(myBalance, others)}</span>
            </span>
          )}
        />
      )}

      <div className="sl-col" style={area('left')}>
      <Panel
        id="needs-you"
        className="scroll-mt-20"
        style={area('needs', 1)}
        flush
        title="Needs you"
        note={attention.length ? 'Most urgent first' : undefined}
        tools={actionCount > 0 ? <Chip tone="ember">{actionCount} to do</Chip> : undefined}
      >
        {/* Prompts a device-only account to add a recovery email. Renders nothing once that is done. */}
        <div className="sl-embed sl-embed-inline"><EmailRecovery reminder /></div>
        <div className="sl-rows pb-1.5">
          <AttentionList items={attention} />
        </div>
        {!attention.length && (
          <Empty icon={<Check size={22} strokeWidth={1.75} />} tone="moss" title="You’re all clear">
            Chores, votes and payments that need you show up here.
          </Empty>
        )}
      </Panel>

      {smallWidgets.length > 0 && (
        <div className="sl-widgets" style={area('widgets', 3)}>
          {hasDriveway && (
            <Widget
              className={cn(smallWidgets.length === 1 && 'sl-span-2')}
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
              className={cn(smallWidgets.length === 1 && 'sl-span-2')}
              to="/money#bills"
              // The eyebrow stays short enough for a phone's half-width card; the bill's name goes underneath.
              eyebrow={nextBill ? `Due ${nextBill.dateKey === today ? 'today' : shortDate(nextBill.dateKey)}` : 'Next bill'}
              value={!nextBill ? 'None' : billPeriod?.amountCents == null ? 'Pending' : formatMoney(billPeriod.amountCents)}
              note={!nextBill ? 'No bills due soon' : (
                <>
                  <span className="block">{bill?.name ?? 'Bill'}</span>
                  <span className="block text-(--sl-muted)">
                    {billPeriod?.amountCents == null ? 'Price not entered yet'
                      : collects ? 'You collect it' : `Your share ${formatMoney(nextBill.amountCents ?? 0)}`}
                  </span>
                </>
              )}
              label={nextBill && bill
                ? `Next bill: ${bill.name}, due ${shortDate(nextBill.dateKey)}, ${billPeriod?.amountCents == null ? 'price pending'
                  : `${formatMoney(billPeriod.amountCents)}, ${collects ? 'you collect it' : `your share ${formatMoney(nextBill.amountCents ?? 0)}`}`}`
                : 'Next bill: none due soon'}
            />
          )}
        </div>
      )}

      {hasChores && (
        <Panel
          style={area('chores', 5)}
          title="Chores this week"
          note={`${shortMonthDay.format(dateFromKey(week.start))} – ${shortMonthDay.format(dateFromKey(week.end))}`}
          tools={<Link className="sl-link" to="/chores">Open chores</Link>}
        >
          <SegmentBar counts={thisWeek} label="Chores this week" />
          <div className="mt-3.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <ul className="sl-legend" aria-hidden="true">
            <li><i className="sl-key" style={{ background: 'var(--sl-moss-fill)' }} /><b>{thisWeek.done}</b> done</li>
            {thisWeek.grace > 0 && <li><i className="sl-key" style={{ background: 'var(--sl-brass-fill)' }} /><b>{thisWeek.grace}</b> in grace</li>}
            <li><i className="sl-key" data-fill="outline" /><b>{thisWeek.open}</b> to do</li>
            <li><i className="sl-key" style={{ background: 'var(--sl-brick-fill)' }} /><b>{thisWeek.missed}</b> missed</li>
          </ul>
          {rate !== null && <span className="sl-meta"><b className="sl-num text-(--sl-ink)">{percent(rate)}</b> on time</span>}
          </div>
        </Panel>
      )}

      </div>

      <div className="sl-col" style={area('right')}>
      <Panel
        className="sl-today"
        style={area('today', 4)}
        flush
        title={dayTitle(selected, today)}
        note={dayNote(selected, today)}
        tools={(
          <>
            {selected !== today && (
              <button type="button" className="sl-link" onClick={() => setSelected(today)}>Back to today</button>
            )}
            <Segmented
              label="Whose plans to show"
              value={mineOnly ? 'mine' : 'house'}
              onChange={value => setMineOnly(value === 'mine')}
              options={[{ value: 'house', label: 'Everyone' }, { value: 'mine', label: 'Just mine' }]}
            />
          </>
        )}
      >
        <WeekStrip selected={selected} today={today} entries={scoped} onSelect={setSelected} />
        <div className="sl-rows sl-agenda border-t border-(--sl-line)">
          {dayEntries.map(entry => <TodayRow key={entry.id} entry={entry} next={entry.id === nextId} past={isPast(entry, now)} busy={busy} now={now} complete={completeOccurrence} person={memberById(entry.memberId)} />)}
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
            <div className="sl-rows sl-agenda pb-1.5">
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

      </div>

      {(hasChores || hasMoney) && (
        <Panel
          style={area('mates', 6)}
          flush
          title="Roommates"
          note={hasChores && hasMoney ? 'Chores over the last 30 days, and who owes what' : hasChores ? 'Chores over the last 30 days' : 'Who owes what'}
        >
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
              {hasChores && <span className="justify-self-end">Standing</span>}
            </div>
            {stats.map(stat => {
              const decided = stat.counts.done + stat.counts.missed
              const balance = stat.balanceCents
              const absence = hasChores ? absenceOf(stat.member, today) : null
              const away = absence === 'away'
              const sub = [
                stat.member.id === me.id ? 'You' : undefined,
                away ? `Away until ${awayDay(stat.member.backOn!)}`
                  : absence === 'planned' ? `Away from ${awayDay(stat.member.awayFrom!)}` : undefined,
                hasChores ? (decided ? `${stat.counts.done} of ${decided} on time`
                  : stat.next ? `Next ${dueWhen(stat.next.scheduledDate, today)}`
                    : away ? undefined : 'No chores yet') : undefined,
                hasChores && stat.openReviews > 0 ? `${stat.openReviews} under review` : undefined,
              ].filter((part): part is string => Boolean(part))
              return (
                <div className="sl-mates-row" key={stat.member.id}>
                  <Face member={stat.member} size={36} />
                  <span className="min-w-0">
                    <span className="sl-cell-main">{stat.member.displayName}</span>
                    {sub.length > 0 && <span className="sl-cell-sub"><Meta parts={sub} /></span>}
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
                          <span className="sl-cell-sub">{dayTitle(stat.next.scheduledDate, today)}, {clock(stat.next.dueAt)}</span>
                        </>
                      ) : <span className="sl-meta">Nothing assigned</span>}
                    </span>
                  )}
                  {hasMoney && (
                    <span className="sl-row-figure">
                      <span className={cn('sl-num text-(length:--sl-fs-row) font-[600]', balance < 0 ? 'text-(--sl-brick)' : balance > 0 ? 'text-(--sl-moss)' : 'text-(--sl-muted)')}>
                        {balance === 0 ? '$0.00' : signedMoney(balance)}
                      </span>
                      <span className="sl-cell-sub mt-0!">{balance < 0 ? 'owes' : balance > 0 ? 'is owed' : 'settled'}</span>
                    </span>
                  )}
                  {hasChores && (
                    <span className="sl-desktop-only">
                      {away ? <Chip tone="steel">Away</Chip>
                        : stat.openReviews > 0 ? <Chip tone="brass">{stat.openReviews} under review</Chip>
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
  past,
  person,
  busy,
  now,
  complete,
}: {
  entry: ReturnType<typeof buildAgenda>[number]
  next: boolean
  past: boolean
  person?: Member
  busy: string | null
  now: number
  complete: (occurrenceId: string) => Promise<unknown>
}) {
  const { data } = useAppData()
  const occurrence = entry.occurrence
  const finish = useFinish(`complete:${occurrence?.id ?? entry.id}`, async () => {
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
        disabled={!available || busy === `complete:${occurrence.id}` || finish.busy}
        data-working={finish.drawing || undefined}
        title={available ? undefined
          : availability === 'expired' ? 'The time to finish this chore has passed'
            : 'You can mark this done on its scheduled day'}
        aria-label={`Mark done: ${entry.title}`}
        onClick={finish.start}
      >
        <DrawnCheck size={15} /> Mark done
      </button>
    )
  }
  // With Mark done there, the face would only say "you" again.
  return <AgendaRow entry={entry} person={action ? undefined : person} next={next} past={past} action={action} leaving={finish.leaving} />
}
