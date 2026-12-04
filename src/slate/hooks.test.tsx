import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { Modal } from '../components/ui'
import { useDialogFocus, useSheetEscape } from './hooks'

/** A page with a field, two ways to open a dialog, and a dialog that does not manage focus itself. */
function Page() {
  useDialogFocus()
  const [open, setOpen] = useState(false)
  return (
    <>
      <input aria-label="Username" />
      <button type="button" onClick={() => setOpen(true)}>Open from a button</button>
      <div data-testid="row" onClick={() => setOpen(true)}>Open from a row</div>
      {open && (
        <section role="dialog" aria-modal="true" aria-label="Details">
          <button type="button" onClick={() => setOpen(false)}>Close</button>
        </section>
      )}
    </>
  )
}

describe('useDialogFocus', () => {
  it('moves focus into a dialog and back to the button that opened it', async () => {
    const user = userEvent.setup()
    render(<Page />)
    const opener = screen.getByRole('button', { name: 'Open from a button' })

    await user.click(opener)
    const dialog = screen.getByRole('dialog', { name: 'Details' })
    await waitFor(() => expect(dialog).toHaveFocus())

    await user.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it('returns to a button that was pressed but never focused, as Safari does', async () => {
    const user = userEvent.setup()
    render(<Page />)
    const field = screen.getByRole('textbox', { name: 'Username' })
    const opener = screen.getByRole('button', { name: 'Open from a button' })
    await user.click(field)

    // Safari fires the press and the click without moving focus to the button.
    fireEvent.pointerDown(opener)
    fireEvent.click(opener)
    expect(field).toHaveFocus()
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Details' })).toHaveFocus())

    await user.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it('does not send focus back to an older element when the dialog was opened from something unfocusable', async () => {
    const user = userEvent.setup()
    render(<Page />)
    const field = screen.getByRole('textbox', { name: 'Username' })
    await user.click(field)

    await user.click(screen.getByTestId('row'))
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Details' })).toHaveFocus())

    await user.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(field).not.toHaveFocus()
  })
})

/** A page with one of the shared form sheets, as the pages render them. */
function SheetPage({ onClose, menu = false, ask = false }: { onClose?: () => void; menu?: boolean; ask?: boolean }) {
  useDialogFocus()
  useSheetEscape()
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Schedule exit</button>
      <Modal
        open={open}
        className={ask ? 'sl-ask' : undefined}
        onClose={() => {
          onClose?.()
          setOpen(false)
        }}
        title="Schedule exit"
      >
        <label>Reason<input /></label>
        <label>Repeat<select defaultValue="once"><option value="once">One time</option><option value="daily">Daily</option></select></label>
        {/* A menu open over the sheet, as a slate Popover renders one. */}
        {menu && <div className="sl-pop"><button type="button" role="menuitem">Pick</button></div>}
      </Modal>
    </>
  )
}

describe('useSheetEscape', () => {
  it('leaves the Escape that cancels an input method composition alone, as Safari reports it', async () => {
    const user = userEvent.setup()
    render(<SheetPage />)
    await user.click(screen.getByRole('button', { name: 'Schedule exit' }))
    const field = screen.getByRole('textbox', { name: 'Reason' })
    await user.click(field)

    fireEvent.keyDown(field, { key: 'Escape', keyCode: 229, isComposing: false })
    fireEvent.keyDown(field, { key: 'Escape', isComposing: true })
    expect(screen.getByRole('dialog', { name: 'Schedule exit' })).toBeInTheDocument()

    fireEvent.keyDown(field, { key: 'Escape', keyCode: 27 })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('closes a shared form sheet with Escape, through its own Close, and hands focus back', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(<SheetPage onClose={onClose} />)
    const opener = screen.getByRole('button', { name: 'Schedule exit' })
    await user.click(opener)
    await user.click(screen.getByRole('textbox', { name: 'Reason' }))

    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(onClose).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it('leaves Escape to a menu open on top of the sheet', async () => {
    const user = userEvent.setup()
    render(<SheetPage menu />)
    await user.click(screen.getByRole('button', { name: 'Schedule exit' }))
    await user.click(screen.getByRole('textbox', { name: 'Reason' }))

    await user.keyboard('{Escape}')
    expect(screen.getByRole('dialog', { name: 'Schedule exit' })).toBeInTheDocument()
  })

  it('leaves Escape to a dialog that handles it itself', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(<SheetPage ask onClose={onClose} />)
    await user.click(screen.getByRole('button', { name: 'Schedule exit' }))
    await user.click(screen.getByRole('textbox', { name: 'Reason' }))

    await user.keyboard('{Escape}')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('lets an open select take the first Escape, then closes on the next', async () => {
    const user = userEvent.setup()
    render(<SheetPage />)
    await user.click(screen.getByRole('button', { name: 'Schedule exit' }))
    const repeat = screen.getByRole('combobox', { name: 'Repeat' })

    // Pressing the select opens its picker; that Escape is the picker's.
    fireEvent.pointerDown(repeat)
    repeat.focus()
    fireEvent.keyDown(repeat, { key: 'Escape' })
    expect(screen.getByRole('dialog', { name: 'Schedule exit' })).toBeInTheDocument()

    fireEvent.keyDown(repeat, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
