import { type CSSProperties, useMemo, useRef, useState } from 'react'
import { Ellipsis, ListChecks, Luggage, Pause, Pencil, Play, Plus, Trash2, UserPlus } from 'lucide-react'
import { AwayNotice } from '../components/AwayNotice'
import { InfractionsPanel } from '../components/InfractionsPanel'
import { UpForGrabs } from '../components/UpForGrabs'
import { absenceOf, awayMembers, swapNote } from '../lib/away'
import {
  addDateKeyDays,
  choresUpForGrabs,
  formatGracePeriod,
  graceEndsAt,
  graceMinutesOf,
  isInGracePeriod,
} from '../lib/chores'
import { cn } from '../lib/cn'
import { choreCounts, completionGrid, onTimeRate, todayKey, weekRange } from '../lib/insights'
import { taskCompletionAvailability } from '../lib/utils'
import { useAppData } from '../state/AppDataContext'
import type { TaskOccurrence } from '../types'
import { AskDialog } from './AskDialog'
import { WeekGrid } from './charts'
import { DrawnCheck } from './finish'
import { area, columnsLayout } from './layout'
import { scrollMotion } from './motion'
import { Chip, Empty, Face, Meta, Panel, Popover, Segmented } from './ui'
import { useFinish } from './useFinish'
import { useHouse } from './useHouse'
import { clock, dayTitle, shortDate } from './words'

const PAGE_SIZE = 6

function dueTimeLabel(time: string) {
  const [hour = 0, minute = 0] = time.split(':').map(Number)
  return `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${hour >= 12 ? 'PM' : 'AM'}`
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)

/** The slate layout for Chores. The dialogs and their state stay with ChoresPage. */
export function ChoresView({
  now,
  upcoming,
  onNewTask,
  onEditTask,
  onAssignTask,
  onGoAway,
  onDispute,
}: {
  now: number
  /** The next open occurrence of each chore, soonest first. */
  upcoming: TaskOccurrence[]
  onNewTask: () => void
  onEditTask: (taskId: string) => void
  onAssignTask: (taskId: string) => void
  /** Opens the dates, to go away or to change them. */
  onGoAway: () => void
  onDispute: (infractionId: string) => void
}) {
  const { data, busy, updateTask, deleteTask } = useAppData()
  const { me, isOwner } = useHouse()
  // The page's own clock drives everything here, so the day and the countdowns turn over together.
  const today = todayKey(data, now)
  const [scope, setScope] = useState<'house' | 'mine'>('house')
  const [showAll, setShowAll] = useState(false)
  const [deleting, setDeleting] = useState<string | null>(null)
  const comingUp = useRef<HTMLElement>(null)
  const graceMinutes = graceMinutesOf(data.household)
  const memberById = (id?: string) => data.members.find(member => member.id === id)
  const availabilityOf = (occurrence: TaskOccurrence) => taskCompletionAvailability(
    occurrence.scheduledDate, occurrence.dueAt, data.household.timezone, new Date(now), graceMinutes,
  )

  // Your turn: the soonest of yours that is due today, in its grace period, or open now,
  // and that can still be done. One whose time has passed stays in the list, not the card.
  const mine = upcoming.filter(occurrence => occurrence.assigneeId === me.id)
  const turns = mine.filter(occurrence => availabilityOf(occurrence) !== 'expired' && (
    occurrence.scheduledDate === today
    || isInGracePeriod(occurrence, graceMinutes, now)
    || availabilityOf(occurrence) === 'available'))
  const turn = turns.find(occurrence => availabilityOf(occurrence) === 'available') ?? turns[0]

  // Your turn has its own card above, so the list is everything after it.
  const rows = (scope === 'mine' ? mine : upcoming).filter(occurrence => occurrence.id !== turn?.id)
  const visible = showAll ? rows : rows.slice(0, PAGE_SIZE)

  const week = weekRange(today)
  // The on-time figure covers the days the grid shows: this week on a phone, two weeks on anything wider.
  const whose = scope === 'mine' ? me.id : undefined
  const weekRate = onTimeRate(choreCounts(data, week.start, week.end, now, whose))
  const fortnightRate = onTimeRate(choreCounts(data, addDateKeyDays(week.start, -7), week.end, now, whose))
  const activeRoutines = data.tasks.filter(task => task.active).length
  // Keyed on the day, not the clock, so it is not rebuilt every second.
  const grid = useMemo(() => completionGrid(data, today, 20, 7), [data, today])
  const gridRows = scope === 'mine' ? grid.rows.filter(row => row.member.id === me.id) : grid.rows
  const weeks = [-7, 0].map(offset => Array.from({ length: 7 }, (_, index) => addDateKeyDays(week.start, offset + index)))
  const grabs = choresUpForGrabs(data, now, me.id).length

  const deletingTask = data.tasks.find(task => task.id === deleting)

  // On a desktop your turn, what is coming up and up for grabs stack on the left; who did
  // what and the routines take the wide column; reviews run the full width under them.
  // On a phone: your turn, coming up, up for grabs, the history, reviews, then routines.
  const layout = columnsLayout({ left: [['left']], right: [['right']], bottom: [['infractions']], split: 5 })

  const routines = (
          <Panel
            style={area('routines', 6)}
            flush
            title="Routines"
            note={activeRoutines > 0 ? `${activeRoutines} active · the chores this house repeats` : 'The chores this house repeats'}
            tools={(
              <button type="button" className="sl-btn sl-btn-secondary sl-btn-sm" onClick={onNewTask}>
                <Plus size={15} strokeWidth={2} /> New chore
              </button>
            )}
          >
            <div className="sl-rows pb-1.5">
              {data.tasks.map(task => {
                const next = memberById(task.nextMemberId)
                return (
                  <div key={task.id} className="routine-row sl-row grid-cols-[minmax(0,1fr)_auto_auto]">
                    <div className={cn('min-w-0', !task.active && 'opacity-60')}>
                      <span className="sl-cell-main">
                        {task.title}
                        {!task.active && <Chip className="ml-2 align-middle">Paused</Chip>}
                      </span>
                      <span className="sl-cell-sub">
                        <Meta parts={[task.area, lowerFirst(task.recurrenceLabel), dueTimeLabel(task.dueTime)]} />
                      </span>
                    </div>
                    {next ? (
                      // Who the rotation goes to next, which is not always who has the chore now.
                      // On a phone "Next" sits over the face, so the chore's details keep their width.
                      <span className={cn('flex items-center gap-2 max-sm:flex-col max-sm:gap-0.5', !task.active && 'opacity-60')}>
                        <span className="sl-meta max-sm:text-(length:--sl-fs-micro) max-sm:leading-none">Next</span>
                        <Face member={next.id === me.id ? { ...next, displayName: 'You' } : next} size={28} />
                        <span className="sl-desktop-only sl-meta" aria-hidden="true">{next.id === me.id ? 'You' : next.displayName}</span>
                      </span>
                    ) : <span className="sl-meta">By hand</span>}
                    <Popover
                      trigger={({ open, toggle }) => (
                        <button type="button" className="sl-icon-btn" aria-expanded={open} aria-haspopup="menu" aria-label={`Actions for ${task.title}`} onClick={toggle}>
                          <Ellipsis size={19} strokeWidth={1.75} />
                        </button>
                      )}
                    >
                      {close => (
                        <div role="menu" aria-label={`Actions for ${task.title}`}>
                          {task.assignmentMode === 'manual' && (
                            <button type="button" role="menuitem" className="sl-pop-item" onClick={() => { close(); onAssignTask(task.id) }}>
                              <UserPlus size={17} strokeWidth={1.75} /> Assign
                            </button>
                          )}
                          {isOwner && (
                            <button type="button" role="menuitem" className="sl-pop-item" onClick={() => { close(); void updateTask(task.id, { active: !task.active }).catch(() => {}) }}>
                              {task.active ? <Pause size={17} strokeWidth={1.75} /> : <Play size={17} strokeWidth={1.75} />} {task.active ? 'Pause' : 'Resume'}
                            </button>
                          )}
                          {isOwner && (
                            <button type="button" role="menuitem" className="sl-pop-item" onClick={() => { close(); onEditTask(task.id) }}>
                              <Pencil size={17} strokeWidth={1.75} /> Edit
                            </button>
                          )}
                          <button
                            type="button"
                            role="menuitem"
                            className="sl-pop-item"
                            data-danger
                            disabled={busy === `task:delete:${task.id}`}
                            onClick={() => {
                              close()
                              setDeleting(task.id)
                            }}
                          >
                            <Trash2 size={17} strokeWidth={1.75} /> Delete
                          </button>
                        </div>
                      )}
                    </Popover>
                  </div>
                )
              })}
            </div>
            {!data.tasks.length && (
              <Empty icon={<ListChecks size={22} strokeWidth={1.75} />} title="No routines yet">
                Use New chore above, and the house takes turns from there.
              </Empty>
            )}
          </Panel>
  )

  return (
    <>
      {deletingTask && (
        <AskDialog
          title={`Delete ${deletingTask.title}?`}
          description="Upcoming turns and their reminders are removed. Finished chores and penalties stay in the history."
          confirmLabel="Delete chore"
          danger
          onConfirm={() => deleteTask(deletingTask.id)}
          onClose={() => setDeleting(null)}
        />
      )}

      <div className="sl-toolbar">
        <Segmented
          label="Whose chores to show"
          value={scope}
          onChange={value => { setScope(value); setShowAll(false) }}
          options={[{ value: 'house', label: 'Whole house' }, { value: 'mine', label: 'Just mine' }]}
        />
        {!absenceOf(me, today) && (
          <button type="button" id="going-away" className="sl-btn sl-btn-secondary sl-btn-sm" onClick={onGoAway}>
            <Luggage size={15} strokeWidth={1.75} /> Going away
          </button>
        )}
      </div>

      {awayMembers(data.members, today, me.id).length > 0 && (
        <Panel className="sl-embed mb-(--sl-gap)">
          <AwayNotice now={now} onChangeDates={onGoAway} />
        </Panel>
      )}

      <div className="sl-grid sl-areas sl-enter" style={layout}>
        <div className="sl-col" style={area('left')}>
        {turn && (
          <YourTurn
            // A different chore is a new card: the check animation and its state start over.
            key={turn.id}
            style={area('turn', 1)}
            occurrence={turn}
            more={turns.length - 1}
            now={now}
            onShowMore={() => {
              comingUp.current?.scrollIntoView({ behavior: scrollMotion(), block: 'start' })
              const heading = comingUp.current?.querySelector<HTMLElement>('h2')
              if (heading) {
                heading.tabIndex = -1
                heading.focus({ preventScroll: true })
              }
            }}
          />
        )}

        <Panel
          ref={comingUp}
          id="coming-up"
          className="scroll-mt-20"
          style={area('coming', 2)}
          flush
          title="Coming up"
          note={graceMinutes > 0 ? `Missed only after ${formatGracePeriod(graceMinutes)} of grace` : 'Missed as soon as it is due'}
        >
          <div className="sl-rows pb-1.5">
            {visible.map(occurrence => (
              <ComingUpRow
                key={occurrence.id}
                occurrence={occurrence}
                today={today}
                now={now}
                isTurn={occurrence.id === turn?.id}
                mine={occurrence.assigneeId === me.id}
                busy={busy === `complete:${occurrence.id}`}
              />
            ))}
          </div>
          {!rows.length && (
            <Empty icon={<ListChecks size={22} strokeWidth={1.75} />} title={scope === 'mine' ? 'Nothing is assigned to you' : 'No chores are scheduled'}>
              {data.tasks.length ? 'Upcoming turns appear here as they are assigned.' : 'Create a chore and the house takes turns from there.'}
            </Empty>
          )}
          {rows.length > PAGE_SIZE && (
            <div className="border-t border-(--sl-line) px-(--sl-pad) py-3">
              <button type="button" className="sl-link" aria-expanded={showAll} onClick={() => setShowAll(shown => !shown)}>
                {showAll ? 'Show fewer' : `Show all ${rows.length}`}
              </button>
            </div>
          )}
        </Panel>

        {grabs > 0 && (
          <Panel className="sl-embed" style={area('grabs', 3)}>
            <UpForGrabs now={now} />
          </Panel>
        )}

        </div>

        <div className="sl-col" style={area('right')}>
        <Panel
          style={area('history', 4)}
          title="Who did what"
          note={<><span className="min-[600px]:hidden">This week, day by day</span><span className="max-[600px]:hidden">The last two weeks, day by day</span></>}
          tools={(
            <>
              {weekRate !== null && <span className="sl-meta min-[600px]:hidden">{Math.round(weekRate * 100)}% on time</span>}
              {fortnightRate !== null && <span className="sl-meta max-[600px]:hidden">{Math.round(fortnightRate * 100)}% on time</span>}
            </>
          )}
        >
          <WeekGrid
            weeks={weeks}
            rows={gridRows}
            today={today}
            nameOf={member => (member.id === me.id ? 'You' : member.displayName)}
            renderLabel={member => (
              <>
                <Face member={member} size={24} />
                <span className="sl-truncate">{member.id === me.id ? 'You' : member.displayName}</span>
              </>
            )}
          />
          <ul className="sl-legend mt-4" aria-hidden="true">
            <li><i className="sl-key" style={{ background: 'var(--sl-moss-fill)' }} />Done</li>
            <li><i className="sl-key" data-fill="outline" />To do</li>
            <li><i className="sl-key" style={{ background: 'var(--sl-brick-fill)' }} />Missed</li>
          </ul>
        </Panel>

          {routines}
        </div>

        <Panel className="sl-embed sl-infractions" style={area('infractions', 5)}>
          <InfractionsPanel now={now} onDispute={onDispute} />
        </Panel>

      </div>
    </>
  )
}

/** Your next chore, as the page's one big target. */
function YourTurn({
  style,
  occurrence,
  more,
  now,
  onShowMore,
}: {
  style?: CSSProperties
  occurrence: TaskOccurrence
  more: number
  now: number
  onShowMore: () => void
}) {
  const { data, busy, completeOccurrence } = useAppData()
  const graceMinutes = graceMinutesOf(data.household)
  const today = todayKey(data, now)
  const swap = swapNote(occurrence, data.members, occurrence.assigneeId)
  const task = data.tasks.find(item => item.id === occurrence.taskId)
  const inGrace = isInGracePeriod(occurrence, graceMinutes, now)
  const availability = taskCompletionAvailability(
    occurrence.scheduledDate, occurrence.dueAt, data.household.timezone, new Date(now), graceMinutes,
  )
  const finish = useFinish(`complete:${occurrence.id}`, () => completeOccurrence(occurrence.id))
  const dueHour = new Date(occurrence.dueAt).getHours()
  const when = occurrence.scheduledDate === today ? (dueHour >= 17 ? 'due tonight' : 'due today') : `due ${shortDate(occurrence.scheduledDate)}`
  const meta = [
    swap,
    occurrence.area,
    task ? lowerFirst(task.recurrenceLabel) : undefined,
    graceMinutes > 0
      ? `${formatGracePeriod(graceMinutes)} of grace after ${clock(occurrence.dueAt)}`
      : `due ${clock(occurrence.dueAt)}`,
  ].filter(Boolean).join(' · ')

  return (
    <Panel
      style={style}
      tone="ember"
      aria-label={`Your turn: ${occurrence.taskTitle}`}
    >
      <p className={cn('sl-eyebrow', inGrace ? 'text-(--sl-brass)' : 'text-(--sl-ember-text)')}>
        {inGrace ? `In grace · until ${clock(graceEndsAt(occurrence.dueAt, graceMinutes).toISOString())}` : `Your turn · ${when}`}
      </p>
      <h2 className="sl-hero-title mt-2.5">{occurrence.taskTitle}</h2>
      <p className="mt-2 text-(length:--sl-fs-meta) text-(--sl-ink-2)">{meta}</p>
      <button
        type="button"
        className="sl-btn sl-btn-act sl-btn-lg mt-5"
        disabled={availability !== 'available' || busy === `complete:${occurrence.id}` || finish.busy}
        data-working={finish.drawing || undefined}
        aria-label={`Mark done: ${occurrence.taskTitle}`}
        onClick={finish.start}
      >
        <DrawnCheck size={19} /> Mark done
      </button>
      {availability !== 'available' && (
        <p className="mt-2.5 text-center text-(length:--sl-fs-meta) text-(--sl-ink-2)">
          {availability === 'expired' ? 'The time to finish this has passed' : 'You can mark this done on its scheduled day'}
        </p>
      )}
      {more > 0 && (
        <p className="mt-3 text-center">
          <button type="button" className="sl-link" onClick={onShowMore}>
            and {more} more below
          </button>
        </p>
      )}
    </Panel>
  )
}

function ComingUpRow({
  occurrence,
  today,
  now,
  isTurn,
  mine,
  busy,
}: {
  occurrence: TaskOccurrence
  today: string
  now: number
  isTurn: boolean
  mine: boolean
  busy: boolean
}) {
  const { data, completeOccurrence } = useAppData()
  const graceMinutes = graceMinutesOf(data.household)
  const member = data.members.find(item => item.id === occurrence.assigneeId)
  const availability = taskCompletionAvailability(
    occurrence.scheduledDate, occurrence.dueAt, data.household.timezone, new Date(now), graceMinutes,
  )
  const inGrace = isInGracePeriod(occurrence, graceMinutes, now)
  const finish = useFinish(`complete:${occurrence.id}`, () => completeOccurrence(occurrence.id))
  const day = dayTitle(occurrence.scheduledDate, today)
  const dayLabel = day === 'Today' || day === 'Tomorrow' ? day : shortDate(occurrence.scheduledDate)

  return (
    <div className={cn('occurrence-card sl-row grid-cols-[4.25rem_minmax(0,1fr)_auto]', finish.leaving && 'opacity-40 transition-opacity')}>
      <span className="min-w-0">
        {inGrace ? (
          <>
            <span className="sl-num block text-(length:--sl-fs-meta) font-[620] text-(--sl-brass)">By {clock(graceEndsAt(occurrence.dueAt, graceMinutes).toISOString())}</span>
            <span className="sl-num sl-micro mt-0.5 block">was due {clock(occurrence.dueAt)}</span>
          </>
        ) : (
          <>
            <span className="block text-(length:--sl-fs-meta) font-[600] text-(--sl-ink)">{dayLabel}</span>
            <span className="sl-num sl-micro mt-0.5 block">{clock(occurrence.dueAt)}</span>
          </>
        )}
      </span>
      <span className="min-w-0">
        <span className="sl-cell-main">{occurrence.taskTitle}</span>
        {/* Whose turn sits beside the name, not across the row. */}
        <span className="sl-cell-sub flex items-center gap-1.5">
          {member && <Face member={member} size={18} />}
          <span className="min-w-0"><Meta parts={[mine ? 'You' : member?.displayName ?? 'A roommate', swapNote(occurrence, data.members, data.household.currentMemberId), occurrence.area]} /></span>
        </span>
      </span>
      <span className="sl-row-end">
        {inGrace && !mine && <Chip tone="brass">Grace period</Chip>}
        {isTurn ? <Chip tone="ember">Your turn</Chip>
          : mine && availability === 'available' ? (
            <button
              type="button"
              className="sl-btn sl-btn-act-soft sl-btn-sm"
              disabled={busy || finish.busy}
              data-working={finish.drawing || undefined}
              aria-label={`Mark done: ${occurrence.taskTitle}`}
              onClick={finish.start}
            >
              <DrawnCheck size={15} /> Mark done
            </button>
          ) : mine ? <Chip>{availability === 'expired' ? 'Expired' : 'Not yet'}</Chip> : null}
      </span>
    </div>
  )
}
