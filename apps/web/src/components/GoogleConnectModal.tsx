import { useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AlertTriangle,
  CheckCircle2,
  Mail,
  Plus,
  RefreshCw,
  Sparkles,
  Upload,
  X,
} from 'lucide-react'
import {
  fetchGoogleYouTubeProfile,
  parseYouTubeTakeoutCsv,
  requestDirectGoogleYouTubeToken,
  type GoogleCurationBundle,
} from '../lib/googleYouTubeSync'

interface GoogleConnectModalProps {
  open: boolean
  onClose: () => void
  supabaseConfigured: boolean
  supabaseProviderToken: string | null
  connectedEmail: string | null
  focusTopics: string[]
  onGoogleSignIn: () => void
  onApplyCuration: (bundle: GoogleCurationBundle) => void
  onUpdateFocusTopics: (topics: string[], rebuildNewsFeeds: boolean) => void
}

const CLIENT_ID_STORAGE_KEY = 'sanctuary_google_client_id'

export function GoogleConnectModal({
  open,
  onClose,
  supabaseConfigured,
  supabaseProviderToken,
  connectedEmail,
  focusTopics,
  onGoogleSignIn,
  onApplyCuration,
  onUpdateFocusTopics,
}: GoogleConnectModalProps) {
  const [clientId, setClientId] = useState(
    () =>
      localStorage.getItem(CLIENT_ID_STORAGE_KEY) ||
      (import.meta.env.VITE_GOOGLE_CLIENT_ID ?? ''),
  )
  const [topicInput, setTopicInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)

  const runTokenSync = async (token: string) => {
    setBusy(true)
    setErrorMsg(null)
    setSuccessMsg(null)
    try {
      const bundle = await fetchGoogleYouTubeProfile(token)
      onApplyCuration(bundle)
      setSuccessMsg(
        `Connected${bundle.email ? ` as ${bundle.email}` : ''}: synced ${bundle.channels.length} YouTube channels & ${bundle.newsFeeds.length} live Google News topics!`,
      )
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Google YouTube sync failed.')
    } finally {
      setBusy(false)
    }
  }

  const handleDirectGoogleConnect = async () => {
    setBusy(true)
    setErrorMsg(null)
    setSuccessMsg(null)
    try {
      const trimmed = clientId.trim()
      if (trimmed) {
        localStorage.setItem(CLIENT_ID_STORAGE_KEY, trimmed)
      }
      const token = await requestDirectGoogleYouTubeToken(trimmed)
      await runTokenSync(token)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not authorize Google account.')
      setBusy(false)
    }
  }

  const handleCsvFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setBusy(true)
    setErrorMsg(null)
    setSuccessMsg(null)
    try {
      const text = await file.text()
      const bundle = parseYouTubeTakeoutCsv(text)
      onApplyCuration(bundle)
      setSuccessMsg(
        `Imported ${bundle.channels.length} real YouTube subscriptions & curated ${bundle.newsFeeds.length} live Google News topics!`,
      )
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not parse subscriptions.csv.')
    } finally {
      setBusy(false)
      e.target.value = ''
    }
  }

  const handleAddTopic = (e: React.FormEvent) => {
    e.preventDefault()
    const clean = topicInput.trim()
    if (!clean) return
    if (!focusTopics.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      onUpdateFocusTopics([...focusTopics, clean], false)
    }
    setTopicInput('')
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            transition={{ duration: 0.22 }}
            onClick={(e) => e.stopPropagation()}
            className="glass-panel max-h-[88vh] w-full max-w-2xl overflow-y-auto rounded-[2rem] border-white/15 p-6 shadow-2xl sm:p-7"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-4">
              <div>
                <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.22em] text-amber-300/90">
                  <Sparkles className="h-3 w-3" /> Personal Live Curation & Value AI
                </span>
                <h2 className="font-display mt-1 text-3xl font-medium text-white">
                  Connect Gmail & YouTube
                </h2>
                <p className="mt-1 text-xs text-zinc-400">
                  Pull your real YouTube subscriptions & liked topics to build a live YouTube feed,
                  vertical reels, and personalized Google News — scoring every single video from{' '}
                  <strong className="text-white">0–100</strong>.
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="rounded-full border border-white/10 p-2 text-zinc-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {connectedEmail && (
              <div className="mt-4 flex items-center gap-2 rounded-2xl border border-emerald-400/30 bg-emerald-950/30 px-4 py-2.5 text-xs text-emerald-200">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                <span>
                  Connected Gmail account: <strong>{connectedEmail}</strong>
                </span>
              </div>
            )}

            {errorMsg && (
              <div className="mt-4 flex items-start gap-2 rounded-2xl border border-rose-500/30 bg-rose-950/35 px-4 py-3 text-xs text-rose-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                <span>{errorMsg}</span>
              </div>
            )}

            {successMsg && (
              <div className="mt-4 flex items-start gap-2 rounded-2xl border border-emerald-400/30 bg-emerald-950/35 px-4 py-3 text-xs text-emerald-200">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                <span>{successMsg}</span>
              </div>
            )}

            <div className="mt-5 space-y-4">
              {/* Option 1: Live Google OAuth (youtube.readonly) */}
              <div className="glass-card rounded-2xl p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
                    <Mail className="h-4 w-4 text-amber-300" />
                    Option 1 · Live Google OAuth (`youtube.readonly`)
                  </h3>
                  <span className="rounded-full bg-amber-400/15 px-2 py-0.5 text-[10px] font-medium text-amber-200">
                    Automatic
                  </span>
                </div>

                {supabaseProviderToken ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void runTokenSync(supabaseProviderToken)}
                    className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-amber-400/25 px-4 py-2.5 text-xs font-semibold text-amber-100 ring-1 ring-amber-300/40 hover:bg-amber-400/35 disabled:opacity-50"
                  >
                    {busy ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
                    Sync My YouTube & Curate Live News Now
                  </button>
                ) : (
                  <div className="mt-3 space-y-2.5">
                    {supabaseConfigured && (
                      <button
                        type="button"
                        onClick={onGoogleSignIn}
                        className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-400/25 px-4 py-2.5 text-xs font-semibold text-amber-100 ring-1 ring-amber-300/40 hover:bg-amber-400/35"
                      >
                        <Mail className="h-4 w-4" /> Sign in with Google (Supabase OAuth)
                      </button>
                    )}

                    <div className="flex flex-col gap-2 sm:flex-row">
                      <input
                        type="text"
                        value={clientId}
                        onChange={(e) => setClientId(e.target.value)}
                        placeholder="Google OAuth Client ID (xxxx.apps.googleusercontent.com)"
                        className="w-full rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white placeholder-zinc-500"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDirectGoogleConnect()}
                        className="flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-white/10 px-4 py-2 text-xs font-semibold text-white ring-1 ring-white/15 hover:bg-white/20 disabled:opacity-50"
                      >
                        {busy && <RefreshCw className="h-3.5 w-3.5 animate-spin" />}
                        Connect Gmail
                      </button>
                    </div>

                    <p className="text-[11px] leading-relaxed text-zinc-500">
                      One-time setup in Google Cloud Console: enable{' '}
                      <strong className="text-zinc-300">YouTube Data API v3</strong>, create a Web
                      OAuth Client ID with origin{' '}
                      <code className="text-zinc-300">http://localhost:5173</code>, and paste it
                      above (or set <code className="text-zinc-300">VITE_GOOGLE_CLIENT_ID</code>).
                    </p>
                  </div>
                )}
              </div>

              {/* Option 2: Instant Takeout CSV Import */}
              <div className="glass-card rounded-2xl p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
                    <Upload className="h-4 w-4 text-teal-300" />
                    Option 2 · Instant Import (`subscriptions.csv`)
                  </h3>
                  <span className="rounded-full bg-teal-400/15 px-2 py-0.5 text-[10px] font-medium text-teal-200">
                    Zero Setup
                  </span>
                </div>
                <p className="mt-1.5 text-xs text-zinc-400">
                  Works immediately without Google Cloud setup: download your YouTube{' '}
                  <code className="text-zinc-200">subscriptions.csv</code> from{' '}
                  <strong className="text-zinc-200">takeout.google.com</strong> (select only
                  YouTube → subscriptions) and drop it here.
                </p>
                <div className="mt-3">
                  <input
                    ref={fileRef}
                    type="file"
                    accept=".csv"
                    onChange={handleCsvFile}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => fileRef.current?.click()}
                    className="flex items-center gap-2 rounded-xl border border-teal-400/35 bg-teal-500/15 px-4 py-2 text-xs font-semibold text-teal-100 hover:bg-teal-500/25"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Upload subscriptions.csv
                  </button>
                </div>
              </div>

              {/* Focus Topics driving Value Scoring & Live Google News */}
              <div className="glass-card rounded-2xl p-4">
                <h3 className="text-sm font-semibold text-white">
                  Your Interest Topics (Drives Live Google News & Value Scores)
                </h3>
                <p className="mt-1 text-xs text-zinc-400">
                  Google doesn&apos;t expose personal Discover history over OAuth, so Sanctuary
                  detects your real interests from your YouTube account and subscribes to matching{' '}
                  <strong className="text-zinc-200">live Google News RSS</strong> topics. Videos &
                  articles matching these topics score higher (+18 value bonus).
                </p>

                <div className="mt-3 flex flex-wrap gap-1.5">
                  {focusTopics.map((topic) => (
                    <span
                      key={topic}
                      className="flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-500/10 px-3 py-1 text-[11px] font-medium text-emerald-200"
                    >
                      {topic}
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateFocusTopics(
                            focusTopics.filter((t) => t !== topic),
                            false,
                          )
                        }
                        className="text-emerald-300/70 hover:text-rose-300"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>

                <form onSubmit={handleAddTopic} className="mt-3 flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={topicInput}
                    onChange={(e) => setTopicInput(e.target.value)}
                    placeholder="Add focus topic (e.g. Quantum Computing, Robotics, Macro Economics)..."
                    className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white placeholder-zinc-500"
                  />
                  <button
                    type="submit"
                    className="flex items-center gap-1 rounded-xl bg-white/10 px-3 py-2 text-xs font-medium text-white hover:bg-white/20"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onUpdateFocusTopics(focusTopics, true)
                      setSuccessMsg('Live Google News feeds refreshed from your focus topics!')
                    }}
                    className="flex items-center gap-1.5 rounded-xl bg-emerald-400/20 px-3.5 py-2 text-xs font-semibold text-emerald-100 ring-1 ring-emerald-300/35 hover:bg-emerald-400/30"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Refresh Curated Google News Feeds
                  </button>
                </form>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
