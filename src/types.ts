export type UUID = string
export type MoneyCents = number & { readonly __brand: 'MoneyCents' }
export type ISODateTime = string & { readonly __brand: 'ISODateTime' }

export type HouseholdRole = 'owner' | 'member'
export const HOUSEHOLD_FEATURES = [
  'chores',
  'money',
  'calendar',
  'courses',
  'driveway',
  'notifications',
] as const
export type HouseholdFeature =
  (typeof HOUSEHOLD_FEATURES)[number]
export type TaskAssignmentMode = 'rotation' | 'fixed' | 'manual' | 'one_off'
export type RecurrenceFrequency = 'daily' | 'weekly' | 'monthly' | 'once' | 'rolling_queue'
export interface RecurrenceDefinition {
  frequency: RecurrenceFrequency
  interval: number
  weekdays?: number[]
}
export type TaskOccurrenceStatus = 'assigned' | 'completed' | 'missed'
export type InfractionStatus =
  | 'pending'
  | 'disputed'
  | 'upheld'
  | 'excused'
  | 'paid'
export type LedgerTransactionType =
  | 'expense'
  | 'settlement'
  | 'expense_reversal'
  | 'penalty'
  | 'fund_payment'

export interface Member {
  id: UUID
  joinedAt?: string
  createdAt?: string
  profileId: UUID
  displayName: string
  email: string
  initials: string
  color: string
  avatarPath?: string
  avatarUrl?: string
  role: HouseholdRole
  active: boolean
  /** Away from this day up to, but not including, `backOn`. Both are set or neither is. */
  awayFrom?: string
  backOn?: string
}

export interface Household {
  id: UUID
  name: string
  timezone: string
  currency: 'CAD'
  drivewayWidth?: number
  garageRows?: number
  currentMemberId: UUID
  address: {
    line1: string
    line2?: string
    city: string
    region: string
    postalCode: string
    countryCode: string
  }
  enabledFeatures: HouseholdFeature[]
  defaultTaskReminderTimes: string[]
  chorePenaltyCents?: MoneyCents
  choreGraceMinutes?: number
  shareCodeLast4?: string
}

export interface CreateHouseholdInput {
  name: string
  addressLine1: string
  addressLine2?: string
  city: string
  region: string
  postalCode: string
  countryCode: string
  enabledFeatures: HouseholdFeature[]
}

export interface TaskDefinition {
  id: UUID
  householdId: UUID
  title: string
  description?: string
  area: string
  assignmentMode: TaskAssignmentMode
  fixedMemberId?: UUID
  recurrence: RecurrenceDefinition
  recurrenceLabel: string
  startsOn: string
  endsOn?: string
  dueTime: string
  reminderTimes: string[]
  active: boolean
  rotationMemberIds: UUID[]
  nextMemberId?: UUID
}

export interface TaskOccurrence {
  id: UUID
  taskId: UUID
  taskTitle: string
  area: string
  assigneeId: UUID
  /** The roommate who is away, when the assignee is covering for them. */
  coveringForId?: UUID
  /** The roommate whose turn this was, taken over because they covered for the assignee. */
  owedToId?: UUID
  /** The day a one-time chore was meant for, when it moved because nobody was home. */
  postponedFrom?: string
  scheduledDate: string
  dueAt: ISODateTime
  status: TaskOccurrenceStatus
  completedAt?: ISODateTime
  reminderLabel: string
}

export interface Infraction {
  id: UUID
  occurrenceId: UUID
  memberId: UUID
  taskTitle: string
  amountCents: MoneyCents
  status: InfractionStatus
  /** Who the penalty went to. Missing until it is on balances. */
  penaltyShares?: { memberId: UUID; amountCents: MoneyCents }[]
  disputeDeadline: ISODateTime
  resolvedAt?: ISODateTime
  disputeReason?: string
  upholdVotes: UUID[]
  excuseVotes: UUID[]
}

export type ChoreClaimStatus = 'claimed' | 'submitted' | 'approved' | 'rejected' | 'lapsed'
export type ChoreClaimVote = 'approve' | 'reject'

export interface ChoreClaim {
  id: UUID
  occurrenceId: UUID
  infractionId: UUID
  claimerId: UUID
  assigneeId: UUID
  status: ChoreClaimStatus
  rewardCents: MoneyCents
  beforePhotoPath: string
  afterPhotoPath?: string
  assigneeNote?: string
  claimDeadline: ISODateTime
  voteDeadline?: ISODateTime
  createdAt: ISODateTime
  submittedAt?: ISODateTime
  resolvedAt?: ISODateTime
  approveVotes: UUID[]
  rejectVotes: UUID[]
  /** Fixed when the after photo is submitted. */
  voterIds?: UUID[]
}

export interface ExpenseShare {
  memberId: UUID
  amountCents: MoneyCents
}

export type ExpenseCategory =
  | 'groceries'
  | 'household'
  | 'dining'
  | 'transportation'
  | 'utilities'
  | 'entertainment'
  | 'health'
  | 'other'

export interface Expense {
  id: UUID
  title: string
  category: ExpenseCategory
  purchasedAt: ISODateTime
  createdBy: UUID
  amountCents: MoneyCents
  payers: ExpenseShare[]
  beneficiaries: ExpenseShare[]
  receiptPath?: string
  reversed: boolean
}

export interface ReceiptAiSettings {
  provider: 'anthropic' | 'openrouter'
  model: string
  /** Whether the chosen provider has a key, so anyone in the house can scan. */
  ready: boolean
  /** The end of each saved key, for the admin only. The keys themselves never come back to the browser. */
  keys: { anthropic?: string; openrouter?: string }
}

export interface Settlement {
  id: UUID
  fromMemberId: UUID
  toMemberId: UUID
  amountCents: MoneyCents
  status: 'pending' | 'confirmed' | 'rejected'
  createdAt: ISODateTime
  note?: string
}

/** Paid into the penalty account the house used before penalties were split. */
export interface FundPayment {
  id: UUID
  memberId: UUID
  amountCents: MoneyCents
  status: 'pending' | 'confirmed' | 'rejected'
  confirmedBy?: UUID
  createdAt: ISODateTime
}

export type HouseholdBillCategory =
  | 'rent'
  | 'electricity'
  | 'water'
  | 'gas'
  | 'internet'
  | 'insurance'
  | 'other'

export interface HouseholdBill {
  id: UUID
  householdId: UUID
  name: string
  category: HouseholdBillCategory
  payeeMemberId: UUID
  amountCents?: MoneyCents
  requiresMonthlyPrice?: boolean
  dueDay: number
  reminderDaysBefore: number[]
  active: boolean
  memberIds: UUID[]
  memberShares?: { memberId: UUID; shareWeight: number }[]
}

export interface HouseholdBillPeriod {
  id: UUID
  billId: UUID
  payeeMemberId: UUID
  periodMonth: string
  dueAt: ISODateTime
  amountCents?: MoneyCents
  priceConfirmed?: boolean
  paidMemberIds: UUID[]
  shares?: { memberId: UUID; amountCents: MoneyCents }[]
  payments?: { memberId: UUID; markedBy: UUID; paidAt: ISODateTime }[]
}

export interface MemberBalance {
  memberId: UUID
  contributionCents: MoneyCents
  resourceUseCents: MoneyCents
  settlementAdjustmentCents: MoneyCents
  netCents: MoneyCents
}

export interface CalendarEvent {
  id: UUID
  title: string
  description?: string
  startAt: ISODateTime
  endAt: ISODateTime
  allDay: boolean
  location?: string
  creatorId: UUID
  audience: 'everyone' | 'selected' | 'self'
  audienceMemberIds: UUID[]
  kind: 'household' | 'class' | 'exam' | 'other'
  courseCode?: string
  recurrence?: RecurrenceDefinition
  reminderOffsets: number[]
  imported?: boolean
  scheduleItemId?: UUID
  sourceUrl?: string
}

export interface Course {
  id: UUID
  ownerMemberId: UUID
  code: string
  name: string
  color: string
  meetingLabel: string
  location?: string
  itemCount?: number
}

export type SharedCourseMeetingKind = 'lecture' | 'lab'
export type SharedCourseAssessmentKind = 'midterm' | 'exam'

export interface SharedCourseMeeting {
  id: UUID
  memberId: UUID
  kind: SharedCourseMeetingKind
  weekday: 1 | 2 | 3 | 4 | 5
  startTime: string
  durationMinutes: number
  location?: string
}

export interface SharedCourseAssessment {
  id: UUID
  memberId: UUID
  kind: SharedCourseAssessmentKind
  title: string
  startsAt: ISODateTime
  durationMinutes: number
  location?: string
}

export interface SharedCourse {
  id: UUID
  code: string
  name: string
  color: string
  createdByMemberId: UUID
  enrollmentMemberIds: UUID[]
  meetings: SharedCourseMeeting[]
  assessments: SharedCourseAssessment[]
}

export interface SaveSharedCourseInput {
  householdId: UUID
  courseId?: UUID
  code: string
  name: string
  color: string
  meetings: Array<Omit<SharedCourseMeeting, 'id' | 'memberId'>>
  assessments: Array<Omit<SharedCourseAssessment, 'id' | 'memberId'>>
}

export interface Vehicle {
  id: UUID
  ownerMemberId: UUID
  label: string
  color: string
  plate?: string
}

export interface DrivewaySlot {
  id: UUID
  x: number
  y: number
  width: number
  height: number
  kind: 'driveway' | 'garage'
  vehicleId?: UUID
}

export interface Departure {
  id: UUID
  vehicleId: UUID
  ownerMemberId: UUID
  requiredAt: ISODateTime
  source: 'manual' | 'course'
  sourceLabel: string
  warningMinutes: number
  blockerVehicleIds: UUID[]
  ruleId?: UUID
}

export interface AuditEvent {
  id: UUID
  actorMemberId?: UUID
  action: string
  entityType: string
  summary: string
  createdAt: ISODateTime
}

export interface NotificationHealth {
  permission: NotificationPermission | 'unsupported'
  subscribed: boolean
  installed: boolean
  lastSuccessAt?: ISODateTime
}

export interface AppSnapshot {
  household: Household
  members: Member[]
  tasks: TaskDefinition[]
  occurrences: TaskOccurrence[]
  infractions: Infraction[]
  choreClaims: ChoreClaim[]
  expenses: Expense[]
  settlements: Settlement[]
  fundPayments: FundPayment[]
  bills: HouseholdBill[]
  billPeriods: HouseholdBillPeriod[]
  balances: MemberBalance[]
  events: CalendarEvent[]
  courses: Course[]
  sharedCourses: SharedCourse[]
  vehicles: Vehicle[]
  drivewaySlots?: DrivewaySlot[]
  departures: Departure[]
  auditEvents: AuditEvent[]
  notificationHealth: NotificationHealth
}
