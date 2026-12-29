import { useCallback, useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AlertTriangle,
  ArrowLeft,
  Bookmark,
  ChevronDown,
  ChevronUp,
  Clock,
  Lock,
  Mail,
  Newspaper,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react'
import type {
  ActiveSession,
  BenefitLevel,
  BudgetConfig,
  DailyLedger,
  DopamineTier,
  MediaItem,
  NewsArticle,
  ParsedArticleContent,
} from '../types'
import {
  BENEFIT_PRESETS,
  isTierBlocked,
  nextBenefitLevel,
} from '../lib/budgetEngine'
import { evaluateContentValue } from '../lib/valueEvaluator'
import { fetchInAppArticle, fetchNewsRssFeed } from '../lib/newsReader'

interface NewsShelfProps {
  config: BudgetConfig
  ledger: DailyLedger
  items: MediaItem[]
  userFocusTopics: string[]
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
  onUpdateSessionBenefit: (benefitLevel: BenefitLevel) => void
  onStopSession: () => void
  onJumpToBooks: () => void
}

export function NewsShelf({
  config,
  ledger,
  items,
  userFocusTopics,
  onOpenGoogleConnect,
  onAddItem,
  onUpdateItem,
  onDeleteItem,
  onStartSession,
  onUpdateSessionBenefit,
  onStopSession,
  onJumpToBooks,
}: NewsShelfProps) {
  const feeds = useMemo(() => items.filter((i) => i.category === 'news_feed'), [items])

  const [articles, setArticles] = useState<NewsArticle[]>([])
  const [loadingFeeds, setLoadingFeeds] = useState(false)
  const [lastUpdated, setLastUpdated] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [benefitFilter, setBenefitFilter] = useState<'all' | 'beneficial' | 'balanced' | 'entertainment'>('all')
  const [sourceFilter, setSourceFilter] = useState<string>('all')

  const [showManage, setShowManage] = useState(false)
  const [feedUrlInput, setFeedUrlInput] = useState('')
  const [feedLabelInput, setFeedLabelInput] = useState('')
  const [feedBenefit, setFeedBenefit] = useState<BenefitLevel>('beneficial')

  // In-app full article reader state
  const [openArticleMeta, setOpenArticleMeta] = useState<NewsArticle | null>(null)
  const [readerContent, setReaderContent] = useState<ParsedArticleContent | null>(null)
  const [loadingArticle, setLoadingArticle] = useState(false)
  const [savedNotice, setSavedNotice] = useState<string | null>(null)

  const refreshFeeds = useCallback(async () => {
    if (feeds.length === 0) {
      setArticles([])
      return
    }
    setLoadingFeeds(true)
    setErrorMsg(null)
    try {
      const results = await Promise.allSettled(
        feeds.map((f) => fetchNewsRssFeed(f.url, f.id, f.benefitLevel)),
      )
      const merged: NewsArticle[] = []
      const seen = new Set<string>()
      let failed = 0
      for (const r of results) {
        if (r.status === 'fulfilled') {
          for (const a of r.value.articles) {
            if (!seen.has(a.link)) {
              seen.add(a.link)
              merged.push(a)
            }
          }
        } else {
          failed += 1
        }
      }
      merged.sort((a, b) => {
        const ta = a.published ? new Date(a.published).getTime() : 0
        const tb = b.published ? new Date(b.published).getTime() : 0
        return tb - ta
      })
      setArticles(merged)
      setLastUpdated(
        new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      )
      if (failed > 0 && merged.length === 0) {
        setErrorMsg('Could not reach news RSS feeds right now. Check your connection and refresh.')
      }
    } finally {
      setLoadingFeeds(false)
    }
  }, [feeds])

  const feedsKey = feeds.map((f) => `${f.id}:${f.benefitLevel ?? 'balanced'}`).join('|')
  useEffect(() => {
    void refreshFeeds()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feedsKey])

  // Auto-refresh live news feeds every 5 minutes
  useEffect(() => {
    const id = setInterval(() => {
      void refreshFeeds()
    }, 5 * 60_000)
    return () => clearInterval(id)
  }, [refreshFeeds])

  const handleOpenArticle = async (article: NewsArticle) => {
    const preset = BENEFIT_PRESETS[article.benefitLevel]
    const gate = isTierBlocked(ledger, config, preset.tier)
    if (gate.blocked) {
      setErrorMsg(gate.reason ?? 'Budget reached for this tier.')
      return
    }
    setErrorMsg(null)
    setOpenArticleMeta(article)
    setReaderContent(null)
    setLoadingArticle(true)
    onStartSession(
      'hub_news',
      preset.tier,
      article.title,
      article.id,
      false,
      article.benefitLevel,
      preset.multiplier,
    )
    window.scrollTo({ top: 0, behavior: 'smooth' })

    try {
      const content = await fetchInAppArticle(article.link)
      setReaderContent(content)
    } catch {
      setReaderContent({
        title: article.title,
        siteName: article.source,
        leadImage: article.imageUrl,
        readingMinutes: 2,
        url: article.link,
        blocks: [],
        fallback: true,
        reason: 'Showing RSS summary directly inside Sanctuary.',
      })
    } finally {
      setLoadingArticle(false)
    }
  }

  const handleCloseReader = () => {
    setOpenArticleMeta(null)
    setReaderContent(null)
    onStopSession()
  }

  const handleSaveBookmark = (article: NewsArticle) => {
    const already = items.some((i) => i.category === 'bookmark' && i.url === article.link)
    if (already) {
      setSavedNotice('Already saved in Bookmarks.')
    } else {
      onAddItem({
        category: 'bookmark',
        title: article.title,
        subtitle: `${article.source} · Saved from News`,
        url: article.link,
        thumbnailUrl: article.imageUrl,
        tier: BENEFIT_PRESETS[article.benefitLevel].tier,
        benefitLevel: article.benefitLevel,
        status: 'queued',
        progressCurrent: 0,
        progressTotal: 0,
        notes: article.snippet,
        metadata: {},
      })
      setSavedNotice('Saved to Bookmarks!')
    }
    setTimeout(() => setSavedNotice(null), 2500)
  }

  const handleAddFeed = (e: React.FormEvent) => {
    e.preventDefault()
    if (!feedUrlInput.trim()) return
    const url = /^https?:\/\//i.test(feedUrlInput.trim())
      ? feedUrlInput.trim()
      : `https://${feedUrlInput.trim()}`
    onAddItem({
      category: 'news_feed',
      title: feedLabelInput.trim() || new URL(url).hostname.replace(/^www\./, ''),
      subtitle: BENEFIT_PRESETS[feedBenefit].label,
      url,
      thumbnailUrl: '',
      tier: BENEFIT_PRESETS[feedBenefit].tier,
      benefitLevel: feedBenefit,
      status: 'queued',
      progressCurrent: 0,
      progressTotal: 0,
      notes: '',
      metadata: {},
    })
    setFeedUrlInput('')
    setFeedLabelInput('')
  }

  const evaluatedArticles = useMemo(() => {
    return articles.map((a) => {
      const report = evaluateContentValue({
        title: a.title,
        source: a.source,
        snippet: a.snippet,
        channelDefault: a.benefitLevel,
        userFocusTopics,
      })
      return {
        article: { ...a, benefitLevel: report.benefitLevel },
        report,
      }
    })
  }, [articles, userFocusTopics])

  const visibleArticles = useMemo(() => {
    return evaluatedArticles
      .filter(({ article }) => (sourceFilter === 'all' ? true : article.feedId === sourceFilter))
      .filter(({ article }) => (benefitFilter === 'all' ? true : article.benefitLevel === benefitFilter))
  }, [evaluatedArticles, sourceFilter, benefitFilter])

  const allBlocked = isTierBlocked(ledger, config, 'amber').blocked

  // Full In-App Article Reader View
  if (openArticleMeta) {
    const preset = BENEFIT_PRESETS[openArticleMeta.benefitLevel]
    return (
      <motion.article
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        className="space-y-4"
      >
        {/* Reader Toolbar */}
        <div className="glass-panel sticky top-3 z-20 flex flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-2.5">
          <button
            type="button"
            onClick={handleCloseReader}
            className="flex items-center gap-1.5 rounded-full border border-white/15 bg-black/50 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-white/10"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to News Feed
          </button>

          <div className="flex flex-wrap items-center gap-1.5">
            {(['beneficial', 'balanced', 'entertainment'] as const).map((lvl) => {
              const p = BENEFIT_PRESETS[lvl]
              const active = openArticleMeta.benefitLevel === lvl
              return (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => {
                    const g = isTierBlocked(ledger, config, p.tier)
                    if (g.blocked) {
                      setErrorMsg(g.reason ?? 'Tier locked')
                      return
                    }
                    setOpenArticleMeta({ ...openArticleMeta, benefitLevel: lvl })
                    onUpdateSessionBenefit(lvl)
                  }}
                  className={`rounded-full border px-2.5 py-1 text-[10px] font-semibold transition ${
                    active ? p.pillClass : 'border-white/10 bg-white/[0.04] text-zinc-400 hover:text-white'
                  }`}
                >
                  {p.shortLabel}
                </button>
              )
            })}
            <button
              type="button"
              onClick={() => handleSaveBookmark(openArticleMeta)}
              className="flex items-center gap-1 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-3 py-1 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/25"
            >
              <Bookmark className="h-3 w-3" /> {savedNotice ?? 'Bookmark'}
            </button>
          </div>
        </div>

        {/* Editorial Reading Surface */}
        <div className="glass-panel mx-auto max-w-3xl overflow-hidden rounded-[2rem] p-6 sm:p-10">
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
            <span className="font-semibold uppercase tracking-[0.18em] text-teal-300">
              {readerContent?.siteName || openArticleMeta.source}
            </span>
            <span>·</span>
            <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${preset.pillClass}`}>
              {preset.shortLabel}
            </span>
            {readerContent?.readingMinutes && (
              <>
                <span>·</span>
                <span className="flex items-center gap-1">
                  <Clock className="h-3 w-3" /> {readerContent.readingMinutes} min read
                </span>
              </>
            )}
          </div>

          <h1 className="font-display mt-3 text-3xl font-medium leading-tight text-white sm:text-5xl">
            {readerContent?.title || openArticleMeta.title}
          </h1>

          {(readerContent?.leadImage || openArticleMeta.imageUrl) && (
            <div className="mt-6 overflow-hidden rounded-2xl border border-white/10">
              <img
                src={readerContent?.leadImage || openArticleMeta.imageUrl}
                alt=""
                className={`max-h-[380px] w-full object-cover ${
                  config.calmGrayscale ? 'grayscale opacity-80' : ''
                }`}
              />
            </div>
          )}

          {loadingArticle ? (
            <div className="mt-8 space-y-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <div
                  key={i}
                  className="h-4 animate-pulse rounded bg-white/[0.07]"
                  style={{ width: `${92 - (i % 3) * 14}%` }}
                />
              ))}
            </div>
          ) : readerContent && readerContent.blocks.length > 0 ? (
            <div className="mt-8 space-y-5 text-[16px] leading-[1.8] text-zinc-200">
              {readerContent.blocks.map((block, idx) => {
                if (block.type === 'h2') {
                  return (
                    <h2 key={idx} className="font-display pt-4 text-3xl font-medium text-white">
                      {block.text}
                    </h2>
                  )
                }
                if (block.type === 'h3') {
                  return (
                    <h3 key={idx} className="pt-2 text-lg font-semibold text-zinc-100">
                      {block.text}
                    </h3>
                  )
                }
                if (block.type === 'quote') {
                  return (
                    <blockquote
                      key={idx}
                      className="border-l-2 border-teal-400/60 bg-teal-950/15 py-2 pl-5 italic text-zinc-200"
                    >
                      {block.text}
                    </blockquote>
                  )
                }
                if (block.type === 'li') {
                  return (
                    <p key={idx} className="pl-4 text-zinc-300">
                      • {block.text}
                    </p>
                  )
                }
                return <p key={idx}>{block.text}</p>
              })}
            </div>
          ) : (
            <div className="mt-8 rounded-2xl border border-white/10 bg-black/40 p-6">
              <p className="text-sm leading-relaxed text-zinc-200">
                {openArticleMeta.snippet || 'No summary text was provided in this RSS entry.'}
              </p>
              {readerContent?.reason && (
                <p className="mt-3 text-xs text-zinc-500">{readerContent.reason}</p>
              )}
            </div>
          )}
        </div>
      </motion.article>
    )
  }

  if (allBlocked) {
    return (
      <div className="glass-panel rounded-3xl border-rose-500/25 p-10 text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-rose-400/25 bg-rose-500/10 text-rose-400">
          <Lock className="h-6 w-6" />
        </div>
        <h2 className="font-display mt-4 text-3xl font-medium text-white">News Feed Locked</h2>
        <p className="mx-auto mt-2 max-w-md text-sm text-zinc-400">
          Your daily budget is finished. Switch to your Books & Study items (always free).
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

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-2 py-0.5 text-[9px] font-semibold uppercase tracking-[0.18em] text-emerald-300">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
              Live
            </span>
            <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.22em] text-teal-300/85">
              <Newspaper className="h-3 w-3" /> In-App Reader · Value Evaluated
            </span>
            {lastUpdated && (
              <span className="text-[10px] text-zinc-500">· Updated {lastUpdated}</span>
            )}
          </div>
          <h1 className="font-display mt-1 text-3xl font-medium text-white sm:text-4xl">
            Curated News Feed
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenGoogleConnect}
            className="flex items-center gap-1.5 rounded-full border border-amber-300/35 bg-amber-400/15 px-3.5 py-2 text-xs font-semibold text-amber-100 hover:bg-amber-400/25"
          >
            <Mail className="h-3.5 w-3.5" />
            Curate from Google
          </button>
          <button
            type="button"
            onClick={() => void refreshFeeds()}
            disabled={loadingFeeds}
            className="flex items-center gap-1.5 rounded-full border border-white/10 bg-black/45 px-3.5 py-2 text-xs font-medium text-zinc-200 hover:border-teal-300/35 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingFeeds ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => setShowManage((v) => !v)}
            className="flex items-center gap-1.5 rounded-full bg-teal-400/20 px-4 py-2 text-xs font-semibold text-teal-100 ring-1 ring-teal-300/35 hover:bg-teal-400/30"
          >
            <Plus className="h-3.5 w-3.5" />
            Sources
            {showManage ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {/* Manage RSS Sources Drawer */}
      <AnimatePresence>
        {showManage && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden"
          >
            <div className="glass-panel space-y-4 rounded-3xl p-5">
              <form onSubmit={handleAddFeed} className="grid gap-2 sm:grid-cols-12">
                <input
                  type="text"
                  value={feedUrlInput}
                  onChange={(e) => setFeedUrlInput(e.target.value)}
                  placeholder="RSS feed URL (https://.../rss.xml)"
                  className="rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white placeholder-zinc-500 sm:col-span-5"
                />
                <input
                  type="text"
                  value={feedLabelInput}
                  onChange={(e) => setFeedLabelInput(e.target.value)}
                  placeholder="Source name"
                  className="rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white placeholder-zinc-500 sm:col-span-3"
                />
                <select
                  value={feedBenefit}
                  onChange={(e) => setFeedBenefit(e.target.value as BenefitLevel)}
                  className="rounded-xl border border-white/10 bg-black/50 px-2.5 py-2 text-xs text-white sm:col-span-3"
                >
                  <option value="beneficial" className="bg-[#0d0f12]">0.5x High Benefit</option>
                  <option value="balanced" className="bg-[#0d0f12]">1.0x Balanced</option>
                  <option value="entertainment" className="bg-[#0d0f12]">2.0x Entertainment</option>
                </select>
                <button
                  type="submit"
                  className="rounded-xl bg-teal-400/20 px-3 py-2 text-xs font-semibold text-teal-100 ring-1 ring-teal-300/35 sm:col-span-1"
                >
                  Add
                </button>
              </form>

              <div className="flex flex-wrap gap-2">
                {feeds.map((f) => {
                  const b = f.benefitLevel ?? 'balanced'
                  return (
                    <div
                      key={f.id}
                      className="flex items-center gap-1.5 rounded-full border border-white/10 bg-black/45 px-3 py-1.5 text-xs text-zinc-200"
                    >
                      <span>{f.title}</span>
                      <button
                        type="button"
                        onClick={() => {
                          const next = nextBenefitLevel(b)
                          onUpdateItem(f.id, {
                            benefitLevel: next,
                            tier: BENEFIT_PRESETS[next].tier,
                          })
                        }}
                        className={`rounded-full border px-1.5 py-0.5 text-[9px] font-semibold ${BENEFIT_PRESETS[b].pillClass}`}
                        title="Click to cycle benefit drain multiplier"
                      >
                        {BENEFIT_PRESETS[b].multiplier}x
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteItem(f.id)}
                        className="text-zinc-500 hover:text-rose-400"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  )
                })}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {errorMsg && (
        <div className="flex items-center gap-2 rounded-2xl border border-rose-500/30 bg-rose-950/35 px-4 py-2.5 text-xs text-rose-200">
          <AlertTriangle className="h-4 w-4 text-rose-400" />
          {errorMsg}
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            ['all', `All News (${articles.length})`],
            ['beneficial', 'High Benefit · 0.5x'],
            ['balanced', 'Balanced · 1.0x'],
            ['entertainment', 'Entertainment · 2.0x'],
          ] as const
        ).map(([val, label]) => (
          <button
            key={val}
            type="button"
            onClick={() => setBenefitFilter(val)}
            className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
              benefitFilter === val
                ? 'bg-white/15 text-white ring-1 ring-white/20'
                : 'border border-white/[0.07] bg-black/40 text-zinc-400 hover:text-white'
            }`}
          >
            {label}
          </button>
        ))}

        {feeds.length > 1 && (
          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            className="ml-auto rounded-full border border-white/10 bg-black/50 px-3 py-1.5 text-xs text-zinc-200 focus:outline-none"
          >
            <option value="all" className="bg-[#0d0f12]">All Sources</option>
            {feeds.map((f) => (
              <option key={f.id} value={f.id} className="bg-[#0d0f12]">
                {f.title}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Editorial Feed Grid */}
      {loadingFeeds && visibleArticles.length === 0 ? (
        <div className="grid gap-4 md:grid-cols-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="glass-card h-36 animate-pulse rounded-2xl bg-white/[0.04]" />
          ))}
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {visibleArticles.slice(0, 28).map(({ article, report }, idx) => {
            const preset = BENEFIT_PRESETS[article.benefitLevel]
            return (
              <motion.article
                key={article.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: Math.min(idx * 0.02, 0.2), duration: 0.3 }}
                className="glass-card group flex flex-col justify-between rounded-2xl p-5"
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-zinc-400">
                      {article.source}
                    </span>
                    <span
                      title={report.reason}
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${preset.pillClass}`}
                    >
                      Val {report.score} · {report.multiplier}x
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleOpenArticle(article)}
                    className="mt-2.5 text-left"
                  >
                    <h3 className="font-display text-2xl font-medium leading-snug text-white transition group-hover:text-teal-200">
                      {article.title}
                    </h3>
                  </button>
                  {article.snippet && (
                    <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-zinc-400">
                      {article.snippet}
                    </p>
                  )}
                  <p className="mt-2 text-[10px] text-zinc-500">{report.reason}</p>
                </div>

                <div className="mt-4 flex items-center justify-between gap-2 border-t border-white/[0.06] pt-3">
                  <span className="text-[11px] text-zinc-500">
                    {article.published ? new Date(article.published).toLocaleDateString() : 'Recent'}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleSaveBookmark(article)}
                      title="Save to Bookmarks"
                      className="rounded-full border border-white/10 p-1.5 text-zinc-400 hover:border-emerald-400/40 hover:text-emerald-300"
                    >
                      <Bookmark className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleOpenArticle(article)}
                      className="rounded-full bg-teal-400/20 px-3.5 py-1.5 text-[11px] font-semibold text-teal-100 ring-1 ring-teal-300/35 transition hover:bg-teal-400/30"
                    >
                      Read Inside App
                    </button>
                  </div>
                </div>
              </motion.article>
            )
          })}
        </div>
      )}
    </div>
  )
}
