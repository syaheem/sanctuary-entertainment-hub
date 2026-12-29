import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowLeft,
  BookOpen,
  Cloud,
  CloudOff,
  Eye,
  EyeOff,
  Lock,
  LogIn,
  LogOut,
  Moon,
  Pause,
  Play,
  ShieldCheck,
  Sparkles,
  Square,
  SunMedium,
} from 'lucide-react'
import type { ActiveSession, BudgetConfig, DailyLedger } from '../types'
import {
  formatClock,
  formatMinutesHuman,
  getActiveTaperInfo,
  getRedSubcapRemainingSec,
} from '../lib/budgetEngine'
import { TiltGlassCard } from './TiltGlassCard'

export type ThemeAtmosphere = 'obsidian' | 'dusk' | 'emerald'

interface TopBankHudProps {
  config: BudgetConfig
  ledger: DailyLedger
  activeSession: ActiveSession | null
  syncStatus: 'connected' | 'error' | 'offline'
  atmosphere: ThemeAtmosphere
  isEmbedded: boolean
  supabaseConfigured: boolean
  userEmail: string | null
  onExitToSanctuaryOS: () => void
  onGoogleSignIn: () => void
  onSignOut: () => void
  onChangeAtmosphere: (mood: ThemeAtmosphere) => void
  onToggleGrayscale: () => void
  onTogglePauseSession: () => void
  onStopSession: () => void
  onJumpToBooks: () => void
  onJumpToSettings: () => void
}

export function TopBankHud({
  config,
  ledger,
  activeSession,
  syncStatus,
  atmosphere,
  isEmbedded,
  supabaseConfigured,
  userEmail,
  onExitToSanctuaryOS,
  onGoogleSignIn,
  onSignOut,
  onChangeAtmosphere,
  onToggleGrayscale,
  onTogglePauseSession,
  onStopSession,
  onJumpToBooks,
  onJumpToSettings,
}: TopBankHudProps) {
  const taper = getActiveTaperInfo(config)
  const totalSec = Math.max(1, ledger.startingCreditsSec)
  const remainingRatio = Math.max(0, Math.min(1, ledger.remainingCreditsSec / totalSec))
  const redWeightedRatio = Math.min(
    1,
    (ledger.redRawSec * config.tierMultipliers.red) / totalSec,
  )
  const amberWeightedRatio = Math.min(
    1 - redWeightedRatio,
    (ledger.amberRawSec * config.tierMultipliers.amber) / totalSec,
  )
  const redSubcapLeft = getRedSubcapRemainingSec(ledger, config)

  // Orbital radial gauge geometry
  const radius = 78
  const circumference = 2 * Math.PI * radius
  const remainingDash = circumference * remainingRatio

  const beamsClass = ledger.isLocked
    ? 'beams-locked'
    : atmosphere === 'dusk'
      ? 'beams-dusk'
      : atmosphere === 'emerald'
        ? 'beams-emerald'
        : 'beams-obsidian'

  const moodTint = ledger.isLocked
    ? 'from-slate-900/75 via-[#090b10]/85 to-[#060709]'
    : atmosphere === 'dusk'
      ? 'from-amber-950/55 via-[#0d0d10]/80 to-[#07080a]'
      : atmosphere === 'emerald'
        ? 'from-emerald-950/55 via-[#09100e]/80 to-[#07080a]'
        : 'from-[#12151d]/75 via-[#090b10]/85 to-[#07080a]'

  const accentStrokeStart = ledger.isLocked
    ? '#f43f5e'
    : atmosphere === 'emerald'
      ? '#34d399'
      : atmosphere === 'dusk'
        ? '#f59e0b'
        : '#fbbf24'

  const accentStrokeEnd = ledger.isLocked
    ? '#881337'
    : atmosphere === 'emerald'
      ? '#0f766e'
      : '#34d399'

  return (
    <header className="relative z-20 mx-auto max-w-6xl px-4 pt-5 sm:px-6 sm:pt-7">
      {/* Luxury Architectural Hero Frame with Procedural Volumetric Light Shafts */}
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1] }}
        className={`volumetric-beams ${beamsClass} relative overflow-hidden rounded-[2rem] border border-white/[0.1] bg-[#090b0f] shadow-[0_32px_100px_-32px_rgba(0,0,0,0.92)]`}
      >
        {/* Layered Architectural Tint */}
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 bg-gradient-to-br ${moodTint} transition-colors duration-700`}
        />

        {/* Procedural Architectural Arch & Monolith SVG Linework */}
        <svg
          aria-hidden="true"
          viewBox="0 0 1200 460"
          preserveAspectRatio="xMidYMid slice"
          className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.18]"
        >
          <defs>
            <linearGradient id="archLine" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#fde68a" stopOpacity="0.65" />
              <stop offset="50%" stopColor="#ffffff" stopOpacity="0.16" />
              <stop offset="100%" stopColor="#34d399" stopOpacity="0.35" />
            </linearGradient>
          </defs>
          <circle
            cx="930"
            cy="230"
            r="260"
            fill="none"
            stroke="url(#archLine)"
            strokeWidth="0.8"
          />
          <circle
            cx="930"
            cy="230"
            r="340"
            fill="none"
            stroke="url(#archLine)"
            strokeWidth="0.5"
            strokeDasharray="4 10"
          />
          <path
            d="M 80 460 L 80 180 A 210 210 0 0 1 500 180 L 500 460"
            fill="none"
            stroke="url(#archLine)"
            strokeWidth="0.7"
          />
          <line x1="0" y1="365" x2="1200" y2="365" stroke="url(#archLine)" strokeWidth="0.5" />
          <line x1="650" y1="0" x2="650" y2="460" stroke="url(#archLine)" strokeWidth="0.4" />
        </svg>

        {/* Subtle Film Grain Texture */}
        <div
          aria-hidden="true"
          className="film-grain pointer-events-none absolute inset-0 opacity-40"
        />

        {/* Top Utility Strip */}
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] px-5 py-3.5 sm:px-8">
          <div className="flex items-center gap-2.5">
            {isEmbedded && (
              <button
                type="button"
                onClick={onExitToSanctuaryOS}
                className="flex h-8 items-center gap-1.5 rounded-full border border-white/15 bg-black/55 px-3 text-[11px] font-semibold text-white backdrop-blur-md transition hover:border-amber-300/40 hover:bg-white/15"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Sanctuary OS</span>
              </button>
            )}
            <div className="flex h-8 w-8 items-center justify-center rounded-full border border-amber-300/25 bg-amber-400/10 text-amber-200 shadow-[0_0_20px_rgba(251,191,36,0.12)]">
              <ShieldCheck className="h-4 w-4" />
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-[0.26em] text-zinc-200">
                Sanctuary
              </span>
              <span className="hidden text-[10px] tracking-[0.2em] text-zinc-500 uppercase sm:inline">
                · Private Vault
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Day-to-Night Interactive Atmosphere Switcher */}
            <div
              role="group"
              aria-label="Atmosphere lighting"
              className="flex items-center rounded-full border border-white/10 bg-black/45 p-0.5 backdrop-blur-md"
            >
              {(
                [
                  ['obsidian', 'Obsidian', Moon],
                  ['dusk', 'Golden Dusk', SunMedium],
                  ['emerald', 'Library', Sparkles],
                ] as const
              ).map(([id, label, Icon]) => {
                const active = atmosphere === id
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onChangeAtmosphere(id)}
                    className={`relative flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                      active ? 'text-white' : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="atmospherePill"
                        transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                        className="absolute inset-0 rounded-full bg-white/15 shadow-sm"
                      />
                    )}
                    <Icon className="relative z-10 h-3 w-3" />
                    <span className="relative z-10 hidden md:inline">{label}</span>
                  </button>
                )
              })}
            </div>

            <button
              type="button"
              onClick={onToggleGrayscale}
              title="Toggle Calm Grayscale Thumbnails"
              className={`flex h-8 items-center gap-1.5 rounded-full border px-3 text-[11px] font-medium backdrop-blur-md transition ${
                config.calmGrayscale
                  ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200'
                  : 'border-white/10 bg-black/45 text-zinc-400 hover:text-white'
              }`}
            >
              {config.calmGrayscale ? (
                <EyeOff className="h-3.5 w-3.5" />
              ) : (
                <Eye className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">
                {config.calmGrayscale ? 'Calm Gray' : 'Full Color'}
              </span>
            </button>

            {supabaseConfigured && !userEmail ? (
              <button
                type="button"
                onClick={onGoogleSignIn}
                className="flex h-8 items-center gap-1.5 rounded-full border border-amber-300/35 bg-amber-400/15 px-3 text-[11px] font-semibold text-amber-100 backdrop-blur-md transition hover:bg-amber-400/25"
              >
                <LogIn className="h-3.5 w-3.5" />
                <span>Sign in</span>
              </button>
            ) : userEmail ? (
              <button
                type="button"
                onClick={onSignOut}
                title={`Signed in as ${userEmail} — click to sign out`}
                className="flex h-8 items-center gap-1.5 rounded-full border border-emerald-400/35 bg-emerald-500/15 px-3 text-[11px] font-medium text-emerald-200 backdrop-blur-md transition hover:bg-emerald-500/25"
              >
                <Cloud className="h-3.5 w-3.5" />
                <span className="max-w-[110px] truncate">{userEmail}</span>
                <LogOut className="h-3 w-3 opacity-75" />
              </button>
            ) : (
              <button
                type="button"
                onClick={onJumpToSettings}
                className={`flex h-8 items-center gap-1.5 rounded-full border px-3 text-[11px] font-medium backdrop-blur-md transition ${
                  syncStatus === 'connected'
                    ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200'
                    : syncStatus === 'error'
                      ? 'border-rose-400/35 bg-rose-500/15 text-rose-200'
                      : 'border-white/10 bg-black/45 text-zinc-300 hover:border-white/25'
                }`}
              >
                {syncStatus === 'connected' ? (
                  <Cloud className="h-3.5 w-3.5" />
                ) : (
                  <CloudOff className="h-3.5 w-3.5" />
                )}
                <span>{syncStatus === 'connected' ? 'Synced' : 'Local Demo'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Main Editorial Split: Manifesto Left + 3D Orbital Dopamine Vault Right */}
        <div className="relative z-10 grid items-center gap-7 px-5 py-7 sm:px-8 sm:py-10 lg:grid-cols-12">
          {/* Editorial Left Column */}
          <div className="lg:col-span-7">
            <motion.div
              initial={{ opacity: 0, x: -10 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: 0.1, duration: 0.5 }}
              className="inline-flex items-center gap-2 rounded-full border border-amber-300/25 bg-amber-400/[0.08] px-3.5 py-1 text-[11px] font-medium uppercase tracking-[0.18em] text-amber-200/95"
            >
              <span>Day {taper.dayNumber}</span>
              <span className="text-amber-300/40">•</span>
              <span>{taper.phase.label}</span>
            </motion.div>

            <motion.h1
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.16, duration: 0.65, ease: [0.22, 1, 0.36, 1] }}
              className="font-display mt-4 text-4xl font-medium leading-[1.03] tracking-tight text-white sm:text-5xl lg:text-[3.65rem]"
            >
              {ledger.isLocked ? (
                <>
                  Stillness has arrived.
                  <span className="mt-1 block italic text-emerald-300/90">
                    Your library remains open.
                  </span>
                </>
              ) : (
                <>
                  Curated leisure,
                  <span className="mt-1 block italic text-amber-200/90">
                    protected from the feed.
                  </span>
                </>
              )}
            </motion.h1>

            <p className="mt-4 max-w-xl text-sm leading-relaxed text-zinc-300/80">
              One shared daily vault across your Windows PC and Android phone. Cheap dopamine burns
              at <strong className="text-rose-300">{config.tierMultipliers.red}x</strong>, curated
              long-form burns at{' '}
              <strong className="text-amber-200">{config.tierMultipliers.amber}x</strong>, and your
              Book List stays <strong className="text-emerald-300">free forever (0x)</strong>.
            </p>

            {/* Quick Tier Telemetry Strip */}
            <div className="mt-6 grid max-w-xl grid-cols-3 gap-2.5 sm:gap-3">
              <div className="glass-card rounded-2xl px-3.5 py-3">
                <div className="text-[10px] font-medium uppercase tracking-[0.18em] text-rose-300/85">
                  Red Cap Left
                </div>
                <div className="font-mono-num mt-1 text-base font-semibold text-white sm:text-lg">
                  {formatMinutesHuman(redSubcapLeft)}
                </div>
                <div className="mt-0.5 text-[10px] text-zinc-500">
                  {config.tierMultipliers.red}x drain
                </div>
              </div>
              <div className="glass-card rounded-2xl px-3.5 py-3">
                <div className="text-[10px] font-medium uppercase tracking-[0.18em] text-amber-300/85">
                  Amber Used
                </div>
                <div className="font-mono-num mt-1 text-base font-semibold text-white sm:text-lg">
                  {formatMinutesHuman(ledger.amberRawSec)}
                </div>
                <div className="mt-0.5 text-[10px] text-zinc-500">
                  {config.tierMultipliers.amber}x drain
                </div>
              </div>
              <div className="glass-card rounded-2xl border-emerald-400/20 bg-emerald-950/20 px-3.5 py-3">
                <div className="text-[10px] font-medium uppercase tracking-[0.18em] text-emerald-300/90">
                  Books Read
                </div>
                <div className="font-mono-num mt-1 text-base font-semibold text-emerald-200 sm:text-lg">
                  {formatMinutesHuman(ledger.greenRawSec)}
                </div>
                <div className="mt-0.5 text-[10px] text-emerald-400/70">0x free</div>
              </div>
            </div>
          </div>

          {/* 3D Interactive Glassmorphic Dopamine Vault Right Column */}
          <div className="lg:col-span-5">
            <TiltGlassCard
              glowColor={
                ledger.isLocked
                  ? 'rgba(244, 63, 94, 0.24)'
                  : activeSession?.tier === 'green' || atmosphere === 'emerald'
                    ? 'rgba(52, 211, 153, 0.22)'
                    : 'rgba(245, 190, 100, 0.22)'
              }
              className="p-5 sm:p-6"
            >
              <div className="flex flex-col items-center">
                {/* Orbital SVG Gauge */}
                <div className="relative flex h-48 w-48 items-center justify-center">
                  {/* Ambient radial aura behind ring */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-6 rounded-full blur-2xl"
                    style={{
                      background: ledger.isLocked
                        ? 'rgba(244,63,94,0.18)'
                        : atmosphere === 'emerald'
                          ? 'rgba(52,211,153,0.16)'
                          : 'rgba(251,191,36,0.15)',
                    }}
                  />
                  <svg className="relative h-full w-full -rotate-90" viewBox="0 0 180 180">
                    <defs>
                      <linearGradient id="vaultRing" x1="0%" y1="0%" x2="100%" y2="100%">
                        <stop offset="0%" stopColor={accentStrokeStart} />
                        <stop offset="100%" stopColor={accentStrokeEnd} />
                      </linearGradient>
                    </defs>
                    {/* Subtle outer compass ticks */}
                    <circle
                      cx="90"
                      cy="90"
                      r={radius + 9}
                      fill="none"
                      stroke="rgba(255,255,255,0.08)"
                      strokeWidth="1"
                      strokeDasharray="1.5 9"
                    />
                    <circle
                      cx="90"
                      cy="90"
                      r={radius}
                      fill="none"
                      stroke="rgba(255,255,255,0.07)"
                      strokeWidth="7"
                    />
                    <motion.circle
                      cx="90"
                      cy="90"
                      r={radius}
                      fill="none"
                      stroke="url(#vaultRing)"
                      strokeWidth="7"
                      strokeLinecap="round"
                      strokeDasharray={circumference}
                      initial={{ strokeDashoffset: circumference }}
                      animate={{ strokeDashoffset: circumference - remainingDash }}
                      transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
                    />
                  </svg>

                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                    <span className="text-[10px] font-semibold uppercase tracking-[0.22em] text-zinc-400">
                      {ledger.isLocked ? 'Vault Locked' : 'Daily Vault'}
                    </span>
                    <div
                      className={`font-mono-num mt-1 text-[1.72rem] font-semibold tracking-tight ${
                        ledger.isLocked
                          ? 'text-rose-400'
                          : ledger.remainingCreditsSec < 1800
                            ? 'text-amber-300'
                            : 'text-white'
                      }`}
                    >
                      {formatClock(ledger.remainingCreditsSec)}
                    </div>
                    <span className="mt-0.5 text-[11px] text-zinc-400">
                      of {formatMinutesHuman(ledger.startingCreditsSec)}
                    </span>
                  </div>
                </div>

                {/* Split Consumption Bar */}
                <div className="mt-3 w-full">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                    <div className="flex h-full w-full">
                      <div
                        className="h-full bg-rose-500 transition-all duration-500"
                        style={{ width: `${redWeightedRatio * 100}%` }}
                      />
                      <div
                        className="h-full bg-amber-400 transition-all duration-500"
                        style={{ width: `${amberWeightedRatio * 100}%` }}
                      />
                    </div>
                  </div>
                  <div className="mt-2.5 flex items-center justify-between text-[11px] text-zinc-400">
                    <span>Resets {String(config.resetHour).padStart(2, '0')}:00</span>
                    <span className="text-amber-200/80">
                      {taper.daysUntilNextPhase
                        ? `Next taper in ${taper.daysUntilNextPhase}d`
                        : 'Maintenance tier'}
                    </span>
                  </div>
                </div>
              </div>
            </TiltGlassCard>
          </div>
        </div>

        {/* Spring-Animated Active Session Bar */}
        <AnimatePresence>
          {activeSession && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
              className="relative z-10 overflow-hidden border-t border-white/[0.08] bg-black/55 backdrop-blur-xl"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 sm:px-8">
                <div className="flex items-center gap-3 text-xs">
                  <span
                    className={`h-2.5 w-2.5 rounded-full ${
                      activeSession.paused
                        ? 'bg-zinc-500'
                        : activeSession.tier === 'red'
                          ? 'animate-pulse bg-rose-400 shadow-[0_0_12px_#fb7185]'
                          : activeSession.tier === 'amber'
                            ? 'animate-pulse bg-amber-400 shadow-[0_0_12px_#fbbf24]'
                            : 'animate-pulse bg-emerald-400 shadow-[0_0_12px_#34d399]'
                    }`}
                  />
                  <span className="font-medium text-white">
                    {activeSession.paused ? 'Paused' : 'In Session'} · {activeSession.itemTitle}
                  </span>
                  <span className="rounded-full border border-white/10 bg-white/[0.06] px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-300">
                    {activeSession.tier === 'green'
                      ? '0x Free'
                      : `${config.tierMultipliers[activeSession.tier]}x Burn`}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <span className="font-mono-num text-xs text-zinc-200">
                    {formatClock(activeSession.elapsedRawSec)}
                  </span>
                  <button
                    type="button"
                    onClick={onTogglePauseSession}
                    className="flex items-center gap-1 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-[11px] font-medium text-white transition hover:bg-white/20"
                  >
                    {activeSession.paused ? (
                      <>
                        <Play className="h-3 w-3" /> Resume
                      </>
                    ) : (
                      <>
                        <Pause className="h-3 w-3" /> Pause
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={onStopSession}
                    className="flex items-center gap-1 rounded-full border border-rose-500/30 bg-rose-500/15 px-3 py-1 text-[11px] font-medium text-rose-200 transition hover:bg-rose-500/25"
                  >
                    <Square className="h-3 w-3" /> End
                  </button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Lockout Callout */}
        <AnimatePresence>
          {ledger.isLocked && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="relative z-10 flex flex-wrap items-center justify-between gap-3 border-t border-rose-500/25 bg-rose-950/45 px-5 py-3.5 backdrop-blur-xl sm:px-8"
            >
              <div className="flex items-center gap-2.5 text-xs text-rose-100">
                <Lock className="h-4 w-4 text-rose-400" />
                <span>
                  Daily entertainment vault exhausted. Resets at{' '}
                  <strong>{String(config.resetHour).padStart(2, '0')}:00</strong>.
                </span>
              </div>
              <button
                type="button"
                onClick={onJumpToBooks}
                className="flex items-center gap-1.5 rounded-full bg-emerald-400/20 px-4 py-1.5 text-xs font-medium text-emerald-100 ring-1 ring-emerald-400/40 transition hover:bg-emerald-400/30"
              >
                <BookOpen className="h-3.5 w-3.5" />
                Enter Reading Sanctuary (Free)
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </header>
  )
}
