import { useState, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowLeft,
  Bookmark,
  Clapperboard,
  Cloud,
  CloudOff,
  Eye,
  EyeOff,
  Flame,
  Lock,
  LogIn,
  LogOut,
  Mail,
  Menu,
  Moon,
  Newspaper,
  Pause,
  Play,
  PlaySquare,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  SunMedium,
  X,
} from 'lucide-react'
import type { ActiveSession, BudgetConfig, DailyLedger } from '../types'
import {
  BENEFIT_PRESETS,
  formatClock,
  formatMinutesHuman,
  getActiveTaperInfo,
  getRedSubcapRemainingSec,
} from '../lib/budgetEngine'
import type { ThemeAtmosphere } from './TopBankHud'

export type NavTabId = 'youtube' | 'tiktok' | 'news' | 'bookmarks' | 'other' | 'budget'

export interface SidebarNavItem {
  id: NavTabId
  label: string
  sublabel: string
  badge?: string
  icon: typeof PlaySquare
  accent: string
  pillGlow: string
}

export const SIDEBAR_NAV_ITEMS: SidebarNavItem[] = [
  {
    id: 'youtube',
    label: 'YouTube',
    sublabel: 'In-app feed',
    badge: '0.5–2x',
    icon: PlaySquare,
    accent: 'text-amber-300',
    pillGlow: 'bg-amber-400/15 border-amber-300/30',
  },
  {
    id: 'tiktok',
    label: 'TikTok',
    sublabel: 'Vertical box',
    badge: '2.5x',
    icon: Flame,
    accent: 'text-rose-300',
    pillGlow: 'bg-rose-500/15 border-rose-400/30',
  },
  {
    id: 'news',
    label: 'News Feed',
    sublabel: 'In-app reader',
    badge: 'Benefit',
    icon: Newspaper,
    accent: 'text-teal-300',
    pillGlow: 'bg-teal-400/15 border-teal-300/30',
  },
  {
    id: 'bookmarks',
    label: 'Bookmarks & Books',
    sublabel: 'Always open',
    badge: '0x',
    icon: Bookmark,
    accent: 'text-emerald-300',
    pillGlow: 'bg-emerald-400/15 border-emerald-300/30',
  },
  {
    id: 'other',
    label: 'Other Media',
    sublabel: 'Shows & games',
    icon: Clapperboard,
    accent: 'text-amber-100',
    pillGlow: 'bg-white/12 border-white/20',
  },
  {
    id: 'budget',
    label: 'Budget & Lock',
    sublabel: 'Rules & sync',
    icon: SlidersHorizontal,
    accent: 'text-zinc-100',
    pillGlow: 'bg-white/12 border-white/20',
  },
]

interface SidebarShellProps {
  config: BudgetConfig
  ledger: DailyLedger
  activeTab: NavTabId
  activeSession: ActiveSession | null
  syncStatus: 'connected' | 'error' | 'offline'
  atmosphere: ThemeAtmosphere
  isEmbedded: boolean
  supabaseConfigured: boolean
  userEmail: string | null
  googleConnectedEmail: string | null
  onOpenGoogleConnect: () => void
  onNavigateTab: (tab: NavTabId) => void
  canGoBack?: boolean
  onGoBack?: () => void
  onExitToSanctuaryOS: () => void
  onGoogleSignIn: () => void
  onSignOut: () => void
  onChangeAtmosphere: (mood: ThemeAtmosphere) => void
  onToggleGrayscale: () => void
  onTogglePauseSession: () => void
  onStopSession: () => void
  children: ReactNode
}

export function SidebarShell({
  config,
  ledger,
  activeTab,
  activeSession,
  syncStatus,
  atmosphere,
  isEmbedded,
  supabaseConfigured,
  userEmail,
  googleConnectedEmail,
  onOpenGoogleConnect,
  onNavigateTab,
  canGoBack = false,
  onGoBack,
  onExitToSanctuaryOS,
  onGoogleSignIn,
  onSignOut,
  onChangeAtmosphere,
  onToggleGrayscale,
  onTogglePauseSession,
  onStopSession,
  children,
}: SidebarShellProps) {
  const [drawerOpen, setDrawerOpen] = useState(false)

  const taper = getActiveTaperInfo(config)
  const totalSec = Math.max(1, ledger.startingCreditsSec)
  const remainingRatio = Math.max(0, Math.min(1, ledger.remainingCreditsSec / totalSec))
  const redSubcapLeft = getRedSubcapRemainingSec(ledger, config)

  const radius = 34
  const circumference = 2 * Math.PI * radius
  const strokeDashoffset = circumference * (1 - remainingRatio)

  const accentStart = ledger.isLocked
    ? '#f43f5e'
    : atmosphere === 'emerald'
      ? '#34d399'
      : '#fbbf24'
  const accentEnd = ledger.isLocked ? '#9f1239' : '#34d399'

  const sessionRateLabel = activeSession
    ? activeSession.benefitLevel
      ? BENEFIT_PRESETS[activeSession.benefitLevel].shortLabel
      : `${activeSession.customMultiplier ?? config.tierMultipliers[activeSession.tier]}x`
    : null

  const renderSidebarContent = (isMobileDrawer = false) => (
    <div className="flex h-full flex-col gap-4 p-4">
      {/* Top brand + optional Sanctuary OS exit button */}
      <div className="space-y-3">
        {isEmbedded && (
          <button
            type="button"
            onClick={onExitToSanctuaryOS}
            className="flex w-full items-center justify-center gap-1.5 rounded-full border border-white/15 bg-black/55 px-3 py-1.5 text-[11px] font-semibold text-white transition hover:border-amber-300/40 hover:bg-white/15"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Sanctuary OS</span>
          </button>
        )}
        <div className="flex items-center justify-between px-1">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-amber-300/25 bg-amber-400/10 text-amber-200 shadow-[0_0_18px_rgba(251,191,36,0.12)]">
              <ShieldCheck className="h-4.5 w-4.5" />
            </div>
            <div>
              <div className="font-display text-xl font-semibold leading-none tracking-tight text-white">
                Sanctuary
              </div>
              <div className="mt-1 text-[10px] font-medium uppercase tracking-[0.18em] text-zinc-500">
                Day {taper.dayNumber} · {formatMinutesHuman(ledger.startingCreditsSec)}/d
              </div>
            </div>
          </div>
          {isMobileDrawer && (
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              className="rounded-lg border border-white/10 p-1.5 text-zinc-400 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Compact Orbital Dopamine Vault Widget */}
      <div className="glass-card rounded-2xl p-3.5">
        <div className="flex items-center gap-3">
          <div className="relative h-[78px] w-[78px] shrink-0">
            <svg className="h-full w-full -rotate-90" viewBox="0 0 80 80">
              <defs>
                <linearGradient id={`sideVault-${isMobileDrawer ? 'm' : 'd'}`} x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor={accentStart} />
                  <stop offset="100%" stopColor={accentEnd} />
                </linearGradient>
              </defs>
              <circle
                cx="40"
                cy="40"
                r={radius}
                fill="none"
                stroke="rgba(255,255,255,0.08)"
                strokeWidth="5.5"
              />
              <motion.circle
                cx="40"
                cy="40"
                r={radius}
                fill="none"
                stroke={`url(#sideVault-${isMobileDrawer ? 'm' : 'd'})`}
                strokeWidth="5.5"
                strokeLinecap="round"
                strokeDasharray={circumference}
                animate={{ strokeDashoffset }}
                transition={{ duration: 0.65, ease: 'easeOut' }}
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              {ledger.isLocked ? (
                <Lock className="h-4 w-4 text-rose-400" />
              ) : (
                <span className="font-mono-num text-[11px] font-semibold text-white">
                  {Math.round(remainingRatio * 100)}%
                </span>
              )}
            </div>
          </div>

          <div className="min-w-0 flex-1">
            <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-zinc-400">
              {ledger.isLocked ? 'Vault Locked' : 'Vault Left'}
            </div>
            <div
              className={`font-mono-num mt-0.5 text-lg font-semibold tracking-tight ${
                ledger.isLocked
                  ? 'text-rose-400'
                  : ledger.remainingCreditsSec < 1800
                    ? 'text-amber-300'
                    : 'text-white'
              }`}
            >
              {formatClock(ledger.remainingCreditsSec)}
            </div>
            <div className="mt-1 flex items-center gap-2 text-[10px] text-zinc-400">
              <span className="text-rose-300/90">Red: {formatMinutesHuman(redSubcapLeft)}</span>
              <span>·</span>
              <span className="text-emerald-300/90">Read: {formatMinutesHuman(ledger.greenRawSec)}</span>
            </div>
          </div>
        </div>

        {/* Active session inline control */}
        <AnimatePresence>
          {activeSession && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="mt-3 overflow-hidden border-t border-white/[0.08] pt-2.5"
            >
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${
                      activeSession.paused
                        ? 'bg-zinc-500'
                        : activeSession.tier === 'red'
                          ? 'animate-pulse bg-rose-400'
                          : activeSession.tier === 'green'
                            ? 'animate-pulse bg-emerald-400'
                            : 'animate-pulse bg-amber-300'
                    }`}
                  />
                  <span className="truncate font-medium text-zinc-200">
                    {activeSession.itemTitle}
                  </span>
                </div>
                <span className="shrink-0 rounded bg-white/10 px-1.5 py-0.5 text-[9px] font-semibold uppercase text-zinc-200">
                  {sessionRateLabel}
                </span>
              </div>
              <div className="mt-2 flex items-center justify-between gap-1.5">
                <span className="font-mono-num text-[11px] text-zinc-400">
                  {formatClock(activeSession.elapsedRawSec)}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={onTogglePauseSession}
                    className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/10 px-2 py-1 text-[10px] font-medium text-white hover:bg-white/20"
                  >
                    {activeSession.paused ? <Play className="h-2.5 w-2.5" /> : <Pause className="h-2.5 w-2.5" />}
                    {activeSession.paused ? 'Go' : 'Pause'}
                  </button>
                  <button
                    type="button"
                    onClick={onStopSession}
                    className="flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/15 px-2 py-1 text-[10px] font-medium text-rose-200 hover:bg-rose-500/25"
                  >
                    <Square className="h-2.5 w-2.5" /> End
                  </button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Primary Vertical Menu */}
      <nav className="flex-1 space-y-1 overflow-y-auto pr-0.5">
        <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-[0.2em] text-zinc-500">
          Feeds & Wings
        </div>
        {SIDEBAR_NAV_ITEMS.map((item) => {
          const Icon = item.icon
          const active = activeTab === item.id
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onNavigateTab(item.id)
                setDrawerOpen(false)
              }}
              className={`relative flex w-full items-center justify-between gap-2 rounded-2xl px-3 py-2.5 text-left transition ${
                active ? 'text-white' : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100'
              }`}
            >
              {active && (
                <motion.span
                  layoutId={isMobileDrawer ? 'drawerActivePill' : 'sidebarActivePill'}
                  transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                  className={`absolute inset-0 rounded-2xl border shadow-sm ${item.pillGlow}`}
                />
              )}
              <div className="relative z-10 flex min-w-0 items-center gap-3">
                <Icon className={`h-4 w-4 shrink-0 ${active ? item.accent : 'text-zinc-500'}`} />
                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold leading-tight">{item.label}</div>
                  <div className="truncate text-[10px] text-zinc-500">{item.sublabel}</div>
                </div>
              </div>
              {item.badge && (
                <span
                  className={`relative z-10 shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-semibold ${
                    active ? 'bg-black/40 text-zinc-200' : 'bg-white/[0.05] text-zinc-500'
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          )
        })}
      </nav>

      {/* Bottom Utility Controls */}
      <div className="space-y-2 border-t border-white/[0.07] pt-3">
        <button
          type="button"
          onClick={() => {
            onOpenGoogleConnect()
            setDrawerOpen(false)
          }}
          className={`flex w-full items-center justify-center gap-1.5 rounded-xl border py-2 text-[11px] font-semibold transition ${
            googleConnectedEmail
              ? 'border-emerald-400/30 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
              : 'border-amber-300/30 bg-amber-400/15 text-amber-100 hover:bg-amber-400/25'
          }`}
        >
          <Mail className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">
            {googleConnectedEmail ? googleConnectedEmail : 'Connect Gmail / YouTube'}
          </span>
        </button>

        {/* Atmosphere switcher */}
        <div className="grid grid-cols-3 gap-1 rounded-xl border border-white/10 bg-black/45 p-1">
          {(
            [
              ['obsidian', 'Obsidian', Moon],
              ['dusk', 'Dusk', SunMedium],
              ['emerald', 'Library', Sparkles],
            ] as const
          ).map(([id, label, Icon]) => {
            const active = atmosphere === id
            return (
              <button
                key={id}
                type="button"
                onClick={() => onChangeAtmosphere(id)}
                className={`flex items-center justify-center gap-1 rounded-lg py-1.5 text-[10px] font-medium transition ${
                  active ? 'bg-white/15 text-white' : 'text-zinc-500 hover:text-zinc-200'
                }`}
              >
                <Icon className="h-3 w-3" />
                <span>{label}</span>
              </button>
            )
          })}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onToggleGrayscale}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl border py-2 text-[10px] font-medium transition ${
              config.calmGrayscale
                ? 'border-emerald-400/30 bg-emerald-500/15 text-emerald-200'
                : 'border-white/10 bg-black/40 text-zinc-400 hover:text-white'
            }`}
          >
            {config.calmGrayscale ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            <span>{config.calmGrayscale ? 'Calm Gray' : 'Full Color'}</span>
          </button>

          {supabaseConfigured && !userEmail ? (
            <button
              type="button"
              onClick={onGoogleSignIn}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-amber-300/30 bg-amber-400/15 py-2 text-[10px] font-semibold text-amber-100 hover:bg-amber-400/25"
            >
              <LogIn className="h-3.5 w-3.5" />
              <span>Sign in</span>
            </button>
          ) : userEmail ? (
            <button
              type="button"
              onClick={onSignOut}
              title={`Signed in as ${userEmail}`}
              className="flex flex-1 items-center justify-center gap-1 rounded-xl border border-emerald-400/30 bg-emerald-500/15 px-2 py-2 text-[10px] font-medium text-emerald-200 hover:bg-emerald-500/25"
            >
              <Cloud className="h-3 w-3 shrink-0" />
              <span className="truncate">{userEmail.split('@')[0]}</span>
              <LogOut className="h-3 w-3 shrink-0 opacity-75" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onNavigateTab('budget')}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-black/40 py-2 text-[10px] font-medium text-zinc-300 hover:border-white/25"
            >
              {syncStatus === 'connected' ? <Cloud className="h-3.5 w-3.5 text-emerald-400" /> : <CloudOff className="h-3.5 w-3.5" />}
              <span>{syncStatus === 'connected' ? 'Synced' : 'Local Demo'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  )

  return (
    <div className="relative z-10 flex min-h-screen w-full">
      {/* Fixed Desktop Left Sidebar */}
      <aside className="glass-panel sticky top-0 hidden h-screen w-[272px] shrink-0 rounded-none border-y-0 border-l-0 border-r border-white/[0.08] lg:block">
        {renderSidebarContent(false)}
      </aside>

      {/* Main Middle Feed Stage */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Compact Mobile Header */}
        <header className="glass-panel sticky top-0 z-30 flex items-center justify-between gap-2 rounded-none border-x-0 border-t-0 border-b border-white/[0.08] px-3.5 py-2.5 lg:hidden">
          <div className="flex items-center gap-2">
            {canGoBack && onGoBack ? (
              <button
                type="button"
                onClick={onGoBack}
                aria-label="Go back"
                className="flex h-9 items-center gap-1 rounded-xl border border-emerald-400/35 bg-emerald-500/15 px-2.5 text-xs font-semibold text-emerald-100"
              >
                <ArrowLeft className="h-4 w-4" />
                <span>Back</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                aria-label="Open menu"
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-black/45 text-zinc-200"
              >
                <Menu className="h-4.5 w-4.5" />
              </button>
            )}
            {isEmbedded && (
              <button
                type="button"
                onClick={onExitToSanctuaryOS}
                className="flex h-8 items-center gap-1 rounded-full border border-white/15 bg-black/50 px-2.5 text-[10px] font-semibold text-white"
              >
                <ArrowLeft className="h-3 w-3" />
                <span>OS</span>
              </button>
            )}
            <span className="font-display text-xl font-semibold text-white">Sanctuary</span>
          </div>

          <div className="flex items-center gap-2">
            <div className="rounded-full border border-white/10 bg-black/45 px-3 py-1">
              <span
                className={`font-mono-num text-xs font-semibold ${
                  ledger.isLocked ? 'text-rose-400' : 'text-amber-200'
                }`}
              >
                {formatClock(ledger.remainingCreditsSec)}
              </span>
            </div>
          </div>
        </header>

        {/* Scrollable Stage Content */}
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-5 pb-28 sm:px-6 lg:py-6 lg:pb-12">
          {children}
        </main>
      </div>

      {/* Mobile Slide-Over Sidebar Drawer */}
      <AnimatePresence>
        {drawerOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setDrawerOpen(false)}
              className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm lg:hidden"
            />
            <motion.aside
              initial={{ x: -290 }}
              animate={{ x: 0 }}
              exit={{ x: -290 }}
              transition={{ type: 'spring', stiffness: 360, damping: 34 }}
              className="glass-panel fixed inset-y-0 left-0 z-50 w-[280px] rounded-none border-y-0 border-l-0 lg:hidden"
            >
              {renderSidebarContent(true)}
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      {/* Mobile Floating Bottom Dock */}
      <nav className="fixed inset-x-3 bottom-3 z-40 lg:hidden">
        <div className="glass-panel grid grid-cols-5 gap-1 rounded-2xl p-1.5">
          {SIDEBAR_NAV_ITEMS.slice(0, 5).map((tab) => {
            const Icon = tab.icon
            const active = activeTab === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onNavigateTab(tab.id)}
                className={`relative flex flex-col items-center gap-0.5 rounded-xl py-1.5 text-[10px] font-medium transition ${
                  active ? 'text-white' : 'text-zinc-500'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="mobileDockPill"
                    transition={{ type: 'spring', stiffness: 360, damping: 30 }}
                    className={`absolute inset-0 rounded-xl border ${tab.pillGlow}`}
                  />
                )}
                <Icon className={`relative z-10 h-4 w-4 ${active ? tab.accent : ''}`} />
                <span className="relative z-10 truncate">
                  {tab.id === 'bookmarks' ? 'Books' : tab.id === 'news' ? 'News' : tab.label.split(' ')[0]}
                </span>
              </button>
            )
          })}
        </div>
      </nav>
    </div>
  )
}
