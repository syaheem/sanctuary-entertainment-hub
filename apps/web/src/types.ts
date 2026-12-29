export type DopamineTier = 'red' | 'amber' | 'green'

export type BenefitLevel = 'free' | 'beneficial' | 'balanced' | 'entertainment'

export type MediaCategory =
  | 'yt_channel'
  | 'yt_video'
  | 'short_creator'
  | 'book'
  | 'bookmark'
  | 'news_feed'
  | 'tiktok_saved'
  | 'watchlist'
  | 'game'
  | 'article'

export type MediaStatus = 'queued' | 'in_progress' | 'completed'

export type EnforcementPlatform = 'windows' | 'android' | 'both'
export type EnforcementMatchType = 'domain' | 'process' | 'package'
export type EnforcementMode = 'block_always' | 'track_and_lock' | 'whitelist_free'

export interface TaperPhase {
  label: string
  startDay: number
  endDay: number
  dailyMinutes: number
}

export interface PendingRuleChange {
  id: string
  label: string
  field:
    | 'baseDailyMinutes'
    | 'redSubcapMinutes'
    | 'redMultiplier'
    | 'amberMultiplier'
    | 'strictMode'
  newValue: number | boolean
  requestedAt: string
  activatesAt: string
}

export interface BudgetConfig {
  ownerKey: string
  startDate: string // YYYY-MM-DD
  resetHour: number // 0-23, default 4 (4:00 AM)
  baseDailyMinutes: number // Starting daily minutes (default 480 = 8h)
  redSubcapMinutes: number // Hard daily cap for Red tier in real minutes (default 30)
  tierMultipliers: Record<DopamineTier, number>
  taperEnabled: boolean
  taperSchedule: TaperPhase[]
  strictMode: boolean
  calmGrayscale: boolean
  hideShorts: boolean
  pendingChanges: PendingRuleChange[]
  updatedAt: string
}

export interface DailyLedger {
  ledgerDate: string // YYYY-MM-DD (logical day based on resetHour)
  startingCreditsSec: number
  redRawSec: number
  amberRawSec: number
  greenRawSec: number
  weightedSpentSec: number
  remainingCreditsSec: number
  isLocked: boolean
  updatedAt: string
}

export interface ActiveSession {
  id: string
  sourceType: 'hub_yt' | 'hub_tiktok' | 'hub_news' | 'book' | 'watchlist' | 'game' | 'article'
  itemId?: string
  itemTitle: string
  tier: DopamineTier
  benefitLevel?: BenefitLevel
  customMultiplier?: number
  startedAt: string
  elapsedRawSec: number
  paused: boolean
}

export interface MediaItem {
  id: string
  category: MediaCategory
  title: string
  subtitle: string
  url: string
  thumbnailUrl: string
  tier: DopamineTier
  benefitLevel?: BenefitLevel
  status: MediaStatus
  progressCurrent: number
  progressTotal: number
  notes: string
  metadata: Record<string, string | number | boolean | undefined>
  createdAt: string
  updatedAt: string
}

export interface YouTubeRssVideo {
  videoId: string
  title: string
  published: string
  author: string
  channelId: string
  thumbnailUrl: string
  isShort: boolean
  benefitLevel?: BenefitLevel
}

export interface NewsArticle {
  id: string
  title: string
  link: string
  published: string
  snippet: string
  source: string
  imageUrl: string
  benefitLevel: BenefitLevel
  feedId: string
}

export interface ArticleBlock {
  type: 'h2' | 'h3' | 'p' | 'quote' | 'li'
  text: string
}

export interface ParsedArticleContent {
  title: string
  siteName: string
  leadImage: string
  readingMinutes: number
  url: string
  blocks: ArticleBlock[]
  fallback?: boolean
  reason?: string
}

export interface EnforcementRule {
  id: string
  platform: EnforcementPlatform
  matchType: EnforcementMatchType
  identifier: string
  label: string
  mode: EnforcementMode
  tier: DopamineTier
  enabled: boolean
}

export interface ConnectedDevice {
  id: string
  name: string
  platform: 'windows' | 'android' | 'web'
  enforcerActive: boolean
  lastHeartbeatAt: string
}

export interface SyncSettings {
  supabaseUrl: string
  supabaseAnonKey: string
  ownerKey: string
  deviceName: string
}

export interface HubState {
  config: BudgetConfig
  ledger: DailyLedger
  ledgerHistory: DailyLedger[]
  mediaItems: MediaItem[]
  enforcementRules: EnforcementRule[]
  devices: ConnectedDevice[]
}
