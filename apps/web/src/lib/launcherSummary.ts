import type { SupabaseClient } from '@supabase/supabase-js'
import type { ActiveSession, BudgetConfig, DailyLedger } from '../types'
import { formatClock, formatMinutesHuman, getActiveTaperInfo } from './budgetEngine'

export const LAUNCHER_SUMMARY_STORAGE_KEY = 'sanctuary_summary_entertainment'

export interface LauncherSummary {
  app_id: 'entertainment'
  headline: string
  metric_label: string
  metric_value: string
  badge_text: string
  updated_at: string
}

export interface SyncLauncherSummaryArgs {
  config: BudgetConfig
  ledger: DailyLedger
  activeSession: ActiveSession | null
  supabaseClient?: SupabaseClient | null
  userId?: string | null
}

export function buildLauncherSummary(
  config: BudgetConfig,
  ledger: DailyLedger,
  activeSession: ActiveSession | null,
): LauncherSummary {
  const taper = getActiveTaperInfo(config)

  let headline = `Sanctuary · ${taper.phase.label}`
  if (activeSession) {
    const verb = activeSession.sourceType === 'book' ? 'Reading' : 'Playing'
    headline = `${verb}: ${activeSession.itemTitle}`
  } else if (ledger.isLocked) {
    headline = 'Vault Locked · Books Open'
  }

  let badgeText = `Day ${taper.dayNumber} · ${formatMinutesHuman(ledger.startingCreditsSec)}/d`
  if (ledger.isLocked) {
    badgeText = 'Locked'
  } else if (activeSession && !activeSession.paused) {
    badgeText = 'In Session'
  }

  return {
    app_id: 'entertainment',
    headline,
    metric_label: 'Daily Budget Left',
    metric_value: formatClock(ledger.remainingCreditsSec),
    badge_text: badgeText,
    updated_at: new Date().toISOString(),
  }
}

/**
 * Live Launcher Summary Hook for Sanctuary OS (5th Launcher app).
 * Mirrors the summary to `localStorage['sanctuary_summary_entertainment']`
 * and upserts 1 row into `os_app_summaries` when authenticated with Supabase.
 */
export async function syncLauncherSummary(
  args: SyncLauncherSummaryArgs,
): Promise<LauncherSummary> {
  const summary = buildLauncherSummary(args.config, args.ledger, args.activeSession)

  try {
    localStorage.setItem(LAUNCHER_SUMMARY_STORAGE_KEY, JSON.stringify(summary))
  } catch {
    // Ignore storage quota errors gracefully
  }

  if (args.supabaseClient && args.userId) {
    try {
      await args.supabaseClient.from('os_app_summaries').upsert(
        {
          user_id: args.userId,
          ...summary,
        },
        { onConflict: 'user_id,app_id' },
      )
    } catch {
      // Offline / table-not-migrated fallback: local mirror remains valid
    }
  }

  return summary
}
