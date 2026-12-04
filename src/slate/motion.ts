/** Whether the person asked their device for less motion. */
export const prefersReducedMotion = () => typeof window.matchMedia === 'function'
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** Smooth scrolling, unless the person asked for less motion. */
export const scrollMotion = (): ScrollBehavior => (prefersReducedMotion() ? 'auto' : 'smooth')
