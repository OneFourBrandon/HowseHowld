import { describe, expect, it } from 'vitest'
import { parseReceipt, RECEIPT_PROVIDERS } from '../../supabase/functions/scan-receipt/receipt.ts'
import { demoReceipt } from '../data/demoReceipt'
import { draftFromScan, isTaxed, type ReceiptDraft, removeItem, setTaxed, splitReceipt } from './receipt'
import { readableSize } from './receiptPhoto'

const item = (id: string, priceCents: number | null, memberIds: string[], discountCents = 0) =>
  ({ id, name: id, priceCents, discountCents, box: null, memberIds })
const charge = (kind: 'discount' | 'tax' | 'tip' | 'fee', amountCents: number, itemIds: string[] | null = null) =>
  ({ id: `${kind}-${amountCents}`, kind, label: kind, amountCents, itemIds })
const draft = (input: Partial<ReceiptDraft>): ReceiptDraft => ({ items: [], charges: [], totalCents: null, ...input })
const owed = (input: Partial<ReceiptDraft>) =>
  Object.fromEntries(splitReceipt(draft(input)).shares.map(share => [share.memberId, share.amountCents]))

describe('splitting a receipt', () => {
  it('charges each person for their own items and halves a shared one', () => {
    expect(owed({ items: [item('a', 1000, ['ann']), item('b', 600, ['ann', 'bob']), item('c', 250, ['bob'])] }))
      .toEqual({ ann: 1300, bob: 550 })
  })

  it('puts tax only on the taxed items', () => {
    expect(owed({ items: [item('milk', 1000, ['ann']), item('soap', 1000, ['bob'])], charges: [charge('tax', 130, ['soap'])], totalCents: 2130 }))
      .toEqual({ ann: 1000, bob: 1130 })
  })

  it('takes an item’s own discount off that item and a store discount off everything by price', () => {
    expect(owed({
      items: [item('a', 3000, ['ann'], 1000), item('b', 2000, ['bob'])],
      charges: [charge('discount', 400)],
      totalCents: 3600,
    })).toEqual({ ann: 1800, bob: 1800 })
  })

  it('works out tax and tip on what is left after discounts', () => {
    // a is free after its discount, so all of the tax and tip belongs to b.
    expect(owed({
      items: [item('a', 1000, ['ann']), item('b', 1000, ['bob'])],
      charges: [charge('discount', 1000, ['a']), charge('tax', 130), charge('tip', 200)],
      totalCents: 1330,
    })).toEqual({ ann: 0, bob: 1330 })
  })

  it('always adds up to the total, to the cent', () => {
    for (let total = 1; total < 400; total += 7) {
      const people = ['ann', 'bob', 'cy']
      const split = splitReceipt(draft({ items: [item('a', total, people), item('b', 333, ['ann', 'cy']), item('c', 101, ['bob'])], charges: [charge('tax', 57, ['a', 'b'])] }))
      expect(split.shares.reduce((sum, share) => sum + share.amountCents, 0)).toBe(split.totalCents)
      expect(split.totalCents).toBe(total + 333 + 101 + 57)
      const exact = [...split.itemCosts.values()].reduce((sum, cost) => sum + cost, 0)
      expect(exact).toBeCloseTo(split.totalCents, 6)
    }
  })

  it('spreads a difference from the printed total and reports it', () => {
    const split = splitReceipt(draft({ items: [item('a', 3000, ['ann']), item('b', 1000, ['bob'])], totalCents: 4400 }))
    expect(split.differenceCents).toBe(400)
    expect(split.shares.map(share => share.amountCents)).toEqual([3300, 1100])
  })

  it('says what is still missing', () => {
    const split = splitReceipt(draft({ items: [item('a', null, ['ann']), item('b', 500, [])] }))
    expect(split.unpricedIds).toEqual(['a'])
    expect(split.unassignedIds).toEqual(['b'])
  })

  it('shares a charge between everyone when its items are gone', () => {
    const before = draft({ items: [item('a', 500, ['ann']), item('b', 500, ['bob'])], charges: [charge('fee', 10, ['b'])] })
    expect(splitReceipt(removeItem(before, 'b')).shares).toEqual([{ memberId: 'ann', amountCents: 510 }])
  })

  it('turns tax on and off for one item', () => {
    const before = draft({ items: [item('a', 500, ['ann']), item('b', 500, ['bob'])], charges: [charge('tax', 100)] })
    const after = setTaxed(before, 'a', false)
    expect([isTaxed(before, 'a'), isTaxed(after, 'a'), isTaxed(after, 'b')]).toEqual([true, false, true])
    expect(splitReceipt(after).shares.map(share => share.amountCents)).toEqual([500, 600])
  })

  it('reads the demo receipt without a difference', () => {
    expect(splitReceipt(draftFromScan(demoReceipt)).differenceCents).toBe(0)
  })
})

describe('checking the model’s answer', () => {
  const pixels = { model: 'claude-sonnet-5-6', width: 1000, height: 2000 }
  const raw = {
    merchant: ' Metro ', currency: 'cad', category: 'groceries', total: 11.3,
    items: [
      { id: 1, name: 'Milk', quantity: 1, price: 4.35, discount: 0, box: { left: 100, top: 200, right: 900, bottom: 240 } },
      { id: 2, name: 'Soap', quantity: 2, price: 5.65, discount: 0, box: null },
    ],
    charges: [{ kind: 'tax', label: 'HST', amount: 1.3, applies_to: [2, 9] }],
  }

  it('gives whole cents, and boxes as parts of the photo', () => {
    const scan = parseReceipt(raw, pixels)
    expect(scan).toMatchObject({ merchant: 'Metro', currency: 'CAD', totalCents: 1130 })
    expect(scan.items.map(entry => entry.priceCents)).toEqual([435, 565])
    const box = scan.items[0].box!
    expect([box.x, box.y, box.width, box.height].map(value => Number(value.toFixed(4)))).toEqual([0.1, 0.1, 0.8, 0.02])
    expect(scan.charges[0].itemIds).toEqual([2])
    expect(draftFromScan(scan).items[1].name).toBe('2 × Soap')
  })

  it('reads Gemini’s boxes on its own 0 to 1000 scale', () => {
    const scan = parseReceipt(raw, { ...pixels, model: 'google/gemini-3.8-flash' })
    expect(scan.items[0].box!.y).toBeCloseTo(0.2)
  })

  it('turns a negative line into a discount and drops unusable values', () => {
    const scan = parseReceipt({
      items: [
        { id: 1, name: 'Bread', price: 3, discount: -1, box: { left: 5, top: 5, right: 5, bottom: 5 } },
        { id: 1, name: 'Coupon', price: -2 },
        { id: 1, name: 'Jam', price: 'lots' },
      ],
      charges: [{ kind: 'mystery', amount: 4 }, { kind: 'discount', label: '', amount: -0.5 }],
      total: -3,
    }, pixels)
    expect(scan.items.map(entry => [entry.id, entry.priceCents, entry.discountCents, entry.box])).toEqual([[1, 300, 100, null], [2, null, 0, null]])
    expect(scan.charges).toEqual([
      { kind: 'discount', label: 'Coupon', amountCents: 200, itemIds: [] },
      { kind: 'discount', label: 'Discount', amountCents: 50, itemIds: [] },
    ])
    expect(scan).toMatchObject({ merchant: null, currency: null, category: 'other', totalCents: null })
  })

  it('keeps the printed line beside the plain name, and marks a guess', () => {
    const scan = parseReceipt({
      items: [
        { id: 1, printed: 'KS ORG EGGS', name: 'Kirkland organic eggs', unsure: false, price: 9.99 },
        { id: 2, printed: 'BANANAS', name: 'Bananas', price: 2 },
        { id: 3, printed: 'XQ 40CT', name: '', unsure: true, price: 5 },
      ],
      charges: [], total: 16.99,
    }, pixels)
    expect(draftFromScan(scan).items.map(entry => [entry.name, entry.printed, entry.unsure])).toEqual([
      ['Kirkland organic eggs', 'KS ORG EGGS', false],
      // The same words twice would only be noise.
      ['Bananas', undefined, false],
      ['XQ 40CT', undefined, true],
    ])
  })

  it('refuses an answer that is not a receipt', () => {
    expect(() => parseReceipt('sorry', pixels)).toThrow()
    expect(() => parseReceipt({ items: null }, pixels)).toThrow()
  })

  it('offers each model under one provider only', () => {
    const ids = Object.values(RECEIPT_PROVIDERS).flatMap(provider => provider.models.map(model => model.id))
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('sizing a photo for the model', () => {
  it.each([[4032, 3024], [3024, 4032], [1200, 6000], [2576, 2576], [9000, 400]])('shrinks %i × %i just enough', (width, height) => {
    const size = readableSize(width, height)
    const patches = Math.ceil(size.width / 28) * Math.ceil(size.height / 28)
    expect(patches).toBeLessThanOrEqual(4784)
    expect(Math.max(size.width, size.height)).toBeLessThanOrEqual(2576)
    expect(size.width / size.height / (width / height)).toBeCloseTo(1, 1)
    expect(patches > 4500 || Math.max(size.width, size.height) > 2500).toBe(true)
  })
  it('leaves a small photo alone', () => {
    expect(readableSize(900, 1600)).toEqual({ width: 900, height: 1600 })
  })
})
