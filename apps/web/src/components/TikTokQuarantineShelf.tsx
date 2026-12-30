import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Flame,
  Lock,
  Maximize2,
  Monitor,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Shuffle,
  SlidersHorizontal,
  Smartphone,
  Square,
  Trash2,
  X,
} from 'lucide-react'
import type {
  ActiveSession,
  BenefitLevel,
  BudgetConfig,
  DailyLedger,
  DopamineTier,
  MediaItem,
} from '../types'
import {
  BENEFIT_PRESETS,
  formatMinutesHuman,
  getRedSubcapRemainingSec,
  isTierBlocked,
} from '../lib/budgetEngine'
import { fetchVerticalShortsFeed, parseTikTokUrl } from '../lib/youtube'
import {
  isNativeEmbedSupported,
  mountNativeEmbeddedSite,
  resizeNativeEmbeddedSite,
  unmountNativeEmbeddedSite,
} from '../lib/nativeEmbed'

interface VerticalReelItem {
  id: string
  kind: 'short' | 'tiktok'
  videoId: string
  title: string
  creator: string
  thumbnailUrl: string
  published: string
  benefitLevel: BenefitLevel
  itemId?: string
}

interface TikTokQuarantineShelfProps {
  config: BudgetConfig
  ledger: DailyLedger
  items: MediaItem[]
  activeSession: ActiveSession | null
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
  onUpdateSessionBenefit: (benefitLevel: BenefitLevel) => void
  onStopSession: () => void
  onJumpToBooks: () => void
}

function interleaveByCreator(buckets: VerticalReelItem[][]): VerticalReelItem[] {
  const result: VerticalReelItem[] = []
  const maxLen = buckets.reduce((m, b) => Math.max(m, b.length), 0)
  for (let i = 0; i < maxLen; i += 1) {
    for (const bucket of buckets) {
      if (bucket[i]) result.push(bucket[i])
    }
  }
  return result
}

function shuffleArray<T>(list: T[]): T[] {
  const copy = [...list]
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy
}

export function TikTokQuarantineShelf({
  config,
  ledger,
  items,
  activeSession,
  onAddItem,
  onUpdateItem,
  onDeleteItem,
  onStartSession,
  onUpdateSessionBenefit,
  onStopSession,
  onJumpToBooks,
}: TikTokQuarantineShelfProps) {
  const creators = useMemo(
    () => items.filter((i) => i.category === 'short_creator'),
    [items],
  )
  const savedTikToks = useMemo(
    () => items.filter((i) => i.category === 'tiktok_saved'),
    [items],
  )

  const [autoReels, setAutoReels] = useState<VerticalReelItem[]>([])
  const [loadingFeed, setLoadingFeed] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [filter, setFilter] = useState<'all' | 'entertainment' | 'balanced' | 'beneficial' | 'saved'>('all')
  const [reelOverrides, setReelOverrides] = useState<Record<string, BenefitLevel>>({})

  const [activeIndex, setActiveIndex] = useState(0)
  const [isPlayingInside, setIsPlayingInside] = useState(false)
  const [tiktokPlayerMode, setTiktokPlayerMode] = useState<'v1' | 'v2'>('v1')
  const [showDrawer, setShowDrawer] = useState(false)

  // Add creator form
  const [creatorInput, setCreatorInput] = useState('')
  const [creatorBenefit, setCreatorBenefit] = useState<BenefitLevel>('entertainment')

  // Paste TikTok form
  const [linkInput, setLinkInput] = useState('')
  const [noteInput, setNoteInput] = useState('')
  const [clipBenefit, setClipBenefit] = useState<BenefitLevel>('entertainment')

  const wheelLockRef = useRef<number>(0)
  const embedStageRef = useRef<HTMLDivElement | null>(null)
  const popupRef = useRef<Window | null>(null)
  const nativeEnv = isNativeEmbedSupported()
  const onStopRef = useRef(onStopSession)
  const nativeMountedRef = useRef(false)
  const popupOpenRef = useRef(false)
  const isPlayingInsideRef = useRef(false)
  onStopRef.current = onStopSession

  // Live Real TikTok Mini-App mode (default inside Tauri Desktop!)
  const [stageMode, setStageMode] = useState<'live_app' | 'curated'>(() =>
    isNativeEmbedSupported() ? 'live_app' : 'live_app',
  )
  const [liveTikTokUrl, setLiveTikTokUrl] = useState<string>('https://www.tiktok.com/foryou')
  const [liveAppWidth, setLiveAppWidth] = useState<'phone' | 'wide'>('wide')
  const [nativeMounted, setNativeMounted] = useState(false)
  const [popupOpen, setPopupOpen] = useState(false)
  const [embedError, setEmbedError] = useState<string | null>(null)
  nativeMountedRef.current = nativeMounted
  popupOpenRef.current = popupOpen
  isPlayingInsideRef.current = isPlayingInside

  const defaultRedMult = config.tierMultipliers.red
  const subcapLeftSec = getRedSubcapRemainingSec(ledger, config)
  const totalVaultBlocked = ledger.isLocked || ledger.remainingCreditsSec <= 0
  const redCapBlocked = subcapLeftSec <= 0

  const getRateForLevel = useCallback(
    (level: BenefitLevel) => {
      if (level === 'entertainment') {
        return {
          level,
          tier: 'red' as DopamineTier,
          mult: defaultRedMult,
          label: `${defaultRedMult}x Fun`,
          pillClass: BENEFIT_PRESETS.entertainment.pillClass,
        }
      }
      const p = BENEFIT_PRESETS[level]
      return {
        level,
        tier: p.tier,
        mult: p.multiplier,
        label: p.shortLabel,
        pillClass: p.pillClass,
      }
    },
    [defaultRedMult],
  )

  const loadNaturalFeed = useCallback(async () => {
    if (creators.length === 0) {
      setAutoReels([])
      return
    }
    setLoadingFeed(true)
    setErrorMsg(null)
    try {
      const results = await Promise.allSettled(
        creators.map(async (creator) => {
          const query = String(creator.metadata.channelId || creator.url || creator.title)
          const feed = await fetchVerticalShortsFeed(query)
          const level: BenefitLevel = creator.benefitLevel ?? 'entertainment'
          return feed.videos.slice(0, 10).map((v): VerticalReelItem => ({
            id: `short-${v.videoId}`,
            kind: 'short',
            videoId: v.videoId,
            title: v.title,
            creator: creator.title,
            thumbnailUrl: v.thumbnailUrl || `https://i.ytimg.com/vi/${v.videoId}/oar2.jpg`,
            published: v.published,
            benefitLevel: level,
          }))
        }),
      )

      const buckets: VerticalReelItem[][] = []
      const seen = new Set<string>()
      for (const r of results) {
        if (r.status === 'fulfilled') {
          const deduped = r.value.filter((reel) => {
            if (seen.has(reel.videoId)) return false
            seen.add(reel.videoId)
            return true
          })
          if (deduped.length > 0) buckets.push(deduped)
        }
      }

      const interleaved = interleaveByCreator(buckets)
      setAutoReels(interleaved)
      setActiveIndex(0)
      if (interleaved.length === 0) {
        setErrorMsg('Could not load live vertical feed right now. Try Refresh.')
      }
    } finally {
      setLoadingFeed(false)
    }
  }, [creators])

  const creatorsKey = creators.map((c) => `${c.id}:${c.benefitLevel ?? 'entertainment'}`).join('|')
  useEffect(() => {
    void loadNaturalFeed()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [creatorsKey])

  // Merge auto-loaded vertical feed + any user-pasted TikTok clips
  const combinedReels = useMemo<VerticalReelItem[]>(() => {
    const pasted: VerticalReelItem[] = []
    for (const clip of savedTikToks) {
      const videoId = String(clip.metadata.videoId || '')
      if (!videoId) continue
      pasted.push({
        id: `tiktok-${clip.id}`,
        kind: 'tiktok',
        videoId,
        title: clip.title,
        creator: clip.subtitle,
        thumbnailUrl: '',
        published: clip.createdAt,
        benefitLevel: clip.benefitLevel ?? 'entertainment',
        itemId: clip.id,
      })
    }

    if (filter === 'saved') return pasted
    const all = [...pasted, ...autoReels]
    if (filter === 'all') return all
    return all.filter((r) => (reelOverrides[r.id] ?? r.benefitLevel) === filter)
  }, [autoReels, savedTikToks, filter, reelOverrides])

  useEffect(() => {
    if (activeIndex >= combinedReels.length) {
      setActiveIndex(Math.max(0, combinedReels.length - 1))
    }
  }, [combinedReels.length, activeIndex])

  const activeReel = combinedReels[activeIndex] ?? null
  const activeBenefit: BenefitLevel = activeReel
    ? (reelOverrides[activeReel.id] ?? activeReel.benefitLevel)
    : 'entertainment'
  const activeRate = getRateForLevel(activeBenefit)
  const activeReelBlocked = isTierBlocked(ledger, config, activeRate.tier)

  // Hard lockout enforcement if timer expires mid-reel or inside Live TikTok App
  useEffect(() => {
    if (!isPlayingInside || !activeReel) return
    if (activeReelBlocked.blocked) {
      setIsPlayingInside(false)
      onStopSession()
    }
  }, [isPlayingInside, activeReel, activeReelBlocked.blocked, onStopSession])

  // Hard lockout / Red Cap enforcement for Live TikTok Mini-App (native WebView + browser popup)
  useEffect(() => {
    if (!nativeMounted && !popupOpen) return
    if (totalVaultBlocked || redCapBlocked) {
      if (nativeMounted) {
        void unmountNativeEmbeddedSite()
        setNativeMounted(false)
      }
      if (popupRef.current && !popupRef.current.closed) {
        popupRef.current.close()
      }
      popupRef.current = null
      setPopupOpen(false)
      onStopSession()
    }
  }, [nativeMounted, popupOpen, totalVaultBlocked, redCapBlocked, onStopSession])

  // Unmount native WebView cleanly when leaving Live TikTok mode or switching tabs
  useEffect(() => {
    if (stageMode !== 'live_app' && nativeMounted) {
      void unmountNativeEmbeddedSite()
      setNativeMounted(false)
      onStopSession()
    }
  }, [stageMode, nativeMounted, onStopSession])

  useEffect(() => {
    return () => {
      if (isNativeEmbedSupported()) {
        void unmountNativeEmbeddedSite()
      }
      if (popupRef.current && !popupRef.current.closed) {
        popupRef.current.close()
      }
      if (nativeMountedRef.current || popupOpenRef.current || isPlayingInsideRef.current) {
        onStopRef.current()
      }
    }
  }, [])

  // Keep native TikTok WebView aligned to the stage rect on resize/scroll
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
  }, [nativeMounted, liveAppWidth, showDrawer])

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

  const handleLaunchLiveTikTok = async (overrideUrl?: string) => {
    const targetUrl = overrideUrl ?? liveTikTokUrl
    setEmbedError(null)
    if (totalVaultBlocked || redCapBlocked) {
      setEmbedError(
        totalVaultBlocked
          ? 'Daily entertainment vault reached 0:00.'
          : `Red cheap-dopamine cap (${config.redSubcapMinutes}m) reached.`,
      )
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
        setLiveTikTokUrl(targetUrl)
        setNativeMounted(true)
        onStartSession(
          'hub_tiktok',
          'red',
          'Live TikTok Mini-App',
          undefined,
          false,
          'entertainment',
          defaultRedMult,
        )
      } catch (err) {
        setEmbedError(err instanceof Error ? err.message : 'Failed to mount native TikTok WebView')
      }
      return
    }

    // Browser Mode fallback: managed phone-sized real TikTok mini-window with auto-timer & force close
    const left = Math.max(40, Math.round(window.screenX + window.outerWidth - 460))
    const top = Math.max(40, Math.round(window.screenY + 60))
    const popup = window.open(
      targetUrl,
      'sanctuary_tiktok_mini',
      `width=430,height=780,left=${left},top=${top},resizable=yes,scrollbars=yes`,
    )
    if (!popup) {
      setEmbedError('Popup blocked — allow popups for localhost:5173 or run the native Sanctuary Desktop app (npm run desktop).')
      return
    }
    popupRef.current = popup
    setLiveTikTokUrl(targetUrl)
    setPopupOpen(true)
    onStartSession(
      'hub_tiktok',
      'red',
      'TikTok Mini-Window',
      undefined,
      false,
      'entertainment',
      defaultRedMult,
    )
  }

  const handleCloseLiveTikTok = async () => {
    if (nativeMounted) {
      await unmountNativeEmbeddedSite()
      setNativeMounted(false)
    }
    if (popupRef.current && !popupRef.current.closed) {
      popupRef.current.close()
    }
    popupRef.current = null
    setPopupOpen(false)
    onStopSession()
  }

  const goToReel = useCallback(
    (targetIdx: number, autoPlayIfActive = true) => {
      if (combinedReels.length === 0) return
      const clamped = Math.max(0, Math.min(combinedReels.length - 1, targetIdx))
      const reel = combinedReels[clamped]
      setActiveIndex(clamped)
      setErrorMsg(null)

      if (autoPlayIfActive && isPlayingInside && reel) {
        const level = reelOverrides[reel.id] ?? reel.benefitLevel
        const rate = getRateForLevel(level)
        const gate = isTierBlocked(ledger, config, rate.tier)
        if (gate.blocked) {
          setIsPlayingInside(false)
          onStopSession()
          setErrorMsg(gate.reason ?? 'Locked')
          return
        }
        onStartSession(
          'hub_tiktok',
          rate.tier,
          reel.title,
          reel.itemId,
          false,
          rate.level,
          rate.mult,
        )
      }
    },
    [combinedReels, isPlayingInside, reelOverrides, getRateForLevel, ledger, config, onStopSession, onStartSession],
  )

  const handlePlayActive = () => {
    if (!activeReel) return
    if (activeReelBlocked.blocked) {
      setErrorMsg(activeReelBlocked.reason ?? 'Locked')
      return
    }
    setErrorMsg(null)
    setIsPlayingInside(true)
    onStartSession(
      'hub_tiktok',
      activeRate.tier,
      activeReel.title,
      activeReel.itemId,
      false,
      activeRate.level,
      activeRate.mult,
    )
  }

  const handlePauseReel = () => {
    setIsPlayingInside(false)
    onStopSession()
  }

  const handleShuffle = () => {
    setAutoReels((prev) => shuffleArray(prev))
    setActiveIndex(0)
  }

  const handleCycleActiveRate = () => {
    if (!activeReel) return
    const cycle: BenefitLevel[] = ['entertainment', 'balanced', 'beneficial']
    const next = cycle[(cycle.indexOf(activeBenefit) + 1) % cycle.length]
    const nextRate = getRateForLevel(next)
    const gate = isTierBlocked(ledger, config, nextRate.tier)
    if (gate.blocked) {
      setErrorMsg(gate.reason ?? 'That tier is currently locked.')
      return
    }
    setReelOverrides((prev) => ({ ...prev, [activeReel.id]: next }))
    if (activeReel.itemId) {
      onUpdateItem(activeReel.itemId, {
        benefitLevel: next,
        tier: nextRate.tier,
      })
    }
    if (isPlayingInside) {
      onUpdateSessionBenefit(next)
    }
  }

  // Keyboard ↑ / ↓ navigation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (combinedReels.length === 0) return
      if (e.key === 'ArrowDown' || e.key === 'j') {
        e.preventDefault()
        goToReel(activeIndex + 1, true)
      } else if (e.key === 'ArrowUp' || e.key === 'k') {
        e.preventDefault()
        goToReel(activeIndex - 1, true)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [combinedReels.length, activeIndex, goToReel])

  // Gentle mouse-wheel reel switching
  const handleStageWheel = (e: React.WheelEvent) => {
    const now = Date.now()
    if (now - wheelLockRef.current < 480) return
    if (Math.abs(e.deltaY) < 28) return
    wheelLockRef.current = now
    if (e.deltaY > 0) goToReel(activeIndex + 1, true)
    else goToReel(activeIndex - 1, true)
  }

  const handleAddCreator = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!creatorInput.trim()) return
    setLoadingFeed(true)
    setErrorMsg(null)
    try {
      const feed = await fetchVerticalShortsFeed(creatorInput)
      const exists = creators.some((c) => c.metadata.channelId === feed.channelId)
      if (!exists) {
        const rate = getRateForLevel(creatorBenefit)
        onAddItem({
          category: 'short_creator',
          title: feed.channelTitle,
          subtitle: `${rate.label} · Vertical Shorts`,
          url: `https://www.youtube.com/channel/${feed.channelId}`,
          thumbnailUrl: feed.videos[0]?.thumbnailUrl ?? '',
          tier: rate.tier,
          benefitLevel: creatorBenefit,
          status: 'queued',
          progressCurrent: 0,
          progressTotal: 0,
          notes: '',
          metadata: { channelId: feed.channelId },
        })
      }
      setCreatorInput('')
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not add creator Shorts feed')
    } finally {
      setLoadingFeed(false)
    }
  }

  const handleSaveTikToks = (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMsg(null)
    const lines = linkInput
      .split(/[\r\n\s]+/)
      .map((l) => l.trim())
      .filter(Boolean)
    if (lines.length === 0) return

    let added = 0
    for (const line of lines) {
      const parsed = parseTikTokUrl(line)
      if (!parsed || !parsed.videoId) continue
      const rate = getRateForLevel(clipBenefit)
      onAddItem({
        category: 'tiktok_saved',
        title:
          lines.length === 1 && noteInput.trim()
            ? noteInput.trim()
            : `TikTok by ${parsed.author}`,
        subtitle: parsed.author,
        url: parsed.cleanUrl,
        thumbnailUrl: '',
        tier: rate.tier,
        benefitLevel: clipBenefit,
        status: 'queued',
        progressCurrent: 0,
        progressTotal: 0,
        notes: '',
        metadata: { videoId: parsed.videoId, embedUrl: parsed.embedUrl },
      })
      added += 1
    }
    if (added === 0) {
      setErrorMsg('Paste a valid tiktok.com/@user/video/... URL.')
      return
    }
    setLinkInput('')
    setNoteInput('')
    setFilter('saved')
    setActiveIndex(0)
  }

  if (totalVaultBlocked) {
    return (
      <div className="glass-panel rounded-3xl border-rose-500/30 p-10 text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-rose-400/30 bg-rose-500/15 text-rose-400">
          <Lock className="h-6 w-6" />
        </div>
        <h2 className="font-display mt-4 text-3xl font-medium text-white">
          Vertical Feed Sealed
        </h2>
        <p className="mx-auto mt-2 max-w-md text-sm text-zinc-400">
          Your daily entertainment vault hit 0:00. Books & Study items remain open at 0x.
        </p>
        <button
          type="button"
          onClick={onJumpToBooks}
          className="mt-6 rounded-full bg-emerald-500/20 px-5 py-2.5 text-xs font-semibold text-emerald-100 ring-1 ring-emerald-400/40"
        >
          Open Bookmarks & Books (0x Free)
        </button>
      </div>
    )
  }

  const embedSrc = activeReel
    ? activeReel.kind === 'short'
      ? `https://www.youtube-nocookie.com/embed/${activeReel.videoId}?autoplay=1&loop=1&playlist=${activeReel.videoId}&playsinline=1&rel=0&modestbranding=1`
      : tiktokPlayerMode === 'v1'
        ? `https://www.tiktok.com/player/v1/${activeReel.videoId}?music_info=1&description=1`
        : `https://www.tiktok.com/embed/v2/${activeReel.videoId}`
    : ''

  return (
    <div className="space-y-4">
      {/* Compact Feed-First Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.22em] text-rose-300/85">
            <Flame className="h-3 w-3" />{' '}
            {stageMode === 'live_app'
              ? nativeEnv
                ? 'Native WebView2 · Real TikTok Inside App'
                : 'Real TikTok Mini-App · Controlled Window'
              : 'Natural Live Vertical Feed · In-App'}
          </span>
          <h1 className="font-display mt-0.5 text-3xl font-medium text-white sm:text-4xl">
            {stageMode === 'live_app' ? 'TikTok Mini-App' : 'Vertical Reels'}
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
                  ? 'bg-rose-500/30 text-rose-100 ring-1 ring-rose-400/40'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              Live TikTok App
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
              Curated Reels
            </button>
          </div>

          <span className="rounded-full border border-rose-400/30 bg-rose-950/35 px-3 py-1.5 text-[11px] font-semibold text-rose-200">
            Red Cap: <span className="font-mono-num">{formatMinutesHuman(subcapLeftSec)}</span>
          </span>

          {stageMode === 'curated' && (
            <>
              <button
                type="button"
                onClick={handleShuffle}
                className="flex items-center gap-1.5 rounded-full border border-white/10 bg-black/45 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-white/25"
                title="Shuffle feed"
              >
                <Shuffle className="h-3.5 w-3.5" /> Shuffle
              </button>
              <button
                type="button"
                onClick={() => void loadNaturalFeed()}
                disabled={loadingFeed}
                className="flex items-center gap-1.5 rounded-full border border-white/10 bg-black/45 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-white/25 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingFeed ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => setShowDrawer((v) => !v)}
                className="flex items-center gap-1.5 rounded-full bg-rose-500/20 px-3.5 py-1.5 text-xs font-semibold text-rose-100 ring-1 ring-rose-400/35 hover:bg-rose-500/30"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Creators
              </button>
            </>
          )}
        </div>
      </div>

      {/* Mode 1: Real Live TikTok Mini-App inside Sanctuary */}
      {stageMode === 'live_app' && (
        <div className="space-y-3">
          {/* Control Strip */}
          <div className="glass-panel flex flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['For You', 'https://www.tiktok.com/foryou'],
                  ['Following', 'https://www.tiktok.com/following'],
                  ['Explore', 'https://www.tiktok.com/explore'],
                ] as const
              ).map(([label, url]) => (
                <button
                  key={url}
                  type="button"
                  onClick={() => {
                    setLiveTikTokUrl(url)
                    if (nativeMounted || popupOpen) {
                      void handleLaunchLiveTikTok(url)
                    }
                  }}
                  className={`rounded-full px-3 py-1 text-[11px] font-medium transition ${
                    liveTikTokUrl === url
                      ? 'bg-rose-500/25 text-rose-100 ring-1 ring-rose-400/35'
                      : 'bg-white/[0.05] text-zinc-400 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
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

              <span className="rounded-full border border-rose-400/30 bg-rose-500/15 px-2.5 py-1 text-[10px] font-semibold text-rose-200">
                {defaultRedMult}x Drain
              </span>

              {nativeMounted || popupOpen ? (
                <div className="flex items-center gap-1.5">
                  {nativeMounted && (
                    <button
                      type="button"
                      onClick={() => void handleLaunchLiveTikTok(liveTikTokUrl)}
                      className="flex items-center gap-1 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/20"
                    >
                      <RefreshCw className="h-3 w-3" />
                      Reload
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleCloseLiveTikTok()}
                    className="flex items-center gap-1.5 rounded-full bg-rose-500 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-400"
                  >
                    <Square className="h-3 w-3 fill-current" />
                    Close TikTok
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={redCapBlocked}
                  onClick={() => void handleLaunchLiveTikTok()}
                  className="flex items-center gap-1.5 rounded-full bg-rose-500 px-4 py-1.5 text-xs font-semibold text-white shadow-lg transition hover:bg-rose-400 disabled:opacity-40"
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  {nativeEnv ? 'Mount Live TikTok' : 'Open TikTok Mini-Window'}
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

          {/* Embedded TikTok Stage Container */}
          <div className="flex justify-center">
            <div
              ref={embedStageRef}
              className={`glass-panel relative min-h-[660px] overflow-hidden rounded-[1.75rem] border-rose-500/25 bg-[#08090c] transition-all ${
                liveAppWidth === 'phone' ? 'w-full max-w-[430px]' : 'w-full'
              }`}
            >
              {redCapBlocked ? (
                <div className="flex h-[660px] flex-col items-center justify-center gap-4 p-8 text-center">
                  <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-rose-400/30 bg-rose-500/15 text-rose-300">
                    <Lock className="h-7 w-7" />
                  </div>
                  <h2 className="font-display text-4xl text-white">Red Cap Reached</h2>
                  <p className="max-w-sm text-sm text-zinc-400">
                    Your {config.redSubcapMinutes} min/day TikTok allowance is finished. Switch to
                    Curated Useful Reels (0.5x) or Books (0x Free).
                  </p>
                  <button
                    type="button"
                    onClick={() => setStageMode('curated')}
                    className="rounded-full bg-teal-400/20 px-5 py-2.5 text-xs font-semibold text-teal-100 ring-1 ring-teal-300/35"
                  >
                    Switch to Curated Reels (0.5x)
                  </button>
                </div>
              ) : nativeEnv ? (
                <div className="flex h-[660px] flex-col items-center justify-center gap-4 p-8 text-center">
                  {nativeMounted ? (
                    <>
                      <RefreshCw className="h-6 w-6 animate-spin text-rose-400" />
                      <p className="text-xs text-zinc-400">
                        Live TikTok WebView2 active above · Sanctuary controls timer ({defaultRedMult}x) & closes automatically at lockout.
                      </p>
                    </>
                  ) : (
                    <>
                      <div className="flex h-16 w-16 items-center justify-center rounded-3xl border border-rose-400/30 bg-rose-500/15 text-rose-300">
                        <Monitor className="h-7 w-7" />
                      </div>
                      <h2 className="font-display text-4xl text-white">
                        Real TikTok, Inside Sanctuary
                      </h2>
                      <p className="max-w-md text-xs leading-relaxed text-zinc-400">
                        Powered by native Windows WebView2 — zero TikTok API required. Sign in to
                        your real TikTok account once inside this frame; Sanctuary keeps your
                        cookies and enforces your <strong className="text-rose-300">{defaultRedMult}x</strong>{' '}
                        drain rate and <strong className="text-white">{config.redSubcapMinutes}m Red Cap</strong>.
                      </p>
                      <button
                        type="button"
                        onClick={() => void handleLaunchLiveTikTok()}
                        className="flex items-center gap-2 rounded-full bg-rose-500 px-6 py-3 text-xs font-semibold text-white shadow-xl transition hover:bg-rose-400"
                      >
                        <Play className="h-4 w-4 fill-current" />
                        Launch Live TikTok Inside Sanctuary
                      </button>
                    </>
                  )}
                </div>
              ) : (
                <div className="flex h-[660px] flex-col items-center justify-center gap-5 p-8 text-center">
                  <div className="flex h-16 w-16 items-center justify-center rounded-3xl border border-rose-400/30 bg-rose-500/15 text-rose-300">
                    <Flame className="h-8 w-8" />
                  </div>
                  <div className="max-w-lg space-y-2">
                    <h2 className="font-display text-4xl text-white">
                      Run Real TikTok Inside Sanctuary
                    </h2>
                    <p className="text-xs leading-relaxed text-zinc-400">
                      Normal Chrome/Edge tabs block embedding <code className="text-zinc-200">tiktok.com</code>{' '}
                      inside an <code className="text-zinc-200">&lt;iframe&gt;</code> for security. You
                      have two real ways to run TikTok with zero API right now:
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-center gap-3">
                    {popupOpen ? (
                      <button
                        type="button"
                        onClick={() => void handleCloseLiveTikTok()}
                        className="flex items-center gap-2 rounded-full bg-rose-500 px-6 py-3 text-xs font-semibold text-white hover:bg-rose-400"
                      >
                        <Square className="h-3.5 w-3.5 fill-current" />
                        Close Active TikTok Window
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleLaunchLiveTikTok()}
                        className="flex items-center gap-2 rounded-full bg-rose-500 px-6 py-3 text-xs font-semibold text-white shadow-xl transition hover:bg-rose-400"
                      >
                        <ExternalLink className="h-4 w-4" />
                        Launch Controlled TikTok Mini-Window ({defaultRedMult}x)
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setStageMode('curated')}
                      className="rounded-full border border-white/15 bg-white/10 px-5 py-3 text-xs font-semibold text-white hover:bg-white/20"
                    >
                      Use Embedded Curated Reels (60)
                    </button>
                  </div>

                  <div className="mt-2 max-w-lg rounded-2xl border border-amber-300/20 bg-amber-950/20 p-4 text-left text-xs text-amber-100/85">
                    <div className="font-semibold text-amber-200">
                      Want TikTok literally inside this exact box?
                    </div>
                    <p className="mt-1 leading-relaxed text-zinc-300">
                      Run Sanctuary&apos;s native Windows Desktop App (Tauri v2 Multi-WebView) using{' '}
                      <code className="rounded bg-black/50 px-1.5 py-0.5 text-amber-200">
                        npm run desktop
                      </code>{' '}
                      in <code className="text-zinc-200">d:\Entertainment Hub</code>. It mounts the
                      real <code className="text-zinc-200">tiktok.com</code> right inside this panel
                      with persistent login and automatic lockout termination.
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Mode 2: Existing Natural Curated Vertical Reels */}
      {stageMode === 'curated' && (
        <>

      {/* Collapsible Creators & Optional TikTok Paste Drawer */}
      <AnimatePresence>
        {showDrawer && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden"
          >
            <div className="grid gap-4 pb-1 md:grid-cols-2">
              <div className="glass-panel space-y-3 rounded-3xl p-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-white">Live Feed Creators ({creators.length})</h3>
                  <button type="button" onClick={() => setShowDrawer(false)} className="text-zinc-500 hover:text-white">
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <form onSubmit={handleAddCreator} className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={creatorInput}
                    onChange={(e) => setCreatorInput(e.target.value)}
                    placeholder="@handle or channel URL..."
                    className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white placeholder-zinc-500"
                  />
                  <select
                    value={creatorBenefit}
                    onChange={(e) => setCreatorBenefit(e.target.value as BenefitLevel)}
                    className="rounded-xl border border-white/10 bg-black/50 px-2.5 py-2 text-xs text-white"
                  >
                    <option value="entertainment" className="bg-[#0d0f12]">{defaultRedMult}x Entertainment</option>
                    <option value="balanced" className="bg-[#0d0f12]">1.0x Balanced</option>
                    <option value="beneficial" className="bg-[#0d0f12]">0.5x Useful</option>
                  </select>
                  <button
                    type="submit"
                    disabled={loadingFeed}
                    className="flex items-center gap-1 rounded-xl bg-rose-500/25 px-3 py-2 text-xs font-semibold text-rose-100 ring-1 ring-rose-400/35"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add
                  </button>
                </form>

                <div className="flex flex-wrap gap-1.5">
                  {creators.map((c) => {
                    const b: BenefitLevel = c.benefitLevel ?? 'entertainment'
                    const r = getRateForLevel(b)
                    return (
                      <div
                        key={c.id}
                        className="flex items-center gap-1.5 rounded-full border border-white/10 bg-black/45 px-2.5 py-1 text-[11px] text-zinc-200"
                      >
                        <span>{c.title}</span>
                        <button
                          type="button"
                          onClick={() => {
                            const cycle: BenefitLevel[] = ['entertainment', 'balanced', 'beneficial']
                            const next = cycle[(cycle.indexOf(b) + 1) % cycle.length]
                            const nr = getRateForLevel(next)
                            onUpdateItem(c.id, { benefitLevel: next, tier: nr.tier })
                          }}
                          className={`rounded-full border px-1.5 py-0.5 text-[9px] font-semibold ${r.pillClass}`}
                        >
                          {r.mult}x
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteItem(c.id)}
                          className="text-zinc-500 hover:text-rose-400"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    )
                  })}
                </div>
              </div>

              <div className="glass-panel space-y-3 rounded-3xl p-4">
                <h3 className="text-xs font-semibold text-white">Optional: Paste Specific TikTok URLs</h3>
                <form onSubmit={handleSaveTikToks} className="space-y-2">
                  <textarea
                    rows={2}
                    value={linkInput}
                    onChange={(e) => setLinkInput(e.target.value)}
                    placeholder="https://www.tiktok.com/@creator/video/..."
                    className="w-full rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white placeholder-zinc-500"
                  />
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={noteInput}
                      onChange={(e) => setNoteInput(e.target.value)}
                      placeholder="Label (optional)"
                      className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white placeholder-zinc-500"
                    />
                    <select
                      value={clipBenefit}
                      onChange={(e) => setClipBenefit(e.target.value as BenefitLevel)}
                      className="rounded-xl border border-white/10 bg-black/50 px-2.5 py-2 text-xs text-white"
                    >
                      <option value="entertainment" className="bg-[#0d0f12]">{defaultRedMult}x Fun</option>
                      <option value="balanced" className="bg-[#0d0f12]">1.0x Useful</option>
                      <option value="beneficial" className="bg-[#0d0f12]">0.5x Learn</option>
                    </select>
                    <button
                      type="submit"
                      className="rounded-xl bg-white/10 px-3.5 py-2 text-xs font-semibold text-white ring-1 ring-white/15 hover:bg-white/20"
                    >
                      Save
                    </button>
                  </div>
                </form>

                {/* Quick Timed Box Buttons */}
                <div className="flex items-center gap-2 pt-1">
                  <span className="text-[10px] uppercase tracking-wider text-zinc-500">Time Box:</span>
                  {[5, 10, 15].map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      disabled={redCapBlocked}
                      onClick={() =>
                        onStartSession('hub_tiktok', 'red', `Reels ${mins}m box`, undefined, false, 'entertainment', defaultRedMult)
                      }
                      className="rounded-full border border-rose-400/30 bg-rose-500/10 px-2.5 py-1 text-[10px] font-semibold text-rose-200 hover:bg-rose-500/20 disabled:opacity-40"
                    >
                      {mins}m (-{Math.round(mins * defaultRedMult)}m)
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Filter Pills */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            ['all', `For You (${autoReels.length + savedTikToks.length})`],
            ['entertainment', `Entertainment · ${defaultRedMult}x`],
            ['balanced', 'Balanced · 1.0x'],
            ['beneficial', 'Useful · 0.5x'],
            ['saved', `Saved TikToks (${savedTikToks.length})`],
          ] as const
        ).map(([val, label]) => (
          <button
            key={val}
            type="button"
            onClick={() => {
              setFilter(val)
              setActiveIndex(0)
            }}
            className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
              filter === val
                ? 'bg-white/15 text-white ring-1 ring-white/20'
                : 'border border-white/[0.07] bg-black/40 text-zinc-400 hover:text-white'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {errorMsg && (
        <div className="flex items-center gap-2 rounded-2xl border border-rose-500/30 bg-rose-950/35 px-4 py-2.5 text-xs text-rose-200">
          <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
          {errorMsg}
        </div>
      )}

      {/* Centered Natural 9:16 Vertical Stage + Floating Rail */}
      <div
        onWheel={handleStageWheel}
        className="flex flex-col items-center justify-center gap-4 py-1 sm:flex-row sm:items-center"
      >
        {/* 9:16 Stage Frame */}
        <div className="glass-panel relative h-[min(74vh,650px)] w-full max-w-[376px] overflow-hidden rounded-[2rem] border-white/10 bg-black shadow-[0_30px_90px_-24px_rgba(0,0,0,0.95)]">
          {loadingFeed && combinedReels.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
              <RefreshCw className="h-7 w-7 animate-spin text-rose-300" />
              <p className="text-xs text-zinc-400">Loading your natural live vertical feed...</p>
            </div>
          ) : !activeReel ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
              <Flame className="h-8 w-8 text-rose-400/70" />
              <p className="font-display text-2xl text-white">No clips in this filter</p>
              <button
                type="button"
                onClick={() => setFilter('all')}
                className="rounded-full bg-white/10 px-4 py-2 text-xs font-medium text-white hover:bg-white/20"
              >
                Show All Reels
              </button>
            </div>
          ) : (
            <AnimatePresence mode="wait">
              <motion.div
                key={activeReel.id}
                initial={{ opacity: 0.4, y: 24 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0.4, y: -24 }}
                transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                className="relative h-full w-full bg-black"
              >
                {activeReelBlocked.blocked ? (
                  <div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center">
                    <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-rose-400/30 bg-rose-500/15 text-rose-300">
                      <Lock className="h-6 w-6" />
                    </div>
                    <h3 className="font-display text-3xl text-white">Red Cap Reached</h3>
                    <p className="text-xs text-zinc-400">{activeReelBlocked.reason}</p>
                    <button
                      type="button"
                      onClick={() => {
                        setFilter('beneficial')
                        setActiveIndex(0)
                      }}
                      className="rounded-full bg-teal-400/20 px-4 py-2 text-xs font-semibold text-teal-100 ring-1 ring-teal-300/35"
                    >
                      Switch to Useful Shorts (0.5x)
                    </button>
                  </div>
                ) : isPlayingInside ? (
                  <div className="relative h-full w-full">
                    <iframe
                      key={`${activeReel.id}-${tiktokPlayerMode}`}
                      src={embedSrc}
                      title={activeReel.title}
                      className="h-full w-full border-0"
                      allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
                      allowFullScreen
                    />
                    {activeReel.kind === 'tiktok' && (
                      <button
                        type="button"
                        onClick={() => setTiktokPlayerMode((m) => (m === 'v1' ? 'v2' : 'v1'))}
                        className="absolute right-3 top-3 rounded-full border border-white/15 bg-black/70 px-2.5 py-1 text-[10px] font-medium text-zinc-200 backdrop-blur-md"
                      >
                        {tiktokPlayerMode === 'v1' ? 'Alt Player' : 'Main Player'}
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="relative h-full w-full">
                    {activeReel.thumbnailUrl ? (
                      <img
                        src={activeReel.thumbnailUrl}
                        alt={activeReel.title}
                        onError={(e) => {
                          const img = e.currentTarget
                          if (!img.src.includes('hqdefault')) {
                            img.src = `https://i.ytimg.com/vi/${activeReel.videoId}/hqdefault.jpg`
                          }
                        }}
                        className={`h-full w-full object-cover ${
                          config.calmGrayscale ? 'grayscale opacity-75' : 'opacity-90'
                        }`}
                      />
                    ) : (
                      <div className="h-full w-full bg-gradient-to-br from-rose-950/60 via-[#0d0f14] to-black" />
                    )}

                    {/* Atmospheric readability gradient */}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black via-black/25 to-black/35"
                    />

                    {/* Top status badge */}
                    <div className="absolute inset-x-4 top-4 flex items-center justify-between">
                      <span className={`rounded-full border px-2.5 py-1 text-[10px] font-semibold backdrop-blur-md ${activeRate.pillClass}`}>
                        {activeRate.label}
                      </span>
                      <span className="rounded-full bg-black/60 px-2.5 py-1 text-[10px] font-medium text-zinc-300 backdrop-blur-md">
                        {activeReel.kind === 'tiktok' ? 'TikTok' : 'Live Short'}
                      </span>
                    </div>

                    {/* Center Play CTA */}
                    <button
                      type="button"
                      onClick={handlePlayActive}
                      aria-label="Play reel inside Sanctuary"
                      className="absolute inset-0 flex items-center justify-center"
                    >
                      <span className="flex h-16 w-16 items-center justify-center rounded-full border border-white/30 bg-black/55 text-white shadow-2xl backdrop-blur-md transition hover:scale-105 hover:bg-rose-500">
                        <Play className="h-7 w-7 fill-current pl-0.5" />
                      </span>
                    </button>

                    {/* Bottom TikTok-style Caption Overlay */}
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 p-5">
                      <div className="text-xs font-semibold text-amber-200">
                        @{activeReel.creator.replace(/\s+/g, '')}
                      </div>
                      <h2 className="mt-1 line-clamp-2 text-sm font-medium leading-snug text-white">
                        {activeReel.title}
                      </h2>
                      <p className="mt-1.5 text-[10px] text-zinc-400">
                        Scroll or press ↑ / ↓ to browse next reel
                      </p>
                    </div>
                  </div>
                )}
              </motion.div>
            </AnimatePresence>
          )}
        </div>

        {/* Floating TikTok-Style Right Action Rail */}
        {combinedReels.length > 0 && (
          <div className="flex flex-row items-center gap-3 sm:flex-col">
            <button
              type="button"
              disabled={activeIndex <= 0}
              onClick={() => goToReel(activeIndex - 1, true)}
              className="glass-card flex h-11 w-11 items-center justify-center rounded-full text-zinc-100 disabled:opacity-30"
              title="Previous reel (↑)"
            >
              <ChevronUp className="h-5 w-5" />
            </button>

            <span className="font-mono-num text-[11px] text-zinc-400">
              {activeIndex + 1}/{combinedReels.length}
            </span>

            <button
              type="button"
              disabled={activeIndex >= combinedReels.length - 1}
              onClick={() => goToReel(activeIndex + 1, true)}
              className="glass-card flex h-11 w-11 items-center justify-center rounded-full text-zinc-100 disabled:opacity-30"
              title="Next reel (↓)"
            >
              <ChevronDown className="h-5 w-5" />
            </button>

            <div className="hidden h-px w-6 bg-white/10 sm:block" />

            <button
              type="button"
              onClick={handleCycleActiveRate}
              className={`flex h-11 w-11 flex-col items-center justify-center rounded-full border text-[10px] font-semibold transition ${activeRate.pillClass}`}
              title="Click to override drain rate for this reel"
            >
              {activeRate.mult}x
            </button>

            {isPlayingInside || activeSession?.sourceType === 'hub_tiktok' ? (
              <button
                type="button"
                onClick={handlePauseReel}
                className="flex h-11 w-11 items-center justify-center rounded-full border border-rose-400/40 bg-rose-500/20 text-rose-200 hover:bg-rose-500/30"
                title="Pause & stop timer"
              >
                <Pause className="h-4.5 w-4.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handlePlayActive}
                disabled={activeReelBlocked.blocked}
                className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white hover:bg-white/20 disabled:opacity-30"
                title="Play reel"
              >
                <Play className="h-4.5 w-4.5 fill-current pl-0.5" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Subtle Up-Next Preview Strip */}
      {combinedReels.length > 1 && (
        <div className="mx-auto max-w-2xl pt-1">
          <div className="mb-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-zinc-500">
            Up Next in Your Natural Feed
          </div>
          <div className="flex gap-2.5 overflow-x-auto pb-2">
            {combinedReels
              .slice(activeIndex + 1, activeIndex + 7)
              .map((reel, offset) => {
                const targetIdx = activeIndex + 1 + offset
                const r = getRateForLevel(reelOverrides[reel.id] ?? reel.benefitLevel)
                return (
                  <button
                    key={reel.id}
                    type="button"
                    onClick={() => goToReel(targetIdx, isPlayingInside)}
                    className="glass-card flex w-44 shrink-0 items-center gap-2.5 rounded-2xl p-2 text-left transition hover:border-white/25"
                  >
                    <div className="h-14 w-10 shrink-0 overflow-hidden rounded-lg bg-black">
                      {reel.thumbnailUrl ? (
                        <img
                          src={reel.thumbnailUrl}
                          alt=""
                          className={`h-full w-full object-cover ${config.calmGrayscale ? 'grayscale opacity-70' : ''}`}
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center bg-rose-950/60">
                          <Flame className="h-3.5 w-3.5 text-rose-400" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="line-clamp-2 text-[11px] font-medium leading-tight text-zinc-100">
                        {reel.title}
                      </div>
                      <div className="mt-0.5 truncate text-[10px] text-zinc-500">
                        {reel.creator} · {r.mult}x
                      </div>
                    </div>
                  </button>
                )
              })}
          </div>
        </div>
      )}
        </>
      )}
    </div>
  )
}
