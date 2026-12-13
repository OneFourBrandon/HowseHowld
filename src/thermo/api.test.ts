import { beforeEach, describe, expect, it } from 'vitest'
import {
  advance,
  applyPatch,
  fetchThermostat,
  goalOf,
  historyTotals,
  HISTORY_DAYS,
  latency,
  minutesToGoal,
  periodAfter,
  periodAt,
  resetThermostat,
  seedThermostat,
  updateThermostat,
} from './api'
import { activeChapter, CHAPTERS, presence } from './story'
import { warmthCss, warmthRgb } from './warmth'

const seed = {
  householdId: 'house-test',
  members: [
    { id: 'a', displayName: 'Ada' },
    { id: 'b', displayName: 'Ben' },
  ],
}
/** A local time on a fixed winter day. */
const at = (hours: number, minutes = 0) => new Date(2026, 0, 14, hours, minutes).getTime()

describe('the schedule', () => {
  const { periods } = seedThermostat(seed, at(12)).schedule

  it('finds the period a time of day falls in, wrapping past midnight', () => {
    expect(periodAt(periods, 7 * 60).id).toBe('wake')
    expect(periodAt(periods, 12 * 60).id).toBe('day')
    expect(periodAt(periods, 23 * 60).id).toBe('night')
    expect(periodAt(periods, 3 * 60).id).toBe('night')
    expect(periodAfter(periods, 23 * 60).id).toBe('wake')
    expect(periodAfter(periods, 12 * 60).id).toBe('evening')
  })

  it('sets the temperature for the time of day', () => {
    expect(seedThermostat(seed, at(12)).target).toBe(19.5)
    expect(seedThermostat(seed, at(19)).target).toBe(21.5)
  })

  it('holds a temperature set by hand until the next period starts', () => {
    const held = applyPatch(seedThermostat(seed, at(12)), { target: 23 }, at(12))
    expect(held.target).toBe(23)
    expect(held.hold).toBe('day')
    expect(advance(held, at(16, 59)).target).toBe(23)
    const evening = advance(held, at(17, 1))
    expect(evening.hold).toBeNull()
    expect(evening.target).toBe(21.5)
  })

  it('goes back to the schedule when asked', () => {
    const held = applyPatch(seedThermostat(seed, at(12)), { target: 23 }, at(12))
    expect(applyPatch(held, { resume: true }, at(12, 5)).target).toBe(19.5)
  })

  it('leaves the temperature alone once the schedule is switched off', () => {
    const manual = applyPatch(seedThermostat(seed, at(12)), { schedule: { enabled: false } }, at(12))
    const set = applyPatch(manual, { target: 20 }, at(12))
    expect(set.hold).toBeNull()
    expect(advance(set, at(18)).target).toBe(20)
  })

  it('refuses to start two periods at the same minute', () => {
    const state = seedThermostat(seed, at(12))
    const clash = applyPatch(state, { schedule: { period: { id: 'day', start: 17 * 60 } } }, at(12))
    expect(clash.schedule.periods.find(period => period.id === 'day')?.start).toBe(9 * 60)
    const moved = applyPatch(state, { schedule: { period: { id: 'day', start: 10 * 60 + 7 } } }, at(12))
    expect(moved.schedule.periods.find(period => period.id === 'day')?.start).toBe(10 * 60)
  })
})

describe('the house', () => {
  it('keeps a set temperature inside what the house allows, in half degrees', () => {
    const state = seedThermostat(seed, at(12))
    expect(applyPatch(state, { target: 40 }, at(12)).target).toBe(26)
    expect(applyPatch(state, { target: 2 }, at(12)).target).toBe(16)
    expect(applyPatch(state, { target: 20.3 }, at(12)).target).toBe(20.5)
  })

  it('heats up to the temperature and then rests', () => {
    let state = applyPatch(seedThermostat(seed, at(12)), { target: 22 }, at(12))
    expect(state.running).toBe('heating')
    expect(minutesToGoal(state)).toBeGreaterThan(0)
    for (let minute = 1; minute <= 12; minute += 1) state = advance(state, at(12, minute))
    expect(state.indoor).toBeGreaterThanOrEqual(22)
    expect(state.indoor).toBeLessThan(22.3)
    expect(state.running).toBe('idle')
    expect(minutesToGoal(state)).toBeNull()
  })

  it('cools down to the temperature in cool mode', () => {
    let state = { ...seedThermostat(seed, at(12)), indoor: 24 }
    state = applyPatch(state, { mode: 'cool', target: 21 }, at(12))
    expect(state.running).toBe('cooling')
    for (let minute = 1; minute <= 10; minute += 1) state = advance(state, at(12, minute))
    expect(state.indoor).toBeLessThanOrEqual(21)
    expect(state.running).toBe('idle')
  })

  it('only guards against frost when it is switched off', () => {
    const off = applyPatch(seedThermostat(seed, at(12)), { mode: 'off' }, at(12))
    expect(goalOf(off)).toBe(7)
    expect(off.running).toBe('idle')
    expect(advance(off, at(15)).indoor).toBeLessThan(off.indoor)
  })

  it('falls back to the floor while everyone is away', () => {
    const away = applyPatch(seedThermostat(seed, at(19)), { away: { on: true, floor: 30 } }, at(19))
    expect(away.away.floor).toBe(16)
    expect(goalOf(away)).toBe(16)
    expect(away.running).toBe('idle')
  })

  it('lets a room with its heat off fall behind the others', () => {
    let state = applyPatch(seedThermostat(seed, at(12)), { room: { id: 'room-a', heated: false } }, at(12))
    for (let minute = 5; minute <= 60; minute += 5) state = advance(state, at(12, minute))
    const cold = state.rooms.find(room => room.id === 'room-a')
    const warm = state.rooms.find(room => room.id === 'room-b')
    expect(cold && warm && cold.temp < warm.temp - 3).toBe(true)
  })

  it('gives every roommate a room beside the shared ones', () => {
    expect(seedThermostat(seed, at(12)).rooms.map(room => room.name)).toEqual(['Living room', 'Kitchen', 'Ada’s room', 'Ben’s room'])
  })

  it('totals a fortnight of heating and splits it between the people who live there', () => {
    const { history } = seedThermostat(seed, at(12))
    expect(history).toHaveLength(HISTORY_DAYS)
    expect(history[HISTORY_DAYS - 1].date).toBe('2026-01-14')
    const totals = historyTotals(history, 2)
    expect(totals.costCents).toBe(history.reduce((sum, day) => sum + day.costCents, 0))
    expect(totals.shareCents).toBe(Math.round(totals.costCents / 2))
  })
})

describe('the pretend backend', () => {
  beforeEach(() => {
    latency.read = 0
    latency.write = 0
    resetThermostat(seed.householdId)
  })

  it('remembers a change on this device', async () => {
    const first = await fetchThermostat(seed)
    const target = first.target === 22 ? 21 : 22
    const saved = await updateThermostat(seed, { target, fan: 'circulate' })
    expect(saved.target).toBe(target)
    const again = await fetchThermostat(seed)
    expect(again.target).toBe(target)
    expect(again.fan).toBe('circulate')
    expect(JSON.parse(localStorage.getItem('howsehowld:thermostat:house-test') ?? '{}').state.fan).toBe('circulate')
  })

  it('adds a room when someone moves in and keeps the settings of the rest', async () => {
    await updateThermostat(seed, { room: { id: 'room-a', heated: false } })
    const grown = await fetchThermostat({ ...seed, members: [...seed.members, { id: 'c', displayName: 'Cy' }] })
    expect(grown.rooms.map(room => room.id)).toEqual(['living', 'kitchen', 'room-a', 'room-b', 'room-c'])
    expect(grown.rooms.find(room => room.id === 'room-a')?.heated).toBe(false)
  })
})

describe('the story', () => {
  it('shows one chapter at a time, with nothing on screen between them', () => {
    expect(presence(2, 2)).toBe(1)
    expect(presence(2.15, 2)).toBe(1)
    expect(presence(2.5, 2)).toBe(0)
    expect(presence(2.5, 3)).toBe(0)
    expect(presence(2.3, 2)).toBeGreaterThan(0)
    expect(presence(2.3, 2)).toBeLessThan(1)
  })

  it('never runs off either end', () => {
    expect(activeChapter(-3)).toBe(0)
    expect(activeChapter(99)).toBe(CHAPTERS.length - 1)
    expect(activeChapter(3.4)).toBe(3)
  })
})

describe('the colour of a temperature', () => {
  it('runs from ice blue to ember', () => {
    const [coldRed, , coldBlue] = warmthRgb(14)
    const [hotRed, , hotBlue] = warmthRgb(28)
    expect(coldBlue).toBeGreaterThan(coldRed)
    expect(hotRed).toBeGreaterThan(hotBlue)
    expect(warmthRgb(-40)).toEqual(warmthRgb(14))
    expect(warmthCss(21, 0.5)).toMatch(/^rgb\(\d+ \d+ \d+ \/ 0\.5\)$/)
  })
})
