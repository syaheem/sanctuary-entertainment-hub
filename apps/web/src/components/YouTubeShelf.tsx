import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Lock,
  Mail,
  Maximize2,
  Monitor,
  Play,
  PlaySquare,
  Plus,
  RefreshCw,
  Smartphone,
  Square,
  Trash2,
  Tv,
  X,
} from 'lucide-react'
import type {
  ActiveSession,
  BenefitLevel,
  BudgetConfig,
  DailyLedger,
  DopamineTier,
  MediaItem,
  YouTubeRssVideo,
} from '../types'
import {
  BENEFIT_PRESETS,
  isTierBlocked,
} from '../lib/budgetEngine'
import { evaluateContentValue, type ContentValueReport } from '../lib/valueEvaluator'
import {
  fetchYouTubeChannelFeed,
  fetchYouTubeVideoInfo,
  parseYouTubeVideoUrl,
} from '../lib/youtube'
import {
  getNativeEmbeddedSiteUrl,
  hideNativeEmbeddedSite,
  isNativeEmbedSupported,
  mountNativeEmbeddedSite,
  resizeNativeEmbeddedSite,
  unmountNativeEmbeddedSite,
} from '../lib/nativeEmbed'

const YOUTUBE_SCROLL_BURN_MULT = 3.0

export interface LiveYouTubeKeepAlive {
  mounted: boolean
  url: string
  benefitLevel: BenefitLevel
  multiplier: number
  title: string
}

interface YouTubeShelfProps {
  config: BudgetConfig
  ledger: DailyLedger
  items: MediaItem[]
  activeSession: ActiveSession | null
  liveYouTubeKeepAlive: LiveYouTubeKeepAlive
  onUpdateLiveYouTubeKeepAlive: (next: LiveYouTubeKeepAlive) => void
  userFocusTopics: string[]
  googleConnectedEmail: string | null
  onOpenGoogleConnect: () => void
  onAddItem: (item: Omit<MediaItem, 'id' | 'createdAt' | 'updatedAt'>) => void
  onUpdateItem: (id: string, patch: Partial<MediaItem>) => void
  onDeleteItem: (id: string) => void
  onStartSession: (
    sourceType: ActiveSession['sourceType'],
    tier: DopamineTier,
    title: string,
    itemId?: string,
    startPaused?: boolean,
    benefitLevel?: BenefitLevel,
    customMultiplier?: number,
  ) => void
  onUpdateSessionBenefit: (
    benefitLevel: BenefitLevel,
    meta?: {
      itemTitle?: string
      customMultiplier?: number
      tierOverride?: DopamineTier
      silent?: boolean
    },
  ) => void
  onSetSessionPaused: (paused: boolean) => void
  onStopSession: () => void
  onJumpToBooks: () => void
}

declare global {
  interface Window {
    YT?: {
      Player: new (
        el: HTMLElement | string,
        opts: {
          host?: string
          videoId: string
          playerVars?: Record<string, string | number>
          events?: {
            onStateChange?: (e: { data: number }) => void
          }
        },
      ) => { destroy: () => void; pauseVideo?: () => void }
      PlayerState: { PLAYING: number; PAUSED: number; ENDED: number; BUFFERING: number }
    }
    onYouTubeIframeAPIReady?: () => void
  }
}

let ytApiPromise: Promise<void> | null = null
function loadYouTubeIframeApi(): Promise<void> {
  if (window.YT?.Player) return Promise.resolve()
  if (ytApiPromise) return ytApiPromise

  ytApiPromise = new Promise((resolve) => {
    const prev = window.onYouTubeIframeAPIReady
    window.onYouTubeIframeAPIReady = () => {
      prev?.()
      resolve()
    }
    const script = document.createElement('script')
    script.src = 'https://www.youtube.com/iframe_api'
    script.async = true
    document.head.appendChild(script)
  })
  return ytApiPromise
}

export function YouTubeShelf({
  config,
  ledger,
  items,
  activeSession,
  liveYouTubeKeepAlive,
  onUpdateLiveYouTubeKeepAlive,
  userFocusTopics,
  googleConnectedEmail,
  onOpenGoogleConnect,
  onAddItem,
  onUpdateItem,
  onDeleteItem,
  onStartSession,
  onUpdateSessionBenefit,
  onSetSessionPaused,
  onStopSession,
  onJumpToBooks,
}: YouTubeShelfProps) {
  const channels = useMemo(() => items.filter((i) => i.category === 'yt_channel'), [items])
  const queuedVideos = useMemo(() => items.filter((i) => i.category === 'yt_video'), [items])

  const [showManageDrawer, setShowManageDrawer] = useState(false)
  const [channelInput, setChannelInput] = useState('')
  const [newChannelBenefit, setNewChannelBenefit] = useState<BenefitLevel>('beneficial')
  const [videoInput, setVideoInput] = useState('')
  const [videoTitleInput, setVideoTitleInput] = useState('')
  const [newVideoBenefit, setNewVideoBenefit] = useState<BenefitLevel>('balanced')

  const [loadingFeed, setLoadingFeed] = useState(false)
  const [lastUpdated, setLastUpdated] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [feedVideos, setFeedVideos] = useState<YouTubeRssVideo[]>([])
  const [videoBenefitOverrides, setVideoBenefitOverrides] = useState<Record<string, BenefitLevel>>({})

  const [benefitFilter, setBenefitFilter] = useState<'all' | 'beneficial' | 'balanced' | 'entertainment' | 'queue'>('all')
  const [channelFilter, setChannelFilter] = useState<string>('all')

  const [playingVideo, setPlayingVideo] = useState<{
    videoId: string
    title: string
    author: string
    benefitLevel: BenefitLevel
    itemId?: string
  } | null>(null)

  const playerMountRef = useRef<HTMLDivElement | null>(null)
  const playerInstanceRef = useRef<{ destroy: () => void } | null>(null)

  // Live actual youtube.com Mini-App mode (runs natively inside Tauri WebView2!)
  const nativeEnv = isNativeEmbedSupported()
  const embedStageRef = useRef<HTMLDivElement | null>(null)
  const popupRef = useRef<Window | null>(null)
  const [stageMode, setStageMode] = useState<'live_app' | 'curated'>('live_app')
  const [liveYouTubeUrl, setLiveYouTubeUrl] = useState<string>(
    () => liveYouTubeKeepAlive.url || 'https://www.youtube.com/',
  )
  const [liveAppWidth, setLiveAppWidth] = useState<'phone' | 'wide'>('wide')
  const [liveBenefit, setLiveBenefit] = useState<BenefitLevel>(() =>
    liveYouTubeKeepAlive.mounted ? liveYouTubeKeepAlive.benefitLevel : 'entertainment',
  )
  const [nativeMounted, setNativeMounted] = useState(false)
  const [popupOpen, setPopupOpen] = useState(false)
  const [embedError, setEmbedError] = useState<string | null>(null)
  const [browsingStatus, setBrowsingStatus] = useState<string>('Scrolling YouTube Home')
  const [detectedVideo, setDetectedVideo] = useState<{
    videoId: string
    title: string
    author: string
    category: string
    lengthSeconds: number
    isShort: boolean
    effectiveMult: number
    report: ContentValueReport
  } | null>(null)
  const lastDetectedUrlRef = useRef<string>('')
  const lastEvaluatedVideoIdRef = useRef<string>('')
  const inFlightVideoIdRef = useRef<string | null>(null)
  const manualOverrideVideoRef = useRef<string | null>(null)

  const ledgerRef = useRef(ledger)
  const configRef = useRef(config)
  const focusTopicsRef = useRef(userFocusTopics)
  const onUpdateSessionBenefitRef = useRef(onUpdateSessionBenefit)
  const onStopSessionRef = useRef(onStopSession)
  const onSetSessionPausedRef = useRef(onSetSessionPaused)
  const onUpdateKeepAliveRef = useRef(onUpdateLiveYouTubeKeepAlive)
  const nativeMountedRef = useRef(nativeMounted)
  const playingVideoRef = useRef(playingVideo)
  const activeSessionRef = useRef(activeSession)
  ledgerRef.current = ledger
  configRef.current = config
  focusTopicsRef.current = userFocusTopics
  onUpdateSessionBenefitRef.current = onUpdateSessionBenefit
  onStopSessionRef.current = onStopSession
  onSetSessionPausedRef.current = onSetSessionPaused
  onUpdateKeepAliveRef.current = onUpdateLiveYouTubeKeepAlive
  nativeMountedRef.current = nativeMounted
  playingVideoRef.current = playingVideo
  activeSessionRef.current = activeSession

  const amberGate = isTierBlocked(ledger, config, 'amber')
  const redGate = isTierBlocked(ledger, config, 'red')

  // Unmount native WebView on lockout
  useEffect(() => {
    if (!nativeMounted && !popupOpen) return
    const preset = BENEFIT_PRESETS[liveBenefit]
    if (isTierBlocked(ledger, config, preset.tier).blocked) {
      if (nativeMounted) {
        void unmountNativeEmbeddedSite()
        setNativeMounted(false)
      }
      onUpdateLiveYouTubeKeepAlive({
        mounted: false,
        url: 'https://www.youtube.com/',
        benefitLevel: 'entertainment',
        multiplier: YOUTUBE_SCROLL_BURN_MULT,
        title: 'Scrolling YouTube Feed',
      })
      if (popupRef.current && !popupRef.current.closed) {
        popupRef.current.close()
      }
      popupRef.current = null
      setPopupOpen(false)
      onStopSession()
    }
  }, [nativeMounted, popupOpen, ledger, config, liveBenefit, onStopSession, onUpdateLiveYouTubeKeepAlive])

  // Unmount native WebView when switching back to Curated mode
  useEffect(() => {
    if (stageMode !== 'live_app' && nativeMounted) {
      void unmountNativeEmbeddedSite()
      setNativeMounted(false)
      onUpdateLiveYouTubeKeepAlive({
        mounted: false,
        url: 'https://www.youtube.com/',
        benefitLevel: 'entertainment',
        multiplier: YOUTUBE_SCROLL_BURN_MULT,
        title: 'Scrolling YouTube Feed',
      })
      onStopSession()
    }
  }, [stageMode, nativeMounted, onStopSession, onUpdateLiveYouTubeKeepAlive])

  // Auto-reattach kept-alive Live YouTube WebView when returning from Books/other tabs
  useEffect(() => {
    if (!nativeEnv || stageMode !== 'live_app' || !liveYouTubeKeepAlive.mounted || nativeMounted) {
      return
    }
    let cancelled = false
    const raf = requestAnimationFrame(() => {
      if (cancelled || !embedStageRef.current) return
      const r = embedStageRef.current.getBoundingClientRect()
      if (r.width < 40 || r.height < 40) return
      void mountNativeEmbeddedSite(
        liveYouTubeKeepAlive.url || 'https://www.youtube.com/',
        { x: r.left, y: r.top, width: r.width, height: r.height },
        { keepCurrentUrl: true },
      )
        .then(() => {
          if (cancelled) return
          setNativeMounted(true)
          const sess = activeSessionRef.current
          if (sess && sess.sourceType === 'hub_yt') {
            onSetSessionPausedRef.current(false)
          } else {
            const preset = BENEFIT_PRESETS[liveYouTubeKeepAlive.benefitLevel]
            onStartSession(
              'hub_yt',
              liveYouTubeKeepAlive.multiplier >= YOUTUBE_SCROLL_BURN_MULT ? 'amber' : preset.tier,
              liveYouTubeKeepAlive.title || 'Scrolling YouTube Feed',
              undefined,
              false,
              liveYouTubeKeepAlive.benefitLevel,
              liveYouTubeKeepAlive.multiplier,
            )
          }
        })
        .catch(() => {
          // ignore reattach failure
        })
    })
    return () => {
      cancelled = true
      cancelAnimationFrame(raf)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // On tab switch away from YouTube: HIDE (do not destroy) Live YouTube and immediately PAUSE its timer!
  useEffect(() => {
    return () => {
      if (nativeMountedRef.current && isNativeEmbedSupported()) {
        void hideNativeEmbeddedSite()
        onSetSessionPausedRef.current(true)
      } else if (playingVideoRef.current) {
        onStopSessionRef.current()
      }
      if (popupRef.current && !popupRef.current.closed) {
        popupRef.current.close()
      }
    }
  }, [])

  // Keep native YouTube WebView aligned to stage rect
  useEffect(() => {
    if (!nativeMounted || !embedStageRef.current) return
    const syncBounds = () => {
      if (!embedStageRef.current) return
      const r = embedStageRef.current.getBoundingClientRect()
      if (r.width < 40 || r.height < 40) return
      void resizeNativeEmbeddedSite({
        x: r.left,
        y: r.top,
        width: r.width,
        height: r.height,
      })
    }
    syncBounds()
    const observer = new ResizeObserver(syncBounds)
    observer.observe(embedStageRef.current)
    window.addEventListener('resize', syncBounds)
    window.addEventListener('scroll', syncBounds, { passive: true })
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', syncBounds)
      window.removeEventListener('scroll', syncBounds)
    }
  }, [nativeMounted, liveAppWidth, showManageDrawer])

  // Track managed browser popup close
  useEffect(() => {
    if (!popupOpen) return
    const id = setInterval(() => {
      if (!popupRef.current || popupRef.current.closed) {
        popupRef.current = null
        setPopupOpen(false)
        onStopSession()
      }
    }, 800)
    return () => clearInterval(id)
  }, [popupOpen, onStopSession])

  // Auto-detect whichever video or Short is playing inside the real YouTube WebView2
  // and dynamically evaluate its Value Score + adjust the live Dopamine Vault timer rate!
  useEffect(() => {
    if (!nativeMounted) {
      lastDetectedUrlRef.current = ''
      lastEvaluatedVideoIdRef.current = ''
      inFlightVideoIdRef.current = null
      manualOverrideVideoRef.current = null
      setDetectedVideo(null)
      setBrowsingStatus('Scrolling YouTube Home')
      return
    }

    let cancelled = false
    const poll = async () => {
      const currentUrl = await getNativeEmbeddedSiteUrl()
      if (cancelled || !currentUrl) return
      if (currentUrl === lastDetectedUrlRef.current) return

      const parsed = parseYouTubeVideoUrl(currentUrl)
      if (!parsed) {
        lastDetectedUrlRef.current = currentUrl
        lastEvaluatedVideoIdRef.current = ''
        inFlightVideoIdRef.current = null
        manualOverrideVideoRef.current = null
        setDetectedVideo(null)
        if (currentUrl.includes('/results')) {
          setBrowsingStatus('Searching YouTube')
        } else if (currentUrl.includes('/feed/subscriptions')) {
          setBrowsingStatus('Scrolling Subscriptions')
        } else if (currentUrl.includes('/feed/history')) {
          setBrowsingStatus('Scrolling Watch History')
        } else {
          setBrowsingStatus('Scrolling YouTube Home')
        }
        setLiveBenefit('entertainment')
        onUpdateSessionBenefitRef.current('entertainment', {
          itemTitle: 'Scrolling YouTube Feed (3x)',
          customMultiplier: YOUTUBE_SCROLL_BURN_MULT,
          tierOverride: 'amber',
          silent: true,
        })
        onUpdateKeepAliveRef.current({
          mounted: true,
          url: currentUrl,
          benefitLevel: 'entertainment',
          multiplier: YOUTUBE_SCROLL_BURN_MULT,
          title: 'Scrolling YouTube Feed (3x)',
        })
        return
      }

      if (parsed.videoId === lastEvaluatedVideoIdRef.current) {
        lastDetectedUrlRef.current = currentUrl
        return
      }
      if (parsed.videoId === inFlightVideoIdRef.current) return

      lastDetectedUrlRef.current = currentUrl
      manualOverrideVideoRef.current = null
      setDetectedVideo(null)
      setEmbedError(null)
      setBrowsingStatus('Evaluating new video...')

      const latestConfig = configRef.current
      const latestLedger = ledgerRef.current

      // Enforce Shorts blocking inside live YouTube WebView
      if (parsed.isShort && (latestConfig.hideShorts || isTierBlocked(latestLedger, latestConfig, 'red').blocked)) {
        if (embedStageRef.current) {
          const r = embedStageRef.current.getBoundingClientRect()
          void mountNativeEmbeddedSite('https://www.youtube.com/feed/subscriptions', {
            x: r.left,
            y: r.top,
            width: r.width,
            height: r.height,
          })
        }
        setEmbedError(
          latestConfig.hideShorts
            ? 'YouTube Short blocked by your Sanctuary rules — returned to Subscriptions.'
            : 'Red cheap-dopamine cap reached — Shorts blocked until tomorrow.',
        )
        setDetectedVideo(null)
        lastEvaluatedVideoIdRef.current = parsed.videoId
        return
      }

      inFlightVideoIdRef.current = parsed.videoId
      try {
        const meta = await fetchYouTubeVideoInfo(parsed.videoId)
        if (cancelled || inFlightVideoIdRef.current !== parsed.videoId) return

        const activeConfig = configRef.current
        const activeLedger = ledgerRef.current
        const report = evaluateContentValue({
          title: meta.title,
          source: meta.author,
          snippet: meta.description,
          tags: meta.tags,
          category: meta.category,
          durationSeconds: meta.lengthSeconds,
          isShort: parsed.isShort,
          userFocusTopics: focusTopicsRef.current,
        })

        // Mark evaluated only after fetch & evaluation succeed
        lastEvaluatedVideoIdRef.current = parsed.videoId

        // If the user hasn't manually overridden this video while fetching
        if (manualOverrideVideoRef.current === parsed.videoId) return

        const effectiveTier: DopamineTier =
          parsed.isShort && report.benefitLevel === 'entertainment'
            ? 'red'
            : BENEFIT_PRESETS[report.benefitLevel].tier
        const effectiveMult =
          parsed.isShort && report.benefitLevel === 'entertainment'
            ? activeConfig.tierMultipliers.red
            : report.multiplier

        const gate = isTierBlocked(activeLedger, activeConfig, effectiveTier)
        if (gate.blocked) {
          if (embedStageRef.current) {
            const r = embedStageRef.current.getBoundingClientRect()
            void mountNativeEmbeddedSite('https://www.youtube.com/feed/subscriptions', {
              x: r.left,
              y: r.top,
              width: r.width,
              height: r.height,
            })
          }
          setEmbedError(`"${meta.title}" blocked (${effectiveMult}x) — ${gate.reason}`)
          setDetectedVideo(null)
          return
        }

        setDetectedVideo({
          videoId: meta.videoId,
          title: meta.title,
          author: meta.author,
          category: meta.category,
          lengthSeconds: meta.lengthSeconds,
          isShort: parsed.isShort,
          effectiveMult,
          report,
        })
        setLiveBenefit(report.benefitLevel)
        onUpdateSessionBenefitRef.current(report.benefitLevel, {
          itemTitle: meta.title,
          customMultiplier: effectiveMult,
          tierOverride: effectiveTier,
        })
        onUpdateKeepAliveRef.current({
          mounted: true,
          url: currentUrl,
          benefitLevel: report.benefitLevel,
          multiplier: effectiveMult,
          title: meta.title,
        })
      } catch {
        if (!cancelled && inFlightVideoIdRef.current === parsed.videoId) {
          setBrowsingStatus('Watching YouTube (metadata unavailable — 1.0x)')
        }
      } finally {
        if (inFlightVideoIdRef.current === parsed.videoId) {
          inFlightVideoIdRef.current = null
        }
      }
    }

    void poll()
    const id = setInterval(() => void poll(), 1500)
    return () => {
      cancelled = true
      clearInterval(id)
    }
  }, [nativeMounted])

  const handleLaunchLiveYouTube = async (overrideUrl?: string) => {
    const targetUrl = overrideUrl ?? liveYouTubeUrl
    const isFeed = !parseYouTubeVideoUrl(targetUrl)
    const launchBenefit: BenefitLevel = isFeed ? 'entertainment' : liveBenefit
    const launchMult = isFeed ? YOUTUBE_SCROLL_BURN_MULT : BENEFIT_PRESETS[launchBenefit].multiplier
    const launchTier: DopamineTier = isFeed ? 'amber' : BENEFIT_PRESETS[launchBenefit].tier
    const launchTitle = isFeed ? 'Scrolling YouTube Feed (3x)' : 'Live YouTube Video'
    setEmbedError(null)

    const gate = isTierBlocked(ledger, config, launchTier)
    if (gate.blocked) {
      setEmbedError(gate.reason ?? 'Budget reached for this tier.')
      return
    }

    if (nativeEnv) {
      if (!embedStageRef.current) return
      const r = embedStageRef.current.getBoundingClientRect()
      try {
        await mountNativeEmbeddedSite(targetUrl, {
          x: r.left,
          y: r.top,
          width: r.width,
          height: r.height,
        })
        setLiveYouTubeUrl(targetUrl)
        setLiveBenefit(launchBenefit)
        setNativeMounted(true)
        onUpdateLiveYouTubeKeepAlive({
          mounted: true,
          url: targetUrl,
          benefitLevel: launchBenefit,
          multiplier: launchMult,
          title: launchTitle,
        })
        onStartSession(
          'hub_yt',
          launchTier,
          launchTitle,
          undefined,
          false,
          launchBenefit,
          launchMult,
        )
      } catch (err) {
        setEmbedError(err instanceof Error ? err.message : 'Failed to mount native YouTube WebView')
      }
      return
    }

    const left = Math.max(40, Math.round(window.screenX + 80))
    const top = Math.max(40, Math.round(window.screenY + 50))
    const popup = window.open(
      targetUrl,
      'sanctuary_youtube_mini',
      `width=1120,height=740,left=${left},top=${top},resizable=yes,scrollbars=yes`,
    )
    if (!popup) {
      setEmbedError(
        'Popup blocked — allow popups for localhost:5173 or run the native Sanctuary Desktop app (npm run desktop).',
      )
      return
    }
    popupRef.current = popup
    setLiveYouTubeUrl(targetUrl)
    setLiveBenefit(launchBenefit)
    setPopupOpen(true)
    onStartSession(
      'hub_yt',
      launchTier,
      launchTitle,
      undefined,
      false,
      launchBenefit,
      launchMult,
    )
  }

  const handleCloseLiveYouTube = async () => {
    if (nativeMounted) {
      await unmountNativeEmbeddedSite()
      setNativeMounted(false)
    }
    onUpdateLiveYouTubeKeepAlive({
      mounted: false,
      url: 'https://www.youtube.com/',
      benefitLevel: 'entertainment',
      multiplier: YOUTUBE_SCROLL_BURN_MULT,
      title: 'Scrolling YouTube Feed',
    })
    if (popupRef.current && !popupRef.current.closed) {
      popupRef.current.close()
    }
    popupRef.current = null
    setPopupOpen(false)
    onStopSession()
  }

  const refreshAllChannels = useCallback(async () => {
    if (channels.length === 0) {
      setFeedVideos([])
      return
    }
    setLoadingFeed(true)
    setErrorMsg(null)
    try {
      const results = await Promise.allSettled(
        channels.map(async (ch) => {
          const query = String(ch.metadata.channelId || ch.url || ch.title)
          const feed = await fetchYouTubeChannelFeed(query)
          const chBenefit: BenefitLevel = ch.benefitLevel ?? 'balanced'
          return feed.videos.map((v) => ({
            ...v,
            author: v.author || ch.title,
            benefitLevel: v.isShort
              ? ('entertainment' as const)
              : chBenefit,
          }))
        }),
      )

      const collected: YouTubeRssVideo[] = []
      const seen = new Set<string>()
      let failedCount = 0

      for (const r of results) {
        if (r.status === 'fulfilled') {
          for (const vid of r.value) {
            if (!seen.has(vid.videoId)) {
              seen.add(vid.videoId)
              collected.push(vid)
            }
          }
        } else {
          failedCount += 1
        }
      }

      collected.sort((a, b) => {
        const ta = a.published ? new Date(a.published).getTime() : 0
        const tb = b.published ? new Date(b.published).getTime() : 0
        return tb - ta
      })

      setFeedVideos(collected)
      setLastUpdated(
        new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      )
      if (failedCount > 0 && collected.length === 0) {
        setErrorMsg('Could not load YouTube RSS feeds right now. Try refreshing or check your network.')
      }
    } finally {
      setLoadingFeed(false)
    }
  }, [channels])

  const channelsKey = channels.map((c) => `${c.id}:${c.benefitLevel ?? 'balanced'}`).join('|')
  useEffect(() => {
    void refreshAllChannels()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channelsKey])

  // Auto-refresh live YouTube feed every 5 minutes
  useEffect(() => {
    const id = setInterval(() => {
      void refreshAllChannels()
    }, 5 * 60_000)
    return () => clearInterval(id)
  }, [refreshAllChannels])

  // Immediately close player if budget locks mid-video
  useEffect(() => {
    if (!playingVideo) return
    const preset = BENEFIT_PRESETS[playingVideo.benefitLevel]
    const gate = isTierBlocked(ledger, config, preset.tier)
    if (gate.blocked) {
      playerInstanceRef.current?.destroy()
      playerInstanceRef.current = null
      setPlayingVideo(null)
      onStopSession()
    }
  }, [ledger, config, playingVideo, onStopSession])

  // Mount clean youtube-nocookie IFrame Player strictly inside the app
  useEffect(() => {
    if (!playingVideo || !playerMountRef.current) return
    let cancelled = false
    const preset = BENEFIT_PRESETS[playingVideo.benefitLevel]

    onStartSession(
      'hub_yt',
      preset.tier,
      playingVideo.title,
      playingVideo.itemId,
      true,
      playingVideo.benefitLevel,
      preset.multiplier,
    )

    void loadYouTubeIframeApi().then(() => {
      if (cancelled || !playerMountRef.current || !window.YT?.Player) return
      playerMountRef.current.innerHTML = ''
      const target = document.createElement('div')
      target.className = 'h-full w-full'
      playerMountRef.current.appendChild(target)

      playerInstanceRef.current = new window.YT.Player(target, {
        host: 'https://www.youtube-nocookie.com',
        videoId: playingVideo.videoId,
        playerVars: {
          autoplay: 1,
          rel: 0,
          modestbranding: 1,
          iv_load_policy: 3,
          playsinline: 1,
        },
        events: {
          onStateChange: (event) => {
            if (event.data === 1) {
              onSetSessionPaused(false)
            } else {
              onSetSessionPaused(true)
            }
          },
        },
      })
    })

    return () => {
      cancelled = true
      playerInstanceRef.current?.destroy()
      playerInstanceRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playingVideo?.videoId])

  const handleClosePlayer = () => {
    playerInstanceRef.current?.destroy()
    playerInstanceRef.current = null
    setPlayingVideo(null)
    onStopSession()
  }

  const evaluateVideo = useCallback(
    (vid: YouTubeRssVideo): ContentValueReport => {
      const report = evaluateContentValue({
        title: vid.title,
        source: vid.author,
        isShort: vid.isShort,
        channelDefault: vid.benefitLevel,
        userFocusTopics,
      })
      const manual = videoBenefitOverrides[vid.videoId]
      if (manual) {
        return {
          ...report,
          benefitLevel: manual,
          multiplier: BENEFIT_PRESETS[manual].multiplier,
          reason: `Manual override (${BENEFIT_PRESETS[manual].shortLabel})`,
        }
      }
      return report
    },
    [userFocusTopics, videoBenefitOverrides],
  )

  const getVideoBenefit = (vid: YouTubeRssVideo): BenefitLevel =>
    evaluateVideo(vid).benefitLevel

  const handleOpenVideo = (
    videoId: string,
    title: string,
    author: string,
    benefitLevel: BenefitLevel,
    itemId?: string,
  ) => {
    const preset = BENEFIT_PRESETS[benefitLevel]
    const gate = isTierBlocked(ledger, config, preset.tier)
    if (gate.blocked) {
      setErrorMsg(gate.reason ?? 'Locked')
      return
    }
    setErrorMsg(null)
    setPlayingVideo({ videoId, title, author, benefitLevel, itemId })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const handleSwitchPlayingBenefit = (next: BenefitLevel) => {
    if (!playingVideo) return
    const preset = BENEFIT_PRESETS[next]
    const gate = isTierBlocked(ledger, config, preset.tier)
    if (gate.blocked) {
      setErrorMsg(gate.reason ?? 'That benefit tier is locked right now.')
      return
    }
    setPlayingVideo({ ...playingVideo, benefitLevel: next })
    setVideoBenefitOverrides((prev) => ({ ...prev, [playingVideo.videoId]: next }))
    onUpdateSessionBenefit(next)
  }

  const handleAddChannel = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!channelInput.trim()) return
    setLoadingFeed(true)
    setErrorMsg(null)
    try {
      const feed = await fetchYouTubeChannelFeed(channelInput)
      const exists = channels.some((c) => c.metadata.channelId === feed.channelId)
      if (!exists) {
        onAddItem({
          category: 'yt_channel',
          title: feed.channelTitle,
          subtitle: `${BENEFIT_PRESETS[newChannelBenefit].label} · ${feed.videos.length} uploads`,
          url: `https://www.youtube.com/channel/${feed.channelId}`,
          thumbnailUrl: feed.videos[0]?.thumbnailUrl ?? '',
          tier: BENEFIT_PRESETS[newChannelBenefit].tier,
          benefitLevel: newChannelBenefit,
          status: 'queued',
          progressCurrent: 0,
          progressTotal: 0,
          notes: '',
          metadata: { channelId: feed.channelId },
        })
      }
      setChannelInput('')
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load YouTube channel RSS feed')
    } finally {
      setLoadingFeed(false)
    }
  }

  const handleAddVideo = (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMsg(null)
    const parsed = parseYouTubeVideoUrl(videoInput)
    if (!parsed) {
      setErrorMsg('Paste a valid YouTube link (youtube.com/watch?v=..., youtu.be/..., or video ID).')
      return
    }
    if (parsed.isShort && config.hideShorts) {
      setErrorMsg(
        'That link is a YouTube Short. Disable "Hide Shorts" in Budget & Lock or queue long-form videos.',
      )
      return
    }

    const benefit: BenefitLevel = parsed.isShort ? 'entertainment' : newVideoBenefit
    onAddItem({
      category: 'yt_video',
      title: videoTitleInput.trim() || `YouTube Video (${parsed.videoId})`,
      subtitle: `${BENEFIT_PRESETS[benefit].shortLabel} · Queued`,
      url: parsed.cleanUrl,
      thumbnailUrl: parsed.thumbnailUrl,
      tier: BENEFIT_PRESETS[benefit].tier,
      benefitLevel: benefit,
      status: 'queued',
      progressCurrent: 0,
      progressTotal: 0,
      notes: '',
      metadata: { videoId: parsed.videoId, isShort: parsed.isShort },
    })
    setVideoInput('')
    setVideoTitleInput('')
  }

  // Visible videos filtered by shorts, benefit level, and channel
  const visibleFeedVideos = useMemo(() => {
    return feedVideos
      .filter((v) => (config.hideShorts ? !v.isShort : true))
      .filter((v) => (channelFilter === 'all' ? true : v.channelId === channelFilter))
      .filter((v) => {
        if (benefitFilter === 'all' || benefitFilter === 'queue') return true
        return getVideoBenefit(v) === benefitFilter
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feedVideos, config.hideShorts, channelFilter, benefitFilter, videoBenefitOverrides])

  if (amberGate.blocked) {
    return (
      <div className="glass-panel rounded-3xl border-rose-500/25 p-10 text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-rose-400/25 bg-rose-500/10 text-rose-400">
          <Lock className="h-6 w-6" />
        </div>
        <h2 className="font-display mt-4 text-3xl font-medium text-white">
          YouTube Feed Locked
        </h2>
        <p className="mx-auto mt-2 max-w-md text-sm text-zinc-400">{amberGate.reason}</p>
        <button
          type="button"
          onClick={onJumpToBooks}
          className="mt-6 inline-flex items-center gap-2 rounded-full bg-emerald-500/20 px-5 py-2.5 text-xs font-semibold text-emerald-100 ring-1 ring-emerald-400/40 transition hover:bg-emerald-500/30"
        >
          Open Bookmarks & Books (0x Free)
        </button>
      </div>
    )
  }

  return (
    <div className="space-y-5">
      {/* Top Feed Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-2 py-0.5 text-[9px] font-semibold uppercase tracking-[0.18em] text-emerald-300">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
              Live
            </span>
            <span className="text-[10px] font-semibold uppercase tracking-[0.22em] text-amber-300/80">
              {stageMode === 'live_app'
                ? nativeEnv
                  ? 'Native WebView2 · Real YouTube Inside App'
                  : 'Real YouTube Home Feed · Controlled Window'
                : 'In-App YouTube Feed · Value Evaluated'}
            </span>
            {stageMode === 'curated' && lastUpdated && (
              <span className="text-[10px] text-zinc-500">· Updated {lastUpdated}</span>
            )}
          </div>
          <h1 className="font-display mt-1 text-3xl font-medium text-white sm:text-4xl">
            {stageMode === 'live_app' ? 'YouTube Live App' : 'Watch Inside Sanctuary'}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Primary Mode Toggle */}
          <div className="flex rounded-full border border-white/10 bg-black/50 p-1">
            <button
              type="button"
              onClick={() => setStageMode('live_app')}
              className={`rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                stageMode === 'live_app'
                  ? 'bg-amber-400/25 text-amber-100 ring-1 ring-amber-300/40'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              Live YouTube App
            </button>
            <button
              type="button"
              onClick={() => setStageMode('curated')}
              className={`rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                stageMode === 'curated'
                  ? 'bg-white/15 text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              Curated Feed
            </button>
          </div>

          {stageMode === 'curated' && (
            <>
              <button
                type="button"
                onClick={onOpenGoogleConnect}
                className="flex items-center gap-1.5 rounded-full border border-amber-300/35 bg-amber-400/15 px-3.5 py-2 text-xs font-semibold text-amber-100 transition hover:bg-amber-400/25"
              >
                <Mail className="h-3.5 w-3.5" />
                {googleConnectedEmail ? googleConnectedEmail.split('@')[0] : 'Connect Gmail YouTube'}
              </button>
              <button
                type="button"
                onClick={() => void refreshAllChannels()}
                disabled={loadingFeed}
                className="flex items-center gap-1.5 rounded-full border border-white/10 bg-black/45 px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:border-amber-300/35 hover:text-white disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingFeed ? 'animate-spin' : ''}`} />
                Refresh
              </button>
              <button
                type="button"
                onClick={() => setShowManageDrawer((v) => !v)}
                className="flex items-center gap-1.5 rounded-full bg-white/10 px-4 py-2 text-xs font-semibold text-white ring-1 ring-white/15 transition hover:bg-white/20"
              >
                <Plus className="h-3.5 w-3.5" />
                Add
                {showManageDrawer ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Mode 1: Actual youtube.com Home Feed Inside Sanctuary */}
      {stageMode === 'live_app' && (
        <div className="space-y-3">
          {/* Control Strip */}
          <div className="glass-panel flex flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['Home', 'https://www.youtube.com/'],
                  ['Subscriptions', 'https://www.youtube.com/feed/subscriptions'],
                  ['History', 'https://www.youtube.com/feed/history'],
                  ['Watch Later', 'https://www.youtube.com/playlist?list=WL'],
                ] as const
              ).map(([label, url]) => (
                <button
                  key={url}
                  type="button"
                  onClick={() => {
                    setLiveYouTubeUrl(url)
                    if (nativeMounted || popupOpen) {
                      void handleLaunchLiveYouTube(url)
                    }
                  }}
                  className={`rounded-full px-3 py-1 text-[11px] font-medium transition ${
                    liveYouTubeUrl === url
                      ? 'bg-amber-400/25 text-amber-100 ring-1 ring-amber-300/35'
                      : 'bg-white/[0.05] text-zinc-400 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={liveBenefit}
                onChange={(e) => {
                  const next = e.target.value as BenefitLevel
                  setLiveBenefit(next)
                  if (detectedVideo) {
                    manualOverrideVideoRef.current = detectedVideo.videoId
                  }
                  if (nativeMounted || popupOpen) {
                    onUpdateSessionBenefit(next)
                  }
                }}
                title="Budget drain rate for this live YouTube session (auto-evaluates on each new video)"
                className="rounded-full border border-white/10 bg-black/50 px-3 py-1 text-[11px] font-medium text-amber-200 focus:outline-none"
              >
                <option value="beneficial" className="bg-[#0d0f12]">0.5x Learning</option>
                <option value="balanced" className="bg-[#0d0f12]">1.0x Normal</option>
                <option value="entertainment" className="bg-[#0d0f12]">2.0x Entertainment</option>
              </select>

              {nativeEnv && (
                <div className="flex rounded-full border border-white/10 bg-black/50 p-0.5">
                  <button
                    type="button"
                    onClick={() => setLiveAppWidth('phone')}
                    className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-medium ${
                      liveAppWidth === 'phone' ? 'bg-white/15 text-white' : 'text-zinc-400'
                    }`}
                  >
                    <Smartphone className="h-3 w-3" /> Phone
                  </button>
                  <button
                    type="button"
                    onClick={() => setLiveAppWidth('wide')}
                    className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-medium ${
                      liveAppWidth === 'wide' ? 'bg-white/15 text-white' : 'text-zinc-400'
                    }`}
                  >
                    <Maximize2 className="h-3 w-3" /> Wide
                  </button>
                </div>
              )}

              {nativeMounted || popupOpen ? (
                <div className="flex items-center gap-1.5">
                  {nativeMounted && (
                    <button
                      type="button"
                      onClick={() => void handleLaunchLiveYouTube(liveYouTubeUrl)}
                      className="flex items-center gap-1 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/20"
                    >
                      <RefreshCw className="h-3 w-3" /> Reload
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleCloseLiveYouTube()}
                    className="flex items-center gap-1.5 rounded-full bg-amber-400 px-3.5 py-1.5 text-xs font-semibold text-black hover:bg-amber-300"
                  >
                    <Square className="h-3 w-3 fill-current" /> Close YouTube
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleLaunchLiveYouTube()}
                  className="flex items-center gap-1.5 rounded-full bg-amber-400 px-4 py-1.5 text-xs font-semibold text-black shadow-lg transition hover:bg-amber-300"
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  {nativeEnv ? 'Mount Live YouTube' : 'Open YouTube Mini-Window'}
                </button>
              )}
            </div>
          </div>

          {embedError && (
            <div className="flex items-center gap-2 rounded-2xl border border-rose-500/30 bg-rose-950/35 px-4 py-2.5 text-xs text-rose-200">
              <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
              {embedError}
            </div>
          )}

          {/* Live Auto-Detected Video Value Strip */}
          {nativeMounted && (
            <div className="glass-card flex flex-wrap items-center justify-between gap-3 rounded-2xl border-white/10 px-4 py-2.5 text-xs">
              {detectedVideo ? (
                <>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-emerald-400" />
                      <span className="truncate font-semibold text-white">
                        {detectedVideo.title}
                      </span>
                      <span className="shrink-0 text-[11px] text-zinc-400">
                        {detectedVideo.author}
                        {detectedVideo.category ? ` · ${detectedVideo.category}` : ''}
                        {detectedVideo.lengthSeconds > 0
                          ? ` · ${Math.max(1, Math.round(detectedVideo.lengthSeconds / 60))}m`
                          : ''}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate pl-4 text-[11px] text-zinc-400">
                      {detectedVideo.report.reason}
                    </p>
                  </div>

                  <span
                    className={`shrink-0 rounded-full border px-3 py-1 text-[11px] font-semibold ${
                      BENEFIT_PRESETS[detectedVideo.report.benefitLevel].pillClass
                    }`}
                  >
                    Val {detectedVideo.report.score}/100 · {detectedVideo.effectiveMult}x Timer
                  </span>
                </>
              ) : (
                <>
                  <div className="flex items-center gap-2 text-rose-200">
                    <span className="h-2 w-2 animate-pulse rounded-full bg-rose-400" />
                    <span className="font-medium">
                      {browsingStatus} · Pick a video quickly!
                    </span>
                  </div>
                  <span className="shrink-0 rounded-full border border-rose-400/45 bg-rose-500/20 px-3 py-1 font-mono-num text-[11px] font-bold text-rose-100">
                    {YOUTUBE_SCROLL_BURN_MULT.toFixed(1)}x Scroll Penalty
                  </span>
                </>
              )}
            </div>
          )}

          {/* Embedded YouTube Stage */}
          <div className="flex justify-center">
            <div
              ref={embedStageRef}
              className={`glass-panel relative min-h-[660px] overflow-hidden rounded-[1.75rem] border-amber-300/25 bg-[#08090c] transition-all ${
                liveAppWidth === 'phone' ? 'w-full max-w-[430px]' : 'w-full'
              }`}
            >
              {nativeEnv ? (
                <div className="flex h-[660px] flex-col items-center justify-center gap-4 p-8 text-center">
                  {nativeMounted ? (
                    <>
                      <RefreshCw className="h-6 w-6 animate-spin text-amber-300" />
                      <p className="text-xs text-zinc-400">
                        Live YouTube WebView2 active above · Sanctuary tracks your session ({BENEFIT_PRESETS[liveBenefit].shortLabel}) and closes automatically at lockout.
                      </p>
                    </>
                  ) : (
                    <>
                      <div className="flex h-16 w-16 items-center justify-center rounded-3xl border border-amber-300/30 bg-amber-400/15 text-amber-300">
                        <Monitor className="h-7 w-7" />
                      </div>
                      <h2 className="font-display text-4xl text-white">
                        Your Real YouTube Home Feed
                      </h2>
                      <p className="max-w-md text-xs leading-relaxed text-zinc-400">
                        Powered by native Windows WebView2 — sign in to your Google/YouTube account
                        once inside this box to get your real Home feed, Subscriptions, Watch Later,
                        and comments while Sanctuary enforces your daily vault timer.
                      </p>
                      <button
                        type="button"
                        onClick={() => void handleLaunchLiveYouTube()}
                        className="flex items-center gap-2 rounded-full bg-amber-400 px-6 py-3 text-xs font-semibold text-black shadow-xl transition hover:bg-amber-300"
                      >
                        <Play className="h-4 w-4 fill-current" />
                        Launch Live YouTube Inside Sanctuary
                      </button>
                    </>
                  )}
                </div>
              ) : (
                <div className="flex h-[660px] flex-col items-center justify-center gap-5 p-8 text-center">
                  <div className="flex h-16 w-16 items-center justify-center rounded-3xl border border-amber-300/30 bg-amber-400/15 text-amber-300">
                    <PlaySquare className="h-8 w-8" />
                  </div>
                  <div className="max-w-lg space-y-2">
                    <h2 className="font-display text-4xl text-white">
                      Run Real YouTube Inside Sanctuary
                    </h2>
                    <p className="text-xs leading-relaxed text-zinc-400">
                      Normal Chrome/Edge tabs block embedding <code className="text-zinc-200">youtube.com</code>{' '}
                      inside an <code className="text-zinc-200">&lt;iframe&gt;</code>. You can open
                      your real YouTube Home feed in two ways right now:
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-center gap-3">
                    {popupOpen ? (
                      <button
                        type="button"
                        onClick={() => void handleCloseLiveYouTube()}
                        className="flex items-center gap-2 rounded-full bg-amber-400 px-6 py-3 text-xs font-semibold text-black hover:bg-amber-300"
                      >
                        <Square className="h-3.5 w-3.5 fill-current" />
                        Close Active YouTube Window
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleLaunchLiveYouTube()}
                        className="flex items-center gap-2 rounded-full bg-amber-400 px-6 py-3 text-xs font-semibold text-black shadow-xl transition hover:bg-amber-300"
                      >
                        <ExternalLink className="h-4 w-4" />
                        Launch Controlled YouTube Window
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setStageMode('curated')}
                      className="rounded-full border border-white/15 bg-white/10 px-5 py-3 text-xs font-semibold text-white hover:bg-white/20"
                    >
                      Use Value-Evaluated Curated Feed
                    </button>
                  </div>

                  <div className="mt-2 max-w-lg rounded-2xl border border-amber-300/20 bg-amber-950/20 p-4 text-left text-xs text-amber-100/85">
                    <div className="font-semibold text-amber-200">
                      Want your real YouTube Home feed literally inside this box?
                    </div>
                    <p className="mt-1 leading-relaxed text-zinc-300">
                      Run Sanctuary&apos;s native Windows Desktop App using{' '}
                      <code className="rounded bg-black/50 px-1.5 py-0.5 text-amber-200">
                        npm run desktop
                      </code>{' '}
                      in <code className="text-zinc-200">d:\Entertainment Hub</code>. It mounts the
                      real <code className="text-zinc-200">youtube.com</code> right inside this panel
                      with persistent Google login and automatic lockout close.
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Mode 2: Existing Value-Evaluated Curated Feed */}
      {stageMode === 'curated' && (
        <>

      {/* Collapsible Manage Channels & Queue Drawer */}
      <AnimatePresence>
        {showManageDrawer && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden"
          >
            <div className="grid gap-4 pb-1 md:grid-cols-2">
              <form onSubmit={handleAddChannel} className="glass-card rounded-3xl p-4">
                <h3 className="flex items-center gap-2 text-xs font-semibold text-white">
                  <Tv className="h-4 w-4 text-amber-300" />
                  Follow Channel & Set Benefit Level
                </h3>
                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    value={channelInput}
                    onChange={(e) => setChannelInput(e.target.value)}
                    placeholder="@channel or youtube.com/@handle"
                    className="w-full rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-amber-400/50 focus:outline-none"
                  />
                  <select
                    value={newChannelBenefit}
                    onChange={(e) => setNewChannelBenefit(e.target.value as BenefitLevel)}
                    className="rounded-xl border border-white/10 bg-black/50 px-2.5 py-2 text-xs text-white focus:outline-none"
                  >
                    <option value="beneficial" className="bg-[#0d0f12]">0.5x High Benefit</option>
                    <option value="balanced" className="bg-[#0d0f12]">1.0x Balanced</option>
                    <option value="entertainment" className="bg-[#0d0f12]">2.0x Entertainment</option>
                  </select>
                  <button
                    type="submit"
                    disabled={loadingFeed}
                    className="shrink-0 rounded-xl bg-amber-400/20 px-3.5 py-2 text-xs font-semibold text-amber-100 ring-1 ring-amber-300/35 hover:bg-amber-400/30"
                  >
                    Add
                  </button>
                </div>

                {/* Followed channel pills with quick benefit switcher */}
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {channels.map((ch) => {
                    const b: BenefitLevel = ch.benefitLevel ?? 'balanced'
                    return (
                      <div
                        key={ch.id}
                        className="flex items-center gap-1.5 rounded-full border border-white/10 bg-black/45 px-2.5 py-1 text-[11px] text-zinc-200"
                      >
                        <span>{ch.title}</span>
                        <button
                          type="button"
                          onClick={() => {
                            const order: BenefitLevel[] = ['beneficial', 'balanced', 'entertainment']
                            const next = order[(order.indexOf(b) + 1) % order.length]
                            onUpdateItem(ch.id, {
                              benefitLevel: next,
                              tier: BENEFIT_PRESETS[next].tier,
                            })
                          }}
                          title="Click to cycle benefit drain rate"
                          className={`rounded-full border px-1.5 py-0.5 text-[9px] font-semibold ${BENEFIT_PRESETS[b].pillClass}`}
                        >
                          {BENEFIT_PRESETS[b].multiplier}x
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteItem(ch.id)}
                          className="text-zinc-500 hover:text-rose-400"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    )
                  })}
                </div>
              </form>

              <form onSubmit={handleAddVideo} className="glass-card rounded-3xl p-4">
                <h3 className="flex items-center gap-2 text-xs font-semibold text-white">
                  <PlaySquare className="h-4 w-4 text-amber-300" />
                  Queue Specific Video Link
                </h3>
                <div className="mt-3 flex flex-col gap-2">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={videoInput}
                      onChange={(e) => setVideoInput(e.target.value)}
                      placeholder="Paste YouTube video URL..."
                      className="w-full rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-amber-400/50 focus:outline-none"
                    />
                    <select
                      value={newVideoBenefit}
                      onChange={(e) => setNewVideoBenefit(e.target.value as BenefitLevel)}
                      className="rounded-xl border border-white/10 bg-black/50 px-2.5 py-2 text-xs text-white focus:outline-none"
                    >
                      <option value="beneficial" className="bg-[#0d0f12]">0.5x Benefit</option>
                      <option value="balanced" className="bg-[#0d0f12]">1.0x Normal</option>
                      <option value="entertainment" className="bg-[#0d0f12]">2.0x Fun Only</option>
                    </select>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={videoTitleInput}
                      onChange={(e) => setVideoTitleInput(e.target.value)}
                      placeholder="Optional title..."
                      className="w-full rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white placeholder-zinc-500 focus:border-amber-400/50 focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="shrink-0 rounded-xl bg-white/10 px-4 py-2 text-xs font-semibold text-white ring-1 ring-white/15 hover:bg-white/20"
                    >
                      Save
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* In-App Cinema Theater Player */}
      <AnimatePresence>
        {playingVideo && (
          <motion.div
            initial={{ opacity: 0, scale: 0.985, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.985, y: -8 }}
            className="relative"
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -inset-2 rounded-[2rem] bg-amber-400/10 blur-2xl"
            />
            <div className="glass-panel relative overflow-hidden rounded-3xl border-amber-300/30">
              <div className="aspect-video w-full bg-black">
                <div ref={playerMountRef} className="h-full w-full" />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] bg-black/50 px-5 py-3.5">
                <div className="min-w-0">
                  <h2 className="truncate text-sm font-semibold text-white">{playingVideo.title}</h2>
                  <p className="text-[11px] text-zinc-400">
                    {playingVideo.author} · Timer runs only while playing
                  </p>
                </div>

                {/* Live Benefit Rating Switcher */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                    Value:
                  </span>
                  {(['beneficial', 'balanced', 'entertainment'] as const).map((lvl) => {
                    const p = BENEFIT_PRESETS[lvl]
                    const active = playingVideo.benefitLevel === lvl
                    return (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => handleSwitchPlayingBenefit(lvl)}
                        className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                          active
                            ? p.pillClass
                            : 'border-white/10 bg-white/[0.04] text-zinc-400 hover:text-white'
                        }`}
                      >
                        {p.shortLabel}
                      </button>
                    )
                  })}
                  <button
                    type="button"
                    onClick={handleClosePlayer}
                    className="ml-2 flex items-center gap-1 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-xs font-medium text-white hover:bg-white/20"
                  >
                    <X className="h-3.5 w-3.5" /> Close
                  </button>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {errorMsg && (
        <div className="flex items-center justify-between rounded-2xl border border-rose-500/30 bg-rose-950/35 px-4 py-2.5 text-xs text-rose-200">
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
            {errorMsg}
          </span>
          <button type="button" onClick={() => setErrorMsg(null)} className="text-rose-300 hover:text-white">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* YouTube-Style Filter Bar */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            ['all', `All Feed (${feedVideos.filter((v) => (config.hideShorts ? !v.isShort : true)).length})`],
            ['beneficial', 'High Benefit · 0.5x'],
            ['balanced', 'Balanced · 1.0x'],
            ['entertainment', 'Entertainment · 2.0x'],
            ['queue', `Saved Queue (${queuedVideos.length})`],
          ] as const
        ).map(([val, label]) => (
          <button
            key={val}
            type="button"
            onClick={() => {
              setBenefitFilter(val)
              if (val === 'queue') setChannelFilter('all')
            }}
            className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
              benefitFilter === val
                ? 'bg-white/15 text-white ring-1 ring-white/20'
                : 'border border-white/[0.07] bg-black/40 text-zinc-400 hover:text-white'
            }`}
          >
            {label}
          </button>
        ))}

        {benefitFilter !== 'queue' && channels.length > 1 && (
          <select
            value={channelFilter}
            onChange={(e) => setChannelFilter(e.target.value)}
            className="ml-auto rounded-full border border-white/10 bg-black/50 px-3 py-1.5 text-xs text-zinc-200 focus:outline-none"
          >
            <option value="all" className="bg-[#0d0f12]">All Channels</option>
            {channels.map((ch) => (
              <option key={ch.id} value={String(ch.metadata.channelId || '')} className="bg-[#0d0f12]">
                {ch.title}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Main YouTube-Style Video Grid */}
      {benefitFilter === 'queue' ? (
        queuedVideos.length === 0 ? (
          <div className="glass-card rounded-3xl p-10 text-center text-xs text-zinc-500">
            Your saved queue is empty. Click <strong>Add Channel / Video</strong> above to queue specific videos.
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {queuedVideos.map((vid) => {
              const videoId = String(vid.metadata.videoId || '')
              const b: BenefitLevel = vid.benefitLevel ?? (vid.metadata.isShort ? 'entertainment' : 'balanced')
              const preset = BENEFIT_PRESETS[b]
              return (
                <div key={vid.id} className="glass-card group flex flex-col overflow-hidden rounded-2xl">
                  <div className="relative aspect-video overflow-hidden bg-black">
                    {vid.thumbnailUrl && (
                      <img
                        src={vid.thumbnailUrl}
                        alt={vid.title}
                        className={`h-full w-full object-cover transition duration-500 group-hover:scale-105 ${
                          config.calmGrayscale ? 'grayscale opacity-75 group-hover:opacity-95' : ''
                        }`}
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => handleOpenVideo(videoId, vid.title, 'Saved Queue', b, vid.id)}
                      className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 transition group-hover:opacity-100"
                    >
                      <span className="flex items-center gap-1.5 rounded-full bg-amber-300 px-4 py-1.5 text-xs font-semibold text-black">
                        <Play className="h-3.5 w-3.5 fill-current" /> Play In-App
                      </span>
                    </button>
                    <span className={`absolute left-2.5 top-2.5 rounded-full border px-2 py-0.5 text-[10px] font-semibold backdrop-blur-md ${preset.pillClass}`}>
                      {preset.shortLabel}
                    </span>
                  </div>
                  <div className="flex flex-1 flex-col justify-between p-3.5">
                    <p className="line-clamp-2 text-xs font-medium leading-relaxed text-zinc-100">{vid.title}</p>
                    <div className="mt-3 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => handleOpenVideo(videoId, vid.title, 'Saved Queue', b, vid.id)}
                        className="flex items-center gap-1.5 rounded-full bg-amber-400/20 px-3 py-1 text-[11px] font-semibold text-amber-100 ring-1 ring-amber-300/30"
                      >
                        <Play className="h-3 w-3" /> Watch
                      </button>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateItem(vid.id, {
                              status: vid.status === 'completed' ? 'queued' : 'completed',
                            })
                          }
                          className={`rounded-full border p-1.5 ${
                            vid.status === 'completed'
                              ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                              : 'border-white/10 text-zinc-400 hover:text-white'
                          }`}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteItem(vid.id)}
                          className="rounded-full border border-white/10 p-1.5 text-zinc-500 hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )
      ) : loadingFeed && visibleFeedVideos.length === 0 ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="glass-card overflow-hidden rounded-2xl">
              <div className="aspect-video animate-pulse bg-white/[0.06]" />
              <div className="space-y-2 p-3.5">
                <div className="h-3.5 w-4/5 animate-pulse rounded bg-white/[0.08]" />
                <div className="h-3 w-1/2 animate-pulse rounded bg-white/[0.05]" />
              </div>
            </div>
          ))}
        </div>
      ) : visibleFeedVideos.length === 0 ? (
        <div className="glass-card rounded-3xl p-10 text-center text-xs text-zinc-400">
          No videos match this filter yet. Try switching back to <strong>All Feed</strong> or adding a channel.
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {visibleFeedVideos.slice(0, 24).map((vid, idx) => {
            const evalReport = evaluateVideo(vid)
            const benefit = evalReport.benefitLevel
            const preset = BENEFIT_PRESETS[benefit]
            const blocked = vid.isShort && redGate.blocked
            return (
              <motion.article
                key={vid.videoId}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: Math.min(idx * 0.025, 0.25), duration: 0.3 }}
                className="glass-card group flex flex-col overflow-hidden rounded-2xl"
              >
                <div className="relative aspect-video overflow-hidden bg-black">
                  <img
                    src={vid.thumbnailUrl}
                    alt={vid.title}
                    loading="lazy"
                    className={`h-full w-full object-cover transition duration-500 group-hover:scale-105 ${
                      config.calmGrayscale
                        ? 'grayscale opacity-70 group-hover:opacity-95'
                        : 'opacity-90 group-hover:opacity-100'
                    }`}
                  />
                  <button
                    type="button"
                    disabled={blocked}
                    onClick={() => handleOpenVideo(vid.videoId, vid.title, vid.author, benefit)}
                    className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 backdrop-blur-[1px] transition duration-200 group-hover:opacity-100"
                  >
                    <span className="flex items-center gap-1.5 rounded-full bg-amber-300 px-4 py-1.5 text-xs font-semibold text-black shadow-xl">
                      <Play className="h-3.5 w-3.5 fill-current" />
                      {blocked ? 'Red Cap Reached' : 'Watch Here'}
                    </span>
                  </button>
                  <span
                    title={evalReport.reason}
                    className={`absolute left-2.5 top-2.5 rounded-full border px-2 py-0.5 text-[10px] font-semibold backdrop-blur-md ${preset.pillClass}`}
                  >
                    Val {evalReport.score} · {evalReport.multiplier}x
                  </span>
                </div>

                <div className="flex flex-1 flex-col justify-between p-3.5">
                  <button
                    type="button"
                    disabled={blocked}
                    onClick={() => handleOpenVideo(vid.videoId, vid.title, vid.author, benefit)}
                    className="text-left"
                  >
                    <h3 className="line-clamp-2 text-[13px] font-medium leading-snug text-zinc-100 transition group-hover:text-amber-200">
                      {vid.title}
                    </h3>
                  </button>
                  <p className="mt-1.5 line-clamp-1 text-[10px] text-zinc-500">
                    {evalReport.reason}
                  </p>
                  <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-zinc-500">
                    <span className="truncate font-medium text-zinc-400">{vid.author}</span>
                    <span className="shrink-0">
                      {vid.published ? new Date(vid.published).toLocaleDateString() : ''}
                    </span>
                  </div>
                </div>
              </motion.article>
            )
          })}
        </div>
      )}
        </>
      )}
    </div>
  )
}
