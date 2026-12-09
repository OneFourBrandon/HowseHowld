import { type CSSProperties, useMemo, useState } from 'react'
import { CalendarPlus, CarFront, Check, ChevronDown, ChevronLeft, ChevronRight, FileUp, Pencil, Plus } from 'lucide-react'
import { SharedCourseSchedule } from '../components/SharedCourseSchedule'
import { Button, Modal } from '../components/ui'
import { addDateKeyDays, graceMinutesOf } from '../lib/chores'
import { cn } from '../lib/cn'
import {
  type AgendaEntry,
  type AgendaKind,
  buildAgenda,
  dateFromKey,
  shiftMonth,
} from '../lib/insights'
import { taskCompletionAvailability, toIso } from '../lib/utils'
import { useAppData } from '../state/AppDataContext'
import type { Course } from '../types'
import { AgendaRow } from './AgendaRow'
import { DayDots } from './charts'
import { dayMarks } from './marks'
import { kindLabel, kindTone } from './kinds'
import { area, columnsLayout } from './layout'
import { toneClass } from './tone'
import { Empty, Face, Meta, Panel } from './ui'
import { useMedia } from './hooks'
import { useHouse } from './useHouse'
import { clock, dayNote, dayTitle, isPast } from './words'

const monthTitle = new Intl.DateTimeFormat('en-CA', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const weekDay = new Intl.DateTimeFormat('en-CA', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const longDay = new Intl.DateTimeFormat('en-CA', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const MAX_LABELS = 2

/** What can be shown on the calendar, grouped the way people think about it. */
type Layer = 'event' | 'class' | 'chore' | 'bill' | 'exit'
const layerOf: Record<AgendaKind, Layer> = {
  event: 'event', class: 'class', exam: 'class', chore: 'chore', bill: 'bill', exit: 'exit',
}
const layerLabel: Record<Layer, string> = {
  event: 'Events', class: 'Classes', chore: 'Chores', bill: 'Bills', exit: 'Driveway',
}

/** The slate layout for Calendar: every kind of day in one month, by layer. */
export function CalendarView({ onAddEvent, onImport }: { onAddEvent: () => void; onImport: () => void }) {
  const { data, busy, completeOccurrence, updateScheduleItemKind, addDeparture, updateCourse } = useAppData()
  const { now, today, me } = useHouse()
  const features = data.household.enabledFeatures
  const available = useMemo(() => ([
    features.includes('calendar') && 'event',
    // Imported classes and exams are calendar events too, so either feature shows them.
    (features.includes('calendar') || features.includes('courses')) && 'class',
    features.includes('chores') && 'chore',
    features.includes('money') && 'bill',
    features.includes('driveway') && 'exit',
  ].filter(Boolean) as Layer[]), [features])
  const [hidden, setHidden] = useState<Set<Layer>>(() => new Set())
  const [selected, setSelected] = useState(today)
  const [month, setMonth] = useState(today.slice(0, 7))
  const [editing, setEditing] = useState<Course | null>(null)
  // A phone opens on the picked day's week, so the day's plans are on the first screen.
  const phone = useMedia('(max-width: 639px)')
  const [wholeMonth, setWholeMonth] = useState(false)
  const weekOnly = phone && !wholeMonth
  const graceMinutes = graceMinutesOf(data.household)
  const memberById = (id?: string) => data.members.find(member => member.id === id)
  const myVehicle = data.vehicles.find(vehicle => vehicle.ownerMemberId === me.id)

  const agenda = useMemo(
    () => buildAgenda(data, now).filter(entry => available.includes(layerOf[entry.kind]) && !hidden.has(layerOf[entry.kind])),
    [available, data, hidden, now],
  )
  const byDay = useMemo(() => {
    const map = new Map<string, AgendaEntry[]>()
    for (const entry of agenda) {
      const list = map.get(entry.dateKey)
      if (list) list.push(entry)
      else map.set(entry.dateKey, [entry])
    }
    return map
  }, [agenda])

  const cells = useMemo(() => {
    const first = `${month}-01`
    const offset = (dateFromKey(first).getUTCDay() + 6) % 7
    return Array.from({ length: 42 }, (_, index) => addDateKeyDays(first, index - offset))
  }, [month])
  // Drop a trailing week that belongs entirely to the next month.
  const monthCells = cells[35].slice(0, 7) === month ? cells : cells.slice(0, 35)
  // The week is always the picked day's, whatever month the grid was last left on.
  const weekStart = addDateKeyDays(selected, -((dateFromKey(selected).getUTCDay() + 6) % 7))
  const visibleCells = weekOnly ? Array.from({ length: 7 }, (_, index) => addDateKeyDays(weekStart, index)) : monthCells
  const shownMonth = weekOnly ? selected.slice(0, 7) : month
  const step = (by: number) => (weekOnly ? choose(addDateKeyDays(selected, by * 7)) : setMonth(shiftMonth(month, by)))

  const choose = (dateKey: string) => {
    setSelected(dateKey)
    setMonth(dateKey.slice(0, 7))
  }
  const dayEntries = byDay.get(selected) ?? []
  // As on the overview, the next thing still to happen today has its time set in weight.
  const nextId = selected === today
    ? dayEntries.find(entry => !entry.allDay && entry.state !== 'done' && entry.state !== 'missed' && entry.sortAt >= now)?.id
    : undefined
  const hasCourses = features.includes('courses')
  // On a desktop the day and the imported calendars stack beside the month; the
  // shared timetable runs the full width under them.
  const layout = columnsLayout({
    left: [['month']],
    right: [['side']],
    bottom: hasCourses ? [['schedule']] : [],
    split: 8,
  })

  return (
    <>
      {editing && (
        <CourseDialog
          course={editing}
          onClose={() => setEditing(null)}
          onSave={(name, color) => updateCourse(editing.id, name, color)}
        />
      )}

      <div className="sl-grid sl-areas sl-cal sl-enter" style={layout}>
        <Panel
          style={area('month')}
          flush
          // In week view the title names the week the arrows step through.
          title={weekOnly
            ? `${weekDay.format(dateFromKey(visibleCells[0]))} – ${weekDay.format(dateFromKey(visibleCells[6]))}`
            : monthTitle.format(dateFromKey(`${month}-01`))}
          note={(
            <span className="sl-mark-key">
              <span><i data-fill="solid" aria-hidden="true" />Done</span>
              <span><i data-fill="hollow" aria-hidden="true" />To come</span>
              <span><i data-fill="missed" aria-hidden="true" />Missed</span>
            </span>
          )}
          tools={(
            <>
              {(selected !== today || month !== today.slice(0, 7)) && (
                <button type="button" className="sl-link mr-1" onClick={() => choose(today)}>Today</button>
              )}
              {features.includes('calendar') && (
                <button type="button" className="sl-btn sl-btn-secondary sl-btn-sm mr-1 max-sm:hidden" onClick={onAddEvent}>
                  <Plus size={15} strokeWidth={2} /> Add event
                </button>
              )}
              <button type="button" className="sl-icon-btn sl-icon-btn-filled" onClick={() => step(-1)} aria-label={weekOnly ? 'Previous week' : 'Previous month'}>
                <ChevronLeft size={19} strokeWidth={1.75} />
              </button>
              <button type="button" className="sl-icon-btn sl-icon-btn-filled" onClick={() => step(1)} aria-label={weekOnly ? 'Next week' : 'Next month'}>
                <ChevronRight size={19} strokeWidth={1.75} />
              </button>
            </>
          )}
        >
          <div className="sl-layers" role="group" aria-label="Show on the calendar">
            {available.map(layer => {
              const shown = !hidden.has(layer)
              const tone = kindTone[layer === 'class' ? 'class' : layer]
              return (
                <button
                  type="button"
                  key={layer}
                  className={cn('sl-layer', toneClass(tone))}
                  aria-pressed={shown}
                  onClick={() => setHidden(current => {
                    const next = new Set(current)
                    if (shown) next.add(layer)
                    else next.delete(layer)
                    return next
                  })}
                >
                  <i className="sl-dot" aria-hidden="true" />
                  {layerLabel[layer]}
                </button>
              )
            })}
          </div>
          <div className="sl-month-head" aria-hidden="true">
            {WEEKDAYS.map(day => <span key={day}>{day}</span>)}
          </div>
          <div className="sl-month" data-week={weekOnly || undefined} role="group" aria-label={monthTitle.format(dateFromKey(`${shownMonth}-01`))}>
            {visibleCells.map(dateKey => {
              const entries = byDay.get(dateKey) ?? []
              const date = dateFromKey(dateKey)
              const summary = entries.length
                ? [...new Set(entries.map(entry => entry.kind))]
                    .map(kind => {
                      const count = entries.filter(entry => entry.kind === kind).length
                      return `${count} ${kindLabel[kind][count === 1 ? 0 : 1]}`
                    }).join(', ')
                : 'nothing scheduled'
              return (
                <button
                  type="button"
                  key={dateKey}
                  className="sl-month-day"
                  data-outside={dateKey.slice(0, 7) !== shownMonth || undefined}
                  data-today={dateKey === today || undefined}
                  aria-pressed={selected === dateKey}
                  aria-label={`${longDay.format(date)}, ${summary}`}
                  onClick={() => choose(dateKey)}
                >
                  <span className="sl-month-date">{date.getUTCDate()}</span>
                  <DayDots marks={dayMarks(entries)} />
                  {entries.length > 0 && (
                    <span className="sl-month-labels" aria-hidden="true">
                      {entries.slice(0, MAX_LABELS).map(entry => (
                        <span
                          key={entry.id}
                          className={cn('sl-month-label', toneClass(entry.state === 'missed' ? 'brick' : kindTone[entry.kind]))}
                          data-fill={entry.state === 'missed' ? 'missed' : entry.state === 'done' ? 'solid' : 'hollow'}
                        >
                          <span>{entry.title}</span>
                        </span>
                      ))}
                      {entries.length > MAX_LABELS && <span className="sl-month-more">+{entries.length - MAX_LABELS}</span>}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
          {phone && (
            <button type="button" className="sl-month-toggle" aria-expanded={wholeMonth} onClick={() => {
              // Back to one week: if another month was opened, its first day becomes the pick.
              if (wholeMonth && month !== selected.slice(0, 7)) choose(`${month}-01`)
              setWholeMonth(shown => !shown)
            }}>
              {wholeMonth ? 'Show this week' : 'Show the whole month'}
              <ChevronDown size={16} strokeWidth={1.75} className={cn('transition-transform', wholeMonth && 'rotate-180')} aria-hidden="true" />
            </button>
          )}
        </Panel>

        <div className="sl-col" style={area('side')}>
        <Panel
          flush
          title={dayTitle(selected, today)}
          note={dayNote(selected, today)}
          // With the week shown above, a tap on a day picks it; a second pair of arrows would compete.
          tools={weekOnly ? undefined : (
            <>
              <button type="button" className="sl-icon-btn sl-icon-btn-filled" aria-label="Previous day" onClick={() => choose(addDateKeyDays(selected, -1))}>
                <ChevronLeft size={19} strokeWidth={1.75} />
              </button>
              <button type="button" className="sl-icon-btn sl-icon-btn-filled" aria-label="Next day" onClick={() => choose(addDateKeyDays(selected, 1))}>
                <ChevronRight size={19} strokeWidth={1.75} />
              </button>
            </>
          )}
        >
          <div className="sl-rows sl-agenda pb-1.5">
            {dayEntries.map(entry => {
              const event = entry.event
              const occurrence = entry.occurrence
              const mineToClassify = event?.imported && event.scheduleItemId && event.creatorId === me.id
              const canComplete = occurrence && entry.mine && occurrence.status === 'assigned'
              const availableNow = canComplete && taskCompletionAvailability(
                occurrence.scheduledDate, occurrence.dueAt, data.household.timezone, new Date(now), graceMinutes,
              ) === 'available'
              return (
                <AgendaRow
                  key={entry.id}
                  entry={entry}
                  next={entry.id === nextId}
                  past={selected === today && isPast(entry, now)}
                  // With Mark done there, the face would only say "you" again.
                  person={canComplete ? undefined : memberById(entry.memberId)}
                  timeNote={event && !event.allDay ? `to ${clock(event.endAt)}` : undefined}
                  action={canComplete ? (
                    <button
                      type="button"
                      className="sl-btn sl-btn-act-soft sl-btn-sm"
                      disabled={!availableNow || busy === `complete:${occurrence.id}`}
                      aria-label={`Mark done: ${entry.title}`}
                      onClick={() => void completeOccurrence(occurrence.id).catch(() => {})}
                    >
                      <Check size={15} strokeWidth={2.2} /> Mark done
                    </button>
                  ) : undefined}
                >
                  {mineToClassify && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      <select
                        className="sl-select-sm"
                        value={event.kind}
                        aria-label={`Classify ${event.title}`}
                        onChange={change => void updateScheduleItemKind(event.scheduleItemId!, change.target.value as 'class' | 'exam' | 'other')}
                      >
                        <option value="class">Class</option>
                        <option value="exam">Exam</option>
                        <option value="other">Other</option>
                      </select>
                      {myVehicle && (
                        <button
                          type="button"
                          className="sl-btn sl-btn-secondary sl-btn-sm"
                          onClick={() => {
                            const leaveAt = new Date(event.startAt)
                            leaveAt.setMinutes(leaveAt.getMinutes() - 30)
                            void addDeparture(myVehicle.id, toIso(leaveAt), event.courseCode ?? event.title, 60, undefined, event.scheduleItemId)
                          }}
                        >
                          <CarFront size={15} strokeWidth={1.75} /> Leave 30 min before
                        </button>
                      )}
                    </div>
                  )}
                </AgendaRow>
              )
            })}
          </div>
          {!dayEntries.length && (
            <Empty
              icon={<CalendarPlus size={22} strokeWidth={1.75} />}
              tone="steel"
              title="This day is open"
              action={features.includes('calendar') ? (
                <button type="button" className="sl-btn sl-btn-secondary sl-btn-sm" onClick={onAddEvent}>
                  <Plus size={15} strokeWidth={2} /> Add an event
                </button>
              ) : undefined}
            >
              {features.includes('calendar') ? 'Nothing is planned yet.' : 'Nothing is scheduled.'}
            </Empty>
          )}
        </Panel>

        {hasCourses && (
        <Panel
          flush
          title="Imported calendars"
          note="Everyone in the house can see these"
          tools={(
            <button type="button" className="sl-btn sl-btn-secondary sl-btn-sm" onClick={onImport}>
              <FileUp size={15} strokeWidth={1.75} /> Import .ics
            </button>
          )}
        >
          <div className="sl-courses pb-1.5">
            {data.courses.map(course => {
              const owner = memberById(course.ownerMemberId)
              return (
                <div className="sl-course" key={course.id}>
                  <i className="h-9 w-1 rounded-full" style={{ background: course.color } as CSSProperties} aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="sl-cell-main">{course.code}</span>
                    <span className="sl-cell-sub">{course.name}</span>
                    <span className="sl-cell-sub"><Meta parts={[course.meetingLabel, course.location]} /></span>
                  </span>
                  <span className="flex items-center gap-2">
                    {owner && <Face member={owner} size={28} />}
                  </span>
                  <span className="flex w-11 justify-end">
                    {course.ownerMemberId === me.id && (
                      <button type="button" className="sl-icon-btn sl-icon-btn-sm sl-icon-btn-quiet" aria-label={`Edit ${course.code}`} onClick={() => setEditing(course)}>
                        <Pencil size={16} strokeWidth={1.75} />
                      </button>
                    )}
                  </span>
                </div>
              )
            })}
          </div>
          {!data.courses.length && (
            <Empty icon={<FileUp size={22} strokeWidth={1.75} />} title="No calendars imported">
              Use Import .ics to add your timetable from a file or a link from your school.
            </Empty>
          )}
        </Panel>
        )}
        </div>

        {hasCourses && (
          <>
            <Panel className="sl-embed sl-schedule" style={area('schedule')}>
              <SharedCourseSchedule />
            </Panel>

          </>
        )}
      </div>
    </>
  )
}

function CourseDialog({
  course,
  onSave,
  onClose,
}: {
  course: Course
  onSave: (name: string, color: string) => Promise<void>
  onClose: () => void
}) {
  const [name, setName] = useState(course.name)
  const [color, setColor] = useState(course.color)
  return (
    <Modal open onClose={onClose} title={`Edit ${course.code}`} className="w-[min(30rem,100%)]">
      <form
        className="grid gap-4"
        onSubmit={async event => {
          event.preventDefault()
          if (!name.trim()) return
          try {
            await onSave(name.trim(), color)
            onClose()
          } catch {
            // The shared handler reports the failure.
          }
        }}
      >
        <label>Course name<input value={name} onChange={event => setName(event.target.value)} required /></label>
        <label>Colour<input className="h-11 w-full p-1!" type="color" value={color} onChange={event => setColor(event.target.value)} /></label>
        <div className="sl-ask-actions flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit">Save course</Button>
        </div>
      </form>
    </Modal>
  )
}
