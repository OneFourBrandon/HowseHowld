import type { ReactNode } from 'react'
import { CalendarDays, CarFront, Check, CircleDollarSign, GraduationCap, ListChecks } from 'lucide-react'
import { Link } from 'react-router-dom'
import { cn } from '../lib/cn'
import type { AgendaEntry, AgendaKind } from '../lib/insights'
import { formatMoney } from '../lib/utils'
import type { Member } from '../types'
import { kindTone } from './kinds'
import { Chip, Face, Tile } from './ui'
import { keepTime } from './words'

function KindIcon({ kind, size = 18 }: { kind: AgendaKind; size?: number }) {
  if (kind === 'chore') return <ListChecks size={size} strokeWidth={1.75} />
  if (kind === 'bill') return <CircleDollarSign size={size} strokeWidth={1.75} />
  if (kind === 'class' || kind === 'exam') return <GraduationCap size={size} strokeWidth={1.75} />
  if (kind === 'exit') return <CarFront size={size} strokeWidth={1.75} />
  return <CalendarDays size={size} strokeWidth={1.75} />
}

/** One thing on a day: when, what kind, whose, and where it stands. */
export function AgendaRow({
  entry,
  person,
  action,
  when,
  onPick,
  timeNote,
  next = false,
  leaving = false,
  children,
}: {
  entry: AgendaEntry
  person?: Pick<Member, 'initials' | 'color' | 'avatarUrl' | 'displayName'>
  action?: ReactNode
  /** Shown instead of the time, for rows that sit outside the selected day. */
  when?: string
  onPick?: () => void
  /** A second line under the time, such as when it ends. */
  timeNote?: string
  /** The next thing coming up today. Its time is in ember when it is yours: it is "now". */
  next?: boolean
  /** Dims the row while it is being finished. */
  leaving?: boolean
  /** Extra controls under the title. */
  children?: ReactNode
}) {
  const missed = entry.state === 'missed'
  return (
    <div
      className={cn(
        'sl-row grid-cols-[3.75rem_auto_minmax(0,1fr)_auto] gap-x-3 max-[379px]:grid-cols-[3.5rem_auto_minmax(0,1fr)_auto] max-[379px]:gap-x-2.5',
        leaving && 'opacity-40 transition-opacity',
      )}
      data-agenda-item
    >
      {when && onPick ? (
        <button type="button" className="sl-link sl-num justify-self-start text-(length:--sl-fs-meta)! no-underline" onClick={onPick} aria-label={`Show ${when}`}>{when}</button>
      ) : (
        // A time never breaks between its digits and AM or PM.
        <span className="sl-agenda-time min-w-0">
          <span
            className={cn(
              'sl-num block text-(length:--sl-fs-meta) leading-tight',
              next && entry.mine ? 'font-[620] text-(--sl-ember-text)'
                : next ? 'font-[620] text-(--sl-ink)'
                  : entry.state === 'grace' ? 'font-[600] text-(--sl-brass)' : 'text-(--sl-muted)',
            )}
          >
            {keepTime(entry.timeLabel)}
          </span>
          {timeNote && <span className="sl-num sl-micro mt-0.5 block">{timeNote}</span>}
        </span>
      )}
      <Tile tone={missed ? 'brick' : kindTone[entry.kind]}>
        <KindIcon kind={entry.kind} />
      </Tile>
      <div className="min-w-0">
        <Link className="block rounded-md" to={entry.href}>
          <span className={cn('sl-cell-main', entry.state === 'done' && entry.kind === 'chore' && 'text-(--sl-ink-2)')}>{entry.title}</span>
          <span className="sl-cell-sub">{keepTime(entry.detail)}</span>
        </Link>
        {children}
      </div>
      <span className="sl-row-end">
        {entry.amountCents != null && <span className="sl-num sl-strong text-(length:--sl-fs-row)">{formatMoney(entry.amountCents)}</span>}
        {entry.kind === 'chore' && entry.state === 'done' && <Chip tone="moss"><Check size={13} strokeWidth={2.2} />Done</Chip>}
        {entry.kind === 'exam' && <Chip tone="brick">Exam</Chip>}
        {missed && <Chip tone="brick">Missed</Chip>}
        {entry.state === 'grace' && !action && <Chip tone="brass">Grace period</Chip>}
        {action}
        {person && <Face member={person} size={28} />}
      </span>
    </div>
  )
}
