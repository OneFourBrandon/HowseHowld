import { describe, expect, it } from 'vitest'
import { buildLede, ledeText } from './lede'
import { demoSnapshot } from '../data/demo'
import { readableOn } from './color'
import { dayMarks, describeDay, describeSegments, segmentStates } from './marks'
import { standing } from './tone'
import { counterpartLine, dayNote, dayTitle, firstName, orderAdds } from './words'

const action = (id: string) => ({ id, level: 'action' as const })
const note = (id: string) => ({ id, level: 'note' as const })

describe('the overview sentence', () => {
  it('names what is waiting, then the money, with the figures picked out', () => {
    const pieces = buildLede({
      name: 'Brandon',
      hour: 19,
      attention: [action('chore:1'), action('vote:a'), action('vote:b'), action('claim-vote:c'), action('settlement:s'), note('owe-house')],
      balanceCents: 248_502,
    })
    expect(ledeText(pieces)).toBe(
      'Good evening, Brandon. You have 1 chore tonight, 3 votes to cast and a payment to confirm, and the house owes you $2,485.',
    )
    // Figures are set apart from the connecting words, and money carries its tone.
    expect(pieces).toContainEqual({ strong: '3 votes' })
    expect(pieces).toContainEqual({ strong: '$2,485', tone: 'moss' })
  })

  it('says today before five and tonight after', () => {
    const text = (hour: number) => ledeText(buildLede({ name: 'Maya', hour, attention: [action('chore:1'), action('chore:2')], balanceCents: null }))
    expect(text(9)).toBe('Good morning, Maya. You have 2 chores today.')
    expect(text(16)).toBe('Good afternoon, Maya. You have 2 chores today.')
    expect(text(17)).toBe('Good afternoon, Maya. You have 2 chores tonight.')
  })

  it('says nothing needs you, and adds the balance only when there is one', () => {
    expect(ledeText(buildLede({ name: 'Noah', hour: 20, attention: [note('my-miss:1')], balanceCents: 0 })))
      .toBe('Good evening, Noah. Nothing needs you right now, and you’re settled up.')
    expect(ledeText(buildLede({ name: 'Noah', hour: 20, attention: [], balanceCents: -82_834 })))
      .toBe('Good evening, Noah. Nothing needs you right now, and you owe the house $828.')
    expect(ledeText(buildLede({ name: 'Noah', hour: 20, attention: [], balanceCents: null })))
      .toBe('Good evening, Noah. Nothing needs you right now.')
    // Settled adds nothing when there is something else to say.
    expect(ledeText(buildLede({ name: 'Noah', hour: 20, attention: [action('fund:1'), action('fund:2')], balanceCents: 0 })))
      .toBe('Good evening, Noah. You have 2 payments to confirm.')
  })

  it('keeps the driveway and bill prices as their own clauses', () => {
    expect(ledeText(buildLede({ name: 'Liam', hour: 8, attention: [action('blocking:1'), action('bill-price:b')], balanceCents: -1_000 })))
      .toBe('Good morning, Liam. Your car is boxed in, a bill needs this month’s price, and you owe the house $10.')
  })

  it('greets by the time of day, turning at noon and at six', () => {
    const greeting = (hour: number) => ledeText(buildLede({ name: 'Maya', hour, attention: [], balanceCents: null })).split(',')[0]
    expect([0, 11, 12, 17, 18, 23].map(greeting)).toEqual([
      'Good morning', 'Good morning', 'Good afternoon', 'Good afternoon', 'Good evening', 'Good evening',
    ])
  })

  it('counts photos and bill prices the way people say them', () => {
    const text = (...ids: string[]) => ledeText(buildLede({ name: 'Maya', hour: 9, attention: ids.map(action), balanceCents: null }))
    expect(text('claim-photo:1')).toBe('Good morning, Maya. You have a photo to add.')
    expect(text('claim-photo:1', 'claim-photo:2')).toBe('Good morning, Maya. You have 2 photos to add.')
    expect(text('bill-price:1', 'bill-price:2')).toBe('Good morning, Maya. 2 bills need this month’s price.')
    expect(text('settlement:1')).toBe('Good morning, Maya. You have a payment to confirm.')
  })

  it('agrees with the money cards about small balances', () => {
    const money = (balanceCents: number) => ledeText(buildLede({ name: 'Noah', hour: 20, attention: [], balanceCents }))
    // Any cent either way is a balance, as the cards show it; only zero is settled.
    expect(money(49)).toBe('Good evening, Noah. Nothing needs you right now, and the house owes you $0.49.')
    expect(money(-1)).toBe('Good evening, Noah. Nothing needs you right now, and you owe the house $0.01.')
    expect(money(950)).toBe('Good evening, Noah. Nothing needs you right now, and the house owes you $9.50.')
    expect(money(0)).toBe('Good evening, Noah. Nothing needs you right now, and you’re settled up.')
    // From $10 up the sentence rounds to whole dollars.
    expect(money(1_049)).toBe('Good evening, Noah. Nothing needs you right now, and the house owes you $10.')
    expect([49, -1, 0].map(standing)).toEqual(['owed', 'owes', 'settled'])
  })

  it('names at most three things and counts the rest', () => {
    const pieces = buildLede({
      name: 'Brandon',
      hour: 13,
      attention: [action('chore:1'), action('vote:1'), action('settlement:1'), action('settlement:2'), action('blocking:1')],
      balanceCents: null,
    })
    expect(ledeText(pieces)).toBe('Good afternoon, Brandon. You have 1 chore today, 1 vote to cast and 3 more things.')
  })
})

describe('slate wording', () => {
  it('titles a day and leaves the weekday out of its note when the title already says it', () => {
    expect(dayTitle('2026-12-03', '2026-12-03')).toBe('Today')
    expect(dayNote('2026-12-03', '2026-12-03')).toBe('Thursday, December 3')
    expect(dayTitle('2026-12-19', '2026-12-03')).toBe('Saturday')
    expect(dayNote('2026-12-19', '2026-12-03')).toBe('December 19')
  })

  it('describes who is on the other side of a balance', () => {
    const maya = { displayName: 'Maya' }
    const liam = { displayName: 'Liam' }
    const noah = { displayName: 'Noah' }
    expect(counterpartLine(248_502, [maya, liam, noah].map(member => ({ member, netCents: -82_834 }))))
      .toBe('Maya, Liam and Noah owe $828.34 each')
    expect(counterpartLine(5_000, [{ member: maya, netCents: -5_000 }])).toBe('Maya owes $50.00')
    expect(counterpartLine(5_000, [{ member: maya, netCents: -1_000 }, { member: liam, netCents: -4_000 }]))
      .toBe('2 roommates owe the house')
    expect(counterpartLine(-2_000, [{ member: noah, netCents: 2_000 }])).toBe('Noah is owed $20.00')
    expect(counterpartLine(0, [])).toBe('Nobody owes anybody')
  })

  it('greets people by their first name', () => {
    expect(firstName('Brandon')).toBe('Brandon')
    expect(firstName('  Maria José Fernández-Castillo ')).toBe('Maria')
  })

  it('sets every roommate’s initials in a colour that reads on their avatar', () => {
    const luminance = (hex: string) => {
      const [red, green, blue] = [1, 3, 5].map(offset => {
        const channel = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255
        return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4
      })
      return .2126 * red + .7152 * green + .0722 * blue
    }
    const ratio = (one: string, two: string) => {
      const [light, dark] = [luminance(one), luminance(two)].sort((left, right) => right - left)
      return (light + .05) / (dark + .05)
    }
    for (const member of demoSnapshot.members) {
      expect(ratio(member.color, readableOn(member.color))).toBeGreaterThanOrEqual(4.5)
    }
    expect(readableOn('#1b1916')).toBe('#ffffff')
    expect(readableOn('#f3efe8')).toBe('#14161a')
  })

  it('puts the adds for the page you are on first', () => {
    const adds = [{ to: '/chores', label: 'Chore' }, { to: '/money', label: 'Shared purchase' }, { to: '/money', label: 'Payment' }, { to: '/calendar', label: 'Event' }]
    expect(orderAdds(adds, '/money').map(add => add.label)).toEqual(['Shared purchase', 'Payment', 'Chore', 'Event'])
    expect(orderAdds(adds, '/').map(add => add.label)).toEqual(['Chore', 'Shared purchase', 'Payment', 'Event'])
  })
})

describe('slate chart marks', () => {
  it('gives each kind of thing on a day one dot: solid, hollow while ahead, brick when missed', () => {
    expect(dayMarks([
      { kind: 'event', state: 'ahead' },
      { kind: 'chore', state: 'done' },
      { kind: 'chore', state: 'ahead' },
      { kind: 'class', state: 'done' },
      { kind: 'exam', state: 'ahead' },
    ])).toEqual([
      { tone: 'moss', fill: 'solid' },
      { tone: 'steel', fill: 'hollow' },
      { tone: 'iris', fill: 'solid' },
    ])
    expect(dayMarks([{ kind: 'chore', state: 'missed' }, { kind: 'chore', state: 'done' }]))
      .toEqual([{ tone: 'brick', fill: 'missed' }])
    expect(dayMarks([{ kind: 'chore', state: 'grace' }])).toEqual([{ tone: 'moss', fill: 'hollow' }])
    // No more than three, in a fixed order.
    expect(dayMarks([
      { kind: 'exit', state: 'ahead' },
      { kind: 'class', state: 'ahead' },
      { kind: 'event', state: 'ahead' },
      { kind: 'bill', state: 'ahead' },
    ]).map(mark => mark.tone)).toEqual(['brass', 'steel', 'iris'])
  })

  it('reads a day out in words', () => {
    expect(describeDay('2026-12-03', [{ kind: 'chore' }, { kind: 'event' }, { kind: 'event' }]))
      .toBe('Thursday, December 3: 1 chore, 2 events')
    expect(describeDay('2026-12-04', [])).toBe('Friday, December 4: nothing scheduled')
  })

  it('lays chores out one segment each, done first and missed last', () => {
    const counts = { done: 1, grace: 1, open: 2, missed: 1 }
    expect(segmentStates(counts)).toEqual(['done', 'grace', 'open', 'open', 'missed'])
    expect(describeSegments(counts)).toBe('1 done, 1 in grace, 2 to do, 1 missed')
    expect(describeSegments({ done: 0, grace: 0, open: 3, missed: 0 })).toBe('0 done, 3 to do, 0 missed')
  })
})
