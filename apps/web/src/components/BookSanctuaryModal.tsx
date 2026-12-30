import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  BookOpen,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FileImage,
  Heart,
  Link2,
  Loader2,
  Pause,
  Play,
  SlidersHorizontal,
  Sparkles,
  Star,
  StickyNote,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import type { ActiveSession, BenefitLevel, DopamineTier, MediaItem, MediaStatus } from '../types'
import {
  buildGoogleFlowPrompt,
  FLOW_ART_STYLES,
  GOOGLE_FLOW_URL,
} from '../lib/bookSearch'
import {
  deleteBookArt,
  getBookArt,
  saveBookArt,
  type BookArtKind,
} from '../lib/bookArtStore'
import { generateBookArtInApp } from '../lib/bookAi'
import { BookActivityPanel } from './BookActivityPanel'

interface BookSanctuaryModalProps {
  book: MediaItem
  activeSession: ActiveSession | null
  calmGrayscale: boolean
  onClose: () => void
  onUpdateBook: (id: string, patch: Partial<MediaItem>) => void
  onDeleteBook: (id: string) => void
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
  onArtChanged: () => void
}

function playSoftChime(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) return
    const ctx = new AudioCtx()
    const now = ctx.currentTime
    const freqs = [523.25, 659.25, 783.99]
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.value = f
      gain.gain.setValueAtTime(0.0001, now + idx * 0.14)
      gain.gain.exponentialRampToValueAtTime(0.09, now + idx * 0.14 + 0.04)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + 0.9)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now + idx * 0.14)
      osc.stop(now + idx * 0.14 + 0.95)
    })
  } catch {
    // Audio playback optional
  }
}

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds))
  const h = Math.floor(safe / 3600)
  const m = Math.floor((safe % 3600) / 60)
  const s = safe % 60
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function inferKindFromUrl(url: string): BookArtKind {
  return /\.(mp4|webm|mov)(\?|$)/i.test(url) ? 'video' : 'image'
}

export function BookSanctuaryModal({
  book,
  activeSession,
  calmGrayscale,
  onClose,
  onUpdateBook,
  onDeleteBook,
  onStartSession,
  onSetSessionPaused,
  onStopSession,
  onArtChanged,
}: BookSanctuaryModalProps) {
  const isReadingThis = activeSession?.itemId === book.id
  const totalPages = Math.max(1, book.progressTotal || 300)

  const [phase, setPhase] = useState<'setup' | 'reading' | 'completed'>(() =>
    isReadingThis ? 'reading' : 'setup',
  )
  const [goalType, setGoalType] = useState<'timer' | 'pages'>('timer')
  const [goalMinutes, setGoalMinutes] = useState<number>(25)
  const [customMinutes, setCustomMinutes] = useState<string>('25')
  const [targetPage, setTargetPage] = useState<number>(() =>
    Math.min(totalPages, Math.max(book.progressCurrent + 20, book.progressCurrent + 1)),
  )
  const [sessionPage, setSessionPage] = useState<number>(book.progressCurrent)
  const [elapsedSec, setElapsedSec] = useState<number>(0)
  const [localPaused, setLocalPaused] = useState<boolean>(Boolean(activeSession?.paused))
  const [zenMode, setZenMode] = useState<boolean>(false)
  const [showNotesPopover, setShowNotesPopover] = useState<boolean>(false)
  const [showSetupNotes, setShowSetupNotes] = useState<boolean>(false)
  const [draftNotes, setDraftNotes] = useState<string>(book.notes || '')

  // Google Flow Art state
  const [localArt, setLocalArt] = useState<{ kind: BookArtKind; url: string; fileName: string } | null>(null)
  const [isDragging, setIsDragging] = useState<boolean>(false)
  const [artBusy, setArtBusy] = useState<boolean>(false)
  const [artError, setArtError] = useState<string | null>(null)
  const [artUrlInput, setArtUrlInput] = useState<string>(
    typeof book.metadata.customArtUrl === 'string' ? book.metadata.customArtUrl : '',
  )
  const [selectedStyle, setSelectedStyle] = useState<string>(
    typeof book.metadata.flowStyle === 'string' ? book.metadata.flowStyle : FLOW_ART_STYLES[0].id,
  )
  const [customPrompt, setCustomPrompt] = useState<string>(() =>
    typeof book.metadata.flowPrompt === 'string' && book.metadata.flowPrompt.trim()
      ? book.metadata.flowPrompt
      : buildGoogleFlowPrompt({
          title: book.title,
          author: book.subtitle,
          subjects: typeof book.metadata.subjects === 'string' ? book.metadata.subjects : '',
          styleId: typeof book.metadata.flowStyle === 'string' ? book.metadata.flowStyle : FLOW_ART_STYLES[0].id,
        }),
  )
  const [copiedPrompt, setCopiedPrompt] = useState<boolean>(false)
  const [setupTab, setSetupTab] = useState<'studio' | 'activity'>('studio')
  const [genAspect, setGenAspect] = useState<'16:9' | '2:3'>('16:9')
  const [generatingArt, setGeneratingArt] = useState<boolean>(false)
  const [lastGeneratedCoverDataUrl, setLastGeneratedCoverDataUrl] = useState<string>('')
  const [appliedAsCover, setAppliedAsCover] = useState<boolean>(false)
  const [artGenModel, setArtGenModel] = useState<string>('')

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const chimePlayedRef = useRef<boolean>(false)
  const revokeRef = useRef<(() => void) | null>(null)

  // Keep local paused synced with parent active session
  useEffect(() => {
    if (activeSession?.itemId === book.id) {
      setLocalPaused(activeSession.paused)
    }
  }, [activeSession?.itemId, activeSession?.paused, book.id])

  // Load local IndexedDB art
  useEffect(() => {
    let cancelled = false
    const load = async () => {
      try {
        const found = await getBookArt(book.id)
        if (cancelled) {
          found?.revoke()
          return
        }
        revokeRef.current?.()
        if (found) {
          revokeRef.current = found.revoke
          setLocalArt({ kind: found.kind, url: found.url, fileName: found.fileName })
        } else {
          revokeRef.current = null
          setLocalArt(null)
        }
      } catch {
        // Ignore IDB read issues gracefully
      }
    }
    void load()
    return () => {
      cancelled = true
      revokeRef.current?.()
      revokeRef.current = null
    }
  }, [book.id])

  const externalArtUrl =
    typeof book.metadata.customArtUrl === 'string' && book.metadata.customArtUrl.trim()
      ? book.metadata.customArtUrl.trim()
      : ''

  const effectiveArt = useMemo(() => {
    if (localArt) {
      return { kind: localArt.kind, url: localArt.url, isCustom: true, label: localArt.fileName }
    }
    if (externalArtUrl) {
      return {
        kind: inferKindFromUrl(externalArtUrl),
        url: externalArtUrl,
        isCustom: true,
        label: 'External Flow Art',
      }
    }
    return null
  }, [localArt, externalArtUrl])

  // Active reading session 1-second timer
  useEffect(() => {
    if (phase !== 'reading' || localPaused) return
    const id = window.setInterval(() => {
      setElapsedSec((prev) => {
        const next = prev + 1
        if (goalType === 'timer' && next >= goalMinutes * 60 && !chimePlayedRef.current) {
          chimePlayedRef.current = true
          playSoftChime()
          setPhase('completed')
        }
        return next
      })
    }, 1000)
    return () => window.clearInterval(id)
  }, [phase, localPaused, goalType, goalMinutes])

  // Transition to completed in page-goal mode when target page reached
  useEffect(() => {
    if (phase === 'reading' && goalType === 'pages' && sessionPage >= targetPage) {
      if (!chimePlayedRef.current) {
        chimePlayedRef.current = true
        playSoftChime()
      }
      setPhase('completed')
    }
  }, [phase, goalType, sessionPage, targetPage])

  // Close with Escape when in setup
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (zenMode) {
          setZenMode(false)
        } else if (phase === 'setup') {
          onClose()
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [zenMode, phase, onClose])

  const persistProgress = (nextPage: number, nextNotes?: string) => {
    const clamped = Math.max(0, Math.min(totalPages, nextPage))
    const nextStatus: MediaStatus =
      clamped >= totalPages ? 'completed' : clamped > 0 ? 'in_progress' : 'queued'
    onUpdateBook(book.id, {
      progressCurrent: clamped,
      status: nextStatus,
      notes: nextNotes !== undefined ? nextNotes : draftNotes,
    })
  }

  const handleSelectStyle = (styleId: string) => {
    setSelectedStyle(styleId)
    const nextPrompt = buildGoogleFlowPrompt({
      title: book.title,
      author: book.subtitle,
      subjects: typeof book.metadata.subjects === 'string' ? book.metadata.subjects : '',
      styleId,
    })
    setCustomPrompt(nextPrompt)
    onUpdateBook(book.id, {
      metadata: {
        ...book.metadata,
        flowStyle: styleId,
        flowPrompt: nextPrompt,
      },
    })
  }

  const handleCopyAndOpenFlow = async () => {
    try {
      await navigator.clipboard.writeText(customPrompt)
      setCopiedPrompt(true)
      window.setTimeout(() => setCopiedPrompt(false), 2600)
    } catch {
      // Clipboard optional
    }
    onUpdateBook(book.id, {
      metadata: {
        ...book.metadata,
        flowStyle: selectedStyle,
        flowPrompt: customPrompt,
      },
    })
    window.open(GOOGLE_FLOW_URL, '_blank', 'noopener,noreferrer')
  }

  const handleArtFile = async (file: File) => {
    setArtError(null)
    const isValid =
      file.type.startsWith('image/') ||
      file.type.startsWith('video/') ||
      /\.(png|jpe?g|webp|gif|mp4|webm|mov)$/i.test(file.name)
    if (!isValid) {
      setArtError('Please upload an image (PNG/JPG/WebP) or video loop (MP4/WebM).')
      return
    }
    setArtBusy(true)
    try {
      const saved = await saveBookArt(book.id, file)
      const loaded = await getBookArt(book.id)
      revokeRef.current?.()
      if (loaded) {
        revokeRef.current = loaded.revoke
        setLocalArt({ kind: loaded.kind, url: loaded.url, fileName: loaded.fileName })
      }
      setArtUrlInput('')
      onUpdateBook(book.id, {
        metadata: {
          ...book.metadata,
          hasCustomArt: true,
          artKind: saved.kind,
          customArtUrl: '',
        },
      })
      onArtChanged()
    } catch (err) {
      setArtError(err instanceof Error ? err.message : 'Failed to save Flow artwork.')
    } finally {
      setArtBusy(false)
    }
  }

  const handleGenerateInAppArt = async () => {
    setArtError(null)
    setAppliedAsCover(false)
    setGeneratingArt(true)
    try {
      const result = await generateBookArtInApp({
        prompt: customPrompt,
        aspectRatio: genAspect,
        title: book.title,
      })
      const saved = await saveBookArt(book.id, result.file)
      const loaded = await getBookArt(book.id)
      revokeRef.current?.()
      if (loaded) {
        revokeRef.current = loaded.revoke
        setLocalArt({ kind: loaded.kind, url: loaded.url, fileName: loaded.fileName })
      }
      setArtGenModel(result.model)
      setLastGeneratedCoverDataUrl(genAspect === '2:3' ? result.dataUrl : '')
      setArtUrlInput('')
      onUpdateBook(book.id, {
        metadata: {
          ...book.metadata,
          hasCustomArt: true,
          artKind: saved.kind,
          customArtUrl: '',
          flowStyle: selectedStyle,
          flowPrompt: customPrompt,
        },
      })
      onArtChanged()
    } catch (err) {
      setArtError(err instanceof Error ? err.message : 'AI art generation failed.')
    } finally {
      setGeneratingArt(false)
    }
  }

  const handleApplyAsShelfCover = () => {
    if (!lastGeneratedCoverDataUrl) return
    const img = new Image()
    img.onload = () => {
      const maxW = 360
      const scale = Math.min(1, maxW / img.width)
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(img.width * scale))
      canvas.height = Math.max(1, Math.round(img.height * scale))
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      const thumbDataUrl = canvas.toDataURL('image/jpeg', 0.82)
      onUpdateBook(book.id, { thumbnailUrl: thumbDataUrl })
      setAppliedAsCover(true)
    }
    img.src = lastGeneratedCoverDataUrl
  }

  const handleApplyArtUrl = () => {
    const trimmed = artUrlInput.trim()
    setArtError(null)
    if (!trimmed) return
    if (!/^https?:\/\//i.test(trimmed)) {
      setArtError('Enter a valid https:// image or MP4/WebM URL.')
      return
    }
    onUpdateBook(book.id, {
      metadata: {
        ...book.metadata,
        customArtUrl: trimmed,
        artKind: inferKindFromUrl(trimmed),
        hasCustomArt: true,
      },
    })
    onArtChanged()
  }

  const handleRemoveArt = async () => {
    setArtBusy(true)
    setArtError(null)
    try {
      await deleteBookArt(book.id)
      revokeRef.current?.()
      revokeRef.current = null
      setLocalArt(null)
      setArtUrlInput('')
      onUpdateBook(book.id, {
        metadata: {
          ...book.metadata,
          hasCustomArt: false,
          artKind: undefined,
          customArtUrl: '',
        },
      })
      onArtChanged()
    } finally {
      setArtBusy(false)
    }
  }

  const handleStartReading = () => {
    chimePlayedRef.current = false
    setElapsedSec(0)
    setSessionPage(book.progressCurrent)
    setLocalPaused(false)
    setZenMode(false)
    if (goalType === 'pages') {
      const clampedTarget = Math.min(totalPages, Math.max(book.progressCurrent + 1, targetPage))
      setTargetPage(clampedTarget)
    }
    if (book.status === 'queued') {
      onUpdateBook(book.id, { status: 'in_progress' })
    }
    onStartSession('book', 'green', `Reading: ${book.title}`, book.id, false, 'free', 0)
    setPhase('reading')
  }

  const handleTogglePause = () => {
    const next = !localPaused
    setLocalPaused(next)
    onSetSessionPaused(next)
  }

  const handleFinishAndSave = () => {
    persistProgress(sessionPage, draftNotes)
    onStopSession()
    onClose()
  }

  const handleDelete = async () => {
    await deleteBookArt(book.id)
    onArtChanged()
    if (isReadingThis) onStopSession()
    onDeleteBook(book.id)
    onClose()
  }

  const remainingSec = Math.max(0, goalMinutes * 60 - elapsedSec)
  const timerPct = Math.min(100, (elapsedSec / Math.max(1, goalMinutes * 60)) * 100)
  const pageSessionStart = book.progressCurrent
  const pageGoalSpan = Math.max(1, targetPage - pageSessionStart)
  const pageGoalPct = Math.min(100, Math.max(0, ((sessionPage - pageSessionStart) / pageGoalSpan) * 100))
  const bookOverallPct = Math.min(100, Math.round((sessionPage / totalPages) * 100))

  // PHASE 2: Full-Bleed AI Art Reading Theater
  if (phase === 'reading' || phase === 'completed') {
    return (
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-50 overflow-hidden bg-[#050708]"
      >
        {/* Full-bleed AI Art Background */}
        {effectiveArt ? (
          effectiveArt.kind === 'video' ? (
            <video
              src={effectiveArt.url}
              autoPlay
              loop
              muted
              playsInline
              className={`absolute inset-0 h-full w-full object-cover ${
                calmGrayscale ? 'grayscale-[35%]' : ''
              }`}
            />
          ) : (
            <motion.img
              src={effectiveArt.url}
              alt=""
              initial={{ scale: 1 }}
              animate={{ scale: localPaused ? 1.02 : [1, 1.06, 1] }}
              transition={{ duration: 30, repeat: Infinity, ease: 'easeInOut' }}
              className={`absolute inset-0 h-full w-full object-cover ${
                calmGrayscale ? 'grayscale-[30%]' : ''
              }`}
            />
          )
        ) : book.thumbnailUrl ? (
          <>
            <img
              src={book.thumbnailUrl}
              alt=""
              className="absolute inset-0 h-full w-full scale-110 object-cover opacity-35 blur-3xl"
            />
            <div className="absolute inset-0 flex items-center justify-center opacity-20">
              <img
                src={book.thumbnailUrl}
                alt={book.title}
                className="h-[72vh] w-auto rounded-2xl object-cover shadow-2xl"
              />
            </div>
          </>
        ) : (
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_30%_25%,rgba(16,185,129,0.22),transparent_50%),radial-gradient(circle_at_75%_80%,rgba(245,158,11,0.12),transparent_48%)]" />
        )}

        {/* Atmospheric Scrim for crisp legibility */}
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 transition-opacity duration-500 ${
            zenMode
              ? 'bg-gradient-to-t from-black/50 via-transparent to-black/20'
              : 'bg-gradient-to-t from-black/85 via-black/45 to-black/65'
          }`}
        />

        {/* Zen Mode tiny floating HUD */}
        {zenMode && phase === 'reading' ? (
          <div className="fixed right-6 bottom-6 z-20 flex items-center gap-3 rounded-full border border-white/15 bg-black/55 px-4 py-2 text-xs text-white backdrop-blur-xl">
            <span className="h-2 w-2 rounded-full bg-emerald-400" />
            <span className="font-mono-num text-sm font-medium">
              {goalType === 'timer'
                ? formatClock(remainingSec)
                : `p. ${sessionPage} / ${targetPage}`}
            </span>
            <button
              type="button"
              onClick={() => setZenMode(false)}
              className="flex items-center gap-1 rounded-full border border-white/15 bg-white/10 px-2.5 py-1 text-[11px] hover:bg-white/20"
            >
              <EyeOff className="h-3 w-3" /> Controls
            </button>
          </div>
        ) : (
          <div className="relative z-10 flex h-full flex-col justify-between p-5 sm:p-8">
            {/* Top HUD */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 rounded-full border border-white/15 bg-black/45 px-4 py-2 backdrop-blur-xl">
                <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.2em] text-emerald-300">
                  <Sparkles className="h-3 w-3" /> 0x Free Reading Sanctuary
                </span>
                <span className="hidden text-white/25 sm:inline">|</span>
                <span className="hidden max-w-[260px] truncate text-xs font-medium text-white sm:inline">
                  {book.title}
                </span>
              </div>

              <div className="flex items-center gap-2">
                {!effectiveArt && (
                  <button
                    type="button"
                    onClick={() => setPhase('setup')}
                    className="flex items-center gap-1.5 rounded-full border border-emerald-400/35 bg-emerald-500/15 px-3.5 py-2 text-xs font-medium text-emerald-100 backdrop-blur-xl hover:bg-emerald-500/25"
                  >
                    <Sparkles className="h-3.5 w-3.5" /> Attach Flow Art
                  </button>
                )}
                {phase === 'reading' && (
                  <button
                    type="button"
                    onClick={() => setZenMode(true)}
                    className="flex items-center gap-1.5 rounded-full border border-white/15 bg-black/45 px-3.5 py-2 text-xs text-zinc-200 backdrop-blur-xl hover:bg-white/10"
                  >
                    <Eye className="h-3.5 w-3.5" /> Zen Art
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowNotesPopover((v) => !v)}
                  className={`flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs backdrop-blur-xl ${
                    showNotesPopover
                      ? 'border-emerald-400/40 bg-emerald-500/20 text-emerald-100'
                      : 'border-white/15 bg-black/45 text-zinc-200 hover:bg-white/10'
                  }`}
                >
                  <StickyNote className="h-3.5 w-3.5" /> Notes
                </button>
                <button
                  type="button"
                  onClick={() => setPhase('setup')}
                  className="flex items-center gap-1.5 rounded-full border border-white/15 bg-black/45 px-3.5 py-2 text-xs text-zinc-200 backdrop-blur-xl hover:bg-white/10"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" /> Setup
                </button>
              </div>
            </div>

            {/* Centerpiece Stage */}
            <div className="mx-auto flex w-full max-w-2xl flex-col items-center text-center">
              {phase === 'completed' ? (
                <motion.div
                  initial={{ opacity: 0, scale: 0.94, y: 12 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  className="w-full rounded-[2rem] border border-emerald-400/35 bg-black/65 p-7 backdrop-blur-2xl sm:p-9"
                >
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-400/20 text-emerald-300 ring-1 ring-emerald-300/40">
                    <CheckCircle2 className="h-6 w-6" />
                  </div>
                  <h2 className="font-display mt-4 text-3xl font-medium text-white sm:text-4xl">
                    {goalType === 'timer'
                      ? `${goalMinutes}-Minute Session Complete`
                      : `Page Goal Reached!`}
                  </h2>
                  <p className="mt-1.5 text-sm text-zinc-300">
                    {goalType === 'timer'
                      ? 'What page did you reach in this book?'
                      : `Logged ${Math.max(0, sessionPage - pageSessionStart)} pages in ${formatClock(elapsedSec)}.`}
                  </p>

                  <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSessionPage((p) => Math.max(0, p - 1))}
                      className="rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-xs text-zinc-200 hover:bg-white/15"
                    >
                      -1p
                    </button>
                    <input
                      type="number"
                      min={0}
                      max={totalPages}
                      value={sessionPage}
                      onChange={(e) =>
                        setSessionPage(Math.max(0, Math.min(totalPages, parseInt(e.target.value, 10) || 0)))
                      }
                      className="font-mono-num w-24 rounded-full border border-emerald-400/40 bg-black/60 px-4 py-2 text-center text-lg font-semibold text-white"
                    />
                    <span className="text-xs text-zinc-400">/ {totalPages}</span>
                    {[5, 10, 20].map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setSessionPage((p) => Math.min(totalPages, p + d))}
                        className="rounded-full border border-emerald-400/30 bg-emerald-400/10 px-3 py-1.5 text-xs font-medium text-emerald-100 hover:bg-emerald-400/20"
                      >
                        +{d}p
                      </button>
                    ))}
                  </div>

                  <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        chimePlayedRef.current = false
                        setElapsedSec(0)
                        setPhase('reading')
                      }}
                      className="rounded-full border border-white/15 bg-white/5 px-5 py-2.5 text-xs font-medium text-white hover:bg-white/15"
                    >
                      Keep Reading
                    </button>
                    <button
                      type="button"
                      onClick={handleFinishAndSave}
                      className="rounded-full bg-emerald-400 px-6 py-2.5 text-xs font-semibold text-black hover:bg-emerald-300"
                    >
                      Finish & Save Progress
                    </button>
                  </div>
                </motion.div>
              ) : (
                <div className="flex flex-col items-center">
                  <p className="text-[11px] uppercase tracking-[0.28em] text-zinc-300/90">
                    {book.subtitle}
                  </p>
                  <h2 className="font-display mt-2 text-4xl font-medium text-white drop-shadow-lg sm:text-6xl">
                    {book.title}
                  </h2>

                  {goalType === 'timer' ? (
                    <div className="mt-7 w-full max-w-md rounded-[2rem] border border-white/15 bg-black/45 p-6 backdrop-blur-xl">
                      <div className="font-mono-num text-6xl font-semibold tracking-tight text-white sm:text-7xl">
                        {formatClock(remainingSec)}
                      </div>
                      <p className="mt-1 text-xs text-emerald-200/90">
                        {localPaused ? 'Paused' : `${goalMinutes}m focus timer · 0x dopamine drain`}
                      </p>
                      <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-white/15">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-amber-200 transition-all duration-500"
                          style={{ width: `${timerPct}%` }}
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="mt-7 w-full max-w-md rounded-[2rem] border border-white/15 bg-black/45 p-6 backdrop-blur-xl">
                      <div className="flex items-baseline justify-center gap-2">
                        <span className="font-mono-num text-5xl font-semibold text-white sm:text-6xl">
                          {sessionPage}
                        </span>
                        <span className="font-mono-num text-xl text-zinc-400">
                          / {targetPage}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-emerald-200/90">
                        Elapsed {formatClock(elapsedSec)} · Goal {Math.max(0, targetPage - sessionPage)} pages left
                      </p>
                      <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-white/15">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-amber-200 transition-all duration-500"
                          style={{ width: `${pageGoalPct}%` }}
                        />
                      </div>
                      <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                        {[-1, 1, 5, 10].map((d) => (
                          <button
                            key={d}
                            type="button"
                            onClick={() =>
                              setSessionPage((p) => Math.max(0, Math.min(totalPages, p + d)))
                            }
                            className="rounded-full border border-white/15 bg-white/10 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-400/25"
                          >
                            {d > 0 ? `+${d}p` : `${d}p`}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Bottom Controls */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 rounded-full border border-white/15 bg-black/45 px-4 py-2 text-xs text-zinc-200 backdrop-blur-xl">
                <BookOpen className="h-3.5 w-3.5 text-emerald-300" />
                <span>
                  Page <strong className="text-white">{sessionPage}</strong> / {totalPages}
                </span>
                <span className="font-mono-num text-emerald-300">{bookOverallPct}%</span>
              </div>

              {phase === 'reading' && (
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={handleTogglePause}
                    className="flex items-center gap-1.5 rounded-full border border-white/20 bg-black/55 px-5 py-2.5 text-xs font-semibold text-white backdrop-blur-xl hover:bg-white/15"
                  >
                    {localPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                    {localPaused ? 'Resume' : 'Pause'}
                  </button>
                  <button
                    type="button"
                    onClick={handleFinishAndSave}
                    className="rounded-full bg-emerald-400/90 px-5 py-2.5 text-xs font-semibold text-black backdrop-blur-xl hover:bg-emerald-300"
                  >
                    Finish & Save
                  </button>
                </div>
              )}
            </div>

            {/* Notes Popover */}
            <AnimatePresence>
              {showNotesPopover && (
                <motion.div
                  initial={{ opacity: 0, x: 20 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 20 }}
                  className="fixed top-20 right-6 z-30 w-80 max-w-[calc(100vw-3rem)] rounded-3xl border border-white/15 bg-black/80 p-4 backdrop-blur-2xl"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-emerald-200">Reading Notes</span>
                    <button
                      type="button"
                      onClick={() => setShowNotesPopover(false)}
                      className="rounded-full p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <textarea
                    rows={6}
                    value={draftNotes}
                    onChange={(e) => {
                      setDraftNotes(e.target.value)
                      onUpdateBook(book.id, { notes: e.target.value })
                    }}
                    placeholder="Capture quotes, reflections, or insights..."
                    className="mt-3 w-full rounded-2xl border border-white/10 bg-black/50 p-3 text-xs text-zinc-100 placeholder-zinc-500 focus:border-emerald-400/40 focus:outline-none"
                  />
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}
      </motion.div>
    )
  }

  // PHASE 1: Setup & Google Flow Art Studio Modal
  const pct = Math.min(100, Math.round((book.progressCurrent / totalPages) * 100))
  const overallRating =
    typeof book.metadata.overallRating === 'number' ? book.metadata.overallRating : null
  const ratedArcCount =
    typeof book.metadata.ratedArcCount === 'number' ? book.metadata.ratedArcCount : 0

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 backdrop-blur-md sm:p-6"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 10 }}
        transition={{ duration: 0.22 }}
        onClick={(e) => e.stopPropagation()}
        className="glass-panel flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-[2rem] border-emerald-400/25"
      >
        {/* Top Bar */}
        <div className="flex items-center justify-between gap-4 border-b border-white/[0.08] px-5 py-4 sm:px-7">
          <div className="flex min-w-0 items-center gap-3.5">
            {book.thumbnailUrl ? (
              <img
                src={book.thumbnailUrl}
                alt={book.title}
                className={`h-14 w-10 shrink-0 rounded-lg object-cover ring-1 ring-white/15 ${
                  calmGrayscale ? 'grayscale-[30%]' : ''
                }`}
              />
            ) : (
              <div className="flex h-14 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-400/25">
                <BookOpen className="h-4 w-4" />
              </div>
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display truncate text-2xl font-medium text-white sm:text-3xl">
                  {book.title}
                </h2>
                {overallRating !== null && (
                  <span
                    title={`Computed from ${ratedArcCount} rated arc${ratedArcCount === 1 ? '' : 's'}`}
                    className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-300/40 bg-amber-400/15 px-2.5 py-0.5 font-mono-num text-xs font-bold text-amber-100"
                  >
                    <Star className="h-3.5 w-3.5 fill-amber-300 text-amber-300" />
                    {overallRating.toFixed(1)} / 10
                    {ratedArcCount > 0 && (
                      <span className="hidden text-[10px] font-normal text-amber-200/80 sm:inline">
                        · {ratedArcCount} arc{ratedArcCount === 1 ? '' : 's'}
                      </span>
                    )}
                  </span>
                )}
              </div>
              <p className="truncate text-xs text-zinc-400">
                {book.subtitle} · Page <strong className="text-zinc-200">{book.progressCurrent}</strong> of {totalPages} ({pct}%)
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => void handleDelete()}
              title="Delete book"
              className="rounded-full border border-white/10 bg-black/40 p-2 text-zinc-400 hover:border-rose-400/40 hover:text-rose-300"
            >
              <Trash2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-full border border-white/10 bg-black/40 p-2 text-zinc-300 hover:bg-white/10"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Mode Switch Tabs */}
        <div className="flex items-center gap-2 border-b border-white/[0.06] bg-black/25 px-5 py-2.5 sm:px-7">
          <button
            type="button"
            onClick={() => setSetupTab('studio')}
            className={`flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
              setupTab === 'studio'
                ? 'bg-emerald-400/25 text-emerald-100 ring-1 ring-emerald-300/35'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" /> Read & AI Art
          </button>
          <button
            type="button"
            onClick={() => setSetupTab('activity')}
            className={`flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
              setupTab === 'activity'
                ? 'bg-emerald-400/25 text-emerald-100 ring-1 ring-emerald-300/35'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            <Heart className="h-3.5 w-3.5" /> Quiz, Journal &amp; Arcs
            {overallRating !== null && (
              <span className="ml-1 inline-flex items-center gap-0.5 rounded-full bg-amber-400/20 px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-amber-200">
                ★ {overallRating.toFixed(1)}
              </span>
            )}
          </button>
        </div>

        {/* Body */}
        {setupTab === 'activity' ? (
          <div className="flex-1 overflow-y-auto p-5 sm:p-7">
            <BookActivityPanel book={book} onUpdateBook={onUpdateBook} />
          </div>
        ) : (
        <div className="grid flex-1 gap-6 overflow-y-auto p-5 sm:p-7 lg:grid-cols-12">
          {/* Left: Reading Goal Panel */}
          <div className="flex flex-col justify-between gap-5 lg:col-span-5">
            <div className="space-y-4">
              <div className="flex rounded-full border border-white/10 bg-black/45 p-1">
                <button
                  type="button"
                  onClick={() => setGoalType('timer')}
                  className={`flex flex-1 items-center justify-center gap-1.5 rounded-full py-2 text-xs font-semibold transition ${
                    goalType === 'timer'
                      ? 'bg-emerald-400/25 text-emerald-100 ring-1 ring-emerald-300/35'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  <Clock className="h-3.5 w-3.5" /> Timer Goal
                </button>
                <button
                  type="button"
                  onClick={() => setGoalType('pages')}
                  className={`flex flex-1 items-center justify-center gap-1.5 rounded-full py-2 text-xs font-semibold transition ${
                    goalType === 'pages'
                      ? 'bg-emerald-400/25 text-emerald-100 ring-1 ring-emerald-300/35'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  <BookOpen className="h-3.5 w-3.5" /> Page Goal
                </button>
              </div>

              {goalType === 'timer' ? (
                <div className="glass-card rounded-3xl p-5">
                  <label className="text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-400">
                    Session Duration
                  </label>
                  <div className="mt-3 grid grid-cols-4 gap-2">
                    {[15, 25, 45, 60].map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => {
                          setGoalMinutes(m)
                          setCustomMinutes(String(m))
                        }}
                        className={`rounded-2xl py-2.5 text-xs font-semibold transition ${
                          goalMinutes === m
                            ? 'bg-emerald-400 text-black'
                            : 'border border-white/10 bg-black/45 text-zinc-200 hover:border-emerald-400/40'
                        }`}
                      >
                        {m}m
                      </button>
                    ))}
                  </div>
                  <div className="mt-4 flex items-center justify-between gap-3">
                    <span className="text-xs text-zinc-400">Custom minutes</span>
                    <input
                      type="number"
                      min={1}
                      max={300}
                      value={customMinutes}
                      onChange={(e) => {
                        setCustomMinutes(e.target.value)
                        const val = parseInt(e.target.value, 10)
                        if (Number.isFinite(val) && val >= 1 && val <= 300) {
                          setGoalMinutes(val)
                        }
                      }}
                      className="font-mono-num w-24 rounded-xl border border-white/15 bg-black/50 px-3 py-1.5 text-center text-sm text-white focus:border-emerald-400/50 focus:outline-none"
                    />
                  </div>
                </div>
              ) : (
                <div className="glass-card rounded-3xl p-5">
                  <label className="text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-400">
                    Target Page
                  </label>
                  <div className="mt-3 grid grid-cols-4 gap-2">
                    {[10, 20, 30, 50].map((delta) => {
                      const nextTarget = Math.min(totalPages, Math.max(book.progressCurrent + 1, book.progressCurrent + delta))
                      return (
                        <button
                          key={delta}
                          type="button"
                          onClick={() => setTargetPage(nextTarget)}
                          className={`rounded-2xl py-2.5 text-xs font-semibold transition ${
                            targetPage === nextTarget
                              ? 'bg-emerald-400 text-black'
                              : 'border border-white/10 bg-black/45 text-zinc-200 hover:border-emerald-400/40'
                          }`}
                        >
                          +{delta}p
                        </button>
                      )
                    })}
                  </div>
                  <div className="mt-4 flex items-center justify-between gap-3">
                    <span className="text-xs text-zinc-400">Stop at page</span>
                    <input
                      type="number"
                      min={Math.min(totalPages, book.progressCurrent + 1)}
                      max={totalPages}
                      value={targetPage}
                      onChange={(e) => {
                        const raw = parseInt(e.target.value, 10) || book.progressCurrent + 1
                        setTargetPage(Math.min(totalPages, Math.max(book.progressCurrent + 1, raw)))
                      }}
                      className="font-mono-num w-24 rounded-xl border border-white/15 bg-black/50 px-3 py-1.5 text-center text-sm text-white focus:border-emerald-400/50 focus:outline-none"
                    />
                  </div>
                </div>
              )}

              {/* Quick manual progress */}
              <div className="glass-card rounded-3xl p-4">
                <div className="flex items-center justify-between text-[11px] text-zinc-400">
                  <span>Manual Progress</span>
                  <span className="font-mono-num text-emerald-300">{pct}%</span>
                </div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/[0.08]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-amber-200 transition-all duration-300"
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    {[-5, 5, 10].map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => persistProgress(book.progressCurrent + d)}
                        className="rounded-full border border-white/10 bg-black/45 px-2.5 py-1 text-[11px] text-zinc-300 hover:border-emerald-400/40"
                      >
                        {d > 0 ? `+${d}p` : `${d}p`}
                      </button>
                    ))}
                  </div>
                  <input
                    type="number"
                    min={0}
                    max={totalPages}
                    value={book.progressCurrent}
                    onChange={(e) => persistProgress(parseInt(e.target.value, 10) || 0)}
                    className="font-mono-num w-20 rounded-full border border-white/10 bg-black/50 px-2.5 py-1 text-center text-[11px] text-white"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => setShowSetupNotes((v) => !v)}
                  className="mt-3 flex w-full items-center justify-between rounded-2xl border border-white/[0.07] bg-black/30 px-3 py-2 text-[11px] text-zinc-300 hover:text-white"
                >
                  <span className="flex items-center gap-1.5">
                    <StickyNote className="h-3.5 w-3.5 text-emerald-300" /> Reading Notes
                  </span>
                  <span>{showSetupNotes ? 'Hide' : 'Edit'}</span>
                </button>
                {showSetupNotes && (
                  <textarea
                    rows={3}
                    value={draftNotes}
                    onChange={(e) => {
                      setDraftNotes(e.target.value)
                      onUpdateBook(book.id, { notes: e.target.value })
                    }}
                    placeholder="Key takeaways, quotes, reflections..."
                    className="mt-2.5 w-full rounded-2xl border border-white/10 bg-black/45 p-3 text-xs text-zinc-200 placeholder-zinc-500 focus:outline-none"
                  />
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={handleStartReading}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-400 px-5 py-3.5 text-sm font-semibold text-black shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-300"
            >
              <Play className="h-4 w-4 fill-current" />
              Start Reading (0x Free)
            </button>
          </div>

          {/* Right: In-App AI Art Studio Panel */}
          <div className="glass-card flex flex-col gap-4 rounded-3xl p-5 lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.2em] text-emerald-300">
                  <Sparkles className="h-3 w-3" /> In-App AI Art Studio
                </span>
                <p className="mt-0.5 text-[11px] text-zinc-400">
                  Generate artwork directly inside Sanctuary — or attach a Google Flow video loop.
                </p>
              </div>
              {effectiveArt && (
                <button
                  type="button"
                  onClick={() => void handleRemoveArt()}
                  disabled={artBusy}
                  className="rounded-full border border-rose-400/25 bg-rose-500/10 px-3 py-1 text-[11px] font-medium text-rose-200 hover:bg-rose-500/20"
                >
                  Remove Art
                </button>
              )}
            </div>

            {/* Live Art Preview / Dropzone */}
            <div
              onDragOver={(e) => {
                e.preventDefault()
                setIsDragging(true)
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault()
                setIsDragging(false)
                const dropped = e.dataTransfer.files?.[0]
                if (dropped) void handleArtFile(dropped)
              }}
              className={`relative h-48 overflow-hidden rounded-2xl border transition sm:h-56 ${
                isDragging
                  ? 'border-emerald-400 bg-emerald-500/15'
                  : 'border-white/10 bg-black/55'
              }`}
            >
              {effectiveArt ? (
                effectiveArt.kind === 'video' ? (
                  <video
                    src={effectiveArt.url}
                    autoPlay
                    loop
                    muted
                    playsInline
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <img
                    src={effectiveArt.url}
                    alt=""
                    className="h-full w-full object-cover"
                  />
                )
              ) : book.thumbnailUrl ? (
                <>
                  <img
                    src={book.thumbnailUrl}
                    alt=""
                    className="h-full w-full scale-110 object-cover opacity-30 blur-2xl"
                  />
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center">
                    <FileImage className="h-6 w-6 text-emerald-300/80" />
                    <p className="text-xs font-medium text-white">
                      Drop your Google Flow image or MP4 loop here
                    </p>
                    <p className="text-[11px] text-zinc-400">
                      Stored locally in IndexedDB — no 5 MB limit, instant load.
                    </p>
                  </div>
                </>
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center">
                  <FileImage className="h-6 w-6 text-emerald-300/80" />
                  <p className="text-xs font-medium text-white">
                    Drop your Google Flow image or MP4 loop here
                  </p>
                  <p className="text-[11px] text-zinc-400">
                    Generate art in Google Flow, then drop or upload it here.
                  </p>
                </div>
              )}

              {effectiveArt && (
                <span className="absolute bottom-2.5 left-2.5 rounded-full border border-white/15 bg-black/65 px-2.5 py-0.5 text-[10px] font-medium text-emerald-200 backdrop-blur-md">
                  Flow {effectiveArt.kind === 'video' ? 'Video Loop' : 'Image'} · {effectiveArt.label}
                </span>
              )}
            </div>

            {artError && (
              <p className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">
                {artError}
              </p>
            )}

            {/* Style Presets */}
            <div className="flex flex-wrap gap-1.5">
              {FLOW_ART_STYLES.map((style) => (
                <button
                  key={style.id}
                  type="button"
                  onClick={() => handleSelectStyle(style.id)}
                  className={`rounded-full px-3 py-1 text-[11px] font-medium transition ${
                    selectedStyle === style.id
                      ? 'bg-emerald-400/25 text-emerald-100 ring-1 ring-emerald-300/40'
                      : 'border border-white/10 bg-black/40 text-zinc-400 hover:text-white'
                  }`}
                >
                  {style.label}
                </button>
              ))}
            </div>

            {/* Editable Prompt */}
            <textarea
              rows={3}
              value={customPrompt}
              onChange={(e) => setCustomPrompt(e.target.value)}
              onBlur={() =>
                onUpdateBook(book.id, {
                  metadata: {
                    ...book.metadata,
                    flowStyle: selectedStyle,
                    flowPrompt: customPrompt,
                  },
                })
              }
              className="w-full rounded-2xl border border-white/10 bg-black/45 p-3 text-[11px] leading-relaxed text-zinc-200 focus:border-emerald-400/40 focus:outline-none"
            />

            {/* Primary In-App AI Generation Controls */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex rounded-2xl border border-white/10 bg-black/45 p-1">
                <button
                  type="button"
                  onClick={() => setGenAspect('16:9')}
                  className={`rounded-xl px-3 py-1.5 text-[11px] font-semibold transition ${
                    genAspect === '16:9'
                      ? 'bg-emerald-400/25 text-emerald-100'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Backdrop 16:9
                </button>
                <button
                  type="button"
                  onClick={() => setGenAspect('2:3')}
                  className={`rounded-xl px-3 py-1.5 text-[11px] font-semibold transition ${
                    genAspect === '2:3'
                      ? 'bg-emerald-400/25 text-emerald-100'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Cover 2:3
                </button>
              </div>

              <button
                type="button"
                disabled={generatingArt || artBusy || !customPrompt.trim()}
                onClick={() => void handleGenerateInAppArt()}
                className="flex flex-1 items-center justify-center gap-2 rounded-2xl bg-emerald-400 px-4 py-2.5 text-xs font-semibold text-black shadow-lg shadow-emerald-500/15 transition hover:bg-emerald-300 disabled:opacity-60"
              >
                {generatingArt ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> Generating Inside Sanctuary...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-3.5 w-3.5" /> Generate AI Art Inside Sanctuary
                  </>
                )}
              </button>
            </div>

            {lastGeneratedCoverDataUrl && (
              <div className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-400/25 bg-emerald-500/10 px-3.5 py-2 text-[11px]">
                <span className="text-emerald-100">
                  Generated 2:3 cover{artGenModel ? ` (${artGenModel})` : ''}! Apply it to your shelf card?
                </span>
                <button
                  type="button"
                  disabled={appliedAsCover}
                  onClick={handleApplyAsShelfCover}
                  className="shrink-0 rounded-full bg-emerald-400 px-3 py-1 text-[10px] font-semibold text-black hover:bg-emerald-300 disabled:opacity-70"
                >
                  {appliedAsCover ? 'Applied to Shelf' : 'Also Use as Shelf Cover'}
                </button>
              </div>
            )}

            {/* Secondary Google Flow & Upload Row */}
            <div className="flex flex-wrap gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,video/mp4,video/webm,.mov"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) void handleArtFile(f)
                  e.target.value = ''
                }}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={artBusy}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-2xl border border-white/15 bg-white/10 px-3.5 py-2 text-[11px] font-semibold text-white hover:bg-white/20"
              >
                <Upload className="h-3.5 w-3.5" />
                {artBusy ? 'Saving...' : 'Upload Image / Flow MP4'}
              </button>
              <button
                type="button"
                onClick={() => void handleCopyAndOpenFlow()}
                className="flex items-center justify-center gap-1.5 rounded-2xl border border-white/15 bg-black/45 px-3.5 py-2 text-[11px] font-medium text-zinc-200 hover:bg-white/10"
              >
                {copiedPrompt ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-300" /> Copied!
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" /> Open Google Flow
                    <ExternalLink className="h-3 w-3 opacity-70" />
                  </>
                )}
              </button>
            </div>

            {/* External Art URL Option */}
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Link2 className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                <input
                  type="text"
                  value={artUrlInput}
                  onChange={(e) => setArtUrlInput(e.target.value)}
                  placeholder="Or paste hosted image / MP4 URL..."
                  className="w-full rounded-xl border border-white/10 bg-black/45 py-2 pr-3 pl-8 text-[11px] text-white placeholder-zinc-500 focus:border-emerald-400/40 focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={handleApplyArtUrl}
                className="rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-[11px] font-medium text-zinc-200 hover:bg-white/10"
              >
                Apply URL
              </button>
            </div>
          </div>
        </div>
        )}
      </motion.div>
    </motion.div>
  )
}
