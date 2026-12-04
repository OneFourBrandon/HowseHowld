import { describe, expect, it } from 'vitest'
import { columnsLayout } from './layout'

const areas = (style: ReturnType<typeof columnsLayout>) =>
  String((style as Record<string, string>)['--areas']).slice(1, -1).split('" "').map(row => row.split(' '))

describe('columnsLayout', () => {
  it('fills each row with exactly twelve columns', () => {
    const rows = areas(columnsLayout({ top: [['head']], left: [['a', 'b']], right: [['c']], bottom: [['x', ['y', 4]]], split: 7 }))
    for (const row of rows) expect(row).toHaveLength(12)
    expect(rows[1]).toEqual([...Array(4).fill('a'), ...Array(3).fill('b'), ...Array(5).fill('c')])
    expect(rows[2]).toEqual([...Array(8).fill('x'), ...Array(4).fill('y')])
  })

  it('does not throw when the cards do not divide the columns evenly', () => {
    expect(() => columnsLayout({ top: [['a', 'b', 'c', 'd', 'e']], left: [['l', 'm']], right: [['r']], split: 5 })).not.toThrow()
    const rows = areas(columnsLayout({ top: [['a', 'b', 'c', 'd', 'e']], left: [['l', 'm']], right: [['r']], split: 5 }))
    expect(rows[0]).toEqual(['a', 'a', 'a', 'b', 'b', 'b', 'c', 'c', 'd', 'd', 'e', 'e'])
    expect(rows[1]).toEqual(['l', 'l', 'l', 'm', 'm', 'r', 'r', 'r', 'r', 'r', 'r', 'r'])
  })
})
