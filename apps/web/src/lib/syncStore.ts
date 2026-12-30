import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js'
import type {
  BudgetConfig,
  ConnectedDevice,
  DailyLedger,
  EnforcementRule,
  HubState,
  MediaItem,
  SyncSettings,
} from '../types'
import {
  createFreshLedger,
  DEFAULT_TAPER_SCHEDULE,
  flushReadyPendingChanges,
  getLogicalLedgerDate,
  toLocalDateKey,
} from './budgetEngine'
import { getEnvSupabaseCredentials } from './supabaseClient'

const STORAGE_STATE_KEY = 'sanctuary_hub_state_v1'
const STORAGE_SYNC_KEY = 'sanctuary_hub_sync_v1'
const STORAGE_DEVICE_ID_KEY = 'sanctuary_hub_device_id'

export function getOrCreateDeviceId(): string {
  const existing = localStorage.getItem(STORAGE_DEVICE_ID_KEY)
  if (existing) return existing
  const id = `dev_${crypto.randomUUID().slice(0, 10)}`
  localStorage.setItem(STORAGE_DEVICE_ID_KEY, id)
  return id
}

export function detectPlatform(): 'windows' | 'android' | 'web' {
  const ua = navigator.userAgent.toLowerCase()
  if (ua.includes('android')) return 'android'
  if (ua.includes('windows')) return 'windows'
  return 'web'
}

export function createDefaultConfig(now = new Date()): BudgetConfig {
  return {
    ownerKey: 'personal-hub',
    startDate: toLocalDateKey(now),
    resetHour: 4,
    baseDailyMinutes: 480,
    redSubcapMinutes: 30,
    tierMultipliers: {
      red: 2.5,
      amber: 1.0,
      green: 0.0,
    },
    taperEnabled: true,
    taperSchedule: DEFAULT_TAPER_SCHEDULE,
    strictMode: false,
    calmGrayscale: true,
    hideShorts: true,
    pendingChanges: [],
    updatedAt: now.toISOString(),
  }
}

export function createDefaultEnforcementRules(): EnforcementRule[] {
  return [
    {
      id: 'rule-yt-web',
      platform: 'both',
      matchType: 'domain',
      identifier: 'youtube.com',
      label: 'YouTube Web (redirect to Hub)',
      mode: 'block_always',
      tier: 'amber',
      enabled: true,
    },
    {
      id: 'rule-tiktok-web',
      platform: 'both',
      matchType: 'domain',
      identifier: 'tiktok.com',
      label: 'TikTok Web (redirect to Quarantine)',
      mode: 'block_always',
      tier: 'red',
      enabled: true,
    },
    {
      id: 'rule-yt-android',
      platform: 'android',
      matchType: 'package',
      identifier: 'com.google.android.youtube',
      label: 'YouTube Android App',
      mode: 'block_always',
      tier: 'amber',
      enabled: true,
    },
    {
      id: 'rule-tiktok-android',
      platform: 'android',
      matchType: 'package',
      identifier: 'com.zhiliaoapp.musically',
      label: 'TikTok Android App',
      mode: 'block_always',
      tier: 'red',
      enabled: true,
    },
    {
      id: 'rule-ig-android',
      platform: 'android',
      matchType: 'package',
      identifier: 'com.instagram.android',
      label: 'Instagram Android App',
      mode: 'block_always',
      tier: 'red',
      enabled: false,
    },
    {
      id: 'rule-kindle-free',
      platform: 'android',
      matchType: 'package',
      identifier: 'com.amazon.kindle',
      label: 'Kindle Reader (Whitelisted Free)',
      mode: 'whitelist_free',
      tier: 'green',
      enabled: true,
    },
  ]
}

export function createDefaultNewsFeeds(now = new Date()): MediaItem[] {
  const ts = now.toISOString()
  return [
    {
      id: 'seed-news-hn',
      category: 'news_feed',
      title: 'Hacker News · Best',
      subtitle: 'Engineering, AI & startups · High benefit',
      url: 'https://hnrss.org/best',
      thumbnailUrl: '',
      tier: 'amber',
      benefitLevel: 'beneficial',
      status: 'queued',
      progressCurrent: 0,
      progressTotal: 0,
      notes: '',
      metadata: {},
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'seed-news-mit',
      category: 'news_feed',
      title: 'MIT Technology Review',
      subtitle: 'Deep tech & science journalism · High benefit',
      url: 'https://www.technologyreview.com/feed/',
      thumbnailUrl: '',
      tier: 'amber',
      benefitLevel: 'beneficial',
      status: 'queued',
      progressCurrent: 0,
      progressTotal: 0,
      notes: '',
      metadata: {},
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'seed-news-bbc',
      category: 'news_feed',
      title: 'BBC World News',
      subtitle: 'Global current affairs · Balanced',
      url: 'https://feeds.bbci.co.uk/news/world/rss.xml',
      thumbnailUrl: '',
      tier: 'amber',
      benefitLevel: 'balanced',
      status: 'queued',
      progressCurrent: 0,
      progressTotal: 0,
      notes: '',
      metadata: {},
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'seed-news-verge-ent',
      category: 'news_feed',
      title: 'The Verge · Entertainment',
      subtitle: 'Pop culture & media news · Fast drain',
      url: 'https://www.theverge.com/rss/entertainment/index.xml',
      thumbnailUrl: '',
      tier: 'red',
      benefitLevel: 'entertainment',
      status: 'queued',
      progressCurrent: 0,
      progressTotal: 0,
      notes: '',
      metadata: {},
      createdAt: ts,
      updatedAt: ts,
    },
  ]
}

export function createDefaultShortCreators(now = new Date()): MediaItem[] {
  const ts = now.toISOString()
  return [
    {
      id: 'seed-short-ddoi',
      category: 'short_creator',
      title: 'Daily Dose Of Internet',
      subtitle: 'Quick viral clips · Entertainment',
      url: 'https://www.youtube.com/channel/UCdC0An4ZPNr_YiFiYoVbwaw',
      thumbnailUrl: '',
      tier: 'red',
      benefitLevel: 'entertainment',
      status: 'queued',
      progressCurrent: 0,
      progressTotal: 0,
      notes: '',
      metadata: { channelId: 'UCdC0An4ZPNr_YiFiYoVbwaw' },
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'seed-short-mrbeast',
      category: 'short_creator',
      title: 'MrBeast',
      subtitle: 'Challenges & stunts · Entertainment',
      url: 'https://www.youtube.com/channel/UCX6OQ3DkcsbYNE6H8uQQuVA',
      thumbnailUrl: '',
      tier: 'red',
      benefitLevel: 'entertainment',
      status: 'queued',
      progressCurrent: 0,
      progressTotal: 0,
      notes: '',
      metadata: { channelId: 'UCX6OQ3DkcsbYNE6H8uQQuVA' },
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'seed-short-dudeperfect',
      category: 'short_creator',
      title: 'Dude Perfect',
      subtitle: 'Trick shots & fun · Entertainment',
      url: 'https://www.youtube.com/channel/UCRijo3ddMTht_IHyNSNXpNQ',
      thumbnailUrl: '',
      tier: 'red',
      benefitLevel: 'entertainment',
      status: 'queued',
      progressCurrent: 0,
      progressTotal: 0,
      notes: '',
      metadata: { channelId: 'UCRijo3ddMTht_IHyNSNXpNQ' },
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'seed-short-markrober',
      category: 'short_creator',
      title: 'Mark Rober',
      subtitle: 'Engineering & builds · Balanced',
      url: 'https://www.youtube.com/channel/UCY1kMZp36IQSyNx_9h4mpCg',
      thumbnailUrl: '',
      tier: 'amber',
      benefitLevel: 'balanced',
      status: 'queued',
      progressCurrent: 0,
      progressTotal: 0,
      notes: '',
      metadata: { channelId: 'UCY1kMZp36IQSyNx_9h4mpCg' },
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'seed-short-fireship',
      category: 'short_creator',
      title: 'Fireship',
      subtitle: 'Quick tech & coding tips · Useful',
      url: 'https://www.youtube.com/channel/UCsBjURrPoezykLs9EqgamOA',
      thumbnailUrl: '',
      tier: 'amber',
      benefitLevel: 'beneficial',
      status: 'queued',
      progressCurrent: 0,
      progressTotal: 0,
      notes: '',
      metadata: { channelId: 'UCsBjURrPoezykLs9EqgamOA' },
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'seed-short-vsauce',
      category: 'short_creator',
      title: 'Vsauce',
      subtitle: 'Curiosity & science shorts · Useful',
      url: 'https://www.youtube.com/channel/UC6nSFpj9HTCZ5t-N3Rm3-HA',
      thumbnailUrl: '',
      tier: 'amber',
      benefitLevel: 'beneficial',
      status: 'queued',
      progressCurrent: 0,
      progressTotal: 0,
      notes: '',
      metadata: { channelId: 'UC6nSFpj9HTCZ5t-N3Rm3-HA' },
      createdAt: ts,
      updatedAt: ts,
    },
  ]
}

export function createDefaultBookmarks(now = new Date()): MediaItem[] {
  const ts = now.toISOString()
  return [
    {
      id: 'seed-bookmark-pg',
      category: 'bookmark',
      title: 'Paul Graham — How to Do Great Work',
      subtitle: 'paulgraham.com · Essay',
      url: 'https://paulgraham.com/greatwork.html',
      thumbnailUrl: '',
      tier: 'amber',
      benefitLevel: 'beneficial',
      status: 'queued',
      progressCurrent: 0,
      progressTotal: 0,
      notes: 'Long-form essay opened directly inside Sanctuary reader.',
      metadata: {},
      createdAt: ts,
      updatedAt: ts,
    },
  ]
}

export function createDefaultMediaItems(now = new Date()): MediaItem[] {
  const ts = now.toISOString()
  return [
    {
      id: 'seed-yt-channel-1',
      category: 'yt_channel',
      title: 'Veritasium',
      subtitle: '@veritasium · Science & Physics',
      url: 'https://www.youtube.com/@veritasium',
      thumbnailUrl: '',
      tier: 'amber',
      benefitLevel: 'beneficial',
      status: 'queued',
      progressCurrent: 0,
      progressTotal: 0,
      notes: 'High-benefit essays — 0.5x budget drain.',
      metadata: { channelId: 'UCHnyfMqiRRG1u-2MsSQLbXA' },
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'seed-yt-channel-2',
      category: 'yt_channel',
      title: 'Kurzgesagt – In a Nutshell',
      subtitle: '@kurzgesagt · Science & Philosophy',
      url: 'https://www.youtube.com/@kurzgesagt',
      thumbnailUrl: '',
      tier: 'amber',
      benefitLevel: 'beneficial',
      status: 'queued',
      progressCurrent: 0,
      progressTotal: 0,
      notes: 'High-benefit explainers — 0.5x budget drain.',
      metadata: { channelId: 'UCsXVk37bltHxD1rDPwtNM8Q' },
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'seed-yt-channel-3',
      category: 'yt_channel',
      title: 'Marques Brownlee',
      subtitle: '@mkbhd · Tech Reviews',
      url: 'https://www.youtube.com/@mkbhd',
      thumbnailUrl: '',
      tier: 'amber',
      benefitLevel: 'balanced',
      status: 'queued',
      progressCurrent: 0,
      progressTotal: 0,
      notes: 'Balanced tech coverage — 1.0x budget drain.',
      metadata: { channelId: 'UCBJycsmduvYEL83R_U4JriQ' },
      createdAt: ts,
      updatedAt: ts,
    },
    ...createDefaultNewsFeeds(now),
    ...createDefaultShortCreators(now),
    ...createDefaultBookmarks(now),
  ]
}

export function createInitialHubState(now = new Date()): HubState {
  const config = createDefaultConfig(now)
  const ledger = createFreshLedger(config, now)
  const deviceId = getOrCreateDeviceId()
  const platform = detectPlatform()
  const devices: ConnectedDevice[] = [
    {
      id: deviceId,
      name: platform === 'android' ? 'My Android Phone' : 'My Windows PC',
      platform,
      enforcerActive: false,
      lastHeartbeatAt: now.toISOString(),
    },
  ]

  return {
    config,
    ledger,
    ledgerHistory: [],
    mediaItems: createDefaultMediaItems(now),
    enforcementRules: createDefaultEnforcementRules(),
    devices,
  }
}

export function loadLocalState(): HubState {
  try {
    const raw = localStorage.getItem(STORAGE_STATE_KEY)
    if (!raw) return createInitialHubState()
    const parsed = JSON.parse(raw) as HubState
    const hasNews = parsed.mediaItems.some((m) => m.category === 'news_feed')
    const hasBookmarks = parsed.mediaItems.some((m) => m.category === 'bookmark')
    const hasShortCreators = parsed.mediaItems.some((m) => m.category === 'short_creator')
    const now = new Date()
    const extraItems: MediaItem[] = [
      ...(hasNews ? [] : createDefaultNewsFeeds(now)),
      ...(hasShortCreators ? [] : createDefaultShortCreators(now)),
      ...(hasBookmarks ? [] : createDefaultBookmarks(now)),
    ]
    // Ensure seeded channels carry sensible benefitLevel defaults & drop untouched sample book
    const migratedMedia = [
      ...parsed.mediaItems
        .filter(
          (m) =>
            !(
              m.id === 'seed-book-1' &&
              m.progressCurrent === 42 &&
              m.subtitle.includes('(Sample')
            ),
        )
        .map((m) => {
        if (m.benefitLevel) return m
        if (m.category === 'book') return { ...m, benefitLevel: 'free' as const }
        if (m.category === 'yt_channel' && m.title.toLowerCase().includes('veritasium')) {
          return { ...m, benefitLevel: 'beneficial' as const }
        }
        return { ...m, benefitLevel: m.tier === 'red' ? ('entertainment' as const) : m.tier === 'green' ? ('free' as const) : ('balanced' as const) }
      }),
      ...extraItems,
    ]
    return reconcileDayRollover({ ...parsed, mediaItems: migratedMedia }, now)
  } catch {
    return createInitialHubState()
  }
}

export function saveLocalState(state: HubState): void {
  try {
    localStorage.setItem(STORAGE_STATE_KEY, JSON.stringify(state))
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function loadSyncSettings(): SyncSettings {
  const defaultName = detectPlatform() === 'android' ? 'My Android Phone' : 'My Windows PC'
  const env = getEnvSupabaseCredentials()
  try {
    const raw = localStorage.getItem(STORAGE_SYNC_KEY)
    if (!raw) {
      return {
        supabaseUrl: env.url,
        supabaseAnonKey: env.anonKey,
        ownerKey: 'personal-hub',
        deviceName: defaultName,
      }
    }
    const parsed = JSON.parse(raw) as Partial<SyncSettings>
    return {
      supabaseUrl: (parsed.supabaseUrl ?? '').trim() || env.url,
      supabaseAnonKey: (parsed.supabaseAnonKey ?? '').trim() || env.anonKey,
      ownerKey: parsed.ownerKey || 'personal-hub',
      deviceName: parsed.deviceName || defaultName,
    }
  } catch {
    return {
      supabaseUrl: env.url,
      supabaseAnonKey: env.anonKey,
      ownerKey: 'personal-hub',
      deviceName: defaultName,
    }
  }
}

export function saveSyncSettings(settings: SyncSettings): void {
  localStorage.setItem(STORAGE_SYNC_KEY, JSON.stringify(settings))
}

export function reconcileDayRollover(state: HubState, now = new Date()): HubState {
  const config = flushReadyPendingChanges(state.config, now)
  const expectedDate = getLogicalLedgerDate(now, config.resetHour)
  if (state.ledger.ledgerDate === expectedDate) {
    return config === state.config ? state : { ...state, config }
  }

  const archived = [
    state.ledger,
    ...state.ledgerHistory.filter((l) => l.ledgerDate !== state.ledger.ledgerDate),
  ].slice(0, 30)

  return {
    ...state,
    config,
    ledger: createFreshLedger(config, now),
    ledgerHistory: archived,
  }
}

/**
 * Supabase Realtime Sync Engine strictly using `entertainment_*` tables
 * scoped by authenticated `user_id` (enforced by Supabase RLS: auth.uid() = user_id).
 */
export class SupabaseSyncEngine {
  private client: SupabaseClient | null = null
  private channel: RealtimeChannel | null = null
  private userId: string | null = null

  connect(
    client: SupabaseClient | null,
    userId: string | null,
    onRemoteUpdate: (patch: Partial<HubState>) => void,
    onStatus: (status: 'connected' | 'error' | 'offline', detail?: string) => void,
  ): void {
    this.disconnect()

    if (!client) {
      onStatus('offline', 'Local Demo Mode')
      return
    }

    if (!userId) {
      onStatus('offline', 'Sign in with Google to sync')
      return
    }

    this.client = client
    this.userId = userId

    void this.pullAll(onRemoteUpdate)
      .then(() => {
        onStatus('connected', 'Realtime PC ↔ Phone Sync Active')
      })
      .catch((err) => {
        onStatus('error', err instanceof Error ? err.message : 'Supabase sync error')
      })

    this.channel = client
      .channel(`entertainment-sync-${userId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'entertainment_ledgers', filter: `user_id=eq.${userId}` },
        () => void this.pullAll(onRemoteUpdate),
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'entertainment_budgets', filter: `user_id=eq.${userId}` },
        () => void this.pullAll(onRemoteUpdate),
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'entertainment_items', filter: `user_id=eq.${userId}` },
        () => void this.pullAll(onRemoteUpdate),
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'entertainment_enforcement_rules', filter: `user_id=eq.${userId}` },
        () => void this.pullAll(onRemoteUpdate),
      )
      .subscribe()
  }

  disconnect(): void {
    if (this.channel && this.client) {
      void this.client.removeChannel(this.channel)
    }
    this.channel = null
    this.client = null
    this.userId = null
  }

  async pullAll(onRemoteUpdate: (patch: Partial<HubState>) => void): Promise<void> {
    if (!this.client || !this.userId) return
    const uid = this.userId

    const [cfgRes, ledgerRes, mediaRes, rulesRes, devRes] = await Promise.all([
      this.client.from('entertainment_budgets').select('*').eq('user_id', uid).maybeSingle(),
      this.client
        .from('entertainment_ledgers')
        .select('*')
        .eq('user_id', uid)
        .order('ledger_date', { ascending: false })
        .limit(14),
      this.client
        .from('entertainment_items')
        .select('*')
        .eq('user_id', uid)
        .order('updated_at', { ascending: false }),
      this.client.from('entertainment_enforcement_rules').select('*').eq('user_id', uid),
      this.client.from('entertainment_devices').select('*').eq('user_id', uid),
    ])

    if (cfgRes.error) throw cfgRes.error

    const patch: Partial<HubState> = {}

    if (cfgRes.data) {
      const row = cfgRes.data
      patch.config = {
        ownerKey: uid,
        startDate: row.start_date,
        resetHour: row.reset_hour,
        baseDailyMinutes: row.base_daily_minutes,
        redSubcapMinutes: row.red_subcap_minutes,
        tierMultipliers: row.tier_multipliers,
        taperEnabled: true,
        taperSchedule: row.taper_schedule,
        strictMode: row.strict_mode,
        calmGrayscale: row.calm_grayscale,
        hideShorts: row.hide_shorts ?? true,
        pendingChanges: row.pending_changes ?? [],
        updatedAt: row.updated_at,
      }
    }

    if (ledgerRes.data && ledgerRes.data.length > 0) {
      const mapped: DailyLedger[] = ledgerRes.data.map((r) => ({
        ledgerDate: r.ledger_date,
        startingCreditsSec: r.starting_credits_sec,
        redRawSec: r.red_raw_sec,
        amberRawSec: r.amber_raw_sec,
        greenRawSec: r.green_raw_sec,
        weightedSpentSec: r.weighted_spent_sec,
        remainingCreditsSec: r.remaining_credits_sec,
        isLocked: r.is_locked,
        updatedAt: r.updated_at,
      }))
      patch.ledger = mapped[0]
      patch.ledgerHistory = mapped.slice(1)
    }

    if (mediaRes.data && mediaRes.data.length > 0) {
      patch.mediaItems = mediaRes.data.map((r) => ({
        id: r.id,
        category: r.category,
        title: r.title,
        subtitle: r.subtitle ?? '',
        url: r.url ?? '',
        thumbnailUrl: r.thumbnail_url ?? '',
        tier: r.tier,
        status: r.status,
        progressCurrent: r.progress_current ?? 0,
        progressTotal: r.progress_total ?? 0,
        notes: r.notes ?? '',
        metadata: r.metadata ?? {},
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }))
    }

    if (rulesRes.data && rulesRes.data.length > 0) {
      patch.enforcementRules = rulesRes.data.map((r) => ({
        id: r.id,
        platform: r.platform,
        matchType: r.match_type,
        identifier: r.identifier,
        label: r.label,
        mode: r.mode,
        tier: r.tier,
        enabled: r.enabled,
      }))
    }

    if (devRes.data) {
      patch.devices = devRes.data.map((r) => ({
        id: r.id,
        name: r.name,
        platform: r.platform,
        enforcerActive: r.enforcer_active,
        lastHeartbeatAt: r.last_heartbeat_at,
      }))
    }

    if (Object.keys(patch).length > 0) {
      onRemoteUpdate(patch)
    }
  }

  async pushLedger(ledger: DailyLedger): Promise<void> {
    if (!this.client || !this.userId) return
    await this.client.from('entertainment_ledgers').upsert(
      {
        user_id: this.userId,
        ledger_date: ledger.ledgerDate,
        starting_credits_sec: ledger.startingCreditsSec,
        red_raw_sec: ledger.redRawSec,
        amber_raw_sec: ledger.amberRawSec,
        green_raw_sec: ledger.greenRawSec,
        weighted_spent_sec: ledger.weightedSpentSec,
        remaining_credits_sec: ledger.remainingCreditsSec,
        is_locked: ledger.isLocked,
        updated_at: ledger.updatedAt,
      },
      { onConflict: 'user_id,ledger_date' },
    )
  }

  async pushConfig(config: BudgetConfig): Promise<void> {
    if (!this.client || !this.userId) return
    await this.client.from('entertainment_budgets').upsert(
      {
        user_id: this.userId,
        start_date: config.startDate,
        reset_hour: config.resetHour,
        base_daily_minutes: config.baseDailyMinutes,
        red_subcap_minutes: config.redSubcapMinutes,
        tier_multipliers: config.tierMultipliers,
        taper_schedule: config.taperSchedule,
        strict_mode: config.strictMode,
        calm_grayscale: config.calmGrayscale,
        hide_shorts: config.hideShorts,
        pending_changes: config.pendingChanges,
        updated_at: config.updatedAt,
      },
      { onConflict: 'user_id' },
    )
  }

  async pushMediaItem(item: MediaItem): Promise<void> {
    if (!this.client || !this.userId) return
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(item.id)) return
    const { error } = await this.client.from('entertainment_items').upsert(
      {
        id: item.id,
        user_id: this.userId,
        category: item.category,
        title: item.title,
        subtitle: item.subtitle,
        url: item.url,
        thumbnail_url: item.thumbnailUrl,
        tier: item.tier,
        status: item.status,
        progress_current: item.progressCurrent,
        progress_total: item.progressTotal,
        notes: item.notes,
        metadata: item.metadata,
        created_at: item.createdAt,
        updated_at: item.updatedAt,
      },
      { onConflict: 'id' },
    )
    if (error) console.warn('Supabase pushMediaItem error:', error.message)
  }

  async pushMediaItemsBulk(items: MediaItem[]): Promise<void> {
    if (!this.client || !this.userId || items.length === 0) return
    const uid = this.userId
    // entertainment_items.id is a Postgres uuid column; skip non-UUID seed-* items so the batch never rejects
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    const validItems = items.filter((item) => uuidRe.test(item.id))
    if (validItems.length === 0) return
    const rows = validItems.map((item) => ({
      id: item.id,
      user_id: uid,
      category: item.category,
      title: item.title,
      subtitle: item.subtitle,
      url: item.url,
      thumbnail_url: item.thumbnailUrl,
      tier: item.tier,
      status: item.status,
      progress_current: item.progressCurrent,
      progress_total: item.progressTotal,
      notes: item.notes,
      metadata: item.metadata,
      created_at: item.createdAt,
      updated_at: item.updatedAt,
    }))
    const { error } = await this.client.from('entertainment_items').upsert(rows, { onConflict: 'id' })
    if (error) console.warn('Supabase pushMediaItemsBulk error:', error.message)
  }

  async deleteMediaItem(id: string): Promise<void> {
    if (!this.client || !this.userId) return
    await this.client
      .from('entertainment_items')
      .delete()
      .eq('id', id)
      .eq('user_id', this.userId)
  }

  async pushDeviceHeartbeat(deviceName: string): Promise<void> {
    if (!this.client || !this.userId) return
    await this.client.from('entertainment_devices').upsert(
      {
        id: getOrCreateDeviceId(),
        user_id: this.userId,
        name: deviceName,
        platform: detectPlatform(),
        enforcer_active: false,
        last_heartbeat_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,id' },
    )
  }
}
