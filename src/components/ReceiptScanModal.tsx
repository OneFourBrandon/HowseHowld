import { useEffect, useMemo, useRef, useState } from 'react'
import { Camera, ImagePlus, LoaderCircle, RefreshCw } from 'lucide-react'
import { cn } from '../lib/cn'
import { EXPENSE_CATEGORIES } from '../lib/expenseCategories'
import { memberOrFormer } from '../lib/members'
import { draftFromScan, type ReceiptDraft, type ReceiptScan, ROUNDING_CENTS, splitReceipt } from '../lib/receipt'
import { type PreparedReceipt, prepareReceipt } from '../lib/receiptPhoto'
import { cents, formatMoney, splitEvenly } from '../lib/utils'
import { useAppData } from '../state/AppDataContext'
import type { ExpenseCategory } from '../types'
import { MoneyInput, ReceiptBoard } from './ReceiptBoard'
import { ReceiptAiForm, useReceiptAi } from './ReceiptAiSettings'
import { Avatar, Button, Modal } from './ui'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'Could not read the receipt. Try again.')

/** Photo, then the AI's reading of it, then who had what. Posts an ordinary shared purchase. */
export function ReceiptScanModal({ onClose }: { onClose: () => void }) {
  const { data, scanReceipt } = useAppData()
  const isOwner = data.members.find(member => member.id === data.household.currentMemberId)?.role === 'owner'
  const { receiptAi, failed, retry } = useReceiptAi()
  const [photo, setPhoto] = useState<PreparedReceipt>()
  const [scan, setScan] = useState<ReceiptScan>()
  const [reading, setReading] = useState(false)
  const [error, setError] = useState('')
  const [leaving, setLeaving] = useState<'close' | 'retake'>()
  // Only the latest photo counts, not one that was cancelled or replaced.
  const attempt = useRef(0)
  const [photoUrl, setPhotoUrl] = useState<string>()
  useEffect(() => {
    if (!photo) return
    const url = URL.createObjectURL(photo.file)
    setPhotoUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [photo])

  const read = async (prepared: PreparedReceipt) => {
    const mine = ++attempt.current
    setError('')
    setReading(true)
    try {
      const result = await scanReceipt(prepared)
      if (mine !== attempt.current) return
      if (result.items.length) setScan(result)
      else setError('No items were found in this photo. Try again with the whole receipt flat and in focus.')
    } catch (cause) {
      if (mine === attempt.current) setError(messageOf(cause))
    } finally {
      if (mine === attempt.current) setReading(false)
    }
  }
  const choose = async (file?: File) => {
    if (!file) return
    const mine = ++attempt.current
    setError('')
    setReading(true)
    try {
      const prepared = await prepareReceipt(file)
      if (mine !== attempt.current) return
      setPhoto(prepared)
      await read(prepared)
    } catch (cause) {
      if (mine !== attempt.current) return
      setError(messageOf(cause))
      setReading(false)
    }
  }
  const startOver = () => {
    attempt.current += 1
    setPhoto(undefined)
    setPhotoUrl(undefined)
    setScan(undefined)
    setReading(false)
    setError('')
    setLeaving(undefined)
  }
  // A stray tap outside must not lose the work. Closing asks first once there is some.
  const requestClose = () => (scan ? setLeaving('close') : onClose())

  return (
    <Modal
      open
      onClose={requestClose}
      title="Scan a receipt"
      description={scan ? 'Put each item on the people who had it.' : 'Take a photo and the items, discounts and tax are read for you.'}
      className={cn(
        'flex h-auto max-h-[calc(100dvh-2rem)]! flex-col overflow-hidden! p-0!',
        scan ? 'w-[min(72rem,100%)] min-[56.25rem]:h-[calc(100dvh-2rem)]' : 'w-[min(36rem,100%)]',
      )}
      headerClassName="mb-0! shrink-0 px-5 pt-5 pb-3.5"
    >
      {scan && photo && photoUrl ? (
        <AssignReceipt
          scan={scan}
          photo={photo}
          photoUrl={photoUrl}
          leaving={leaving !== undefined}
          onStay={() => setLeaving(undefined)}
          onLeave={leaving === 'retake' ? startOver : onClose}
          onRetake={() => setLeaving('retake')}
          onPosted={onClose}
        />
      ) : (
        <div className="grid min-h-0 gap-4 overflow-y-auto px-5 pt-1 pb-6">
          {receiptAi === undefined ? (
            failed
              ? <p role="alert" className="text-sm text-(--coral)">Could not check if scanning is set up. <button type="button" className="border-0 bg-transparent p-0 font-semibold underline" onClick={retry}>Try again</button></p>
              : <p className="flex items-center gap-2 text-sm text-(--muted)"><LoaderCircle className="animate-spin" size={16} /> Checking the setup…</p>
          ) : !receiptAi?.ready && !isOwner ? (
            <p className="text-sm text-(--muted)">Receipt scanning is not set up yet. Ask the admin to add an API key under Settings, Receipt scanning.</p>
          ) : !receiptAi?.ready ? (
            <>
              <p className="text-sm text-(--muted)">First, add an API key for the house. You only do this once, and you can change it later in Settings.</p>
              <ReceiptAiForm />
            </>
          ) : (
            <>
              {reading && !photoUrl && (
                <p className="flex items-center gap-2 text-sm text-(--muted)" role="status"><LoaderCircle className="animate-spin" size={16} /> Opening the photo…</p>
              )}
              {photoUrl && (
                <div className="relative overflow-hidden rounded-xl border border-(--line) bg-(--sage-2)">
                  <img className={cn('mx-auto max-h-[50dvh] object-contain', reading && 'opacity-60')} src={photoUrl} alt="Your receipt" />
                  {reading && (
                    <div className="absolute inset-0 grid place-items-center" role="status">
                      <span className="inline-flex items-center gap-2 rounded-full bg-(--surface-strong) px-4 py-2.5 text-sm font-semibold text-(--ink) shadow-lg">
                        <LoaderCircle className="animate-spin" size={17} /> Reading the receipt…
                      </span>
                    </div>
                  )}
                </div>
              )}
              {error && <p role="alert" className="text-sm text-(--coral)">{error}</p>}
              {reading ? (
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs text-(--muted)">A long receipt can take a minute or two.</p>
                  <Button type="button" size="sm" variant="ghost" onClick={startOver}>Cancel</Button>
                </div>
              ) : (
                <div className="grid gap-2">
                  {photo && error && <Button type="button" onClick={() => void read(photo)}><RefreshCw size={17} /> Read it again</Button>}
                  <PhotoButton primary={!photo} camera onPhoto={choose}><Camera size={18} /> Take a photo</PhotoButton>
                  <PhotoButton onPhoto={choose}><ImagePlus size={18} /> Choose a photo</PhotoButton>
                  {!photo && <p className="mt-1 text-center text-xs text-(--muted)">Works best with the whole receipt flat, well lit and filling the frame.</p>}
                </div>
              )}
            </>
          )}
        </div>
      )}
      <span className="sr-only" aria-live="polite">{scan ? `${scan.items.length} items found` : ''}</span>
    </Modal>
  )
}

function PhotoButton({ primary = false, camera = false, onPhoto, children }: {
  primary?: boolean
  /** Opens the camera straight away on a phone. */
  camera?: boolean
  onPhoto: (file?: File) => Promise<void>
  children: React.ReactNode
}) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <input
        ref={input}
        className="hidden"
        type="file"
        accept="image/*"
        capture={camera ? 'environment' : undefined}
        tabIndex={-1}
        aria-hidden="true"
        onChange={event => {
          void onPhoto(event.target.files?.[0])
          event.target.value = ''
        }}
      />
      <Button type="button" variant={primary ? 'primary' : 'secondary'} onClick={() => input.current?.click()}>{children}</Button>
    </>
  )
}

function AssignReceipt({ scan, photo, photoUrl, leaving, onStay, onLeave, onRetake, onPosted }: {
  scan: ReceiptScan
  photo: PreparedReceipt
  photoUrl: string
  leaving: boolean
  onStay: () => void
  onLeave: () => void
  onRetake: () => void
  onPosted: () => void
}) {
  const { data, busy, addExpense } = useAppData()
  const members = data.members.filter(member => member.active)
  const [draft, setDraft] = useState<ReceiptDraft>(() => draftFromScan(scan))
  const [title, setTitle] = useState(scan.merchant ?? '')
  const [category, setCategory] = useState<ExpenseCategory>(scan.category)
  const [payers, setPayers] = useState(() => new Set([data.household.currentMemberId]))
  const [spreadDifference, setSpreadDifference] = useState<number>()
  const split = useMemo(() => splitReceipt(draft), [draft])
  const posting = busy === 'expense:new'

  const difference = split.differenceCents
  const mismatch = Math.abs(difference) > ROUNDING_CENTS && spreadDifference !== difference
  const foreign = scan.currency && scan.currency !== data.household.currency ? scan.currency : null
  const negative = split.shares.find(share => share.amountCents < 0)
  const unassigned = split.unassignedIds.length
  const unpriced = split.unpricedIds.length
  const problem = !draft.items.length ? 'Add at least one item.'
    : unpriced ? `${unpriced} ${unpriced === 1 ? 'item needs' : 'items need'} a price.`
      : unassigned ? `${unassigned} ${unassigned === 1 ? 'item has' : 'items have'} nobody on ${unassigned === 1 ? 'it' : 'them'} yet.`
        : split.totalCents <= 0 ? 'The total has to be more than zero.'
          : negative ? `${memberOrFormer(data.members, negative.memberId).displayName}’s part is below zero. Check the discounts.`
            : mismatch ? 'The items do not add up to the total yet.'
              : !payers.size ? 'Choose who paid.'
                : !title.trim() ? 'Give the purchase a name.' : ''

  const post = async () => {
    if (problem || posting) return
    try {
      await addExpense({
        title: title.trim(),
        category,
        amountCents: cents(split.totalCents),
        payers: splitEvenly(split.totalCents, [...payers]).filter(share => share.amountCents > 0),
        beneficiaries: split.shares.filter(share => share.amountCents > 0),
        receipt: photo.file,
      })
      onPosted()
    } catch { /* The shared handler shows the error; the work stays on screen. */ }
  }

  return (
    <>
      <ReceiptBoard photoUrl={photoUrl} draft={draft} split={split} members={members} onChange={setDraft}>
        <section className="grid gap-3 border-t border-(--line) pt-4" aria-label="Total">
          {foreign && (
            <p className="rounded-lg bg-(--gold-soft) p-3 text-[.8rem] text-(--ink)">
              This receipt is in {foreign}. Set the total to what it came to in {data.household.currency} and the difference is spread over the items.
            </p>
          )}
          <div className="flex items-center justify-between gap-3">
            <strong className="text-[.95rem]">Total paid</strong>
            <MoneyInput className="w-32 font-bold" label="Total paid" value={split.totalCents} onChange={totalCents => setDraft(current => ({ ...current, totalCents }))} />
          </div>
          {difference !== 0 && !mismatch && (
            <p className="text-[.76rem] text-(--muted)">
              The items come to {formatMoney(split.itemsTotalCents)}. The {formatMoney(Math.abs(difference))} difference is spread over them.
            </p>
          )}
          {mismatch && draft.items.length > 0 && (
            <div role="alert" className="grid gap-2.5 rounded-lg bg-(--coral-soft) p-3 text-[.82rem]">
              <p>
                The items, tax and discounts come to {formatMoney(split.itemsTotalCents)}, but the total is {formatMoney(split.totalCents)}.
                Check for a wrong or missing price, or:
              </p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="secondary" onClick={() => setDraft(current => ({ ...current, totalCents: null }))}>Use {formatMoney(split.itemsTotalCents)}</Button>
                <Button type="button" size="sm" variant="secondary" onClick={() => setSpreadDifference(difference)}>Spread the {formatMoney(Math.abs(difference))}</Button>
              </div>
            </div>
          )}
        </section>

        <section className="grid gap-2" aria-label="Who owes what">
          <h3 className="text-[1rem] font-[720]">Who owes what</h3>
          {split.shares.length === 0 && <p className="text-[.82rem] text-(--muted)">Nobody is on an item yet.</p>}
          {members.filter(member => split.shares.some(share => share.memberId === member.id)).map(member => {
            const count = draft.items.filter(item => item.memberIds.includes(member.id)).length
            return (
              <div key={member.id} className="flex min-h-10 items-center gap-2.5">
                <Avatar className="size-7! text-[.62rem]!" initials={member.initials} color={member.color} imageUrl={member.avatarUrl} size="sm" />
                <span className="min-w-0 flex-1 text-[.88rem]">{member.displayName} <span className="text-[.76rem] text-(--muted)">{count} {count === 1 ? 'item' : 'items'}</span></span>
                <strong className="text-[.92rem] tabular-nums" data-testid={`share-${member.id}`}>{formatMoney(split.shares.find(share => share.memberId === member.id)!.amountCents)}</strong>
              </div>
            )
          })}
        </section>

        <fieldset className="grid gap-2">
          <legend className="mb-2 text-[1rem] font-[720] text-(--ink)">Who paid the store?</legend>
          <div className="flex flex-wrap gap-2">
            {members.map(member => {
              const paid = payers.has(member.id)
              return (
                <label key={member.id} className={cn('inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-full border border-(--line-strong) py-1 pr-3.5 pl-3 text-[.84rem] font-semibold text-(--ink)', paid && 'border-(--forest-2) bg-(--sage-2)')}>
                  <input
                    className="size-4!"
                    type="checkbox"
                    checked={paid}
                    onChange={() => setPayers(current => {
                      const next = new Set(current)
                      if (!next.delete(member.id)) next.add(member.id)
                      return next
                    })}
                  />
                  {member.displayName}
                </label>
              )
            })}
          </div>
          {payers.size > 1 && <p className="text-[.76rem] text-(--muted)">They paid equal parts. You can change that on the purchase afterwards.</p>}
        </fieldset>

        <div className="grid grid-cols-2 gap-3 text-[.78rem] font-semibold text-(--muted) max-[420px]:grid-cols-1">
          <label className="grid gap-1">Name
            <input className="mt-0!" value={title} maxLength={160} placeholder="Groceries" onChange={event => setTitle(event.target.value)} />
          </label>
          <label className="grid gap-1">Purchase type
            <select className="mt-0!" value={category} onChange={event => setCategory(event.target.value as ExpenseCategory)}>
              {EXPENSE_CATEGORIES.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
        </div>
      </ReceiptBoard>

      <div data-drop-shield="" className="flex min-h-16 shrink-0 flex-wrap items-center justify-end gap-x-3 gap-y-2 border-t border-(--line) bg-(--surface-strong) px-4 py-2.5">
        {leaving ? (
          <>
            <p className="min-w-0 flex-[1_1_6rem] text-[.84rem] font-semibold" role="alert">Throw away this receipt?</p>
            <Button type="button" size="sm" variant="secondary" autoFocus onClick={onStay}>Keep going</Button>
            <Button type="button" size="sm" variant="danger" onClick={onLeave}>Throw away</Button>
          </>
        ) : (
          <>
            <p className="min-w-0 flex-[1_1_6rem] text-[.8rem] text-(--muted)" aria-live="polite">{problem}</p>
            <Button type="button" size="sm" variant="ghost" disabled={posting} onClick={onRetake}>Retake</Button>
            <Button type="button" disabled={Boolean(problem) || posting} onClick={() => void post()}>{posting ? 'Posting…' : `Post ${formatMoney(split.totalCents)}`}</Button>
          </>
        )}
      </div>
    </>
  )
}
