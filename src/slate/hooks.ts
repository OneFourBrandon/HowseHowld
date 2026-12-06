import { type RefObject, useEffect, useState } from 'react'

/**
 * Whether a key press belongs to an input method. Safari reports the Escape that
 * cancels a composition with isComposing false, but with keyCode 229.
 */
export const composing = (event: KeyboardEvent) => event.isComposing || event.keyCode === 229

/** Whether a media query matches now, following it as it changes. False where there is no matchMedia. */
export function useMedia(query: string) {
  const [matches, setMatches] = useState(() => typeof window !== 'undefined' && Boolean(window.matchMedia?.(query).matches))
  useEffect(() => {
    const list = window.matchMedia?.(query)
    if (!list) return
    const update = () => setMatches(list.matches)
    update()
    list.addEventListener('change', update)
    return () => list.removeEventListener('change', update)
  }, [query])
  return matches
}

/** Close a popover on Escape or a press outside it, saying which it was. */
export function useDismiss(
  ref: RefObject<HTMLElement | null>,
  open: boolean,
  close: (reason: 'escape' | 'outside') => void,
) {
  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) close('outside')
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !composing(event)) close('escape')
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [close, open, ref])
}

/** A clock for time-sensitive views. Ticks every 30 seconds unless told otherwise. */
export function useNow(intervalMs = 30_000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs)
    return () => window.clearInterval(timer)
  }, [intervalMs])
  return now
}

const OPEN_DIALOG = '[role="dialog"][aria-modal="true"]'
const FOCUSABLE = 'a[href], button, input, select, textarea, [tabindex]'

/**
 * The dialogs shared with the classic design do not manage focus. While slate
 * is showing, this moves focus into a dialog as it opens, unless something
 * inside it already took focus, and back to what opened it when it closes.
 *
 * "What opened it" is the last thing the person focused or pressed outside a
 * dialog. Presses count because Safari does not focus a button when it is
 * clicked; without them focus would return to whatever was focused earlier. A
 * press on something that cannot take focus clears the target instead.
 */
export function useDialogFocus() {
  useEffect(() => {
    let lastOutside: HTMLElement | null = null
    let returnTo: HTMLElement | null = null
    let current: HTMLElement | null = null

    const onFocusIn = (event: FocusEvent) => {
      const target = event.target
      if (target instanceof HTMLElement && !target.closest(OPEN_DIALOG)) lastOutside = target
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null
      if (target && !target.closest(OPEN_DIALOG)) lastOutside = target.closest<HTMLElement>(FOCUSABLE)
    }
    // A press that turned into a scroll opened nothing, so it is not a place to return to.
    const onPointerCancel = () => {
      lastOutside = null
    }
    const sync = () => {
      // With more than one open, the newest is the last in the page.
      const dialog = [...document.querySelectorAll<HTMLElement>(OPEN_DIALOG)].at(-1) ?? null
      if (dialog === current) return
      if (dialog) {
        if (!current) returnTo = lastOutside
        current = dialog
        if (!dialog.contains(document.activeElement)) {
          dialog.tabIndex = -1
          dialog.focus({ preventScroll: true })
        }
        return
      }
      current = null
      if (returnTo?.isConnected) returnTo.focus({ preventScroll: true })
      returnTo = null
    }

    document.addEventListener('focusin', onFocusIn)
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('pointercancel', onPointerCancel, true)
    const observer = new MutationObserver(sync)
    observer.observe(document.body, { childList: true, subtree: true })
    sync()
    return () => {
      document.removeEventListener('focusin', onFocusIn)
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('pointercancel', onPointerCancel, true)
      observer.disconnect()
    }
  }, [])
}

/** Native fields whose picker takes an Escape for itself. */
const PICKERS = 'select, input:is([type="date"], [type="time"], [type="datetime-local"], [type="month"], [type="week"], [type="color"])'

/**
 * The dialogs shared with the classic design close only from their Close button.
 * While slate is showing, Escape closes the topmost one the same way, so it goes
 * through the dialog's own close handler and focus returns as it would.
 *
 * Escape is left alone when something on top handles it already: a menu or
 * popover (they close first), slate's own AskDialog, or a native select or date
 * picker that is open. Browsers that support `:open` say whether a picker is
 * showing; elsewhere a picker counts as open from the press that opened it until
 * a choice, the Escape that closes it, or focus leaving it.
 */
export function useSheetEscape() {
  useEffect(() => {
    let picker: Element | null = null
    const supportsOpen = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('selector(:open)')
    const pickerOpen = (field: Element) => (supportsOpen ? field.matches(':open') : field === picker)

    const onPointerDown = (event: PointerEvent) => {
      picker = event.target instanceof Element ? event.target.closest(PICKERS) : null
    }
    // A choice made, or focus leaving the field, means its picker has closed.
    const onSettled = (event: Event) => {
      if (event.target === picker) picker = null
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || composing(event)) return
      const field = event.target instanceof Element ? event.target.closest(PICKERS) : null
      if (field && pickerOpen(field)) {
        picker = null
        return
      }
      if (document.querySelector('.sl-pop')) return
      const dialog = [...document.querySelectorAll<HTMLElement>(OPEN_DIALOG)].at(-1)
      if (!dialog || dialog.matches('.sl-ask')) return
      const close = dialog.querySelector<HTMLButtonElement>(':scope > .modal-header > button[aria-label="Close"]')
      if (!close || close.disabled) return
      event.preventDefault()
      close.click()
    }

    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('change', onSettled, true)
    document.addEventListener('focusout', onSettled, true)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('change', onSettled, true)
      document.removeEventListener('focusout', onSettled, true)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [])
}
