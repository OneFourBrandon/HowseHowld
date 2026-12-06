import { useMemo, useState } from 'react'
import { useAppData } from '../state/AppDataContext'
import { loadAllAuditEvents } from './api'
import {
  type HistoryArea,
  HISTORY_AREAS,
  SNAPSHOT_AUDIT_LIMIT,
  downloadTextFile,
  groupHistoryByDay,
  historyCsv,
  historyEntries,
  historyPage,
} from './history'
import { dateKeyInTimeZone } from './utils'

/**
 * The Settings history for either design: entries folded and filtered, one page at a
 * time, grouped by day, plus the full CSV download.
 */
export function useHistory() {
  const { data, demoMode } = useAppData()
  const timeZone = data.household.timezone
  const [area, setAreaState] = useState<'all' | HistoryArea>('all')
  const [page, setPage] = useState(0)
  const [downloading, setDownloading] = useState(false)
  const [downloadError, setDownloadError] = useState('')

  const entries = useMemo(() => historyEntries(data.auditEvents, timeZone), [data.auditEvents, timeZone])
  // Only offer the areas that have something in them.
  const areas = useMemo(() => {
    const present = new Set(entries.map(entry => entry.area))
    return HISTORY_AREAS.filter(option => present.has(option.value))
  }, [entries])
  // An area can leave the latest changes after a reload; the filter then falls back to All.
  const shown = areas.some(option => option.value === area) ? area : 'all'
  const filtered = useMemo(
    () => (shown === 'all' ? entries : entries.filter(entry => entry.area === shown)),
    [shown, entries],
  )
  const current = historyPage(filtered, page)
  const days = groupHistoryByDay(current.items)

  const download = async () => {
    setDownloadError('')
    setDownloading(true)
    try {
      const rows = demoMode ? data.auditEvents : await loadAllAuditEvents(data.household.id)
      const today = dateKeyInTimeZone(new Date(), timeZone)
      downloadTextFile(`howsehowld-history-${today}.csv`, historyCsv(rows, data.members, timeZone))
    } catch (cause) {
      setDownloadError(cause instanceof Error ? cause.message : 'The history could not be downloaded.')
    } finally {
      setDownloading(false)
    }
  }

  return {
    timeZone,
    area: shown,
    areas,
    setArea: (next: 'all' | HistoryArea) => {
      setAreaState(next)
      setPage(0)
    },
    days,
    page: current.page,
    pageCount: current.pageCount,
    first: current.first,
    last: current.last,
    total: current.total,
    hasAny: entries.length > 0,
    previous: () => setPage(current.page - 1),
    next: () => setPage(current.page + 1),
    /** The snapshot holds only the newest changes; older ones are in the CSV. */
    truncated: data.auditEvents.length >= SNAPSHOT_AUDIT_LIMIT,
    download,
    downloading,
    downloadError,
  }
}
