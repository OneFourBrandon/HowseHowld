import { CalendarDays, ChevronLeft, ChevronRight, Download, History, House, ListChecks, Wallet } from 'lucide-react'
import { cn } from '../lib/cn'
import { type HistoryArea, SNAPSHOT_AUDIT_LIMIT, historyDayLabel, historyDetail } from '../lib/history'
import { useHistory } from '../lib/useHistory'
import { useAppData } from '../state/AppDataContext'
import type { Tone } from './tone'
import { Empty, Face, Panel, Segmented, Tile } from './ui'
import { useHouse } from './useHouse'

const areaLook: Record<HistoryArea, { icon: typeof History; tone: Tone }> = {
  chores: { icon: ListChecks, tone: 'moss' },
  money: { icon: Wallet, tone: 'brass' },
  calendar: { icon: CalendarDays, tone: 'steel' },
  house: { icon: House, tone: 'iris' },
}

/** Settings → History: a page of changes at a time, grouped by day, with the full record as a CSV. */
export function HistoryPanel() {
  const { data } = useAppData()
  const { today } = useHouse()
  const history = useHistory()

  return (
    <Panel
      flush
      title="Recent changes"
      note="What was changed in the house, and by whom"
      tools={history.hasAny && (
        <button type="button" className="sl-btn sl-btn-secondary sl-btn-sm" disabled={history.downloading} onClick={() => void history.download()}>
          <Download size={14} /> {history.downloading ? 'Preparing…' : 'Download CSV'}
        </button>
      )}
    >
      {history.areas.length > 1 && (
        // A phone scrolls the filters sideways rather than wrapping them.
        <div className="overflow-x-auto px-(--sl-pad) pb-2 [scrollbar-width:none]">
          <Segmented
            label="Show changes to"
            value={history.area}
            onChange={history.setArea}
            options={[{ value: 'all', label: 'All' }, ...history.areas]}
          />
        </div>
      )}
      {history.downloadError && <p className="px-(--sl-pad) pb-2 text-(--sl-brick)" role="alert">{history.downloadError}</p>}

      {history.hasAny ? (
        <div className="pb-1.5" aria-live="polite">
          {history.days.map((day, index) => (
            <section key={day.dayKey} aria-label={historyDayLabel(day.dayKey, today)}>
              <h3 className={cn('sl-subhead', index > 0 && 'border-t border-(--sl-line)')}>{historyDayLabel(day.dayKey, today)}</h3>
              <div className="sl-rows">
                {day.entries.map(entry => {
                  const actor = data.members.find(member => member.id === entry.actorMemberId)
                  const look = areaLook[entry.area]
                  return (
                    <div className="sl-row" key={entry.key}>
                      <Tile tone={look.tone}><look.icon size={17} strokeWidth={1.75} /></Tile>
                      <div className="min-w-0">
                        <span className="sl-cell-main">{entry.title}</span>
                        <span className="sl-cell-sub">{historyDetail(entry, data.members, history.timeZone)}</span>
                      </div>
                      {actor ? <Face member={actor} size={28} /> : <span aria-hidden="true" />}
                    </div>
                  )
                })}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <Empty icon={<History size={22} strokeWidth={1.75} />} title="Nothing has been changed yet" />
      )}

      {history.pageCount > 1 && (
        <nav className="flex items-center justify-between gap-3 border-t border-(--sl-line) px-(--sl-pad) py-2.5" aria-label="History pages">
          <span className="sl-meta sl-num" aria-live="polite">{history.first}–{history.last} of {history.total}</span>
          <div className="flex items-center gap-1.5">
            <button type="button" className="sl-icon-btn sl-icon-btn-filled" disabled={history.page === 0} onClick={history.previous} aria-label="Newer changes">
              <ChevronLeft size={19} strokeWidth={1.75} />
            </button>
            <span className="sl-meta sl-num min-w-16 text-center">Page {history.page + 1} of {history.pageCount}</span>
            <button type="button" className="sl-icon-btn sl-icon-btn-filled" disabled={history.page >= history.pageCount - 1} onClick={history.next} aria-label="Older changes">
              <ChevronRight size={19} strokeWidth={1.75} />
            </button>
          </div>
        </nav>
      )}
      {history.truncated && (
        <p className="sl-meta border-t border-(--sl-line) px-(--sl-pad) py-3">
          Showing the latest {SNAPSHOT_AUDIT_LIMIT} changes. The CSV has the full history.
        </p>
      )}
    </Panel>
  )
}
