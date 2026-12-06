import type { CSSProperties } from 'react'

/** A row of named cards across some columns: a name alone shares the width evenly, or say how many columns. */
type Row = Array<string | [name: string, columns: number]>

function cells(row: Row, width: number) {
  const fixed = row.reduce((sum, cell) => sum + (typeof cell === 'string' ? 0 : cell[1]), 0)
  const even = row.filter(cell => typeof cell === 'string').length
  const left = Math.max(0, width - fixed)
  // Whole columns only: when the cards do not divide the width evenly, the first ones take one more.
  let index = 0
  return row.flatMap(cell => {
    if (typeof cell !== 'string') return Array<string>(Math.max(0, Math.floor(cell[1]))).fill(cell[0])
    const share = Math.floor(left / even) + (index++ < left % even ? 1 : 0)
    return Array<string>(share).fill(cell)
  })
}

/**
 * Where the cards of a page go on a desktop, as CSS grid areas on a 12-column
 * grid (see `.sl-areas`). Two columns of cards sit side by side between full-width
 * rows. A column is usually one `.sl-col` stack, so each card is as tall as its
 * own content rather than its neighbour's. Phones ignore this and read the cards
 * in page order, or by the `order` given to `area`.
 */
export function columnsLayout({
  top = [],
  left,
  right,
  bottom = [],
  split = 6,
}: {
  top?: Row[]
  left: Row[]
  right: Row[]
  bottom?: Row[]
  /** How many of the 12 columns the left side takes. */
  split?: number
}): CSSProperties {
  const height = Math.max(left.length, right.length)
  const side = (column: Row[], width: number, index: number) => {
    const row = column[Math.min(index, column.length - 1)]
    return row ? cells(row, width) : Array<string>(width).fill('.')
  }
  const paired = Array.from({ length: height }, (_, index) => [...side(left, split, index), ...side(right, 12 - split, index)])
  const rows = [...top.map(row => cells(row, 12)), ...paired, ...bottom.map(row => cells(row, 12))]
  const sizes = [
    ...top.map(() => 'auto'),
    ...paired.map((_, index) => (index === height - 1 ? '1fr' : 'auto')),
    ...bottom.map(() => 'auto'),
  ]
  return {
    '--areas': rows.map(row => `"${row.join(' ')}"`).join(' '),
    '--rows': sizes.join(' '),
  } as CSSProperties
}

/**
 * Puts a card in its named area on a desktop. `order` is its place on a phone,
 * where the desktop columns (`.sl-col`) open up and every card is read in one list.
 */
export const area = (name: string, order?: number) =>
  ({ '--area': name, ...(order === undefined ? {} : { '--order': order }) }) as CSSProperties

/**
 * Sizes a big figure to its box: with `.sl-fit`, the type shrinks as the figure
 * gets longer, so "$123,456.78" fits a narrow phone as well as "$12.00" does.
 */
export const fit = (text: string) => ({ '--chars': Math.max(4, text.length) }) as CSSProperties
