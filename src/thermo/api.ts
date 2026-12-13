/**
 * A stand-in for the thermostat's backend. Nothing here talks to a furnace
 * yet: the settings are kept on this device and a small model of the house
 * warms and cools in response, so the page behaves the way the real one will.
 * When the house is wired up, `fetchThermostat` and `updateThermostat` are the
 * only two functions that need a real implementation.
 */

export type Mode = 'heat' | 'cool' | 'auto' | 'off'
export type Fan = 'auto' | 'low' | 'high' | 'circulate'
export type Running = 'heating' | 'cooling' | 'idle'
export type Unit = 'c' | 'f'

export interface Room {
  id: string
  name: string
  /** The member whose room this is, or null for a shared room. */
  memberId: string | null
  temp: number
  heated: boolean
}

export interface Period {
  id: 'wake' | 'day' | 'evening' | 'night'
  name: string
  /** Minutes after midnight. */
  start: number
  target: number
}

export interface HistoryDay {
  /** Local calendar day, YYYY-MM-DD. */
  date: string
  outdoor: number
  indoor: number
  /** Hours the heating ran. */
  hours: number
  kwh: number
  costCents: number
}

export interface Thermostat {
  target: number
  indoor: number
  outdoor: number
  humidity: number
  mode: Mode
  fan: Fan
  running: Running
  /** Set when someone changed the temperature by hand: the period it holds through. */
  hold: Period['id'] | null
  schedule: { enabled: boolean; periods: Period[] }
  away: { on: boolean; floor: number }
  limits: { min: number; max: number }
  unit: Unit
  rooms: Room[]
  history: HistoryDay[]
  /** When the model of the house was last moved forward, in epoch milliseconds. */
  updatedAt: number
}

/** The parts of the house a thermostat is told about when it is first set up. */
export interface HouseSeed {
  householdId: string
  members: Array<{ id: string; displayName: string }>
}

export type ThermostatPatch = Partial<Pick<Thermostat, 'target' | 'mode' | 'fan' | 'unit'>> & {
  schedule?: { enabled?: boolean; period?: Pick<Period, 'id'> & Partial<Pick<Period, 'start' | 'target'>> }
  away?: Partial<Thermostat['away']>
  room?: { id: string; heated: boolean }
  /** Drop a hold and go back to what the schedule says. */
  resume?: true
}

export const STEP = 0.5
export const HISTORY_DAYS = 14
const VERSION = 1
const KEY = 'howsehowld:thermostat'
/** Where an unheated house settles, and the least the heating will ever allow. */
const UNHEATED = 13.5
const FROST_FLOOR = 7
const AWAY_CEILING = 16
const KW = 9.2
const CENTS_PER_KWH = 14.1

export const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))
export const toStep = (value: number) => Math.round(value / STEP) * STEP
export const toFahrenheit = (celsius: number) => (celsius * 9) / 5 + 32
export const fromFahrenheit = (fahrenheit: number) => ((fahrenheit - 32) * 5) / 9

/** A repeatable stream of numbers in 0..1 for a piece of text. */
function seeded(text: string) {
  let state = 2166136261
  for (let i = 0; i < text.length; i += 1) state = Math.imul(state ^ text.charCodeAt(i), 16777619)
  return () => {
    state = Math.imul(state ^ (state >>> 15), 2246822507)
    state = Math.imul(state ^ (state >>> 13), 3266489909)
    state ^= state >>> 16
    return (state >>> 0) / 4294967296
  }
}

const dayKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

const minutesOf = (at: number) => {
  const date = new Date(at)
  return date.getHours() * 60 + date.getMinutes()
}

/** The weather outside: coldest before dawn, a few degrees kinder mid-afternoon. */
export function outdoorAt(at: number) {
  const date = new Date(at)
  const hour = date.getHours() + date.getMinutes() / 60
  const day = seeded(`sky-${dayKey(date)}`)()
  return Math.round((-11 + day * 5 + Math.cos(((hour - 15) / 24) * Math.PI * 2) * 3.5) * 2) / 2
}

/** The period a time of day falls in. Periods need not be stored in order. */
export function periodAt(periods: Period[], minutes: number) {
  const ordered = [...periods].sort((a, b) => a.start - b.start)
  let current = ordered[ordered.length - 1]
  for (const period of ordered) if (period.start <= minutes) current = period
  return current
}

/** The period that takes over next. */
export function periodAfter(periods: Period[], minutes: number) {
  const ordered = [...periods].sort((a, b) => a.start - b.start)
  return ordered.find(period => period.start > minutes) ?? ordered[0]
}

/** What the heating is actually aiming for, after away and off are taken into account. */
export function goalOf(state: Pick<Thermostat, 'target' | 'mode' | 'away'>) {
  if (state.mode === 'off') return FROST_FLOOR
  return state.away.on ? state.away.floor : state.target
}

function buildHistory(seed: HouseSeed, now: number, target: number): HistoryDay[] {
  const random = seeded(`history-${seed.householdId}`)
  return Array.from({ length: HISTORY_DAYS }, (_, i) => {
    const date = new Date(now)
    date.setHours(12, 0, 0, 0)
    date.setDate(date.getDate() - (HISTORY_DAYS - 1 - i))
    // A cold snap in the middle of the fortnight and a thaw toward the end.
    const outdoor = Math.round((-9 - Math.sin((i / (HISTORY_DAYS - 1)) * Math.PI * 1.35 + 0.5) * 8 + (random() - 0.5) * 5) * 2) / 2
    const indoor = Math.round((target - 0.4 + (random() - 0.5) * 0.9) * 10) / 10
    const hours = Math.round(clamp((indoor - outdoor) * 0.31 + (random() - 0.5) * 1.6, 1.5, 15.5) * 10) / 10
    const kwh = Math.round(hours * KW * 10) / 10
    return { date: dayKey(date), outdoor, indoor, hours, kwh, costCents: Math.round(kwh * CENTS_PER_KWH) }
  })
}

/** A house as it is the first time its thermostat is opened. */
export function seedThermostat(seed: HouseSeed, now: number): Thermostat {
  const periods: Period[] = [
    { id: 'wake', name: 'Wake', start: 6 * 60 + 30, target: 21 },
    { id: 'day', name: 'Day', start: 9 * 60, target: 19.5 },
    { id: 'evening', name: 'Evening', start: 17 * 60, target: 21.5 },
    { id: 'night', name: 'Night', start: 22 * 60 + 30, target: 18.5 },
  ]
  const target = periodAt(periods, minutesOf(now)).target
  const random = seeded(`rooms-${seed.householdId}`)
  const shared: Room[] = [
    { id: 'living', name: 'Living room', memberId: null, temp: 0, heated: true },
    { id: 'kitchen', name: 'Kitchen', memberId: null, temp: 0, heated: true },
  ]
  const bedrooms: Room[] = seed.members.slice(0, 6).map(member => ({
    id: `room-${member.id}`,
    name: `${member.displayName}’s room`,
    memberId: member.id,
    temp: 0,
    heated: true,
  }))
  const indoor = Math.round((target - 1.1) * 10) / 10
  return {
    target,
    indoor,
    outdoor: outdoorAt(now),
    humidity: 38,
    mode: 'heat',
    fan: 'auto',
    running: 'heating',
    hold: null,
    schedule: { enabled: true, periods },
    away: { on: false, floor: 12 },
    limits: { min: 16, max: 26 },
    unit: 'c',
    rooms: [...shared, ...bedrooms].map(room => ({ ...room, temp: Math.round((indoor + (random() - 0.5) * 1.4) * 10) / 10 })),
    history: buildHistory(seed, now, 20.5),
    updatedAt: now,
  }
}

/**
 * Moves the house forward to `now`: the schedule changes the target, the
 * heating switches on and off around it, and every room drifts toward what
 * it is being given. Returns a new state and leaves the old one alone.
 */
export function advance(state: Thermostat, now: number): Thermostat {
  const minutes = clamp((now - state.updatedAt) / 60000, 0, 240)
  const next: Thermostat = { ...state, rooms: state.rooms.map(room => ({ ...room })), updatedAt: now, outdoor: outdoorAt(now) }

  if (next.schedule.enabled) {
    const period = periodAt(next.schedule.periods, minutesOf(now))
    if (next.hold && next.hold !== period.id) next.hold = null
    if (!next.hold) next.target = clamp(period.target, next.limits.min, next.limits.max)
  } else {
    next.hold = null
  }

  const goal = goalOf(next)
  const heats = next.mode === 'heat' || next.mode === 'auto' || next.mode === 'off'
  const cools = (next.mode === 'cool' || next.mode === 'auto') && !next.away.on
  // The heating keeps running until it is a little past the mark, so it does not chatter on and off.
  const band = next.mode === 'auto' ? 1 : 0.3
  if (heats && next.indoor < goal - band) next.running = 'heating'
  else if (cools && next.indoor > goal + band) next.running = 'cooling'
  else if (next.running === 'heating' && (!heats || next.indoor >= goal + 0.1)) next.running = 'idle'
  else if (next.running === 'cooling' && (!cools || next.indoor <= goal - 0.1)) next.running = 'idle'

  // Sped up from a real house, where a degree takes a quarter of an hour, so that a change can be watched.
  const fan = next.fan === 'high' ? 1.25 : next.fan === 'low' ? 0.9 : 1
  const rate = next.running === 'heating' ? 0.7 * fan : next.running === 'cooling' ? -0.6 * fan : 0
  // Left alone, a house in winter loses its heat slowly; one being cooled is assumed to be gaining it.
  const ambient = next.mode === 'cool' ? 25.5 : next.mode === 'off' ? UNHEATED : UNHEATED + 4
  const drift = next.running === 'idle' ? (ambient - next.indoor) * (next.mode === 'off' ? 0.012 : 0.004) : 0
  const moved = next.indoor + (rate + drift) * minutes
  next.indoor = Math.round(
    (next.running === 'heating' ? Math.min(moved, goal + 0.15) : next.running === 'cooling' ? Math.max(moved, goal - 0.15) : moved) * 100,
  ) / 100

  const even = next.fan === 'circulate' ? 0.5 : next.fan === 'auto' ? 0.16 : 0.3
  next.rooms.forEach((room, i) => {
    // Every room sits a little off the hallway reading; one with its vent shut falls toward the cold.
    const offset = ((i * 37) % 9) / 9 - 0.45
    const settle = room.heated ? next.indoor + offset * (next.fan === 'circulate' ? 0.25 : 0.8) : Math.max(UNHEATED, next.indoor - 5.5)
    const share = 1 - Math.exp(-minutes * (room.heated ? even : 0.09))
    room.temp = Math.round((room.temp + (settle - room.temp) * share) * 100) / 100
  })
  next.humidity = Math.round(clamp(41 - (next.indoor - 18) * 1.3 + (next.fan === 'circulate' ? 2 : 0), 24, 55))
  return next
}

/** Applies a change someone made. Values outside what the house allows are brought back inside it. */
export function applyPatch(state: Thermostat, patch: ThermostatPatch, now: number): Thermostat {
  const next: Thermostat = {
    ...state,
    schedule: { ...state.schedule, periods: state.schedule.periods.map(period => ({ ...period })) },
    away: { ...state.away },
    rooms: state.rooms.map(room => ({ ...room })),
  }
  const { min, max } = next.limits
  if (patch.target !== undefined) {
    next.target = clamp(toStep(patch.target), min, max)
    next.hold = next.schedule.enabled ? periodAt(next.schedule.periods, minutesOf(now)).id : null
  }
  if (patch.mode) next.mode = patch.mode
  if (patch.fan) next.fan = patch.fan
  if (patch.unit) next.unit = patch.unit
  if (patch.schedule?.enabled !== undefined) {
    next.schedule.enabled = patch.schedule.enabled
    next.hold = null
  }
  const edit = patch.schedule?.period
  if (edit) {
    const period = next.schedule.periods.find(item => item.id === edit.id)
    if (period) {
      if (edit.target !== undefined) period.target = clamp(toStep(edit.target), min, max)
      if (edit.start !== undefined) {
        // A period cannot start at the same minute as another one.
        const start = clamp(Math.round(edit.start / 15) * 15, 0, 24 * 60 - 15)
        if (!next.schedule.periods.some(item => item !== period && item.start === start)) period.start = start
      }
    }
  }
  if (patch.resume) next.hold = null
  if (patch.away?.on !== undefined) next.away.on = patch.away.on
  if (patch.away?.floor !== undefined) next.away.floor = clamp(toStep(patch.away.floor), FROST_FLOOR, AWAY_CEILING)
  if (patch.room) {
    const room = next.rooms.find(item => item.id === patch.room?.id)
    if (room) room.heated = patch.room.heated
  }
  // Run the model once with no time passed, so the schedule and the heating react at once.
  return advance({ ...next, updatedAt: now }, now)
}

/** Minutes until the house reaches what it is aiming for, or null when it is not on its way anywhere. */
export function minutesToGoal(state: Thermostat) {
  if (state.running === 'idle') return null
  const gap = Math.abs(goalOf(state) - state.indoor)
  return Math.max(1, Math.round(gap / (state.running === 'heating' ? 0.7 : 0.6)))
}

/** The fortnight's cost and how much of it is each person's. */
export function historyTotals(history: HistoryDay[], people: number) {
  const costCents = history.reduce((sum, day) => sum + day.costCents, 0)
  const kwh = history.reduce((sum, day) => sum + day.kwh, 0)
  const hours = history.reduce((sum, day) => sum + day.hours, 0)
  return { costCents, kwh: Math.round(kwh), hours: Math.round(hours), shareCents: Math.round(costCents / Math.max(1, people)) }
}

interface Stored {
  version: number
  state: Thermostat
}

const memory = new Map<string, Thermostat>()

function read(seed: HouseSeed, now: number): Thermostat {
  const key = `${KEY}:${seed.householdId}`
  let state = memory.get(key)
  if (!state) {
    try {
      const stored = JSON.parse(globalThis.localStorage?.getItem(key) ?? 'null') as Stored | null
      if (stored?.version === VERSION && Array.isArray(stored.state?.rooms)) state = stored.state
    } catch {
      // Unreadable or blocked storage: start from a fresh house.
    }
  }
  if (!state) state = seedThermostat(seed, now)
  // The house may have gained or lost a roommate since it was stored.
  const fresh = seedThermostat(seed, now)
  const rooms = fresh.rooms.map(room => {
    const known = state.rooms.find(item => item.id === room.id)
    return known ? { ...known, name: room.name } : { ...room, temp: state.indoor }
  })
  // History always ends today, whatever day the settings were stored on.
  return { ...state, rooms, history: fresh.history }
}

function write(seed: HouseSeed, state: Thermostat) {
  const key = `${KEY}:${seed.householdId}`
  memory.set(key, state)
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify({ version: VERSION, state } satisfies Stored))
  } catch {
    // Private browsing or a full disk: the settings last for this visit only.
  }
}

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

/** How long the pretend network takes. Tests set this to zero. */
export const latency = { read: 240, write: 320 }

export async function fetchThermostat(seed: HouseSeed): Promise<Thermostat> {
  await wait(latency.read)
  const state = advance(read(seed, Date.now()), Date.now())
  write(seed, state)
  return state
}

export async function updateThermostat(seed: HouseSeed, patch: ThermostatPatch): Promise<Thermostat> {
  // The change is kept the moment it is asked for, so closing the page straight afterwards does not
  // lose it. Only the answer takes its time.
  const now = Date.now()
  const state = applyPatch(advance(read(seed, now), now), patch, now)
  write(seed, state)
  await wait(latency.write)
  return state
}

/** Forgets everything stored for a house. For tests. */
export function resetThermostat(householdId: string) {
  const key = `${KEY}:${householdId}`
  memory.delete(key)
  try {
    globalThis.localStorage?.removeItem(key)
  } catch {
    // Nothing was stored.
  }
}
