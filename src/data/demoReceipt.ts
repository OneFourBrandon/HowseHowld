import type { ReceiptScan } from '../lib/receipt'

const line = (row: number, rows = 1) => ({ x: 0.08, y: 0.17 + row * 0.055, width: 0.84, height: 0.045 + (rows - 1) * 0.055 })

/**
 * What the demo reads from any photo, since it has no API key. The boxes match
 * tests/e2e/fixtures/receipt.png. 13% tax on the soap and the light bulbs only.
 */
export const demoReceipt: ReceiptScan = {
  merchant: 'Maple Market',
  currency: 'CAD',
  category: 'groceries',
  items: [
    { id: 1, name: 'Milk 2%', printed: 'MILK 2% 4L', unsure: false, quantity: 1, priceCents: 549, discountCents: 0, box: line(0) },
    { id: 2, name: 'Chicken thighs', printed: 'CHKN THIGHS', unsure: false, quantity: 1, priceCents: 1400, discountCents: 300, box: line(1, 2) },
    { id: 3, name: 'Avocados', printed: 'AVOCADO', unsure: false, quantity: 4, priceCents: 500, discountCents: 0, box: line(3) },
    { id: 4, name: 'Dish soap', printed: 'DISH SOAP', unsure: false, quantity: 1, priceCents: 399, discountCents: 0, box: line(4) },
    { id: 5, name: 'Light bulbs', printed: 'LED BULB 4PK', unsure: true, quantity: 1, priceCents: 1201, discountCents: 0, box: line(5) },
    { id: 6, name: 'Sourdough', printed: 'SOURDOUGH', unsure: false, quantity: 1, priceCents: 651, discountCents: 0, box: line(6) },
  ],
  charges: [
    { kind: 'discount', label: 'Member 5% off', amountCents: 220, itemIds: [] },
    { kind: 'tax', label: 'HST 13%', amountCents: 198, itemIds: [4, 5] },
  ],
  totalCents: 4378,
}
