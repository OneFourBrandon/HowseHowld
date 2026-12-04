/**
 * Slate's colours each carry one meaning.
 * Moss: done, or in credit. Brass: waiting on someone. Brick: missed, or owed.
 * Steel: scheduled. Iris marks classes, and ink is the neutral.
 * Ember is the one accent and means "you, now": your turn, needs you, today.
 */
export type Tone = 'moss' | 'brass' | 'brick' | 'steel' | 'iris' | 'ink' | 'ember'

export const toneClass = (tone?: Tone) => (tone ? `sl-tone-${tone}` : undefined)

/**
 * Where a balance stands. Every card and sentence about money asks this, so they
 * agree: a balance is settled only at exactly zero, and any cent either way counts.
 */
export const standing = (cents: number): 'owed' | 'owes' | 'settled' =>
  (cents > 0 ? 'owed' : cents < 0 ? 'owes' : 'settled')

/** The tone for a balance: moss when the house owes you, brick when you owe it. */
export const balanceTone = (cents: number): Tone | undefined =>
  ({ owed: 'moss', owes: 'brick', settled: undefined } as const)[standing(cents)]
