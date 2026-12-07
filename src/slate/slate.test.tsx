import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Suspense } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppearanceSettings } from '../components/AppearanceSettings'
import { getAppearance, resetAppearanceCache, useDesign } from '../lib/appearance'
import { SlateSettingsPage } from '../lib/switchDesign'
import { demoSnapshot } from '../data/demo'
import { ChoresPage } from '../pages/ChoresPage'
import { DrivewayPage } from '../pages/DrivewayPage'
import { MoneyPage } from '../pages/MoneyPage'
import { AppDataProvider } from '../state/AppDataContext'
import { OverviewPage } from './OverviewPage'
import { SlateShell } from './SlateShell'

// Both settings pages register the service worker through a module that only
// exists in a real build. The design switch preloads them, so stand them in.
vi.mock('./SettingsPage', async () => {
  const { createElement } = await import('react')
  return { SettingsPage: () => createElement('p', null, 'Slate settings page') }
})
vi.mock('../pages/SettingsPage', () => ({ SettingsPage: () => null }))

/**
 * slate.css marks the root element with `--sl-loaded` so the app can tell the
 * stylesheet arrived. To act out a stylesheet that failed to load, override
 * the mark inline with a value the check rejects.
 */
const stylesheetArrived = (arrived: boolean) => {
  if (arrived) document.documentElement.style.removeProperty('--sl-loaded')
  else document.documentElement.style.setProperty('--sl-loaded', '0')
}

/** The shell with the real pages behind it, so New can move between them. */
function renderPages(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppDataProvider>
        <Routes>
          <Route element={<SlateShell />}>
            <Route path="/" element={<OverviewPage />} />
            <Route path="/chores" element={<ChoresPage />} />
            <Route path="/money" element={<MoneyPage />} />
          </Route>
        </Routes>
      </AppDataProvider>
    </MemoryRouter>,
  )
}

function renderInHouse(path: string, page: React.ReactNode) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppDataProvider>
        <Routes>
          <Route element={<SlateShell />}>
            <Route path="*" element={page} />
          </Route>
        </Routes>
      </AppDataProvider>
    </MemoryRouter>,
  )
}

describe('the design switch', () => {
  beforeEach(() => {
    localStorage.clear()
    // The classic Settings page only shows on a device that chose classic.
    localStorage.setItem('howsehowld:design', 'classic')
    document.documentElement.dataset.design = 'classic'
    delete document.documentElement.dataset.theme
    stylesheetArrived(true)
    resetAppearanceCache()
  })

  it('is on in the classic design, and turning it off goes to the new design and back', async () => {
    const user = userEvent.setup()
    render(<AppearanceSettings />)
    const toggle = screen.getByRole('switch', { name: 'Classic design' })
    expect(toggle).toHaveAttribute('aria-checked', 'true')

    await user.click(toggle)
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'false'))
    expect(getAppearance()).toEqual({ design: 'slate', theme: 'dark' })
    expect(document.documentElement.dataset.design).toBe('slate')
    expect(localStorage.getItem('howsehowld:design')).toBe('slate')

    await user.click(toggle)
    await waitFor(() => expect(document.documentElement.dataset.design).toBe('classic'))
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    expect(localStorage.getItem('howsehowld:design')).toBe('classic')
  })

  it('lands on the new design without ever showing a loading screen', async () => {
    const user = userEvent.setup()
    const fallbackShown = vi.fn()
    function Fallback() {
      fallbackShown()
      return <p>Loading</p>
    }
    // The same shape as App: one Suspense boundary around whichever design is on.
    function Switcher() {
      const slate = useDesign() === 'slate'
      return <Suspense fallback={<Fallback />}>{slate ? <SlateSettingsPage /> : <AppearanceSettings />}</Suspense>
    }
    render(<Switcher />)

    await user.click(screen.getByRole('switch', { name: 'Classic design' }))
    expect(await screen.findByText('Slate settings page')).toBeInTheDocument()
    expect(fallbackShown).not.toHaveBeenCalled()
  })

  it('stays on classic and says so when the new design’s stylesheet did not arrive', async () => {
    stylesheetArrived(false)
    const user = userEvent.setup()
    render(<AppearanceSettings />)

    await user.click(screen.getByRole('switch', { name: 'Classic design' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded')
    expect(document.documentElement.dataset.design).toBe('classic')
    expect(screen.getByRole('switch', { name: 'Classic design' })).toHaveAttribute('aria-checked', 'true')
  })
})

describe('the slate design', () => {
  beforeEach(() => {
    localStorage.clear()
    document.documentElement.dataset.design = 'slate'
    document.documentElement.dataset.theme = 'dark'
    stylesheetArrived(true)
    resetAppearanceCache()
  })

  it('opens the overview on what is waiting on the member and lets them finish a chore there', async () => {
    const user = userEvent.setup()
    renderInHouse('/', <OverviewPage />)

    expect(screen.getByRole('heading', { level: 1, name: 'Overview' })).toBeInTheDocument()
    const needsYou = screen.getByRole('region', { name: 'Needs you' })
    expect(within(needsYou).getByText('Stove & counters')).toBeInTheDocument()
    expect(within(needsYou).getByText(/Confirm \$12\.00 from Noah/)).toBeInTheDocument()

    await user.click(within(needsYou).getByRole('button', { name: 'Mark done: Stove & counters' }))
    expect(await screen.findByRole('status')).toHaveTextContent('Task checked off')
    expect(within(needsYou).queryByText('Stove & counters')).not.toBeInTheDocument()
  })

  it('folds several votes into one row that opens in place', async () => {
    const user = userEvent.setup()
    renderInHouse('/', <OverviewPage />)
    const needsYou = screen.getByRole('region', { name: 'Needs you' })
    const votes = within(needsYou).getByRole('button', { name: /^3 votes to cast/ })
    expect(votes).toHaveAttribute('aria-expanded', 'false')
    expect(within(needsYou).queryByText('Vote on Liam’s missed chore')).not.toBeVisible()

    await user.click(votes)
    expect(votes).toHaveAttribute('aria-expanded', 'true')
    expect(within(needsYou).getByText('Vote on Liam’s missed chore')).toBeVisible()
    expect(within(needsYou).getByText('Did Maya really do it?')).toBeVisible()
  })

  it('counts what is waiting on the member in the navigation', () => {
    renderInHouse('/', <OverviewPage />)
    const rail = screen.getAllByRole('navigation', { name: 'Primary' })[0]
    // Three votes and one chore under Chores, one payment to confirm under Money.
    expect(within(rail).getByRole('link', { name: 'Chores, 4 waiting on you' })).toBeInTheDocument()
    expect(within(rail).getByRole('link', { name: 'Money, 1 waiting on you' })).toBeInTheDocument()
    expect(within(rail).getByRole('link', { name: 'Calendar' })).toBeInTheDocument()
  })

  it('keeps the chore dialogs working behind the new chores layout', async () => {
    const user = userEvent.setup()
    renderInHouse('/chores', <ChoresPage />)

    expect(await screen.findByRole('region', { name: 'Coming up' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Who did what' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'New chore' }))
    expect(screen.getByRole('dialog', { name: 'Create a chore' })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Repeats' })).toBeInTheDocument()
  })

  it('names the chores on a day in the who-did-what grid on hover', async () => {
    const user = userEvent.setup()
    renderInHouse('/chores', <ChoresPage />)
    const grid = await screen.findByRole('region', { name: 'Who did what' })
    const cell = grid.querySelector<HTMLElement>('.sl-wgrid-cell[tabindex]')!
    expect(cell).not.toBeNull()
    const title = cell.getAttribute('aria-label')!.split(': ')[1].split(',')[0]
    await user.hover(cell)
    const tip = await screen.findByRole('tooltip')
    expect(within(tip).getByText(title)).toBeInTheDocument()
    await user.unhover(cell)
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
  })

  it('says the face on a routine is who it goes to next', async () => {
    renderInHouse('/chores', <ChoresPage />)
    const routines = await screen.findByRole('region', { name: 'Routines' })
    const stove = within(routines).getByText('Stove & counters').closest('.routine-row') as HTMLElement
    expect(within(stove).getByText('Next')).toBeInTheDocument()
    expect(within(stove).getByRole('img', { name: 'Liam' })).toBeInTheDocument()
  })

  it('runs a routine’s menu from the keyboard and asks before deleting', async () => {
    const user = userEvent.setup()
    renderInHouse('/chores', <ChoresPage />)

    const trigger = await screen.findByRole('button', { name: 'Actions for Stove & counters' })
    await user.click(trigger)
    const menu = screen.getByRole('menu', { name: 'Actions for Stove & counters' })
    // The menu takes focus, and the arrow keys move through it.
    expect(within(menu).getByRole('menuitem', { name: 'Pause' })).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(within(menu).getByRole('menuitem', { name: 'Edit' })).toHaveFocus()
    await user.keyboard('{End}')
    expect(within(menu).getByRole('menuitem', { name: 'Delete' })).toHaveFocus()

    // Escape closes it and hands focus back to the button that opened it.
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()

    await user.click(trigger)
    await user.click(screen.getByRole('menuitem', { name: 'Delete' }))
    const dialog = screen.getByRole('dialog', { name: 'Delete Stove & counters?' })
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    // Closing the dialog puts focus back on the menu button it came from.
    await waitFor(() => expect(trigger).toHaveFocus())
  })

  it('moves focus into a classic dialog opened from a menu, and back out when it closes', async () => {
    const user = userEvent.setup()
    renderInHouse('/chores', <ChoresPage />)

    const trigger = await screen.findByRole('button', { name: 'Actions for Stove & counters' })
    await user.click(trigger)
    await user.click(screen.getByRole('menuitem', { name: 'Edit' }))
    const dialog = screen.getByRole('dialog', { name: 'Edit chore' })
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true))

    await user.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await waitFor(() => expect(trigger).toHaveFocus())
  })

  it('shows money with the shared purchase and bill dialogs still attached', async () => {
    const user = userEvent.setup()
    renderInHouse('/money', <MoneyPage />)

    expect(await screen.findByRole('region', { name: /^Your balance/ })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Add purchase' }))
    expect(screen.getByRole('dialog', { name: 'Add a shared purchase' })).toBeInTheDocument()
  })

  it('keeps each roommate’s balance readable as a table row, with a button to open it', async () => {
    const user = userEvent.setup()
    renderInHouse('/money', <MoneyPage />)

    const balances = await screen.findByRole('region', { name: 'Balances' })
    const row = within(balances).getByRole('row', { name: /Maya/ })
    expect(within(row).getAllByRole('cell').length).toBeGreaterThan(1)
    expect(within(row).getByText('−$828.34')).toBeInTheDocument()

    await user.click(within(row).getByRole('button', { name: 'View balance for Maya' }))
    expect(screen.getByRole('dialog', { name: 'Maya\'s balance' })).toBeInTheDocument()
  })

  it('asks for a reason in a dialog before deleting a charge', async () => {
    const user = userEvent.setup()
    renderInHouse('/money', <MoneyPage />)

    await user.click(await screen.findByRole('button', { name: 'More for Kitchen spices' }))
    await user.click(screen.getByRole('menuitem', { name: 'Delete charge Kitchen spices' }))
    const dialog = screen.getByRole('dialog', { name: 'Delete Kitchen spices?' })
    const confirm = within(dialog).getByRole('button', { name: 'Delete charge' })
    expect(confirm).toBeDisabled()
    await user.type(within(dialog).getByRole('textbox', { name: 'Why are you deleting it?' }), 'Entered twice')
    await user.click(confirm)
    expect(await screen.findByText(/Kitchen spices \(deleted\)/)).toBeInTheDocument()
  })

  it('opens the overview with one sentence about the house', () => {
    renderInHouse('/', <OverviewPage />)
    expect(document.querySelector('.sl-lede')?.textContent).toMatch(
      // The balance has its own card beside the sentence, so the sentence leaves it out.
      /^Good (morning|afternoon|evening), Brandon\. You have 1 chore (today|tonight), 3 votes to cast and a payment to confirm\.$/,
    )
  })

  it('picks a day from the week strip by tap, arrows and keys, and finds its way back to today', async () => {
    const user = userEvent.setup()
    renderInHouse('/', <OverviewPage />)

    const strip = screen.getByRole('group', { name: 'Pick a day' })
    const days = within(strip).getAllByRole('button')
    expect(days).toHaveLength(7)
    const today = days.find(day => day.getAttribute('aria-pressed') === 'true')!
    // Each day reads out what is on it, and only the picked day is in the tab order.
    expect(today).toHaveAccessibleName(/^\w+day, \w+ \d{1,2}: .*\d+ chores?/)
    expect(today).toHaveAttribute('tabindex', '0')
    expect(days.filter(day => day.getAttribute('tabindex') === '0')).toHaveLength(1)
    expect(screen.getByRole('region', { name: 'Today' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Next week' }))
    expect(screen.queryByRole('region', { name: 'Today' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Back to today' }))
    expect(screen.getByRole('region', { name: 'Today' })).toBeInTheDocument()

    // The arrow keys move the pick a day at a time, and focus goes with it.
    const picked = within(strip).getByRole('button', { pressed: true })
    picked.focus()
    await user.keyboard('{ArrowRight}')
    const next = within(screen.getByRole('group', { name: 'Pick a day' })).getByRole('button', { pressed: true })
    expect(next).not.toBe(picked)
    expect(next).toHaveFocus()
    expect(screen.queryByRole('region', { name: 'Today' })).not.toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Tomorrow' })).toBeInTheDocument()

    const mine = screen.getByRole('button', { name: 'Just mine' })
    expect(mine).toHaveAttribute('aria-pressed', 'false')
    await user.click(mine)
    expect(mine).toHaveAttribute('aria-pressed', 'true')
  })

  it('puts the member’s chore in its own card with one button to finish it', async () => {
    const user = userEvent.setup()
    renderInHouse('/chores', <ChoresPage />)

    const turn = await screen.findByRole('region', { name: 'Your turn: Stove & counters' })
    expect(within(turn).getByRole('heading', { name: 'Stove & counters' })).toBeInTheDocument()
    // The list under it carries on from the card rather than repeating the chore.
    expect(screen.getAllByRole('button', { name: 'Mark done: Stove & counters' })).toHaveLength(1)
    expect(within(screen.getByRole('region', { name: 'Coming up' })).queryByText('Stove & counters')).not.toBeInTheDocument()

    await user.click(within(turn).getByRole('button', { name: 'Mark done: Stove & counters' }))
    expect(await screen.findByRole('status')).toHaveTextContent('Task checked off')
  })

  it('opens New from the dock with this page’s adds first, then goes to the right dialog', async () => {
    const user = userEvent.setup()
    renderPages('/money')
    await screen.findByRole('region', { name: /^Your balance/ })

    // One New for phones in the dock and one for desktops in the top bar; CSS shows one at a time.
    expect(screen.getAllByRole('button', { name: 'New' })).toHaveLength(2)
    const dock = document.querySelector<HTMLElement>('.sl-dock')!
    await user.click(within(dock).getByRole('button', { name: 'New' }))
    const menu = within(dock).getByRole('menu', { name: 'Add to the house' })
    expect(menu.closest('.sl-pop')).toHaveAttribute('data-placement', 'top')
    const items = within(menu).getAllByRole('menuitem')
    expect(items.map(item => item.textContent)).toEqual([
      'Shared purchase', 'Payment to a roommate', 'Chore', 'Calendar event', 'Driveway exit',
    ])
    expect(items[0]).toHaveFocus()

    await user.click(within(menu).getByRole('menuitem', { name: 'Chore' }))
    expect(await screen.findByRole('dialog', { name: 'Create a chore' })).toBeInTheDocument()
  })

  it('leads with a purchase, not a payment, when the house owes the member', async () => {
    const user = userEvent.setup()
    renderInHouse('/money', <MoneyPage />)
    const balance = await screen.findByRole('region', { name: /^Your balance/ })
    expect(within(balance).getByText('The house owes you')).toBeInTheDocument()
    expect(within(balance).getByText('Maya, Liam and Noah owe $828.34 each')).toBeInTheDocument()
    // The person paid confirms a payment; they do not record one.
    expect(within(balance).queryByRole('button', { name: 'Settle up' })).not.toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Add purchase' })).toHaveLength(1)
    expect(screen.queryByText(/% since/)).not.toBeInTheDocument()

    // Recording a payment of your own is still there, and opens empty.
    await user.click(within(balance).getByRole('button', { name: 'Record a payment you made' }))
    const dialog = screen.getByRole('dialog', { name: 'Record a direct payment' })
    expect(within(dialog).getByRole('spinbutton', { name: 'Amount (CAD)' })).toHaveValue(null)
  })

  describe('as a roommate who owes the house', () => {
    beforeEach(() => {
      demoSnapshot.household.currentMemberId = 'member-maya'
    })
    afterEach(() => {
      demoSnapshot.household.currentMemberId = 'member-brandon'
    })

    it('settles up with whoever is owed most, for what evens it out', async () => {
      const user = userEvent.setup()
      renderInHouse('/money', <MoneyPage />)
      const balance = await screen.findByRole('region', { name: /^Your balance/ })
      expect(within(balance).getByText('You owe the house')).toBeInTheDocument()
      expect(within(balance).getByText('Brandon is owed $2,485.02')).toBeInTheDocument()

      await user.click(within(balance).getByRole('button', { name: 'Settle up' }))
      const dialog = screen.getByRole('dialog', { name: 'Record a direct payment' })
      expect(within(dialog).getByRole('combobox', { name: 'Paid to' })).toHaveDisplayValue('Brandon')
      expect(within(dialog).getByRole('spinbutton', { name: 'Amount (CAD)' })).toHaveValue(828.34)
    })

    it('does not suggest a payment again while the last one waits to be confirmed', async () => {
      const user = userEvent.setup()
      renderInHouse('/money', <MoneyPage />)
      const balance = await screen.findByRole('region', { name: /^Your balance/ })
      await user.click(within(balance).getByRole('button', { name: 'Settle up' }))
      await user.click(within(screen.getByRole('dialog', { name: 'Record a direct payment' })).getByRole('button', { name: 'Send for confirmation' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

      // Balances move only once Brandon confirms, so the card says what is waiting instead.
      expect(within(balance).getByText('You owe the house')).toBeInTheDocument()
      expect(within(balance).getByText(/you sent to Brandon is waiting to be confirmed/)).toHaveTextContent('$828.34 you sent to Brandon is waiting to be confirmed.')
      await user.click(within(balance).getByRole('button', { name: 'Settle up' }))
      const again = screen.getByRole('dialog', { name: 'Record a direct payment' })
      expect(within(again).getByRole('spinbutton', { name: 'Amount (CAD)' })).toHaveValue(null)
    })

    it('opens the payment sheet clean from New after a filled-in one was cancelled', async () => {
      const user = userEvent.setup()
      renderInHouse('/money', <MoneyPage />)
      const balance = await screen.findByRole('region', { name: /^Your balance/ })
      await user.click(within(balance).getByRole('button', { name: 'Settle up' }))
      const filled = screen.getByRole('dialog', { name: 'Record a direct payment' })
      expect(within(filled).getByRole('spinbutton', { name: 'Amount (CAD)' })).toHaveValue(828.34)
      await user.click(within(filled).getByRole('button', { name: 'Cancel' }))

      await user.click(screen.getAllByRole('button', { name: 'New' })[0])
      await user.click(screen.getByRole('menuitem', { name: /Payment to a roommate/ }))
      const fresh = await screen.findByRole('dialog', { name: 'Record a direct payment' })
      expect(within(fresh).getByRole('spinbutton', { name: 'Amount (CAD)' })).toHaveValue(null)
    })

    it('leaves out who is owed on the overview when nobody in the house is', () => {
      const brandon = demoSnapshot.members.findIndex(member => member.id === 'member-brandon')
      const [left] = demoSnapshot.members.splice(brandon, 1)
      try {
        renderInHouse('/', <OverviewPage />)
        const card = screen.getByRole('link', { name: /Your money: you owe the house/ })
        expect(card).not.toHaveTextContent('Nobody owes anybody')
      } finally {
        demoSnapshot.members.splice(brandon, 0, left)
      }
    })
  })

  it('closes a shared form sheet with Escape and starts a driveway exit on the member’s own car', async () => {
    const user = userEvent.setup()
    renderInHouse('/driveway', <DrivewayPage />)
    const schedule = await screen.findByRole('button', { name: 'Schedule exit' })

    await user.click(schedule)
    const dialog = screen.getByRole('dialog', { name: 'Schedule exit' })
    // Blue Civic is first in the list, but the sheet opened from your way out is about your car.
    expect(within(dialog).getByRole('combobox', { name: 'Vehicle' })).toHaveDisplayValue('Red Mazda')

    await user.click(within(dialog).getByRole('textbox', { name: 'Reason note (optional)' }))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await waitFor(() => expect(schedule).toHaveFocus())

    await user.click(screen.getByRole('button', { name: 'Quick remove' }))
    expect(within(screen.getByRole('dialog', { name: 'Quick remove vehicle' })).getByRole('combobox', { name: 'Vehicle' }))
      .toHaveDisplayValue('Red Mazda')
  })

  it('finishes a chore once when both of its Mark done buttons are pressed while the check draws', async () => {
    // With motion allowed, the request waits for the check to draw.
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }))
    try {
      renderInHouse('/', <OverviewPage />)
      const needsYou = screen.getByRole('region', { name: 'Needs you' })
      const today = screen.getByRole('region', { name: 'Today' })
      const first = within(needsYou).getByRole('button', { name: 'Mark done: Stove & counters' })
      const second = within(today).getByRole('button', { name: 'Mark done: Stove & counters' })

      fireEvent.click(first)
      expect(second).toBeDisabled()
      fireEvent.click(second)
      expect(await screen.findByRole('status')).toHaveTextContent('Task checked off')
      // A second completion would have reported that the chore was already done.
      await new Promise(resolve => setTimeout(resolve, 300))
      expect(screen.getByRole('status')).toHaveTextContent('Task checked off')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('moves a week with a sideways swipe, and the next tap on a day still picks it', async () => {
    renderInHouse('/', <OverviewPage />)
    const strip = screen.getByRole('group', { name: 'Pick a day' })
    const firstDay = () => within(screen.getByRole('group', { name: 'Pick a day' })).getAllByRole('button')[0].getAttribute('aria-label')
    const before = firstDay()

    fireEvent.pointerDown(strip, { pointerType: 'touch', clientX: 300, clientY: 100 })
    fireEvent.pointerUp(strip, { pointerType: 'touch', clientX: 120, clientY: 108 })
    expect(firstDay()).not.toBe(before)
    expect(screen.queryByRole('region', { name: 'Today' })).not.toBeInTheDocument()

    // Touch browsers often send no click after a swipe. The next press, by mouse, counts.
    const days = within(screen.getByRole('group', { name: 'Pick a day' })).getAllByRole('button')
    fireEvent.pointerDown(days[2], { pointerType: 'mouse' })
    fireEvent.click(days[2])
    expect(days[2]).toHaveAttribute('aria-pressed', 'true')
  })

  describe('with features switched off', () => {
    const features = [...demoSnapshot.household.enabledFeatures]
    afterEach(() => {
      demoSnapshot.household.enabledFeatures = [...features]
    })

    it('leaves out money when the house does not use it', () => {
      demoSnapshot.household.enabledFeatures = features.filter(feature => feature !== 'money')
      renderInHouse('/', <OverviewPage />)
      expect(screen.queryByRole('link', { name: /^Your money/ })).not.toBeInTheDocument()
      expect(screen.queryByRole('link', { name: /^Next bill/ })).not.toBeInTheDocument()
      expect(document.querySelector('.sl-lede')?.textContent).not.toMatch(/owes|owe the house|settled/)
      expect(screen.getByRole('region', { name: 'Roommates' })).toBeInTheDocument()
    })

    it('leaves out chores and the driveway when the house does not use them', () => {
      demoSnapshot.household.enabledFeatures = features.filter(feature => feature !== 'chores' && feature !== 'driveway')
      renderInHouse('/', <OverviewPage />)
      expect(screen.queryByRole('region', { name: 'Chores this week' })).not.toBeInTheDocument()
      expect(screen.queryByRole('link', { name: /^Your way out/ })).not.toBeInTheDocument()
      expect(screen.getByRole('link', { name: /^Your money/ })).toBeInTheDocument()
      expect(screen.getByRole('region', { name: 'Needs you' })).toBeInTheDocument()
    })

    it('keeps Needs you and the day when only the calendar is on', () => {
      demoSnapshot.household.enabledFeatures = ['calendar']
      renderInHouse('/', <OverviewPage />)
      expect(screen.getByRole('region', { name: 'Needs you' })).toBeInTheDocument()
      expect(screen.getByRole('region', { name: 'Today' })).toBeInTheDocument()
      expect(screen.queryByRole('region', { name: 'Roommates' })).not.toBeInTheDocument()
      expect(document.querySelector('.sl-lede')?.textContent).toMatch(/^Good (morning|afternoon|evening), Brandon\./)
    })
  })
})
