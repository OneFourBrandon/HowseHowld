/**
 * The one colour scale of the thermostat: what a temperature looks like.
 * The page's accent, the liquid in the instrument and the lamps in the domes
 * all read from it, so a warmer house is a warmer picture everywhere at once.
 */
type Rgb = [number, number, number]

const stops: Array<[number, Rgb]> = [
  [14, [0x6f, 0xcb, 0xff]],
  [17.5, [0xa9, 0xe2, 0xff]],
  [20, [0xff, 0xee, 0xcf]],
  [22, [0xff, 0xc4, 0x72]],
  [24.5, [0xff, 0x8f, 0x4a]],
  [28, [0xff, 0x5b, 0x38]],
]

/** sRGB components, 0..255, for a temperature in °C. */
export function warmthRgb(celsius: number): Rgb {
  if (celsius <= stops[0][0]) return stops[0][1]
  for (let i = 1; i < stops.length; i += 1) {
    const [at, to] = stops[i]
    if (celsius <= at) {
      const [from, start] = [stops[i - 1][0], stops[i - 1][1]]
      const t = (celsius - from) / (at - from)
      return [0, 1, 2].map(channel => Math.round(start[channel] + (to[channel] - start[channel]) * t)) as Rgb
    }
  }
  return stops[stops.length - 1][1]
}

export function warmthCss(celsius: number, alpha = 1) {
  const [r, g, b] = warmthRgb(celsius)
  return alpha >= 1 ? `rgb(${r} ${g} ${b})` : `rgb(${r} ${g} ${b} / ${alpha})`
}
