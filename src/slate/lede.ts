import type { AttentionItem } from '../lib/insights'
import { formatMoney } from '../lib/utils'
import { standing } from './tone'

/**
 * The sentence at the top of Overview: the house in one breath. It is built as
 * pieces so the figures can be set in ink (and money in its tone) while the
 * connecting words stay muted.
 */
type LedePiece = string | { strong: string; tone?: 'moss' | 'brick' }

const wholeDollars = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD', maximumFractionDigits: 0 })

/** Whole dollars read better in a sentence, but under $10 the cents are most of it. */
const sentenceMoney = (cents: number) => (Math.abs(cents) >= 1000 ? wholeDollars.format(Math.abs(cents) / 100) : formatMoney(Math.abs(cents)))

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/** "A, B and C": no comma before the "and", as people write it. */
function joinAnd(parts: LedePiece[][]): LedePiece[] {
  return parts.flatMap((part, index) => [
    ...(index === 0 ? [] : [index === parts.length - 1 ? ' and ' : ', ']),
    ...part,
  ])
}

interface Clause {
  /** Reads after "You have", or stands on its own. */
  kind: 'have' | 'alone'
  pieces: LedePiece[]
  count: number
}

/** What waits on the member, grouped by the kind of thing it is. */
function actionClauses(attention: Pick<AttentionItem, 'id' | 'level'>[], hour: number): Clause[] {
  const count = (...prefixes: string[]) => attention
    .filter(item => item.level === 'action' && prefixes.includes(item.id.split(':')[0])).length
  const clauses: Clause[] = []

  const chores = count('chore')
  if (chores) clauses.push({ kind: 'have', count: chores, pieces: [{ strong: plural(chores, 'chore', 'chores') }, hour >= 17 ? ' tonight' : ' today'] })

  const votes = count('vote', 'claim-vote')
  if (votes) clauses.push({ kind: 'have', count: votes, pieces: [{ strong: plural(votes, 'vote', 'votes') }, ' to cast'] })

  const photos = count('claim-photo')
  if (photos) clauses.push({ kind: 'have', count: photos, pieces: [{ strong: photos === 1 ? 'a photo' : plural(photos, 'photo', 'photos') }, ' to add'] })

  const payments = count('settlement', 'fund')
  if (payments) clauses.push({ kind: 'have', count: payments, pieces: [{ strong: payments === 1 ? 'a payment' : plural(payments, 'payment', 'payments') }, ' to confirm'] })

  const blocking = count('blocking')
  if (blocking) clauses.push({ kind: 'alone', count: blocking, pieces: ['your car is ', { strong: 'boxed in' }] })

  const prices = count('bill-price')
  if (prices) clauses.push({ kind: 'alone', count: prices, pieces: [{ strong: prices === 1 ? 'a bill' : plural(prices, 'bill', 'bills') }, prices === 1 ? ' needs' : ' need', ' this month’s price'] })

  const known = ['chore', 'vote', 'claim-vote', 'claim-photo', 'settlement', 'fund', 'blocking', 'bill-price']
  const other = attention.filter(item => item.level === 'action' && !known.includes(item.id.split(':')[0])).length
  if (other) clauses.push({ kind: 'have', count: other, pieces: [{ strong: plural(other, 'other thing', 'other things') }, ' to see to'] })

  return clauses
}

function capitalise(pieces: LedePiece[]): LedePiece[] {
  const [first, ...rest] = pieces
  if (first === undefined) return pieces
  if (typeof first === 'string') return [first.charAt(0).toUpperCase() + first.slice(1), ...rest]
  return [{ ...first, strong: first.strong.charAt(0).toUpperCase() + first.strong.slice(1) }, ...rest]
}

/**
 * Builds the lede. `balanceCents` is the member's net balance, or null when the
 * house does not use money. At most three things are named; past that the rest
 * are counted as "N more things".
 */
export function buildLede({
  name,
  hour,
  attention,
  balanceCents,
}: {
  name: string
  hour: number
  attention: Pick<AttentionItem, 'id' | 'level'>[]
  balanceCents: number | null
}): LedePiece[] {
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
  const pieces: LedePiece[] = [`${greeting}, `, { strong: name }, '. ']

  let clauses = actionClauses(attention, hour)
  if (clauses.length > 3) {
    const shown = clauses.slice(0, 2)
    const rest = clauses.slice(2).reduce((sum, clause) => sum + clause.count, 0)
    clauses = [...shown, { kind: 'have', count: rest, pieces: [{ strong: plural(rest, 'more thing', 'more things') }] }]
  }

  const have = clauses.filter(clause => clause.kind === 'have')
  const alone = clauses.filter(clause => clause.kind === 'alone')
  const parts: LedePiece[][] = []
  if (have.length) parts.push(['You have ', ...joinAnd(have.map(clause => clause.pieces))])
  for (const clause of alone) parts.push(clause.pieces)

  let money: LedePiece[] | undefined
  if (balanceCents !== null) {
    const amount = sentenceMoney(balanceCents)
    const side = standing(balanceCents)
    if (side === 'owed') money = ['the house owes you ', { strong: amount, tone: 'moss' }]
    else if (side === 'owes') money = ['you owe the house ', { strong: amount, tone: 'brick' }]
    else if (!parts.length) money = ['you’re settled up']
  }

  if (!parts.length) {
    pieces.push('Nothing needs you right now')
    if (money) pieces.push(', and ', ...money)
    pieces.push('.')
    return pieces
  }

  const sentence: LedePiece[] = parts.flatMap((part, index) => [...(index ? [', '] : []), ...part])
  if (money) sentence.push(', and ', ...money)
  pieces.push(...capitalise(sentence), '.')
  return pieces
}

/** The lede as plain text, for tests and for reading it out. */
export const ledeText = (pieces: LedePiece[]) =>
  pieces.map(piece => (typeof piece === 'string' ? piece : piece.strong)).join('')
