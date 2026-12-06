import { useId, useState } from 'react'
import {
  BadgeCheck,
  BellRing,
  Camera,
  CarFront,
  ChevronDown,
  ChevronRight,
  ListChecks,
  ReceiptText,
  Scale,
  TriangleAlert,
  WalletMinimal,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { cn } from '../lib/cn'
import type { AttentionItem } from '../lib/insights'
import { useAppData } from '../state/AppDataContext'
import { DrawnCheck } from './finish'
import { Faces, Meta, Tile } from './ui'
import { useFinish } from './useFinish'
import { keepTime, listPeople } from './words'

function AttentionIcon({ item }: { item: AttentionItem }) {
  const kind = item.id.split(':')[0]
  const props = { size: 18, strokeWidth: 1.75 }
  if (kind === 'chore') return item.tone === 'brick' ? <TriangleAlert {...props} /> : <ListChecks {...props} />
  if (kind === 'blocking') return <CarFront {...props} />
  if (kind === 'claim-photo') return <Camera {...props} />
  if (kind === 'vote' || kind === 'claim-vote' || kind === 'my-miss') return <Scale {...props} />
  if (kind === 'settlement' || kind === 'fund') return <BadgeCheck {...props} />
  if (kind === 'bill-price') return <ReceiptText {...props} />
  if (kind === 'reminders-off') return <BellRing {...props} />
  return <WalletMinimal {...props} />
}

/** One thing waiting on the signed-in member, with its shortcut when it has one. */
function AttentionRow({ item, onNavigate }: { item: AttentionItem; onNavigate?: () => void }) {
  const { busy, completeOccurrence, confirmSettlement, confirmFundPayment } = useAppData()
  const quick = item.quick
  // The same key the shared handlers use for their busy flag.
  const key = quick?.type === 'complete' ? `complete:${quick.occurrenceId}`
    : quick?.type === 'confirm-settlement' ? `settlement:${quick.settlementId}`
      : quick?.type === 'confirm-fund' ? `fund:${quick.paymentId}` : item.id
  const working = Boolean(quick) && busy === key

  // The shared handlers report failures in the toast, and the row comes back.
  const finish = useFinish(key, async () => {
    if (quick?.type === 'complete') await completeOccurrence(quick.occurrenceId)
    if (quick?.type === 'confirm-settlement') await confirmSettlement(quick.settlementId, true)
    if (quick?.type === 'confirm-fund') await confirmFundPayment(quick.paymentId, true)
  })

  return (
    <div className={cn('sl-row max-sm:grid-cols-[minmax(0,1fr)_auto]', finish.leaving && 'opacity-40 transition-opacity')}>
      {/* On a phone the tile gives its room to the title, so the row stays two lines. */}
      <Tile tone={item.tone} className="max-sm:hidden"><AttentionIcon item={item} /></Tile>
      <Link className="min-w-0 rounded-md" to={item.href} onClick={onNavigate}>
        <span className="sl-cell-main">{item.title}</span>
        <span className="sl-cell-sub"><Meta parts={keepTime(item.detail)} /></span>
      </Link>
      {quick ? (
        <button
          type="button"
          className="sl-btn sl-btn-act-soft sl-btn-sm"
          aria-label={`${quick.label}: ${item.title}`}
          disabled={working || finish.busy}
          data-working={finish.drawing || undefined}
          onClick={finish.start}
        >
          <DrawnCheck size={15} />
          {quick.label}
        </button>
      ) : (
        <Link className="sl-icon-btn sl-icon-btn-sm sl-icon-btn-quiet" to={item.href} onClick={onNavigate} aria-label={`Open ${item.title}`}>
          <ChevronRight size={18} strokeWidth={1.75} />
        </Link>
      )}
    </div>
  )
}

const VOTES = ['vote', 'claim-vote']
const isVote = (item: AttentionItem) => VOTES.includes(item.id.split(':')[0])

/**
 * The list of things waiting on the member. Two or more votes fold into one row
 * that opens in place, so a busy week of reviews does not bury everything else.
 */
export function AttentionList({ items, onNavigate }: { items: AttentionItem[]; onNavigate?: () => void }) {
  const { data } = useAppData()
  const [open, setOpen] = useState(false)
  const listId = useId()
  const votes = items.filter(isVote)
  if (votes.length < 2) return <>{items.map(item => <AttentionRow key={item.id} item={item} onNavigate={onNavigate} />)}</>

  // Whose chore each vote is about: the roommate who missed it, or the one claiming to have covered it.
  const people = [...new Set(votes.map(item => {
    const [kind, id] = item.id.split(':')
    return kind === 'vote'
      ? data.infractions.find(infraction => infraction.id === id)?.memberId
      : data.choreClaims.find(claim => claim.id === id)?.claimerId
  }))].map(id => data.members.find(member => member.id === id)).filter((member): member is NonNullable<typeof member> => Boolean(member))
  const first = items.indexOf(votes[0])

  return (
    <>
      {items.map((item, index) => {
        if (isVote(item) && index !== first) return null
        if (!isVote(item)) return <AttentionRow key={item.id} item={item} onNavigate={onNavigate} />
        return (
          <div key="votes">
            <button
              type="button"
              className="sl-row w-full max-sm:grid-cols-[minmax(0,1fr)_auto]"
              aria-expanded={open}
              aria-controls={listId}
              onClick={() => setOpen(shown => !shown)}
            >
              <Tile tone="brass" className="max-sm:hidden"><Scale size={18} strokeWidth={1.75} /></Tile>
              <span className="min-w-0">
                <span className="sl-cell-main">{votes.length} votes to cast</span>
                <span className="sl-cell-sub">{people.length ? listPeople(people) : 'Missed chores and cover claims'}</span>
              </span>
              <span className="flex items-center gap-2">
                <Faces members={people} size={28} />
                <ChevronDown size={18} strokeWidth={1.75} className={cn('text-(--sl-muted) transition-transform', open && 'rotate-180')} aria-hidden="true" />
              </span>
            </button>
            <div id={listId} className="sl-rows sl-subrows" hidden={!open}>
              {votes.map(vote => <AttentionRow key={vote.id} item={vote} onNavigate={onNavigate} />)}
            </div>
          </div>
        )
      })}
    </>
  )
}
