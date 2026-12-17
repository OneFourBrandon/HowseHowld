import { fromFahrenheit, goalOf, minutesToGoal, STEP, type Thermostat, toFahrenheit, type Unit } from './api'

/** A temperature as people read it: "21.5" in Celsius, "71" in Fahrenheit. */
export function degrees(celsius: number, unit: Unit, places = unit === 'c' ? 1 : 0) {
  const value = unit === 'c' ? celsius : toFahrenheit(celsius)
  const text = value.toFixed(places)
  // No "-0".
  return (Number(text) === 0 ? text.replace('-', '') : text).replace('-', '−')
}

/** The same, spelled out for a screen reader. */
export const spoken = (celsius: number, unit: Unit) =>
  `${degrees(celsius, unit).replace('−', 'minus ')} degrees ${unit === 'c' ? 'Celsius' : 'Fahrenheit'}`

/** One press of a stepper: half a degree Celsius, or one degree Fahrenheit. */
export function nudge(celsius: number, direction: 1 | -1, unit: Unit) {
  if (unit === 'c') return Math.round((celsius + direction * STEP) / STEP) * STEP
  return fromFahrenheit(Math.round(toFahrenheit(celsius)) + direction)
}

export const clock = (minutes: number) =>
  `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(Math.round(minutes) % 60).padStart(2, '0')}`

const minutesText = (minutes: number) => (minutes <= 1 ? 'about a minute' : `about ${minutes} minutes`)

/** One plain sentence for what the house is doing. */
export function statusLine(t: Thermostat) {
  const goal = `${degrees(goalOf(t), t.unit)}°`
  const left = minutesToGoal(t)
  if (t.mode === 'off') return 'Everything is off. Only frost protection is running.'
  if (t.running === 'heating') return `Heating to ${goal}, ${minutesText(left ?? 1)} to go.`
  if (t.running === 'cooling') return `Cooling to ${goal}, ${minutesText(left ?? 1)} to go.`
  if (t.away.on) return `Away. Holding the house at ${goal}.`
  return `Resting at ${goal}.`
}
