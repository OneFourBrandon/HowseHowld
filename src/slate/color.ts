const DARK = '#14161a'

/** WCAG relative luminance of a #rrggbb colour. */
function luminance(hex: string) {
  const [red, green, blue] = [0, 2, 4].map(offset => {
    const channel = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255
    return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4
  })
  return .2126 * red + .7152 * green + .0722 * blue
}

const contrast = (one: number, two: number) => (Math.max(one, two) + .05) / (Math.min(one, two) + .05)

/**
 * Near-black or white, whichever has more contrast on a colour someone picked.
 * Most mid-tone avatar colours read better with dark initials than with white ones.
 */
export function readableOn(color: string) {
  const hex = color.replace('#', '')
  if (!/^[\da-f]{6}$/i.test(hex)) return '#ffffff'
  const background = luminance(hex)
  return contrast(background, luminance(DARK.slice(1))) >= contrast(background, 1) ? DARK : '#ffffff'
}
