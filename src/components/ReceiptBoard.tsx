import { type CSSProperties, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { DndContext, DragOverlay, type CollisionDetection, PointerSensor, useDraggable, useDroppable, useSensor, useSensors } from '@dnd-kit/core'
import { ChevronRight, Pencil, Plus, Trash2, UsersRound, X, ZoomIn, ZoomOut } from 'lucide-react'
import { cn } from '../lib/cn'
import { isTaxed, type ReceiptCharge, type ReceiptDraft, type ReceiptItem, type ReceiptSplit, removeItem, setTaxed } from '../lib/receipt'
import { formatMoney, sanitizeCurrencyInput, uid } from '../lib/utils'
import type { Member } from '../types'
import { Avatar, Button } from './ui'

const EVERYONE = 'everyone'
const wide = () => window.matchMedia('(min-width: 56.25rem)').matches

/** A dollar amount held in cents. Emptying it gives null. */
export function MoneyInput({ label, value, onChange, className }: {
  label: string
  value: number | null
  onChange: (cents: number | null) => void
  className?: string
}) {
  // What is being typed, so "12." is not rewritten to "12.00" under the cursor.
  const [typing, setTyping] = useState<string | null>(null)
  return (
    <span className={cn('flex min-h-10 items-center rounded-lg border border-(--line-strong) bg-(--field) px-2.5 text-(--ink)', className)}>
      <span aria-hidden="true">$</span>
      <input
        className="mt-0! w-full min-w-0 border-0! bg-transparent! p-1! text-right tabular-nums shadow-none! focus:shadow-none!"
        type="text"
        inputMode="decimal"
        autoComplete="off"
        placeholder="0.00"
        aria-label={label}
        value={typing ?? (value === null ? '' : (value / 100).toFixed(2))}
        onChange={event => {
          const next = sanitizeCurrencyInput(event.target.value).slice(0, 9)
          setTyping(next)
          onChange(/\d/.test(next) ? Math.round(Number(next) * 100) : null)
        }}
        onBlur={() => setTyping(null)}
      />
    </span>
  )
}

// What is on top under the pointer. Rows scrolled out from under the footer do not count.
const dropAt = ({ x, y }: { x: number; y: number }) => {
  for (const element of document.elementsFromPoint(x, y)) {
    const id = element.closest<HTMLElement>('[data-drop]')?.dataset.drop
    if (id || element.closest('[data-drop-shield]')) return id
  }
}
const underPointer: CollisionDetection = ({ pointerCoordinates }) => {
  const id = pointerCoordinates && dropAt(pointerCoordinates)
  return id ? [{ id }] : []
}

function PersonFace({ member, className }: { member: Member; className: string }) {
  return <Avatar className={className} initials={member.initials} color={member.color} imageUrl={member.avatarUrl} size="sm" />
}

/** Small enough for the price tag on the photo, where an avatar's initials do not fit. */
function PersonDot({ member }: { member: Member }) {
  return member.avatarUrl
    ? <img className="size-4 rounded-full object-cover ring-1 ring-white" src={member.avatarUrl} alt="" />
    : <span className="grid size-4 place-items-center rounded-full text-[.6rem] leading-none text-white ring-1 ring-white" style={{ background: `color-mix(in srgb, ${member.color} 80%, #000)` }}>{member.initials.slice(0, 1)}</span>
}

function PersonChip({ id, label, face, pressed, onTap }: { id: string; label: string; face: ReactNode; pressed: boolean; onTap: () => void }) {
  const { setNodeRef, listeners, isDragging } = useDraggable({ id })
  return (
    <button
      ref={setNodeRef}
      type="button"
      {...listeners}
      aria-pressed={pressed}
      onClick={onTap}
      className={cn(
        'inline-flex min-h-11 cursor-grab touch-none items-center gap-2 rounded-full border border-(--line-strong) bg-(--surface-strong) py-1 pr-3.5 pl-1.5 text-[.84rem] font-semibold text-(--ink) select-none',
        pressed && 'border-(--forest-2)! bg-(--sage-2)! ring-1 ring-(--forest-2)',
        isDragging && 'opacity-40',
      )}
    >
      {face}{label}
    </button>
  )
}

const everyoneFace = <span className="grid size-7 place-items-center rounded-full bg-(--sage) text-(--ink) dark:bg-(--line-strong)"><UsersRound size={15} /></span>

const priceText = (item: ReceiptItem) => (item.priceCents === null ? 'No price' : formatMoney(item.priceCents - item.discountCents))
const namesOf = (item: ReceiptItem, members: Member[]) =>
  members.filter(member => item.memberIds.includes(member.id)).map(member => member.displayName).join(', ')

function PhotoBox({ item, members, selected, onSelect }: { item: ReceiptItem; members: Member[]; selected: boolean; onSelect: () => void }) {
  const dropId = `box:${item.id}`
  const { setNodeRef, isOver } = useDroppable({ id: dropId })
  const people = members.filter(member => item.memberIds.includes(member.id))
  const color = people.length === 1 ? people[0].color : people.length ? '#2f7d4f' : '#d97706'
  const box = item.box!
  return (
    <button
      ref={setNodeRef}
      type="button"
      data-drop={dropId}
      data-item={item.id}
      aria-pressed={selected}
      aria-label={`${item.name}, ${priceText(item)}, ${namesOf(item, members) || 'nobody yet'}`}
      onClick={onSelect}
      className={cn('absolute rounded-md border-2 p-0', !people.length && 'border-dashed', (selected || isOver) && 'z-10 border-solid')}
      style={{
        left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.width * 100}%`, height: `${box.height * 100}%`,
        borderColor: color,
        background: `color-mix(in srgb, ${color} ${isOver ? 42 : selected ? 30 : 14}%, transparent)`,
        boxShadow: selected || isOver ? `0 0 0 3px color-mix(in srgb, ${color} 55%, transparent)` : undefined,
      } as CSSProperties}
    >
      <span
        className="absolute top-1/2 right-0.5 flex -translate-y-1/2 items-center gap-1 rounded px-1 py-0.5 font-sans text-[.68rem] leading-none font-bold whitespace-nowrap text-white tabular-nums"
        style={{ background: `color-mix(in srgb, ${color} 72%, #000)` }}
      >
        {people.length > 0 && (
          <span className="flex -space-x-1">
            {people.map(member => <PersonDot key={member.id} member={member} />)}
          </span>
        )}
        {priceText(item)}
      </span>
    </button>
  )
}

function ItemRow({ item, cost, taxed, members, selected, editing, onSelect, onEdit, onChange, onTaxed, onRemove }: {
  item: ReceiptItem
  cost: number
  /** Undefined when the receipt has no tax. */
  taxed?: boolean
  members: Member[]
  selected: boolean
  editing: boolean
  onSelect: () => void
  onEdit: () => void
  onChange: (patch: Partial<ReceiptItem>) => void
  onTaxed: (taxed: boolean) => void
  onRemove: () => void
}) {
  const dropId = `row:${item.id}`
  const { setNodeRef, isOver } = useDroppable({ id: dropId })
  const people = members.filter(member => item.memberIds.includes(member.id))
  const before = (item.priceCents ?? 0) - item.discountCents
  const after = Math.round(cost)
  const everyone = people.length === members.length && members.length > 1
  const detail = [
    item.discountCents > 0 && `${formatMoney(item.discountCents)} off`,
    item.priceCents !== null && after !== before && `${formatMoney(after)} in the end`,
  ].filter(Boolean)
  return (
    <li
      ref={setNodeRef}
      data-drop={dropId}
      data-row={item.id}
      className={cn('rounded-xl border border-(--line) bg-(--surface-strong)', selected && 'border-(--forest-2) ring-1 ring-(--forest-2)', isOver && 'bg-(--sage-2)!')}
    >
      <div className="flex items-center">
        <button type="button" aria-pressed={selected} onClick={onSelect} className="flex min-h-13 min-w-0 flex-1 items-center gap-2.5 border-0 bg-transparent py-1.5 pl-3 text-left text-(--ink)">
          <span className="min-w-0 flex-1">
            <span className="line-clamp-2 text-[.88rem] leading-snug font-semibold">{item.name || 'Unnamed item'}</span>
            {(item.printed || item.unsure) && (
              <span className="block truncate text-[.7rem] text-(--muted)">
                {item.unsure && <span className="font-semibold">Best guess{item.printed && ' · '}</span>}{item.printed}
              </span>
            )}
            <span className={cn('block truncate text-[.74rem] text-(--muted)', !people.length && 'font-semibold text-[#b45309] dark:text-[#f0b057]')}>
              {people.length === 0 ? 'Nobody yet' : everyone ? 'Everyone' : namesOf(item, members)}
            </span>
          </span>
          <span className="flex shrink-0 -space-x-1.5 max-[30rem]:hidden">
            {!everyone && people.map(member => <PersonFace key={member.id} member={member} className="size-7! text-[.62rem]!" />)}
          </span>
          <span className="shrink-0 text-right">
            <span className={cn('block text-[.88rem] font-semibold tabular-nums', item.priceCents === null && 'text-(--coral)')}>{priceText(item)}</span>
            {detail.map(line => <span key={String(line)} className="block text-[.7rem] whitespace-nowrap text-(--muted) tabular-nums">{line}</span>)}
          </span>
        </button>
        <button type="button" aria-label={`Edit ${item.name || 'item'}`} aria-expanded={editing} onClick={onEdit} className="grid size-11 shrink-0 place-items-center border-0 bg-transparent text-(--muted)">
          {editing ? <X size={16} /> : <Pencil size={15} />}
        </button>
      </div>
      {editing && (
        <div className="grid grid-cols-2 gap-3 border-t border-(--line) p-3 text-[.76rem] font-semibold text-(--muted)">
          <label className="col-span-2 grid gap-1">Name
            <input className="mt-0!" value={item.name} maxLength={120} onChange={event => onChange({ name: event.target.value, unsure: false })} />
          </label>
          <div className="grid gap-1">Price
            <MoneyInput label={`Price of ${item.name || 'item'}`} value={item.priceCents} onChange={priceCents => onChange({ priceCents })} />
          </div>
          <div className="grid gap-1">Discount
            <MoneyInput label={`Discount on ${item.name || 'item'}`} value={item.discountCents} onChange={value => onChange({ discountCents: value ?? 0 })} />
          </div>
          {taxed !== undefined && (
            <label className="flex min-h-10 items-center gap-2 text-[.82rem] text-(--ink)">
              <input type="checkbox" checked={taxed} onChange={event => onTaxed(event.target.checked)} /> Taxed
            </label>
          )}
          <button type="button" onClick={onRemove} className="col-start-2 inline-flex min-h-10 items-center justify-end gap-1.5 border-0 bg-transparent text-[.8rem] font-semibold text-(--coral)">
            <Trash2 size={15} /> Remove item
          </button>
        </div>
      )}
    </li>
  )
}

/** The photo with a box over each item, the same items as a list, and the people to put on them. */
export function ReceiptBoard({ photoUrl, draft, split, members, onChange, children }: {
  photoUrl: string
  draft: ReceiptDraft
  split: ReceiptSplit
  members: Member[]
  onChange: (update: (draft: ReceiptDraft) => ReceiptDraft) => void
  /** What follows the list: who paid and the totals. */
  children: ReactNode
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [dragging, setDragging] = useState<string | null>(null)
  const [zoomed, setZoomed] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const itemsHeading = useId()
  // A small move starts a drag, so a tap still counts as a tap.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }))
  const selected = draft.items.find(item => item.id === selectedId)
  const allIds = members.map(member => member.id)
  const hasTax = draft.charges.some(charge => charge.kind === 'tax')
  const boxed = draft.items.filter(item => item.box)

  const patchItem = (id: string, patch: (item: ReceiptItem) => Partial<ReceiptItem>) =>
    onChange(current => ({ ...current, items: current.items.map(item => (item.id === id ? { ...item, ...patch(item) } : item)) }))
  const patchCharges = (update: (charges: ReceiptCharge[]) => ReceiptCharge[]) =>
    onChange(current => ({ ...current, charges: update(current.charges) }))
  const isEveryone = (item: ReceiptItem) => allIds.every(id => item.memberIds.includes(id))
  const tapPerson = (personId: string) => {
    if (!selected) return
    patchItem(selected.id, item => ({
      memberIds: personId === EVERYONE
        ? (isEveryone(item) ? [] : allIds)
        : item.memberIds.includes(personId)
          ? item.memberIds.filter(id => id !== personId)
          : [...item.memberIds, personId],
    }))
  }
  const show = (selector: string) =>
    root.current?.querySelector(selector)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  const select = (id: string, from: 'photo' | 'list' | 'next') => {
    if (from !== 'next' && id === selectedId) {
      setSelectedId(null)
      return
    }
    setSelectedId(id)
    const item = draft.items.find(entry => entry.id === id)
    // Side by side, the other column follows. Stacked on a phone, the page stays where the finger is.
    if (from === 'next' && item?.box) show(`[data-item="${id}"]`)
    if ((from === 'next' && !item?.box) || (from !== 'list' && wide())) show(`[data-row="${id}"]`)
    if (from === 'list' && wide()) show(`[data-item="${id}"]`)
  }
  const nextUnassigned = () => {
    const start = draft.items.findIndex(item => item.id === selectedId) + 1
    return [...draft.items.slice(start), ...draft.items.slice(0, start)]
      .find(item => !item.memberIds.length && item.id !== selectedId)
  }
  const next = nextUnassigned()
  const addItem = () => {
    const id = uid('item')
    onChange(current => ({ ...current, items: [...current.items, { id, name: '', priceCents: null, discountCents: 0, box: null, memberIds: [] }] }))
    setSelectedId(id)
    setEditingId(id)
  }
  // dnd-kit knows what is under the pointer one render late, so a quick flick would land on
  // the item before. The drop goes by where the pointer was let go instead.
  const released = useRef<{ x: number; y: number }>(null)
  useEffect(() => {
    const onUp = (event: PointerEvent) => { released.current = { x: event.clientX, y: event.clientY } }
    window.addEventListener('pointerup', onUp, true)
    return () => window.removeEventListener('pointerup', onUp, true)
  }, [])
  const dragged = members.find(member => member.id === dragging)

  // Escape leaves the item before it leaves the dialog.
  useEffect(() => {
    if (!selectedId) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      setSelectedId(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [selectedId])

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={underPointer}
      onDragStart={event => setDragging(String(event.active.id))}
      onDragCancel={() => setDragging(null)}
      onDragEnd={({ active }) => {
        setDragging(null)
        const drop = released.current && dropAt(released.current)
        if (!drop) return
        const itemId = drop.replace(/^(box|row):/, '')
        const added = active.id === EVERYONE ? allIds : [String(active.id)]
        patchItem(itemId, item => ({ memberIds: [...new Set([...item.memberIds, ...added])] }))
        setSelectedId(itemId)
      }}
    >
      <div ref={root} className="min-h-0 flex-1 overflow-y-auto overscroll-contain border-t border-(--line) min-[56.25rem]:grid min-[56.25rem]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] min-[56.25rem]:overflow-hidden">
        <div className="relative bg-(--sage-2) min-[56.25rem]:min-h-0">
          <div className="overflow-auto min-[56.25rem]:h-full">
            <div className={cn('relative mx-auto', zoomed ? 'w-[180%]' : 'w-full')}>
              <img className="block w-full select-none" src={photoUrl} alt="Your receipt" draggable={false} />
              {boxed.map(item => (
                <PhotoBox key={item.id} item={item} members={members} selected={item.id === selectedId} onSelect={() => select(item.id, 'photo')} />
              ))}
            </div>
          </div>
          <button
            type="button"
            aria-label={zoomed ? 'Zoom out' : 'Zoom in'}
            onClick={() => setZoomed(value => !value)}
            className="absolute top-2 left-2 z-20 grid size-10 place-items-center rounded-full border border-(--line-strong) bg-(--surface-strong) text-(--ink) shadow-md"
          >
            {zoomed ? <ZoomOut size={18} /> : <ZoomIn size={18} />}
          </button>
        </div>

        <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-5 p-4 min-[56.25rem]:min-h-0 min-[56.25rem]:overflow-y-auto min-[56.25rem]:border-l min-[56.25rem]:border-(--line) min-[56.25rem]:p-5">
          <section className="grid grid-cols-[minmax(0,1fr)] gap-2.5" aria-labelledby={itemsHeading}>
            <div className="flex min-h-9 flex-wrap items-center justify-between gap-2">
              <h3 id={itemsHeading} className="text-[1rem] font-[720]">Items</h3>
              {split.unassignedIds.length > 0 && members.length > 1 && (
                <button
                  type="button"
                  className="border-0 bg-transparent p-0 text-[.8rem] font-semibold text-(--ink) underline underline-offset-3"
                  onClick={() => onChange(current => ({
                    ...current,
                    items: current.items.map(item => (item.memberIds.length ? item : { ...item, memberIds: allIds })),
                  }))}
                >
                  Split {split.unassignedIds.length === draft.items.length ? 'all of them' : `the other ${split.unassignedIds.length}`} between everyone
                </button>
              )}
            </div>
            <ul className="m-0 grid list-none grid-cols-[minmax(0,1fr)] gap-1.5 p-0">
              {draft.items.map(item => (
                <ItemRow
                  key={item.id}
                  item={item}
                  cost={split.itemCosts.get(item.id) ?? 0}
                  taxed={hasTax ? isTaxed(draft, item.id) : undefined}
                  members={members}
                  selected={item.id === selectedId}
                  editing={item.id === editingId}
                  onSelect={() => select(item.id, 'list')}
                  onEdit={() => setEditingId(current => (current === item.id ? null : item.id))}
                  onChange={patch => patchItem(item.id, () => patch)}
                  onTaxed={taxed => onChange(current => setTaxed(current, item.id, taxed))}
                  onRemove={() => {
                    onChange(current => removeItem(current, item.id))
                    if (selectedId === item.id) setSelectedId(null)
                  }}
                />
              ))}
            </ul>
            <Button type="button" size="sm" variant="secondary" className="justify-self-start" onClick={addItem}><Plus size={15} /> Add an item</Button>
          </section>

          <section className="grid gap-2" aria-label="Tax, tips and discounts">
            {draft.charges.map(charge => (
              <div key={charge.id} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 text-[.86rem]">
                  <span className="block truncate">{charge.label}</span>
                  <span className="block text-[.72rem] text-(--muted)">
                    {charge.kind === 'discount' ? 'Taken off ' : 'Added to '}
                    {charge.itemIds === null || charge.itemIds.length === draft.items.length || !charge.itemIds.length ? 'every item' : `${charge.itemIds.length} ${charge.itemIds.length === 1 ? 'item' : 'items'}`}
                  </span>
                </span>
                <span className="w-3 text-right" aria-hidden="true">{charge.kind === 'discount' ? '−' : '+'}</span>
                <MoneyInput
                  className="w-26"
                  label={`${charge.label} amount`}
                  value={charge.amountCents}
                  onChange={value => patchCharges(charges => charges.map(entry => (entry.id === charge.id ? { ...entry, amountCents: value ?? 0 } : entry)))}
                />
                <button type="button" aria-label={`Remove ${charge.label}`} className="grid size-9 place-items-center border-0 bg-transparent text-(--muted)" onClick={() => patchCharges(charges => charges.filter(entry => entry.id !== charge.id))}>
                  <X size={16} />
                </button>
              </div>
            ))}
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {([['tax', 'Tax'], ['tip', 'Tip'], ['fee', 'Fee'], ['discount', 'Discount']] as const).map(([kind, label]) => (
                <button key={kind} type="button" className="inline-flex min-h-9 items-center gap-1 border-0 bg-transparent p-0 text-[.8rem] font-semibold text-(--muted)" onClick={() => patchCharges(charges => [...charges, { id: uid('charge'), kind, label, amountCents: 0, itemIds: null }])}>
                  <Plus size={14} /> {label}
                </button>
              ))}
            </div>
          </section>

          {children}
        </div>
      </div>

      <div data-drop-shield="" className="grid shrink-0 grid-cols-[minmax(0,1fr)] gap-2 border-t border-(--line) bg-(--surface-strong) px-4 py-2.5">
        <div className="flex min-h-7 items-center justify-between gap-3 text-[.82rem]">
          <p className={cn('min-w-0', selected && 'truncate')} aria-live="polite">
            {selected
              ? <><strong>{selected.name || 'Unnamed item'}</strong> <span className="text-(--muted) tabular-nums">{priceText(selected)}</span></>
              : <span className="text-(--muted)">Drag a person onto an item, or tap an item and then its people.</span>}
          </p>
          {next && (
            <button type="button" className="inline-flex shrink-0 items-center gap-0.5 border-0 bg-transparent p-0 font-semibold whitespace-nowrap text-(--ink)" onClick={() => select(next.id, 'next')}>
              {selected ? 'Next item' : 'Start'} <ChevronRight size={15} />
            </button>
          )}
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label={selected ? `Who shares ${selected.name || 'this item'}` : 'People'}>
          {members.map(member => (
            <PersonChip
              key={member.id}
              id={member.id}
              label={member.displayName}
              face={<PersonFace member={member} className="size-7! text-[.62rem]!" />}
              pressed={Boolean(selected?.memberIds.includes(member.id))}
              onTap={() => tapPerson(member.id)}
            />
          ))}
          {members.length > 1 && (
            <PersonChip id={EVERYONE} label="Everyone" face={everyoneFace} pressed={Boolean(selected && isEveryone(selected))} onTap={() => tapPerson(EVERYONE)} />
          )}
        </div>
      </div>

      {createPortal(
        <DragOverlay zIndex={999} dropAnimation={null} className="pointer-events-none">
          {dragging && (
            <span className="inline-flex min-h-11 items-center gap-2 rounded-full border border-(--forest-2) bg-(--surface-strong) py-1 pr-3.5 pl-1.5 text-[.84rem] font-semibold whitespace-nowrap text-(--ink) shadow-lg">
              {dragged ? <PersonFace member={dragged} className="size-7! text-[.62rem]!" /> : everyoneFace}
              {dragged?.displayName ?? 'Everyone'}
            </span>
          )}
        </DragOverlay>,
        document.body,
      )}
    </DndContext>
  )
}
