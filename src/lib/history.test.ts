import { describe, expect, it } from 'vitest'
import type { AuditEvent } from '../types'
import {
  groupHistoryByDay,
  historyCsv,
  historyDayLabel,
  historyDetail,
  historyEntries,
  historyPage,
  historyTitle,
} from './history'

const zone = 'America/Toronto'
const members = [{ id: 'member-maya', displayName: 'Maya' }]

function event(id: string, createdAt: string, overrides: Partial<AuditEvent> = {}): AuditEvent {
  return {
    id,
    createdAt: createdAt as AuditEvent['createdAt'],
    action: 'task_occurrences.update',
    entityType: 'task_occurrences',
    summary: 'Task Occurrences update',
    ...overrides,
  }
}

describe('history titles', () => {
  it('turns row-trigger summaries into words', () => {
    expect(historyTitle(event('a', '2026-12-06T12:00:00Z'))).toBe('Scheduled chore changed')
    expect(historyTitle({ action: 'infractions.insert', entityType: 'infractions', summary: 'Infractions insert' })).toBe('Missed chore added')
  })

  it('keeps summaries that were written by hand', () => {
    expect(historyTitle({ action: 'member.removed', entityType: 'household_members', summary: 'Roommate removed from the household' }))
      .toBe('Roommate removed from the household')
  })
})

describe('history entries', () => {
  it('folds back-to-back repeats by the same person on the same day', () => {
    const entries = historyEntries([
      event('1', '2026-12-06T08:59:00Z'),
      event('2', '2026-12-06T09:01:00Z'),
      event('3', '2026-12-06T20:43:00Z', { actorMemberId: 'member-maya' }),
      event('4', '2026-12-05T05:00:00Z'),
    ], zone)
    expect(entries.map(entry => [entry.key, entry.count, entry.dayKey])).toEqual([
      ['3', 1, '2026-12-06'],
      ['2', 2, '2026-12-06'],
      ['4', 1, '2026-12-05'],
    ])
    expect(historyDetail(entries[1], members, zone)).toBe('Automatic · 2 times, 3:59 AM to 4:01 AM')
    expect(historyDetail(entries[0], members, zone)).toBe('Maya · 3:43 PM')
    expect(groupHistoryByDay(entries).map(day => [day.dayKey, day.entries.length])).toEqual([
      ['2026-12-06', 2],
      ['2026-12-05', 1],
    ])
  })

  it('pages through entries and holds the page in range', () => {
    const items = Array.from({ length: 23 }, (_, index) => index)
    expect(historyPage(items, 0)).toMatchObject({ page: 0, pageCount: 3, first: 1, last: 10, total: 23 })
    expect(historyPage(items, 2).items).toEqual([20, 21, 22])
    expect(historyPage(items, 9)).toMatchObject({ page: 2, first: 21, last: 23 })
    expect(historyPage([], 0)).toMatchObject({ page: 0, pageCount: 1, first: 0, last: 0, total: 0 })
  })

  it('labels days from the house today', () => {
    expect(historyDayLabel('2026-12-06', '2026-12-06')).toBe('Today')
    expect(historyDayLabel('2026-12-05', '2026-12-06')).toBe('Yesterday')
    expect(historyDayLabel('2026-12-02', '2026-12-06')).toBe('Wednesday')
    expect(historyDayLabel('2026-11-20', '2026-12-06')).toBe('Fri, Nov 20')
    expect(historyDayLabel('2025-11-20', '2026-12-06')).toBe('Nov 20, 2025')
  })
})

describe('history CSV', () => {
  it('writes every row with quoting and no formulas', () => {
    const csv = historyCsv([
      {
        id: 'older',
        createdAt: '2026-12-05T05:00:00Z',
        action: 'expense.created',
        entityType: 'expense',
        summary: '=HYPERLINK("x")',
      },
      {
        id: 'newer',
        createdAt: '2026-12-06T20:43:00Z',
        actorMemberId: 'member-maya',
        action: 'infractions.update',
        entityType: 'infractions',
        entityId: 'row-1',
        summary: 'Infractions update',
        before: { status: 'open' },
        after: { status: 'upheld', note: 'line one\nline two' },
      },
    ], members, zone)
    expect(csv.startsWith('﻿')).toBe(true)
    const lines = csv.slice(1).split('\r\n')
    expect(lines[0]).toBe('Date,Time,Timestamp (UTC),Person,Area,Change,Summary,Action,Record type,Record ID,Before,After')
    expect(lines[1]).toBe(
      '2026-12-06,3:43 PM,2026-12-06T20:43:00.000Z,Maya,Chores,Missed chore changed,Infractions update,infractions.update,infractions,row-1,'
      + '"{""status"":""open""}","{""status"":""upheld"",""note"":""line one\\nline two""}"',
    )
    expect(lines[2]).toBe(`2026-12-05,12:00 AM,2026-12-05T05:00:00.000Z,Automatic,Money,"'=HYPERLINK(""x"")","'=HYPERLINK(""x"")",expense.created,expense,,,`)
  })
})
