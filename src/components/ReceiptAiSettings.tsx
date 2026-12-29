import { useEffect, useId, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { RECEIPT_PROVIDERS, type ReceiptProvider } from '../lib/receipt'
import { useAppData } from '../state/AppDataContext'
import { Button, SectionHeader } from './ui'

const providers = Object.keys(RECEIPT_PROVIDERS) as ReceiptProvider[]

/** Loads the saved setup once. A failure can be retried. */
// oxlint-disable-next-line react/only-export-components -- the scan dialog waits on the same setup
export function useReceiptAi() {
  const { receiptAi, loadReceiptAi } = useAppData()
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const loaded = receiptAi !== undefined
  useEffect(() => {
    if (loaded) return
    let current = true
    loadReceiptAi().catch(() => { if (current) setFailed(true) })
    return () => { current = false }
  }, [attempt, loadReceiptAi, loaded])
  return { receiptAi, failed, retry: () => { setFailed(false); setAttempt(value => value + 1) } }
}

/** Which provider and model read receipts, and the admin's key, which the whole house scans with. */
export function ReceiptAiForm() {
  const { busy, receiptAi, saveReceiptAi, removeReceiptAiKey } = useAppData()
  const [provider, setProvider] = useState<ReceiptProvider>(receiptAi?.provider ?? 'anthropic')
  const { label, keyPrefix, keyUrl, models } = RECEIPT_PROVIDERS[provider]
  const savedModel = receiptAi?.provider === provider ? receiptAi.model : undefined
  const [chosenModel, setChosenModel] = useState<string>()
  const model = models.find(option => option.id === (chosenModel ?? savedModel)) ?? models[0]
  const [key, setKey] = useState('')
  const savedKey = receiptAi?.keys[provider]
  const saving = busy === 'receipt-ai:save'
  const removing = busy === 'receipt-ai:remove'
  const wrongKey = key.trim() !== '' && !key.trim().startsWith(keyPrefix)
  const changed = key.trim() !== '' || model.id !== savedModel
  const keyId = useId()

  return (
    <form
      className="grid gap-4"
      onSubmit={async event => {
        event.preventDefault()
        if (saving || wrongKey || !changed || (!key.trim() && !savedKey)) return
        try {
          await saveReceiptAi({ provider, model: model.id, key: key.trim() || undefined })
          setKey('')
          setChosenModel(undefined)
        } catch { /* The shared handler shows the error. */ }
      }}
    >
      <div className="grid grid-cols-2 gap-3 max-[520px]:grid-cols-1">
        <label>
          AI provider
          <select
            value={provider}
            disabled={saving}
            onChange={event => {
              setProvider(event.target.value as ReceiptProvider)
              setChosenModel(undefined)
              setKey('')
            }}
          >
            {providers.map(id => <option key={id} value={id}>{RECEIPT_PROVIDERS[id].label}</option>)}
          </select>
        </label>
        <label>
          Model
          <select value={model.id} disabled={saving} onChange={event => setChosenModel(event.target.value)}>
            {models.map(option => <option key={option.id} value={option.id}>{option.label}: {option.hint.toLowerCase()}</option>)}
          </select>
        </label>
      </div>
      <div className="grid gap-1.5">
        <label htmlFor={keyId}>{label} API key</label>
        <input
          id={keyId}
          className="mt-0!"
          type="password"
          autoComplete="off"
          data-1p-ignore=""
          data-lpignore="true"
          spellCheck={false}
          disabled={saving}
          value={key}
          aria-invalid={wrongKey}
          placeholder={savedKey ? `Saved, ends in ${savedKey}` : `${keyPrefix}…`}
          onChange={event => setKey(event.target.value)}
        />
        {wrongKey && <p role="alert" className="text-sm text-(--coral)">{label} keys start with {keyPrefix}</p>}
        <p className="text-xs leading-relaxed text-(--muted)">
          The key is stored encrypted and is never shown again. Each photo anyone in the house scans is sent to {label} and billed to this key.{' '}
          <a className="inline-flex items-center gap-1 font-semibold whitespace-nowrap text-(--ink) underline" href={keyUrl} target="_blank" rel="noreferrer">
            Get a key <ExternalLink size={12} />
          </a>
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={saving || removing || wrongKey || !changed || (!key.trim() && !savedKey)}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
        {savedKey && (
          <Button type="button" size="sm" variant="ghost" disabled={saving || removing} onClick={() => void removeReceiptAiKey(provider).catch(() => {})}>
            Remove {label} key
          </Button>
        )}
      </div>
    </form>
  )
}

export function ReceiptAiSettings() {
  const { receiptAi, failed, retry } = useReceiptAi()
  return (
    <section>
      <SectionHeader eyebrow="MONEY" title="Receipt scanning" />
      <div className="grid gap-4">
        <p className="text-sm text-(--muted)">
          Take a photo of a receipt from Money and an AI model reads each item, discount and tax, so you can say who had what.
          Everyone in the house can scan with your key, but only you can see or change this. You can save a key for both providers and switch between them.
        </p>
        {receiptAi !== undefined
          ? <ReceiptAiForm />
          : failed
            ? <p role="alert" className="text-sm text-(--coral)">Could not load this. <button type="button" className="border-0 bg-transparent p-0 font-semibold underline" onClick={retry}>Try again</button></p>
            : <p className="text-sm text-(--muted)">Loading…</p>}
      </div>
    </section>
  )
}
