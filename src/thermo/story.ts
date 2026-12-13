import type { Framing } from './scene/rig'

/**
 * The story, in the order it is scrolled. Each chapter is one thing the
 * thermostat does, shown at one place in the camp.
 */
export const CHAPTERS = [
  { id: 'arrive', name: 'Now' },
  { id: 'target', name: 'Temperature' },
  { id: 'mode', name: 'Mode' },
  { id: 'air', name: 'Fan' },
  { id: 'rooms', name: 'Rooms' },
  { id: 'day', name: 'Schedule' },
  { id: 'away', name: 'Away' },
  { id: 'record', name: 'History' },
  { id: 'summary', name: 'Summary' },
] as const

export type ChapterId = (typeof CHAPTERS)[number]['id']

export const chapterIndex = (id: ChapterId) => CHAPTERS.findIndex(chapter => chapter.id === id)

/** Scroll distance given to each chapter, in viewport heights. */
export const CHAPTER_SPAN = 1.5

/** How much of a chapter's content shows at a point in the story: 1 while the camera rests on it, 0 once it has left. */
export function presence(progress: number, index: number) {
  const away = Math.abs(progress - index)
  if (away <= 0.2) return 1
  if (away >= 0.46) return 0
  const t = (0.46 - away) / 0.26
  return t * t * (3 - 2 * t)
}

/** The chapter the story is on, for everything that can only be about one. */
export function activeChapter(progress: number) {
  return Math.min(CHAPTERS.length - 1, Math.max(0, Math.round(progress)))
}

export const FRAMINGS: Record<ChapterId, Framing> = {
  arrive: {
    wide: { pos: [7.4, 1.75, 17.5], look: [-0.9, 2.0, 0], fov: 33, aperture: 0, shift: [0.17, -0.13] },
    tall: { pos: [4.6, 1.8, 25], look: [-0.4, 3.0, 0], fov: 44, aperture: 0, shift: [0, 0.1] },
  },
  target: {
    wide: { pos: [-1.75, 1.62, 10.35], look: [-3.9, 1.6, 5.1], fov: 33, aperture: 0.032, shift: [-0.17, 0] },
    tall: { pos: [-1.9, 1.8, 12.2], look: [-3.9, 1.5, 5.1], fov: 51, aperture: 0.022, shift: [0, 0.2] },
  },
  mode: {
    wide: { pos: [3.0, 1.0, 9.2], look: [0.5, 1.25, 1.6], fov: 33, aperture: 0.008, shift: [0.16, 0] },
    tall: { pos: [3.9, 1.15, 13.2], look: [0, 1.5, 1.2], fov: 44, aperture: 0.004, shift: [0, 0.17] },
  },
  air: {
    wide: { pos: [-3.3, 5.8, 7.0], look: [0.3, 1.7, -0.6], fov: 44, aperture: 0.006, shift: [0.15, 0] },
    tall: { pos: [2.2, 6.4, 13.4], look: [0, 2.5, 0], fov: 46, aperture: 0, shift: [0, 0.16] },
  },
  rooms: {
    wide: { pos: [1.2, 25.5, 9.2], look: [0, 0, -1.2], fov: 38, aperture: 0, shift: [-0.11, 0.01] },
    tall: { pos: [0.3, 47, 9], look: [0, 0, -1.6], fov: 50, aperture: 0, shift: [0, 0.25] },
  },
  day: {
    wide: { pos: [-4.2, 0.95, 21.5], look: [3.5, 5.6, -2.3], fov: 46, aperture: 0, shift: [0, 0.1] },
    tall: { pos: [-4.6, 1.0, 30], look: [1.6, 8.2, -2], fov: 56, aperture: 0, shift: [0, 0.31] },
  },
  away: {
    wide: { pos: [17, 9.5, 33], look: [0, 1.2, 0], fov: 27, aperture: 0, shift: [0.14, 0.02] },
    tall: { pos: [13, 12, 44], look: [0, 1.5, 0], fov: 36, aperture: 0, shift: [0, 0.16] },
  },
  record: {
    wide: { pos: [5.75, 1.02, 9.2], look: [4.3, 0.72, 6.6], fov: 27, aperture: 0.05, shift: [-0.16, 0.02] },
    tall: { pos: [5.2, 1.25, 10.3], look: [4.3, 0.72, 6.6], fov: 38, aperture: 0.035, shift: [0, 0.2] },
  },
  summary: {
    wide: { pos: [-2.3, 0.85, 7.2], look: [0.95, 1.5, 0], fov: 44, aperture: 0.005, shift: [0.17, 0] },
    tall: { pos: [-1.6, 0.9, 13.2], look: [0.3, 1.9, 0], fov: 50, aperture: 0, shift: [0, 0.22] },
  },
}
