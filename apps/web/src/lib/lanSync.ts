import type { HubState, MediaItem } from '../types'
import { isCapacitorAndroid, nativeLanSyncRequest } from './nativeEmbed'
import {
  getBookArtRecord,
  listBookArtMeta,
  saveBookArtFromBlob,
  type BookArtKind,
  type BookArtMeta,
} from './bookArtStore'

const PC_SYNC_URL_KEY = 'sanctuary_pc_sync_url_v1'
const DEFAULT_PC_SYNC_URL = 'http://192.168.100.100:5173'

export function getPcSyncUrl(): string {
  try {
    const saved = localStorage.getItem(PC_SYNC_URL_KEY)
    if (saved && saved.trim()) return saved.trim().replace(/\/+$/, '')
  } catch {
    // ignore
  }
  return DEFAULT_PC_SYNC_URL
}

export function setPcSyncUrl(url: string): string {
  const cleaned = (url || DEFAULT_PC_SYNC_URL).trim().replace(/\/+$/, '')
  const normalized = /^https?:\/\//i.test(cleaned) ? cleaned : `http://${cleaned}`
  try {
    localStorage.setItem(PC_SYNC_URL_KEY, normalized)
  } catch {
    // ignore
  }
  return normalized
}

export function mergeHubStates(local: HubState, remote: HubState): HubState {
  // 1. Config: pick newer updatedAt
  const config =
    (remote.config?.updatedAt || '') > (local.config?.updatedAt || '')
      ? remote.config
      : local.config

  // 2. Ledger: pick newer day, or for same day take higher usage so neither device cheats the timer
  let ledger = local.ledger
  if (remote.ledger) {
    if (remote.ledger.ledgerDate > local.ledger.ledgerDate) {
      ledger = remote.ledger
    } else if (remote.ledger.ledgerDate === local.ledger.ledgerDate) {
      const redRawSec = Math.max(local.ledger.redRawSec, remote.ledger.redRawSec)
      const amberRawSec = Math.max(local.ledger.amberRawSec, remote.ledger.amberRawSec)
      const greenRawSec = Math.max(local.ledger.greenRawSec, remote.ledger.greenRawSec)
      const weightedSpentSec = Math.max(local.ledger.weightedSpentSec, remote.ledger.weightedSpentSec)
      const startingCreditsSec = Math.max(
        local.ledger.startingCreditsSec,
        remote.ledger.startingCreditsSec,
      )
      const remainingCreditsSec = Math.max(0, startingCreditsSec - weightedSpentSec)
      ledger = {
        ...local.ledger,
        startingCreditsSec,
        redRawSec,
        amberRawSec,
        greenRawSec,
        weightedSpentSec,
        remainingCreditsSec,
        isLocked: remainingCreditsSec <= 0 || local.ledger.isLocked || remote.ledger.isLocked,
        updatedAt:
          (remote.ledger.updatedAt || '') > (local.ledger.updatedAt || '')
            ? remote.ledger.updatedAt
            : local.ledger.updatedAt,
      }
    }
  }

  // 3. Media items (Books + covers, channels, bookmarks, news feeds, watchlist):
  // Merge by id keeping newest updatedAt; drop untouched seed-book-1 sample if absent on newer remote
  const mergedMap = new Map<string, MediaItem>()
  for (const item of local.mediaItems ?? []) {
    mergedMap.set(item.id, item)
  }
  for (const item of remote.mediaItems ?? []) {
    const prev = mergedMap.get(item.id)
    if (!prev || (item.updatedAt || '') >= (prev.updatedAt || '')) {
      mergedMap.set(item.id, item)
    }
  }
  const mediaItems = [...mergedMap.values()].filter(
    (m) => !(m.id === 'seed-book-1' && m.progressCurrent === 42 && m.subtitle.includes('(Sample')),
  )

  // 4. Enforcement rules & devices
  const ruleMap = new Map((local.enforcementRules ?? []).map((r) => [r.id, r]))
  for (const r of remote.enforcementRules ?? []) {
    if (!ruleMap.has(r.id)) ruleMap.set(r.id, r)
  }
  const devMap = new Map((local.devices ?? []).map((d) => [d.id, d]))
  for (const d of remote.devices ?? []) {
    const prev = devMap.get(d.id)
    if (!prev || (d.lastHeartbeatAt || '') >= (prev.lastHeartbeatAt || '')) {
      devMap.set(d.id, d)
    }
  }

  return {
    config,
    ledger,
    ledgerHistory: local.ledgerHistory?.length >= (remote.ledgerHistory?.length ?? 0)
      ? local.ledgerHistory
      : remote.ledgerHistory,
    mediaItems,
    enforcementRules: [...ruleMap.values()],
    devices: [...devMap.values()],
  }
}

export async function pullStateFromPc(
  pcUrl: string,
): Promise<{ state: HubState | null; updatedAt: string | null }> {
  const endpoint = `${pcUrl.replace(/\/+$/, '')}/api/hub-state`
  if (isCapacitorAndroid()) {
    const res = await nativeLanSyncRequest({ url: endpoint, method: 'GET' })
    if (!res.ok) throw new Error(`PC HTTP ${res.status}`)
    const data = JSON.parse(res.text || '{}') as { state?: HubState | null; updatedAt?: string | null }
    return { state: data.state ?? null, updatedAt: data.updatedAt ?? null }
  }
  const res = await fetch(endpoint)
  if (!res.ok) throw new Error(`PC HTTP ${res.status}`)
  const data = (await res.json()) as { state?: HubState | null; updatedAt?: string | null }
  return { state: data.state ?? null, updatedAt: data.updatedAt ?? null }
}

export async function pushStateToPc(pcUrl: string, state: HubState): Promise<void> {
  const endpoint = `${pcUrl.replace(/\/+$/, '')}/api/hub-state`
  const payload = JSON.stringify({ state, updatedAt: new Date().toISOString() })
  if (isCapacitorAndroid()) {
    const res = await nativeLanSyncRequest({ url: endpoint, method: 'POST', body: payload })
    if (!res.ok) throw new Error(`PC push HTTP ${res.status}`)
    return
  }
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: payload,
  })
  if (!res.ok) throw new Error(`PC push HTTP ${res.status}`)
}

export async function fetchPcLanInfo(): Promise<{ ip: string; lanUrl: string } | null> {
  try {
    const res = await fetch('/api/lan-info')
    if (!res.ok) return null
    return (await res.json()) as { ip: string; lanUrl: string }
  } catch {
    return null
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result || '')
      const idx = result.indexOf(',')
      resolve(idx >= 0 ? result.slice(idx + 1) : result)
    }
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read blob'))
    reader.readAsDataURL(blob)
  })
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new Blob([bytes], { type: mimeType })
}

let artSyncInFlight = false

export async function syncBookArtsWithPc(pcUrl: string): Promise<number> {
  if (artSyncInFlight) return 0
  artSyncInFlight = true
  let changed = 0
  try {
    const base = isCapacitorAndroid() ? pcUrl.replace(/\/+$/, '') : ''
    const manifestUrl = `${base}/api/book-arts`

    let remoteArts: BookArtMeta[] = []
    if (isCapacitorAndroid()) {
      const res = await nativeLanSyncRequest({ url: manifestUrl, method: 'GET' })
      if (!res.ok) return 0
      const parsed = JSON.parse(res.text || '{}') as { arts?: BookArtMeta[] }
      remoteArts = Array.isArray(parsed.arts) ? parsed.arts : []
    } else {
      const res = await fetch(manifestUrl)
      if (!res.ok) return 0
      const parsed = (await res.json()) as { arts?: BookArtMeta[] }
      remoteArts = Array.isArray(parsed.arts) ? parsed.arts : []
    }

    const localArts = await listBookArtMeta()
    const localMap = new Map(localArts.map((a) => [a.bookId, a]))
    const remoteMap = new Map(remoteArts.map((a) => [a.bookId, a]))

    // 1. Download missing or newer arts from PC -> local IndexedDB
    for (const rArt of remoteArts) {
      const lArt = localMap.get(rArt.bookId)
      if (!lArt || (rArt.updatedAt || '') > (lArt.updatedAt || '')) {
        const dlUrl = `${base}/api/book-arts/${encodeURIComponent(rArt.bookId)}?format=json`
        let payload: {
          base64?: string
          kind?: BookArtKind
          fileName?: string
          mimeType?: string
          updatedAt?: string
        } | null = null
        if (isCapacitorAndroid()) {
          const dlRes = await nativeLanSyncRequest({ url: dlUrl, method: 'GET' })
          if (dlRes.ok) payload = JSON.parse(dlRes.text || '{}')
        } else {
          const dlRes = await fetch(dlUrl)
          if (dlRes.ok) payload = await dlRes.json()
        }
        if (payload?.base64) {
          const mimeType = payload.mimeType || rArt.mimeType || 'image/jpeg'
          const blob = base64ToBlob(payload.base64, mimeType)
          await saveBookArtFromBlob(rArt.bookId, blob, {
            kind: payload.kind || rArt.kind || 'image',
            fileName: payload.fileName || rArt.fileName || `${rArt.bookId}.jpg`,
            mimeType,
            updatedAt: payload.updatedAt || rArt.updatedAt,
          })
          changed += 1
        }
      }
    }

    // 2. Upload missing or newer local arts -> PC
    for (const lArt of localArts) {
      const rArt = remoteMap.get(lArt.bookId)
      if (!rArt || (lArt.updatedAt || '') > (rArt.updatedAt || '')) {
        const rec = await getBookArtRecord(lArt.bookId)
        if (!rec) continue
        // Skip extremely large (>20 MB) videos on auto-sync
        if (rec.blob.size > 20 * 1024 * 1024) continue
        const base64 = await blobToBase64(rec.blob)
        const body = JSON.stringify({
          bookId: rec.bookId,
          kind: rec.kind,
          fileName: rec.fileName,
          mimeType: rec.mimeType,
          updatedAt: rec.updatedAt,
          base64,
        })
        if (isCapacitorAndroid()) {
          await nativeLanSyncRequest({ url: manifestUrl, method: 'POST', body })
        } else {
          await fetch(manifestUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body,
          })
        }
      }
    }
  } catch {
    // Graceful offline behavior
  } finally {
    artSyncInFlight = false
  }
  return changed
}
