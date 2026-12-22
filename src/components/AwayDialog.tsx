import { useState } from 'react'
import { HANDOVER_NOTICE_HOURS, absenceOf, canHandOver, isAwayOn } from '../lib/away'
import { addDateKeyDays } from '../lib/chores'
import { dateKeyInTimeZone } from '../lib/utils'
import { useAppData } from '../state/AppDataContext'
import { Button, Modal } from './ui'

/** Says when you leave and when you are back. There is no going away without a return date. */
export function AwayDialog({ onClose }: { onClose: () => void }) {
  const { data, busy, goAway } = useAppData()
  const [now] = useState(() => Date.now())
  const today = dateKeyInTimeZone(new Date(now), data.household.timezone)
  const me = data.members.find(member => member.id === data.household.currentMemberId)
  const current = me && absenceOf(me, today) ? me : undefined
  const [from, setFrom] = useState(current?.awayFrom && current.awayFrom > today ? current.awayFrom : today)
  const [backOn, setBackOn] = useState(current?.backOn ?? '')
  const working = busy === 'away'
  const earliestBack = addDateKeyDays(from || today, 1)
  const latestBack = addDateKeyDays(today, 365)
  const valid = from >= today && backOn >= earliestBack && backOn <= latestBack

  // Counted by owner, so changing the dates of a trip still counts chores already handed over.
  const mine = data.occurrences.filter(occurrence => occurrence.status === 'assigned'
    && (occurrence.coveringForId ?? occurrence.assigneeId) === me?.id
    && isAwayOn({ awayFrom: from, backOn }, occurrence.scheduledDate))
  const moving = mine.filter(occurrence => canHandOver(occurrence, now)).length
  const staying = mine.filter(occurrence => !canHandOver(occurrence, now) && new Date(occurrence.dueAt).getTime() > now)

  return (
    <Modal
      open
      onClose={onClose}
      title={current ? 'Change your dates' : 'Going away'}
      description="Roommates who are home do your chores until you’re back."
    >
      <form
        className="grid grid-cols-2 gap-3.75 max-[640px]:grid-cols-1"
        onSubmit={async event => {
          event.preventDefault()
          if (!valid) return
          try {
            await goAway(from, backOn)
            onClose()
          } catch { /* The shared handler shows the error; the dates stay to try again. */ }
        }}
      >
        <label>Leaving
          <input type="date" value={from} min={today} max={addDateKeyDays(latestBack, -1)} required onChange={event => setFrom(event.target.value)} />
        </label>
        <label>Back on
          <input type="date" value={backOn} min={earliestBack} max={latestBack} required onChange={event => setBackOn(event.target.value)} />
        </label>
        <div className="col-span-full grid gap-1.5 rounded-lg bg-(--sage-2) p-3 text-[.8rem] leading-normal text-(--muted)" aria-live="polite">
          {valid && (
            <p className="font-semibold text-(--ink)">
              {moving === 0 ? 'None of your scheduled chores fall on those days.'
                : `${moving} of your chores will be covered.`}
            </p>
          )}
          <p>When a chore rotates, you take one of their turns later for each one they cover. If everyone who does a chore is away, it pauses.</p>
          {valid && staying.length > 0 && (
            <p>Still yours, due in under {HANDOVER_NOTICE_HOURS} hours: {staying.map(occurrence => occurrence.taskTitle).join(', ')}.</p>
          )}
        </div>
        <div className="modal-actions col-span-full mt-1.5 flex justify-end gap-2.25">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={!valid || working}>{working ? 'Saving…' : current ? 'Save dates' : 'Go away'}</Button>
        </div>
      </form>
    </Modal>
  )
}
