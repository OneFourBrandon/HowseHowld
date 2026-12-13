import { Suspense, useEffect, useLayoutEffect, useRef } from 'react'
import {
  ArrowRightLeft,
  Bell,
  CalendarDays,
  CarFront,
  Check,
  House,
  ListChecks,
  type LucideIcon,
  Moon,
  Plus,
  Settings,
  ShoppingCart,
  Sun,
  Thermometer,
  WalletMinimal,
  WifiOff,
  X,
} from 'lucide-react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { setTheme, useAppearance } from '../lib/appearance'
import type { AttentionSection } from '../lib/insights'
import { type Intent, intentState } from '../lib/intent'
import { useAppData } from '../state/AppDataContext'
import type { HouseholdFeature } from '../types'
import { AttentionList } from './Attention'
import { useDialogFocus, useSheetEscape } from './hooks'
import { scrollMotion } from './motion'
import type { Tone } from './tone'
import { Empty, Face, Popover, Tile } from './ui'
import { HouseContext, useHouseValue } from './useHouse'
import { orderAdds } from './words'

interface Destination {
  to: string
  label: string
  title: string
  icon: LucideIcon
  feature?: HouseholdFeature | HouseholdFeature[]
  section?: AttentionSection
}

const destinations: Destination[] = [
  { to: '/', label: 'Overview', title: 'Overview', icon: House },
  { to: '/chores', label: 'Chores', title: 'Chores', icon: ListChecks, feature: 'chores', section: 'chores' },
  { to: '/money', label: 'Money', title: 'Money', icon: WalletMinimal, feature: 'money', section: 'money' },
  { to: '/calendar', label: 'Calendar', title: 'Calendar', icon: CalendarDays, feature: ['calendar', 'courses'] },
  { to: '/driveway', label: 'Driveway', title: 'Driveway', icon: CarFront, feature: 'driveway', section: 'driveway' },
  // Opens full screen, outside this frame, and brings its own way back.
  { to: '/thermostat', label: 'Thermostat', title: 'Thermostat', icon: Thermometer },
]

interface QuickAdd {
  label: string
  to: string
  intent: Intent
  feature: HouseholdFeature
  icon: LucideIcon
  tone: Tone
}

const quickAdds: QuickAdd[] = [
  { label: 'Chore', to: '/chores', intent: 'new-chore', feature: 'chores', icon: ListChecks, tone: 'moss' },
  { label: 'Shared purchase', to: '/money', intent: 'new-purchase', feature: 'money', icon: ShoppingCart, tone: 'brass' },
  { label: 'Payment to a roommate', to: '/money', intent: 'settle-up', feature: 'money', icon: ArrowRightLeft, tone: 'steel' },
  { label: 'Calendar event', to: '/calendar', intent: 'new-event', feature: 'calendar', icon: CalendarDays, tone: 'steel' },
  { label: 'Driveway exit', to: '/driveway', intent: 'schedule-exit', feature: 'driveway', icon: CarFront, tone: 'ink' },
]

const longDate = new Intl.DateTimeFormat('en-CA', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' })

/**
 * The one way to add anything. On phones it is the round button in the dock and
 * its menu opens upward, under the thumb. On a desktop it is a pill in the top bar.
 */
function NewMenu({ adds, placement, className }: { adds: QuickAdd[]; placement: 'top' | 'bottom'; className?: string }) {
  const navigate = useNavigate()
  const dock = placement === 'top'
  return (
    <Popover
      placement={placement}
      anchorClassName={className}
      className={dock ? undefined : 'w-[21.25rem]'}
      trigger={({ open, toggle }) => (
        <button
          type="button"
          className={dock ? 'sl-dock-new' : 'sl-btn sl-btn-primary h-10!'}
          aria-expanded={open}
          aria-haspopup="menu"
          aria-label={dock ? 'New' : undefined}
          onClick={toggle}
        >
          <Plus size={dock ? 26 : 17} strokeWidth={2} aria-hidden="true" />
          {!dock && 'New'}
        </button>
      )}
    >
      {close => (
        <div role="menu" aria-label="Add to the house">
          <p className="sl-pop-head sl-eyebrow" aria-hidden="true">Add to the house</p>
          {adds.map(({ intent, to, label, icon: Icon, tone }) => (
            <button
              type="button"
              role="menuitem"
              className="sl-pop-item"
              key={intent}
              onClick={() => {
                close()
                navigate(to, intentState(intent))
              }}
            >
              <Tile tone={tone}><Icon size={17} strokeWidth={1.75} /></Tile>
              {label}
            </button>
          ))}
        </div>
      )}
    </Popover>
  )
}

export function SlateShell() {
  const { data, demoMode, toast, clearToast } = useAppData()
  const { pathname } = useLocation()
  const { theme } = useAppearance()
  const house = useHouseValue()
  useDialogFocus()
  useSheetEscape()
  const { me, today, attention, counts, actionCount } = house
  const enabled = (feature?: HouseholdFeature | HouseholdFeature[]) =>
    !feature || [feature].flat().some(item => data.household.enabledFeatures.includes(item))
  const nav = destinations.filter(item => enabled(item.feature))
  // An exit needs a car to schedule it for.
  const adds = orderAdds(quickAdds.filter(item =>
    enabled(item.feature) && (item.intent !== 'schedule-exit' || data.vehicles.length > 0)), pathname)
  const title = pathname === '/settings' ? 'Settings'
    : destinations.find(item => item.to !== '/' && pathname.startsWith(item.to))?.title ?? 'Overview'
  const onOverview = pathname === '/'
  const bellLabel = actionCount ? `Needs you, ${actionCount} waiting` : 'Needs you, nothing waiting'

  const heading = useRef<HTMLHeadingElement>(null)
  const main = useRef<HTMLElement>(null)
  const firstPath = useRef(pathname)
  // After moving to another page, focus its title so a screen reader says where you are.
  // A dialog opened by the move (New → Chore) takes focus from there itself.
  useEffect(() => {
    if (firstPath.current === pathname) return
    firstPath.current = ''
    if (!document.querySelector('[role="dialog"][aria-modal="true"]')) heading.current?.focus({ preventScroll: true })
    window.scrollTo({ top: 0 })
  }, [pathname])

  useEffect(() => {
    if (!toast) return
    const timeout = window.setTimeout(clearToast, 4_500)
    return () => window.clearTimeout(timeout)
  }, [clearToast, toast])

  // A toast belongs to the screen it was raised on. Moving to another page, or opening
  // a sheet or a menu, puts it away; one raised while a sheet is open stays (see .sl-toast).
  const shownPath = useRef(pathname)
  useEffect(() => {
    if (shownPath.current === pathname) return
    shownPath.current = pathname
    clearToast()
  }, [clearToast, pathname])
  useEffect(() => {
    const overlays = () => document.querySelectorAll('.sl-pop, [role="dialog"][aria-modal="true"]').length
    let open = overlays()
    const observer = new MutationObserver(() => {
      const now = overlays()
      if (now > open) clearToast()
      open = now
    })
    observer.observe(document.body, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [clearToast])

  // The dock's labels show when they fit and give way to icons when they do not,
  // whatever the reason: a narrow phone, a large text setting or zoom. The names stay
  // for screen readers either way.
  const dockTabs = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const tabsEl = dockTabs.current
    if (!tabsEl) return
    const measure = () => {
      const crowded = [...tabsEl.querySelectorAll<HTMLElement>('.sl-tab')].some(tab => {
        const label = tab.querySelector<HTMLElement>('.sl-tab-label')
        return label ? label.scrollWidth > tab.clientWidth - 4 : false
      })
      tabsEl.toggleAttribute('data-compact', crowded)
    }
    measure()
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : undefined
    observer?.observe(tabsEl)
    window.addEventListener('resize', measure)
    void document.fonts?.ready.then(measure)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [nav.length])

  const tabs = (className: string, iconSize: number) => nav.map(({ to, label, icon: Icon, section }) => {
    const waiting = section ? counts[section] : 0
    return (
      <NavLink
        className={className}
        key={to}
        to={to}
        end={to === '/'}
        aria-label={waiting ? `${label}, ${waiting} waiting on you` : undefined}
      >
        <span className={className === 'sl-tab' ? 'sl-tab-icon' : 'sl-rail-icon'}>
          <Icon size={iconSize} strokeWidth={1.75} aria-hidden="true" />
          {waiting > 0 && <span className="sl-count" aria-hidden="true">{waiting}</span>}
        </span>
        <span className={className === 'sl-tab' ? 'sl-tab-label' : undefined}>{label}</span>
      </NavLink>
    )
  })

  return (
    <HouseContext.Provider value={house}>
    <div className="sl-app" data-shared-initials={[...house.monograms.values()].some(mark => mark.length > 1) || undefined}>
      <a
        className="sl-skip"
        href="#sl-content"
        onClick={event => {
          event.preventDefault()
          main.current?.focus()
        }}
      >
        Skip to content
      </a>

      <aside className="sl-rail">
        <Link className="sl-mark" to="/" aria-label="HowseHowld overview">H</Link>
        <nav className="grid gap-1" aria-label="Primary">
          {tabs('sl-rail-link', 21)}
        </nav>
        <div className="mt-auto grid justify-items-center gap-2">
          <button
            type="button"
            className="sl-icon-btn"
            aria-label={theme === 'dark' ? 'Use light mode' : 'Use dark mode'}
            aria-pressed={theme === 'dark'}
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
          >
            {theme === 'dark' ? <Sun size={19} strokeWidth={1.75} /> : <Moon size={19} strokeWidth={1.75} />}
          </button>
          <NavLink className="sl-icon-btn aria-[current=page]:bg-(--sl-raise)" to="/settings" aria-label="Settings">
            <Settings size={19} strokeWidth={1.75} />
          </NavLink>
          <Link className="mt-1 rounded-full" to="/settings" aria-label={`${me.displayName}, open settings`}>
            <Face member={me} size={36} />
          </Link>
        </div>
      </aside>

      <div className="sl-main">
        <header className="sl-topbar">
          <h1 className="sl-topbar-title" ref={heading} tabIndex={-1}>{title}</h1>
          <p className="sl-topbar-meta sl-desktop-only">
            {data.household.name}<span className="mx-2 text-(--sl-faint)" aria-hidden="true">·</span>{longDate.format(new Date(`${today}T12:00:00Z`))}
          </p>

          {onOverview ? (
            // On the overview the list is already on the page, so the bell takes you to it.
            <button
              type="button"
              className="sl-icon-btn sl-icon-btn-filled"
              aria-label={bellLabel}
              onClick={() => {
                const target = document.getElementById('needs-you')
                target?.scrollIntoView({ behavior: scrollMotion(), block: 'start' })
                const heading = target?.querySelector<HTMLElement>('h2')
                if (heading) {
                  heading.tabIndex = -1
                  heading.focus({ preventScroll: true })
                }
              }}
            >
              <Bell size={19} strokeWidth={1.75} />
              {actionCount > 0 && <span className="sl-count" aria-hidden="true">{actionCount}</span>}
            </button>
          ) : (
            <Popover
              anchorClassName="max-sm:static"
              className="w-[min(25rem,calc(100vw-1.5rem))] p-0 max-sm:right-3 max-sm:left-3 max-sm:w-auto"
              trigger={({ open, toggle }) => (
                <button
                  type="button"
                  className="sl-icon-btn sl-icon-btn-filled"
                  aria-expanded={open}
                  aria-haspopup="dialog"
                  aria-label={bellLabel}
                  onClick={toggle}
                >
                  <Bell size={19} strokeWidth={1.75} />
                  {actionCount > 0 && <span className="sl-count" aria-hidden="true">{actionCount}</span>}
                </button>
              )}
            >
              {close => (
                <div role="dialog" aria-label="Needs you">
                  <div className="flex items-center justify-between gap-3 px-(--sl-pad) pt-4 pb-2">
                    <strong className="sl-panel-title">Needs you</strong>
                    {actionCount > 0 && <span className="sl-chip sl-tone-ember">{actionCount} to do</span>}
                  </div>
                  {/* With the dock showing, the list also stops short of the dock, which a phone on its side would otherwise reach. */}
                  <div className="sl-rows max-h-[min(60dvh,27.5rem)] overflow-y-auto pb-1 max-lg:max-h-[min(60dvh,27.5rem,calc(100dvh-var(--sl-topbar-h)-var(--sl-dock-h)-5rem-env(safe-area-inset-bottom,0px)))]">
                    <AttentionList items={attention} onNavigate={close} />
                    {!attention.length && (
                      <Empty icon={<Check size={20} strokeWidth={1.75} />} tone="moss" title="You’re all clear">
                        Chores, votes and payments that need you show up here.
                      </Empty>
                    )}
                  </div>
                </div>
              )}
            </Popover>
          )}

          {adds.length > 0 && <NewMenu adds={adds} placement="bottom" className="sl-desktop-only" />}

          <Link className="sl-phone-only rounded-full" to="/settings" aria-label={`${me.displayName}, open settings`}>
            <Face member={me} size={36} />
          </Link>
        </header>

        {(demoMode || !navigator.onLine) && (
          <div className="sl-strips">
            {demoMode && (
              <div className="sl-strip sl-tone-brass">
                <span><strong className="font-[620]">Demo house.</strong> Connect Supabase to use live household data.</span>
              </div>
            )}
            {!navigator.onLine && (
              <div className="sl-strip sl-tone-brick">
                <WifiOff size={15} strokeWidth={1.75} aria-hidden="true" />
                Offline. You are viewing saved data and changes are paused.
              </div>
            )}
          </div>
        )}

        <main className="sl-content" id="sl-content" ref={main} tabIndex={-1}>
          <Suspense
            fallback={(
              <div className="sl-skeleton" role="status">
                <span className="sr-only">Opening…</span>
                <i aria-hidden="true" />
                <i aria-hidden="true" />
                <i aria-hidden="true" />
              </div>
            )}
          >
            <Outlet />
          </Suspense>
        </main>
      </div>

      <div className="sl-dock">
        <nav className="sl-dock-tabs" aria-label="Primary" ref={dockTabs}>
          {tabs('sl-tab', 22)}
        </nav>
        {adds.length > 0 && <NewMenu adds={adds} placement="top" />}
      </div>

      {toast && (
        <div className="sl-toast" role="status">
          <span className="min-w-0 flex-1">{toast}</span>
          <button type="button" className="sl-icon-btn" onClick={clearToast} aria-label="Dismiss">
            <X size={17} strokeWidth={1.75} />
          </button>
        </div>
      )}
    </div>
    </HouseContext.Provider>
  )
}
