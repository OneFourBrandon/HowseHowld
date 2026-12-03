import {
  BadgeCheck,
  BellRing,
  Camera,
  CarFront,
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
import { Tile } from './ui'
import { useFinish } from './useFinish'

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
export function AttentionRow({ item, onNavigate }: { item: AttentionItem; onNavigate?: () => void }) {
  const { busy, completeOccurrence, confirmSettlement, confirmFundPayment } = useAppData()
  const quick = item.quick
  const working = quick?.type === 'complete' ? busy === `complete:${quick.occurrenceId}`
    : quick?.type === 'confirm-settlement' ? busy === `settlement:${quick.settlementId}`
      : quick?.type === 'confirm-fund' ? busy === `fund:${quick.paymentId}` : false

  // The shared handlers report failures in the toast, and the row comes back.
  const finish = useFinish(async () => {
    if (quick?.type === 'complete') await completeOccurrence(quick.occurrenceId)
    if (quick?.type === 'confirm-settlement') await confirmSettlement(quick.settlementId, true)
    if (quick?.type === 'confirm-fund') await confirmFundPayment(quick.paymentId, true)
  })

  return (
    <div className={cn('sl-row', finish.leaving && 'opacity-40 transition-opacity')}>
      <Tile tone={item.tone}><AttentionIcon item={item} /></Tile>
      <Link className="min-w-0 rounded-md" to={item.href} onClick={onNavigate}>
        <span className="sl-cell-main">{item.title}</span>
        <span className="sl-cell-sub">{item.detail}</span>
      </Link>
      {quick ? (
        <button
          type="button"
          className="sl-btn sl-btn-act-soft sl-btn-sm"
          aria-label={`${quick.label}: ${item.title}`}
          disabled={working || finish.leaving}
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
