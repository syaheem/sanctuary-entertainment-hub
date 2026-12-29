import type {
  BenefitLevel,
  BudgetConfig,
  DailyLedger,
  DopamineTier,
  PendingRuleChange,
  TaperPhase,
} from '../types'

export const COOLDOWN_HOURS = 24

export interface BenefitPreset {
  level: BenefitLevel
  label: string
  shortLabel: string
  description: string
  multiplier: number
  tier: DopamineTier
  pillClass: string
  dotClass: string
}

export const BENEFIT_PRESETS: Record<BenefitLevel, BenefitPreset> = {
  free: {
    level: 'free',
    label: 'Books / Study (Free)',
    shortLabel: '0x Free',
    description: 'Deep reading & study — never drains your daily budget.',
    multiplier: 0.0,
    tier: 'green',
    pillClass: 'border-emerald-400/30 bg-emerald-500/15 text-emerald-200',
    dotClass: 'bg-emerald-400',
  },
  beneficial: {
    level: 'beneficial',
    label: 'High Benefit',
    shortLabel: '0.5x Benefit',
    description: 'Educational, science, tech, finance, or growth content — half drain.',
    multiplier: 0.5,
    tier: 'amber',
    pillClass: 'border-teal-300/30 bg-teal-500/15 text-teal-200',
    dotClass: 'bg-teal-300',
  },
  balanced: {
    level: 'balanced',
    label: 'Balanced',
    shortLabel: '1.0x Normal',
    description: 'Useful reviews, world news, or mixed leisure — normal drain.',
    multiplier: 1.0,
    tier: 'amber',
    pillClass: 'border-amber-300/30 bg-amber-400/15 text-amber-200',
    dotClass: 'bg-amber-300',
  },
  entertainment: {
    level: 'entertainment',
    label: 'Pure Entertainment',
    shortLabel: '2.0x Fast',
    description: 'No direct benefit (drama, memes, gossip, pure fun) — eats budget faster.',
    multiplier: 2.0,
    tier: 'red',
    pillClass: 'border-rose-400/35 bg-rose-500/15 text-rose-200',
    dotClass: 'bg-rose-400',
  },
}

export const BENEFIT_ORDER: BenefitLevel[] = ['free', 'beneficial', 'balanced', 'entertainment']

export function nextBenefitLevel(current: BenefitLevel): BenefitLevel {
  const cycle: BenefitLevel[] = ['beneficial', 'balanced', 'entertainment']
  const idx = cycle.indexOf(current)
  if (idx === -1) return 'beneficial'
  return cycle[(idx + 1) % cycle.length]
}

export function classifyTopicBenefit(text: string): BenefitLevel {
  const lower = text.toLowerCase()
  const highBenefitHits = [
    'science', 'physics', 'math', 'engineering', 'programming', 'coding', 'software',
    'ai ', 'artificial intelligence', 'research', 'study', 'history', 'economics',
    'finance', 'investing', 'productivity', 'psychology', 'health', 'tutorial',
    'course', 'lecture', 'philosophy', 'biology', 'climate', 'space', 'explained',
    'how to', 'guide', 'documentary', 'veritasium', 'kurzgesagt', 'mit ', 'deep dive',
  ]
  const entertainmentHits = [
    'prank', 'drama', 'gossip', 'celebrity', 'meme', 'reaction', 'roast', 'try not to laugh',
    'compilation', 'funny', 'fails', 'tiktok', 'shorts', 'reality tv', 'ranking',
    'box office', 'trailer', 'movie review', 'hollywood', 'netflix', 'gaming highlights',
    'unboxing', 'vlog', 'challenge', 'mrbeast', 'tier list',
  ]

  if (entertainmentHits.some((k) => lower.includes(k))) return 'entertainment'
  if (highBenefitHits.some((k) => lower.includes(k))) return 'beneficial'
  return 'balanced'
}

export const DEFAULT_TAPER_SCHEDULE: TaperPhase[] = [
  { label: 'Phase 1 · Habit Shift', startDay: 1, endDay: 14, dailyMinutes: 480 },
  { label: 'Phase 2 · Step Down', startDay: 15, endDay: 28, dailyMinutes: 360 },
  { label: 'Phase 3 · Deep Focus', startDay: 29, endDay: 42, dailyMinutes: 270 },
  { label: 'Phase 4 · Maintenance', startDay: 43, endDay: 9999, dailyMinutes: 180 },
]

export function toLocalDateKey(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function getLogicalLedgerDate(now: Date, resetHour: number): string {
  const shifted = new Date(now.getTime())
  if (shifted.getHours() < resetHour) {
    shifted.setDate(shifted.getDate() - 1)
  }
  return toLocalDateKey(shifted)
}

export function getProgramDayNumber(startDate: string, logicalDate: string): number {
  const start = new Date(`${startDate}T00:00:00`)
  const curr = new Date(`${logicalDate}T00:00:00`)
  const diffDays = Math.floor((curr.getTime() - start.getTime()) / (1000 * 60 * 60 * 24))
  return Math.max(1, diffDays + 1)
}

export function getActiveTaperInfo(config: BudgetConfig, now = new Date()) {
  const logicalDate = getLogicalLedgerDate(now, config.resetHour)
  const dayNumber = getProgramDayNumber(config.startDate, logicalDate)

  if (!config.taperEnabled || config.taperSchedule.length === 0) {
    return {
      dayNumber,
      phaseIndex: 0,
      phase: {
        label: 'Fixed Budget',
        startDay: 1,
        endDay: 9999,
        dailyMinutes: config.baseDailyMinutes,
      },
      effectiveDailyMinutes: config.baseDailyMinutes,
      daysUntilNextPhase: null as number | null,
      nextPhaseMinutes: null as number | null,
    }
  }

  const idx = config.taperSchedule.findIndex(
    (p) => dayNumber >= p.startDay && dayNumber <= p.endDay,
  )
  const phaseIndex = idx === -1 ? config.taperSchedule.length - 1 : idx
  const phase = config.taperSchedule[phaseIndex]
  const nextPhase = config.taperSchedule[phaseIndex + 1] ?? null

  const effectiveDailyMinutes =
    phaseIndex === 0 ? Math.min(phase.dailyMinutes, config.baseDailyMinutes) : phase.dailyMinutes

  const daysUntilNextPhase =
    nextPhase && phase.endDay < 9000 ? Math.max(1, phase.endDay - dayNumber + 1) : null

  return {
    dayNumber,
    phaseIndex,
    phase,
    effectiveDailyMinutes,
    daysUntilNextPhase,
    nextPhaseMinutes: nextPhase ? nextPhase.dailyMinutes : null,
  }
}

export function createFreshLedger(config: BudgetConfig, now = new Date()): DailyLedger {
  const ledgerDate = getLogicalLedgerDate(now, config.resetHour)
  const { effectiveDailyMinutes } = getActiveTaperInfo(config, now)
  const startingCreditsSec = effectiveDailyMinutes * 60
  return {
    ledgerDate,
    startingCreditsSec,
    redRawSec: 0,
    amberRawSec: 0,
    greenRawSec: 0,
    weightedSpentSec: 0,
    remainingCreditsSec: startingCreditsSec,
    isLocked: false,
    updatedAt: now.toISOString(),
  }
}

export function applyUsageTick(
  ledger: DailyLedger,
  config: BudgetConfig,
  tier: DopamineTier,
  rawDeltaSec: number,
  now = new Date(),
  overrideMultiplier?: number,
): DailyLedger {
  const multiplier =
    typeof overrideMultiplier === 'number'
      ? overrideMultiplier
      : (config.tierMultipliers[tier] ?? 1)
  const weightedDelta = Math.round(rawDeltaSec * multiplier)

  const redRawSec = ledger.redRawSec + (tier === 'red' ? rawDeltaSec : 0)
  const amberRawSec = ledger.amberRawSec + (tier === 'amber' ? rawDeltaSec : 0)
  const greenRawSec = ledger.greenRawSec + (tier === 'green' ? rawDeltaSec : 0)
  const weightedSpentSec = ledger.weightedSpentSec + weightedDelta
  const remainingCreditsSec = Math.max(0, ledger.startingCreditsSec - weightedSpentSec)

  return {
    ...ledger,
    redRawSec,
    amberRawSec,
    greenRawSec,
    weightedSpentSec,
    remainingCreditsSec,
    isLocked: remainingCreditsSec <= 0,
    updatedAt: now.toISOString(),
  }
}

export function getRedSubcapRemainingSec(ledger: DailyLedger, config: BudgetConfig): number {
  const capSec = config.redSubcapMinutes * 60
  return Math.max(0, capSec - ledger.redRawSec)
}

export function isTierBlocked(
  ledger: DailyLedger,
  config: BudgetConfig,
  tier: DopamineTier,
): { blocked: boolean; reason?: string } {
  if (tier === 'green') return { blocked: false }
  if (ledger.isLocked || ledger.remainingCreditsSec <= 0) {
    return {
      blocked: true,
      reason: `Daily entertainment budget reached. Resets at ${String(config.resetHour).padStart(2, '0')}:00. Your Book List & Free Study items stay open!`,
    }
  }
  if (tier === 'red' && getRedSubcapRemainingSec(ledger, config) <= 0) {
    return {
      blocked: true,
      reason: `Cheap dopamine (Red) daily sub-cap (${config.redSubcapMinutes} min) reached. Switch to beneficial YouTube, News, or Books.`,
    }
  }
  return { blocked: false }
}

export function requestBudgetRuleChange(
  config: BudgetConfig,
  field: PendingRuleChange['field'],
  newValue: number | boolean,
  label: string,
  now = new Date(),
): { updatedConfig: BudgetConfig; status: 'applied_immediately' | 'queued_24h' } {
  let isLoosening = false
  if (field === 'baseDailyMinutes' && typeof newValue === 'number') {
    isLoosening = newValue > config.baseDailyMinutes
  } else if (field === 'redSubcapMinutes' && typeof newValue === 'number') {
    isLoosening = newValue > config.redSubcapMinutes
  } else if (field === 'redMultiplier' && typeof newValue === 'number') {
    isLoosening = newValue < config.tierMultipliers.red
  } else if (field === 'amberMultiplier' && typeof newValue === 'number') {
    isLoosening = newValue < config.tierMultipliers.amber
  } else if (field === 'strictMode' && typeof newValue === 'boolean') {
    isLoosening = config.strictMode && !newValue
  }

  if (!isLoosening) {
    return {
      updatedConfig: applyFieldToConfig(config, field, newValue, now),
      status: 'applied_immediately',
    }
  }

  const activatesAt = new Date(now.getTime() + COOLDOWN_HOURS * 60 * 60 * 1000).toISOString()
  const nextPending: PendingRuleChange = {
    id: crypto.randomUUID(),
    label,
    field,
    newValue,
    requestedAt: now.toISOString(),
    activatesAt,
  }

  const filtered = config.pendingChanges.filter((c) => c.field !== field)
  return {
    updatedConfig: {
      ...config,
      pendingChanges: [...filtered, nextPending],
      updatedAt: now.toISOString(),
    },
    status: 'queued_24h',
  }
}

export function applyFieldToConfig(
  config: BudgetConfig,
  field: PendingRuleChange['field'],
  newValue: number | boolean,
  now = new Date(),
): BudgetConfig {
  const next = {
    ...config,
    tierMultipliers: { ...config.tierMultipliers },
    updatedAt: now.toISOString(),
  }

  if (field === 'baseDailyMinutes' && typeof newValue === 'number') {
    next.baseDailyMinutes = newValue
  } else if (field === 'redSubcapMinutes' && typeof newValue === 'number') {
    next.redSubcapMinutes = newValue
  } else if (field === 'redMultiplier' && typeof newValue === 'number') {
    next.tierMultipliers.red = newValue
  } else if (field === 'amberMultiplier' && typeof newValue === 'number') {
    next.tierMultipliers.amber = newValue
  } else if (field === 'strictMode' && typeof newValue === 'boolean') {
    next.strictMode = newValue
  }

  return next
}

export function flushReadyPendingChanges(config: BudgetConfig, now = new Date()): BudgetConfig {
  const ready = config.pendingChanges.filter((c) => new Date(c.activatesAt) <= now)
  if (ready.length === 0) return config

  let next = config
  for (const change of ready) {
    next = applyFieldToConfig(next, change.field, change.newValue, now)
  }
  next.pendingChanges = config.pendingChanges.filter((c) => new Date(c.activatesAt) > now)
  return next
}

export function formatClock(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds))
  const h = Math.floor(clamped / 3600)
  const m = Math.floor((clamped % 3600) / 60)
  const s = clamped % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export function formatMinutesHuman(totalSeconds: number): string {
  const mins = Math.round(Math.max(0, totalSeconds) / 60)
  if (mins < 60) return `${mins}m`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m === 0 ? `${h}h` : `${h}h ${m}m`
}

export function formatCountdownUntil(isoTimestamp: string, now = new Date()): string {
  const diffSec = Math.max(0, Math.floor((new Date(isoTimestamp).getTime() - now.getTime()) / 1000))
  const h = Math.floor(diffSec / 3600)
  const m = Math.floor((diffSec % 3600) / 60)
  return `${h}h ${m}m`
}
