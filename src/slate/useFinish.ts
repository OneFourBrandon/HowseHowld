import { useState } from 'react'

const reducedMotion = () => typeof window.matchMedia === 'function'
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * Finishing something from a list: the check draws in, then the row dims while
 * the request goes. Under reduced motion it goes straight away. If it fails,
 * the shared handler reports it in the toast and the row comes back.
 */
export function useFinish(run: () => Promise<unknown>) {
  const [phase, setPhase] = useState<'idle' | 'drawing' | 'sending'>('idle')
  const start = () => {
    if (phase !== 'idle') return
    const go = () => {
      setPhase('sending')
      void run().then(() => setPhase('idle'), () => setPhase('idle'))
    }
    if (reducedMotion()) go()
    else {
      setPhase('drawing')
      window.setTimeout(go, 240)
    }
  }
  return { drawing: phase === 'drawing', leaving: phase === 'sending', busy: phase !== 'idle', start }
}
