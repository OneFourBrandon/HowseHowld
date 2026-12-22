import { cn } from '../lib/cn'
import { useDesign } from '../lib/appearance'
import { useIntent } from '../lib/intent'
import { isInfractionReviewOpen } from '../lib/infractions'
import { lazy, useEffect, useMemo, useState } from 'react'
import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Luggage,
  Pause,
  Pencil,
  Plus,
  RotateCw,
  Trash2,
} from 'lucide-react'
import { useAppData } from '../state/AppDataContext'
import { Avatar, Badge, Button, Card, Modal, SectionHeader } from '../components/ui'
import { AwayDialog } from '../components/AwayDialog'
import { AwayNotice } from '../components/AwayNotice'
import { ChoreOccurrenceIcon } from '../components/ChoreOccurrenceIcon'
import { InfractionsPanel } from '../components/InfractionsPanel'
import { UpForGrabs } from '../components/UpForGrabs'
import { absenceOf, isAwayOn, swapNote } from '../lib/away'
import { claimForInfraction, formatGracePeriod, graceEndsAt, graceMinutesOf, isInGracePeriod } from '../lib/chores'
import { memberOrFormer } from '../lib/members'
import {
  dateKeyInTimeZone,
  formatDateTime,
  formatInlineDateTime,
  formatShortTime,
  nextOpenOccurrencePerTask,
  taskCompletionAvailability,
} from '../lib/utils'

// The slate layout is fetched only when the slate design is on.
const ChoresView = lazy(() =>
  import('../slate/ChoresView').then((module) => ({ default: module.ChoresView })),
)

const taskSchema = z.object({
  title: z.string().trim().min(2, 'Give the chore a name.'),
  description: z.string().trim(),
  area: z.string().trim().min(2, 'Choose an area.'),
  frequency: z.enum(['daily', 'weekly', 'monthly', 'once', 'rolling_queue']),
  interval: z.number().int().min(1).max(30),
  startsOn: z.string().min(1),
  dueTime: z.string().regex(/^\d{2}:\d{2}$/),
  assignmentMode: z.enum(['rotation', 'fixed', 'manual', 'one_off']),
})
type TaskForm = z.infer<typeof taskSchema>
const UPCOMING_PAGE_SIZE = 5

export function ChoresPage() {
  const {
    data,
    busy,
    completeOccurrence,
    addTask,
    updateTask,
    deleteTask,
    assignManualTask,
    disputeInfraction,
  } = useAppData()
  const [taskModal, setTaskModal] = useState(false)
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null)
  const [reviewNow, setReviewNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setReviewNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const [disputeId, setDisputeId] = useState<string | null>(null)
  const [disputeReason, setDisputeReason] = useState('')
  const [weekdays, setWeekdays] = useState<number[]>([1])
  const [rotationIds, setRotationIds] = useState(
    () => data.members.filter((member) => member.active).map((member) => member.id),
  )
  const [fixedMemberId, setFixedMemberId] = useState(data.members[0]?.id ?? '')
  const [reminderTimes, setReminderTimes] = useState(['09:00', '18:00', '22:00', '23:30'])
  const [assignTaskId, setAssignTaskId] = useState('')
  const [assignMemberId, setAssignMemberId] = useState(data.members[0]?.id ?? '')
  const [assignDate, setAssignDate] = useState(new Date().toISOString().slice(0, 10))
  const [upcomingPageIndex, setUpcomingPageIndex] = useState(0)
  const [awayOpen, setAwayOpen] = useState(false)
  const currentMemberId = data.household.currentMemberId
  const today = dateKeyInTimeZone(new Date(reviewNow), data.household.timezone)
  const me = data.members.find(member => member.id === currentMemberId)
  // Once you are away the notice carries the actions, so the button steps aside.
  const canGoAway = Boolean(me && !absenceOf(me, today))
  const isAdmin = data.members.some(member => member.id === currentMemberId && member.role === 'owner')
  const graceMinutes = graceMinutesOf(data.household)
  const graceSummary = graceMinutes > 0
    ? `Chores get ${formatGracePeriod(graceMinutes)} of grace before they count as missed.`
    : 'Chores count as missed as soon as they are due.'
  const {
    register,
    handleSubmit,
    reset,
    setError,
    setValue,
    watch,
    formState: { errors },
  } = useForm<TaskForm>({
    resolver: zodResolver(taskSchema),
    defaultValues: {
      title: '',
      description: '',
      area: '',
      frequency: 'weekly',
      interval: 1,
      startsOn: new Date().toISOString().slice(0, 10),
      dueTime: '23:59',
      assignmentMode: 'rotation',
    },
  })
  const assignmentMode = watch('assignmentMode')
  const frequency = watch('frequency')

  useEffect(() => {
    if (frequency === 'rolling_queue' && assignmentMode !== 'rotation') {
      setValue('assignmentMode', 'rotation')
    }
  }, [assignmentMode, frequency, setValue])

  const upcoming = useMemo(
    () => nextOpenOccurrencePerTask(data.occurrences),
    [data.occurrences],
  )
  const upcomingPageCount = Math.max(1, Math.ceil(upcoming.length / UPCOMING_PAGE_SIZE))
  const safeUpcomingPageIndex = Math.min(upcomingPageIndex, upcomingPageCount - 1)
  const visibleUpcoming = upcoming.slice(
    safeUpcomingPageIndex * UPCOMING_PAGE_SIZE,
    (safeUpcomingPageIndex + 1) * UPCOMING_PAGE_SIZE,
  )

  useEffect(() => {
    if (upcomingPageIndex !== safeUpcomingPageIndex) {
      setUpcomingPageIndex(safeUpcomingPageIndex)
    }
  }, [safeUpcomingPageIndex, upcomingPageIndex])

  const submitTask = handleSubmit(async (values) => {
    if (values.frequency === 'weekly' && weekdays.length === 0) {
      setError('frequency', { message: 'Choose at least one weekday.' })
      return
    }
    if (values.assignmentMode === 'rotation' && rotationIds.length === 0) {
      setError('assignmentMode', { message: 'Choose at least one roommate.' })
      return
    }
    const rollingQueue = values.frequency === 'rolling_queue'
    const recurrence = {
      frequency: values.assignmentMode === 'one_off' ? 'once' as const : values.frequency,
      interval: rollingQueue ? 1 : values.interval,
      weekdays: values.frequency === 'weekly' ? weekdays : undefined,
    }
    const input = {
      title: values.title,
      description: values.description,
      area: values.area,
      assignmentMode: values.assignmentMode,
      fixedMemberId: values.assignmentMode !== 'rotation' ? fixedMemberId : undefined,
      recurrence,
      recurrenceLabel: recurrenceSummary(recurrence),
      startsOn: values.startsOn,
      dueTime: values.dueTime,
      reminderTimes,
      rotationMemberIds:
        values.assignmentMode === 'rotation'
          ? rotationIds
          : [fixedMemberId],
    }
    if (editingTaskId) {
      await updateTask(editingTaskId, input)
    } else {
      await addTask(input)
    }
    reset()
    setTaskModal(false)
    setEditingTaskId(null)
  })

  const openTaskEditor = (taskId: string) => {
    const task = data.tasks.find((item) => item.id === taskId)
    if (!task) return
    reset({
      title: task.title,
      description: task.description ?? '',
      area: task.area,
      frequency: task.recurrence.frequency,
      interval: task.recurrence.interval,
      startsOn: task.startsOn,
      dueTime: task.dueTime,
      assignmentMode: task.assignmentMode,
    })
    setWeekdays(task.recurrence.weekdays ?? [1])
    setRotationIds(task.rotationMemberIds)
    setFixedMemberId(task.fixedMemberId ?? data.members[0]?.id ?? '')
    setReminderTimes(task.reminderTimes)
    setEditingTaskId(taskId)
    setTaskModal(true)
  }

  const openNewTask = () => {
    reset({ title: '', description: '', area: '', frequency: 'weekly', interval: 1,
      startsOn: new Date().toISOString().slice(0, 10), dueTime: '23:59',
      assignmentMode: 'rotation' })
    setWeekdays([1])
    setRotationIds(data.members.filter((member) => member.active).map((member) => member.id))
    setFixedMemberId(data.members[0]?.id ?? '')
    setReminderTimes(['09:00', '18:00', '22:00', '23:30'])
    setEditingTaskId(null)
    setTaskModal(true)
  }
  const slate = useDesign() === 'slate'
  useIntent('new-chore', openNewTask)
  const completedThisMonth = data.occurrences.filter((occurrence) => {
    if (occurrence.status !== 'completed' || !occurrence.completedAt) return false
    const completed = new Date(occurrence.completedAt)
    const now = new Date()
    return completed.getMonth() === now.getMonth() && completed.getFullYear() === now.getFullYear()
  }).length

  const homeToAssign = data.members.filter(member => member.active && !isAwayOn(member, assignDate))
  const assigneeAway = data.members.find(member => member.id === assignMemberId && isAwayOn(member, assignDate))
  const openAssign = (taskId: string) => {
    if (!homeToAssign.some(member => member.id === assignMemberId) && homeToAssign[0]) setAssignMemberId(homeToAssign[0].id)
    setAssignTaskId(taskId)
  }

  const dialogs = (
    <>
    {awayOpen && <AwayDialog onClose={() => setAwayOpen(false)} />}
    <Modal
      open={taskModal}
      onClose={() => setTaskModal(false)}
      title={editingTaskId ? 'Edit chore' : 'Create a chore'}
      description={editingTaskId ? 'Changes to the schedule update upcoming assignments.' : 'Set the routine once. The server handles every turn.'}
    >
      <form className={"form-grid grid grid-cols-2 gap-3.75 max-[640px]:grid-cols-1"} onSubmit={submitTask}>
        <label className={"field-span-2 col-span-full max-[640px]:col-[1]"}>Chore name
          <input {...register('title')} placeholder="Clean the bathroom" />
          {errors.title && <span className={"form-error mt-1.25 text-(--coral) text-[.75rem]"}>{errors.title.message}</span>}
        </label>
        <label className="field-span-2 col-span-full max-[640px]:col-[1]">Details
          <textarea {...register('description')} rows={3} placeholder="What needs to be done?" />
        </label>
        <label>Area
          <input {...register('area')} placeholder="e.g. Bathroom" />
          {errors.area && <span className="form-error mt-1.25 text-[.75rem] text-(--coral)">{errors.area.message}</span>}
        </label>
        <label>Assignment
          <select {...register('assignmentMode')} disabled={frequency === 'rolling_queue'}>
            <option value="rotation">Fair rotation</option>
            <option value="fixed">Fixed roommate</option>
            <option value="manual">Assign manually</option>
            <option value="one_off">One-time task</option>
          </select>
        </label>
        <label>Repeats
          <select {...register('frequency')}>
            <option value="daily">Daily</option>
            <option value="weekly">Selected weekdays</option>
            <option value="monthly">Monthly</option>
            <option value="once">Once</option>
            <option value="rolling_queue">Rolling queue · one per day</option>
          </select>
        </label>
        {frequency === 'rolling_queue' ? (
          <p className="self-end rounded-lg border border-(--line) bg-(--sage-2) p-3 text-[.74rem] leading-normal text-(--muted)">
            This chore joins the household queue. One queued chore is selected each day, with assignees advancing through the selected rotation.
          </p>
        ) : (
          <label>Every
            <div className="input-with-suffix grid grid-cols-[minmax(4.375rem,1fr)_auto] items-center gap-2.5">
              <input type="number" min="1" max="30" {...register('interval', { valueAsNumber: true })} />
              <span>{frequency === 'daily' ? 'days' : frequency === 'weekly' ? 'weeks' : frequency === 'monthly' ? 'months' : 'time'}</span>
            </div>
          </label>
        )}
        {frequency === 'weekly' && (
          <fieldset className={"field-span-2 col-span-full max-[640px]:col-[1] compact-options py-[.5rem_.875rem] border-0 border-b border-b-(--line)"}>
            <legend>Weekdays</legend>
            <div className="weekday-picker grid grid-cols-7 gap-2 max-[560px]:gap-1">
              {[
                { label: 'Su', day: 7 },
                { label: 'M', day: 1 },
                { label: 'T', day: 2 },
                { label: 'W', day: 3 },
                { label: 'Th', day: 4 },
                { label: 'F', day: 5 },
                { label: 'Sa', day: 6 },
              ].map(({ label, day }) => {
                return (
                  <button
                    type="button"
                    key={`${label}-${day}`}
                    aria-pressed={weekdays.includes(day)}
                    className={cn(
                      'min-h-10 rounded-full border border-(--line) bg-transparent font-[inherit] font-bold text-(--muted) transition-[background-color,color,border-color,box-shadow] duration-150 hover:border-(--forest-2) hover:bg-(--sage-2) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--forest)',
                      weekdays.includes(day) && 'is-selected border-(--forest)! bg-(--forest)! text-white! shadow-[0_.3125rem_.875rem_rgba(43,75,31,.18)] hover:border-(--forest)! hover:bg-(--forest-2)!',
                    )}
                    onClick={() => setWeekdays((current) =>
                      current.includes(day)
                        ? current.filter((item) => item !== day)
                        : [...current, day].sort(),
                    )}
                  >
                    {label}
                  </button>
                )
              })}
            </div>
            {errors.frequency && <span className="form-error mt-1.25 text-[.75rem] text-(--coral)">{errors.frequency.message}</span>}
          </fieldset>
        )}
        <label>Starts on
          <input type="date" {...register('startsOn')} />
        </label>
        <label>Due time
          <input type="time" {...register('dueTime')} />
        </label>
        {assignmentMode !== 'rotation' && (
          <label className={"field-span-2 col-span-full max-[640px]:col-[1]"}>Assigned roommate
            <select value={fixedMemberId} onChange={(event) => setFixedMemberId(event.target.value)}>
              {data.members.filter((member) => member.active).map((member) => (
                <option key={member.id} value={member.id}>{member.displayName}</option>
              ))}
            </select>
          </label>
        )}
        {assignmentMode === 'rotation' && (
          <fieldset className={"field-span-2 col-span-full max-[640px]:col-[1] compact-options py-[.5rem_.875rem] border-0 border-b border-b-(--line)"}>
            <legend>Rotation order and eligibility</legend>
            <div className={"member-check-grid grid grid-cols-2 gap-2 max-[640px]:grid-cols-1"}>
              {data.members.filter((member) => member.active).map((member) => (
                <label className="member-check flex items-center gap-1.75 rounded-[.625rem] border border-(--line) bg-(--surface-strong) p-2.25" key={member.id}>
                  <input
                    type="checkbox"
                    checked={rotationIds.includes(member.id)}
                    onChange={(event) => setRotationIds((current) =>
                      event.target.checked
                        ? [...current, member.id]
                        : current.filter((id) => id !== member.id),
                    )}
                  />
                  <Avatar initials={member.initials} color={member.color} imageUrl={member.avatarUrl} size="sm" />
                  {member.displayName}
                </label>
              ))}
            </div>
            {errors.assignmentMode && <span className="form-error mt-1.25 text-[.75rem] text-(--coral)">{errors.assignmentMode.message}</span>}
          </fieldset>
        )}
        <fieldset className={"field-span-2 col-span-full max-[640px]:col-[1] compact-options py-[.5rem_.875rem] border-0 border-b border-b-(--line)"}>
          <legend>Task reminders</legend>
          <div className={"member-check-grid grid grid-cols-2 gap-2 max-[640px]:grid-cols-1"}>
            {[
              ['09:00', 'Morning'],
              ['18:00', '6:00 PM'],
              ['22:00', '10:00 PM'],
              ['23:30', '11:30 PM'],
            ].map(([time, label]) => (
              <label className="member-check flex items-center gap-1.75 rounded-[.625rem] border border-(--line) bg-(--surface-strong) p-2.25" key={time}>
                <input
                  type="checkbox"
                  checked={reminderTimes.includes(time)}
                  onChange={(event) => setReminderTimes((current) =>
                    event.target.checked
                      ? [...current, time].sort()
                      : current.filter((item) => item !== time),
                  )}
                />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        <p className="field-span-2 col-span-full flex items-start gap-1.5 text-[.75rem] leading-normal text-(--muted) max-[640px]:col-[1]">
          <Clock3 className="mt-px shrink-0" size={15} />
          Every chore carries the house penalty. {graceSummary}
        </p>
        <div className={"modal-actions flex justify-end gap-2.25 mt-1.5 field-span-2 col-span-full max-[640px]:col-[1]"}>
          <Button type="button" variant="ghost" onClick={() => setTaskModal(false)}>Cancel</Button>
          <Button type="submit" disabled={busy === (editingTaskId ? `task:update:${editingTaskId}` : 'task:new')}>
            {editingTaskId ? 'Save changes' : 'Create chore'}
          </Button>
        </div>
      </form>
    </Modal>

    <Modal
      open={Boolean(disputeId)}
      onClose={() => setDisputeId(null)}
      title="Dispute the infraction"
      description="Your reason will be visible to the other roommates."
    >
      <form
        onSubmit={async (event) => {
          event.preventDefault()
          if (!disputeId || disputeReason.trim().length < 5) return
          await disputeInfraction(disputeId, disputeReason.trim())
          setDisputeId(null)
          setDisputeReason('')
        }}
      >
        <label>What happened?
          <textarea
            value={disputeReason}
            onChange={(event) => setDisputeReason(event.target.value)}
            placeholder="Give enough context for a fair vote."
            rows={4}
          />
        </label>
        <div className={"modal-actions flex justify-end gap-2.25 mt-1.5"}>
          <Button type="button" variant="ghost" onClick={() => setDisputeId(null)}>Cancel</Button>
          <Button type="submit" disabled={disputeReason.trim().length < 5}>Open dispute</Button>
        </div>
      </form>
    </Modal>

    <Modal
      open={Boolean(assignTaskId)}
      onClose={() => setAssignTaskId('')}
      title="Assign this chore"
      description="Manual chores appear only when someone explicitly assigns them."
    >
      <form
        className={"form-grid grid grid-cols-2 gap-3.75 max-[640px]:grid-cols-1"}
        onSubmit={async (event) => {
          event.preventDefault()
          await assignManualTask(assignTaskId, assignMemberId, assignDate)
          setAssignTaskId('')
        }}
      >
        <label>Roommate
          <select value={assignMemberId} onChange={(event) => setAssignMemberId(event.target.value)}>
            {data.members.filter((member) => member.active).map((member) => (
              <option value={member.id} key={member.id} disabled={isAwayOn(member, assignDate)}>
                {member.displayName}{isAwayOn(member, assignDate) ? ' (away)' : ''}
              </option>
            ))}
          </select>
        </label>
        <label>Due date
          <input type="date" value={assignDate} onChange={(event) => setAssignDate(event.target.value)} />
        </label>
        <div className="col-span-full" aria-live="polite">
          {assigneeAway && (
            <p className="text-[.8rem] font-semibold text-[#99402f] dark:text-(--coral)">
              {homeToAssign.length
                ? `${assigneeAway.displayName} is away that day. Choose someone who is home.`
                : 'Everyone is away that day. Choose another day.'}
            </p>
          )}
        </div>
        <div className={"modal-actions flex justify-end gap-2.25 mt-1.5 field-span-2 col-span-full max-[640px]:col-[1]"}>
          <Button type="button" variant="ghost" onClick={() => setAssignTaskId('')}>Cancel</Button>
          <Button type="submit" disabled={Boolean(assigneeAway)}>Assign chore</Button>
        </div>
      </form>
    </Modal>
    </>
  )

  if (slate) {
    return (
      <>
        <ChoresView
          now={reviewNow}
          upcoming={upcoming}
          onNewTask={openNewTask}
          onEditTask={openTaskEditor}
          onAssignTask={openAssign}
          onGoAway={() => setAwayOpen(true)}
          onDispute={setDisputeId}
        />
        {dialogs}
      </>
    )
  }

  return (
    <div className="page-stack grid gap-8 max-[980px]:gap-9 max-[640px]:gap-8">
      <header className="page-header flex items-end justify-between gap-4 max-[640px]:flex-col max-[640px]:items-start max-[640px]:gap-4 max-[640px]:pb-4.5">
        <div className="grid gap-3.75">
          <h1 className="page-title">Chores</h1>
          <p className="pl-2">Do your chores... or else.</p>
        </div>
        <div className="flex flex-wrap gap-2.5 max-[640px]:w-full max-[640px]:*:flex-1">
          {canGoAway && (
            <Button id="going-away" variant="secondary" onClick={() => setAwayOpen(true)}>
              <Luggage size={18} /> Going away
            </Button>
          )}
          <Button onClick={openNewTask}>
            <Plus size={18} /> New chore
          </Button>
        </div>
      </header>

      <AwayNotice now={reviewNow} onChangeDates={() => setAwayOpen(true)} />

      <div className="stats-row grid grid-cols-3 gap-3 rounded-2xl border border-(--line) bg-(--surface-strong) p-3 max-[640px]:gap-2 max-[640px]:p-2 [&_.stat-card]:rounded-xl! [&_.stat-card]:border-0! [&_.stat-card]:bg-(--surface)!">
        <Card className="stat-card flex min-h-22 items-center gap-3 border-l border-(--line) px-5 py-3 first:border-l-0 max-[640px]:min-h-18 max-[640px]:gap-1.5 max-[640px]:px-2 max-[640px]:py-2">
          <CheckCircle2 className="h-10 w-10 shrink-0 rounded-[.4375rem] bg-(--green-soft) p-2 text-(--green) max-[640px]:h-8 max-[640px]:w-8 max-[640px]:p-1.5" />
          <div className="min-w-0"><strong className="block font-display text-[1.65rem] max-[640px]:text-[1.3rem]">{completedThisMonth}</strong><span className="block text-[.76rem] text-(--muted) max-[640px]:text-[.65rem] max-[640px]:leading-tight">Completed this month</span></div>
        </Card>
        <Card className="stat-card flex min-h-22 items-center gap-3 border-l border-(--line) px-5 py-3 first:border-l-0 max-[640px]:min-h-18 max-[640px]:gap-1.5 max-[640px]:px-2 max-[640px]:py-2">
          <RotateCw className="h-10 w-10 shrink-0 rounded-[.4375rem] bg-(--green-soft) p-2 text-(--green) max-[640px]:h-8 max-[640px]:w-8 max-[640px]:p-1.5" />
          <div className="min-w-0"><strong className="block font-display text-[1.65rem] max-[640px]:text-[1.3rem]">{data.tasks.filter((task) => task.active).length}</strong><span className="block text-[.76rem] text-(--muted) max-[640px]:text-[.65rem] max-[640px]:leading-tight">Active rotations</span></div>
        </Card>
        <Card className="stat-card flex min-h-22 items-center gap-3 border-l border-(--line) px-5 py-3 first:border-l-0 max-[640px]:min-h-18 max-[640px]:gap-1.5 max-[640px]:px-2 max-[640px]:py-2">
          <AlertTriangle className="h-10 w-10 shrink-0 rounded-[.4375rem] bg-(--green-soft) p-2 text-(--green) max-[640px]:h-8 max-[640px]:w-8 max-[640px]:p-1.5" />
          <div className="min-w-0"><strong className="block font-display text-[1.65rem] max-[640px]:text-[1.3rem]">{data.infractions.filter((item) => isInfractionReviewOpen(item, reviewNow, claimForInfraction(data.choreClaims, item.id))).length}</strong><span className="block text-[.76rem] text-(--muted) max-[640px]:text-[.65rem] max-[640px]:leading-tight">Open infractions</span></div>
        </Card>
      </div>

      <section className="min-w-0 rounded-2xl border border-(--line) bg-(--surface-strong) p-4 max-[640px]:p-3 [&_.section-header]:mb-3 [&_.section-header]:min-h-0 [&_.section-header]:border-0">
        <SectionHeader
          eyebrow="ASSIGNMENTS"
          title="Coming up"
          description={`Server-confirmed deadlines in Toronto time. ${graceSummary}`}
        />
        <div className="occurrence-list grid gap-3">
          {visibleUpcoming.map((occurrence) => {
            const member = memberOrFormer(data.members, occurrence.assigneeId)
            const isMine = occurrence.assigneeId === currentMemberId
            const completionAvailability = taskCompletionAvailability(
              occurrence.scheduledDate,
              occurrence.dueAt,
              data.household.timezone,
              new Date(reviewNow),
              graceMinutes,
            )
            const inGrace = isInGracePeriod(occurrence, graceMinutes, reviewNow)
            const swap = swapNote(occurrence, data.members, currentMemberId)
            return (
              <Card key={occurrence.id} className="occurrence-card grid min-h-20 grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-3 rounded-xl! bg-(--surface)! px-4 py-3 max-[640px]:grid-cols-[auto_minmax(0,1fr)_auto] max-[640px]:gap-2 max-[640px]:p-3">
                <ChoreOccurrenceIcon status={occurrence.status} />
                <div className="occurrence-detail grid min-w-0 gap-1.25">
                  <div className="flex flex-wrap gap-1.25">
                    <Badge>{occurrence.area}</Badge>
                    {inGrace && <span className="whitespace-nowrap"><Badge tone="amber">Grace period</Badge></span>}
                    {isMine && occurrence.status === 'assigned' && !inGrace && (
                      <span className="max-[640px]:hidden"><Badge tone="amber">Your turn</Badge></span>
                    )}
                  </div>
                  <h3 className="text-[.94rem]">{occurrence.taskTitle}</h3>
                  {swap && <span className="text-[.78rem] font-semibold text-(--ink)">{swap}</span>}
                  <span className="text-[.78rem] text-(--muted)">
                    {inGrace
                      ? <>Was due {formatShortTime(occurrence.dueAt)} · finish by <span className="whitespace-nowrap">{formatInlineDateTime(graceEndsAt(occurrence.dueAt, graceMinutes).toISOString())}</span></>
                      : <>{formatDateTime(occurrence.dueAt)} · {occurrence.reminderLabel}</>}
                  </span>
                </div>
                <div className={"occurrence-person flex items-center gap-1.75 text-(--muted) max-[640px]:col-[2] text-[.76rem]"}>
                  <Avatar initials={member.initials} color={member.color} imageUrl={member.avatarUrl} size="sm" />
                  <span>{member.displayName}</span>
                  {isMine && occurrence.status === 'assigned' && !inGrace && (
                    <span className="hidden whitespace-nowrap rounded-full bg-(--gold-soft) px-2 py-1 text-[.62rem] font-extrabold uppercase tracking-[.035em] text-[#8b6522] dark:text-(--gold) max-[640px]:inline-flex">
                      Your turn
                    </span>
                  )}
                </div>
                {isMine && occurrence.status === 'assigned' && (
                  <Button
                    className="max-[640px]:col-[3] max-[640px]:row-[1/span_2]"
                    variant="secondary"
                    disabled={
                      busy === `complete:${occurrence.id}` ||
                      completionAvailability !== 'available'
                    }
                    title={
                      completionAvailability === 'early'
                        ? `Available on ${occurrence.scheduledDate}`
                        : completionAvailability === 'expired'
                          ? 'This task has expired'
                          : inGrace
                            ? 'Still counts if you finish before the grace period ends'
                            : 'Mark this task complete'
                    }
                    onClick={() => completeOccurrence(occurrence.id)}
                  >
                    <Check size={17} />
                    {completionAvailability === 'early'
                      ? 'Not yet'
                      : completionAvailability === 'expired'
                        ? 'Expired'
                        : 'Done'}
                  </Button>
                )}
              </Card>
            )
          })}
        </div>
        {upcomingPageCount > 1 && (
          <nav className="mt-4 flex items-center justify-end gap-1 border-t border-(--line) pt-4" aria-label="Coming up pages">
            <Button
              size="sm"
              variant="ghost"
              disabled={safeUpcomingPageIndex === 0}
              onClick={() => setUpcomingPageIndex((page) => Math.max(0, page - 1))}
              aria-label="Previous assignments page"
            >
              <ChevronLeft size={16} />
            </Button>
            {Array.from({ length: upcomingPageCount }, (_, page) => (
              <Button
                className="min-w-8 px-2"
                size="sm"
                variant={page === safeUpcomingPageIndex ? 'primary' : 'ghost'}
                onClick={() => setUpcomingPageIndex(page)}
                aria-current={page === safeUpcomingPageIndex ? 'page' : undefined}
                aria-label={`Assignments page ${page + 1}`}
                key={page}
              >
                {page + 1}
              </Button>
            ))}
            <Button
              size="sm"
              variant="ghost"
              disabled={safeUpcomingPageIndex === upcomingPageCount - 1}
              onClick={() => setUpcomingPageIndex((page) => Math.min(upcomingPageCount - 1, page + 1))}
              aria-label="Next assignments page"
            >
              <ChevronRight size={16} />
            </Button>
          </nav>
        )}
      </section>

      <UpForGrabs now={reviewNow} />

      <div className={"content-grid-two grid grid-cols-[minmax(0,1.12fr)_minmax(18.75rem,.88fr)] gap-6.25 items-start max-[980px]:grid-cols-1 max-[980px]:gap-12.5"}>
        <section className="min-w-0 rounded-2xl border border-(--line) bg-(--surface-strong) p-4 max-[640px]:p-3 [&_.section-header]:mb-3 [&_.section-header]:min-h-0 [&_.section-header]:border-0">
          <SectionHeader eyebrow="ROTATIONS" title="House routines" />
          <Card className="routine-list grid gap-3 p-0">
            {data.tasks.map((task) => {
              const next = data.members.find((member) => member.id === task.nextMemberId)
              return (
                <div className="routine-row grid grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-3 rounded-xl bg-(--surface) px-3 py-2.5 max-[640px]:grid-cols-[3rem_minmax(0,1fr)]" key={task.id}>
                  <div className="routine-frequency flex flex-col items-center justify-center gap-2 text-(--forest-2)">
                    <span className="grid h-9 w-9 place-items-center rounded-lg border border-(--line) bg-(--sage-2)" aria-hidden="true"><RotateCw size={18} /></span>
                    <span className="text-[.62rem] font-extrabold uppercase tracking-[.08em]">{routineFrequencyLabel(task.recurrence.frequency)}</span>
                  </div>
                  <div className="min-w-0 max-[700px]:self-center">
                    <strong className="block text-[.94rem] leading-snug">{task.title}</strong>
                    <span className="mt-1 block text-[.78rem] text-(--muted)">{task.area}</span>
                    <span className="mt-1.5 block text-[.8rem] font-semibold text-(--forest-2)">{task.recurrenceLabel}</span>
                  </div>
                  <div className="routine-right col-span-full flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-(--surface-strong) px-3 py-1.5">
                      <div className="routine-assignee mr-auto flex min-w-0 items-center gap-2">
                        {next && <Avatar initials={next.initials} color={next.color} imageUrl={next.avatarUrl} size="sm" />}
                        <span className="text-[.78rem]"><span className="block text-[.68rem] font-bold uppercase tracking-[.06em] text-(--muted)">Next up</span>{next?.displayName ?? 'Manual assignment'}</span>
                      </div>
                      <div className="inline-flex min-h-10 shrink-0 items-center gap-1.5 whitespace-nowrap text-[.78rem] font-bold text-(--forest-2) tabular-nums">
                        <Clock3 size={16} /> {formatRoutineDueTime(task.dueTime)}
                      </div>
                    <div className="ml-auto flex shrink-0 items-center gap-0.5 [&_button]:px-2!">
                      {task.assignmentMode === 'manual' && (
                        <Button size="sm" variant="ghost" onClick={() => openAssign(task.id)}>Assign</Button>
                      )}
                      {isAdmin && <Button size="sm" variant="ghost" onClick={() => updateTask(task.id, { active: !task.active })}>
                        {task.active ? <Pause size={15} /> : <RotateCw size={15} />}
                        {task.active ? 'Pause' : 'Resume'}
                      </Button>}
                      {isAdmin && <Button size="sm" variant="ghost" onClick={() => openTaskEditor(task.id)}>
                        <Pencil size={15} /> Edit
                      </Button>}
                      <Button size="sm" variant="ghost" disabled={busy === `task:delete:${task.id}`}
                        onClick={() => {
                          if (window.confirm(`Delete "${task.title}"? Pending assignments and reminders will be removed. Completed history and penalties will be kept.`)) {
                            void deleteTask(task.id).catch(() => {})
                          }
                        }}>
                        <Trash2 size={15} /> Delete
                      </Button>
                    </div>
                  </div>
                </div>
              )
            })}
          </Card>
        </section>

        <InfractionsPanel now={reviewNow} onDispute={setDisputeId} />
      </div>

      {dialogs}
    </div>
  )
}

function recurrenceSummary(recurrence: {
  frequency: 'daily' | 'weekly' | 'monthly' | 'once' | 'rolling_queue'
  interval: number
  weekdays?: number[]
}) {
  if (recurrence.frequency === 'once') return 'One time'
  if (recurrence.frequency === 'rolling_queue') return 'Rolling queue · one per day'
  if (recurrence.frequency === 'weekly' && recurrence.weekdays?.length) {
    const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
    return `Every ${recurrence.interval > 1 ? `${recurrence.interval} weeks on ` : ''}${recurrence.weekdays.map((day) => names[day - 1]).join(', ')}`
  }
  const unit = recurrence.frequency === 'daily' ? 'day' : recurrence.frequency === 'monthly' ? 'month' : 'week'
  return recurrence.interval === 1 ? `Every ${unit}` : `Every ${recurrence.interval} ${unit}s`
}

function routineFrequencyLabel(frequency: string) {
  if (frequency === 'rolling_queue') return 'Queue'
  if (frequency === 'once') return 'Once'
  if (frequency === 'daily') return 'Daily'
  if (frequency === 'monthly') return 'Monthly'
  return 'Weekly'
}

function formatRoutineDueTime(time: string) {
  const [hour = 0, minute = 0] = time.split(':').map(Number)
  const suffix = hour >= 12 ? 'PM' : 'AM'
  const displayHour = hour % 12 || 12
  return `${displayHour}:${String(minute).padStart(2, '0')} ${suffix}`
}
