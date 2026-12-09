import { ChevronLeft, ChevronRight, Download, History } from 'lucide-react'
import { cn } from '../lib/cn'
import { SNAPSHOT_AUDIT_LIMIT, historyDayLabel, historyDetail } from '../lib/history'
import { useHistory } from '../lib/useHistory'
import { dateKeyInTimeZone } from '../lib/utils'
import { useAppData } from '../state/AppDataContext'
import { Avatar, Button, Card, SectionHeader } from './ui'

/** Settings → audit history for the classic design: one page at a time, grouped by day, with the full record as a CSV. */
export function AuditHistory() {
  const { data } = useAppData()
  const history = useHistory()
  const today = dateKeyInTimeZone(new Date(), history.timeZone)

  return (
    <section>
      <SectionHeader
        eyebrow="TRANSPARENCY"
        title="Recent audit history"
        action={history.hasAny && (
          <Button size="sm" variant="secondary" className="shrink-0 whitespace-nowrap" disabled={history.downloading} onClick={() => void history.download()}>
            <Download size={15} /> {history.downloading ? 'Preparing…' : 'Download CSV'}
          </Button>
        )}
      />
      {history.areas.length > 1 && (
        <div className="mb-3 flex gap-1.5 overflow-x-auto pb-1" role="group" aria-label="Show changes to">
          {[{ value: 'all' as const, label: 'All' }, ...history.areas].map(option => (
            <button
              key={option.value}
              type="button"
              aria-pressed={history.area === option.value}
              onClick={() => history.setArea(option.value)}
              className={cn(
                'shrink-0 rounded-full border border-(--line) px-3 py-2 text-xs font-semibold',
                history.area === option.value ? 'bg-(--forest) text-white' : 'bg-(--surface) text-(--ink)',
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
      )}
      {history.downloadError && <p className="mb-3 text-sm text-(--coral)" role="alert">{history.downloadError}</p>}
      <Card className="audit-list p-0">
        {!history.hasAny && <p className="p-4 text-sm text-(--muted)">Nothing has been changed yet.</p>}
        <div aria-live="polite">
          {history.days.map((day, index) => (
            <div key={day.dayKey} role="group" aria-label={historyDayLabel(day.dayKey, today)}>
              <h3 className={cn('px-1 pt-3 pb-1 text-[.72rem] font-extrabold tracking-[.06em] text-(--muted) uppercase', index > 0 && 'border-t border-(--line)')}>
                {historyDayLabel(day.dayKey, today)}
              </h3>
              {day.entries.map(entry => {
                const actor = data.members.find(member => member.id === entry.actorMemberId)
                return (
                  <div className="audit-row grid min-h-16 grid-cols-[auto_1fr_auto] items-center gap-2.25 border-t border-(--line) px-1 first-of-type:border-t-0" key={entry.key}>
                    <div className="audit-icon grid h-7.75 w-7.75 place-items-center rounded-[.4375rem] bg-[#efeee8] text-(--muted) dark:bg-(--sage-2)"><History size={16} /></div>
                    <div className="min-w-0">
                      <strong className="block text-sm leading-snug font-semibold">{entry.title}</strong>
                      <span className="mt-1 block text-xs leading-relaxed text-(--muted)">{historyDetail(entry, data.members, history.timeZone)}</span>
                    </div>
                    {actor ? <Avatar initials={actor.initials} color={actor.color} imageUrl={actor.avatarUrl} size="sm" /> : <span aria-hidden="true" />}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
        {history.pageCount > 1 && (
          <nav className="flex items-center justify-between gap-3 border-t border-(--line) px-1 pt-3" aria-label="History pages">
            <span className="text-xs text-(--muted)">{history.first}–{history.last} of {history.total}</span>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="ghost" disabled={history.page === 0} onClick={history.previous} aria-label="Newer changes">
                <ChevronLeft size={16} />
              </Button>
              <span className="text-xs text-(--muted)">Page {history.page + 1} of {history.pageCount}</span>
              <Button size="sm" variant="ghost" disabled={history.page >= history.pageCount - 1} onClick={history.next} aria-label="Older changes">
                <ChevronRight size={16} />
              </Button>
            </div>
          </nav>
        )}
        {history.truncated && (
          <p className="border-t border-(--line) px-1 pt-3 text-xs text-(--muted)">
            Showing the latest {SNAPSHOT_AUDIT_LIMIT} changes. The CSV has the full history.
          </p>
        )}
      </Card>
    </section>
  )
}
