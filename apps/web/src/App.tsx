import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import type { User } from '@supabase/supabase-js'
import type {
  ActiveSession,
  BenefitLevel,
  DopamineTier,
  EnforcementRule,
  HubState,
  MediaItem,
  PendingRuleChange,
  SyncSettings,
} from './types'
import {
  applyUsageTick,
  BENEFIT_PRESETS,
  createFreshLedger,
  isTierBlocked,
  requestBudgetRuleChange,
} from './lib/budgetEngine'
import {
  loadLocalState,
  loadSyncSettings,
  reconcileDayRollover,
  saveLocalState,
  saveSyncSettings,
  SupabaseSyncEngine,
} from './lib/syncStore'
import {
  getSupabaseClient,
  signInWithGoogle,
  signOut,
} from './lib/supabaseClient'
import { syncLauncherSummary } from './lib/launcherSummary'
import {
  buildNewsFeedsFromTopics,
  type GoogleCurationBundle,
} from './lib/googleYouTubeSync'
import {
  AmbientSanctuaryCanvas,
  type AmbientMood,
} from './components/AmbientSanctuaryCanvas'
import type { ThemeAtmosphere } from './components/TopBankHud'
import { SidebarShell, type NavTabId } from './components/SidebarShell'
import { GoogleConnectModal } from './components/GoogleConnectModal'
import { YouTubeShelf } from './components/YouTubeShelf'
import { BooksShelf } from './components/BooksShelf'
import { TikTokQuarantineShelf } from './components/TikTokQuarantineShelf'
import { NewsShelf } from './components/NewsShelf'
import { OtherMediaShelf, type ExtensionBridgeSnapshot } from './components/OtherMediaShelf'
import { BudgetAndRulesView } from './components/BudgetAndRulesView'

const TAB_ROUTES: Record<NavTabId, string> = {
  youtube: '/',
  tiktok: '/tiktok',
  news: '/news',
  bookmarks: '/bookmarks',
  other: '/other',
  budget: '/budget',
}

const ATMOSPHERE_STORAGE_KEY = 'sanctuary_atmosphere_v1'
const FOCUS_TOPICS_STORAGE_KEY = 'sanctuary_focus_topics_v1'
const GOOGLE_EMAIL_STORAGE_KEY = 'sanctuary_google_email_v1'

const DEFAULT_FOCUS_TOPICS = [
  'AI & Software Engineering',
  'Science & Physics',
  'Finance & Economics',
]

function loadFocusTopics(): string[] {
  try {
    const raw = localStorage.getItem(FOCUS_TOPICS_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed) && parsed.length > 0) return parsed.map(String)
    }
  } catch {
    // ignore
  }
  return DEFAULT_FOCUS_TOPICS
}

function loadAtmosphere(): ThemeAtmosphere {
  try {
    const val = localStorage.getItem(ATMOSPHERE_STORAGE_KEY)
    if (val === 'dusk' || val === 'emerald' || val === 'obsidian') return val
  } catch {
    // ignore storage errors
  }
  return 'obsidian'
}

function detectEmbeddedMode(): boolean {
  try {
    const searchParams = new URLSearchParams(window.location.search)
    if (searchParams.get('embedded') === '1') return true
    const hashQuery = window.location.hash.split('?')[1] ?? ''
    if (new URLSearchParams(hashQuery).get('embedded') === '1') return true
    return window.parent !== window
  } catch {
    return true
  }
}

export default function App() {
  const location = useLocation()
  const navigate = useNavigate()

  const activeTab: NavTabId = useMemo(() => {
    switch (location.pathname) {
      case '/tiktok':
        return 'tiktok'
      case '/news':
        return 'news'
      case '/bookmarks':
      case '/books':
        return 'bookmarks'
      case '/other':
        return 'other'
      case '/budget':
        return 'budget'
      default:
        return 'youtube'
    }
  }, [location.pathname])

  const isEmbedded = useMemo(() => detectEmbeddedMode(), [])

  const [state, setState] = useState<HubState>(() => loadLocalState())
  const [activeSession, setActiveSession] = useState<ActiveSession | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [atmosphere, setAtmosphere] = useState<ThemeAtmosphere>(() => loadAtmosphere())

  const [syncSettings, setSyncSettings] = useState<SyncSettings>(() => loadSyncSettings())
  const [authUser, setAuthUser] = useState<User | null>(null)
  const [supabaseProviderToken, setSupabaseProviderToken] = useState<string | null>(null)
  const [googleConnectedEmail, setGoogleConnectedEmail] = useState<string | null>(() => {
    try {
      return localStorage.getItem(GOOGLE_EMAIL_STORAGE_KEY)
    } catch {
      return null
    }
  })
  const [userFocusTopics, setUserFocusTopics] = useState<string[]>(() => loadFocusTopics())
  const [googleModalOpen, setGoogleModalOpen] = useState(false)
  const [syncStatus, setSyncStatus] = useState<'connected' | 'error' | 'offline'>('offline')
  const [syncMessage, setSyncMessage] = useState<string>('Local Demo Mode')
  const [extensionBridge, setExtensionBridge] = useState<ExtensionBridgeSnapshot>({
    connected: false,
    activeTab: null,
    recentTabs: [],
  })

  const stateRef = useRef(state)
  stateRef.current = state

  const syncEngineRef = useRef<SupabaseSyncEngine | null>(null)
  const broadcastRef = useRef<BroadcastChannel | null>(null)
  const lastSummaryPushRef = useRef<number>(0)

  const supabaseClient = useMemo(
    () => getSupabaseClient(syncSettings.supabaseUrl, syncSettings.supabaseAnonKey),
    [syncSettings.supabaseUrl, syncSettings.supabaseAnonKey],
  )
  const supabaseConfigured = Boolean(supabaseClient)

  const handleExitToSanctuaryOS = useCallback(() => {
    window.parent.postMessage({ type: 'SANCTUARY_EXIT_APP', appId: 'entertainment' }, '*')
  }, [])

  const handleChangeAtmosphere = useCallback((mood: ThemeAtmosphere) => {
    setAtmosphere(mood)
    try {
      localStorage.setItem(ATMOSPHERE_STORAGE_KEY, mood)
    } catch {
      // ignore storage errors
    }
  }, [])

  const canvasMood: AmbientMood = state.ledger.isLocked
    ? 'locked'
    : activeSession?.tier === 'red' || activeTab === 'tiktok'
      ? 'crimson'
      : activeSession?.tier === 'green' || activeTab === 'bookmarks'
        ? 'emerald'
        : atmosphere

  const showToast = useCallback((msg: string) => {
    setToast(msg)
  }, [])

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), 4000)
    return () => clearTimeout(timer)
  }, [toast])

  // Subscribe to Supabase Auth (Google OAuth + capture provider_token for YouTube API)
  useEffect(() => {
    if (!supabaseClient) {
      setAuthUser(null)
      setSupabaseProviderToken(null)
      return
    }
    let mounted = true
    void supabaseClient.auth.getSession().then(({ data }) => {
      if (!mounted) return
      setAuthUser(data.session?.user ?? null)
      if (data.session?.provider_token) {
        setSupabaseProviderToken(data.session.provider_token)
      }
    })
    const { data: listener } = supabaseClient.auth.onAuthStateChange((_event, session) => {
      if (!mounted) return
      setAuthUser(session?.user ?? null)
      setSupabaseProviderToken(session?.provider_token ?? null)
    })
    return () => {
      mounted = false
      listener.subscription.unsubscribe()
    }
  }, [supabaseClient])

  const handleApplyGoogleCuration = useCallback(
    (bundle: GoogleCurationBundle) => {
      if (bundle.email) {
        setGoogleConnectedEmail(bundle.email)
        try {
          localStorage.setItem(GOOGLE_EMAIL_STORAGE_KEY, bundle.email)
        } catch {
          // ignore
        }
      }
      setUserFocusTopics(bundle.topics)
      try {
        localStorage.setItem(FOCUS_TOPICS_STORAGE_KEY, JSON.stringify(bundle.topics))
      } catch {
        // ignore
      }
      setState((prev) => {
        // Preserve user's books, bookmarks, watchlist, games, and saved TikToks;
        // replace YouTube channels, short creators, and news feeds with curated Google/YouTube feeds.
        const kept = prev.mediaItems.filter(
          (m) =>
            m.category !== 'yt_channel' &&
            m.category !== 'short_creator' &&
            m.category !== 'news_feed',
        )
        return {
          ...prev,
          mediaItems: [
            ...bundle.channels,
            ...bundle.shortCreators,
            ...bundle.newsFeeds,
            ...kept,
          ],
        }
      })
      showToast(
        `Synced ${bundle.channels.length} YouTube channels & ${bundle.newsFeeds.length} live Google News topics!`,
      )
    },
    [showToast],
  )

  const handleUpdateFocusTopics = useCallback(
    (topics: string[], rebuildNewsFeeds: boolean) => {
      setUserFocusTopics(topics)
      try {
        localStorage.setItem(FOCUS_TOPICS_STORAGE_KEY, JSON.stringify(topics))
      } catch {
        // ignore
      }
      if (rebuildNewsFeeds && topics.length > 0) {
        const nextFeeds = buildNewsFeedsFromTopics(topics)
        setState((prev) => ({
          ...prev,
          mediaItems: [
            ...prev.mediaItems.filter((m) => m.category !== 'news_feed'),
            ...nextFeeds,
          ],
        }))
        showToast(`Curated ${nextFeeds.length} live Google News feeds from your topics!`)
      }
    },
    [showToast],
  )

  const handleGoogleSignIn = useCallback(async () => {
    if (!supabaseClient) {
      showToast('Add VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY to enable Google OAuth.')
      return
    }
    try {
      await signInWithGoogle(supabaseClient)
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Google sign-in failed')
    }
  }, [supabaseClient, showToast])

  const handleSignOut = useCallback(async () => {
    if (!supabaseClient) return
    try {
      await signOut(supabaseClient)
      setAuthUser(null)
      showToast('Signed out — switched to Local Demo Mode.')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Sign-out failed')
    }
  }, [supabaseClient, showToast])

  // Persist local state & broadcast across browser tabs
  useEffect(() => {
    saveLocalState(state)
    broadcastRef.current?.postMessage({ type: 'state-update', state })
  }, [state])

  // Live Launcher Summary Hook (mirrors to localStorage + upserts os_app_summaries)
  useEffect(() => {
    const now = Date.now()
    const shouldPushRemote = now - lastSummaryPushRef.current >= 10_000 || !activeSession
    void syncLauncherSummary({
      config: state.config,
      ledger: state.ledger,
      activeSession,
      supabaseClient: shouldPushRemote ? supabaseClient : null,
      userId: shouldPushRemote ? (authUser?.id ?? null) : null,
    })
    if (shouldPushRemote) {
      lastSummaryPushRef.current = now
    }
  }, [
    state.config,
    state.ledger.remainingCreditsSec,
    state.ledger.isLocked,
    state.ledger.startingCreditsSec,
    activeSession,
    supabaseClient,
    authUser,
  ])

  // Multi-tab live sync on same device
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return
    const channel = new BroadcastChannel('sanctuary-hub-sync')
    broadcastRef.current = channel
    channel.onmessage = (ev) => {
      if (ev.data?.type === 'state-update' && ev.data.state) {
        setState((prev) => {
          const incoming = ev.data.state as HubState
          if (incoming.ledger.updatedAt > prev.ledger.updatedAt) {
            return incoming
          }
          return prev
        })
      }
    }
    return () => {
      channel.close()
      broadcastRef.current = null
    }
  }, [])

  // Supabase Realtime PC <-> Android Sync (strictly entertainment_* tables)
  useEffect(() => {
    const engine = new SupabaseSyncEngine()
    syncEngineRef.current = engine
    engine.connect(
      supabaseClient,
      authUser?.id ?? null,
      (patch) => {
        setState((prev) => ({ ...prev, ...patch }))
      },
      (status, detail) => {
        setSyncStatus(status)
        setSyncMessage(detail ?? status)
      },
    )
    if (supabaseClient && authUser?.id) {
      void engine.pushDeviceHeartbeat(syncSettings.deviceName)
    }
    return () => {
      engine.disconnect()
    }
  }, [supabaseClient, authUser, syncSettings.deviceName])

  // Periodic day rollover & 24h cooldown flush check
  useEffect(() => {
    const id = setInterval(() => {
      setState((prev) => reconcileDayRollover(prev, new Date()))
    }, 30_000)
    return () => clearInterval(id)
  }, [])

  // Chrome AI Guard Extension Vault Sync Bridge (drains real timer ticks from Chrome)
  useEffect(() => {
    let cancelled = false
    const syncExt = async () => {
      try {
        const curr = stateRef.current
        const res = await fetch('/api/extension-vault-sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            remainingCreditsSec: curr.ledger.remainingCreditsSec,
            isLocked: curr.ledger.isLocked,
            redBlocked: isTierBlocked(curr.ledger, curr.config, 'red').blocked,
            amberBlocked: isTierBlocked(curr.ledger, curr.config, 'amber').blocked,
          }),
        })
        if (!res.ok || cancelled) return
        const data = (await res.json()) as {
          ticks?: { tier: DopamineTier; multiplier: number; seconds: number }[]
          activeTab?: ExtensionBridgeSnapshot['activeTab']
          recentTabs?: ExtensionBridgeSnapshot['recentTabs']
          extensionConnected?: boolean
        }
        setExtensionBridge({
          connected: Boolean(data.extensionConnected),
          activeTab: data.activeTab ?? null,
          recentTabs: Array.isArray(data.recentTabs) ? data.recentTabs : [],
        })
        if (Array.isArray(data.ticks) && data.ticks.length > 0) {
          setState((prev) => {
            let nextLedger = prev.ledger
            const now = new Date()
            for (const tick of data.ticks!) {
              if (tick.seconds > 0 && tick.multiplier > 0) {
                nextLedger = applyUsageTick(
                  nextLedger,
                  prev.config,
                  tick.tier,
                  tick.seconds,
                  now,
                  tick.multiplier,
                )
              }
            }
            return { ...prev, ledger: nextLedger }
          })
        }
      } catch {
        // Standalone / offline mode gracefully ignores bridge
      }
    }
    void syncExt()
    const id = setInterval(() => void syncExt(), 3000)
    return () => {
      cancelled = true
      clearInterval(id)
    }
  }, [])

  // Active Session 1-second benefit-weighted timer engine
  useEffect(() => {
    if (!activeSession || activeSession.paused) return

    let ticksSincePush = 0
    const interval = setInterval(() => {
      if (
        activeSession.sourceType === 'hub_yt' &&
        document.visibilityState !== 'visible'
      ) {
        return
      }

      setActiveSession((curr) =>
        curr ? { ...curr, elapsedRawSec: curr.elapsedRawSec + 1 } : null,
      )

      setState((prev) => {
        const nextLedger = applyUsageTick(
          prev.ledger,
          prev.config,
          activeSession.tier,
          1,
          new Date(),
          activeSession.customMultiplier,
        )
        const gate = isTierBlocked(nextLedger, prev.config, activeSession.tier)
        if (gate.blocked) {
          setActiveSession(null)
          showToast(gate.reason ?? 'Budget reached — switched to locked state.')
        }

        ticksSincePush += 1
        if (ticksSincePush >= 15 || gate.blocked) {
          ticksSincePush = 0
          void syncEngineRef.current?.pushLedger(nextLedger)
        }

        return { ...prev, ledger: nextLedger }
      })
    }, 1000)

    return () => clearInterval(interval)
  }, [activeSession, showToast])

  // Handlers
  const handleStartSession = useCallback(
    (
      sourceType: ActiveSession['sourceType'],
      tier: DopamineTier,
      itemTitle: string,
      itemId?: string,
      startPaused = false,
      benefitLevel?: BenefitLevel,
      customMultiplier?: number,
    ) => {
      const gate = isTierBlocked(state.ledger, state.config, tier)
      if (gate.blocked) {
        showToast(gate.reason ?? 'This tier is currently locked.')
        return
      }
      setActiveSession({
        id: crypto.randomUUID(),
        sourceType,
        itemId,
        itemTitle,
        tier,
        benefitLevel,
        customMultiplier,
        startedAt: new Date().toISOString(),
        elapsedRawSec: 0,
        paused: startPaused,
      })
    },
    [state.ledger, state.config, showToast],
  )

  const handleUpdateSessionBenefit = useCallback(
    (
      benefitLevel: BenefitLevel,
      meta?: {
        itemTitle?: string
        customMultiplier?: number
        tierOverride?: DopamineTier
        silent?: boolean
      },
    ) => {
      const preset = BENEFIT_PRESETS[benefitLevel]
      const nextMult = meta?.customMultiplier ?? preset.multiplier
      const nextTier = meta?.tierOverride ?? preset.tier
      setActiveSession((curr) =>
        curr
          ? {
              ...curr,
              benefitLevel,
              tier: nextTier,
              customMultiplier: nextMult,
              ...(meta?.itemTitle ? { itemTitle: meta.itemTitle } : {}),
            }
          : null,
      )
      if (!meta?.silent) {
        showToast(
          meta?.itemTitle
            ? `Timer adjusted (${nextMult}x) · ${meta.itemTitle.slice(0, 36)}`
            : `Rate updated to ${nextMult}x (${preset.label})`,
        )
      }
    },
    [showToast],
  )

  const handleSetSessionPaused = useCallback((paused: boolean) => {
    setActiveSession((curr) => (curr ? { ...curr, paused } : null))
  }, [])

  const handleStopSession = useCallback(() => {
    setActiveSession(null)
    void syncEngineRef.current?.pushLedger(state.ledger)
  }, [state.ledger])

  const handleAddMediaItem = useCallback(
    (item: Omit<MediaItem, 'id' | 'createdAt' | 'updatedAt'>) => {
      const now = new Date().toISOString()
      const created: MediaItem = {
        ...item,
        id: crypto.randomUUID(),
        createdAt: now,
        updatedAt: now,
      }
      setState((prev) => ({
        ...prev,
        mediaItems: [created, ...prev.mediaItems],
      }))
      void syncEngineRef.current?.pushMediaItem(created)
    },
    [],
  )

  const handleUpdateMediaItem = useCallback((id: string, patch: Partial<MediaItem>) => {
    const now = new Date().toISOString()
    setState((prev) => {
      const nextItems = prev.mediaItems.map((m) => {
        if (m.id !== id) return m
        const updated = { ...m, ...patch, updatedAt: now }
        void syncEngineRef.current?.pushMediaItem(updated)
        return updated
      })
      return { ...prev, mediaItems: nextItems }
    })
  }, [])

  const handleDeleteMediaItem = useCallback((id: string) => {
    setState((prev) => ({
      ...prev,
      mediaItems: prev.mediaItems.filter((m) => m.id !== id),
    }))
    void syncEngineRef.current?.deleteMediaItem(id)
  }, [])

  const handleRequestRuleChange = useCallback(
    (field: PendingRuleChange['field'], newValue: number | boolean, label: string) => {
      setState((prev) => {
        const { updatedConfig, status } = requestBudgetRuleChange(
          prev.config,
          field,
          newValue,
          label,
        )
        void syncEngineRef.current?.pushConfig(updatedConfig)

        if (status === 'applied_immediately') {
          showToast(`Stricter rule applied immediately: ${label}`)
          let nextLedger = prev.ledger
          if (field === 'baseDailyMinutes' && typeof newValue === 'number') {
            const newStartSec = newValue * 60
            const remaining = Math.max(0, newStartSec - prev.ledger.weightedSpentSec)
            nextLedger = {
              ...prev.ledger,
              startingCreditsSec: newStartSec,
              remainingCreditsSec: remaining,
              isLocked: remaining <= 0,
              updatedAt: new Date().toISOString(),
            }
          }
          return { ...prev, config: updatedConfig, ledger: nextLedger }
        }

        showToast(`24-hour anti-impulse cooldown started: ${label}`)
        return { ...prev, config: updatedConfig }
      })
    },
    [showToast],
  )

  const handleCancelPendingChange = useCallback(
    (id: string) => {
      setState((prev) => {
        const updatedConfig = {
          ...prev.config,
          pendingChanges: prev.config.pendingChanges.filter((c) => c.id !== id),
          updatedAt: new Date().toISOString(),
        }
        void syncEngineRef.current?.pushConfig(updatedConfig)
        return { ...prev, config: updatedConfig }
      })
      showToast('Loosening request cancelled — staying disciplined!')
    },
    [showToast],
  )

  const handleToggleGrayscale = useCallback(() => {
    setState((prev) => ({
      ...prev,
      config: { ...prev.config, calmGrayscale: !prev.config.calmGrayscale },
    }))
  }, [])

  const handleToggleHideShorts = useCallback(() => {
    setState((prev) => ({
      ...prev,
      config: { ...prev.config, hideShorts: !prev.config.hideShorts },
    }))
  }, [])

  const handleAddEnforcementRule = useCallback((rule: Omit<EnforcementRule, 'id'>) => {
    setState((prev) => ({
      ...prev,
      enforcementRules: [{ ...rule, id: crypto.randomUUID() }, ...prev.enforcementRules],
    }))
  }, [])

  const handleToggleEnforcementRule = useCallback((id: string) => {
    setState((prev) => ({
      ...prev,
      enforcementRules: prev.enforcementRules.map((r) =>
        r.id === id ? { ...r, enabled: !r.enabled } : r,
      ),
    }))
  }, [])

  const handleDeleteEnforcementRule = useCallback((id: string) => {
    setState((prev) => ({
      ...prev,
      enforcementRules: prev.enforcementRules.filter((r) => r.id !== id),
    }))
  }, [])

  const handleSaveSyncSettings = useCallback(
    (next: SyncSettings) => {
      saveSyncSettings(next)
      setSyncSettings(next)
      showToast('Sync settings saved — connecting...')
    },
    [showToast],
  )

  const handleSimulateDrain = useCallback(
    (tier: DopamineTier, minutes: number) => {
      setState((prev) => {
        const nextLedger = applyUsageTick(prev.ledger, prev.config, tier, minutes * 60)
        void syncEngineRef.current?.pushLedger(nextLedger)
        return { ...prev, ledger: nextLedger }
      })
      showToast(`Simulated ${minutes}m of ${tier.toUpperCase()} usage`)
    },
    [showToast],
  )

  const handleResetTodayDev = useCallback(() => {
    setActiveSession(null)
    setState((prev) => {
      const fresh = createFreshLedger(prev.config, new Date())
      void syncEngineRef.current?.pushLedger(fresh)
      return { ...prev, ledger: fresh }
    })
    showToast('Today’s sandbox budget reset.')
  }, [showToast])

  const goTab = useCallback(
    (tab: NavTabId) => {
      navigate(TAB_ROUTES[tab])
    },
    [navigate],
  )

  return (
    <div className="relative min-h-screen overflow-x-clip bg-[#07080a] text-[#edece8]">
      <div
        aria-hidden="true"
        className="architectural-grid pointer-events-none fixed inset-0 z-0"
      />
      <AmbientSanctuaryCanvas mood={canvasMood} />

      <SidebarShell
        config={state.config}
        ledger={state.ledger}
        activeTab={activeTab}
        activeSession={activeSession}
        syncStatus={syncStatus}
        atmosphere={atmosphere}
        isEmbedded={isEmbedded}
        supabaseConfigured={supabaseConfigured}
        userEmail={authUser?.email ?? null}
        googleConnectedEmail={googleConnectedEmail}
        onOpenGoogleConnect={() => setGoogleModalOpen(true)}
        onNavigateTab={goTab}
        onExitToSanctuaryOS={handleExitToSanctuaryOS}
        onGoogleSignIn={() => void handleGoogleSignIn()}
        onSignOut={() => void handleSignOut()}
        onChangeAtmosphere={handleChangeAtmosphere}
        onToggleGrayscale={handleToggleGrayscale}
        onTogglePauseSession={() =>
          setActiveSession((curr) => (curr ? { ...curr, paused: !curr.paused } : null))
        }
        onStopSession={handleStopSession}
      >
        <AnimatePresence mode="wait">
          <motion.div
            key={location.pathname}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
          >
            <Routes location={location}>
              <Route
                path="/"
                element={
                  <YouTubeShelf
                    config={state.config}
                    ledger={state.ledger}
                    items={state.mediaItems}
                    activeSession={activeSession}
                    userFocusTopics={userFocusTopics}
                    googleConnectedEmail={googleConnectedEmail}
                    onOpenGoogleConnect={() => setGoogleModalOpen(true)}
                    onAddItem={handleAddMediaItem}
                    onUpdateItem={handleUpdateMediaItem}
                    onDeleteItem={handleDeleteMediaItem}
                    onStartSession={handleStartSession}
                    onUpdateSessionBenefit={handleUpdateSessionBenefit}
                    onSetSessionPaused={handleSetSessionPaused}
                    onStopSession={handleStopSession}
                    onJumpToBooks={() => goTab('bookmarks')}
                  />
                }
              />
              <Route
                path="/tiktok"
                element={
                  <TikTokQuarantineShelf
                    config={state.config}
                    ledger={state.ledger}
                    items={state.mediaItems}
                    activeSession={activeSession}
                    onAddItem={handleAddMediaItem}
                    onUpdateItem={handleUpdateMediaItem}
                    onDeleteItem={handleDeleteMediaItem}
                    onStartSession={handleStartSession}
                    onUpdateSessionBenefit={handleUpdateSessionBenefit}
                    onStopSession={handleStopSession}
                    onJumpToBooks={() => goTab('bookmarks')}
                  />
                }
              />
              <Route
                path="/news"
                element={
                  <NewsShelf
                    config={state.config}
                    ledger={state.ledger}
                    items={state.mediaItems}
                    userFocusTopics={userFocusTopics}
                    onOpenGoogleConnect={() => setGoogleModalOpen(true)}
                    onAddItem={handleAddMediaItem}
                    onUpdateItem={handleUpdateMediaItem}
                    onDeleteItem={handleDeleteMediaItem}
                    onStartSession={handleStartSession}
                    onUpdateSessionBenefit={handleUpdateSessionBenefit}
                    onStopSession={handleStopSession}
                    onJumpToBooks={() => goTab('bookmarks')}
                  />
                }
              />
              <Route
                path="/bookmarks"
                element={
                  <BooksShelf
                    items={state.mediaItems}
                    activeSession={activeSession}
                    calmGrayscale={state.config.calmGrayscale}
                    onAddItem={handleAddMediaItem}
                    onUpdateItem={handleUpdateMediaItem}
                    onDeleteItem={handleDeleteMediaItem}
                    onStartSession={handleStartSession}
                    onSetSessionPaused={handleSetSessionPaused}
                    onStopSession={handleStopSession}
                  />
                }
              />
              <Route
                path="/books"
                element={<Navigate to="/bookmarks" replace />}
              />
              <Route
                path="/other"
                element={
                  <OtherMediaShelf
                    config={state.config}
                    ledger={state.ledger}
                    items={state.mediaItems}
                    extensionBridge={extensionBridge}
                    onAddItem={handleAddMediaItem}
                    onUpdateItem={handleUpdateMediaItem}
                    onDeleteItem={handleDeleteMediaItem}
                    onStartSession={handleStartSession}
                    onUpdateSessionBenefit={handleUpdateSessionBenefit}
                    onStopSession={handleStopSession}
                  />
                }
              />
              <Route
                path="/budget"
                element={
                  <BudgetAndRulesView
                    config={state.config}
                    ledger={state.ledger}
                    enforcementRules={state.enforcementRules}
                    devices={state.devices}
                    syncSettings={syncSettings}
                    syncStatus={syncStatus}
                    syncMessage={syncMessage}
                    supabaseConfigured={supabaseConfigured}
                    userEmail={authUser?.email ?? null}
                    onGoogleSignIn={() => void handleGoogleSignIn()}
                    onSignOut={() => void handleSignOut()}
                    onRequestRuleChange={handleRequestRuleChange}
                    onCancelPendingChange={handleCancelPendingChange}
                    onToggleHideShorts={handleToggleHideShorts}
                    onAddEnforcementRule={handleAddEnforcementRule}
                    onToggleEnforcementRule={handleToggleEnforcementRule}
                    onDeleteEnforcementRule={handleDeleteEnforcementRule}
                    onSaveSyncSettings={handleSaveSyncSettings}
                    onSimulateDrain={handleSimulateDrain}
                    onResetTodayDev={handleResetTodayDev}
                  />
                }
              />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </motion.div>
        </AnimatePresence>
      </SidebarShell>

      <GoogleConnectModal
        open={googleModalOpen}
        onClose={() => setGoogleModalOpen(false)}
        supabaseConfigured={supabaseConfigured}
        supabaseProviderToken={supabaseProviderToken}
        connectedEmail={googleConnectedEmail}
        focusTopics={userFocusTopics}
        onGoogleSignIn={() => void handleGoogleSignIn()}
        onApplyCuration={handleApplyGoogleCuration}
        onUpdateFocusTopics={handleUpdateFocusTopics}
      />

      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 18, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 360, damping: 30 }}
            className="glass-panel fixed bottom-24 left-1/2 z-50 -translate-x-1/2 rounded-full px-5 py-2.5 text-xs font-medium text-white shadow-2xl lg:bottom-6"
          >
            {toast}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
