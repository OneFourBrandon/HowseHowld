import type { ExpenseShare, UUID } from '../types'
import type { ReceiptBox, ReceiptScan, ScannedCharge } from '../../supabase/functions/scan-receipt/receipt.ts'
import { cents, uid } from './utils'

export { RECEIPT_PROVIDERS } from '../../supabase/functions/scan-receipt/receipt.ts'
export type { ReceiptBox, ReceiptProvider, ReceiptScan } from '../../supabase/functions/scan-receipt/receipt.ts'

export interface ReceiptItem {
  id: string
  name: string
  /** What the store printed, when that is not what the item is called here. */
  printed?: string
  /** The name is a guess. Naming it by hand settles it. */
  unsure?: boolean
  /** The whole line, before its own discount. Null until someone types it in. */
  priceCents: number | null
  discountCents: number
  /** Where it is on the photo. Items added by hand have none. */
  box: ReceiptBox | null
  memberIds: UUID[]
}

export interface ReceiptCharge {
  id: string
  kind: ScannedCharge['kind']
  label: string
  amountCents: number
  /** Null means every item. */
  itemIds: string[] | null
}

export interface ReceiptDraft {
  items: ReceiptItem[]
  charges: ReceiptCharge[]
  /** What was paid. Null means whatever the items and charges add up to. */
  totalCents: number | null
}

/** A cent or two of cash rounding is normal. Anything more is probably a misread line. */
export const ROUNDING_CENTS = 5

const plain = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

export function draftFromScan(scan: ReceiptScan): ReceiptDraft {
  const ids = new Map(scan.items.map(item => [item.id, uid('item')]))
  return {
    items: scan.items.map(item => ({
      id: ids.get(item.id)!,
      name: item.quantity > 1 && Number.isInteger(item.quantity) ? `${item.quantity} × ${item.name}` : item.name,
      printed: item.printed && plain(item.printed) !== plain(item.name) ? item.printed : undefined,
      unsure: item.unsure,
      priceCents: item.priceCents,
      discountCents: item.discountCents,
      box: item.box,
      memberIds: [],
    })),
    charges: scan.charges.map(charge => ({
      id: uid('charge'),
      kind: charge.kind,
      label: charge.label,
      amountCents: charge.amountCents,
      itemIds: charge.itemIds.length ? charge.itemIds.map(id => ids.get(id)!) : null,
    })),
    totalCents: scan.totalCents,
  }
}

export const isTaxed = (draft: ReceiptDraft, itemId: string) =>
  draft.charges.some(charge => charge.kind === 'tax' && (charge.itemIds === null || charge.itemIds.includes(itemId)))

export function setTaxed(draft: ReceiptDraft, itemId: string, taxed: boolean): ReceiptDraft {
  return {
    ...draft,
    charges: draft.charges.map(charge => {
      if (charge.kind !== 'tax') return charge
      const others = (charge.itemIds ?? draft.items.map(item => item.id)).filter(id => id !== itemId)
      return { ...charge, itemIds: taxed ? [...others, itemId] : others }
    }),
  }
}

export function removeItem(draft: ReceiptDraft, itemId: string): ReceiptDraft {
  return {
    ...draft,
    items: draft.items.filter(item => item.id !== itemId),
    charges: draft.charges.map(charge => (
      charge.itemIds ? { ...charge, itemIds: charge.itemIds.filter(id => id !== itemId) } : charge
    )),
  }
}

/** Shares `amount` out by weight, or evenly when nothing has a weight. */
function spread(amount: number, weights: number[]) {
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  return weights.map(weight => (total > 0 ? amount * weight / total : amount / weights.length))
}

/** Whole cents that add up to exactly `total`, each within a cent of the exact amount. */
function roundTo(total: number, amounts: Map<UUID, number>): ExpenseShare[] {
  const rows = [...amounts].map(([memberId, exact]) => {
    const base = Math.floor(exact + 1e-6)
    return { memberId, base, rest: exact - base }
  })
  let left = total - rows.reduce((sum, row) => sum + row.base, 0)
  return rows
    .sort((a, b) => (Math.abs(b.rest - a.rest) > 1e-6 ? b.rest - a.rest : a.memberId.localeCompare(b.memberId)))
    .map(row => ({ memberId: row.memberId, amountCents: cents(row.base + (left-- > 0 ? 1 : 0)) }))
}

export interface ReceiptSplit {
  /** What each item really cost, with its part of the discounts, tax, tip and fees. Not rounded. */
  itemCosts: Map<string, number>
  /** What the items and charges add up to. */
  itemsTotalCents: number
  totalCents: number
  /** How far the total is from what the items add up to. It is spread over the items. */
  differenceCents: number
  unassignedIds: string[]
  unpricedIds: string[]
  /** Adds up to `totalCents` exactly once every item has a price and a person. */
  shares: ExpenseShare[]
}

/**
 * Works out what each person had. A discount comes off the items it applies to in
 * proportion to their price; tax, tips and fees then go on in proportion to what is
 * left, so someone with an untaxed item pays no tax for it.
 */
export function splitReceipt(draft: ReceiptDraft): ReceiptSplit {
  const { items, charges } = draft
  const prices = items.map(item => (item.priceCents ?? 0) - item.discountCents)
  const apply = (costs: number[], charge: ReceiptCharge, sign: 1 | -1) => {
    const targets = items.map((item, index) => ({ item, index }))
      .filter(({ item }) => charge.itemIds === null || charge.itemIds.includes(item.id))
    // A charge left with no items still has to be paid, so everyone shares it.
    const indexes = (targets.length ? targets : items.map((item, index) => ({ item, index }))).map(target => target.index)
    const parts = spread(sign * charge.amountCents, indexes.map(index => Math.max(0, costs[index])))
    return parts.map((part, position) => ({ index: indexes[position], part }))
  }
  const addAll = (costs: number[], kinds: ReceiptCharge[], sign: 1 | -1) => {
    const next = [...costs]
    for (const charge of kinds) for (const { index, part } of apply(costs, charge, sign)) next[index] += part
    return next
  }
  const isDiscount = (charge: ReceiptCharge) => charge.kind === 'discount'
  const discounted = addAll(prices, charges.filter(isDiscount), -1)
  const charged = addAll(discounted, charges.filter(charge => !isDiscount(charge)), 1)

  const itemsTotalCents = prices.reduce((sum, price) => sum + price, 0)
    + charges.reduce((sum, charge) => sum + (isDiscount(charge) ? -1 : 1) * charge.amountCents, 0)
  const totalCents = draft.totalCents ?? itemsTotalCents
  const differenceCents = items.length ? totalCents - itemsTotalCents : 0
  const extra = spread(differenceCents, charged.map(cost => Math.max(0, cost)))
  const costs = charged.map((cost, index) => cost + extra[index])

  const byMember = new Map<UUID, number>()
  items.forEach((item, index) => {
    for (const memberId of item.memberIds) {
      byMember.set(memberId, (byMember.get(memberId) ?? 0) + costs[index] / item.memberIds.length)
    }
  })
  const unassignedIds = items.filter(item => !item.memberIds.length).map(item => item.id)
  const assignedCents = [...byMember.values()].reduce((sum, amount) => sum + amount, 0)
  return {
    itemCosts: new Map(items.map((item, index) => [item.id, costs[index]])),
    itemsTotalCents,
    totalCents,
    differenceCents,
    unassignedIds,
    unpricedIds: items.filter(item => item.priceCents === null).map(item => item.id),
    shares: roundTo(unassignedIds.length ? Math.round(assignedCents) : totalCents, byMember),
  }
}
