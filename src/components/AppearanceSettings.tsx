import { useState } from 'react'
import { useDesign } from '../lib/appearance'
import { switchDesign } from '../lib/switchDesign'
import { Card, SectionHeader, Toggle } from './ui'

/**
 * The classic Settings page only shows on a device that chose the classic
 * design, so here the switch is on. Turning it off goes back to the new design.
 */
export function AppearanceSettings() {
  const design = useDesign()
  const [state, setState] = useState<'idle' | 'loading' | 'failed'>('idle')

  return (
    <section>
      <SectionHeader eyebrow="THIS DEVICE" title="Appearance" />
      <Card className="settings-card border-b border-b-(--line) px-1 pb-5">
        <Toggle
          checked={design === 'classic'}
          onChange={(on) => {
            if (state === 'loading') return
            setState('loading')
            // The new design's code is fetched first, so the switch lands on a finished page.
            switchDesign(on ? 'classic' : 'slate').then(() => setState('idle'), () => setState('failed'))
          }}
          label="Classic design"
        />
        <p className="settings-note mt-1 max-w-155 text-[.75rem] leading-[1.5] text-(--muted)">
          You are using the classic design. Turn this off to use the new design, a darker, denser layout
          with charts on every page. It changes this device only, and you can come back here at any time.
        </p>
        {state === 'failed' && (
          <p className="mt-2 text-[.75rem] text-(--coral)" role="alert">
            The new design could not be loaded. Check your connection, then reload the page and try again.
          </p>
        )}
      </Card>
    </section>
  )
}
