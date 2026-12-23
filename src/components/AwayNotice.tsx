import { useEffect, useRef } from 'react'
import { absenceOf, awayDay, awayMembers, tripEffect } from '../lib/away'
import { listNames } from '../lib/chores'
import { memberOrFormer } from '../lib/members'
import { dateKeyInTimeZone } from '../lib/utils'
import { useAppData } from '../state/AppDataContext'
import { Avatar, Button } from './ui'

/**
 * Who is away and until when. Renders nothing when everyone is home. With
 * `onChangeDates` it also has the way back for you.
 */
export function AwayNotice({ now, onChangeDates }: { now: number; onChangeDates?: () => void }) {
  const { data, busy } = useAppData()
  const today = dateKeyInTimeZone(new Date(now), data.household.timezone)
  const people = awayMembers(data.members, today, data.household.currentMemberId)
  if (!people.length) return null
  const nobodyHome = data.members.filter(member => member.active).every(member => absenceOf(member, today) === 'away')

  return (
    <section id="away-notice" tabIndex={-1} aria-label="Who is away" className="min-w-0 outline-none rounded-2xl border border-(--line) bg-(--surface-strong) p-4 max-[640px]:p-3">
      <ul className="grid gap-3">
        {people.map(member => {
          const isMe = member.id === data.household.currentMemberId
          const planned = absenceOf(member, today) === 'planned'
          const who = isMe ? 'You’re' : `${member.displayName} is`
          const effect = isMe ? tripEffect(data, member, now) : undefined
          const covering = [...new Set(effect?.covered.map(occurrence => occurrence.assigneeId))]
            .filter(id => id !== member.id)
            .map(id => memberOrFormer(data.members, id).displayName)
          const cover = isMe && nobodyHome ? 'Everyone is away, so chores are paused'
            : covering.length ? `${listNames(covering)} ${covering.length === 1 ? 'is' : 'are'} covering for you`
              : undefined
          return (
            <li key={member.id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2.5">
              <Avatar initials={member.initials} color={member.color} imageUrl={member.avatarUrl} size="sm" />
              <div className="min-w-40 flex-1">
                <strong className="block text-[.94rem] leading-snug">
                  {planned ? `${who} away from ${awayDay(member.awayFrom!)}` : `${who} away`}
                </strong>
                <span className="block text-[.8rem] text-(--muted)">
                  Back {awayDay(member.backOn!)}{cover && ` · ${cover}`}
                </span>
                {effect && effect.staying.length > 0 && (
                  <span className="mt-0.5 block text-[.8rem] font-semibold text-(--ink)">
                    Still yours to do: {effect.staying.map(occurrence => occurrence.taskTitle).join(', ')}
                  </span>
                )}
              </div>
              {isMe && onChangeDates && (
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" size="sm" variant="ghost" disabled={busy === 'away'} onClick={onChangeDates}>Change dates</Button>
                  <ComeBackButton label={planned ? 'Not going' : 'I’m back'} />
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function ComeBackButton({ label }: { label: string }) {
  const { busy, comeBack } = useAppData()
  const pressed = useRef(false)
  // It disappears once you are back, so keyboard focus moves to the button that replaces it.
  useEffect(() => () => {
    if (pressed.current) document.getElementById('going-away')?.focus()
  }, [])
  return (
    <Button
      type="button"
      size="sm"
      variant="secondary"
      disabled={busy === 'away'}
      onClick={() => {
        pressed.current = true
        void comeBack().catch(() => { pressed.current = false })
      }}
    >
      {label}
    </Button>
  )
}
