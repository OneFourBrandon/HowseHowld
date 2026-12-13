import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { demoSnapshot } from '../data/demo'
import { AppDataProvider } from '../state/AppDataContext'
import { latency, resetThermostat } from './api'
import { ThermostatPage } from './ThermostatPage'

// jsdom cannot work out a font size written with clamp() and viewport units, and throws
// from every role query that reaches one. Nothing here is about how the page looks.
vi.mock('./thermo.css', () => ({}))

/**
 * jsdom has no WebGL, so these run the page the way a device that cannot draw
 * the picture gets it: every chapter laid out as a plain column.
 */
async function renderThermostat() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/thermostat']}>
        <AppDataProvider>
          <Routes>
            <Route path="thermostat" element={<ThermostatPage />} />
          </Routes>
        </AppDataProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  // The house takes a moment to answer; nothing can be set before it has.
  await screen.findByRole('heading', { name: 'Set the temperature' })
  return view
}

const chapter = (name: string) => within(screen.getByRole('region', { name }))

describe('the thermostat', () => {
  beforeEach(() => {
    latency.read = 0
    latency.write = 0
    localStorage.clear()
    resetThermostat(demoSnapshot.household.id)
  })
  afterEach(() => {
    document.documentElement.classList.remove('th-active')
  })

  it('lays every chapter out as a plain page when the picture cannot be drawn', async () => {
    const { container } = await renderThermostat()
    expect(container.querySelector('.th-root')).toHaveAttribute('data-flat')
    for (const name of ['Now', 'Temperature', 'Mode', 'Fan', 'Rooms', 'Schedule', 'Away', 'History', 'Summary']) {
      expect(screen.getByRole('region', { name })).not.toHaveAttribute('inert')
    }
    // The story's own navigation only makes sense with the picture.
    expect(screen.queryByRole('navigation', { name: 'Chapters' })).not.toBeInTheDocument()
    expect(chapter('Now').getByText(/This is a preview/)).toBeInTheDocument()
  })

  it('raises the temperature and holds it against the schedule', async () => {
    const user = userEvent.setup()
    await renderThermostat()
    const target = chapter('Temperature')
    const slider = await target.findByRole('slider', { name: 'Temperature' })
    const before = Number((slider as HTMLInputElement).value)
    await user.click(target.getByRole('button', { name: 'Raise the temperature' }))
    await waitFor(() => expect(Number((slider as HTMLInputElement).value)).toBe(before + 0.5))
    expect(await target.findByRole('button', { name: 'Go back to the schedule' })).toBeInTheDocument()
    expect(chapter('Summary').getByRole('button', { name: /Temperature.*held by hand/ })).toBeInTheDocument()

    await user.click(target.getByRole('button', { name: 'Go back to the schedule' }))
    await waitFor(() => expect(Number((slider as HTMLInputElement).value)).toBe(before))
  })

  it('switches the mode, the fan and a room, and says so in the summary', async () => {
    const user = userEvent.setup()
    await renderThermostat()
    await user.click(chapter('Mode').getByRole('radio', { name: /^Off/ }))
    await user.click(chapter('Fan').getByRole('radio', { name: /^Circulate/ }))
    await user.click(chapter('Rooms').getByRole('switch', { name: 'Heat the kitchen' }))

    const summary = chapter('Summary')
    expect(await summary.findByRole('button', { name: /Mode.*Off/ })).toBeInTheDocument()
    expect(summary.getByRole('button', { name: /Fan.*Circulate/ })).toBeInTheDocument()
    expect(summary.getByRole('button', { name: /Rooms.*5 of 6 heated/ })).toBeInTheDocument()
    expect(chapter('Now').getByText('Everything is off. Only frost protection is running.')).toBeInTheDocument()
    await waitFor(() =>
      expect(JSON.parse(localStorage.getItem(`howsehowld:thermostat:${demoSnapshot.household.id}`) ?? '{}').state?.mode).toBe('off'))
  })

  it('reads in Fahrenheit when asked', async () => {
    const user = userEvent.setup()
    await renderThermostat()
    await user.click(await screen.findByRole('button', { name: /°F/ }))
    const slider = chapter('Temperature').getByRole('slider', { name: 'Temperature' })
    await waitFor(() => expect(slider).toHaveAttribute('aria-valuetext', expect.stringMatching(/degrees Fahrenheit$/)))

    // A degree Fahrenheit is not a whole step of the house's own; the thumb must not stay where it was put.
    const before = (slider as HTMLInputElement).value
    await user.click(chapter('Temperature').getByRole('button', { name: 'Raise the temperature' }))
    await user.click(await chapter('Temperature').findByRole('button', { name: 'Go back to the schedule' }))
    await waitFor(() => expect((slider as HTMLInputElement).value).toBe(before))
  })

  it('goes away, and shows a day of the fortnight when one is picked', async () => {
    const user = userEvent.setup()
    await renderThermostat()
    await user.click(await chapter('Away').findByRole('switch', { name: 'Away' }))
    expect(await chapter('Summary').findByRole('button', { name: /Away.*On, holding 12\.0°/ })).toBeInTheDocument()

    const history = chapter('History')
    expect(history.getByText('Your share of 4')).toBeInTheDocument()
    const days = history.getAllByRole('button')
    expect(days).toHaveLength(14)
    await user.click(days[13])
    expect(days[13]).toHaveAttribute('aria-pressed', 'true')
    expect(history.queryByText('Your share of 4')).not.toBeInTheDocument()
    expect(history.getByText(/° outside$/)).toBeInTheDocument()
  })
})
