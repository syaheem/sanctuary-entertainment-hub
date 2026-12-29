import { invoke } from '@tauri-apps/api/core'

export interface EmbedRect {
  x: number
  y: number
  width: number
  height: number
}

export function isTauriDesktop(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

export async function mountNativeEmbeddedSite(
  url: string,
  rect: EmbedRect,
  options?: { allowAnyHttps?: boolean },
): Promise<void> {
  if (!isTauriDesktop()) return
  await invoke('mount_embedded_site', {
    url,
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
    allowAnyHttps: Boolean(options?.allowAnyHttps),
  })
}

export async function resizeNativeEmbeddedSite(rect: EmbedRect): Promise<void> {
  if (!isTauriDesktop()) return
  await invoke('resize_embedded_site', {
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
  })
}

export async function unmountNativeEmbeddedSite(): Promise<void> {
  if (!isTauriDesktop()) return
  await invoke('unmount_embedded_site')
}

export async function getNativeEmbeddedSiteUrl(): Promise<string | null> {
  if (!isTauriDesktop()) return null
  try {
    return await invoke<string | null>('get_embedded_site_url')
  } catch {
    return null
  }
}
