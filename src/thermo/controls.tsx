import { Minus, Plus } from 'lucide-react'
import { type ReactNode, useId } from 'react'
import type { Unit } from './api'
import { degrees, nudge, spoken } from './format'

/**
 * Numbers that roll to their new value like the wheels of a meter. The real
 * text is there for a screen reader; the wheels are decoration.
 */
export function Digits({ value, label, className }: { value: string; label?: string; className?: string }) {
  const characters = [...value]
  return (
    <span className={`th-digits ${className ?? ''}`}>
      <span className="th-sr">{label ?? value}</span>
      <span aria-hidden="true" className="th-digits-row">
        {characters.map((character, i) => {
          // Keyed from the right, so the units wheel stays the units wheel when a digit is added on the left.
          const key = characters.length - i
          const digit = Number(character)
          return character >= '0' && character <= '9' ? (
            <span key={key} className="th-wheel">
              <span className="th-wheel-strip" style={{ transform: `translateY(${-digit * 10}%)` }}>
                {'0123456789'.split('').map(n => <span key={n}>{n}</span>)}
              </span>
            </span>
          ) : (
            <span key={`${key}-${character}`} className="th-wheel-mark">{character}</span>
          )
        })}
      </span>
    </span>
  )
}

export function Stepper({
  value,
  unit,
  min,
  max,
  what,
  onChange,
  size,
}: {
  value: number
  unit: Unit
  min: number
  max: number
  /** What is being set, for the button labels: "temperature", "night temperature". */
  what: string
  onChange: (celsius: number) => void
  size?: 'large'
}) {
  const step = (direction: 1 | -1) => onChange(Math.min(max, Math.max(min, nudge(value, direction, unit))))
  return (
    <span className={`th-stepper ${size === 'large' ? 'th-stepper-large' : ''}`}>
      <button type="button" className="th-round" onClick={() => step(-1)} disabled={value <= min + 0.01} aria-label={`Lower the ${what}`}>
        <Minus aria-hidden="true" />
      </button>
      <span className="th-stepper-value">
        <Digits value={degrees(value, unit)} label={`${what}: ${spoken(value, unit)}`} />
        <span aria-hidden="true" className="th-deg">°</span>
      </span>
      <button type="button" className="th-round" onClick={() => step(1)} disabled={value >= max - 0.01} aria-label={`Raise the ${what}`}>
        <Plus aria-hidden="true" />
      </button>
    </span>
  )
}

export interface Option<T extends string> {
  value: T
  name: string
  detail: string
  icon: ReactNode
}

/** One choice out of a few, each with a line saying what it does. */
export function Choice<T extends string>({
  legend,
  options,
  value,
  onChange,
}: {
  legend: string
  options: Array<Option<T>>
  value: T
  onChange: (value: T) => void
}) {
  const name = useId()
  return (
    <fieldset className="th-choice">
      <legend className="th-sr">{legend}</legend>
      {options.map(option => (
        <label key={option.value} className="th-option" data-on={option.value === value || undefined}>
          <input
            className="th-sr"
            type="radio"
            name={name}
            value={option.value}
            checked={option.value === value}
            onChange={() => onChange(option.value)}
          />
          <span className="th-option-icon" aria-hidden="true">{option.icon}</span>
          <span className="th-option-text">
            <span className="th-option-name">{option.name}</span>
            <span className="th-option-detail">{option.detail}</span>
          </span>
          <span className="th-option-mark" aria-hidden="true" />
        </label>
      ))}
    </fieldset>
  )
}

export function Switch({
  on,
  label,
  onChange,
  quiet,
}: {
  on: boolean
  label: string
  onChange: (on: boolean) => void
  /** Hide the label visually; it is still read out. */
  quiet?: boolean
}) {
  return (
    <button type="button" role="switch" aria-checked={on} className="th-switch" onClick={() => onChange(!on)}>
      <span className={quiet ? 'th-sr' : 'th-switch-label'}>{label}</span>
      <span className="th-switch-track" aria-hidden="true"><span className="th-switch-thumb" /></span>
    </button>
  )
}
