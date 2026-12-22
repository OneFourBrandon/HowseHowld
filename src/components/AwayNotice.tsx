import { absenceOf, awayDay, awayMembers } from '../lib/away'
import { dateKeyInTimeZone } from '../lib/utils'
import { useAppData } from '../state/AppDataContext'
import { Avatar, Button } from './ui'

/** Who is away and until when, with the way back for you. Renders nothing when everyone is home. */
export function AwayNotice({ now, onChangeDates }: { now: number; onChangeDates: () => void }) {
  const { data, busy, comeBack } = useAppData()
  const today = dateKeyInTimeZone(new Date(now), data.household.timezone)
  const people = awayMembers(data.members, today, data.household.currentMemberId)
  if (!people.length) return null
  const nobodyHome = data.members.filter(member => member.active).every(member => absenceOf(member, today) === 'away')

  return (
    <section aria-label="Who is away" className="min-w-0 rounded-2xl border border-(--line) bg-(--surface-strong) p-4 max-[640px]:p-3">
      <ul className="grid gap-3">
        {people.map(member => {
          const isMe = member.id === data.household.currentMemberId
          const planned = absenceOf(member, today) === 'planned'
          const who = isMe ? 'You’re' : `${member.displayName} is`
          return (
            <li key={member.id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2.5">
              <Avatar initials={member.initials} color={member.color} imageUrl={member.avatarUrl} size="sm" />
              <div className="min-w-40 flex-1">
                <strong className="block text-[.94rem] leading-snug">
                  {planned ? `${who} away from ${awayDay(member.awayFrom!)}` : `${who} away`}
                </strong>
                <span className="block text-[.8rem] text-(--muted)">
                  Back {awayDay(member.backOn!)}
                  {isMe && (nobodyHome ? ' · Everyone is away, so chores are paused' : ' · Your chores are covered until then')}
                </span>
              </div>
              {isMe && (
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" size="sm" variant="ghost" disabled={busy === 'away'} onClick={onChangeDates}>Change dates</Button>
                  <Button type="button" size="sm" variant="secondary" disabled={busy === 'away'} onClick={() => void comeBack().catch(() => {})}>
                    {planned ? 'Not going' : 'I’m back'}
                  </Button>
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
