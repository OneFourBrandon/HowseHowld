import { useState } from 'react'
import { cents } from '../lib/utils'
import { useAppData } from '../state/AppDataContext'
import { Button, SectionHeader } from './ui'

export function PenaltySettings() {
  const { data, busy, updateChorePenalty } = useAppData()
  const saved = data.household.chorePenaltyCents
  const [draft, setDraft] = useState<string | null>(null)
  const saving = busy === 'household:penalty'
  if (saved == null) return null

  const value = draft ?? (saved / 100).toFixed(2)
  const amount = cents(Number(value) * 100)
  const valid = /^\d*\.?\d{0,2}$/.test(value) && amount >= 1 && amount <= 1_000_000

  return <section>
    <SectionHeader eyebrow="HOUSE RULES" title="Missed chore penalty" />
    <form className="grid gap-4" onSubmit={async event => {
      event.preventDefault()
      if (!valid || saving || amount === saved) return
      try {
        await updateChorePenalty(amount)
        setDraft(null)
      } catch { /* The shared handler shows the error. */ }
    }}>
      <p className="text-sm text-(--muted)">
        Every missed chore has the same penalty. The roommate who covers it gets the full amount
        if their claim is approved. Otherwise it is split between everyone except the roommate who missed it.
        Changes apply only to new misses.
      </p>
      <label className="flex flex-wrap items-center justify-between gap-3 text-sm text-(--ink)">
        Amount per miss (CAD)
        <input
          className="mt-0! w-32! text-right tabular-nums"
          type="text"
          inputMode="decimal"
          disabled={saving}
          value={value}
          aria-invalid={!valid}
          onChange={event => setDraft(event.target.value)}
        />
      </label>
      {!valid && <p role="alert" className="text-sm text-(--coral)">Enter $0.01 to $10,000.00 with up to two decimal places.</p>}
      <div className="flex flex-wrap items-center gap-2">
        {draft !== null && <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={() => setDraft(null)}>Cancel</Button>}
        <Button type="submit" size="sm" disabled={saving || !valid || amount === saved}>{saving ? 'Saving…' : 'Save penalty'}</Button>
      </div>
    </form>
  </section>
}
