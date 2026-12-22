import { useEffect, useState } from 'react'
import { absenceOf, awayDay, PLANNED_DAYS, tripEffect, tripPauses } from '../lib/away'
import { addDateKeyDays } from '../lib/chores'
import { dateKeyInTimeZone } from '../lib/utils'
import { useAppData } from '../state/AppDataContext'
import { Button, Modal } from './ui'

/** Says when you leave and when you are back. There is no going away without a return date. */
export function AwayDialog({ onClose }: { onClose: () => void }) {
  const { data, busy, goAway } = useAppData()
  // Keyboard focus goes back to the button that opened this or, when saving
  // replaced that button, to the notice that took its place.
  useEffect(() => {
    const opener = document.activeElement
    return () => {
      const next = opener?.isConnected && opener !== document.body ? opener : document.getElementById('away-notice')
      if (next instanceof HTMLElement) next.focus()
    }
  }, [])
  const [now] = useState(() => Date.now())
  const today = dateKeyInTimeZone(new Date(now), data.household.timezone)
  const me = data.members.find(member => member.id === data.household.currentMemberId)
  const current = me && absenceOf(me, today) ? me : undefined
  // The day you left stays as it was, however many times you change the return date.
  const left = current?.awayFrom && current.awayFrom < today ? current.awayFrom : undefined
  const [from, setFrom] = useState(current?.awayFrom ?? today)
  const [backOn, setBackOn] = useState(current?.backOn ?? '')
  const working = busy === 'away'
  const earliestBack = addDateKeyDays(from > today ? from : today, 1)
  const latestBack = addDateKeyDays(today, 365)
  // What still has to change before the dates can be saved.
  const badStart = !from || (from < today && from !== left)
  const problem = badStart ? 'Choose the day you leave, today or later.'
    : !backOn ? 'Choose the day you’re back.'
      : backOn < earliestBack ? (from < today ? 'Choose a day after today. If you’re home already, use “I’m back”.' : 'The day you’re back has to be after the day you leave.')
        : backOn > latestBack ? 'Choose a day within the next year.'
          : undefined
  const effect = problem ? undefined : tripEffect(data, { awayFrom: from, backOn }, now)
  const pauses = !problem && tripPauses(data, { awayFrom: from, backOn })
  // The last day whose chores exist already. A longer trip has more to come.
  const plannedUntil = addDateKeyDays(today, PLANNED_DAYS)
  const count = (chores: unknown[]) => `${chores.length} of your chores`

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
          if (problem) return
          try {
            await goAway(from, backOn)
            onClose()
          } catch { /* The shared handler shows the error; the dates stay to try again. */ }
        }}
      >
        <label>Leaving
          <input type="date" value={from} min={left ?? today} max={addDateKeyDays(latestBack, -1)} required aria-invalid={badStart} aria-describedby="away-effect" onChange={event => setFrom(event.target.value)} />
        </label>
        <label>Back on
          <input type="date" value={backOn} min={earliestBack} max={latestBack} required aria-invalid={Boolean(backOn && problem && !badStart)} aria-describedby="away-effect" onChange={event => setBackOn(event.target.value)} />
        </label>
        <div id="away-effect" className="col-span-full grid gap-1.5 rounded-lg bg-(--sage-2) p-3 text-[.8rem] leading-normal text-(--muted)" aria-live="polite">
          {problem && <p className={backOn || badStart ? 'font-semibold text-[#99402f] dark:text-(--coral)' : 'font-semibold text-(--ink)'}>{problem}</p>}
          {effect && (
            <div className="grid gap-1 font-semibold text-(--ink)">
              {effect.covered.length > 0 && <p>{count(effect.covered)} will be covered.</p>}
              {effect.waiting.length > 0 && <p>{count(effect.waiting)} will pause, because nobody who does {effect.waiting.length === 1 ? 'it' : 'them'} is home.</p>}
              {effect.staying.length > 0 && <p>Too late to hand over, so still yours: {effect.staying.map(occurrence => occurrence.taskTitle).join(', ')}.</p>}
              {!effect.waiting.length && pauses && <p>Your chores pause on days when nobody who does them is home.</p>}
              {!effect.covered.length && !effect.waiting.length && !effect.staying.length && !pauses && from <= plannedUntil && <p>None of your scheduled chores fall on those days.</p>}
              {backOn > addDateKeyDays(plannedUntil, 1) && <p>Chores after {awayDay(plannedUntil)} aren’t scheduled yet. They’re covered as they come up.</p>}
            </div>
          )}
          <p>When a chore rotates, you take one of their turns later for each one they cover. If everyone who does a chore is away, it pauses.</p>
        </div>
        <div className="modal-actions col-span-full mt-1.5 flex justify-end gap-2.25">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={Boolean(problem) || working}>{working ? 'Saving…' : current ? 'Save dates' : 'Go away'}</Button>
        </div>
      </form>
    </Modal>
  )
}
