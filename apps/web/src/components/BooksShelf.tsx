import { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowLeft,
  Bookmark,
  BookOpen,
  Check,
  CheckCircle2,
  Clock,
  FileText,
  ListPlus,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react'
import type {
  ActiveSession,
  BenefitLevel,
  DopamineTier,
  MediaItem,
  MediaStatus,
  ParsedArticleContent,
} from '../types'
import { BENEFIT_PRESETS } from '../lib/budgetEngine'
import { fetchInAppArticle } from '../lib/newsReader'
import { searchOnlineBooks, type BookSearchResult } from '../lib/bookSearch'
import { deleteBookArt, listBookArtIds } from '../lib/bookArtStore'
import { BookSanctuaryModal } from './BookSanctuaryModal'

interface BooksShelfProps {
  items: MediaItem[]
  activeSession: ActiveSession | null
  calmGrayscale: boolean
  pcSyncStatus?: 'synced' | 'offline' | 'syncing'
  onSyncFromPc?: () => void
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
  onSetSessionPaused: (paused: boolean) => void
  onStopSession: () => void
}

function normTitle(t: string): string {
  return t
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]|:.*$/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

export function BooksShelf({
  items,
  activeSession,
  calmGrayscale,
  pcSyncStatus,
  onSyncFromPc,
  onAddItem,
  onUpdateItem,
  onDeleteItem,
  onStartSession,
  onSetSessionPaused,
  onStopSession,
}: BooksShelfProps) {
  const books = items.filter((i) => i.category === 'book')
  const bookmarks = items.filter((i) => i.category === 'bookmark')

  const [section, setSection] = useState<'books' | 'bookmarks'>('books')
  const [filter, setFilter] = useState<'all' | MediaStatus>('all')
  const [showBulkModal, setShowBulkModal] = useState(false)
  const [showManualForm, setShowManualForm] = useState(false)
  const [bulkText, setBulkText] = useState('')
  const [title, setTitle] = useState('')
  const [author, setAuthor] = useState('')
  const [totalPages, setTotalPages] = useState('300')

  // Online book cover search
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState<BookSearchResult[]>([])
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [hasSearched, setHasSearched] = useState(false)

  // Selected book modal (Timer/Page Goal + Google Flow Art)
  const [selectedBookId, setSelectedBookId] = useState<string | null>(null)
  const [artBookIds, setArtBookIds] = useState<Set<string>>(() => new Set())

  // Bookmark form
  const [bmUrl, setBmUrl] = useState('')
  const [bmTitle, setBmTitle] = useState('')
  const [bmBenefit, setBmBenefit] = useState<BenefitLevel>('free')

  // In-app bookmark reader
  const [readingBookmark, setReadingBookmark] = useState<MediaItem | null>(null)
  const [bmContent, setBmContent] = useState<ParsedArticleContent | null>(null)
  const [loadingBm, setLoadingBm] = useState(false)

  // Local PDF / TXT / MD reader
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [readerDoc, setReaderDoc] = useState<{
    name: string
    kind: 'pdf' | 'text'
    url?: string
    text?: string
  } | null>(null)

  const refreshArtIds = useCallback(async () => {
    try {
      const ids = await listBookArtIds()
      setArtBookIds(new Set(ids))
    } catch {
      // ignore IDB read failures
    }
  }, [])

  useEffect(() => {
    void refreshArtIds()
    const onArtUpdated = () => {
      void refreshArtIds()
    }
    window.addEventListener('sanctuary-book-art-updated', onArtUpdated)
    return () => window.removeEventListener('sanctuary-book-art-updated', onArtUpdated)
  }, [refreshArtIds])

  const filteredBooks =
    filter === 'all' ? books : books.filter((b) => b.status === filter)

  const shelfTitleSet = new Set(books.map((b) => normTitle(b.title)))
  const selectedBook = selectedBookId ? books.find((b) => b.id === selectedBookId) ?? null : null

  const handleBookSearch = async (e?: React.FormEvent) => {
    e?.preventDefault()
    const q = searchQuery.trim()
    if (q.length < 2) return
    setSearching(true)
    setSearchError(null)
    setHasSearched(true)
    try {
      const results = await searchOnlineBooks(q)
      setSearchResults(results)
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Failed to search books online.')
      setSearchResults([])
    } finally {
      setSearching(false)
    }
  }

  const handleAddSearchResult = (result: BookSearchResult) => {
    onAddItem({
      category: 'book',
      title: result.title,
      subtitle: result.author || 'Unknown Author',
      url: '',
      thumbnailUrl: result.coverUrl,
      tier: 'green',
      benefitLevel: 'free',
      status: 'queued',
      progressCurrent: 0,
      progressTotal: result.pageCount || 300,
      notes: result.description || '',
      metadata: {
        unit: 'pages',
        publishYear: result.publishYear ?? undefined,
        subjects: result.subjects.join(', '),
        source: result.source,
      },
    })
  }

  const handleAddSingle = (e: React.FormEvent) => {
    e.preventDefault()
    if (!title.trim()) return
    const pages = Math.max(1, parseInt(totalPages, 10) || 300)
    onAddItem({
      category: 'book',
      title: title.trim(),
      subtitle: author.trim() || 'Book List',
      url: '',
      thumbnailUrl: '',
      tier: 'green',
      benefitLevel: 'free',
      status: 'queued',
      progressCurrent: 0,
      progressTotal: pages,
      notes: '',
      metadata: { unit: 'pages' },
    })
    setTitle('')
    setAuthor('')
    setShowManualForm(false)
  }

  const handleDeleteBookWithArt = (bookId: string) => {
    void deleteBookArt(bookId).then(() => refreshArtIds())
    if (activeSession?.itemId === bookId) onStopSession()
    if (selectedBookId === bookId) setSelectedBookId(null)
    onDeleteItem(bookId)
  }

  const handleAddBookmark = (e: React.FormEvent) => {
    e.preventDefault()
    if (!bmUrl.trim()) return
    const url = /^https?:\/\//i.test(bmUrl.trim()) ? bmUrl.trim() : `https://${bmUrl.trim()}`
    let host = url
    try {
      host = new URL(url).hostname.replace(/^www\./, '')
    } catch {
      // keep raw
    }
    const preset = BENEFIT_PRESETS[bmBenefit]
    onAddItem({
      category: 'bookmark',
      title: bmTitle.trim() || host,
      subtitle: `${host} · ${preset.shortLabel}`,
      url,
      thumbnailUrl: '',
      tier: preset.tier,
      benefitLevel: bmBenefit,
      status: 'queued',
      progressCurrent: 0,
      progressTotal: 0,
      notes: '',
      metadata: {},
    })
    setBmUrl('')
    setBmTitle('')
  }

  const handleReadBookmark = async (item: MediaItem) => {
    const b: BenefitLevel = item.benefitLevel ?? 'beneficial'
    const preset = BENEFIT_PRESETS[b]
    setReadingBookmark(item)
    setBmContent(null)
    setLoadingBm(true)
    onStartSession('article', preset.tier, item.title, item.id, false, b, preset.multiplier)
    try {
      const parsed = await fetchInAppArticle(item.url)
      setBmContent(parsed)
    } catch {
      setBmContent({
        title: item.title,
        siteName: item.subtitle,
        leadImage: item.thumbnailUrl,
        readingMinutes: 2,
        url: item.url,
        blocks: [],
        fallback: true,
        reason: 'Showing saved notes inside Sanctuary.',
      })
    } finally {
      setLoadingBm(false)
    }
  }

  const handleBulkImport = (e: React.FormEvent) => {
    e.preventDefault()
    const lines = bulkText
      .split(/\r?\n/)
      .map((l) => l.replace(/^[-*•\d.)\s]+/, '').trim())
      .filter(Boolean)

    for (const line of lines) {
      let bookTitle = line
      let bookAuthor = 'My Book List'
      const dashParts = line.split(/\s+[-—]\s+/)
      if (dashParts.length >= 2) {
        bookTitle = dashParts[0].trim()
        bookAuthor = dashParts.slice(1).join(' - ').trim()
      } else {
        const byMatch = line.match(/^(.+?)\s+by\s+(.+)$/i)
        if (byMatch) {
          bookTitle = byMatch[1].trim()
          bookAuthor = byMatch[2].trim()
        }
      }

      onAddItem({
        category: 'book',
        title: bookTitle,
        subtitle: bookAuthor,
        url: '',
        thumbnailUrl: '',
        tier: 'green',
        benefitLevel: 'free',
        status: 'queued',
        progressCurrent: 0,
        progressTotal: 300,
        notes: '',
        metadata: { unit: 'pages' },
      })
    }

    setBulkText('')
    setShowBulkModal(false)
  }

  const handleOpenLocalBook = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const lower = file.name.toLowerCase()
    if (lower.endsWith('.pdf')) {
      const url = URL.createObjectURL(file)
      setReaderDoc({ name: file.name, kind: 'pdf', url })
      onStartSession('book', 'green', `Reading: ${file.name}`, undefined, false, 'free', 0)
    } else {
      const text = await file.text()
      setReaderDoc({ name: file.name, kind: 'text', text })
      onStartSession('book', 'green', `Reading: ${file.name}`, undefined, false, 'free', 0)
    }
    e.target.value = ''
  }

  // In-App Bookmark Reader View
  if (readingBookmark) {
    const b: BenefitLevel = readingBookmark.benefitLevel ?? 'beneficial'
    const preset = BENEFIT_PRESETS[b]
    return (
      <div className="space-y-4">
        <div className="glass-panel flex items-center justify-between gap-2 rounded-2xl px-4 py-2.5">
          <button
            type="button"
            onClick={() => {
              setReadingBookmark(null)
              setBmContent(null)
              onStopSession()
            }}
            className="flex items-center gap-1.5 rounded-full border border-white/15 bg-black/50 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-white/10"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Bookmarks
          </button>
          <span className={`rounded-full border px-2.5 py-1 text-[10px] font-semibold ${preset.pillClass}`}>
            {preset.shortLabel}
          </span>
        </div>

        <article className="glass-panel mx-auto max-w-3xl rounded-[2rem] p-6 sm:p-10">
          <div className="flex items-center gap-2 text-[11px] text-emerald-300">
            <span className="uppercase tracking-[0.18em]">{bmContent?.siteName || readingBookmark.subtitle}</span>
            {bmContent?.readingMinutes && (
              <>
                <span>·</span>
                <span className="flex items-center gap-1 text-zinc-400">
                  <Clock className="h-3 w-3" /> {bmContent.readingMinutes} min read
                </span>
              </>
            )}
          </div>
          <h1 className="font-display mt-3 text-3xl font-medium leading-tight text-white sm:text-5xl">
            {bmContent?.title || readingBookmark.title}
          </h1>

          {bmContent?.leadImage && (
            <img
              src={bmContent.leadImage}
              alt=""
              className={`mt-6 max-h-[360px] w-full rounded-2xl object-cover ${
                calmGrayscale ? 'grayscale opacity-80' : ''
              }`}
            />
          )}

          {loadingBm ? (
            <div className="mt-8 space-y-3">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="h-4 animate-pulse rounded bg-white/[0.07]" />
              ))}
            </div>
          ) : bmContent && bmContent.blocks.length > 0 ? (
            <div className="mt-8 space-y-5 text-[16px] leading-[1.8] text-zinc-200">
              {bmContent.blocks.map((block, idx) =>
                block.type === 'h2' ? (
                  <h2 key={idx} className="font-display pt-3 text-3xl font-medium text-white">
                    {block.text}
                  </h2>
                ) : block.type === 'h3' ? (
                  <h3 key={idx} className="pt-2 text-lg font-semibold text-zinc-100">
                    {block.text}
                  </h3>
                ) : block.type === 'quote' ? (
                  <blockquote key={idx} className="border-l-2 border-emerald-400/60 pl-5 italic text-zinc-200">
                    {block.text}
                  </blockquote>
                ) : (
                  <p key={idx}>{block.text}</p>
                ),
              )}
            </div>
          ) : (
            <div className="mt-8 rounded-2xl border border-white/10 bg-black/40 p-6 text-sm text-zinc-300">
              {readingBookmark.notes || bmContent?.reason || 'No extractable text found for this bookmark.'}
            </div>
          )}
        </article>
      </div>
    )
  }

  return (
    <div className="space-y-5">
      {/* Emerald Sanctuary Banner */}
      <div className="volumetric-beams beams-emerald glass-panel relative overflow-hidden rounded-[2rem] border-emerald-400/20 p-6">
        <div className="relative z-10 flex flex-wrap items-end justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300/25 bg-emerald-400/10 px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.2em] text-emerald-200">
              <Sparkles className="h-3 w-3" /> Reading Sanctuary · Always Unlocked (0x)
            </span>
            <h1 className="font-display mt-2.5 text-3xl font-medium text-white sm:text-4xl">
              Bookmarks & <span className="italic text-emerald-300">Book List</span>
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-full border border-white/10 bg-black/45 p-1">
              <button
                type="button"
                onClick={() => setSection('books')}
                className={`flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                  section === 'books' ? 'bg-emerald-400/25 text-emerald-100' : 'text-zinc-400 hover:text-white'
                }`}
              >
                <BookOpen className="h-3.5 w-3.5" /> Books ({books.length})
              </button>
              <button
                type="button"
                onClick={() => setSection('bookmarks')}
                className={`flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                  section === 'bookmarks' ? 'bg-emerald-400/25 text-emerald-100' : 'text-zinc-400 hover:text-white'
                }`}
              >
                <Bookmark className="h-3.5 w-3.5" /> Bookmarks ({bookmarks.length})
              </button>
            </div>
          </div>
        </div>
      </div>

      {section === 'bookmarks' ? (
        <div className="space-y-4">
          <form onSubmit={handleAddBookmark} className="glass-card grid gap-2.5 rounded-3xl p-4 sm:grid-cols-12">
            <input
              type="text"
              value={bmUrl}
              onChange={(e) => setBmUrl(e.target.value)}
              placeholder="Paste webpage or essay URL to read inside Sanctuary..."
              className="rounded-2xl border border-white/10 bg-black/45 px-3.5 py-2.5 text-xs text-white placeholder-zinc-500 sm:col-span-5"
            />
            <input
              type="text"
              value={bmTitle}
              onChange={(e) => setBmTitle(e.target.value)}
              placeholder="Title (optional)..."
              className="rounded-2xl border border-white/10 bg-black/45 px-3.5 py-2.5 text-xs text-white placeholder-zinc-500 sm:col-span-3"
            />
            <select
              value={bmBenefit}
              onChange={(e) => setBmBenefit(e.target.value as BenefitLevel)}
              className="rounded-2xl border border-white/10 bg-black/45 px-2.5 py-2.5 text-xs text-white sm:col-span-2"
            >
              <option value="free" className="bg-[#0d0f12]">0x Study/Free</option>
              <option value="beneficial" className="bg-[#0d0f12]">0.5x Benefit</option>
              <option value="balanced" className="bg-[#0d0f12]">1.0x Normal</option>
              <option value="entertainment" className="bg-[#0d0f12]">2.0x Fun</option>
            </select>
            <button
              type="submit"
              className="flex items-center justify-center gap-1 rounded-2xl bg-emerald-400/20 px-3 py-2.5 text-xs font-semibold text-emerald-100 ring-1 ring-emerald-300/35 sm:col-span-2"
            >
              <Plus className="h-3.5 w-3.5" /> Save
            </button>
          </form>

          <div className="grid gap-4 md:grid-cols-2">
            {bookmarks.map((bm) => {
              const b: BenefitLevel = bm.benefitLevel ?? 'beneficial'
              const preset = BENEFIT_PRESETS[b]
              return (
                <div key={bm.id} className="glass-card flex flex-col justify-between rounded-3xl p-5">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${preset.pillClass}`}>
                        {preset.shortLabel}
                      </span>
                      <button
                        type="button"
                        onClick={() => onDeleteItem(bm.id)}
                        className="text-zinc-500 hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <h3 className="font-display mt-3 text-2xl font-medium text-white">{bm.title}</h3>
                    <p className="mt-0.5 truncate text-[11px] text-zinc-500">{bm.url}</p>
                    {bm.notes && (
                      <p className="mt-2 line-clamp-2 text-xs text-zinc-400">{bm.notes}</p>
                    )}
                  </div>
                  <div className="mt-4 flex justify-end">
                    <button
                      type="button"
                      onClick={() => void handleReadBookmark(bm)}
                      className="rounded-full bg-emerald-400/20 px-4 py-1.5 text-xs font-semibold text-emerald-100 ring-1 ring-emerald-300/35 hover:bg-emerald-400/30"
                    >
                      Read Inside App
                    </button>
                  </div>
                </div>
              )
            })}
            {bookmarks.length === 0 && (
              <div className="glass-card rounded-3xl p-10 text-center text-xs text-zinc-500 md:col-span-2">
                No bookmarks yet. Save any essay, blog, or news article to read distraction-free inside Sanctuary.
              </div>
            )}
          </div>
        </div>
      ) : (
        <>
          {/* Online Cover Search Bar */}
          <div className="glass-card rounded-3xl p-4 sm:p-5">
            <form onSubmit={(e) => void handleBookSearch(e)} className="flex flex-col gap-2.5 sm:flex-row">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-emerald-300/80" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search any book online (title or author) to pull its cover..."
                  className="w-full rounded-2xl border border-white/10 bg-black/50 py-3 pr-10 pl-11 text-xs text-white placeholder-zinc-500 focus:border-emerald-400/45 focus:outline-none sm:text-sm"
                />
                {(searchQuery || hasSearched) && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('')
                      setSearchResults([])
                      setHasSearched(false)
                      setSearchError(null)
                    }}
                    className="absolute top-1/2 right-3 -translate-y-1/2 rounded-full p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <button
                type="submit"
                disabled={searching || searchQuery.trim().length < 2}
                className="flex items-center justify-center gap-2 rounded-2xl bg-emerald-400 px-6 py-3 text-xs font-semibold text-black transition hover:bg-emerald-300 disabled:opacity-50"
              >
                {searching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
                Search Covers
              </button>
            </form>

            {searchError && (
              <p className="mt-3 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-200">
                {searchError}
              </p>
            )}

            {/* Search Results Cover Grid */}
            <AnimatePresence>
              {hasSearched && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  className="overflow-hidden"
                >
                  <div className="mt-4 border-t border-white/[0.08] pt-4">
                    <div className="mb-3 flex items-center justify-between text-[11px] text-zinc-400">
                      <span>
                        {searching
                          ? 'Searching Apple Books, Open Library & Google Books...'
                          : `${searchResults.length} online cover${searchResults.length === 1 ? '' : 's'} found`}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setSearchResults([])
                          setHasSearched(false)
                        }}
                        className="text-zinc-400 hover:text-white"
                      >
                        Close results
                      </button>
                    </div>

                    {searching ? (
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                        {Array.from({ length: 6 }).map((_, i) => (
                          <div key={i} className="space-y-2">
                            <div className="aspect-[2/3] animate-pulse rounded-2xl bg-white/[0.07]" />
                            <div className="h-3 w-3/4 animate-pulse rounded bg-white/[0.06]" />
                          </div>
                        ))}
                      </div>
                    ) : searchResults.length === 0 ? (
                      <p className="py-6 text-center text-xs text-zinc-500">
                        No matching books found. Try a shorter title or add it manually below.
                      </p>
                    ) : (
                      <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                        {searchResults.map((res) => {
                          const onShelf = shelfTitleSet.has(normTitle(res.title))
                          return (
                            <div
                              key={res.id}
                              className="flex flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-black/45 p-2 transition hover:border-emerald-400/35"
                            >
                              <div className="relative aspect-[2/3] overflow-hidden rounded-xl bg-zinc-900">
                                {res.coverUrl ? (
                                  <img
                                    src={res.coverUrl}
                                    alt={res.title}
                                    loading="lazy"
                                    className="h-full w-full object-cover"
                                  />
                                ) : (
                                  <div className="flex h-full flex-col items-center justify-center bg-gradient-to-br from-emerald-950/60 to-black p-2 text-center">
                                    <BookOpen className="h-5 w-5 text-emerald-300/60" />
                                    <span className="mt-1.5 line-clamp-3 text-[10px] font-medium text-zinc-300">
                                      {res.title}
                                    </span>
                                  </div>
                                )}
                                {res.publishYear && (
                                  <span className="absolute top-1.5 left-1.5 rounded-full bg-black/70 px-2 py-0.5 font-mono-num text-[9px] text-zinc-200 backdrop-blur-md">
                                    {res.publishYear}
                                  </span>
                                )}
                              </div>
                              <h4 className="mt-2 line-clamp-2 text-[11px] font-semibold leading-snug text-white">
                                {res.title}
                              </h4>
                              <p className="mt-0.5 truncate text-[10px] text-zinc-400">
                                {res.author || res.source}
                              </p>
                              <div className="mt-auto pt-2">
                                <button
                                  type="button"
                                  disabled={onShelf}
                                  onClick={() => handleAddSearchResult(res)}
                                  className={`flex w-full items-center justify-center gap-1 rounded-xl py-1.5 text-[10px] font-semibold transition ${
                                    onShelf
                                      ? 'border border-emerald-400/25 bg-emerald-500/15 text-emerald-200'
                                      : 'bg-emerald-400/20 text-emerald-100 ring-1 ring-emerald-300/35 hover:bg-emerald-400 hover:text-black'
                                  }`}
                                >
                                  {onShelf ? (
                                    <>
                                      <Check className="h-3 w-3" /> On Shelf
                                    </>
                                  ) : (
                                    <>
                                      <Plus className="h-3 w-3" /> Add to Shelf
                                    </>
                                  )}
                                </button>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Filter & Tools Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  ['all', `All (${books.length})`],
                  ['in_progress', `Reading (${books.filter((b) => b.status === 'in_progress').length})`],
                  ['queued', `To Read (${books.filter((b) => b.status === 'queued').length})`],
                  ['completed', `Finished (${books.filter((b) => b.status === 'completed').length})`],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setFilter(val)}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                    filter === val
                      ? 'bg-emerald-400/20 text-emerald-100 ring-1 ring-emerald-300/40'
                      : 'border border-white/[0.08] bg-black/35 text-zinc-400 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowManualForm((v) => !v)}
                className="flex items-center gap-1.5 rounded-full border border-white/15 bg-black/40 px-3.5 py-1.5 text-xs font-medium text-zinc-200 hover:border-emerald-400/35 hover:text-white"
              >
                <Plus className="h-3.5 w-3.5" /> Manual Book
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.txt,.md"
                onChange={handleOpenLocalBook}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-black/40 px-3.5 py-1.5 text-xs font-medium text-emerald-100 hover:bg-emerald-500/20"
              >
                <FileText className="h-3.5 w-3.5" /> Local PDF / TXT
              </button>
              <button
                type="button"
                onClick={() => setShowBulkModal(true)}
                className="flex items-center gap-1.5 rounded-full bg-emerald-400/25 px-3.5 py-1.5 text-xs font-semibold text-emerald-50 ring-1 ring-emerald-300/45 hover:bg-emerald-400/35"
              >
                <ListPlus className="h-3.5 w-3.5" /> Bulk Import
              </button>
            </div>
          </div>

          {/* Collapsible Manual Add Form */}
          <AnimatePresence>
            {showManualForm && (
              <motion.form
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                onSubmit={handleAddSingle}
                className="glass-card grid gap-2.5 overflow-hidden rounded-3xl p-4 sm:grid-cols-12"
              >
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Book title..."
                  className="rounded-2xl border border-white/10 bg-black/45 px-4 py-2.5 text-xs text-white placeholder-zinc-500 sm:col-span-5"
                />
                <input
                  type="text"
                  value={author}
                  onChange={(e) => setAuthor(e.target.value)}
                  placeholder="Author (optional)..."
                  className="rounded-2xl border border-white/10 bg-black/45 px-4 py-2.5 text-xs text-white placeholder-zinc-500 sm:col-span-3"
                />
                <input
                  type="number"
                  min={1}
                  value={totalPages}
                  onChange={(e) => setTotalPages(e.target.value)}
                  placeholder="Pages"
                  className="rounded-2xl border border-white/10 bg-black/45 px-4 py-2.5 text-xs text-white placeholder-zinc-500 sm:col-span-2"
                />
                <button
                  type="submit"
                  className="flex items-center justify-center gap-1.5 rounded-2xl bg-emerald-400/20 px-3 py-2.5 text-xs font-semibold text-emerald-100 ring-1 ring-emerald-300/35 sm:col-span-2"
                >
                  <Plus className="h-3.5 w-3.5" /> Add
                </button>
              </motion.form>
            )}
          </AnimatePresence>

          {/* Local PDF/TXT Reader */}
          <AnimatePresence>
            {readerDoc && (
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                className="glass-panel overflow-hidden rounded-3xl border-emerald-400/30"
              >
                <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-3.5">
                  <span className="flex items-center gap-2 text-sm font-medium text-emerald-100">
                    <BookOpen className="h-4 w-4 text-emerald-400" />
                    {readerDoc.name}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (readerDoc.url) URL.revokeObjectURL(readerDoc.url)
                      setReaderDoc(null)
                    }}
                    className="flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs text-zinc-200 hover:bg-white/15"
                  >
                    <X className="h-3.5 w-3.5" /> Close Reader
                  </button>
                </div>
                {readerDoc.kind === 'pdf' && readerDoc.url ? (
                  <iframe
                    src={readerDoc.url}
                    title={readerDoc.name}
                    className="h-[70vh] w-full bg-zinc-900"
                  />
                ) : (
                  <div className="max-h-[65vh] overflow-y-auto bg-[#0b0e0d] p-7 sm:p-12">
                    <pre className="font-display mx-auto max-w-2xl whitespace-pre-wrap text-xl leading-9 text-zinc-100">
                      {readerDoc.text}
                    </pre>
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>

          {/* Visual 2:3 Book Cover Grid */}
          {filteredBooks.length === 0 ? (
            <div className="glass-card flex flex-col items-center justify-center rounded-[2rem] p-12 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-400/30">
                <BookOpen className="h-6 w-6" />
              </div>
              <h3 className="font-display mt-4 text-2xl font-medium text-white">
                {books.length === 0 ? 'Your Bookshelf is Empty' : 'No Books in This Filter'}
              </h3>
              <p className="mt-1.5 max-w-md text-xs text-zinc-400">
                {books.length === 0
                  ? 'Search any book title or author above to pull its real cover online, add it to your shelf, and attach AI backdrop art.'
                  : 'Switch filter tabs or search online to add another book.'}
              </p>
              {books.length === 0 && onSyncFromPc && (
                <button
                  type="button"
                  onClick={onSyncFromPc}
                  className="mt-5 rounded-full bg-emerald-400 px-5 py-2.5 text-xs font-semibold text-black hover:bg-emerald-300"
                >
                  {pcSyncStatus === 'syncing'
                    ? 'Syncing Books From PC...'
                    : 'Sync Books From My PC (Wi-Fi)'}
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
              {filteredBooks.map((book, idx) => {
                const total = Math.max(1, book.progressTotal || 300)
                const pct = Math.min(100, Math.round((book.progressCurrent / total) * 100))
                const isReadingThis = activeSession?.itemId === book.id
                const overallRating =
                  typeof book.metadata.overallRating === 'number' ? book.metadata.overallRating : null
                const hasFlowArt =
                  artBookIds.has(book.id) ||
                  (typeof book.metadata.customArtUrl === 'string' &&
                    book.metadata.customArtUrl.trim().length > 0)

                return (
                  <motion.div
                    key={book.id}
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: idx * 0.03, duration: 0.28 }}
                    onClick={() => setSelectedBookId(book.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        setSelectedBookId(book.id)
                      }
                    }}
                    className={`glass-card group relative flex cursor-pointer flex-col overflow-hidden rounded-3xl p-2.5 text-left transition duration-300 hover:-translate-y-1 hover:border-emerald-400/45 ${
                      isReadingThis ? 'border-emerald-400/60 bg-emerald-950/25 ring-1 ring-emerald-400/35' : ''
                    }`}
                  >
                    {/* 2:3 Portrait Cover */}
                    <div className="relative aspect-[2/3] w-full overflow-hidden rounded-2xl bg-[#0d1110]">
                      {book.thumbnailUrl ? (
                        <img
                          src={book.thumbnailUrl}
                          alt={book.title}
                          loading="lazy"
                          className={`h-full w-full object-cover transition duration-500 group-hover:scale-[1.03] ${
                            calmGrayscale ? 'grayscale-[25%] group-hover:grayscale-0' : ''
                          }`}
                        />
                      ) : (
                        <div className="flex h-full flex-col justify-between bg-gradient-to-br from-emerald-950/80 via-[#0e1413] to-black p-4">
                          <BookOpen className="h-5 w-5 text-emerald-300/70" />
                          <div>
                            <h3 className="font-display line-clamp-3 text-xl font-medium leading-tight text-white">
                              {book.title}
                            </h3>
                            <p className="mt-1 line-clamp-1 text-[10px] uppercase tracking-[0.14em] text-emerald-200/70">
                              {book.subtitle}
                            </p>
                          </div>
                        </div>
                      )}

                      {/* Top Badges */}
                      <div className="pointer-events-none absolute top-2 left-2 flex flex-col gap-1">
                        {hasFlowArt && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300/40 bg-black/70 px-2 py-0.5 text-[9px] font-semibold text-emerald-200 backdrop-blur-md">
                            <Sparkles className="h-2.5 w-2.5" /> Flow AI Art
                          </span>
                        )}
                        {book.status === 'completed' ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/35 bg-emerald-500/25 px-2 py-0.5 text-[9px] font-semibold text-emerald-100 backdrop-blur-md">
                            <CheckCircle2 className="h-2.5 w-2.5" /> Finished
                          </span>
                        ) : isReadingThis ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300/50 bg-emerald-400 px-2 py-0.5 text-[9px] font-semibold text-black">
                            Reading Now
                          </span>
                        ) : book.status === 'in_progress' ? (
                          <span className="inline-flex w-fit items-center rounded-full border border-white/15 bg-black/65 px-2 py-0.5 text-[9px] font-medium text-zinc-100 backdrop-blur-md">
                            Reading
                          </span>
                        ) : null}
                      </div>

                      {/* Delete Button */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          handleDeleteBookWithArt(book.id)
                        }}
                        title="Delete book"
                        className="absolute top-2 right-2 rounded-full border border-white/15 bg-black/65 p-1.5 text-zinc-300 opacity-85 backdrop-blur-md transition hover:border-rose-400/50 hover:bg-rose-500/30 hover:text-rose-100 sm:opacity-0 sm:group-hover:opacity-100"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>

                      {/* Overall Rating Badge from Arc Scores */}
                      {overallRating !== null && (
                        <div className="pointer-events-none absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-full border border-amber-300/45 bg-black/75 px-2.5 py-0.5 font-mono-num text-[11px] font-bold text-amber-200 shadow-lg backdrop-blur-md transition group-hover:opacity-0">
                          <Star className="h-3 w-3 fill-amber-300 text-amber-300" />
                          {overallRating.toFixed(1)}
                        </div>
                      )}

                      {/* Hover Click-to-Read Pill */}
                      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center bg-gradient-to-t from-black/85 via-black/30 to-transparent p-3 opacity-0 transition group-hover:opacity-100">
                        <span className="rounded-full bg-emerald-400 px-3 py-1 text-[10px] font-semibold text-black shadow-lg">
                          Open Reading Studio
                        </span>
                      </div>
                    </div>

                    {/* Metadata & Progress */}
                    <div className="mt-2.5 flex flex-1 flex-col px-1">
                      <h3 className="font-display line-clamp-1 text-lg font-medium text-white">
                        {book.title}
                      </h3>
                      <p className="truncate text-[11px] text-zinc-400">{book.subtitle}</p>
                      <div className="mt-auto pt-2.5">
                        <div className="flex items-center justify-between text-[10px] text-zinc-400">
                          <span>
                            p. <strong className="text-zinc-200">{book.progressCurrent}</strong>/{total}
                          </span>
                          <div className="flex items-center gap-1.5">
                            {overallRating !== null && (
                              <span className="inline-flex items-center gap-0.5 font-mono-num font-semibold text-amber-300">
                                <Star className="h-2.5 w-2.5 fill-amber-300 text-amber-300" />
                                {overallRating.toFixed(1)}/10
                              </span>
                            )}
                            <span className="font-mono-num text-emerald-300">{pct}%</span>
                          </div>
                        </div>
                        <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/[0.08]">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-amber-200 transition-all duration-300"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  </motion.div>
                )
              })}
            </div>
          )}
        </>
      )}

      {/* Book Sanctuary Reading + Google Flow Art Modal */}
      <AnimatePresence>
        {selectedBook && (
          <BookSanctuaryModal
            book={selectedBook}
            activeSession={activeSession}
            calmGrayscale={calmGrayscale}
            onClose={() => setSelectedBookId(null)}
            onUpdateBook={onUpdateItem}
            onDeleteBook={handleDeleteBookWithArt}
            onStartSession={onStartSession}
            onSetSessionPaused={onSetSessionPaused}
            onStopSession={onStopSession}
            onArtChanged={() => void refreshArtIds()}
          />
        )}
      </AnimatePresence>

      {/* Bulk Import Modal */}
      <AnimatePresence>
        {showBulkModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
          >
            <motion.form
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              onSubmit={handleBulkImport}
              className="glass-panel w-full max-w-lg rounded-3xl p-6"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-display text-2xl font-medium text-white">
                  Import Your Book List
                </h3>
                <button
                  type="button"
                  onClick={() => setShowBulkModal(false)}
                  className="rounded-full p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-1.5 text-xs text-zinc-400">
                Paste one book per line (<code className="text-zinc-200">Deep Work - Cal Newport</code> or just titles).
              </p>
              <textarea
                rows={8}
                value={bulkText}
                onChange={(e) => setBulkText(e.target.value)}
                placeholder={`Deep Work - Cal Newport\nThe Psychology of Money - Morgan Housel\nMeditations - Marcus Aurelius`}
                className="mt-4 w-full rounded-2xl border border-white/10 bg-black/50 p-3.5 text-xs text-white placeholder-zinc-500 focus:outline-none"
              />
              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowBulkModal(false)}
                  className="rounded-full border border-white/10 px-4 py-2 text-xs text-zinc-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-full bg-emerald-400/25 px-5 py-2 text-xs font-semibold text-emerald-50 ring-1 ring-emerald-300/45"
                >
                  Import Books
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
