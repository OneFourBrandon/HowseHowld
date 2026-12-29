import { type AuditExportRow, SNAPSHOT_AUDIT_LIMIT } from './history'
import { currentPushSubscription } from './push'
import type { ReceiptProvider, ReceiptScan } from './receipt'
import { type PreparedReceipt, toBase64 } from './receiptPhoto'
import { supabase } from './supabase'
import { cents, initials } from './utils'
import type {
  AppSnapshot,
  CalendarEvent,
  CreateHouseholdInput,
  Expense,
  HouseholdBill,
  HouseholdFeature,
  ReceiptAiSettings,
  SaveSharedCourseInput,
  Settlement,
  TaskDefinition,
  UUID,
} from '../types'

function requireClient() {
  if (!supabase) throw new Error('Supabase is not configured.')
  return supabase
}

export interface CurrentProfile {
  id: UUID
  displayName: string
  avatarColor: string
  avatarPath?: string
  avatarUrl?: string
  onboardingCompletedAt?: string
}

export interface ProfileUpdate {
  displayName: string
  avatar?: File | null
  completeOnboarding?: boolean
}

const avatarTypes = new Map([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
])

export async function getCurrentProfile(): Promise<CurrentProfile> {
  const client = requireClient()
  const { data: userData, error: userError } = await client.auth.getUser()
  if (userError || !userData.user) throw userError ?? new Error('You are not signed in.')
  const { data, error } = await client
    .from('profiles')
    .select('id, display_name, avatar_color, avatar_path, onboarding_completed_at')
    .eq('id', userData.user.id)
    .single()
  if (error) throw error

  let avatarUrl: string | undefined
  if (data.avatar_path) {
    const signed = await client.storage.from('avatars').createSignedUrl(data.avatar_path, 3600)
    if (!signed.error) avatarUrl = signed.data.signedUrl
  }

  return {
    id: data.id,
    displayName: data.display_name,
    avatarColor: data.avatar_color,
    avatarPath: data.avatar_path ?? undefined,
    avatarUrl,
    onboardingCompletedAt: data.onboarding_completed_at ?? undefined,
  }
}

export async function updateCurrentProfile({
  displayName,
  avatar,
  completeOnboarding = false,
}: ProfileUpdate): Promise<void> {
  const client = requireClient()
  const normalizedName = displayName.trim()
  if (normalizedName.length < 2 || normalizedName.length > 80) {
    throw new Error('Username must be between 2 and 80 characters.')
  }

  const { data: userData, error: userError } = await client.auth.getUser()
  if (userError || !userData.user) throw userError ?? new Error('You are not signed in.')

  const { data: existing, error: profileError } = await client
    .from('profiles')
    .select('avatar_path')
    .eq('id', userData.user.id)
    .single()
  if (profileError) throw profileError

  let nextAvatarPath = existing.avatar_path as string | null
  let uploadedPath: string | undefined
  if (avatar instanceof File) {
    const extension = avatarTypes.get(avatar.type)
    if (!extension) throw new Error('Choose a JPG, PNG, or WebP image.')
    if (avatar.size > 5 * 1024 * 1024) throw new Error('Profile pictures must be 5 MB or smaller.')
    uploadedPath = `${userData.user.id}/${crypto.randomUUID()}.${extension}`
    const { error } = await client.storage.from('avatars').upload(uploadedPath, avatar, {
      cacheControl: '3600',
      contentType: avatar.type,
      upsert: false,
    })
    if (error) throw error
    nextAvatarPath = uploadedPath
  } else if (avatar === null) {
    nextAvatarPath = null
  }

  const updates: Record<string, unknown> = {
    display_name: normalizedName,
    avatar_path: nextAvatarPath,
    updated_at: new Date().toISOString(),
  }
  if (completeOnboarding) updates.onboarding_completed_at = new Date().toISOString()

  const { error: updateError } = await client
    .from('profiles')
    .update(updates)
    .eq('id', userData.user.id)
  if (updateError) {
    if (uploadedPath) await client.storage.from('avatars').remove([uploadedPath])
    throw updateError
  }

  const previousPath = existing.avatar_path as string | null
  if (previousPath && previousPath !== nextAvatarPath) {
    await client.storage.from('avatars').remove([previousPath])
  }
}

export async function sendAdminMagicLink(email: string) {
  const { error } = await requireClient().auth.signInWithOtp({
    email,
    options: {
      shouldCreateUser: true,
      emailRedirectTo: new URL('/', window.location.origin).toString(),
    },
  })
  if (error) throw error
}

export async function signOut() {
  const { error } = await requireClient().auth.signOut({ scope: 'local' })
  if (error) throw error
}

export async function addRecoveryEmail(email: string) {
  const { error } = await requireClient().auth.updateUser({
    email: email.trim().toLowerCase(),
  }, { emailRedirectTo: new URL('/', window.location.origin).toString() })
  if (error) throw error
}

export async function joinHouseWithCode(code: string, displayName: string) {
  const client = requireClient()
  const existing = await client.auth.getSession()
  if (existing.error) throw existing.error
  if (!existing.data.session) {
    const { error: authError } = await client.auth.signInAnonymously({
      options: { data: { display_name: displayName.trim() } },
    })
    if (authError) throw authError
  }
  // A prior request may have committed before its response was lost. Reuse this
  // identity and check membership before redeeming again; never discard it on a
  // transient RPC failure.
  const current = await client.auth.getUser()
  if (current.error) throw current.error
  const membership = await client.from('household_members').select('id').eq('profile_id', current.data.user.id).eq('active', true).limit(1)
  if (membership.error) throw membership.error
  if (membership.data.length) return
    await invokeRpc<UUID>('join_household_by_code', {
      p_code: code,
      p_display_name: displayName,
    })
}

export async function invokeRpc<T>(
  name: string,
  args: Record<string, unknown> = {},
) {
  const { data, error } = await requireClient().rpc(name, args)
  if (error) throw error
  return data as T
}

export const createHousehold = (input: CreateHouseholdInput) =>
  invokeRpc<{ householdId: UUID; shareCode: string }>('create_household_v2', {
    p_input: input,
  })
export const rotateHouseholdShareCode = (householdId: UUID) =>
  invokeRpc<string>('rotate_household_share_code', {
    p_household_id: householdId,
  })

export const issueMemberRecoveryCode = (memberId: UUID) =>
  invokeRpc<string>('issue_member_recovery_code', {
    p_member_id: memberId,
  })

export const removeHouseholdMember = (memberId: UUID) =>
  invokeRpc<void>('remove_household_member', {
    p_member_id: memberId,
  })

export async function updateHouseholdFeatures(
  householdId: UUID,
  enabledFeatures: HouseholdFeature[],
) {
  const { data, error } = await requireClient()
    .from('households')
    .update({
      enabled_features: enabledFeatures,
      updated_at: new Date().toISOString(),
    })
    .eq('id', householdId)
    .select('enabled_features')
    .single()
  if (error) throw error
  return data.enabled_features as HouseholdFeature[]
}

export const updateHouseholdTaskReminders = (
  householdId: UUID,
  localTimes: string[],
) =>
  invokeRpc('update_household_task_reminders', {
    p_household_id: householdId,
    p_local_times: localTimes,
  })

export const updateCourse = (courseId: UUID, name: string, color: string) =>
  invokeRpc('update_course', {
    p_course_id: courseId,
    p_name: name,
    p_color: color,
  })

export const saveSharedCourse = (input: SaveSharedCourseInput) =>
  invokeRpc<UUID>('save_shared_course', { p_input: input })

export async function createTask(
  input: Omit<TaskDefinition, 'id' | 'householdId'> & { householdId?: UUID },
) {
  return invokeRpc<UUID>('create_task', { p_input: input })
}

export const ensureRollingQueueOccurrences = (householdId: UUID, horizonDays = 30) =>
  invokeRpc<number>('ensure_rolling_queue_occurrences', {
    p_household_id: householdId,
    p_horizon_days: horizonDays,
  })

export const updateTask = (taskId: UUID, input: Record<string, unknown>) =>
  invokeRpc('update_task', { p_task_id: taskId, p_input: {
    ...input,
    ...(Array.isArray(input.reminderTimes) ? {
      reminderOverride: input.reminderTimes.map((value) => ({ type: 'local_time', value })),
    } : {}),
  } })

export const goAway = (householdId: UUID, awayFrom: string, backOn: string) =>
  invokeRpc<void>('go_away', { p_household_id: householdId, p_away_from: awayFrom, p_back_on: backOn })
export const comeBack = (householdId: UUID) =>
  invokeRpc<void>('come_back', { p_household_id: householdId })

export const deleteTask = (taskId: UUID) => invokeRpc('delete_task', { p_task_id: taskId })

export const completeOccurrence = (occurrenceId: UUID) =>
  invokeRpc('complete_task_occurrence', { p_occurrence_id: occurrenceId })
export const assignManualTask = (
  taskId: UUID,
  memberId: UUID,
  scheduledDate: string,
) =>
  invokeRpc<UUID>('assign_manual_task', {
    p_task_id: taskId,
    p_member_id: memberId,
    p_scheduled_date: scheduledDate,
  })
export const disputeInfraction = (infractionId: UUID, reason: string) =>
  invokeRpc('dispute_infraction', {
    p_infraction_id: infractionId,
    p_reason: reason,
  })
export const castInfractionVote = (
  infractionId: UUID,
  vote: 'uphold' | 'excuse',
) =>
  invokeRpc('cast_infraction_vote', {
    p_infraction_id: infractionId,
    p_vote: vote,
  })

export const forgiveInfraction = (infractionId: UUID) =>
  invokeRpc('forgive_infraction', { p_infraction_id: infractionId })

export async function createExpense(
  input: Omit<Expense, 'id' | 'reversed'> & { householdId?: UUID },
) {
  return invokeRpc<UUID>('create_expense', { p_input: input })
}

export async function getReceiptAi(householdId: UUID): Promise<ReceiptAiSettings | null> {
  const row = await invokeRpc<{
    provider: ReceiptProvider
    model: string
    ready: boolean
    anthropicLast4: string | null
    openrouterLast4: string | null
  } | null>('get_receipt_ai', { p_household_id: householdId })
  return row && {
    provider: row.provider,
    model: row.model,
    ready: row.ready,
    keys: { anthropic: row.anthropicLast4 ?? undefined, openrouter: row.openrouterLast4 ?? undefined },
  }
}

export const saveReceiptAi = (householdId: UUID, provider: ReceiptProvider, model: string, key?: string) =>
  invokeRpc('save_receipt_ai', { p_household_id: householdId, p_provider: provider, p_model: model, p_key: key ?? null })

export const removeReceiptAiKey = (householdId: UUID, provider: ReceiptProvider) =>
  invokeRpc('remove_receipt_ai_key', { p_household_id: householdId, p_provider: provider })

export async function scanReceipt(householdId: UUID, photo: PreparedReceipt): Promise<ReceiptScan> {
  const { data, error } = await requireClient().functions.invoke('scan-receipt', {
    body: { householdId, base64: await toBase64(photo.file), mediaType: photo.file.type, width: photo.width, height: photo.height },
  })
  if (error) throw new Error(await edgeFunctionErrorMessage(error))
  return data
}

export const reverseExpense = (expenseId: UUID, reason: string) =>
  invokeRpc('reverse_expense', {
    p_expense_id: expenseId,
    p_reason: reason,
  })

export async function proposeSettlement(
  input: Omit<Settlement, 'id' | 'createdAt' | 'status'>,
) {
  return invokeRpc<UUID>('propose_settlement', {
    p_to_member_id: input.toMemberId,
    p_amount_cents: input.amountCents,
    p_note: input.note ?? null,
  })
}

export const confirmSettlement = (settlementId: UUID, accept: boolean) =>
  invokeRpc('confirm_settlement', {
    p_settlement_id: settlementId,
    p_accept: accept,
  })

export const deleteSettlement = (settlementId: UUID, reason: string) =>
  invokeRpc('delete_settlement', { p_settlement_id: settlementId, p_reason: reason })

export const upsertHouseholdBill = (
  input: Omit<HouseholdBill, 'id'> & { id?: UUID },
) =>
  invokeRpc<UUID>('upsert_household_bill', {
    p_input: input,
  })

export const setHouseholdBillPaid = (periodId: UUID, paid: boolean) =>
  invokeRpc('set_household_bill_paid', {
    p_period_id: periodId,
    p_paid: paid,
  })

export async function upsertCalendarEvent(
  input: Omit<CalendarEvent, 'id' | 'creatorId'> & { householdId?: UUID },
) {
  return invokeRpc<UUID>('upsert_calendar_event', { p_input: input })
}

export const reorderDriveway = (
  householdId: UUID,
  orderedVehicleIds: UUID[],
) =>
  invokeRpc<void>('reorder_driveway', {
    p_household_id: householdId,
    p_ordered_vehicle_ids: orderedVehicleIds,
  })

export async function uploadReceipt(
  householdId: UUID,
  expenseId: UUID,
  file: File,
) {
  const path = `${householdId}/${expenseId}/${crypto.randomUUID()}-${file.name}`
  const { data, error } = await requireClient()
    .storage.from('receipts')
    .upload(path, file, { upsert: false })
  if (error) throw error
  return data.path
}

export const attachExpenseReceipt = (expenseId: UUID, receiptPath: string) =>
  invokeRpc('attach_expense_receipt', {
    p_expense_id: expenseId,
    p_receipt_path: receiptPath,
  })

export async function getReceiptUrl(receiptPath: string) {
  const { data, error } = await requireClient()
    .storage.from('receipts')
    .createSignedUrl(receiptPath, 300)
  if (error) throw error
  return data.signedUrl
}

const claimPhotoTypes = new Map([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['image/heic', 'heic'],
  ['image/heif', 'heif'],
])

/** Uploads chore evidence to household_id/occurrence_id/<stage>-<uuid>.<ext>. */
export async function uploadClaimPhoto(
  householdId: UUID,
  occurrenceId: UUID,
  stage: 'before' | 'after',
  file: File,
) {
  const extension = claimPhotoTypes.get(file.type)
  if (!extension) throw new Error('Choose a JPEG, PNG, WebP, or HEIC photo.')
  const path = `${householdId}/${occurrenceId}/${stage}-${crypto.randomUUID()}.${extension}`
  const { data, error } = await requireClient()
    .storage.from('chore-claims')
    .upload(path, file, { upsert: false, contentType: file.type })
  if (error) throw error
  return data.path
}

export async function getClaimPhotoUrls(paths: string[]) {
  const urls = new Map<string, string>()
  if (!paths.length) return urls
  const { data, error } = await requireClient()
    .storage.from('chore-claims')
    .createSignedUrls(paths, 3600)
  if (error) throw error
  for (const item of data ?? []) {
    if (item.path && item.signedUrl) urls.set(item.path, item.signedUrl)
  }
  return urls
}

export const claimMissedChore = (occurrenceId: UUID, beforePhotoPath: string) =>
  invokeRpc<UUID>('claim_missed_chore', {
    p_occurrence_id: occurrenceId,
    p_before_photo_path: beforePhotoPath,
  })

export const submitChoreClaim = (claimId: UUID, afterPhotoPath: string) =>
  invokeRpc<string>('submit_chore_claim', {
    p_claim_id: claimId,
    p_after_photo_path: afterPhotoPath,
  })

export const voteChoreClaim = (claimId: UUID, choice: 'approve' | 'reject') =>
  invokeRpc<string>('vote_chore_claim', { p_claim_id: claimId, p_choice: choice })

export const noteChoreClaim = (claimId: UUID, note: string) =>
  invokeRpc('note_chore_claim', { p_claim_id: claimId, p_note: note })

export const updateChorePenalty = (householdId: UUID, amountCents: number) =>
  invokeRpc('update_chore_penalty', { p_household_id: householdId, p_amount_cents: amountCents })

export const updateChoreGracePeriod = (householdId: UUID, minutes: number) =>
  invokeRpc('update_chore_grace_period', { p_household_id: householdId, p_minutes: minutes })

export const createDepartureRule = (input: Record<string, unknown>) =>
  invokeRpc<UUID>('create_departure_rule', { p_input: input })

export const upsertVehicle = (input: Record<string, unknown>) =>
  invokeRpc<UUID>('upsert_vehicle', { p_input: input })

export const archiveVehicle = (vehicleId: UUID) =>
  invokeRpc('archive_vehicle', { p_vehicle_id: vehicleId })

export const updateScheduleItemKind = (
  scheduleItemId: UUID,
  kind: 'class' | 'exam' | 'other',
) =>
  invokeRpc('update_schedule_item_kind', {
    p_schedule_item_id: scheduleItemId,
    p_kind: kind,
  })

export async function importIcs(file?: File, url?: string) {
  const form = new FormData()
  if (file) form.append('file', file)
  if (url) form.append('url', url)
  const { data, error } = await requireClient().functions.invoke('import-ics', {
    body: form,
  })
  if (error) throw error
  return data
}

export async function subscribePush(subscription: PushSubscription) {
  const { error } = await requireClient().functions.invoke('push-subscribe', {
    body: subscription.toJSON(),
  })
  if (error) throw new Error(await edgeFunctionErrorMessage(error))
}

export async function unsubscribePush(subscription: PushSubscription) {
  const { error } = await requireClient().functions.invoke('push-subscribe', {
    method: 'DELETE',
    body: { endpoint: subscription.endpoint },
  })
  if (error) throw new Error(await edgeFunctionErrorMessage(error))
}

export async function sendTestPush() {
  const subscription = await currentPushSubscription(true)
  if (!subscription) throw new Error('Enable reminders on this device before sending a test.')
  const { data, error } = await requireClient().functions.invoke('push-dispatch', {
    body: { test: true, endpoint: subscription.endpoint },
  })
  if (error) throw new Error(await edgeFunctionErrorMessage(error))
  return data
}

async function edgeFunctionErrorMessage(error: unknown) {
  if (error && typeof error === 'object' && 'context' in error) {
    const context = (error as { context?: unknown }).context
    if (context instanceof Response) {
      const payload = await context.clone().json().catch(() => null) as { error?: unknown } | null
      if (typeof payload?.error === 'string') return payload.error
    }
  }
  return error instanceof Error ? error.message : 'The Edge Function request failed.'
}

/**
 * Every audit row for the house, newest first. The snapshot keeps only the latest
 * 100; this pages through the rest for the CSV download.
 */
export async function loadAllAuditEvents(householdId: UUID): Promise<AuditExportRow[]> {
  const client = requireClient()
  const rows: AuditExportRow[] = []
  // Ask for 1,000 at a time and keep going until a page comes back empty, so a
  // server row cap below 1,000 cannot end the download early.
  for (let from = 0; ; ) {
    const { data, error } = await client
      .from('audit_events')
      .select('id,actor_member_id,action,entity_type,entity_id,summary,before_data,after_data,created_at')
      .eq('household_id', householdId)
      .order('created_at', { ascending: false })
      .order('id')
      .range(from, from + 999)
    if (error) throw error
    if (!data?.length) break
    for (const row of data) {
      rows.push({
        id: row.id,
        createdAt: row.created_at,
        actorMemberId: row.actor_member_id ?? undefined,
        action: row.action,
        entityType: row.entity_type,
        entityId: row.entity_id ?? undefined,
        summary: row.summary,
        before: row.before_data ?? undefined,
        after: row.after_data ?? undefined,
      })
    }
    from += data.length
  }
  return rows
}

export async function loadSnapshot(): Promise<AppSnapshot | null> {
  const client = requireClient()
  const { data: userData } = await client.auth.getUser()
  if (!userData.user) return null

  const { data: memberRows, error: memberError } = await client
    .from('household_members')
    .select('*, profiles(display_name,email,avatar_color,avatar_path,created_at)')
    .eq('active', true)
  if (memberError) throw memberError
  if (!memberRows?.length) return null

  const deviceSubscription = await currentPushSubscription()
  const householdId = memberRows[0].household_id
  await ensureRollingQueueOccurrences(householdId)
  const results = await Promise.all([
    client.from('households').select('*').eq('id', householdId).single(),
    client.from('task_definitions').select('*').eq('household_id', householdId),
    client.from('task_rotation_members').select('*').eq('household_id', householdId),
    client.from('task_occurrences').select('*').eq('household_id', householdId).order('due_at'),
    client.from('infractions').select('*, infraction_votes(voter_member_id,choice)').eq('household_id', householdId),
    client.from('expenses').select('*, expense_payers(*), expense_shares(*)').eq('household_id', householdId).order('purchased_at', { ascending: false }),
    client.from('settlements').select('*').eq('household_id', householdId).is('reversed_at', null),
    client.from('fund_payments').select('*').eq('household_id', householdId).order('created_at', { ascending: false }),
    client.from('household_bills').select('*, household_bill_members(member_id,share_weight)').eq('household_id', householdId).eq('active', true).order('due_day'),
    client.from('household_bill_periods').select('*, household_bill_payments(member_id,marked_by,paid_at), household_bill_period_shares(member_id,amount_cents)').eq('household_id', householdId).order('period_month', { ascending: false }),
    client.from('member_balances').select('*').eq('household_id', householdId),
    client.from('calendar_events').select('*, event_audiences(member_id)').eq('household_id', householdId).order('start_at'),
    client.from('courses').select('*').eq('household_id', householdId),
    client.from('schedule_items').select('*').eq('household_id', householdId).is('archived_at', null).order('start_at'),
    client.from('shared_courses').select('*').eq('household_id', householdId).order('code'),
    client.from('shared_course_enrollments').select('*').eq('household_id', householdId),
    client.from('shared_course_meetings').select('*').eq('household_id', householdId).order('weekday').order('start_time'),
    client.from('shared_course_assessments').select('*').eq('household_id', householdId).order('starts_at'),
    client.from('vehicles').select('*').eq('household_id', householdId).eq('active', true),
    client.from('driveway_state').select('*, driveway_positions(*)').eq('household_id', householdId).single(),
    client.from('departure_occurrences').select('*, departure_rules(source,label,warning_minutes,schedule_item_id)').eq('household_id', householdId).gte('required_at', new Date().toISOString()),
    client.from('audit_events').select('*').eq('household_id', householdId).order('created_at', { ascending: false }).limit(SNAPSHOT_AUDIT_LIMIT),
    client.from('push_subscriptions').select('id,endpoint,last_success_at').eq('household_id', householdId).eq('active', true),
    client.from('driveway_slots').select('*').eq('household_id', householdId).order('y').order('x'),
    client.from('chore_claims').select('*, chore_claim_votes(voter_member_id,choice)').eq('household_id', householdId).order('created_at', { ascending: false }),
    client.from('ledger_entries').select('transaction_id,member_id,amount_cents,ledger_transactions!inner(type)').eq('household_id', householdId).eq('ledger_transactions.type', 'penalty').order('created_at', { ascending: false }),
  ])
  const firstError = results.map((result) => result.error).find(Boolean)
  if (firstError) throw firstError

  const [
    householdResult, taskResult, rotationResult, occurrenceResult, infractionResult,
    expenseResult, settlementResult, fundPaymentResult, billResult, billPeriodResult, balanceResult, eventResult,
    courseResult, scheduleResult, sharedCourseResult, sharedEnrollmentResult,
    sharedMeetingResult, sharedAssessmentResult, vehicleResult, drivewayResult,
    departureResult, auditResult, pushResult, slotResult, claimResult, penaltyResult,
  ] = results
  const rowData = <T,>(result: { data: T | null }) => result.data
  const household = rowData(householdResult)!
  const tasks = rowData(taskResult) ?? []
  const rotations = rowData(rotationResult) ?? []
  const occurrences = rowData(occurrenceResult) ?? []
  const vehicles = rowData(vehicleResult) ?? []
  const penaltyEntries = rowData(penaltyResult) ?? []
  const currentMember =
    memberRows.find((row) => row.profile_id === userData.user.id) ?? memberRows[0]
  const profileOf = (row: (typeof memberRows)[number]) => {
    const profile = row.profiles
    return (Array.isArray(profile) ? profile[0] : profile) as {
      display_name: string
      email: string
      avatar_color: string
      avatar_path: string | null
      created_at: string
    }
  }
  const avatarPaths = memberRows
    .map((row) => profileOf(row).avatar_path)
    .filter((path): path is string => Boolean(path))
  const avatarUrls = new Map<string, string>()
  if (avatarPaths.length) {
    const { data: signedAvatars } = await client.storage
      .from('avatars')
      .createSignedUrls(avatarPaths, 3600)
    for (const avatar of signedAvatars ?? []) {
      if (avatar.path && avatar.signedUrl) avatarUrls.set(avatar.path, avatar.signedUrl)
    }
  }
  const taskMap = new Map(tasks.map((task) => [task.id, task]))
  const occurrenceMap = new Map(occurrences.map((item) => [item.id, item]))
  const positionRows = drivewayResult.data?.driveway_positions ?? []
  const orderedIds = [...positionRows]
    .sort((a, b) => a.position - b.position)
    .map((row) => row.vehicle_id)
  const orderedVehicles = [
    ...orderedIds.map((id) => vehicles.find((vehicle) => vehicle.id === id)).filter(Boolean),
    ...vehicles.filter((vehicle) => !orderedIds.includes(vehicle.id)),
  ] as typeof vehicles

  return {
    household: {
      id: household.id,
      name: household.name,
      drivewayWidth: household.driveway_width ?? 1,
      garageRows: household.garage_rows ?? 0,
      timezone: household.timezone,
      currency: 'CAD',
      currentMemberId: currentMember.id,
      address: {
        line1: household.address_line1 ?? '',
        line2: household.address_line2 ?? undefined,
        city: household.city ?? '',
        region: household.region ?? '',
        postalCode: household.postal_code ?? '',
        countryCode: household.country_code ?? 'CA',
      },
      enabledFeatures: household.enabled_features ?? [
        'chores',
        'money',
        'calendar',
        'courses',
        'driveway',
        'notifications',
      ],
      defaultTaskReminderTimes: (household.default_task_reminders ?? [])
        .filter((reminder: { type?: string }) => reminder.type === 'local_time')
        .map((reminder: { value: string }) => reminder.value.slice(0, 5)),
      shareCodeLast4: household.join_code_last4 ?? undefined,
      chorePenaltyCents: household.chore_penalty_cents ?? undefined,
      choreGraceMinutes: household.chore_grace_minutes ?? undefined,
    },
    members: memberRows.map((row) => {
      const profile = profileOf(row)
      return {
        id: row.id,
        profileId: row.profile_id,
        joinedAt: row.joined_at,
        createdAt: profile.created_at,
        displayName: profile.display_name,
        email: profile.email,
        initials: initials(profile.display_name),
        color: profile.avatar_color,
        avatarPath: profile.avatar_path ?? undefined,
        avatarUrl: profile.avatar_path ? avatarUrls.get(profile.avatar_path) : undefined,
        role: row.role,
        active: row.active,
        awayFrom: row.away_from ?? undefined,
        backOn: row.back_on ?? undefined,
      }
    }),
    tasks: tasks.filter(task => !task.deleted_at).map((task) => {
      const taskRotations = rotations
        .filter((rotation) => rotation.task_id === task.id)
        .sort((a, b) => a.position - b.position)
      // Soonest first. The one after the open turn is next; swaps and absences can change who that is.
      const openTurns = occurrences.filter((item) => item.task_id === task.id && item.status === 'assigned')
      return {
        id: task.id,
        householdId: task.household_id,
        title: task.title,
        description: task.description ?? undefined,
        area: task.area,
        assignmentMode: task.assignment_mode,
        fixedMemberId: task.fixed_member_id ?? undefined,
        recurrence: task.recurrence ?? { frequency: 'weekly', interval: 1 },
        recurrenceLabel: recurrenceLabel(task.recurrence),
        startsOn: task.starts_on,
        endsOn: task.ends_on ?? undefined,
        dueTime: String(task.due_time).slice(0, 5),
        reminderTimes: (task.reminder_override ?? household.default_task_reminders ?? [])
          .filter((reminder: { type?: string }) => reminder.type === 'local_time')
          .map((reminder: { value: string }) => reminder.value.slice(0, 5)),
        active: task.active,
        rotationMemberIds: taskRotations.map((rotation) => rotation.member_id),
        // A chore assigned by hand has no next.
        nextMemberId: task.assignment_mode === 'manual' ? undefined
          : (openTurns[1] ?? openTurns[0])?.assignee_member_id ?? taskRotations[0]?.member_id,
      }
    }),
    occurrences: occurrences.map((row) => ({
      id: row.id,
      taskId: row.task_id,
      taskTitle: taskMap.get(row.task_id)?.title ?? 'House chore',
      area: taskMap.get(row.task_id)?.area ?? 'House',
      assigneeId: row.assignee_member_id,
      coveringForId: row.covering_for_member_id ?? undefined,
      owedToId: occurrenceMap.get(row.repays_occurrence_id)?.assignee_member_id,
      postponedFrom: row.postponed_from ?? undefined,
      scheduledDate: row.scheduled_date,
      dueAt: row.due_at,
      status: row.status,
      completedAt: row.completed_at ?? undefined,
      reminderLabel: row.status === 'completed' ? 'Completed' : 'Scheduled reminders active',
    })),
    infractions: (infractionResult.data ?? []).map((row) => {
      const votes = row.infraction_votes ?? []
      const occurrence = occurrenceMap.get(row.occurrence_id)
      return {
        id: row.id,
        occurrenceId: row.occurrence_id,
        memberId: row.member_id,
        taskTitle: taskMap.get(occurrence?.task_id)?.title ?? 'Missed chore',
        amountCents: row.amount_cents,
        status: row.status,
        penaltyShares: row.ledger_transaction_id
          ? penaltyEntries
            .filter(entry => entry.transaction_id === row.ledger_transaction_id && entry.member_id && entry.amount_cents > 0)
            .map(entry => ({ memberId: entry.member_id, amountCents: cents(entry.amount_cents) }))
          : undefined,
        disputeDeadline: row.dispute_deadline,
        resolvedAt: row.resolved_at ?? undefined,
        disputeReason: row.dispute_reason ?? undefined,
        upholdVotes: votes
          .filter((vote: { choice: string }) => vote.choice === 'uphold')
          .map((vote: { voter_member_id: string }) => vote.voter_member_id),
        excuseVotes: votes
          .filter((vote: { choice: string }) => vote.choice === 'excuse')
          .map((vote: { voter_member_id: string }) => vote.voter_member_id),
      }
    }),
    choreClaims: (claimResult.data ?? []).map((row) => {
      const votes: { voter_member_id: string; choice: string }[] = row.chore_claim_votes ?? []
      return {
        id: row.id,
        occurrenceId: row.occurrence_id,
        infractionId: row.infraction_id,
        claimerId: row.claimer_member_id,
        assigneeId: row.assignee_member_id,
        status: row.status,
        rewardCents: cents(row.reward_cents),
        beforePhotoPath: row.before_photo_path,
        afterPhotoPath: row.after_photo_path ?? undefined,
        assigneeNote: row.assignee_note ?? undefined,
        claimDeadline: row.claim_deadline,
        voteDeadline: row.vote_deadline ?? undefined,
        createdAt: row.created_at,
        submittedAt: row.submitted_at ?? undefined,
        resolvedAt: row.resolved_at ?? undefined,
        voterIds: row.voter_member_ids ?? undefined,
        approveVotes: votes.filter(vote => vote.choice === 'approve').map(vote => vote.voter_member_id),
        rejectVotes: votes.filter(vote => vote.choice === 'reject').map(vote => vote.voter_member_id),
      }
    }),
    expenses: (expenseResult.data ?? []).map((row) => ({
      id: row.id,
      title: row.title,
      category: row.category ?? 'other',
      purchasedAt: row.purchased_at,
      createdBy: row.created_by,
      amountCents: row.amount_cents,
      payers: (row.expense_payers ?? []).map((payer: { member_id: string; amount_cents: number }) => ({
        memberId: payer.member_id,
        amountCents: cents(payer.amount_cents),
      })),
      beneficiaries: (row.expense_shares ?? []).map((share: { member_id: string; amount_cents: number }) => ({
        memberId: share.member_id,
        amountCents: cents(share.amount_cents),
      })),
      receiptPath: row.receipt_path ?? undefined,
      reversed: Boolean(row.reversed_at),
    })),
    settlements: (settlementResult.data ?? []).map((row) => ({
      id: row.id,
      fromMemberId: row.from_member_id,
      toMemberId: row.to_member_id,
      amountCents: row.amount_cents,
      status: row.status,
      createdAt: row.created_at,
      note: row.note ?? undefined,
    })),
    fundPayments: (fundPaymentResult.data ?? []).map((row) => ({
      id: row.id,
      memberId: row.member_id,
      amountCents: cents(row.amount_cents),
      status: row.status,
      confirmedBy: row.confirmed_by ?? undefined,
      createdAt: row.created_at,
    })),
    bills: (billResult.data ?? []).map((row) => ({
      id: row.id,
      householdId: row.household_id,
      name: row.name,
      category: row.category,
      payeeMemberId: row.payee_member_id,
      amountCents: row.amount_cents == null ? undefined : cents(row.amount_cents),
      requiresMonthlyPrice: row.requires_monthly_price ?? false,
      dueDay: row.due_day,
      reminderDaysBefore: row.reminder_days_before ?? [7, 3, 1, 0],
      active: row.active,
      memberIds: (row.household_bill_members ?? []).map(
        (member: { member_id: string }) => member.member_id,
      ),
      memberShares: (row.household_bill_members ?? []).map(
        (member: { member_id: string; share_weight: number }) => ({ memberId: member.member_id, shareWeight: member.share_weight }),
      ),
    })),
    billPeriods: (billPeriodResult.data ?? []).map((row) => ({
      id: row.id,
      billId: row.bill_id,
      payeeMemberId: row.payee_member_id,
      periodMonth: row.period_month,
      dueAt: row.due_at,
      amountCents: row.amount_cents == null ? undefined : cents(row.amount_cents),
      priceConfirmed: row.price_confirmed ?? false,
      paidMemberIds: (row.household_bill_payments ?? []).map(
        (payment: { member_id: string }) => payment.member_id,
      ),
      shares: (row.household_bill_period_shares ?? []).map(
        (share: { member_id: string; amount_cents: number }) => ({ memberId: share.member_id, amountCents: cents(share.amount_cents) }),
      ),
      payments: (row.household_bill_payments ?? []).map(
        (payment: { member_id: string; marked_by: string; paid_at: string }) => ({ memberId: payment.member_id, markedBy: payment.marked_by, paidAt: payment.paid_at }),
      ),
    })),
    balances: (balanceResult.data ?? []).map((row) => ({
      memberId: row.member_id,
      contributionCents: cents(Number(row.contribution_cents)),
      resourceUseCents: cents(Number(row.resource_use_cents)),
      settlementAdjustmentCents: cents(Number(row.settlement_adjustment_cents)),
      netCents: cents(Number(row.net_cents)),
    })),
    events: expandRecurringEvents([
      ...(eventResult.data ?? []).map((row) => ({
      id: row.id,
      title: row.title,
      description: row.description ?? undefined,
      startAt: row.start_at,
      endAt: row.end_at,
      allDay: row.all_day,
      location: row.location ?? undefined,
      creatorId: row.creator_member_id,
      audience: row.audience,
      audienceMemberIds: (row.event_audiences ?? []).map((item: { member_id: string }) => item.member_id),
      kind: 'household' as const,
      recurrence: row.recurrence ?? undefined,
      reminderOffsets: row.reminder_offsets ?? [1440, 60],
    })),
      ...(scheduleResult.data ?? []).map((row) => ({
        id: `schedule-${row.id}`,
        title: row.title,
        description: row.description ?? undefined,
        startAt: row.start_at,
        endAt: row.end_at,
        allDay: false,
        location: row.location ?? undefined,
        creatorId: row.owner_member_id,
        audience: 'everyone' as const,
        audienceMemberIds: [],
        kind: row.kind,
        courseCode: extractCourseCode(row.title),
        reminderOffsets: [60],
        imported: true,
        scheduleItemId: row.id,
        sourceUrl: row.source_url ?? undefined,
      })),
    ]).sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime()),
    courses: (courseResult.data ?? []).map((row) => ({
      id: row.id,
      ownerMemberId: row.owner_member_id,
      code: row.code,
      name: row.name,
      color: row.color,
      meetingLabel: 'Imported schedule',
      location: scheduleResult.data?.find((item) => item.course_id === row.id)?.location ?? undefined,
      itemCount: scheduleResult.data?.filter((item) => item.course_id === row.id).length ?? 0,
    })),
    sharedCourses: (sharedCourseResult.data ?? []).map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      color: row.color,
      createdByMemberId: row.created_by_member_id,
      enrollmentMemberIds: (sharedEnrollmentResult.data ?? [])
        .filter((enrollment) => enrollment.course_id === row.id)
        .map((enrollment) => enrollment.member_id),
      meetings: (sharedMeetingResult.data ?? [])
        .filter((meeting) => meeting.course_id === row.id)
        .map((meeting) => ({
          id: meeting.id,
          memberId: meeting.member_id,
          kind: meeting.kind,
          weekday: meeting.weekday,
          startTime: String(meeting.start_time).slice(0, 5),
          durationMinutes: meeting.duration_minutes,
          location: meeting.location ?? undefined,
        })),
      assessments: (sharedAssessmentResult.data ?? [])
        .filter((assessment) => assessment.course_id === row.id)
        .map((assessment) => ({
          id: assessment.id,
          memberId: assessment.member_id,
          kind: assessment.kind,
          title: assessment.title,
          startsAt: assessment.starts_at,
          durationMinutes: assessment.duration_minutes,
          location: assessment.location ?? undefined,
        })),
    })),
    drivewaySlots: (slotResult.data ?? []).map(row => ({ id: row.id, x: row.x, y: row.y, width: row.width, height: row.height, kind: row.kind as 'driveway' | 'garage', vehicleId: row.vehicle_id ?? undefined })),
    vehicles: orderedVehicles.map((row) => ({
      id: row.id,
      ownerMemberId: row.owner_member_id,
      label: row.label,
      color: row.color,
      plate: row.plate ?? undefined,
    })),
    departures: (departureResult.data ?? []).map((row) => ({
      id: row.id,
      vehicleId: row.vehicle_id,
      ownerMemberId: row.owner_member_id,
      requiredAt: row.required_at,
      source: row.departure_rules?.source ?? 'manual',
      sourceLabel: row.departure_rules?.label ?? 'Departure',
      warningMinutes: row.departure_rules?.warning_minutes?.[0] ?? 60,
      blockerVehicleIds: row.blocker_vehicle_ids ?? [],
      ruleId: row.rule_id,
    })),
    auditEvents: (auditResult.data ?? []).map((row) => ({
      id: row.id,
      actorMemberId: row.actor_member_id ?? undefined,
      action: row.action,
      entityType: row.entity_type,
      summary: row.summary,
      createdAt: row.created_at,
    })),
    notificationHealth: {
      permission: typeof Notification === 'undefined' ? 'unsupported' : Notification.permission,
      subscribed: Boolean(deviceSubscription && pushResult.data?.some(row => row.endpoint === deviceSubscription.endpoint)),
      installed: window.matchMedia('(display-mode: standalone)').matches,
      lastSuccessAt: pushResult.data?.find((row) => row.endpoint === deviceSubscription?.endpoint)?.last_success_at,
    },
  }
}

function recurrenceLabel(value: Record<string, unknown> | null) {
  if (!value) return 'Custom schedule'
  const frequency = String(value.frequency ?? 'weekly')
  if (frequency === 'rolling_queue') return 'Rolling queue · one per day'
  const interval = Number(value.interval ?? 1)
  const unit = frequency.replace(/ly$/, '')
  return interval === 1 ? `Every ${unit}` : `Every ${interval} ${unit}s`
}

function extractCourseCode(value: string) {
  return value.match(/\b[A-Z]{2,4}\s?\d{3,4}[A-Z]?\b/i)?.[0]?.toUpperCase()
}

function expandRecurringEvents(events: CalendarEvent[]) {
  const horizon = new Date()
  horizon.setFullYear(horizon.getFullYear() + 1)
  return events.flatMap((event) => {
    if (!event.recurrence || event.recurrence.frequency === 'once' || event.imported) {
      return [event]
    }
    const duration = new Date(event.endAt).getTime() - new Date(event.startAt).getTime()
    const instances: CalendarEvent[] = []
    let cursor = new Date(event.startAt)
    for (let index = 0; index < 400 && cursor <= horizon; index++) {
      if (cursor >= new Date(Date.now() - 31 * 86_400_000)) {
        instances.push({
          ...event,
          id: index === 0 ? event.id : `${event.id}:${cursor.toISOString()}`,
          startAt: cursor.toISOString() as CalendarEvent['startAt'],
          endAt: new Date(cursor.getTime() + duration).toISOString() as CalendarEvent['endAt'],
        })
      }
      const interval = Math.max(1, event.recurrence.interval)
      const next = new Date(cursor)
      if (event.recurrence.frequency === 'daily') next.setDate(next.getDate() + interval)
      if (event.recurrence.frequency === 'weekly') next.setDate(next.getDate() + 7 * interval)
      if (event.recurrence.frequency === 'monthly') next.setMonth(next.getMonth() + interval)
      cursor = next
    }
    return instances
  })
}

export const saveHouseholdBill = (input: Record<string, unknown>) =>
  invokeRpc<UUID>('save_household_bill', { p_input: input })

export const setHouseholdBillMemberPaid = (periodId: UUID, memberId: UUID, paid: boolean) =>
  invokeRpc('set_household_bill_member_paid', { p_period_id: periodId, p_member_id: memberId, p_paid: paid })
