import { useEffect, useState } from 'react'
import {
  Clock,
  Cloud,
  Laptop,
  Lock,
  LogIn,
  LogOut,
  Plus,
  Shield,
  ShieldAlert,
  Smartphone,
  Trash2,
  TrendingDown,
  Zap,
} from 'lucide-react'
import type {
  BudgetConfig,
  ConnectedDevice,
  DailyLedger,
  DopamineTier,
  EnforcementMatchType,
  EnforcementMode,
  EnforcementPlatform,
  EnforcementRule,
  PendingRuleChange,
  SyncSettings,
} from '../types'
import {
  formatCountdownUntil,
  formatMinutesHuman,
  getActiveTaperInfo,
} from '../lib/budgetEngine'
import { getSavedMobileGeminiKey, saveMobileGeminiKey } from '../lib/bookAi'
import {
  getAndroidGatekeeperStatus,
  getPcGuardStatus,
  isCapacitorAndroid,
  isTauriDesktop,
  openAndroidAccessibilitySettings,
  restoreAndroidNormalMode,
  restorePcNormalMode,
  setAndroidGatekeeperConfig,
  setPcGuardConfig,
  type AndroidGatekeeperStatus,
  type PcGuardStatus,
} from '../lib/nativeEmbed'

const LOCAL_PC_GUARD_KEY = 'sanctuary_local_pc_guard_v1'

const PC_GUARD_PRESETS = [
  {
    label: 'Steam & PC Games',
    exes: [
      'steam.exe',
      'steamwebhelper.exe',
      'epicgameslauncher.exe',
      'riotclientservices.exe',
      'valorant.exe',
      'valorant-win64-shipping.exe',
      'robloxplayerbeta.exe',
    ],
  },
  {
    label: 'Social & Streaming Apps',
    exes: ['discord.exe', 'netflix.exe', 'tiktok.exe'],
  },
  {
    label: 'Block App Store / New Downloads',
    exes: ['winstore.app.exe', 'appinstaller.exe', 'winget.exe'],
  },
] as const

const PHONE_GUARD_PRESETS = [
  { label: 'YouTube App', pkgs: ['com.google.android.youtube'] },
  { label: 'TikTok App', pkgs: ['com.zhiliaoapp.musically', 'com.ss.android.ugc.trill'] },
  { label: 'Instagram', pkgs: ['com.instagram.android'] },
  {
    label: 'Reddit / X / Twitch',
    pkgs: ['com.reddit.frontpage', 'com.twitter.android', 'tv.twitch.android.app'],
  },
  {
    label: 'Netflix / Discord / Roblox',
    pkgs: ['com.netflix.mediaclient', 'com.discord', 'com.roblox.client'],
  },
  {
    label: 'Block New App Downloads (Play Store & APK)',
    pkgs: ['com.android.vending', 'com.google.android.packageinstaller', 'com.android.packageinstaller'],
    togglesDownloads: true,
  },
] as const

function loadLocalPcGuard(): { enabled: boolean; blockedProcesses: string[] } {
  try {
    const raw = localStorage.getItem(LOCAL_PC_GUARD_KEY)
    if (!raw) {
      return {
        enabled: false,
        blockedProcesses: [...PC_GUARD_PRESETS[0].exes],
      }
    }
    const parsed = JSON.parse(raw) as { enabled?: boolean; blockedProcesses?: string[] }
    return {
      enabled: Boolean(parsed.enabled),
      blockedProcesses: Array.isArray(parsed.blockedProcesses) ? parsed.blockedProcesses : [],
    }
  } catch {
    return { enabled: false, blockedProcesses: [...PC_GUARD_PRESETS[0].exes] }
  }
}

interface BudgetAndRulesViewProps {
  config: BudgetConfig
  ledger: DailyLedger
  enforcementRules: EnforcementRule[]
  devices: ConnectedDevice[]
  syncSettings: SyncSettings
  syncStatus: 'connected' | 'error' | 'offline'
  syncMessage: string
  supabaseConfigured: boolean
  userEmail: string | null
  onGoogleSignIn: () => void
  onEmailSignIn?: (email: string, password: string) => Promise<string | null>
  onEmailSignUp?: (email: string, password: string) => Promise<{ error?: string; message?: string }>
  onSignOut: () => void
  onRequestRuleChange: (
    field: PendingRuleChange['field'],
    newValue: number | boolean,
    label: string,
  ) => void
  onCancelPendingChange: (id: string) => void
  onToggleHideShorts: () => void
  onAddEnforcementRule: (rule: Omit<EnforcementRule, 'id'>) => void
  onToggleEnforcementRule: (id: string) => void
  onDeleteEnforcementRule: (id: string) => void
  onSaveSyncSettings: (settings: SyncSettings) => void
  onSimulateDrain: (tier: DopamineTier, minutes: number) => void
  onResetTodayDev: () => void
  pcSyncUrl?: string
  pcSyncStatus?: 'synced' | 'offline' | 'syncing'
  onSavePcSyncUrl?: (url: string) => void
  onSyncWithPcNow?: () => void
}

export function BudgetAndRulesView({
  config,
  ledger,
  enforcementRules,
  devices,
  syncSettings,
  syncStatus,
  syncMessage,
  supabaseConfigured,
  userEmail,
  onGoogleSignIn,
  onEmailSignIn,
  onEmailSignUp,
  onSignOut,
  onRequestRuleChange,
  onCancelPendingChange,
  onToggleHideShorts,
  onAddEnforcementRule,
  onToggleEnforcementRule,
  onDeleteEnforcementRule,
  onSaveSyncSettings,
  onSimulateDrain,
  onResetTodayDev,
  pcSyncUrl = 'http://192.168.100.100:5173',
  pcSyncStatus = 'offline',
  onSavePcSyncUrl,
  onSyncWithPcNow,
}: BudgetAndRulesViewProps) {
  const taper = getActiveTaperInfo(config)

  const [dailyMinsDraft, setDailyMinsDraft] = useState(String(config.baseDailyMinutes))
  const [redCapDraft, setRedCapDraft] = useState(String(config.redSubcapMinutes))
  const [redMultDraft, setRedMultDraft] = useState(String(config.tierMultipliers.red))
  const [mobileGeminiKey, setMobileGeminiKey] = useState(() => getSavedMobileGeminiKey())
  const [mobileKeySaved, setMobileKeySaved] = useState(false)
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin')
  const [emailInput, setEmailInput] = useState('')
  const [passwordInput, setPasswordInput] = useState('')
  const [authBusy, setAuthBusy] = useState(false)
  const [authError, setAuthError] = useState<string | null>(null)
  const [authMessage, setAuthMessage] = useState<string | null>(null)
  const [pcUrlDraft, setPcUrlDraft] = useState(pcSyncUrl)
  useEffect(() => {
    setPcUrlDraft(pcSyncUrl)
  }, [pcSyncUrl])
  const onAndroidApk = isCapacitorAndroid()
  const onDesktopTauri = isTauriDesktop()
  const [pcGuard, setPcGuard] = useState<PcGuardStatus>(() => {
    const saved = loadLocalPcGuard()
    return {
      enabled: saved.enabled,
      blockedProcesses: saved.blockedProcesses,
      lastBlocked: null,
      lastBlockedAt: null,
      totalBlocks: 0,
    }
  })
  const [customExeInput, setCustomExeInput] = useState('')
  const [gatekeeper, setGatekeeper] = useState<AndroidGatekeeperStatus>({
    serviceActive: false,
    enabled: false,
    vaultLocked: false,
    blockDownloads: false,
    blockedPackages: [
      'com.google.android.youtube',
      'com.zhiliaoapp.musically',
      'com.ss.android.ugc.trill',
    ],
  })

  // Sync device-local PC Guard with Rust Tauri backend (NEVER synced to Supabase/phone!)
  useEffect(() => {
    if (!onDesktopTauri) return
    const saved = loadLocalPcGuard()
    void setPcGuardConfig({
      enabled: saved.enabled,
      blockedProcesses: saved.blockedProcesses,
    }).then((st) => {
      if (st) setPcGuard(st)
    })
    const poll = setInterval(() => {
      void getPcGuardStatus().then((st) => {
        if (st) setPcGuard(st)
      })
    }, 4000)
    return () => clearInterval(poll)
  }, [onDesktopTauri])

  const persistPcGuard = async (patch: { enabled?: boolean; blockedProcesses?: string[] }) => {
    const nextEnabled = patch.enabled ?? pcGuard.enabled
    const nextProcs = patch.blockedProcesses ?? pcGuard.blockedProcesses
    try {
      localStorage.setItem(
        LOCAL_PC_GUARD_KEY,
        JSON.stringify({ enabled: nextEnabled, blockedProcesses: nextProcs }),
      )
    } catch {
      // ignore storage quota errors
    }
    setPcGuard((prev) => ({ ...prev, enabled: nextEnabled, blockedProcesses: nextProcs }))
    const updated = await setPcGuardConfig({ enabled: nextEnabled, blockedProcesses: nextProcs })
    if (updated) setPcGuard(updated)
  }

  const togglePcPreset = (exes: readonly string[]) => {
    const hasAll = exes.every((exe) => pcGuard.blockedProcesses.includes(exe))
    const next = hasAll
      ? pcGuard.blockedProcesses.filter((exe) => !exes.includes(exe))
      : Array.from(new Set([...pcGuard.blockedProcesses, ...exes]))
    void persistPcGuard({ blockedProcesses: next })
  }

  const handleAddCustomExe = (e: React.FormEvent) => {
    e.preventDefault()
    const raw = customExeInput.trim().toLowerCase()
    if (!raw) return
    const exe = raw.endsWith('.exe') ? raw : `${raw}.exe`
    if (!pcGuard.blockedProcesses.includes(exe)) {
      void persistPcGuard({ blockedProcesses: [...pcGuard.blockedProcesses, exe] })
    }
    setCustomExeInput('')
  }

  const handleRestorePcNormal = async () => {
    try {
      localStorage.setItem(
        LOCAL_PC_GUARD_KEY,
        JSON.stringify({ enabled: false, blockedProcesses: pcGuard.blockedProcesses }),
      )
    } catch {
      // ignore
    }
    setPcGuard((prev) => ({ ...prev, enabled: false }))
    const updated = await restorePcNormalMode()
    if (updated) setPcGuard(updated)
  }

  useEffect(() => {
    if (!onAndroidApk) return
    const refresh = () => {
      void getAndroidGatekeeperStatus().then((st) => {
        if (st) setGatekeeper(st)
      })
    }
    refresh()
    const onVis = () => {
      if (document.visibilityState === 'visible') refresh()
    }
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [onAndroidApk])

  const toggleGatekeeperPkg = async (pkgs: string[], togglesDownloads?: boolean) => {
    const hasAll = pkgs.every((p) => gatekeeper.blockedPackages.includes(p))
    const next = hasAll
      ? gatekeeper.blockedPackages.filter((p) => !pkgs.includes(p))
      : Array.from(new Set([...gatekeeper.blockedPackages, ...pkgs]))
    const nextDownloads = togglesDownloads ? !hasAll : gatekeeper.blockDownloads
    setGatekeeper((prev) => ({
      ...prev,
      blockedPackages: next,
      blockDownloads: nextDownloads,
    }))
    const updated = await setAndroidGatekeeperConfig({
      blockedPackages: next,
      ...(togglesDownloads ? { blockDownloads: nextDownloads } : {}),
    })
    if (updated) setGatekeeper(updated)
  }

  const handleTogglePhoneGuard = async () => {
    const nextEnabled = !gatekeeper.enabled
    setGatekeeper((prev) => ({ ...prev, enabled: nextEnabled }))
    const updated = await setAndroidGatekeeperConfig({ enabled: nextEnabled })
    if (updated) setGatekeeper(updated)
  }

  const handleRestorePhoneNormal = async () => {
    setGatekeeper((prev) => ({ ...prev, enabled: false, blockDownloads: false }))
    const updated = await restoreAndroidNormalMode()
    if (updated) setGatekeeper(updated)
  }

  const [rulePlatform, setRulePlatform] = useState<EnforcementPlatform>('both')
  const [ruleType, setRuleType] = useState<EnforcementMatchType>('domain')
  const [ruleIdInput, setRuleIdInput] = useState('')
  const [ruleLabelInput, setRuleLabelInput] = useState('')
  const [ruleMode, setRuleMode] = useState<EnforcementMode>('block_always')
  const [ruleTier, setRuleTier] = useState<DopamineTier>('red')

  const [syncDraft, setSyncDraft] = useState<SyncSettings>(syncSettings)

  const handleAddRule = (e: React.FormEvent) => {
    e.preventDefault()
    if (!ruleIdInput.trim()) return
    onAddEnforcementRule({
      platform: rulePlatform,
      matchType: ruleType,
      identifier: ruleIdInput.trim(),
      label: ruleLabelInput.trim() || ruleIdInput.trim(),
      mode: ruleMode,
      tier: ruleTier,
      enabled: true,
    })
    setRuleIdInput('')
    setRuleLabelInput('')
  }

  return (
    <div className="space-y-6">
      {/* Wing Header */}
      <div className="px-1">
        <span className="text-[10px] font-semibold uppercase tracking-[0.24em] text-zinc-400">
          Wing V · Architecture & Enforcement
        </span>
        <h2 className="font-display mt-1 text-3xl font-medium text-white sm:text-4xl">
          Vault Governance & Sync
        </h2>
      </div>

      {/* Taper Schedule Stepping Stones */}
      <section className="glass-panel rounded-3xl p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display flex items-center gap-2 text-2xl font-medium text-white">
              <TrendingDown className="h-5 w-5 text-emerald-400" />
              Automatic Taper Schedule
            </h3>
            <p className="mt-1 text-xs text-zinc-400">
              Currently on <strong className="text-white">Day {taper.dayNumber}</strong> ·{' '}
              <strong className="text-amber-200">
                {formatMinutesHuman(taper.effectiveDailyMinutes * 60)}/day
              </strong>
              {taper.daysUntilNextPhase !== null && taper.nextPhaseMinutes !== null && (
                <>
                  {' '}
                  · Steps down to{' '}
                  <strong className="text-emerald-300">
                    {formatMinutesHuman(taper.nextPhaseMinutes * 60)}
                  </strong>{' '}
                  in <strong>{taper.daysUntilNextPhase} days</strong>
                </>
              )}
            </p>
          </div>
          <span className="rounded-full border border-white/10 bg-black/40 px-3.5 py-1.5 text-[11px] text-zinc-300">
            Resets daily at {String(config.resetHour).padStart(2, '0')}:00
          </span>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {config.taperSchedule.map((phase, idx) => {
            const active = idx === taper.phaseIndex
            return (
              <div
                key={phase.label}
                className={`relative overflow-hidden rounded-2xl border p-4 transition ${
                  active
                    ? 'border-amber-300/50 bg-amber-400/[0.08] shadow-[0_0_30px_-10px_rgba(251,191,36,0.35)]'
                    : 'border-white/[0.07] bg-black/40'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-zinc-400">
                    Days {phase.startDay}–{phase.endDay > 9000 ? '∞' : phase.endDay}
                  </span>
                  {active && (
                    <span className="rounded-full bg-amber-400/20 px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-amber-200">
                      Active
                    </span>
                  )}
                </div>
                <div className="font-mono-num mt-2 text-2xl font-semibold text-white">
                  {formatMinutesHuman(phase.dailyMinutes * 60)}
                  <span className="text-xs font-normal text-zinc-500"> / day</span>
                </div>
                <div className="mt-1 text-xs text-zinc-400">{phase.label}</div>
              </div>
            )
          })}
        </div>
      </section>

      {/* Budget Rules + 24h Anti-Impulse Cooldown */}
      <section className="glass-panel rounded-3xl p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display flex items-center gap-2 text-2xl font-medium text-white">
              <Clock className="h-5 w-5 text-amber-300" />
              Weights & 24-Hour Anti-Impulse Lock
            </h3>
            <p className="mt-1 text-xs text-zinc-400">
              <strong className="text-emerald-300">Stricter</strong> rules take effect immediately.{' '}
              <strong className="text-amber-200">Loosening</strong> a limit queues for 24 hours.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onToggleHideShorts}
              className={`rounded-full border px-3.5 py-1.5 text-xs font-medium transition ${
                config.hideShorts
                  ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200'
                  : 'border-white/10 bg-black/40 text-zinc-400'
              }`}
            >
              Hide Shorts: {config.hideShorts ? 'ON' : 'OFF'}
            </button>
            <button
              type="button"
              onClick={() =>
                onRequestRuleChange(
                  'strictMode',
                  !config.strictMode,
                  config.strictMode ? 'Disable Strict Mode' : 'Enable Strict Mode',
                )
              }
              className={`flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition ${
                config.strictMode
                  ? 'border-rose-400/40 bg-rose-500/15 text-rose-200'
                  : 'border-white/10 bg-black/40 text-zinc-300 hover:text-white'
              }`}
            >
              <Lock className="h-3.5 w-3.5" />
              Strict Mode: {config.strictMode ? 'ON' : 'OFF'}
            </button>
          </div>
        </div>

        <div className="mt-5 grid gap-4 md:grid-cols-3">
          <div className="glass-card rounded-2xl p-4">
            <label className="text-xs font-semibold text-zinc-200">
              Starting Daily Limit (min)
            </label>
            <p className="mt-0.5 text-[11px] text-zinc-500">
              Current: {config.baseDailyMinutes}m ({formatMinutesHuman(config.baseDailyMinutes * 60)})
            </p>
            <div className="mt-3 flex gap-2">
              <input
                type="number"
                min={30}
                max={720}
                step={30}
                value={dailyMinsDraft}
                onChange={(e) => setDailyMinsDraft(e.target.value)}
                className="w-full rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white"
              />
              <button
                type="button"
                onClick={() => {
                  const val = Math.max(30, Math.min(720, parseInt(dailyMinsDraft, 10) || 480))
                  onRequestRuleChange(
                    'baseDailyMinutes',
                    val,
                    `Change daily limit to ${formatMinutesHuman(val * 60)}`,
                  )
                }}
                className="rounded-xl bg-white/10 px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/20"
              >
                Apply
              </button>
            </div>
          </div>

          <div className="glass-card rounded-2xl p-4">
            <label className="text-xs font-semibold text-rose-200">
              Red Cheap-Dopamine Cap (min/day)
            </label>
            <p className="mt-0.5 text-[11px] text-zinc-500">
              Current: {config.redSubcapMinutes} real min/day max
            </p>
            <div className="mt-3 flex gap-2">
              <input
                type="number"
                min={0}
                max={180}
                step={5}
                value={redCapDraft}
                onChange={(e) => setRedCapDraft(e.target.value)}
                className="w-full rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white"
              />
              <button
                type="button"
                onClick={() => {
                  const val = Math.max(0, Math.min(180, parseInt(redCapDraft, 10) || 0))
                  onRequestRuleChange(
                    'redSubcapMinutes',
                    val,
                    `Change Red sub-cap to ${val} min/day`,
                  )
                }}
                className="rounded-xl bg-white/10 px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/20"
              >
                Apply
              </button>
            </div>
          </div>

          <div className="glass-card rounded-2xl p-4">
            <label className="text-xs font-semibold text-rose-200">Red Tier Burn Multiplier</label>
            <p className="mt-0.5 text-[11px] text-zinc-500">
              Current: {config.tierMultipliers.red}x (10m ={' '}
              {Math.round(10 * config.tierMultipliers.red)}m)
            </p>
            <div className="mt-3 flex gap-2">
              <input
                type="number"
                min={1}
                max={5}
                step={0.5}
                value={redMultDraft}
                onChange={(e) => setRedMultDraft(e.target.value)}
                className="w-full rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white"
              />
              <button
                type="button"
                onClick={() => {
                  const val = Math.max(1, Math.min(5, parseFloat(redMultDraft) || 2.5))
                  onRequestRuleChange(
                    'redMultiplier',
                    val,
                    `Change Red drain multiplier to ${val}x`,
                  )
                }}
                className="rounded-xl bg-white/10 px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/20"
              >
                Apply
              </button>
            </div>
          </div>
        </div>

        {/* Pending 24-Hour Cooldown Queue */}
        {config.pendingChanges.length > 0 && (
          <div className="mt-5 rounded-2xl border border-amber-400/35 bg-amber-950/25 p-4 backdrop-blur-md">
            <h4 className="flex items-center gap-2 text-xs font-semibold text-amber-200">
              <ShieldAlert className="h-4 w-4 text-amber-400" />
              Pending Rule Loosening (24-Hour Cooldown Active)
            </h4>
            <div className="mt-3 space-y-2">
              {config.pendingChanges.map((change) => (
                <div
                  key={change.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-black/40 px-3.5 py-2.5 text-xs"
                >
                  <div>
                    <span className="font-medium text-amber-100">{change.label}</span>
                    <span className="ml-2 text-zinc-400">
                      Activates in {formatCountdownUntil(change.activatesAt)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onCancelPendingChange(change.id)}
                    className="rounded-full bg-emerald-500/20 px-3 py-1 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/30"
                  >
                    Keep Strict (Cancel)
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Dev Sandbox Simulation */}
        {!config.strictMode && (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.07] pt-4 text-xs">
            <span className="flex items-center gap-1.5 text-zinc-500">
              <Zap className="h-3.5 w-3.5" /> Sandbox testing (hidden once Strict Mode is ON):
            </span>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onSimulateDrain('red', 10)}
                className="rounded-full border border-rose-400/30 bg-rose-500/10 px-3 py-1 text-[11px] text-rose-200 hover:bg-rose-500/20"
              >
                Simulate +10m Red (-{Math.round(10 * config.tierMultipliers.red)}m)
              </button>
              <button
                type="button"
                onClick={() => onSimulateDrain('amber', 60)}
                className="rounded-full border border-amber-300/30 bg-amber-400/10 px-3 py-1 text-[11px] text-amber-200 hover:bg-amber-400/20"
              >
                Simulate +1h Amber
              </button>
              <button
                type="button"
                onClick={onResetTodayDev}
                className="rounded-full border border-white/15 bg-white/5 px-3 py-1 text-[11px] text-zinc-200 hover:bg-white/15"
              >
                Reset Today ({formatMinutesHuman(ledger.startingCreditsSec)})
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Hard OS Enforcement Rules */}
      <section className="glass-panel rounded-3xl p-5 sm:p-6">
        <h3 className="font-display flex items-center gap-2 text-2xl font-medium text-white">
          <Shield className="h-5 w-5 text-amber-300" />
          Hard OS Blocklist & Tracked Apps
        </h3>
        <p className="mt-1 text-xs text-zinc-400">
          Synced directly to the Windows browser guard / Rust watchdog (Phase 2) and Android Kotlin
          Accessibility blocker (Phase 3).
        </p>

        <form onSubmit={handleAddRule} className="mt-4 grid gap-2 sm:grid-cols-12">
          <select
            value={rulePlatform}
            onChange={(e) => setRulePlatform(e.target.value as EnforcementPlatform)}
            className="rounded-2xl border border-white/10 bg-black/50 px-3 py-2.5 text-xs text-white sm:col-span-2"
          >
            <option value="both" className="bg-[#0d0f12]">PC + Android</option>
            <option value="windows" className="bg-[#0d0f12]">Windows Only</option>
            <option value="android" className="bg-[#0d0f12]">Android Only</option>
          </select>
          <select
            value={ruleType}
            onChange={(e) => setRuleType(e.target.value as EnforcementMatchType)}
            className="rounded-2xl border border-white/10 bg-black/50 px-3 py-2.5 text-xs text-white sm:col-span-2"
          >
            <option value="domain" className="bg-[#0d0f12]">Website Domain</option>
            <option value="process" className="bg-[#0d0f12]">Windows .exe</option>
            <option value="package" className="bg-[#0d0f12]">Android Package</option>
          </select>
          <input
            type="text"
            value={ruleIdInput}
            onChange={(e) => setRuleIdInput(e.target.value)}
            placeholder="reddit.com, steam.exe, com.instagram.android"
            className="rounded-2xl border border-white/10 bg-black/50 px-3.5 py-2.5 text-xs text-white placeholder-zinc-500 sm:col-span-3"
          />
          <input
            type="text"
            value={ruleLabelInput}
            onChange={(e) => setRuleLabelInput(e.target.value)}
            placeholder="Friendly label"
            className="rounded-2xl border border-white/10 bg-black/50 px-3.5 py-2.5 text-xs text-white placeholder-zinc-500 sm:col-span-2"
          />
          <select
            value={ruleMode}
            onChange={(e) => setRuleMode(e.target.value as EnforcementMode)}
            className="rounded-2xl border border-white/10 bg-black/50 px-3 py-2.5 text-xs text-white sm:col-span-2"
          >
            <option value="block_always" className="bg-[#0d0f12]">Block Outside Hub</option>
            <option value="track_and_lock" className="bg-[#0d0f12]">Track & Lock at 0:00</option>
            <option value="whitelist_free" className="bg-[#0d0f12]">Whitelist Free (0x)</option>
          </select>
          <button
            type="submit"
            onClick={() => setRuleTier(ruleMode === 'whitelist_free' ? 'green' : 'red')}
            className="flex items-center justify-center rounded-2xl bg-white/10 px-3 py-2.5 text-xs font-medium text-white hover:bg-white/20 sm:col-span-1"
          >
            <Plus className="h-4 w-4" />
          </button>
        </form>

        <div className="mt-4 divide-y divide-white/[0.06] overflow-hidden rounded-2xl border border-white/[0.07] bg-black/40">
          {enforcementRules.map((rule) => (
            <div
              key={rule.id}
              className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs"
            >
              <div className="flex min-w-0 items-center gap-3">
                <input
                  type="checkbox"
                  checked={rule.enabled}
                  onChange={() => onToggleEnforcementRule(rule.id)}
                  className="h-4 w-4 accent-emerald-400"
                />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-zinc-100">{rule.label}</span>
                    <code className="rounded-md bg-white/[0.07] px-2 py-0.5 text-[10px] text-zinc-300">
                      {rule.identifier}
                    </code>
                  </div>
                  <div className="mt-0.5 text-[11px] text-zinc-500">
                    {rule.platform.toUpperCase()} · {rule.matchType} ·{' '}
                    {rule.mode.replaceAll('_', ' ')}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onDeleteEnforcementRule(rule.id)}
                className="rounded-full p-1.5 text-zinc-500 hover:text-rose-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* Supabase Realtime PC <-> Android Sync */}
      <section className="glass-panel rounded-3xl p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display flex items-center gap-2 text-2xl font-medium text-white">
              <Cloud className="h-5 w-5 text-emerald-400" />
              Cross-Device Realtime Sync
            </h3>
            <p className="mt-1 text-xs text-zinc-400">
              Run <code className="text-zinc-200">supabase/schema.sql</code> in your free Supabase
              project (\$0/mo) to create all <code className="text-zinc-200">entertainment_*</code>{' '}
              tables and <code className="text-zinc-200">os_app_summaries</code> with strict RLS,
              then configure env vars or enter keys below.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {supabaseConfigured && !userEmail && (
              <button
                type="button"
                onClick={onGoogleSignIn}
                className="flex items-center gap-1.5 rounded-full bg-amber-400/20 px-3.5 py-1.5 text-xs font-semibold text-amber-100 ring-1 ring-amber-300/35 hover:bg-amber-400/30"
              >
                <LogIn className="h-3.5 w-3.5" /> Sign in with Google
              </button>
            )}
            {userEmail && (
              <button
                type="button"
                onClick={onSignOut}
                className="flex items-center gap-1.5 rounded-full border border-emerald-400/35 bg-emerald-500/15 px-3.5 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-500/25"
              >
                <LogOut className="h-3.5 w-3.5" /> Sign out ({userEmail})
              </button>
            )}
            <span
              className={`rounded-full px-3.5 py-1 text-xs font-medium ${
                syncStatus === 'connected'
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : syncStatus === 'error'
                    ? 'bg-rose-500/15 text-rose-300'
                    : 'bg-white/[0.07] text-zinc-300'
              }`}
            >
              {syncMessage}
            </span>
          </div>
        </div>

        {/* Email + Password Auth (works natively inside Android APK — avoids bad_oauth_state!) */}
        {supabaseConfigured && !userEmail && (onEmailSignIn || onEmailSignUp) && (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (!emailInput.trim() || passwordInput.length < 6) {
                setAuthError('Enter a valid email and password (at least 6 characters).')
                return
              }
              setAuthBusy(true)
              setAuthError(null)
              setAuthMessage(null)
              void (async () => {
                try {
                  if (authMode === 'signin' && onEmailSignIn) {
                    const err = await onEmailSignIn(emailInput, passwordInput)
                    if (err) setAuthError(err)
                  } else if (authMode === 'signup' && onEmailSignUp) {
                    const res = await onEmailSignUp(emailInput, passwordInput)
                    if (res.error) setAuthError(res.error)
                    if (res.message) setAuthMessage(res.message)
                  }
                } finally {
                  setAuthBusy(false)
                }
              })()
            }}
            className="mt-4 rounded-2xl border border-emerald-400/20 bg-black/45 p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-emerald-200">
                  Email &amp; Password Sign-In (Best for Android APK)
                </p>
                <p className="text-[11px] text-zinc-400">
                  Syncs books, channels, news feeds &amp; daily timer over the internet even when your PC is off.
                </p>
              </div>
              <div className="flex rounded-full border border-white/10 bg-black/50 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('signin')
                    setAuthError(null)
                    setAuthMessage(null)
                  }}
                  className={`rounded-full px-3 py-1 font-semibold transition ${
                    authMode === 'signin' ? 'bg-emerald-400/25 text-emerald-100' : 'text-zinc-400'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('signup')
                    setAuthError(null)
                    setAuthMessage(null)
                  }}
                  className={`rounded-full px-3 py-1 font-semibold transition ${
                    authMode === 'signup' ? 'bg-emerald-400/25 text-emerald-100' : 'text-zinc-400'
                  }`}
                >
                  Create Account
                </button>
              </div>
            </div>

            <div className="mt-3 grid gap-2.5 sm:grid-cols-12">
              <input
                type="email"
                required
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="you@example.com"
                className="rounded-2xl border border-white/10 bg-black/55 px-3.5 py-2.5 text-xs text-white placeholder-zinc-500 sm:col-span-5"
              />
              <input
                type="password"
                required
                minLength={6}
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                placeholder="Password (min 6 chars)"
                className="rounded-2xl border border-white/10 bg-black/55 px-3.5 py-2.5 text-xs text-white placeholder-zinc-500 sm:col-span-4"
              />
              <button
                type="submit"
                disabled={authBusy}
                className="rounded-2xl bg-emerald-400 px-4 py-2.5 text-xs font-semibold text-black hover:bg-emerald-300 disabled:opacity-60 sm:col-span-3"
              >
                {authBusy
                  ? 'Working...'
                  : authMode === 'signin'
                    ? 'Sign In'
                    : 'Create Account'}
              </button>
            </div>

            {authError && (
              <p className="mt-2.5 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-1.5 text-[11px] text-rose-200">
                {authError}
              </p>
            )}
            {authMessage && (
              <p className="mt-2.5 rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-1.5 text-[11px] text-emerald-200">
                {authMessage}
              </p>
            )}
          </form>
        )}

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <input
            type="text"
            value={syncDraft.supabaseUrl}
            onChange={(e) => setSyncDraft({ ...syncDraft, supabaseUrl: e.target.value })}
            placeholder="Supabase Project URL (https://xxx.supabase.co)"
            className="rounded-2xl border border-white/10 bg-black/50 px-3.5 py-2.5 text-xs text-white placeholder-zinc-500"
          />
          <input
            type="password"
            value={syncDraft.supabaseAnonKey}
            onChange={(e) => setSyncDraft({ ...syncDraft, supabaseAnonKey: e.target.value })}
            placeholder="Supabase Anon Public Key"
            className="rounded-2xl border border-white/10 bg-black/50 px-3.5 py-2.5 text-xs text-white placeholder-zinc-500"
          />
          <input
            type="text"
            value={syncDraft.ownerKey}
            onChange={(e) => setSyncDraft({ ...syncDraft, ownerKey: e.target.value })}
            placeholder="Personal Sync Key (same on PC & Phone)"
            className="rounded-2xl border border-white/10 bg-black/50 px-3.5 py-2.5 text-xs text-white placeholder-zinc-500"
          />
          <div className="flex gap-2">
            <input
              type="text"
              value={syncDraft.deviceName}
              onChange={(e) => setSyncDraft({ ...syncDraft, deviceName: e.target.value })}
              placeholder="Device Name (e.g. My Windows PC)"
              className="w-full rounded-2xl border border-white/10 bg-black/50 px-3.5 py-2.5 text-xs text-white placeholder-zinc-500"
            />
            <button
              type="button"
              onClick={() => onSaveSyncSettings(syncDraft)}
              className="shrink-0 rounded-2xl bg-emerald-400/20 px-5 py-2.5 text-xs font-semibold text-emerald-100 ring-1 ring-emerald-300/35 hover:bg-emerald-400/30"
            >
              Connect
            </button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          {devices.map((dev) => (
            <div
              key={dev.id}
              className="glass-card flex items-center gap-2 rounded-full px-4 py-2 text-xs text-zinc-200"
            >
              {dev.platform === 'android' ? (
                <Smartphone className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Laptop className="h-3.5 w-3.5 text-amber-300" />
              )}
              <span className="font-medium">{dev.name}</span>
              <span className="text-[11px] text-zinc-500">({dev.platform})</span>
            </div>
          ))}
        </div>
      </section>

      {/* Live PC <-> Phone Wi-Fi Sync */}
      <section className="glass-panel rounded-3xl p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-display text-2xl font-medium text-white">
                PC ↔ Phone Live Sync (Same Wi-Fi)
              </h3>
              <span
                className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${
                  pcSyncStatus === 'synced'
                    ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                    : pcSyncStatus === 'syncing'
                      ? 'border-amber-300/35 bg-amber-400/15 text-amber-100'
                      : 'border-white/10 bg-black/40 text-zinc-400'
                }`}
              >
                {onAndroidApk
                  ? pcSyncStatus === 'synced'
                    ? 'Synced with PC'
                    : pcSyncStatus === 'syncing'
                      ? 'Syncing...'
                      : 'PC Offline'
                  : 'Broadcasting on Wi-Fi'}
              </span>
            </div>
            <p className="mt-1 max-w-2xl text-xs text-zinc-400">
              {onAndroidApk
                ? 'Automatically mirrors your PC books, covers, YouTube channels, news feeds, and daily budget timer over your local Wi-Fi.'
                : `Keep Sanctuary open on your PC — your Android APK syncs automatically to ${pcSyncUrl}.`}
            </p>
          </div>
          {onAndroidApk && onSyncWithPcNow && (
            <button
              type="button"
              onClick={onSyncWithPcNow}
              className="shrink-0 rounded-full bg-emerald-400 px-4 py-2 text-xs font-semibold text-black hover:bg-emerald-300"
            >
              Sync With PC Now
            </button>
          )}
        </div>
        {onAndroidApk ? (
          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              value={pcUrlDraft}
              onChange={(e) => setPcUrlDraft(e.target.value)}
              placeholder="http://192.168.100.100:5173"
              className="flex-1 rounded-2xl border border-white/10 bg-black/50 px-3.5 py-2.5 text-xs text-white placeholder-zinc-500"
            />
            <button
              type="button"
              onClick={() => onSavePcSyncUrl?.(pcUrlDraft)}
              className="shrink-0 rounded-2xl bg-emerald-400/20 px-5 py-2.5 text-xs font-semibold text-emerald-100 ring-1 ring-emerald-300/35 hover:bg-emerald-400/30"
            >
              Save &amp; Sync
            </button>
          </div>
        ) : (
          <div className="mt-3 rounded-2xl border border-emerald-400/20 bg-black/45 px-4 py-2.5 font-mono-num text-xs text-emerald-200">
            PC Sync Address: {pcSyncUrl}
          </div>
        )}
      </section>

      {/* PC Entertainment Guard (This PC Only — Non-Shared, 100% Reversible) */}
      <section className="glass-panel rounded-3xl p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-display flex items-center gap-2 text-2xl font-medium text-white">
                <Laptop className="h-5 w-5 text-amber-300" />
                PC Entertainment Guard
              </h3>
              <span className="rounded-full border border-white/10 bg-black/45 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-300">
                This PC Only · Not Shared
              </span>
              <span
                className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${
                  onDesktopTauri && pcGuard.enabled
                    ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                    : 'border-white/10 bg-black/40 text-zinc-400'
                }`}
              >
                {onDesktopTauri
                  ? pcGuard.enabled
                    ? 'Active & Guarding This PC'
                    : 'Paused — Normal PC Mode'
                  : 'Windows Desktop Feature'}
              </span>
            </div>
            <p className="mt-1 max-w-2xl text-xs text-zinc-400">
              Pauses selected games, entertainment apps, or app stores while Sanctuary Desktop is running. Stored strictly on this PC — never synced to your phone or Supabase.
            </p>
          </div>
          {onDesktopTauri && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void persistPcGuard({ enabled: !pcGuard.enabled })}
                className={`rounded-full px-4 py-2 text-xs font-semibold transition ${
                  pcGuard.enabled
                    ? 'border border-amber-300/40 bg-amber-400/20 text-amber-100 hover:bg-amber-400/30'
                    : 'bg-white/10 text-white hover:bg-white/20'
                }`}
              >
                {pcGuard.enabled ? 'Pause Guard' : 'Turn Guard ON'}
              </button>
              <button
                type="button"
                onClick={() => void handleRestorePcNormal()}
                className="rounded-full bg-emerald-400 px-4 py-2 text-xs font-bold text-black hover:bg-emerald-300"
              >
                Restore PC to Normal
              </button>
            </div>
          )}
        </div>

        <div className="mt-3 rounded-2xl border border-emerald-400/20 bg-emerald-500/[0.06] px-4 py-2.5 text-[11px] leading-relaxed text-emerald-100/90">
          <strong>100% Reversible &amp; System-Safe:</strong> Runs purely in memory inside Sanctuary Desktop. Never edits Windows Registry, Explorer, or system files — closing Sanctuary or clicking <strong>Restore PC to Normal</strong> instantly returns your PC to its original state. Emergency backup: double-click <code className="text-emerald-200">RESTORE_NORMAL_PC.bat</code> in the project folder.
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          {PC_GUARD_PRESETS.map((preset) => {
            const active = preset.exes.every((exe) => pcGuard.blockedProcesses.includes(exe))
            return (
              <button
                key={preset.label}
                type="button"
                disabled={!onDesktopTauri}
                onClick={() => togglePcPreset(preset.exes)}
                className={`flex items-center gap-2 rounded-full border px-4 py-2 text-xs font-medium transition disabled:opacity-60 ${
                  active
                    ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-100'
                    : 'border-white/10 bg-black/40 text-zinc-400 hover:text-white'
                }`}
              >
                <Shield className="h-3.5 w-3.5" />
                {preset.label}: <strong>{active ? 'Guarded' : 'Allowed'}</strong>
              </button>
            )
          })}
        </div>

        {onDesktopTauri && (
          <div className="mt-4 space-y-2.5">
            <form onSubmit={handleAddCustomExe} className="flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                value={customExeInput}
                onChange={(e) => setCustomExeInput(e.target.value)}
                placeholder="Add custom game/app .exe (e.g. minecraftlauncher.exe)"
                className="flex-1 rounded-2xl border border-white/10 bg-black/50 px-3.5 py-2 text-xs text-white placeholder-zinc-500"
              />
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1.5 rounded-2xl bg-white/10 px-4 py-2 text-xs font-semibold text-white hover:bg-white/20"
              >
                <Plus className="h-3.5 w-3.5" /> Add .exe
              </button>
            </form>
            {pcGuard.lastBlocked && (
              <p className="text-[11px] text-amber-200/90">
                Last intercepted on this PC: <code>{pcGuard.lastBlocked}</code> ({pcGuard.totalBlocks} total)
              </p>
            )}
          </div>
        )}
      </section>

      {/* Phone Entertainment Guard (This Phone Only — Non-Shared, 100% Reversible) */}
      <section className="glass-panel rounded-3xl p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-display flex items-center gap-2 text-2xl font-medium text-white">
                <Smartphone className="h-5 w-5 text-emerald-400" />
                Phone Entertainment Guard
              </h3>
              <span className="rounded-full border border-white/10 bg-black/45 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-300">
                This Phone Only · Not Shared
              </span>
              <span
                className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${
                  onAndroidApk && gatekeeper.serviceActive && gatekeeper.enabled
                    ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                    : onAndroidApk
                      ? 'border-amber-300/35 bg-amber-400/15 text-amber-100'
                      : 'border-white/10 bg-black/40 text-zinc-400'
                }`}
              >
                {onAndroidApk
                  ? gatekeeper.serviceActive && gatekeeper.enabled
                    ? 'Active & Guarding Phone'
                    : !gatekeeper.serviceActive
                      ? 'Enable Accessibility'
                      : 'Paused — Normal Phone Mode'
                  : 'Android APK Feature'}
              </span>
            </div>
            <p className="mt-1 max-w-2xl text-xs text-zinc-400">
              Anytime you tap blocked entertainment apps (or Play Store / APK Installer when enabled), Sanctuary redirects straight into the Hub. Stored strictly on this phone — never synced to your PC.
            </p>
          </div>
          {onAndroidApk && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleTogglePhoneGuard()}
                className={`rounded-full px-4 py-2 text-xs font-semibold transition ${
                  gatekeeper.enabled
                    ? 'border border-amber-300/40 bg-amber-400/20 text-amber-100 hover:bg-amber-400/30'
                    : 'bg-white/10 text-white hover:bg-white/20'
                }`}
              >
                {gatekeeper.enabled ? 'Pause Guard' : 'Turn Guard ON'}
              </button>
              <button
                type="button"
                onClick={() => void openAndroidAccessibilitySettings()}
                className="rounded-full border border-white/15 bg-black/45 px-4 py-2 text-xs font-semibold text-white hover:bg-white/10"
              >
                {gatekeeper.serviceActive ? 'Accessibility' : 'Enable Accessibility'}
              </button>
              <button
                type="button"
                onClick={() => void handleRestorePhoneNormal()}
                className="rounded-full bg-emerald-400 px-4 py-2 text-xs font-bold text-black hover:bg-emerald-300"
              >
                Restore Phone to Normal
              </button>
            </div>
          )}
        </div>

        <div className="mt-3 rounded-2xl border border-emerald-400/20 bg-emerald-500/[0.06] px-4 py-2.5 text-[11px] leading-relaxed text-emerald-100/90">
          <strong>100% Reversible &amp; System-Safe:</strong> Never reads screen content or messages, and never locks Android Settings, Calls, Messages, or your Home screen. Tap <strong>Restore Phone to Normal</strong> anytime (or toggle off Sanctuary in Android Settings → Accessibility) to return your phone to 100% normal immediately.
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          {PHONE_GUARD_PRESETS.map((preset) => {
            const active = preset.pkgs.every((p) => gatekeeper.blockedPackages.includes(p))
            const togglesDl = 'togglesDownloads' in preset && preset.togglesDownloads
            return (
              <button
                key={preset.label}
                type="button"
                disabled={!onAndroidApk}
                onClick={() => void toggleGatekeeperPkg([...preset.pkgs], togglesDl)}
                className={`flex items-center gap-2 rounded-full border px-4 py-2 text-xs font-medium transition disabled:opacity-60 ${
                  active
                    ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-100'
                    : 'border-white/10 bg-black/40 text-zinc-400 hover:text-white'
                }`}
              >
                <Shield className="h-3.5 w-3.5" />
                {preset.label}: <strong>{active ? 'Blocked / Redirect' : 'Allowed'}</strong>
              </button>
            )
          })}
        </div>
      </section>

      {/* Mobile AI Key (Optional for Hosted Phone PWA) */}
      <section className="glass-panel rounded-3xl p-6">
        <h3 className="font-display text-2xl font-medium text-white">
          Mobile AI Key <span className="text-sm font-normal text-zinc-400">(Optional)</span>
        </h3>
        <p className="mt-1 text-xs text-zinc-400">
          When opening the hosted phone app away from your PC, paste a Gemini API key here to enable in-app AI book art, spoiler-safe quizzes, and story arc discovery. Stored <strong>only</strong> inside this device&apos;s browser storage — never uploaded.
        </p>
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <input
            type="password"
            value={mobileGeminiKey}
            onChange={(e) => {
              setMobileGeminiKey(e.target.value)
              setMobileKeySaved(false)
            }}
            placeholder="AIza... (Gemini API Key)"
            className="flex-1 rounded-2xl border border-white/10 bg-black/50 px-3.5 py-2.5 text-xs text-white placeholder-zinc-500"
          />
          <button
            type="button"
            onClick={() => {
              saveMobileGeminiKey(mobileGeminiKey)
              setMobileKeySaved(true)
            }}
            className="shrink-0 rounded-2xl bg-emerald-400/20 px-5 py-2.5 text-xs font-semibold text-emerald-100 ring-1 ring-emerald-300/35 hover:bg-emerald-400/30"
          >
            {mobileKeySaved ? 'Saved Locally' : mobileGeminiKey.trim() ? 'Save Key' : 'Clear Key'}
          </button>
        </div>
      </section>
    </div>
  )
}
