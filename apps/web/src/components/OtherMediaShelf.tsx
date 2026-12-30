import { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Copy,
  ExternalLink,
  Gamepad2,
  Globe,
  Loader2,
  Lock,
  Newspaper,
  Play,
  Plus,
  Search,
  Sparkles,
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
  MediaCategory,
  MediaItem,
} from '../types'
import { isTierBlocked } from '../lib/budgetEngine'
import {
  getNativeEmbeddedSiteUrl,
  isNativeEmbedSupported,
  mountNativeEmbeddedSite,
  resizeNativeEmbeddedSite,
  unmountNativeEmbeddedSite,
} from '../lib/nativeEmbed'

export interface ExtensionTabBridgeEntry {
  url: string
  title: string
  domain: string
  totalSec: number
  lastSeenAt: string
  evaluation: {
    score: number
    benefitLevel: 'free' | 'beneficial' | 'balanced' | 'entertainment'
    tier: DopamineTier
    multiplier: number
    category: string
    reason: string
    engine?: string
  }
}

export interface ExtensionBridgeSnapshot {
  connected: boolean
  activeTab: ExtensionTabBridgeEntry | null
  recentTabs: ExtensionTabBridgeEntry[]
}

interface WebSearchResult {
  title: string
  url: string
  snippet: string
  domain: string
  suggestedMult: number
  suggestedTier: DopamineTier
  suggestedCategory: string
}

interface ActivePageEvaluation {
  score: number
  benefitLevel: BenefitLevel
  tier: DopamineTier
  multiplier: number
  category: string
  reason: string
  engine?: string
}

interface OtherMediaShelfProps {
  config: BudgetConfig
  ledger: DailyLedger
  items: MediaItem[]
  extensionBridge?: ExtensionBridgeSnapshot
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
  onStopSession: () => void
}

const OTHER_CATS: {
  value: Extract<MediaCategory, 'watchlist' | 'game' | 'article'>
  label: string
  defaultTier: DopamineTier
  icon: typeof Clapperboard
}[] = [
  { value: 'watchlist', label: 'Movie / Anime / Series', defaultTier: 'amber', icon: Clapperboard },
  { value: 'game', label: 'PC / Android Game', defaultTier: 'amber', icon: Gamepad2 },
  { value: 'article', label: 'Article / Podcast', defaultTier: 'green', icon: Newspaper },
]

const QUICK_SITES = [
  { label: 'Google', url: 'https://www.google.com/', tag: '0x Search', tier: 'green' as DopamineTier },
  { label: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/Main_Page', tag: '0x Study', tier: 'green' as DopamineTier },
  { label: 'GitHub', url: 'https://github.com/explore', tag: '0x Docs', tier: 'green' as DopamineTier },
  { label: 'Hacker News', url: 'https://news.ycombinator.com/', tag: '0.5x Read', tier: 'amber' as DopamineTier },
  { label: 'Reddit', url: 'https://www.reddit.com/', tag: '2x Social', tier: 'red' as DopamineTier },
  { label: 'Crunchyroll', url: 'https://www.crunchyroll.com/', tag: '2x Anime', tier: 'red' as DopamineTier },
  { label: 'Twitch', url: 'https://www.twitch.tv/', tag: '2x Stream', tier: 'red' as DopamineTier },
]

function evaluateUrlLocally(targetUrl: string): ActivePageEvaluation {
  let host = ''
  let path = ''
  try {
    const parsed = new URL(targetUrl)
    host = parsed.hostname.replace(/^www\./i, '').toLowerCase()
    path = parsed.pathname.toLowerCase()
  } catch {
    host = targetUrl.toLowerCase()
  }

  // Store & Download sites -> high drain / caution
  if (
    host === 'play.google.com' ||
    host.includes('apkpure') ||
    host.includes('apkmirror') ||
    host.includes('steam') ||
    host.includes('epicgames') ||
    host.includes('itch.io') ||
    host.includes('softonic') ||
    host.includes('roblox')
  ) {
    return {
      score: 10,
      benefitLevel: 'entertainment',
      tier: 'red',
      multiplier: 2.5,
      category: 'Store / Downloads',
      reason: 'App store or download site — tracked at 2.5x inside Sanctuary Guard.',
      engine: 'local-fallback',
    }
  }

  // Search, Docs & Study -> 0x free
  if (
    host === 'google.com' ||
    host.endsWith('.google.com') ||
    host === 'wikipedia.org' ||
    host.endsWith('.wikipedia.org') ||
    host === 'github.com' ||
    host.endsWith('.github.com') ||
    host === 'stackoverflow.com' ||
    host.startsWith('docs.') ||
    host.startsWith('developer.')
  ) {
    return {
      score: 90,
      benefitLevel: 'free',
      tier: 'green',
      multiplier: 0,
      category: 'Search & Research',
      reason: 'Search, documentation, or study resource — 0x vault drain.',
      engine: 'local-fallback',
    }
  }

  // High-dopamine entertainment / social
  if (
    host.includes('twitch.tv') ||
    host.includes('crunchyroll.com') ||
    host.includes('netflix.com') ||
    host.includes('reddit.com') ||
    host === 'x.com' ||
    host.includes('twitter.com') ||
    host.includes('instagram.com') ||
    host.includes('9anime') ||
    host.includes('hianime') ||
    host.includes('tiktok.com')
  ) {
    return {
      score: 18,
      benefitLevel: 'entertainment',
      tier: 'red',
      multiplier: 2.0,
      category: 'Entertainment',
      reason: path.includes('shorts')
        ? 'Short-form entertainment feed — 2.0x drain.'
        : 'Entertainment or social platform — 2.0x drain.',
      engine: 'local-fallback',
    }
  }

  // Beneficial reading & news
  if (
    host.includes('news.ycombinator.com') ||
    host.includes('reuters.com') ||
    host.includes('bbc.com') ||
    host.includes('nytimes.com') ||
    host.includes('substack.com') ||
    host.includes('medium.com')
  ) {
    return {
      score: 74,
      benefitLevel: 'beneficial',
      tier: 'amber',
      multiplier: 0.5,
      category: 'Reading & News',
      reason: 'Long-form news or articles — reduced 0.5x drain.',
      engine: 'local-fallback',
    }
  }

  return {
    score: 52,
    benefitLevel: 'balanced',
    tier: 'amber',
    multiplier: 1.0,
    category: 'Web',
    reason: 'General web browsing — standard 1.0x drain.',
    engine: 'local-fallback',
  }
}

function looksLikeUrl(raw: string): string | null {
  const t = raw.trim()
  if (!t || /\s/.test(t)) return null
  if (/^https:\/\//i.test(t)) return t
  if (/^http:\/\//i.test(t)) return t.replace(/^http:\/\//i, 'https://')
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+([/?#].*)?$/i.test(t)) {
    return `https://${t}`
  }
  return null
}

function multBadgeClass(mult: number): string {
  if (mult <= 0) return 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200'
  if (mult <= 0.5) return 'border-emerald-300/30 bg-emerald-500/10 text-emerald-100'
  if (mult <= 1.0) return 'border-amber-300/35 bg-amber-400/15 text-amber-100'
  return 'border-rose-400/40 bg-rose-500/20 text-rose-200'
}

export function OtherMediaShelf({
  config,
  ledger,
  items,
  extensionBridge,
  onAddItem,
  onUpdateItem,
  onDeleteItem,
  onStartSession,
  onUpdateSessionBenefit,
  onStopSession,
}: OtherMediaShelfProps) {
  const otherItems = items.filter(
    (i) => i.category === 'watchlist' || i.category === 'game' || i.category === 'article',
  )

  const nativeEnv = isNativeEmbedSupported()
  const embedStageRef = useRef<HTMLDivElement | null>(null)
  const popupRef = useRef<Window | null>(null)

  // In-app Search & Browser state
  const [omnibox, setOmnibox] = useState('')
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [searchResults, setSearchResults] = useState<WebSearchResult[]>([])
  const [lastQuery, setLastQuery] = useState('')

  const [browserUrl, setBrowserUrl] = useState<string | null>(null)
  const [nativeMounted, setNativeMounted] = useState(false)
  const [browserError, setBrowserError] = useState<string | null>(null)
  const [activeEval, setActiveEval] = useState<ActivePageEvaluation | null>(null)
  const [evaluatingPage, setEvaluatingPage] = useState(false)

  // Refs for stable URL polling
  const lastPolledUrlRef = useRef('')
  const ledgerRef = useRef(ledger)
  const configRef = useRef(config)
  const onUpdateBenefitRef = useRef(onUpdateSessionBenefit)
  const onStopRef = useRef(onStopSession)
  const nativeMountedRef = useRef(false)
  ledgerRef.current = ledger
  configRef.current = config
  onUpdateBenefitRef.current = onUpdateSessionBenefit
  onStopRef.current = onStopSession
  nativeMountedRef.current = nativeMounted

  // Optional Chrome Extension details toggle
  const [showExtCard, setShowExtCard] = useState(false)
  const [copiedExtPath, setCopiedExtPath] = useState(false)
  const EXT_PATH = 'd:\\Entertainment Hub\\extensions\\browser-guard'

  // Collection add form
  const [category, setCategory] =
    useState<Extract<MediaCategory, 'watchlist' | 'game' | 'article'>>('watchlist')
  const [title, setTitle] = useState('')
  const [subtitle, setSubtitle] = useState('')
  const [url, setUrl] = useState('')
  const [totalUnits, setTotalUnits] = useState('12')

  const amberGate = isTierBlocked(ledger, config, 'amber')

  const evaluateUrlWithAi = async (targetUrl: string, pageTitle?: string): Promise<ActivePageEvaluation> => {
    let domain = ''
    try {
      domain = new URL(targetUrl).hostname.replace(/^www\./i, '').toLowerCase()
    } catch {
      domain = targetUrl
    }
    try {
      const res = await fetch('/api/ai-evaluate-page', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: targetUrl,
          title: pageTitle || domain,
          domain,
        }),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return (await res.json()) as ActivePageEvaluation
    } catch {
      return evaluateUrlLocally(targetUrl)
    }
  }

  const closeBrowser = async () => {
    if (nativeMounted) {
      await unmountNativeEmbeddedSite()
      setNativeMounted(false)
    }
    if (popupRef.current && !popupRef.current.closed) {
      popupRef.current.close()
    }
    popupRef.current = null
    setBrowserUrl(null)
    setActiveEval(null)
    setBrowserError(null)
    lastPolledUrlRef.current = ''
    onStopRef.current()
  }

  const openInsideSanctuary = async (rawTargetUrl: string, suggestedTitle?: string) => {
    const cleanUrl = rawTargetUrl.replace(/^http:\/\//i, 'https://').trim()
    setBrowserError(null)
    setEvaluatingPage(true)
    setBrowserUrl(cleanUrl)
    setOmnibox(cleanUrl)
    lastPolledUrlRef.current = cleanUrl

    let ev: ActivePageEvaluation = evaluateUrlLocally(cleanUrl)
    setActiveEval(ev)

    try {
      ev = await evaluateUrlWithAi(cleanUrl, suggestedTitle)
      setActiveEval(ev)
    } catch {
      setActiveEval(ev)
    } finally {
      setEvaluatingPage(false)
    }

    const gate = ev.multiplier > 0 ? isTierBlocked(ledgerRef.current, configRef.current, ev.tier) : { blocked: false }
    if (gate.blocked) {
      setBrowserError(`Blocked (${ev.multiplier}x · ${ev.category}): ${gate.reason}`)
      if (nativeMounted) {
        await unmountNativeEmbeddedSite()
        setNativeMounted(false)
      }
      setBrowserUrl(null)
      return
    }

    onStartSession(
      'article',
      ev.tier,
      suggestedTitle || cleanUrl,
      undefined,
      false,
      ev.benefitLevel,
      ev.multiplier,
    )

    if (nativeEnv) {
      // Wait 1 frame so the stage container has layout bounds
      await new Promise((r) => requestAnimationFrame(() => r(undefined)))
      if (!embedStageRef.current) return
      const rect = embedStageRef.current.getBoundingClientRect()
      try {
        await mountNativeEmbeddedSite(
          cleanUrl,
          {
            x: rect.left,
            y: rect.top,
            width: Math.max(320, rect.width),
            height: Math.max(420, rect.height),
          },
          { allowAnyHttps: true },
        )
        setNativeMounted(true)
      } catch (err) {
        setBrowserError(err instanceof Error ? err.message : 'Failed to open embedded browser.')
      }
      return
    }

    // Browser / phone fallback: open in managed popup tab
    const popup = window.open(cleanUrl, '_blank', 'noopener,noreferrer')
    if (!popup) {
      setBrowserError('Popup blocked — allow popups or use the Sanctuary desktop app for true in-app browsing.')
    }
  }

  // Keep native WebView2 aligned with the stage container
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
  }, [nativeMounted])

  // Unmount on tab exit and stop active browser timer so it never leaks onto Books
  useEffect(() => {
    return () => {
      if (isNativeEmbedSupported()) {
        void unmountNativeEmbeddedSite()
      }
      if (nativeMountedRef.current) {
        onStopRef.current()
      }
    }
  }, [])

  // Poll live URL inside embedded browser and re-evaluate with AI when user navigates
  useEffect(() => {
    if (!nativeMounted) return
    let cancelled = false
    const poll = async () => {
      const current = await getNativeEmbeddedSiteUrl()
      if (cancelled || !current || current === lastPolledUrlRef.current) return
      lastPolledUrlRef.current = current
      setBrowserUrl(current)
      setOmnibox(current)
      setEvaluatingPage(true)
      try {
        const ev = await evaluateUrlWithAi(current)
        if (cancelled) return
        setActiveEval(ev)
        const gate =
          ev.multiplier > 0 ? isTierBlocked(ledgerRef.current, configRef.current, ev.tier) : { blocked: false }
        if (gate.blocked) {
          await unmountNativeEmbeddedSite()
          setNativeMounted(false)
          setBrowserUrl(null)
          setBrowserError(`"${current}" blocked (${ev.multiplier}x) — ${gate.reason}`)
          onStopRef.current()
          return
        }
        onUpdateBenefitRef.current(ev.benefitLevel, {
          itemTitle: current,
          customMultiplier: ev.multiplier,
          tierOverride: ev.tier,
          silent: true,
        })
      } catch {
        // Keep previous eval on transient failure
      } finally {
        if (!cancelled) setEvaluatingPage(false)
      }
    }
    const id = setInterval(() => void poll(), 2200)
    return () => {
      cancelled = true
      clearInterval(id)
    }
  }, [nativeMounted])

  // Unmount if budget locks while browsing
  useEffect(() => {
    if (!nativeMounted || !activeEval || activeEval.multiplier <= 0) return
    const gate = isTierBlocked(ledger, config, activeEval.tier)
    if (gate.blocked) {
      void closeBrowser()
      setBrowserError(`Daily budget reached — closed ${activeEval.category} site automatically.`)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ledger.isLocked, ledger.remainingCreditsSec, nativeMounted, activeEval])

  const handleOmniboxSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const raw = omnibox.trim()
    if (!raw) return
    const maybeUrl = looksLikeUrl(raw)
    if (maybeUrl) {
      await openInsideSanctuary(maybeUrl)
      return
    }
    // On Desktop Tauri & Android APK, launch real live Google Search directly inside the embedded WebView
    if (nativeEnv) {
      const googleUrl = `https://www.google.com/search?q=${encodeURIComponent(raw)}`
      await openInsideSanctuary(googleUrl, `Google: ${raw}`)
      return
    }
    // Browser / GitHub Pages fallback: run custom in-app search engine
    setSearching(true)
    setSearchError(null)
    setLastQuery(raw)
    try {
      const res = await fetch(`/api/web-search?q=${encodeURIComponent(raw)}`)
      const data = (await res.json()) as { results?: WebSearchResult[]; error?: string }
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`)
      setSearchResults(Array.isArray(data.results) ? data.results : [])
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Search failed.')
      setSearchResults([])
    } finally {
      setSearching(false)
    }
  }

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault()
    if (!title.trim()) return
    const catMeta = OTHER_CATS.find((c) => c.value === category)!
    onAddItem({
      category,
      title: title.trim(),
      subtitle: subtitle.trim() || catMeta.label,
      url: url.trim(),
      thumbnailUrl: '',
      tier: catMeta.defaultTier,
      status: 'queued',
      progressCurrent: 0,
      progressTotal: Math.max(0, parseInt(totalUnits, 10) || 0),
      notes: '',
      metadata: { unit: category === 'watchlist' ? 'ep' : 'hrs' },
    })
    setTitle('')
    setSubtitle('')
    setUrl('')
  }

  return (
    <div className="space-y-6">
      {/* Wing Header */}
      <div className="px-1">
        <span className="text-[10px] font-semibold uppercase tracking-[0.24em] text-amber-200/75">
          Wing IV · In-App Search, Browser & Watchlist
        </span>
        <h2 className="font-display mt-1 text-3xl font-medium text-white sm:text-4xl">
          Sanctuary AI Browser
        </h2>
      </div>

      {/* Built-In Search Engine & Embedded Browser */}
      <div className="glass-panel overflow-hidden rounded-[2rem] border-emerald-400/20">
        {/* Omnibox Header */}
        <div className="border-b border-white/[0.08] bg-black/35 p-4 sm:p-5">
          <form onSubmit={(e) => void handleOmniboxSubmit(e)} className="flex flex-col gap-2.5 sm:flex-row">
            {nativeMounted && (
              <>
                <button
                  type="button"
                  onClick={() => void closeBrowser()}
                  title="Back to Search Results"
                  className="flex items-center justify-center gap-1.5 rounded-2xl border border-white/15 bg-black/55 px-3.5 py-2.5 text-xs font-medium text-zinc-200 hover:bg-white/10"
                >
                  <ArrowLeft className="h-3.5 w-3.5" /> Hub
                </button>
                <button
                  type="button"
                  onClick={() => void openInsideSanctuary('https://www.google.com/', 'Google')}
                  title="Go to Google Home"
                  className="flex items-center justify-center gap-1.5 rounded-2xl border border-emerald-400/35 bg-emerald-500/15 px-3.5 py-2.5 text-xs font-semibold text-emerald-100 hover:bg-emerald-500/25"
                >
                  <Globe className="h-3.5 w-3.5" /> Google Home
                </button>
              </>
            )}
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-emerald-300/80" />
              <input
                type="text"
                value={omnibox}
                onChange={(e) => setOmnibox(e.target.value)}
                placeholder="Google anything inside Sanctuary or paste any website URL..."
                className="w-full rounded-2xl border border-white/10 bg-black/55 py-3 pr-10 pl-11 text-xs text-white placeholder-zinc-500 focus:border-emerald-400/50 focus:outline-none sm:text-sm"
              />
              {omnibox && (
                <button
                  type="button"
                  onClick={() => setOmnibox('')}
                  className="absolute top-1/2 right-3 -translate-y-1/2 rounded-full p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <button
              type="submit"
              disabled={searching || !omnibox.trim()}
              className="flex items-center justify-center gap-2 rounded-2xl bg-emerald-400 px-6 py-3 text-xs font-semibold text-black hover:bg-emerald-300 disabled:opacity-50"
            >
              {searching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              {looksLikeUrl(omnibox) ? 'Open Inside App' : 'Search'}
            </button>
          </form>

          {/* Live AI Evaluation Strip when a page is open */}
          {(nativeMounted || browserUrl) && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-black/55 px-4 py-2.5 text-xs">
              <div className="flex min-w-0 items-center gap-2.5">
                {evaluatingPage ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-emerald-300" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                )}
                <div className="min-w-0">
                  <span className="truncate font-medium text-white">
                    {activeEval?.category || 'Evaluating...'}
                  </span>
                  <span className="ml-2 hidden text-[11px] text-zinc-400 sm:inline">
                    {activeEval?.reason || 'Gemini AI is checking this site’s value'}
                  </span>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {activeEval && (
                  <span className={`rounded-full border px-2.5 py-0.5 font-mono-num text-[11px] font-bold ${multBadgeClass(activeEval.multiplier)}`}>
                    {activeEval.multiplier}x · {activeEval.score}/100
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => void closeBrowser()}
                  className="flex items-center gap-1 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-[11px] font-medium text-white hover:bg-white/20"
                >
                  <Square className="h-3 w-3" /> Close Page
                </button>
              </div>
            </div>
          )}

          {/* Quick-pick shortcuts */}
          {!nativeMounted && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-zinc-500">
                Quick Launch:
              </span>
              {QUICK_SITES.map((site) => (
                <button
                  key={site.label}
                  type="button"
                  onClick={() => void openInsideSanctuary(site.url, site.label)}
                  className="flex items-center gap-1.5 rounded-full border border-white/10 bg-black/45 px-3 py-1 text-[11px] text-zinc-200 transition hover:border-emerald-400/40 hover:text-white"
                >
                  <span>{site.label}</span>
                  <span className={`rounded-full px-1.5 py-0.5 text-[9px] font-semibold ${
                    site.tier === 'green'
                      ? 'bg-emerald-500/20 text-emerald-200'
                      : site.tier === 'amber'
                        ? 'bg-amber-400/20 text-amber-100'
                        : 'bg-rose-500/20 text-rose-200'
                  }`}>
                    {site.tag}
                  </span>
                </button>
              ))}
            </div>
          )}

          {browserError && (
            <p className="mt-3 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-200">
              {browserError}
            </p>
          )}
          {searchError && (
            <p className="mt-3 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-200">
              {searchError}
            </p>
          )}
        </div>

        {/* Native Embedded WebView Stage */}
        {nativeMounted ? (
          <div
            ref={embedStageRef}
            className="h-[68vh] min-h-[460px] w-full bg-[#070a0b]"
          />
        ) : (
          <div ref={embedStageRef} className="p-4 sm:p-5">
            {searching ? (
              <div className="space-y-3 py-4">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="space-y-2 rounded-2xl border border-white/[0.06] bg-black/35 p-4">
                    <div className="h-4 w-2/3 animate-pulse rounded bg-white/[0.08]" />
                    <div className="h-3 w-full animate-pulse rounded bg-white/[0.05]" />
                  </div>
                ))}
              </div>
            ) : searchResults.length > 0 ? (
              <div className="space-y-2.5">
                <p className="text-[11px] text-zinc-400">
                  Showing <strong className="text-zinc-200">{searchResults.length}</strong> results for{' '}
                  <strong className="text-white">&ldquo;{lastQuery}&rdquo;</strong> — click any result to open inside Sanctuary with live AI drain tracking.
                </p>
                {searchResults.map((res) => (
                  <button
                    key={res.url}
                    type="button"
                    onClick={() => void openInsideSanctuary(res.url, res.title)}
                    className="glass-card flex w-full flex-col gap-1.5 rounded-2xl p-4 text-left transition hover:border-emerald-400/40"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] text-emerald-300/85">{res.domain}</span>
                      <span className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${multBadgeClass(res.suggestedMult)}`}>
                        {res.suggestedMult}x · {res.suggestedCategory}
                      </span>
                    </div>
                    <h3 className="font-display text-xl font-medium text-white">
                      {res.title}
                    </h3>
                    {res.snippet && (
                      <p className="line-clamp-2 text-xs leading-relaxed text-zinc-400">
                        {res.snippet}
                      </p>
                    )}
                  </button>
                ))}
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/10 bg-black/25 px-6 py-10 text-center">
                <Globe className="h-8 w-8 text-emerald-300/80" />
                <p className="font-display mt-3 text-2xl font-medium text-white">
                  Google &amp; Browse Inside Sanctuary
                </p>
                <p className="mt-1 max-w-md text-xs text-zinc-400">
                  {nativeEnv
                    ? 'Runs live Google Search and websites directly inside this app window on both PC and Android — scored by AI with your Dopamine Vault timer and downloads paused when Guard is ON.'
                    : 'Search results run right here inside Sanctuary with AI drain previews. Use the Windows desktop app or Android APK to embed live Google natively inside the box.'}
                </p>
                <button
                  type="button"
                  onClick={() => void openInsideSanctuary('https://www.google.com/', 'Google')}
                  className="mt-5 inline-flex items-center gap-2 rounded-full bg-amber-400 px-6 py-2.5 text-xs font-bold text-black shadow-lg transition hover:bg-amber-300"
                >
                  <Globe className="h-4 w-4" /> Open Google Inside Sanctuary
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Collapsible Optional Chrome Extension Companion */}
      <div className="glass-card rounded-3xl p-4 sm:px-5">
        <button
          type="button"
          onClick={() => setShowExtCard((v) => !v)}
          className="flex w-full items-center justify-between gap-3 text-left"
        >
          <div className="flex flex-wrap items-center gap-2">
            <Globe className="h-4 w-4 text-zinc-400" />
            <span className="text-xs font-semibold text-zinc-200">
              Optional: Guard Regular Chrome Outside the App
            </span>
            <span
              className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                extensionBridge?.connected
                  ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                  : 'border-white/10 bg-black/40 text-zinc-400'
              }`}
            >
              {extensionBridge?.connected ? 'Connected' : 'Optional Extension'}
            </span>
          </div>
          {showExtCard ? (
            <ChevronUp className="h-4 w-4 text-zinc-400" />
          ) : (
            <ChevronDown className="h-4 w-4 text-zinc-400" />
          )}
        </button>

        {showExtCard && (
          <div className="mt-4 space-y-3 border-t border-white/[0.08] pt-4 text-xs text-zinc-400">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>
                If you ever open regular Chrome outside Sanctuary, the companion extension drains the exact same Vault automatically.
              </span>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(EXT_PATH)
                  setCopiedExtPath(true)
                  window.setTimeout(() => setCopiedExtPath(false), 2000)
                }}
                className="flex items-center gap-1.5 rounded-full border border-white/15 bg-black/50 px-3 py-1.5 text-[11px] font-semibold text-zinc-200 hover:bg-white/10"
              >
                {copiedExtPath ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedExtPath ? 'Path Copied' : 'Copy Extension Path'}
              </button>
            </div>
            <div className="grid gap-2 text-[11px] sm:grid-cols-3">
              <div className="rounded-xl border border-white/[0.07] bg-black/35 px-3 py-2">
                1. Open <code className="text-zinc-200">chrome://extensions</code>
              </div>
              <div className="rounded-xl border border-white/[0.07] bg-black/35 px-3 py-2">
                2. Enable <strong className="text-zinc-200">Developer mode</strong>
              </div>
              <div className="rounded-xl border border-white/[0.07] bg-black/35 px-3 py-2">
                3. Click <strong className="text-zinc-200">Load unpacked</strong>
              </div>
            </div>
            {extensionBridge?.recentTabs && extensionBridge.recentTabs.length > 0 && (
              <div className="grid gap-1.5 sm:grid-cols-2">
                {extensionBridge.recentTabs.slice(0, 4).map((t) => (
                  <div
                    key={`${t.domain}-${t.lastSeenAt}`}
                    className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-black/30 px-3 py-1.5 text-[11px]"
                  >
                    <span className="truncate text-zinc-300">{t.domain}</span>
                    <span className="font-mono-num text-emerald-200">{t.evaluation.multiplier}x</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Saved Watchlist / Games / Essays */}
      <form onSubmit={handleAdd} className="glass-panel rounded-3xl p-5 sm:p-6">
        <p className="text-xs text-zinc-400">
          Save movies, anime, games, or essays below. Any URL opens directly inside Sanctuary&apos;s AI Browser above.
        </p>

        <div className="mt-4 grid gap-2.5 sm:grid-cols-12">
          <select
            value={category}
            onChange={(e) =>
              setCategory(e.target.value as Extract<MediaCategory, 'watchlist' | 'game' | 'article'>)
            }
            className="rounded-2xl border border-white/10 bg-black/50 px-3.5 py-2.5 text-xs text-white focus:border-amber-400/50 focus:outline-none sm:col-span-3"
          >
            {OTHER_CATS.map((c) => (
              <option key={c.value} value={c.value} className="bg-[#0d0f12]">
                {c.label}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Title (e.g. Vinland Saga, Hades, Essay)..."
            className="rounded-2xl border border-white/10 bg-black/50 px-3.5 py-2.5 text-xs text-white placeholder-zinc-500 focus:border-amber-400/50 focus:outline-none sm:col-span-4"
          />
          <input
            type="text"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="Optional URL..."
            className="rounded-2xl border border-white/10 bg-black/50 px-3.5 py-2.5 text-xs text-white placeholder-zinc-500 focus:border-amber-400/50 focus:outline-none sm:col-span-3"
          />
          <button
            type="submit"
            className="flex items-center justify-center gap-1.5 rounded-2xl bg-amber-400/20 px-3 py-2.5 text-xs font-semibold text-amber-100 ring-1 ring-amber-300/35 hover:bg-amber-400/30 sm:col-span-2"
          >
            <Plus className="h-3.5 w-3.5" /> Add
          </button>
        </div>

        <div className="mt-2.5 flex flex-wrap gap-2.5">
          <input
            type="text"
            value={subtitle}
            onChange={(e) => setSubtitle(e.target.value)}
            placeholder="Platform / Note (e.g. Steam, Crunchyroll, Substack)..."
            className="w-full rounded-2xl border border-white/10 bg-black/50 px-3.5 py-2 text-xs text-white placeholder-zinc-500 focus:border-amber-400/50 focus:outline-none sm:w-72"
          />
          {category === 'watchlist' && (
            <input
              type="number"
              min={1}
              value={totalUnits}
              onChange={(e) => setTotalUnits(e.target.value)}
              placeholder="Episodes"
              className="w-28 rounded-2xl border border-white/10 bg-black/50 px-3.5 py-2 text-xs text-white placeholder-zinc-500 focus:outline-none"
            />
          )}
        </div>
      </form>

      {otherItems.length === 0 ? (
        <div className="glass-card rounded-3xl border-dashed border-white/15 p-10 text-center text-xs text-zinc-500">
          Add your anime, movies, PC/Android games, or saved essays above to keep every form of
          leisure inside one calm vault.
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {otherItems.map((item, idx) => {
            const locked = item.tier !== 'green' && amberGate.blocked
            const Icon =
              item.category === 'game'
                ? Gamepad2
                : item.category === 'article'
                  ? Newspaper
                  : Clapperboard

            return (
              <motion.div
                key={item.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: idx * 0.04 }}
                className="glass-card flex flex-col justify-between rounded-3xl p-5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <div
                      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border ${
                        item.tier === 'green'
                          ? 'border-emerald-400/25 bg-emerald-500/15 text-emerald-300'
                          : 'border-amber-300/25 bg-amber-400/15 text-amber-200'
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-display truncate text-2xl font-medium text-white">
                        {item.title}
                      </h3>
                      <p className="text-xs text-zinc-400">{item.subtitle}</p>
                      {item.category === 'watchlist' && item.progressTotal > 0 && (
                        <p className="font-mono-num mt-1 text-[11px] text-zinc-500">
                          Episode {item.progressCurrent} / {item.progressTotal}
                        </p>
                      )}
                    </div>
                  </div>

                  <span
                    className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                      item.tier === 'green'
                        ? 'bg-emerald-500/15 text-emerald-200'
                        : 'bg-amber-400/15 text-amber-200'
                    }`}
                  >
                    {item.tier === 'green' ? '0x Free' : `${config.tierMultipliers[item.tier]}x`}
                  </span>
                </div>

                <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    {item.category === 'watchlist' && (
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateItem(item.id, {
                            progressCurrent: item.progressCurrent + 1,
                            status:
                              item.progressTotal > 0 &&
                              item.progressCurrent + 1 >= item.progressTotal
                                ? 'completed'
                                : 'in_progress',
                          })
                        }
                        className="rounded-full border border-white/10 bg-black/40 px-3 py-1 text-[11px] text-zinc-300 hover:text-white"
                      >
                        +1 Ep
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateItem(item.id, {
                          status: item.status === 'completed' ? 'queued' : 'completed',
                        })
                      }
                      className={`rounded-full border p-1.5 ${
                        item.status === 'completed'
                          ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                          : 'border-white/10 text-zinc-400 hover:text-white'
                      }`}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteItem(item.id)}
                      className="rounded-full border border-white/10 p-1.5 text-zinc-500 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={locked}
                    onClick={() => {
                      if (item.url) {
                        void openInsideSanctuary(item.url, item.title)
                      } else {
                        onStartSession(
                          item.category === 'game'
                            ? 'game'
                            : item.category === 'article'
                              ? 'article'
                              : 'watchlist',
                          item.tier,
                          item.title,
                          item.id,
                        )
                      }
                    }}
                    className={`flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                      locked
                        ? 'cursor-not-allowed bg-white/5 text-zinc-500'
                        : item.tier === 'green'
                          ? 'bg-emerald-400/20 text-emerald-100 ring-1 ring-emerald-300/35 hover:bg-emerald-400/30'
                          : 'bg-amber-400/20 text-amber-100 ring-1 ring-amber-300/35 hover:bg-amber-400/30'
                    }`}
                  >
                    {locked ? (
                      <>
                        <Lock className="h-3 w-3" /> Locked
                      </>
                    ) : item.url ? (
                      <>
                        <ExternalLink className="h-3 w-3" /> Open Inside App
                      </>
                    ) : (
                      <>
                        <Play className="h-3 w-3" /> Start Session
                      </>
                    )}
                  </button>
                </div>
              </motion.div>
            )
          })}
        </div>
      )}
    </div>
  )
}
