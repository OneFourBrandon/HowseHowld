import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import {
  BellRing,
  Camera,
  Check,
  CircleAlert,
  Copy,
  Download,
  Ellipsis,
  History,
  ImagePlus,
  KeyRound,
  LogOut,
  Moon,
  RefreshCw,
  Send,
  Sun,
  Trash2,
  UserMinus,
} from 'lucide-react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { EmailRecovery } from '../components/EmailRecovery'
import { FeatureChecklist } from '../components/FeatureChecklist'
import { GracePeriodSettings } from '../components/GracePeriodSettings'
import { PenaltySettings } from '../components/PenaltySettings'
import { signOut } from '../lib/api'
import { setTheme, useAppearance } from '../lib/appearance'
import { hasSupabaseConfig } from '../lib/supabase'
import { switchDesign } from '../lib/switchDesign'
import { formatDateTime } from '../lib/utils'
import { useAppData } from '../state/AppDataContext'
import { AskDialog } from './AskDialog'
import { scrollMotion } from './motion'
import { Chip, Empty, Face, Panel, Popover, Segmented, Switch } from './ui'
import { useHouse } from './useHouse'
import { keepTime } from './words'

/** A setting on one line: what it is on the left, its control on the right. */
function SettingRow({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    // On a narrow phone the control drops under the text rather than squeezing it.
    <div className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-2.5 py-3">
      <div className="min-w-48 flex-1 basis-0">
        <p className="sl-cell-main">{title}</p>
        {hint && <p className="sl-meta mt-0.5 leading-normal">{hint}</p>}
      </div>
      <div className="sl-setting-control ml-auto shrink-0">{children}</div>
    </div>
  )
}

const sections = [
  { id: 'settings-device', label: 'This device' },
  { id: 'settings-you', label: 'You' },
  { id: 'settings-house', label: 'The house' },
  { id: 'settings-history', label: 'History' },
] as const

/** A section label outside the cards. */
function Band({ id, children }: { id: string; children: ReactNode }) {
  return <h2 className="sl-band scroll-mt-6 max-lg:scroll-mt-[calc(var(--sl-sticky-top,var(--sl-topbar-h))+64px)]" id={id} tabIndex={-1}>{children}</h2>
}

function CodeBox({ code, note }: { code: string; note: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="sl-well mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-3.5">
      <code className="sl-num text-[1.25rem] font-[620] tracking-[.06em] text-(--sl-ink)">{code}</code>
      <button
        type="button"
        className="sl-btn sl-btn-secondary sl-btn-sm"
        onClick={() => {
          void navigator.clipboard.writeText(code)
          setCopied(true)
        }}
      >
        {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copied' : 'Copy'}
      </button>
      <span className="sl-meta basis-full">{note}</span>
    </div>
  )
}

export function SettingsPage() {
  const current = useCurrentSection()
  const {
    data,
    busy,
    enableNotifications,
    disableNotifications,
    sendTestNotification,
    rotateShareCode,
    issueMemberRecoveryCode,
    removeHouseholdMember,
    updateProfile,
    updateHouseholdFeatures,
    updateHouseholdTaskReminders,
  } = useAppData()
  const { me, isOwner } = useHouse()
  const { theme } = useAppearance()
  const features = data.household.enabledFeatures
  const { needRefresh: [needRefresh], updateServiceWorker } = useRegisterSW()

  const [profileName, setProfileName] = useState(me.displayName)
  const [profileAvatar, setProfileAvatar] = useState<File>()
  const [removeAvatar, setRemoveAvatar] = useState(false)
  const [profileError, setProfileError] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)
  const preview = useMemo(() => (profileAvatar ? URL.createObjectURL(profileAvatar) : undefined), [profileAvatar])
  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview)
  }, [preview])

  const defaults = data.household.defaultTaskReminderTimes
  const [morning, setMorning] = useState(() => defaults.includes('09:00'))
  const [evening, setEvening] = useState(() => defaults.includes('18:00'))
  const [lastCall, setLastCall] = useState(() => defaults.includes('22:00') || defaults.includes('23:30'))
  // Every Save in Settings waits for a change, as the grace period and penalties do.
  const remindersChanged = morning !== defaults.includes('09:00') || evening !== defaults.includes('18:00')
    || lastCall !== (defaults.includes('22:00') || defaults.includes('23:30'))
  const profileChanged = profileName.trim() !== me.displayName || profileAvatar !== undefined || removeAvatar

  const [shareCode, setShareCode] = useState(() => sessionStorage.getItem('howsehowld:last-share-code') ?? '')
  const [myRecoveryCode, setMyRecoveryCode] = useState('')
  const [recoveryCodes, setRecoveryCodes] = useState<Record<string, string>>({})
  const [removing, setRemoving] = useState<string | null>(null)
  const [switchFailed, setSwitchFailed] = useState(false)
  const removingMember = data.members.find(member => member.id === removing)

  const installed = useMemo(
    () => window.matchMedia('(display-mode: standalone)').matches
      || Boolean((navigator as Navigator & { standalone?: boolean }).standalone),
    [],
  )
  const health = data.notificationHealth
  const hasPicture = Boolean(me.avatarUrl || profileAvatar) && !removeAvatar

  const houseDetails = (
    <Panel title="House details" note="Where the house is and how it keeps time">
      <dl className="divide-y divide-(--sl-line)">
        {[
          ['Address', `${data.household.address.line1}, ${data.household.address.city}, ${data.household.address.region}`],
          ['Time zone', data.household.timezone.replace(/_/g, ' ')],
          ['Currency', data.household.currency],
          ['Features in use', `${features.length} of 6`],
        ].map(([label, value]) => (
          <div className="flex min-h-12 items-center justify-between gap-4 py-2.5 first:pt-0" key={label}>
            <dt className="sl-meta">{label}</dt>
            <dd className="m-0 text-right font-[560]">{value}</dd>
          </div>
        ))}
      </dl>
      <button type="button" className="sl-link mt-3" onClick={() => void navigator.clipboard.writeText(data.household.id)}>
        <Copy size={13} /> Copy household ID
      </button>
    </Panel>
  )

  return (
    <>
      {removingMember && (
        <AskDialog
          title={`Remove ${removingMember.displayName} from the house?`}
          description="They lose access straight away. Their past chores, purchases and payments stay in the history."
          confirmLabel="Remove access"
          danger
          onConfirm={() => removeHouseholdMember(removingMember.id)}
          onClose={() => setRemoving(null)}
        />
      )}

      <div className="sl-settings">
        <nav className="sl-settings-index" aria-label="Settings sections">
          {sections.map(section => (
            <a
              key={section.id}
              href={`#${section.id}`}
              aria-current={current === section.id ? 'true' : undefined}
              onClick={event => {
                event.preventDefault()
                const target = document.getElementById(section.id)
                target?.scrollIntoView({ behavior: scrollMotion(), block: 'start' })
                target?.focus({ preventScroll: true })
              }}
            >
              {section.label}
            </a>
          ))}
        </nav>

        <div className="sl-stack sl-enter min-w-0">
        <Band id="settings-device">This device</Band>

        <Panel title="Appearance" note="These two choices are saved on this device only.">
          <div className="divide-y divide-(--sl-line)">
            <SettingRow
              title="New design"
              hint="The layout you are looking at now. Turn it off to go back to the classic design."
            >
              <Switch
                label="New design"
                checked
                onChange={on => {
                  setSwitchFailed(false)
                  void switchDesign(on ? 'slate' : 'classic').catch(() => setSwitchFailed(true))
                }}
              />
            </SettingRow>
            {switchFailed && (
              <p className="py-3 text-(--sl-brick)" role="alert">
                The classic design could not be loaded. Check your connection, then reload the page and try again.
              </p>
            )}
            <SettingRow title="Theme" hint="The new design was drawn dark first. Light is there for bright rooms.">
              <Segmented
                label="Theme"
                value={theme}
                onChange={setTheme}
                options={[
                  { value: 'dark', label: <><Moon size={14} /> Dark</> },
                  { value: 'light', label: <><Sun size={14} /> Light</> },
                ]}
              />
            </SettingRow>
          </div>
        </Panel>

        {features.includes('notifications') ? (
          <Panel
            title="Reminders on this device"
            note="Push reminders are best effort and cannot get past Focus or silent mode."
            tools={<Chip tone={health.subscribed ? 'moss' : 'brass'} dot>{health.subscribed ? 'Ready' : 'Needs setup'}</Chip>}
          >
            <ul className="divide-y divide-(--sl-line)">
              <HealthRow label="Installed on the Home Screen" ready={installed} />
              <HealthRow label="Notification permission" ready={health.permission === 'granted'} value={health.permission === 'granted' ? 'Allowed' : health.permission === 'denied' ? 'Blocked' : health.permission === 'unsupported' ? 'Not supported' : 'Not asked yet'} />
              <HealthRow label="Push subscription" ready={health.subscribed} value={health.subscribed ? 'Active' : 'None'} />
              <HealthRow label="Last delivery" ready={Boolean(health.lastSuccessAt)} value={health.lastSuccessAt ? keepTime(formatDateTime(health.lastSuccessAt)) : 'Not tested'} />
            </ul>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button type="button" className="sl-btn sl-btn-primary" disabled={busy === 'notifications:enable'} onClick={() => void enableNotifications().catch(() => {})}>
                <BellRing size={15} /> Enable reminders
              </button>
              <button type="button" className="sl-btn sl-btn-secondary" disabled={busy === 'notifications:test'} onClick={() => void sendTestNotification().catch(() => {})}>
                <Send size={15} /> Send a test
              </button>
              {health.subscribed && (
                <button type="button" className="sl-btn" disabled={busy === 'notifications:disable'} onClick={() => void disableNotifications().catch(() => {})}>
                  Turn off on this device
                </button>
              )}
            </div>
            {needRefresh && (
              <button type="button" className="sl-btn sl-btn-secondary sl-tone-steel mt-3 w-full text-(--sl-steel)!" onClick={() => void updateServiceWorker(true)}>
                <Download size={15} /> A new version is ready. Update now
              </button>
            )}
          </Panel>
        ) : (
          <Panel title="Reminders on this device">
            <Empty title="Notifications are switched off for this house">
              {isOwner ? 'Turn them on under Features below.' : 'The house admin can turn them on.'}
            </Empty>
          </Panel>
        )}

        <Band id="settings-you">You</Band>

        <Panel title="Profile" note="Your name and picture appear on chores, payments and the driveway.">
          <form
            className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-5 gap-y-3 max-sm:grid-cols-1"
            onSubmit={async event => {
              event.preventDefault()
              setProfileError('')
              try {
                await updateProfile(profileName, removeAvatar ? null : profileAvatar)
                setProfileAvatar(undefined)
                setRemoveAvatar(false)
              } catch (cause) {
                setProfileError(cause instanceof Error ? cause.message : 'Could not update your profile.')
              }
            }}
          >
            <Face member={{ ...me, avatarUrl: removeAvatar ? undefined : preview ?? me.avatarUrl }} size={80} />
            <div className="grid min-w-0 gap-3">
              <label>
                Username
                <input value={profileName} onChange={event => setProfileName(event.target.value)} minLength={2} maxLength={80} autoComplete="nickname" required />
              </label>
              <input
                ref={fileInput}
                className="sr-only"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={event => {
                  setProfileAvatar(event.target.files?.[0])
                  setRemoveAvatar(false)
                }}
              />
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className="sl-btn sl-btn-secondary sl-btn-sm" onClick={() => fileInput.current?.click()}>
                  {profileAvatar ? <Camera size={14} /> : <ImagePlus size={14} />}
                  {me.avatarUrl || profileAvatar ? 'Change picture' : 'Add picture'}
                </button>
                {hasPicture && (
                  <button type="button" className="sl-btn sl-btn-sm" onClick={() => { setProfileAvatar(undefined); setRemoveAvatar(true) }}>
                    <Trash2 size={14} /> Remove picture
                  </button>
                )}
                <span className="sl-micro">JPG, PNG or WebP up to 5 MB</span>
              </div>
              {profileError && <p className="text-(--sl-brick)" role="alert">{profileError}</p>}
              <button type="submit" className="sl-btn sl-btn-primary justify-self-start" disabled={!profileChanged || busy === 'profile:update'}>
                {busy === 'profile:update' ? 'Saving…' : 'Save profile'}
              </button>
            </div>
          </form>
        </Panel>

        <Panel className="sl-embed" title="Sign in on another device" note="A device-based account cannot be recovered unless you add an email or save a code.">
          {!isOwner && (
            <>
              <SettingRow title="One-time recovery code" hint="Enter it in the house code box on your other device. Asking for a new one cancels the last.">
                <button
                  type="button"
                  className="sl-btn sl-btn-secondary sl-btn-sm"
                  disabled={busy === `member:recovery:${me.id}`}
                  onClick={async () => {
                    try {
                      setMyRecoveryCode(await issueMemberRecoveryCode(me.id))
                    } catch {
                      // The shared handler reports the failure.
                    }
                  }}
                >
                  <KeyRound size={14} /> {busy === `member:recovery:${me.id}` ? 'Generating…' : 'Get a code'}
                </button>
              </SettingRow>
              {myRecoveryCode && <CodeBox code={myRecoveryCode} note="Works once and expires in 30 days." />}
              <hr className="sl-divider my-3" />
            </>
          )}
          {hasSupabaseConfig
            ? <EmailRecovery />
            : <p className="sl-meta">Email sign-in is set up once the house is connected to live data.</p>}
        </Panel>

        <Band id="settings-house">The house</Band>

        <Panel
          flush
          title={data.household.name}
          note={`${data.members.length} ${data.members.length === 1 ? 'person' : 'people'} in the house`}
        >
          <div className="sl-rows">
            {data.members.map(member => {
              const code = recoveryCodes[member.id]
              const manageable = isOwner && member.role !== 'owner'
              return (
                <div key={member.id} className="px-(--sl-pad) py-3">
                  <div className="flex min-h-10 items-center gap-3">
                    <Face member={member} size={36} />
                    <div className="min-w-0 flex-1">
                      <span className="sl-cell-main">{member.displayName}{member.id === me.id && <span className="font-[450] text-(--sl-muted)"> (you)</span>}</span>
                      <span className="sl-cell-sub">{member.email || 'Signed in with the house code'}</span>
                    </div>
                    <Chip tone={member.role === 'owner' ? 'brass' : undefined}>{member.role === 'owner' ? 'Admin' : 'Member'}</Chip>
                    {/* Keeps the role chips in a column when only some rows have a menu. */}
                    {isOwner && !manageable && <span className="sl-icon-btn invisible" aria-hidden="true" />}
                    {manageable && (
                      <Popover
                        trigger={({ open, toggle }) => (
                          <button
                            type="button"
                            className="sl-icon-btn"
                            aria-expanded={open}
                            aria-haspopup="menu"
                            aria-label={`Actions for ${member.displayName}`}
                            onClick={toggle}
                          >
                            <Ellipsis size={19} strokeWidth={1.75} />
                          </button>
                        )}
                      >
                        {close => (
                          <div role="menu" aria-label={`Actions for ${member.displayName}`}>
                            <button
                              type="button"
                              role="menuitem"
                              className="sl-pop-item"
                              disabled={busy === `member:recovery:${member.id}`}
                              onClick={async () => {
                                close()
                                try {
                                  const next = await issueMemberRecoveryCode(member.id)
                                  setRecoveryCodes(current => ({ ...current, [member.id]: next }))
                                } catch {
                                  // The shared handler reports the failure.
                                }
                              }}
                            >
                              <KeyRound size={17} strokeWidth={1.75} /> Make a recovery code
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              className="sl-pop-item"
                              data-danger
                              disabled={busy === `member:remove:${member.id}`}
                              onClick={() => {
                                close()
                                setRemoving(member.id)
                              }}
                            >
                              <UserMinus size={17} strokeWidth={1.75} /> Remove from the house
                            </button>
                          </div>
                        )}
                      </Popover>
                    )}
                  </div>
                  {code && <CodeBox code={code} note={`Give this to ${member.displayName}. It works once and expires in 30 days.`} />}
                </div>
              )
            })}
          </div>
          {isOwner && (
            <div className="border-t border-(--sl-line) px-(--sl-pad) py-4">
              <SettingRow
                title="House share code"
                hint={shareCode
                  ? 'New roommates join with this code. Making a new one stops the old one working.'
                  : <>The current code ends in <strong className="sl-strong sl-num">{data.household.shareCodeLast4 ?? '••••'}</strong>. Make a new one to see it in full.</>}
              >
                <button type="button" className="sl-btn sl-btn-secondary sl-btn-sm" disabled={busy === 'share-code:rotate'} onClick={async () => setShareCode(await rotateShareCode())}>
                  <RefreshCw size={14} /> New code
                </button>
              </SettingRow>
              {shareCode && <CodeBox code={shareCode} note="Share it with the people moving in." />}
            </div>
          )}
        </Panel>

        <Panel className="sl-embed" title="Features" note={isOwner ? 'Choose the tools this house uses. Overview and Settings are always on.' : 'Only the house admin can change these.'}>
          <FeatureChecklist
            enabledFeatures={features}
            disabled={!isOwner || busy === 'household:features'}
            onToggle={feature => {
              const next = features.includes(feature) ? features.filter(item => item !== feature) : [...features, feature]
              void updateHouseholdFeatures(next).catch(() => {})
            }}
          />
        </Panel>

        {features.includes('chores') && (
          <Panel title="Chore reminders" note="House defaults. A single chore can set its own.">
            <div className="divide-y divide-(--sl-line)">
              <SettingRow title="Morning" hint="9:00 AM">
                <Switch label="Morning reminder" checked={morning} onChange={setMorning} disabled={!isOwner} />
              </SettingRow>
              <SettingRow title="Evening check-in" hint="6:00 PM">
                <Switch label="Evening reminder" checked={evening} onChange={setEvening} disabled={!isOwner} />
              </SettingRow>
              <SettingRow title="Last calls" hint="10:00 PM and 11:30 PM">
                <Switch label="Last call reminders" checked={lastCall} onChange={setLastCall} disabled={!isOwner} />
              </SettingRow>
            </div>
            {isOwner && (
              <button
                type="button"
                className="sl-btn sl-btn-primary sl-btn-sm mt-3"
                disabled={!remindersChanged || busy === 'household:task-reminders'}
                onClick={() => void updateHouseholdTaskReminders([
                  ...(morning ? ['09:00'] : []),
                  ...(evening ? ['18:00'] : []),
                  ...(lastCall ? ['22:00', '23:30'] : []),
                ]).catch(() => {})}
              >
                Save reminder defaults
              </button>
            )}
          </Panel>
        )}

        {features.includes('chores') && isOwner && (
          <>
            <Panel className="sl-embed sl-grace"><GracePeriodSettings /></Panel>
            <Panel className="sl-embed sl-penalties"><PenaltySettings /></Panel>
          </>
        )}

        {houseDetails}

        <Band id="settings-history">History</Band>

        <Panel flush title="Recent changes" note="What was changed in the house, and by whom">
          <div className="sl-rows pb-1.5">
            {[...data.auditEvents].sort((left, right) => right.createdAt.localeCompare(left.createdAt)).map(event => {
              const actor = data.members.find(member => member.id === event.actorMemberId)
              return (
                <div className="sl-row grid-cols-[minmax(0,1fr)_auto]" key={event.id}>
                  <div className="min-w-0">
                    <span className="sl-cell-main">{event.summary}</span>
                    <span className="sl-cell-sub">{keepTime(formatDateTime(event.createdAt))}</span>
                  </div>
                  {actor && <Face member={actor} size={28} />}
                </div>
              )
            })}
          </div>
          {!data.auditEvents.length && <Empty icon={<History size={22} strokeWidth={1.75} />} title="Nothing has been changed yet" />}
        </Panel>

        {hasSupabaseConfig && (
          <Panel title="Sign out of this device" note={`Signed in as ${me.displayName}, ${isOwner ? 'admin of' : 'a member of'} ${data.household.name}.`}>
            <button type="button" className="sl-btn sl-btn-secondary" onClick={() => void signOut()}>
              <LogOut size={16} strokeWidth={1.75} /> Sign out
            </button>
          </Panel>
        )}
        </div>
      </div>
    </>
  )
}

function HealthRow({ label, ready, value }: { label: string; ready: boolean; value?: string }) {
  return (
    <li className="flex items-center gap-2.5 py-2.5">
      {ready
        ? <Check size={15} className="shrink-0 text-(--sl-moss)" aria-hidden="true" />
        : <CircleAlert size={15} className="shrink-0 text-(--sl-brass)" aria-hidden="true" />}
      <span className="min-w-0 flex-1">{label}</span>
      <span className="sl-meta">{value ?? (ready ? 'Yes' : 'Not yet')}</span>
    </li>
  )
}

/** The settings section being read: the last one whose heading has scrolled past the top third. */
function useCurrentSection() {
  const [current, setCurrent] = useState<string>(sections[0].id)
  useEffect(() => {
    const update = () => {
      const line = window.innerHeight / 3
      let found: string = sections[0].id
      for (const section of sections) {
        const heading = document.getElementById(section.id)
        if (heading && heading.getBoundingClientRect().top <= line) found = section.id
      }
      // At the very bottom the last section is the one in view, however short it is.
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) found = sections[sections.length - 1].id
      setCurrent(found)
    }
    update()
    window.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    return () => {
      window.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [])
  return current
}
