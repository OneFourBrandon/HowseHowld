import { type CSSProperties, useMemo, useState } from 'react'
import { CalendarPlus, CarFront, Check, ChevronLeft, ChevronRight, FileUp, Pencil, Plus } from 'lucide-react'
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
import { formatShortTime, taskCompletionAvailability, toIso } from '../lib/utils'
import { useAppData } from '../state/AppDataContext'
import type { Course } from '../types'
import { AgendaRow } from './AgendaRow'
import { DayDots } from './charts'
import { dayMarks } from './marks'
import { kindLabel, kindTone } from './kinds'
import { toneClass } from './tone'
import { Empty, Face, Panel } from './ui'
import { useHouse } from './useHouse'
import { dayNote, dayTitle } from './words'

const monthTitle = new Intl.DateTimeFormat('en-CA', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const longDay = new Intl.DateTimeFormat('en-CA', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const MAX_LABELS = 3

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
  const visibleCells = cells[35].slice(0, 7) === month ? cells : cells.slice(0, 35)

  const choose = (dateKey: string) => {
    setSelected(dateKey)
    setMonth(dateKey.slice(0, 7))
  }
  const dayEntries = byDay.get(selected) ?? []

  return (
    <>
      {editing && (
        <CourseDialog
          course={editing}
          onClose={() => setEditing(null)}
          onSave={(name, color) => updateCourse(editing.id, name, color)}
        />
      )}

      {(features.includes('courses') || features.includes('calendar')) && (
        <div className="sl-toolbar justify-end">
          <div className="sl-toolbar-group">
            {features.includes('courses') && (
              <button type="button" className="sl-btn sl-btn-secondary" onClick={onImport}>
                <FileUp size={16} strokeWidth={1.75} /> Import .ics
              </button>
            )}
            {features.includes('calendar') && (
              <button type="button" className="sl-btn sl-btn-secondary" onClick={onAddEvent}>
                <Plus size={16} strokeWidth={2} /> Add event
              </button>
            )}
          </div>
        </div>
      )}

      <div className="sl-grid sl-enter">
        <Panel
          className="col-span-12 lg:col-span-8"
          flush
          title={monthTitle.format(dateFromKey(`${month}-01`))}
          note={(
            <>
              <span className="lg:hidden">Dots show what’s on each day. Hollow ones are still ahead.</span>
              <span className="max-lg:hidden">Hollow marks are still ahead.</span>
            </>
          )}
          tools={(
            <>
              {(selected !== today || month !== today.slice(0, 7)) && (
                <button type="button" className="sl-link mr-1" onClick={() => choose(today)}>Back to today</button>
              )}
              <button type="button" className="sl-icon-btn sl-icon-btn-filled" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month">
                <ChevronLeft size={19} strokeWidth={1.75} />
              </button>
              <button type="button" className="sl-icon-btn sl-icon-btn-filled" onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Next month">
                <ChevronRight size={19} strokeWidth={1.75} />
              </button>
            </>
          )}
        >
          <div className="flex flex-wrap gap-2 px-(--sl-pad) pt-1 pb-4" role="group" aria-label="Show on the calendar">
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
          <div className="sl-month" role="group" aria-label={monthTitle.format(dateFromKey(`${month}-01`))}>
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
                  data-outside={dateKey.slice(0, 7) !== month || undefined}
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
        </Panel>

        <Panel
          className="col-span-12 lg:sticky lg:top-4 lg:col-span-4"
          flush
          title={dayTitle(selected, today)}
          note={dayNote(selected, today)}
          tools={(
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
          <div className="sl-rows pb-1.5">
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
                  person={memberById(entry.memberId)}
                  timeNote={event && !event.allDay ? `to ${formatShortTime(event.endAt)}` : undefined}
                  action={canComplete ? (
                    <button
                      type="button"
                      className="sl-btn sl-btn-act-soft sl-btn-sm"
                      disabled={!availableNow || busy === `complete:${occurrence.id}`}
                      aria-label={`Mark done: ${entry.title}`}
                      onClick={() => void completeOccurrence(occurrence.id).catch(() => {})}
                    >
                      <Check size={15} strokeWidth={2.2} /> Done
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

        {features.includes('courses') && (
          <>
            <Panel className="sl-embed col-span-12">
              <SharedCourseSchedule />
            </Panel>

            <Panel
              className="col-span-12"
              flush
              title="Imported calendars"
              note="Everyone in this house can see imported course details"
            >
              <div className="sl-courses pb-1.5">
                <div className="sl-course sl-course-head sl-desktop-only" aria-hidden="true">
                  <span />
                  <span>Course</span>
                  <span>Meets</span>
                  <span>Where</span>
                  <span>Whose</span>
                  <span />
                </div>
                {data.courses.map(course => {
                  const owner = memberById(course.ownerMemberId)
                  return (
                    <div className="sl-course" key={course.id}>
                      <i className="h-9 w-1 rounded-full" style={{ background: course.color } as CSSProperties} aria-hidden="true" />
                      <span className="min-w-0">
                        <span className="sl-cell-main">{course.code}</span>
                        <span className="sl-cell-sub">{course.name}<span className="lg:hidden"> · {course.meetingLabel}</span></span>
                      </span>
                      <span className="sl-desktop-only sl-meta">{course.meetingLabel}</span>
                      <span className="sl-desktop-only sl-meta">{course.location ?? 'Not set'}</span>
                      <span className="flex items-center gap-2">
                        {owner && <Face member={owner} size={28} />}
                        {owner && <span className="sl-desktop-only sl-meta">{owner.id === me.id ? 'You' : owner.displayName}</span>}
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
                  Use Import .ics above to add your timetable from a file or a link from your school.
                </Empty>
              )}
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
    <Modal open onClose={onClose} title={`Edit ${course.code}`} className="w-[min(480px,100%)]">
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
