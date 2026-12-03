import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useFinish } from './useFinish'

/** A Mark done button, as the overview's two lists each render one for the same chore. */
function MarkDone({ name, run }: { name: string; run: () => Promise<unknown> }) {
  const finish = useFinish('complete:stove', run)
  return (
    <button type="button" disabled={finish.busy} data-working={finish.drawing || undefined} onClick={finish.start}>
      {name}
    </button>
  )
}

/** jsdom has no matchMedia; this one answers "no reduced motion", so the check draws first. */
function motionAllowed() {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
}

describe('useFinish', () => {
  beforeEach(() => {
    motionAllowed()
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('sends once for a chore however many of its buttons are pressed', async () => {
    let finish: () => void = () => {}
    const run = vi.fn(() => new Promise<void>(resolve => { finish = resolve }))
    render(<><MarkDone name="In Needs you" run={run} /><MarkDone name="In the day" run={run} /></>)
    const first = screen.getByRole('button', { name: 'In Needs you' })
    const second = screen.getByRole<HTMLButtonElement>('button', { name: 'In the day' })

    fireEvent.click(first)
    // While the check draws, both wait, and only the pressed one draws.
    expect(first).toBeDisabled()
    expect(second).toBeDisabled()
    expect(first).toHaveAttribute('data-working')
    expect(second).not.toHaveAttribute('data-working')
    expect(run).not.toHaveBeenCalled()

    // A second tap in that window, even one the browser lets through, is refused.
    second.disabled = false
    fireEvent.click(second)
    await act(async () => { vi.advanceTimersByTime(240) })
    expect(run).toHaveBeenCalledTimes(1)
    expect(first).toBeDisabled()

    await act(async () => { finish() })
    expect(first).toBeEnabled()
    expect(second).toBeEnabled()
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('brings both buttons back when the request fails, ready to try again', async () => {
    const run = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined)
    render(<><MarkDone name="In Needs you" run={run} /><MarkDone name="In the day" run={run} /></>)

    fireEvent.click(screen.getByRole('button', { name: 'In the day' }))
    await act(async () => { vi.advanceTimersByTime(240) })
    expect(run).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'In Needs you' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'In the day' })).toBeEnabled()

    fireEvent.click(screen.getByRole('button', { name: 'In Needs you' }))
    await act(async () => { vi.advanceTimersByTime(240) })
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('still sends when the pressed button goes away while its check draws', async () => {
    const run = vi.fn().mockResolvedValue(undefined)
    const { unmount } = render(<MarkDone name="In Needs you" run={run} />)
    fireEvent.click(screen.getByRole('button', { name: 'In Needs you' }))
    unmount()
    await act(async () => { vi.advanceTimersByTime(240) })
    expect(run).toHaveBeenCalledTimes(1)
  })
})
