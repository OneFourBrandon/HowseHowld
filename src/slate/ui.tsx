import {
  type CSSProperties,
  type ElementType,
  type HTMLAttributes,
  type KeyboardEvent,
  type PropsWithChildren,
  type ReactNode,
  type Ref,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { ArrowUpRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import { cn } from '../lib/cn'
import type { Member } from '../types'
import { readableOn } from './color'
import { useDismiss } from './hooks'
import { fit } from './layout'
import { type Tone, toneClass } from './tone'
import { HouseContext } from './useHouse'

export function Panel({
  title,
  note,
  tools,
  tone,
  eyebrowTitle = false,
  flush = false,
  as: Tag = 'section',
  className,
  children,
  ...props
}: PropsWithChildren<{
  title?: ReactNode
  note?: ReactNode
  tools?: ReactNode
  /** Tints the whole card. For cards that are a state, such as a balance. */
  tone?: Tone
  /** Sets the title as a small uppercase label, for cards led by a figure. */
  eyebrowTitle?: boolean
  /** No body padding, for tables and lists that run edge to edge. */
  flush?: boolean
  as?: ElementType
  ref?: Ref<HTMLElement>
} & Omit<HTMLAttributes<HTMLElement>, 'title'>>) {
  const headingId = useId()
  return (
    <Tag
      className={cn('sl-panel', flush && 'sl-panel-flush', tone && 'sl-tinted', toneClass(tone), className)}
      aria-labelledby={title ? headingId : undefined}
      {...props}
    >
      {(title || tools) && (
        <div className={cn('sl-panel-head', eyebrowTitle && 'items-center')}>
          <div>
            {title && <h2 className={eyebrowTitle ? 'sl-eyebrow' : 'sl-panel-title'} id={headingId}>{title}</h2>}
            {note && !eyebrowTitle && <p className="sl-panel-note">{note}</p>}
          </div>
          {(tools || (eyebrowTitle && note)) && (
            <div className="sl-panel-tools">
              {eyebrowTitle && note && <span className="sl-meta">{note}</span>}
              {tools}
            </div>
          )}
        </div>
      )}
      {children}
    </Tag>
  )
}

/**
 * A card that answers one question with one figure: what you are owed, whether
 * you can get out, what the next bill is. With `to` the whole card is a link,
 * and `label` is what it reads out.
 */
export function Widget({
  eyebrow,
  value,
  note,
  tone,
  to,
  label,
  size = 'figure',
  className,
  style,
  children,
}: PropsWithChildren<{
  eyebrow: ReactNode
  value: ReactNode
  note?: ReactNode
  tone?: Tone
  to?: string
  label?: string
  size?: 'figure' | 'display'
  className?: string
  style?: CSSProperties
}>) {
  // Amounts and counts shrink to fit the card; words wrap as usual.
  const figure = (typeof value === 'string' || typeof value === 'number') && /\d/.test(String(value))
  const body = (
    <>
      <span className="sl-eyebrow">{eyebrow}</span>
      {to && <ArrowUpRight className="sl-widget-arrow" size={16} strokeWidth={1.75} aria-hidden="true" />}
      <span className="sl-widget-body">
        <span className="sl-fit-box">
          <span
            className={cn('sl-fig block', figure && 'sl-fit', size === 'display' && 'sl-fig-display')}
            style={figure ? fit(String(value)) : undefined}
          >
            {value}
          </span>
          {note && <span className="sl-widget-note block">{note}</span>}
        </span>
        {children}
      </span>
    </>
  )
  const classes = cn('sl-widget', tone && tone !== 'ink' && 'sl-tinted', toneClass(tone), className)
  return to
    ? <Link className={classes} style={style} to={to} aria-label={label}>{body}</Link>
    : <section className={classes} style={style} aria-label={label}>{body}</section>
}

/**
 * A meta line's parts joined by "·". Each short part keeps to one line with the dot
 * in front of it, so a line can break before a dot but a dot never ends a line.
 * Pass the parts, or a text already joined with " · ".
 */
export function Meta({ parts }: { parts: Array<ReactNode> | string }) {
  const list = (typeof parts === 'string' ? parts.split(' · ') : parts)
    .filter(part => part !== undefined && part !== null && part !== false && part !== '')
  return (
    <>
      {list.map((part, index) => {
        const text = index ? <>· {part}</> : part
        // A long part may wrap on its own; holding it to one line would push it off the card.
        const short = typeof part !== 'string' || part.length <= 28
        return (
          <span key={index}>
            {index > 0 && ' '}
            {short ? <span className="whitespace-nowrap">{text}</span> : text}
          </span>
        )
      })}
    </>
  )
}

export function Chip({
  tone,
  dot = false,
  wrap = false,
  className,
  children,
}: PropsWithChildren<{ tone?: Tone; dot?: boolean; wrap?: boolean; className?: string }>) {
  return (
    <span className={cn('sl-chip', wrap && 'sl-chip-wrap', toneClass(tone), className)}>
      {dot && <i className="sl-dot" aria-hidden="true" />}
      {children}
    </span>
  )
}

export function Bar({ value, tone, className }: { value: number; tone?: Tone; className?: string }) {
  return (
    <span
      className={cn('sl-bar', toneClass(tone), className)}
      style={{ '--value': `${Math.max(0, Math.min(1, value)) * 100}%` } as CSSProperties}
      aria-hidden="true"
    >
      <i />
    </span>
  )
}

/** A roommate's avatar, sized for dense rows. */
export function Face({
  member,
  size = 28,
  className,
}: {
  member: Pick<Member, 'initials' | 'color' | 'avatarUrl' | 'displayName'> & { id?: string }
  size?: number
  className?: string
}) {
  const marks = useContext(HouseContext)?.monograms
  const mark = (member.id ? marks?.get(member.id) : undefined)
    ?? (member.displayName.trim()[0] ?? member.initials[0] ?? '?').toUpperCase()
  return (
    <span
      className={cn('sl-face', className)}
      // A single letter sits a little larger; it is never smaller than 11px at the usual scale.
      style={{ '--face': `${size / 16}rem`, fontSize: `${Math.max(11, size * (mark.length > 1 ? .4 : .46)) / 16}rem`, backgroundColor: member.color, color: readableOn(member.color) } as CSSProperties}
      role="img"
      aria-label={member.displayName}
      title={member.displayName}
    >
      {member.avatarUrl ? <img src={member.avatarUrl} alt="" /> : mark}
    </span>
  )
}

export function Tile({ tone, className, children }: PropsWithChildren<{ tone?: Tone; className?: string }>) {
  return <span className={cn('sl-tile', toneClass(tone), className)} aria-hidden="true">{children}</span>
}

type FaceMember = Pick<Member, 'id' | 'initials' | 'color' | 'avatarUrl' | 'displayName'>

/** Up to three overlapping faces, then a count of the rest. */
export function Faces({ members, size = 28, max = 3 }: { members: FaceMember[]; size?: number; max?: number }) {
  if (!members.length) return null
  const shown = members.slice(0, max)
  const rest = members.length - shown.length
  return (
    <span className="sl-faces">
      {shown.map(member => <Face key={member.id} member={member} size={size} />)}
      {rest > 0 && <span className="sl-faces-more" aria-label={`and ${rest} more`}>+{rest}</span>}
    </span>
  )
}

/** One filter that is either on or off, such as Just mine. */
export function ToggleChip({
  pressed,
  onChange,
  children,
  className,
}: PropsWithChildren<{ pressed: boolean; onChange: (pressed: boolean) => void; className?: string }>) {
  return (
    <button type="button" className={cn('sl-toggle', className)} aria-pressed={pressed} onClick={() => onChange(!pressed)}>
      {children}
    </button>
  )
}

export function Segmented<T extends string>({
  label,
  value,
  onChange,
  options,
  className,
}: {
  label: string
  value: T
  onChange: (value: T) => void
  options: Array<{ value: T; label: ReactNode }>
  className?: string
}) {
  return (
    <div className={cn('sl-seg', className)} role="group" aria-label={label}>
      {options.map(option => (
        <button
          type="button"
          key={option.value}
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

export function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      role="switch"
      className="sl-switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    />
  )
}

export function Empty({
  icon,
  tone,
  title,
  action,
  children,
  className,
}: PropsWithChildren<{
  icon?: ReactNode
  tone?: Tone
  title: string
  /** The next step, usually an outline pill button. */
  action?: ReactNode
  className?: string
}>) {
  return (
    <div className={cn('sl-empty', className)}>
      {icon && <Tile tone={tone} className="sl-tile-lg">{icon}</Tile>}
      <strong>{title}</strong>
      {children}
      {action && <div className="sl-empty-action">{action}</div>}
    </div>
  )
}

const MENU_ITEMS = '[role="menuitem"]:not(:disabled)'

/**
 * A button that opens a small popover anchored beneath it, or above it. Escape, or choosing
 * something, hands focus back to the button. When the popover holds a menu,
 * the menu takes focus as it opens and the arrow keys move through it.
 */
export function Popover({
  trigger,
  align = 'end',
  placement = 'bottom',
  className,
  anchorClassName,
  children,
}: {
  trigger: (props: { open: boolean; toggle: () => void }) => ReactNode
  align?: 'start' | 'end'
  /** Which side of the button it opens on. The dock's New opens upward. */
  placement?: 'top' | 'bottom'
  className?: string
  /** Classes for the element the popover is positioned against. */
  anchorClassName?: string
  children: (close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [flipped, setFlipped] = useState(false)
  const anchor = useRef<HTMLDivElement>(null)
  const popover = useRef<HTMLDivElement>(null)
  const side = flipped ? (placement === 'top' ? 'bottom' : 'top') : placement

  // A menu low on the page opens upward rather than under the phone dock or off the screen.
  useLayoutEffect(() => {
    if (!open) {
      setFlipped(false)
      return
    }
    const box = popover.current?.getBoundingClientRect()
    const from = anchor.current?.getBoundingClientRect()
    if (!box || !from || placement !== 'bottom') return
    // Margins in rem, so they keep pace with the interface on a large screen.
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
    const dock = document.querySelector<HTMLElement>('.sl-dock')
    const floor = (dock && getComputedStyle(dock).display !== 'none' ? dock.getBoundingClientRect().top : window.innerHeight) - rem / 2
    // Opened upward it sits .625rem above the button (see the classes below).
    if (box.bottom > floor && from.top - box.height - rem * .625 > 0) setFlipped(true)
  }, [open, placement])
  const dismiss = useCallback((reason: 'escape' | 'outside' | 'chosen') => {
    setOpen(false)
    // A press elsewhere takes focus with it; otherwise return it to the trigger. If the
    // choice opens a dialog, the shell moves focus into it and back here when it closes.
    if (reason !== 'outside') anchor.current?.querySelector<HTMLElement>('button, a')?.focus()
  }, [])
  const close = useCallback(() => dismiss('chosen'), [dismiss])
  useDismiss(anchor, open, dismiss)

  useEffect(() => {
    if (open) popover.current?.querySelector<HTMLElement>(MENU_ITEMS)?.focus()
  }, [open])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    const items = [...(popover.current?.querySelectorAll<HTMLElement>(MENU_ITEMS) ?? [])]
    if (!items.length) return
    event.preventDefault()
    const index = items.indexOf(document.activeElement as HTMLElement)
    const next = event.key === 'Home' ? 0
      : event.key === 'End' ? items.length - 1
        // With nothing focused yet, down goes to the first item and up to the last.
        : index < 0 ? (event.key === 'ArrowDown' ? 0 : items.length - 1)
          : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
    items[next].focus()
  }

  return (
    <div className={cn('relative', anchorClassName)} ref={anchor}>
      {trigger({ open, toggle: () => setOpen(shown => !shown) })}
      {open && (
        <div
          ref={popover}
          className={cn(
            'sl-pop',
            side === 'top' ? 'bottom-[calc(100%+.625rem)]' : 'top-[calc(100%+.5rem)]',
            align === 'end' ? 'right-0' : 'left-0',
            className,
          )}
          data-placement={side}
          onKeyDown={onKeyDown}
        >
          {children(close)}
        </div>
      )}
    </div>
  )
}
