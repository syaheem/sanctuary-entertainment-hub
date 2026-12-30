import { Capacitor, registerPlugin } from '@capacitor/core'
import { invoke } from '@tauri-apps/api/core'

export interface EmbedRect {
  x: number
  y: number
  width: number
  height: number
}

export interface NativeYouTubeMeta {
  videoId: string
  title: string
  author: string
  category: string
  lengthSeconds: number
  description: string
  tags?: string[]
}

export interface AndroidGatekeeperStatus {
  serviceActive: boolean
  enabled: boolean
  vaultLocked: boolean
  blockDownloads?: boolean
  blockedPackages: string[]
}

export interface PcGuardStatus {
  enabled: boolean
  blockedProcesses: string[]
  lastBlocked: string | null
  lastBlockedAt: number | null
  totalBlocks: number
}

interface SanctuaryEmbedPluginInterface {
  mountSite(options: {
    url: string
    x: number
    y: number
    width: number
    height: number
    allowAnyHttps?: boolean
    keepCurrentUrl?: boolean
  }): Promise<void>
  resizeSite(options: { x: number; y: number; width: number; height: number }): Promise<void>
  hideSite(): Promise<void>
  unmountSite(): Promise<void>
  getSiteUrl(): Promise<{ url: string | null; title?: string }>
  fetchYouTubeInfo(options: { videoId: string }): Promise<NativeYouTubeMeta>
  httpFetchText(options: { url: string }): Promise<{ status: number; text: string }>
  lanSyncRequest(options: {
    url: string
    method?: 'GET' | 'POST'
    body?: string
  }): Promise<{ ok: boolean; status: number; text: string }>
  getGatekeeperStatus(): Promise<AndroidGatekeeperStatus>
  setGatekeeperConfig(options: {
    enabled?: boolean
    blockedPackages?: string[]
    vaultLocked?: boolean
    blockDownloads?: boolean
  }): Promise<AndroidGatekeeperStatus>
  restoreNormalMode(): Promise<AndroidGatekeeperStatus>
  openAccessibilitySettings(): Promise<void>
}

const SanctuaryEmbed = registerPlugin<SanctuaryEmbedPluginInterface>('SanctuaryEmbed')

export function isTauriDesktop(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

export function isCapacitorAndroid(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'
  } catch {
    return false
  }
}

export function isNativeEmbedSupported(): boolean {
  return isTauriDesktop() || isCapacitorAndroid()
}

function normalizeUrlForMobile(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl)
    const host = parsed.hostname.toLowerCase()
    if (host === 'www.youtube.com' || host === 'youtube.com') {
      parsed.hostname = 'm.youtube.com'
      return parsed.toString()
    }
    // Keep www.tiktok.com intact — Android plugin uses desktop UA so TikTok serves the live playable web feed
  } catch {
    // keep raw
  }
  return rawUrl
}

export async function mountNativeEmbeddedSite(
  url: string,
  rect: EmbedRect,
  options?: { allowAnyHttps?: boolean; keepCurrentUrl?: boolean },
): Promise<void> {
  if (isTauriDesktop()) {
    await invoke('mount_embedded_site', {
      url,
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      allowAnyHttps: Boolean(options?.allowAnyHttps),
      keepCurrentUrl: Boolean(options?.keepCurrentUrl),
    })
    return
  }
  if (isCapacitorAndroid()) {
    await SanctuaryEmbed.mountSite({
      url: normalizeUrlForMobile(url),
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      allowAnyHttps: Boolean(options?.allowAnyHttps),
      keepCurrentUrl: Boolean(options?.keepCurrentUrl),
    })
  }
}

export async function resizeNativeEmbeddedSite(rect: EmbedRect): Promise<void> {
  if (isTauriDesktop()) {
    await invoke('resize_embedded_site', {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
    })
    return
  }
  if (isCapacitorAndroid()) {
    await SanctuaryEmbed.resizeSite({
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
    })
  }
}

export async function hideNativeEmbeddedSite(): Promise<void> {
  if (isTauriDesktop()) {
    await invoke('hide_embedded_site')
    return
  }
  if (isCapacitorAndroid()) {
    await SanctuaryEmbed.hideSite()
  }
}

export async function unmountNativeEmbeddedSite(): Promise<void> {
  if (isTauriDesktop()) {
    await invoke('unmount_embedded_site')
    return
  }
  if (isCapacitorAndroid()) {
    await SanctuaryEmbed.unmountSite()
  }
}

export async function getNativeEmbeddedSiteUrl(): Promise<string | null> {
  if (isTauriDesktop()) {
    try {
      return await invoke<string | null>('get_embedded_site_url')
    } catch {
      return null
    }
  }
  if (isCapacitorAndroid()) {
    try {
      const res = await SanctuaryEmbed.getSiteUrl()
      return res?.url ?? null
    } catch {
      return null
    }
  }
  return null
}

export async function fetchNativeYouTubeInfo(videoId: string): Promise<NativeYouTubeMeta> {
  return SanctuaryEmbed.fetchYouTubeInfo({ videoId })
}

export async function nativeFetchText(url: string): Promise<string> {
  const res = await SanctuaryEmbed.httpFetchText({ url })
  return res.text
}

export async function nativeLanSyncRequest(options: {
  url: string
  method: 'GET' | 'POST'
  body?: string
}): Promise<{ ok: boolean; status: number; text: string }> {
  return SanctuaryEmbed.lanSyncRequest(options)
}

export async function getAndroidGatekeeperStatus(): Promise<AndroidGatekeeperStatus | null> {
  if (!isCapacitorAndroid()) return null
  try {
    return await SanctuaryEmbed.getGatekeeperStatus()
  } catch {
    return null
  }
}

export async function setAndroidGatekeeperConfig(patch: {
  enabled?: boolean
  blockedPackages?: string[]
  vaultLocked?: boolean
  blockDownloads?: boolean
}): Promise<AndroidGatekeeperStatus | null> {
  if (!isCapacitorAndroid()) return null
  try {
    return await SanctuaryEmbed.setGatekeeperConfig(patch)
  } catch {
    return null
  }
}

export async function restoreAndroidNormalMode(): Promise<AndroidGatekeeperStatus | null> {
  if (!isCapacitorAndroid()) return null
  try {
    return await SanctuaryEmbed.restoreNormalMode()
  } catch {
    return null
  }
}

export async function openAndroidAccessibilitySettings(): Promise<void> {
  if (!isCapacitorAndroid()) return
  await SanctuaryEmbed.openAccessibilitySettings()
}

export async function getPcGuardStatus(): Promise<PcGuardStatus | null> {
  if (!isTauriDesktop()) return null
  try {
    return await invoke<PcGuardStatus>('get_pc_guard_status')
  } catch {
    return null
  }
}

export async function setPcGuardConfig(patch: {
  enabled?: boolean
  blockedProcesses?: string[]
}): Promise<PcGuardStatus | null> {
  if (!isTauriDesktop()) return null
  try {
    return await invoke<PcGuardStatus>('set_pc_guard_config', {
      enabled: patch.enabled,
      blockedProcesses: patch.blockedProcesses,
    })
  } catch {
    return null
  }
}

export async function restorePcNormalMode(): Promise<PcGuardStatus | null> {
  if (!isTauriDesktop()) return null
  try {
    return await invoke<PcGuardStatus>('restore_pc_normal')
  } catch {
    return null
  }
}
