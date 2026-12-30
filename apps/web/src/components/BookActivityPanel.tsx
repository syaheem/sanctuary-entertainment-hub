import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import {
  CheckCircle2,
  Heart,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  Star,
  Trash2,
  Trophy,
  X,
  XCircle,
} from 'lucide-react'
import type { MediaItem } from '../types'
import {
  discoverBookArcs,
  generateBookQuiz,
  getArcDeepRecap,
  getReflectionFeedback,
  type BookArcDeepRecap,
  type BookQuizQuestion,
} from '../lib/bookAi'

interface BookActivityPanelProps {
  book: MediaItem
  onUpdateBook: (id: string, patch: Partial<MediaItem>) => void
}

interface ReflectionEntry {
  id: string
  text: string
  createdAt: string
  aiInsight?: string
  aiFollowUp?: string
  aiThemes?: string[]
}

type ArcTier = 'S' | 'A' | 'B' | 'C' | 'D' | 'unranked'

interface ArcRankingEntry {
  id: string
  name: string
  timeframe: string
  summary: string
  allegianceNotes?: string
  keyMoments?: string[]
  standoutCharacters?: string[]
  deepRecap?: BookArcDeepRecap
  rating?: number | null
  tier: ArcTier
  note: string
}

const TIER_ORDER: Exclude<ArcTier, 'unranked'>[] = ['S', 'A', 'B', 'C', 'D']
const RATING_STEPS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const

const TIER_STYLES: Record<ArcTier, string> = {
  S: 'border-amber-300/60 bg-amber-400/20 text-amber-100',
  A: 'border-emerald-300/50 bg-emerald-400/20 text-emerald-100',
  B: 'border-sky-300/45 bg-sky-400/15 text-sky-100',
  C: 'border-zinc-400/40 bg-zinc-500/20 text-zinc-200',
  D: 'border-rose-400/40 bg-rose-500/20 text-rose-100',
  unranked: 'border-white/10 bg-black/40 text-zinc-400',
}

const TIER_BAR_COLORS: Record<ArcTier, string> = {
  S: 'bg-amber-300',
  A: 'bg-emerald-400',
  B: 'bg-sky-400',
  C: 'bg-zinc-400',
  D: 'bg-rose-400',
  unranked: 'bg-white/10',
}

function clampRating(n: number): number {
  return Math.round(Math.max(0, Math.min(10, n)) * 2) / 2
}

function ratingToTier(rating: number | null | undefined): ArcTier {
  if (typeof rating !== 'number' || Number.isNaN(rating)) return 'unranked'
  if (rating >= 9.0) return 'S'
  if (rating >= 7.5) return 'A'
  if (rating >= 6.0) return 'B'
  if (rating >= 4.0) return 'C'
  return 'D'
}

function tierToDefaultRating(tier: ArcTier): number | null {
  switch (tier) {
    case 'S':
      return 9.5
    case 'A':
      return 8.5
    case 'B':
      return 7.0
    case 'C':
      return 5.0
    case 'D':
      return 3.0
    default:
      return null
  }
}

function normalizeArcs(raw: ArcRankingEntry[]): ArcRankingEntry[] {
  return raw.map((arc) => {
    let rating: number | null = null
    if (typeof arc.rating === 'number' && !Number.isNaN(arc.rating)) {
      rating = clampRating(arc.rating)
    } else if (arc.tier && arc.tier !== 'unranked') {
      rating = tierToDefaultRating(arc.tier)
    }
    return {
      ...arc,
      rating,
      tier: ratingToTier(rating),
    }
  })
}

function computeOverallBookRating(arcs: ArcRankingEntry[]) {
  const rated = arcs.filter(
    (a): a is ArcRankingEntry & { rating: number } =>
      typeof a.rating === 'number' && !Number.isNaN(a.rating),
  )
  if (rated.length === 0) {
    return {
      average: null as number | null,
      ratedCount: 0,
      tier: 'unranked' as ArcTier,
      highest: null as (ArcRankingEntry & { rating: number }) | null,
      lowest: null as (ArcRankingEntry & { rating: number }) | null,
    }
  }
  const sum = rated.reduce((acc, a) => acc + a.rating, 0)
  const average = Math.round((sum / rated.length) * 10) / 10
  let highest = rated[0]
  let lowest = rated[0]
  for (const a of rated) {
    if (a.rating > highest.rating) highest = a
    if (a.rating < lowest.rating) lowest = a
  }
  return {
    average,
    ratedCount: rated.length,
    tier: ratingToTier(average),
    highest,
    lowest,
  }
}

function safeParseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export function BookActivityPanel({ book, onUpdateBook }: BookActivityPanelProps) {
  const [tab, setTab] = useState<'quiz' | 'journal' | 'arcs'>('quiz')
  const totalPages = Math.max(1, book.progressTotal || 300)

  // Quiz state
  const [quizLoading, setQuizLoading] = useState(false)
  const [quizError, setQuizError] = useState<string | null>(null)
  const [spoilerNote, setSpoilerNote] = useState<string>('')
  const [questions, setQuestions] = useState<BookQuizQuestion[]>([])
  const [answers, setAnswers] = useState<Record<string, number>>({})

  // Reflection journal state
  const [reflectionText, setReflectionText] = useState('')
  const [reflectionBusy, setReflectionBusy] = useState(false)
  const [reflectionError, setReflectionError] = useState<string | null>(null)
  const [reflections, setReflections] = useState<ReflectionEntry[]>(() =>
    safeParseJson<ReflectionEntry[]>(book.metadata.reflectionsJson, []),
  )

  // Arc ranking state
  const [arcsLoading, setArcsLoading] = useState(false)
  const [arcsError, setArcsError] = useState<string | null>(null)
  const [customArcName, setCustomArcName] = useState('')
  const [includeSpoilers, setIncludeSpoilers] = useState(true)
  const [detailLevel, setDetailLevel] = useState<'arcs' | 'chapters' | 'deep_chapters'>('chapters')
  const [deepRecapLoadingId, setDeepRecapLoadingId] = useState<string | null>(null)
  const [arcs, setArcs] = useState<ArcRankingEntry[]>(() =>
    normalizeArcs(safeParseJson<ArcRankingEntry[]>(book.metadata.arcRankingsJson, [])),
  )

  useEffect(() => {
    setReflections(safeParseJson<ReflectionEntry[]>(book.metadata.reflectionsJson, []))
    setArcs(normalizeArcs(safeParseJson<ArcRankingEntry[]>(book.metadata.arcRankingsJson, [])))
    setQuestions([])
    setAnswers({})
    setSpoilerNote('')
  }, [book.id])

  const overallStats = computeOverallBookRating(arcs)

  const quizBestScore =
    typeof book.metadata.quizBestScore === 'number' ? book.metadata.quizBestScore : null
  const quizAttempts =
    typeof book.metadata.quizAttempts === 'number' ? book.metadata.quizAttempts : 0

  const answeredCount = questions.filter((q) => answers[q.id] !== undefined).length
  const correctCount = questions.filter((q) => answers[q.id] === q.correctIndex).length
  const quizFinished = questions.length > 0 && answeredCount === questions.length

  // Save best score once quiz finishes
  useEffect(() => {
    if (!quizFinished) return
    const nextBest = quizBestScore === null ? correctCount : Math.max(quizBestScore, correctCount)
    if (nextBest !== quizBestScore || quizAttempts === 0) {
      onUpdateBook(book.id, {
        metadata: {
          ...book.metadata,
          quizBestScore: nextBest,
          quizAttempts: quizAttempts + 1,
        },
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quizFinished])

  const handleGenerateQuiz = async () => {
    setQuizLoading(true)
    setQuizError(null)
    setAnswers({})
    try {
      const res = await generateBookQuiz({
        title: book.title,
        author: book.subtitle,
        subjects: typeof book.metadata.subjects === 'string' ? book.metadata.subjects : '',
        currentPage: book.progressCurrent,
        totalPages,
      })
      setSpoilerNote(res.spoilerNote || '')
      setQuestions(res.questions)
    } catch (err) {
      setQuizError(err instanceof Error ? err.message : 'Failed to generate quiz.')
    } finally {
      setQuizLoading(false)
    }
  }

  const persistReflections = (next: ReflectionEntry[]) => {
    setReflections(next)
    onUpdateBook(book.id, {
      metadata: {
        ...book.metadata,
        reflectionsJson: JSON.stringify(next),
      },
    })
  }

  const handleSaveReflection = async (askAi: boolean) => {
    const text = reflectionText.trim()
    if (!text) return
    setReflectionError(null)

    const baseEntry: ReflectionEntry = {
      id: `ref_${Date.now()}`,
      text,
      createdAt: new Date().toISOString(),
    }

    if (!askAi) {
      persistReflections([baseEntry, ...reflections])
      setReflectionText('')
      return
    }

    setReflectionBusy(true)
    try {
      const fb = await getReflectionFeedback({
        title: book.title,
        author: book.subtitle,
        reflection: text,
        currentPage: book.progressCurrent,
        totalPages,
      })
      persistReflections([
        {
          ...baseEntry,
          aiInsight: fb.insight,
          aiFollowUp: fb.followUpQuestion,
          aiThemes: fb.keyThemes,
        },
        ...reflections,
      ])
      setReflectionText('')
    } catch (err) {
      setReflectionError(err instanceof Error ? err.message : 'AI reflection failed.')
      persistReflections([baseEntry, ...reflections])
      setReflectionText('')
    } finally {
      setReflectionBusy(false)
    }
  }

  const persistArcs = (next: ArcRankingEntry[]) => {
    const normalized = normalizeArcs(next)
    const stats = computeOverallBookRating(normalized)
    setArcs(normalized)
    const nextMetadata: MediaItem['metadata'] = {
      ...book.metadata,
      arcRankingsJson: JSON.stringify(normalized),
      ratedArcCount: stats.ratedCount,
    }
    if (stats.average !== null) {
      nextMetadata.overallRating = stats.average
    } else {
      delete nextMetadata.overallRating
    }
    onUpdateBook(book.id, {
      metadata: nextMetadata,
    })
  }

  const handleDiscoverArcs = async () => {
    setArcsLoading(true)
    setArcsError(null)
    try {
      const res = await discoverBookArcs({
        title: book.title,
        author: book.subtitle,
        subjects: typeof book.metadata.subjects === 'string' ? book.metadata.subjects : '',
        bookBlurb: book.notes ? book.notes.slice(0, 450) : undefined,
        publishYear:
          typeof book.metadata.publishYear === 'number' ? book.metadata.publishYear : undefined,
        includeSpoilers,
        detailLevel,
        currentPage: book.progressCurrent,
        totalPages,
      })
      const existingByName = new Map(arcs.map((a) => [a.name.toLowerCase(), a]))
      const merged: ArcRankingEntry[] = res.arcs.map((a) => {
        const prev = existingByName.get(a.name.toLowerCase())
        const preservedRating =
          typeof prev?.rating === 'number' && !Number.isNaN(prev.rating)
            ? clampRating(prev.rating)
            : prev?.tier && prev.tier !== 'unranked'
              ? tierToDefaultRating(prev.tier)
              : null
        return {
          id: a.id || `arc_${Math.random().toString(36).slice(2, 8)}`,
          name: a.name,
          timeframe: a.timeframe,
          summary: a.summary,
          allegianceNotes:
            typeof a.allegianceNotes === 'string' && a.allegianceNotes.trim()
              ? a.allegianceNotes.trim()
              : undefined,
          keyMoments: Array.isArray(a.keyMoments) ? a.keyMoments : undefined,
          standoutCharacters: Array.isArray(a.standoutCharacters) ? a.standoutCharacters : undefined,
          deepRecap: prev?.deepRecap,
          rating: preservedRating,
          tier: ratingToTier(preservedRating),
          note: prev?.note ?? '',
        }
      })
      persistArcs(merged)
    } catch (err) {
      setArcsError(err instanceof Error ? err.message : 'Failed to discover story arcs.')
    } finally {
      setArcsLoading(false)
    }
  }

  const handleExplainDeeper = async (arc: ArcRankingEntry) => {
    setDeepRecapLoadingId(arc.id)
    setArcsError(null)
    try {
      const deep = await getArcDeepRecap({
        title: book.title,
        author: book.subtitle,
        bookBlurb: book.notes ? book.notes.slice(0, 450) : undefined,
        publishYear:
          typeof book.metadata.publishYear === 'number' ? book.metadata.publishYear : undefined,
        arcName: arc.name,
        timeframe: arc.timeframe,
        summary: arc.summary,
        includeSpoilers,
      })
      persistArcs(arcs.map((a) => (a.id === arc.id ? { ...a, deepRecap: deep } : a)))
    } catch (err) {
      setArcsError(err instanceof Error ? err.message : 'Could not load deeper recap.')
    } finally {
      setDeepRecapLoadingId(null)
    }
  }

  const handleMarkBookFinished = () => {
    onUpdateBook(book.id, {
      status: 'completed',
      progressCurrent: totalPages,
    })
  }

  const handleAddCustomArc = (e: React.FormEvent) => {
    e.preventDefault()
    const name = customArcName.trim()
    if (!name) return
    persistArcs([
      ...arcs,
      {
        id: `arc_custom_${Date.now()}`,
        name,
        timeframe: 'Custom',
        summary: 'Added by you.',
        rating: null,
        tier: 'unranked',
        note: '',
      },
    ])
    setCustomArcName('')
  }

  const handleSetArcRating = (id: string, rating: number | null) => {
    const normalizedRating = rating === null ? null : clampRating(rating)
    persistArcs(
      arcs.map((a) =>
        a.id === id
          ? { ...a, rating: normalizedRating, tier: ratingToTier(normalizedRating) }
          : a,
      ),
    )
  }

  const handleSetArcNote = (id: string, note: string) => {
    persistArcs(arcs.map((a) => (a.id === id ? { ...a, note } : a)))
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Inner Sub-tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex rounded-full border border-white/10 bg-black/45 p-1">
          {(
            [
              ['quiz', 'AI Quiz', Sparkles],
              ['journal', 'What I Enjoyed', Heart],
              ['arcs', 'Rank Story Arcs', Layers],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                tab === id
                  ? 'bg-emerald-400/25 text-emerald-100 ring-1 ring-emerald-300/35'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Icon className="h-3.5 w-3.5" /> {label}
            </button>
          ))}
        </div>

        {tab === 'quiz' && quizBestScore !== null && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/30 bg-amber-400/10 px-3 py-1 text-[11px] font-medium text-amber-100">
            <Trophy className="h-3.5 w-3.5 text-amber-300" /> Best: {quizBestScore} / 4
          </span>
        )}
        {tab === 'arcs' && overallStats.average !== null && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/40 bg-amber-400/15 px-3.5 py-1 font-mono-num text-xs font-bold text-amber-100">
            <Star className="h-3.5 w-3.5 fill-amber-300 text-amber-300" />{' '}
            {overallStats.average.toFixed(1)} / 10
          </span>
        )}
      </div>

      {/* QUIZ TAB */}
      {tab === 'quiz' && (
        <div className="space-y-4">
          <div className="glass-card flex flex-wrap items-center justify-between gap-3 rounded-3xl p-5">
            <div>
              <h3 className="font-display text-2xl font-medium text-white">
                Spoiler-Safe Comprehension Quiz
              </h3>
              <p className="mt-0.5 text-xs text-zinc-400">
                Tailored to <strong className="text-zinc-200">{book.title}</strong> up to page{' '}
                {book.progressCurrent} of {totalPages}.
              </p>
            </div>
            <button
              type="button"
              disabled={quizLoading}
              onClick={() => void handleGenerateQuiz()}
              className="flex items-center gap-2 rounded-2xl bg-emerald-400 px-5 py-2.5 text-xs font-semibold text-black hover:bg-emerald-300 disabled:opacity-60"
            >
              {quizLoading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" /> Crafting Quiz...
                </>
              ) : questions.length > 0 ? (
                <>
                  <RefreshCw className="h-3.5 w-3.5" /> New Quiz
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5" /> Generate Spoiler-Safe Quiz
                </>
              )}
            </button>
          </div>

          {quizError && (
            <p className="rounded-2xl border border-rose-400/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
              {quizError}
            </p>
          )}

          {spoilerNote && (
            <p className="rounded-2xl border border-emerald-400/20 bg-emerald-500/10 px-4 py-2 text-[11px] text-emerald-200">
              {spoilerNote}
            </p>
          )}

          {questions.length > 0 && (
            <div className="space-y-3.5">
              {questions.map((q, idx) => {
                const picked = answers[q.id]
                const isAnswered = picked !== undefined
                return (
                  <motion.div
                    key={q.id}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: idx * 0.05 }}
                    className="glass-card rounded-3xl p-5"
                  >
                    <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-emerald-300">
                      Question {idx + 1} of {questions.length}
                    </p>
                    <h4 className="mt-1.5 text-sm font-medium text-white">{q.question}</h4>
                    <div className="mt-3 grid gap-2 sm:grid-cols-2">
                      {q.options.map((opt, optIdx) => {
                        const isCorrectOpt = optIdx === q.correctIndex
                        const isPicked = picked === optIdx
                        let cls =
                          'border-white/10 bg-black/45 text-zinc-200 hover:border-emerald-400/40'
                        if (isAnswered) {
                          if (isCorrectOpt) {
                            cls = 'border-emerald-400/60 bg-emerald-500/20 text-emerald-100'
                          } else if (isPicked) {
                            cls = 'border-rose-400/60 bg-rose-500/20 text-rose-100'
                          } else {
                            cls = 'border-white/5 bg-black/25 text-zinc-500'
                          }
                        }
                        return (
                          <button
                            key={optIdx}
                            type="button"
                            disabled={isAnswered}
                            onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: optIdx }))}
                            className={`flex items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-left text-xs transition ${cls}`}
                          >
                            <span>{opt}</span>
                            {isAnswered && isCorrectOpt && (
                              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-300" />
                            )}
                            {isAnswered && isPicked && !isCorrectOpt && (
                              <XCircle className="h-4 w-4 shrink-0 text-rose-300" />
                            )}
                          </button>
                        )
                      })}
                    </div>
                    {isAnswered && (
                      <p className="mt-3 rounded-xl border border-white/10 bg-black/40 px-3.5 py-2 text-[11px] leading-relaxed text-zinc-300">
                        {q.explanation}
                      </p>
                    )}
                  </motion.div>
                )
              })}

              {quizFinished && (
                <div className="glass-card flex items-center justify-between rounded-3xl border-emerald-400/35 bg-emerald-500/10 p-5">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-200">
                      Quiz Complete
                    </p>
                    <p className="font-display text-3xl text-white">
                      You scored {correctCount} / {questions.length}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleGenerateQuiz()}
                    className="rounded-full bg-emerald-400 px-5 py-2 text-xs font-semibold text-black hover:bg-emerald-300"
                  >
                    Try Another Set
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* JOURNAL / WHAT I ENJOYED TAB */}
      {tab === 'journal' && (
        <div className="space-y-4">
          <div className="glass-card rounded-3xl p-5">
            <h3 className="font-display text-2xl font-medium text-white">
              What Did You Enjoy About It?
            </h3>
            <p className="mt-0.5 text-xs text-zinc-400">
              Write a favorite scene, insight, or character moment. Ask the AI companion for a deeper reflection and theme tags.
            </p>
            <textarea
              rows={4}
              value={reflectionText}
              onChange={(e) => setReflectionText(e.target.value)}
              placeholder="Write what stood out, surprised you, or stayed in your mind..."
              className="mt-3.5 w-full rounded-2xl border border-white/10 bg-black/50 p-3.5 text-xs leading-relaxed text-white placeholder-zinc-500 focus:border-emerald-400/45 focus:outline-none"
            />
            {reflectionError && (
              <p className="mt-2 text-xs text-rose-300">{reflectionError}</p>
            )}
            <div className="mt-3 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                disabled={!reflectionText.trim() || reflectionBusy}
                onClick={() => void handleSaveReflection(false)}
                className="rounded-full border border-white/15 bg-black/45 px-4 py-2 text-xs font-medium text-zinc-200 hover:bg-white/10 disabled:opacity-50"
              >
                Save Entry
              </button>
              <button
                type="button"
                disabled={!reflectionText.trim() || reflectionBusy}
                onClick={() => void handleSaveReflection(true)}
                className="flex items-center gap-1.5 rounded-full bg-emerald-400 px-5 py-2 text-xs font-semibold text-black hover:bg-emerald-300 disabled:opacity-50"
              >
                {reflectionBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                Ask AI Companion & Save
              </button>
            </div>
          </div>

          {reflections.length === 0 ? (
            <div className="glass-card rounded-3xl p-8 text-center text-xs text-zinc-500">
              Your reading journal for this book is empty. Share one thing you enjoyed above!
            </div>
          ) : (
            <div className="space-y-3">
              {reflections.map((entry) => (
                <div key={entry.id} className="glass-card rounded-3xl p-5">
                  <div className="flex items-start justify-between gap-3">
                    <span className="font-mono-num text-[10px] text-zinc-500">
                      {new Date(entry.createdAt).toLocaleString()}
                    </span>
                    <button
                      type="button"
                      onClick={() => persistReflections(reflections.filter((r) => r.id !== entry.id))}
                      className="text-zinc-500 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-zinc-100">
                    {entry.text}
                  </p>
                  {entry.aiInsight && (
                    <div className="mt-3.5 rounded-2xl border border-emerald-400/25 bg-emerald-500/10 p-3.5">
                      <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-emerald-300">
                        <Sparkles className="h-3 w-3" /> AI Companion Reflection
                      </p>
                      <p className="mt-1.5 text-xs leading-relaxed text-emerald-50">
                        {entry.aiInsight}
                      </p>
                      {entry.aiFollowUp && (
                        <p className="mt-2 text-[11px] italic text-emerald-200/85">
                          To ponder: {entry.aiFollowUp}
                        </p>
                      )}
                      {entry.aiThemes && entry.aiThemes.length > 0 && (
                        <div className="mt-2.5 flex flex-wrap gap-1.5">
                          {entry.aiThemes.map((t) => (
                            <span
                              key={t}
                              className="rounded-full border border-emerald-300/30 bg-black/40 px-2.5 py-0.5 text-[10px] text-emerald-100"
                            >
                              {t}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* STORY ARC & CHAPTER RANKER TAB */}
      {tab === 'arcs' && (
        <div className="space-y-4">
          <div className="glass-card space-y-4 rounded-3xl p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-2xl font-medium text-white">
                  Chapter &amp; Arc Memory Ranker
                </h3>
                <p className="mt-0.5 max-w-xl text-xs text-zinc-400">
                  Search-verified strictly for this single book only (no sequel bleed) with full readable chapter synopses so you can immediately rate each section 0–10.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {book.status !== 'completed' && (
                  <button
                    type="button"
                    onClick={handleMarkBookFinished}
                    className="flex items-center gap-1.5 rounded-2xl border border-emerald-400/35 bg-emerald-500/10 px-4 py-2.5 text-xs font-semibold text-emerald-100 hover:bg-emerald-500/20"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" /> Mark Finished
                  </button>
                )}
                <button
                  type="button"
                  disabled={arcsLoading}
                  onClick={() => void handleDiscoverArcs()}
                  className="flex items-center gap-2 rounded-2xl bg-emerald-400 px-5 py-2.5 text-xs font-semibold text-black hover:bg-emerald-300 disabled:opacity-60"
                >
                  {arcsLoading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" /> Building Breakdown...
                    </>
                  ) : arcs.length > 0 ? (
                    <>
                      <RefreshCw className="h-3.5 w-3.5" /> Regenerate Breakdown
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-3.5 w-3.5" /> Build Detailed Breakdown
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Spoiler & Granularity Toggles */}
            <div className="flex flex-wrap items-center gap-3 border-t border-white/[0.07] pt-3">
              <div className="flex rounded-full border border-white/10 bg-black/50 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setIncludeSpoilers(true)}
                  className={`rounded-full px-3 py-1 font-semibold transition ${
                    includeSpoilers ? 'bg-amber-400/20 text-amber-100' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Full Plot Recap (Finished)
                </button>
                <button
                  type="button"
                  onClick={() => setIncludeSpoilers(false)}
                  className={`rounded-full px-3 py-1 font-semibold transition ${
                    !includeSpoilers ? 'bg-emerald-400/20 text-emerald-100' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Spoiler-Safe (p. {book.progressCurrent})
                </button>
              </div>

              <div className="flex flex-wrap rounded-full border border-white/10 bg-black/50 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setDetailLevel('arcs')}
                  className={`rounded-full px-3 py-1 font-semibold transition ${
                    detailLevel === 'arcs' ? 'bg-emerald-400/25 text-emerald-100' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Story Arcs (8–10)
                </button>
                <button
                  type="button"
                  onClick={() => setDetailLevel('chapters')}
                  className={`rounded-full px-3 py-1 font-semibold transition ${
                    detailLevel === 'chapters' ? 'bg-emerald-400/25 text-emerald-100' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Chapters (12–16)
                </button>
                <button
                  type="button"
                  onClick={() => setDetailLevel('deep_chapters')}
                  className={`rounded-full px-3 py-1 font-semibold transition ${
                    detailLevel === 'deep_chapters' ? 'bg-emerald-400/25 text-emerald-100' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Long Synopsis (20–26)
                </button>
              </div>
            </div>
          </div>

          {arcsError && (
            <p className="rounded-2xl border border-rose-400/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
              {arcsError}
            </p>
          )}

          {/* Overall Book Rating Banner (Driven by 0–10 Arc Scores) */}
          {arcs.length > 0 && (
            <div className="glass-card space-y-4 rounded-3xl border-amber-300/25 bg-gradient-to-br from-amber-500/[0.07] via-black/40 to-emerald-500/[0.05] p-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-amber-200/80">
                    Final Book Rating (Average of Rated Arcs)
                  </p>
                  <div className="mt-1.5 flex flex-wrap items-baseline gap-2.5">
                    <span className="inline-flex items-center gap-2 font-mono-num text-4xl font-bold text-white">
                      <Star className="h-7 w-7 fill-amber-300 text-amber-300" />
                      {overallStats.average !== null ? overallStats.average.toFixed(1) : '—'}
                      <span className="text-lg font-medium text-zinc-400">/ 10</span>
                    </span>
                    {overallStats.average !== null && (
                      <span
                        className={`rounded-full border px-3 py-0.5 text-xs font-bold ${TIER_STYLES[overallStats.tier]}`}
                      >
                        Tier {overallStats.tier}
                      </span>
                    )}
                    <span className="rounded-full border border-white/10 bg-black/45 px-2.5 py-0.5 font-mono-num text-[11px] text-zinc-300">
                      {overallStats.ratedCount} / {arcs.length} arcs rated
                    </span>
                  </div>
                </div>

                {overallStats.highest && (
                  <div className="flex flex-wrap gap-2 text-[11px]">
                    <div className="rounded-2xl border border-amber-300/30 bg-black/45 px-3 py-2">
                      <span className="block text-[9px] font-semibold uppercase tracking-[0.14em] text-amber-300">
                        Peak Arc
                      </span>
                      <span className="font-medium text-white">
                        {overallStats.highest.name}
                      </span>
                      <span className="ml-1.5 font-mono-num font-bold text-amber-200">
                        {overallStats.highest.rating.toFixed(1)}
                      </span>
                    </div>
                    {overallStats.ratedCount >= 2 && overallStats.lowest && (
                      <div className="rounded-2xl border border-white/10 bg-black/45 px-3 py-2">
                        <span className="block text-[9px] font-semibold uppercase tracking-[0.14em] text-zinc-400">
                          Lowest Arc
                        </span>
                        <span className="font-medium text-zinc-200">
                          {overallStats.lowest.name}
                        </span>
                        <span className="ml-1.5 font-mono-num font-bold text-zinc-300">
                          {overallStats.lowest.rating.toFixed(1)}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Arc Rating Curve Bar Strip */}
              <div>
                <div className="flex h-11 items-end gap-1 rounded-2xl border border-white/[0.06] bg-black/40 px-2.5 py-2">
                  {arcs.map((arc, i) => {
                    const hasScore = typeof arc.rating === 'number'
                    const pctHeight = hasScore
                      ? Math.max(12, Math.round((arc.rating! / 10) * 100))
                      : 12
                    return (
                      <div
                        key={arc.id}
                        title={`${i + 1}. ${arc.name} — ${hasScore ? `${arc.rating!.toFixed(1)} / 10` : 'Unrated'}`}
                        className="flex h-full flex-1 items-end"
                      >
                        <div
                          className={`w-full rounded-t-sm transition-all duration-300 ${TIER_BAR_COLORS[arc.tier]}`}
                          style={{ height: `${pctHeight}%` }}
                        />
                      </div>
                    )
                  })}
                </div>
                <p className="mt-1.5 text-[10px] text-zinc-400">
                  {overallStats.average !== null
                    ? 'Arc pacing curve from start to finish — this average automatically saves as your book’s final rating on the shelf.'
                    : 'Rate any chapter or arc from 0 to 10 below to automatically calculate this book’s final rating.'}
                </p>
              </div>
            </div>
          )}

          {/* Live S-to-D Summary Board */}
          {arcs.length > 0 && (
            <div className="glass-card space-y-2 rounded-3xl p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-zinc-400">
                  Your Tier Board (Auto-Derived From 0–10 Scores)
                </p>
                <span className="font-mono-num text-[11px] font-semibold text-emerald-300">
                  {overallStats.ratedCount} / {arcs.length} rated
                </span>
              </div>
              {TIER_ORDER.map((tier) => {
                const items = arcs
                  .filter((a) => a.tier === tier)
                  .sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0))
                if (items.length === 0) return null
                return (
                  <div key={tier} className="flex items-start gap-2.5">
                    <span
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border text-xs font-bold ${TIER_STYLES[tier]}`}
                    >
                      {tier}
                    </span>
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {items.map((a) => (
                        <span
                          key={a.id}
                          className="rounded-full border border-white/10 bg-black/50 px-3 py-1 text-[11px] text-zinc-100"
                        >
                          {a.name}
                          {typeof a.rating === 'number' && (
                            <span className="ml-1.5 font-mono-num font-bold text-amber-200">
                              {a.rating.toFixed(1)}
                            </span>
                          )}
                        </span>
                      ))}
                    </div>
                  </div>
                )
              })}
              {overallStats.ratedCount === 0 && (
                <p className="text-[11px] text-zinc-500">
                  Tap 0–10 on any chapter or arc below to build your tier board and compute the final book rating.
                </p>
              )}
            </div>
          )}

          {/* Add Custom Arc */}
          <form onSubmit={handleAddCustomArc} className="flex gap-2">
            <input
              type="text"
              value={customArcName}
              onChange={(e) => setCustomArcName(e.target.value)}
              placeholder="Or add a custom chapter / scene / arc..."
              className="flex-1 rounded-2xl border border-white/10 bg-black/45 px-4 py-2 text-xs text-white placeholder-zinc-500 focus:border-emerald-400/45 focus:outline-none"
            />
            <button
              type="submit"
              className="flex items-center gap-1 rounded-2xl border border-white/15 bg-black/50 px-4 py-2 text-xs font-medium text-zinc-200 hover:bg-white/10"
            >
              <Plus className="h-3.5 w-3.5" /> Add
            </button>
          </form>

          {arcs.length === 0 ? (
            <div className="glass-card rounded-3xl p-8 text-center text-xs text-zinc-500">
              Click &ldquo;Build Detailed Breakdown&rdquo; above to get event-by-event chapter summaries so you can remember every twist and rank it S–D.
            </div>
          ) : (
            <div className="space-y-3">
              {arcs.map((arc) => (
                <div key={arc.id} className="glass-card rounded-3xl p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="font-display text-2xl font-medium text-white">{arc.name}</h4>
                        <span className="rounded-full border border-emerald-400/25 bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-medium text-emerald-200">
                          {arc.timeframe}
                        </span>
                      </div>
                      <p className="mt-2.5 text-[13px] leading-relaxed text-zinc-100">{arc.summary}</p>

                      {arc.allegianceNotes && (
                        <div className="mt-3 rounded-2xl border border-rose-400/25 bg-rose-500/[0.07] px-3.5 py-2.5">
                          <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-rose-200/90">
                            Clear Facts · Betrayals &amp; Loyalties
                          </p>
                          <p className="mt-1 text-xs leading-relaxed text-rose-50/95">
                            {arc.allegianceNotes}
                          </p>
                        </div>
                      )}

                      {arc.keyMoments && arc.keyMoments.length > 0 && (
                        <ul className="mt-3 space-y-1.5 rounded-2xl border border-white/[0.07] bg-black/35 p-3">
                          {arc.keyMoments.map((moment, idx) => (
                            <li key={idx} className="flex items-start gap-2 text-[11px] leading-relaxed text-zinc-300">
                              <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400/80" />
                              <span>{moment}</span>
                            </li>
                          ))}
                        </ul>
                      )}

                      {arc.standoutCharacters && arc.standoutCharacters.length > 0 && (
                        <div className="mt-2.5 flex flex-wrap gap-1.5">
                          {arc.standoutCharacters.map((ch) => (
                            <span
                              key={ch}
                              className="rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-[10px] text-zinc-300"
                            >
                              {ch}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="flex shrink-0 flex-col items-end gap-2">
                      <div className="flex items-center gap-1.5">
                        {typeof arc.rating === 'number' ? (
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-mono-num text-xs font-bold ${TIER_STYLES[arc.tier]}`}
                          >
                            <Star className="h-3.5 w-3.5 fill-current" />
                            {arc.rating.toFixed(1)} / 10 · {arc.tier}
                          </span>
                        ) : (
                          <span className="rounded-full border border-white/10 bg-black/40 px-3 py-1 text-[11px] text-zinc-500">
                            Unrated
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => persistArcs(arcs.filter((a) => a.id !== arc.id))}
                          className="rounded-lg p-1.5 text-zinc-500 hover:text-rose-400"
                          title="Remove arc"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      <button
                        type="button"
                        disabled={deepRecapLoadingId === arc.id}
                        onClick={() => void handleExplainDeeper(arc)}
                        className="flex items-center gap-1.5 rounded-full border border-amber-300/30 bg-amber-400/10 px-3 py-1 text-[10px] font-semibold text-amber-100 hover:bg-amber-400/20 disabled:opacity-60"
                      >
                        {deepRecapLoadingId === arc.id ? (
                          <>
                            <Loader2 className="h-3 w-3 animate-spin" /> Recalling...
                          </>
                        ) : (
                          <>
                            <Sparkles className="h-3 w-3" /> {arc.deepRecap ? 'Refresh Recap' : 'Explain Deeper'}
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Interactive 0–10 Rating Bar */}
                  <div className="mt-3.5 rounded-2xl border border-white/[0.07] bg-black/35 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-zinc-400">
                        Rate This Arc (0–10)
                      </span>
                      <div className="flex items-center gap-1.5">
                        {typeof arc.rating === 'number' && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleSetArcRating(arc.id, (arc.rating ?? 0) - 0.5)}
                              disabled={arc.rating <= 0}
                              className="rounded-lg border border-white/10 bg-black/50 px-2 py-0.5 font-mono-num text-[10px] font-semibold text-zinc-200 hover:bg-white/10 disabled:opacity-40"
                            >
                              -0.5
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSetArcRating(arc.id, (arc.rating ?? 0) + 0.5)}
                              disabled={arc.rating >= 10}
                              className="rounded-lg border border-white/10 bg-black/50 px-2 py-0.5 font-mono-num text-[10px] font-semibold text-zinc-200 hover:bg-white/10 disabled:opacity-40"
                            >
                              +0.5
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSetArcRating(arc.id, null)}
                              title="Clear rating"
                              className="inline-flex items-center gap-0.5 rounded-lg border border-white/10 bg-black/50 px-2 py-0.5 text-[10px] text-zinc-400 hover:text-rose-300"
                            >
                              <X className="h-3 w-3" /> Clear
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1">
                      {RATING_STEPS.map((score) => {
                        const isExact = arc.rating === score
                        const isHalfAbove = arc.rating === score + 0.5
                        const btnTier = ratingToTier(score)
                        return (
                          <button
                            key={score}
                            type="button"
                            onClick={() => handleSetArcRating(arc.id, score)}
                            className={`h-8 min-w-[30px] flex-1 rounded-lg border font-mono-num text-xs font-bold transition ${
                              isExact
                                ? TIER_STYLES[btnTier]
                                : isHalfAbove
                                  ? `${TIER_STYLES[btnTier]} opacity-80 ring-1 ring-amber-300/40`
                                  : 'border-white/10 bg-black/45 text-zinc-400 hover:border-white/25 hover:text-white'
                            }`}
                          >
                            {score}
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  {arc.deepRecap && (
                    <div className="mt-3.5 rounded-2xl border border-amber-300/25 bg-amber-500/[0.08] p-4">
                      <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-amber-200">
                        Scene-by-Scene Memory Refresher
                      </p>
                      <p className="mt-1.5 text-xs leading-relaxed text-zinc-100">
                        {arc.deepRecap.recap}
                      </p>
                      {arc.deepRecap.sceneBullets && arc.deepRecap.sceneBullets.length > 0 && (
                        <ul className="mt-2.5 space-y-1.5">
                          {arc.deepRecap.sceneBullets.map((b, i) => (
                            <li key={i} className="flex items-start gap-2 text-[11px] leading-relaxed text-amber-50/90">
                              <span className="font-mono-num text-amber-300">{i + 1}.</span>
                              <span>{b}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  <input
                    type="text"
                    value={arc.note}
                    onChange={(e) => handleSetArcNote(arc.id, e.target.value)}
                    placeholder="Why did you rank this chapter/arc here? (optional)"
                    className="mt-3 w-full rounded-xl border border-white/[0.08] bg-black/40 px-3 py-1.5 text-[11px] text-zinc-200 placeholder-zinc-500 focus:border-emerald-400/40 focus:outline-none"
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
