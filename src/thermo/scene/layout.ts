/**
 * Where everything stands. The house is drawn as a camp of snow domes: the
 * largest is the living room, and every other room gets a smaller dome joined
 * to it by a covered passage. Distances are metres. The main door faces +Z,
 * which is where the story begins.
 */
export interface DomeSpec {
  id: string
  x: number
  z: number
  /** Outer radius at the ground. */
  radius: number
  height: number
  thickness: number
  courses: number
  /** Direction its lit ice window faces, radians, measured from +Z toward +X. */
  windowAngle: number
  main: boolean
}

export interface Passage {
  ax: number
  az: number
  bx: number
  bz: number
  /** Half the inner width. */
  half: number
  /** Height of the straight part of the wall before the vault starts. */
  leg: number
  wall: number
}

export interface CampLayout {
  domes: DomeSpec[]
  /** The entrance tunnel first, then one passage per smaller dome. */
  passages: Passage[]
  instrument: { x: number; z: number }
  mast: { x: number; z: number }
  core: { x: number; z: number; angle: number }
  skis: { x: number; z: number }
  /** Packed-snow paths, as polylines. */
  trails: Array<Array<[number, number]>>
}

export const MAX_DOMES = 8
export const MAIN_RADIUS = 2.7
const ENTRANCE_LENGTH = 1.55

export const WIND = { x: 0.82, z: 0.57 }

export function layoutCamp(roomIds: string[]): CampLayout {
  const ids = roomIds.slice(0, MAX_DOMES)
  const main: DomeSpec = {
    id: ids[0] ?? 'main',
    x: 0,
    z: 0,
    radius: MAIN_RADIUS,
    height: 2.5,
    thickness: 0.36,
    courses: 8,
    windowAngle: -0.62,
    main: true,
  }
  const domes = [main]
  const mouth = MAIN_RADIUS + ENTRANCE_LENGTH
  const passages: Passage[] = [{ ax: 0, az: MAIN_RADIUS - 0.75, bx: 0, bz: mouth, half: 0.6, leg: 0.5, wall: 0.3 }]

  const others = ids.slice(1)
  others.forEach((id, index) => {
    // Spread around the back and sides, leaving the front open for the door.
    const spread = others.length > 1 ? index / (others.length - 1) : 0.5
    const degrees = others.length > 1 ? 82 + spread * 196 : 180
    const angle = (degrees * Math.PI) / 180
    // The first of them (the kitchen) is a little larger than a bedroom.
    const radius = index === 0 ? 1.95 : 1.62 + ((index * 7) % 3) * 0.09
    // A full camp of seven stands a little further out, or neighbours would run into each other.
    const distance = MAIN_RADIUS + radius + 1.25 + (index % 2) * 0.35 + (others.length > 6 ? 1.1 : 0)
    const x = Math.sin(angle) * distance
    const z = Math.cos(angle) * distance
    domes.push({
      id,
      x,
      z,
      radius,
      height: radius * 0.93,
      thickness: 0.3,
      courses: 6,
      // Turned toward the front, so its window is seen from the path in.
      windowAngle: Math.atan2(x * 0.35, 1) + (x > 0 ? 0.25 : -0.25),
      main: false,
    })
    const nx = Math.sin(angle)
    const nz = Math.cos(angle)
    passages.push({
      ax: nx * (MAIN_RADIUS - 0.3),
      az: nz * (MAIN_RADIUS - 0.3),
      bx: x - nx * (radius - 0.3),
      bz: z - nz * (radius - 0.3),
      half: 0.46,
      leg: 0.34,
      wall: 0.24,
    })
  })

  const instrument = { x: -3.9, z: 5.1 }
  const mast = { x: 5.3, z: 2.6 }
  const core = { x: 4.3, z: 6.6, angle: -0.5 }
  const door: [number, number] = [0, mouth + 0.2]
  return {
    domes,
    passages,
    instrument,
    mast,
    core,
    skis: { x: 1.32, z: mouth - 0.35 },
    trails: [
      [door, [0.1, mouth + 2.2], [1.2, 9.5], [3.5, 15], [6, 24]],
      [[0, mouth + 1.2], [-1.6, 5.6], [instrument.x + 0.55, instrument.z + 0.25]],
      [[0.2, mouth + 1.4], [2.4, 5.4], [core.x - 0.6, core.z - 0.1]],
      [[2.6, 5.1], [4.2, 3.9], [mast.x - 0.3, mast.z + 0.4]],
    ],
  }
}

/** Distance from a point to a line segment, and how far along it the nearest point is (0..1). */
export function toSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number) {
  const dx = bx - ax
  const dz = bz - az
  const length2 = dx * dx + dz * dz
  const t = length2 > 0 ? Math.min(1, Math.max(0, ((px - ax) * dx + (pz - az) * dz) / length2)) : 0
  return { distance: Math.hypot(px - (ax + dx * t), pz - (az + dz * t)), t }
}
