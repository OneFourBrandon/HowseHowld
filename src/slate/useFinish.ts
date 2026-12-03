import { useState, useSyncExternalStore } from 'react'
import { prefersReducedMotion } from './motion'

type Phase = 'drawing' | 'sending'

/*
 * What is being finished right now, by key ("complete:<occurrence id>" and the like).
 * Shared across the page, because the same chore can have a Mark done in more than
 * one place: once one of them starts, every button for it waits.
 */
const phases = new Map<string, Phase>()
const listeners = new Set<() => void>()

function setPhase(key: string, phase?: Phase) {
  if (phase) phases.set(key, phase)
  else phases.delete(key)
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * Finishing something from a list: the check draws in, then the row dims while
 * the request goes. Under reduced motion it goes straight away. If it fails,
 * the shared handler reports it in the toast and the row comes back.
 *
 * `key` names the thing being finished. A second start for the same key, from
 * this button or any other, is refused until the first one has settled.
 */
export function useFinish(key: string, run: () => Promise<unknown>) {
  const phase = useSyncExternalStore(subscribe, () => phases.get(key))
  // Only the button that was pressed draws its check; the others just wait.
  const [pressed, setPressed] = useState(false)

  const start = () => {
    if (phases.has(key)) return
    setPressed(true)
    const go = () => {
      setPhase(key, 'sending')
      const done = () => {
        setPhase(key)
        setPressed(false)
      }
      void run().then(done, done)
    }
    if (prefersReducedMotion()) go()
    else {
      setPhase(key, 'drawing')
      // Deliberately not cleared on unmount: the row can scroll away or the list
      // can re-render while the check draws, and the tap still has to count.
      window.setTimeout(go, 240)
    }
  }

  return {
    drawing: phase === 'drawing' && pressed,
    leaving: phase === 'sending',
    busy: phase !== undefined,
    start,
  }
}
