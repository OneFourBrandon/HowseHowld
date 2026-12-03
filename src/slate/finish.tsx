import { Check } from 'lucide-react'

/** The check inside Mark done, drawn in while the chore is being finished. */
export function DrawnCheck({ size = 16 }: { size?: number }) {
  return <Check className="sl-check-draw" size={size} strokeWidth={2.2} aria-hidden="true" />
}
