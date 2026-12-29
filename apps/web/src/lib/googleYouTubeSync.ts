import type { MediaItem } from '../types'
import { BENEFIT_PRESETS } from './budgetEngine'
import {
  buildGoogleNewsFeedUrl,
  evaluateContentValue,
  extractInterestTopics,
} from './valueEvaluator'

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string
            scope: string
            callback: (resp: { access_token?: string; error?: string; error_description?: string }) => void
          }) => { requestAccessToken: (opts?: { prompt?: string }) => void }
        }
      }
    }
  }
}

export interface GoogleCurationBundle {
  email: string | null
  channels: MediaItem[]
  shortCreators: MediaItem[]
  newsFeeds: MediaItem[]
  topics: string[]
  likedCount: number
}

let gsiPromise: Promise<void> | null = null
function loadGoogleIdentityScript(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve()
  if (gsiPromise) return gsiPromise

  gsiPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://accounts.google.com/gsi/client'
    script.async = true
    script.defer = true
    script.onload = () => resolve()
    script.onerror = () => reject(new Error('Could not load Google Identity Services script.'))
    document.head.appendChild(script)
  })
  return gsiPromise
}

export async function requestDirectGoogleYouTubeToken(clientId: string): Promise<string> {
  const trimmed = clientId.trim()
  if (!trimmed) {
    throw new Error('Enter your Google OAuth Client ID first (or use instant CSV import below).')
  }
  await loadGoogleIdentityScript()
  if (!window.google?.accounts?.oauth2) {
    throw new Error('Google Identity Services failed to initialize.')
  }

  return new Promise((resolve, reject) => {
    const tokenClient = window.google!.accounts!.oauth2!.initTokenClient({
      client_id: trimmed,
      scope: 'https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/userinfo.email',
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(new Error(resp.error_description || resp.error || 'Google authorization cancelled.'))
          return
        }
        resolve(resp.access_token)
      },
    })
    tokenClient.requestAccessToken({ prompt: 'consent' })
  })
}

export function buildNewsFeedsFromTopics(topics: string[], now = new Date()): MediaItem[] {
  const ts = now.toISOString()
  return topics.map((topic, idx) => {
    const report = evaluateContentValue({ title: topic })
    const level = report.benefitLevel === 'entertainment' ? 'balanced' : report.benefitLevel
    return {
      id: `gnews-topic-${idx}-${topic.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      category: 'news_feed' as const,
      title: `${topic}`,
      subtitle: `Live Google News · Auto-curated (${BENEFIT_PRESETS[level].shortLabel})`,
      url: buildGoogleNewsFeedUrl(topic),
      thumbnailUrl: '',
      tier: BENEFIT_PRESETS[level].tier,
      benefitLevel: level,
      status: 'queued' as const,
      progressCurrent: 0,
      progressTotal: 0,
      notes: 'Auto-curated from your Google/YouTube interests.',
      metadata: { isGoogleNews: true, topic },
      createdAt: ts,
      updatedAt: ts,
    }
  })
}

/**
 * Fetches real YouTube subscriptions, liked video topics, and Gmail address
 * using a Google OAuth 2.0 access token with `youtube.readonly`.
 */
export async function fetchGoogleYouTubeProfile(accessToken: string): Promise<GoogleCurationBundle> {
  const headers = { Authorization: `Bearer ${accessToken}` }

  // 1. Fetch Gmail address (best effort)
  let email: string | null = null
  try {
    const infoRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', { headers })
    if (infoRes.ok) {
      const info = (await infoRes.json()) as { email?: string }
      email = info.email ?? null
    }
  } catch {
    // non-fatal
  }

  // 2. Fetch YouTube subscriptions (up to 80 channels)
  const rawSubs: { channelId: string; title: string; description: string; thumbnailUrl: string }[] = []
  let pageToken = ''
  for (let page = 0; page < 2; page += 1) {
    const url = `https://www.googleapis.com/youtube/v3/subscriptions?part=snippet&mine=true&maxResults=50${
      pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''
    }`
    const res = await fetch(url, { headers })
    if (!res.ok) {
      const errBody = await res.text()
      throw new Error(
        `YouTube API error (${res.status}). Make sure "YouTube Data API v3" is enabled and youtube.readonly scope is granted. ${errBody.slice(0, 120)}`,
      )
    }
    const data = (await res.json()) as {
      items?: {
        snippet?: {
          title?: string
          description?: string
          resourceId?: { channelId?: string }
          thumbnails?: { default?: { url?: string }; medium?: { url?: string } }
        }
      }[]
      nextPageToken?: string
    }

    for (const item of data.items ?? []) {
      const channelId = item.snippet?.resourceId?.channelId
      if (!channelId) continue
      rawSubs.push({
        channelId,
        title: item.snippet?.title || 'YouTube Channel',
        description: item.snippet?.description || '',
        thumbnailUrl:
          item.snippet?.thumbnails?.medium?.url ||
          item.snippet?.thumbnails?.default?.url ||
          '',
      })
    }

    if (!data.nextPageToken) break
    pageToken = data.nextPageToken
  }

  // 3. Fetch recent liked videos for sharper topic curation (best effort)
  const likedTitles: string[] = []
  try {
    const likedRes = await fetch(
      'https://www.googleapis.com/youtube/v3/videos?part=snippet&myRating=like&maxResults=25',
      { headers },
    )
    if (likedRes.ok) {
      const likedData = (await likedRes.json()) as {
        items?: { snippet?: { title?: string } }[]
      }
      for (const v of likedData.items ?? []) {
        if (v.snippet?.title) likedTitles.push(v.snippet.title)
      }
    }
  } catch {
    // non-fatal
  }

  // 4. Extract interest topics from user's real YouTube account
  const topics = extractInterestTopics(rawSubs, likedTitles)
  const now = new Date()
  const ts = now.toISOString()

  // 5. Evaluate every subscribed channel & build YouTube + Shorts feeds
  const channels: MediaItem[] = rawSubs.map((sub) => {
    const evalReport = evaluateContentValue({
      title: sub.title,
      snippet: sub.description,
      userFocusTopics: topics,
    })
    return {
      id: `yt-sub-${sub.channelId}`,
      category: 'yt_channel' as const,
      title: sub.title,
      subtitle: `${evalReport.score}/100 · ${BENEFIT_PRESETS[evalReport.benefitLevel].shortLabel}`,
      url: `https://www.youtube.com/channel/${sub.channelId}`,
      thumbnailUrl: sub.thumbnailUrl,
      tier: BENEFIT_PRESETS[evalReport.benefitLevel].tier,
      benefitLevel: evalReport.benefitLevel,
      status: 'queued' as const,
      progressCurrent: 0,
      progressTotal: 0,
      notes: evalReport.reason,
      metadata: { channelId: sub.channelId, fromGoogleAccount: true, valueScore: evalReport.score },
      createdAt: ts,
      updatedAt: ts,
    }
  })

  // Sort beneficial first and take top 8 for live Vertical Shorts feed
  const sortedForShorts = [...channels].sort((a, b) => {
    const sa = Number(a.metadata.valueScore ?? 50)
    const sb = Number(b.metadata.valueScore ?? 50)
    return sb - sa
  })
  const shortCreators: MediaItem[] = sortedForShorts.slice(0, 8).map((ch) => ({
    ...ch,
    id: `short-sub-${String(ch.metadata.channelId)}`,
    category: 'short_creator' as const,
    subtitle: 'From your Gmail YouTube subscriptions',
  }))

  const newsFeeds = buildNewsFeedsFromTopics(topics, now)

  return {
    email,
    channels,
    shortCreators,
    newsFeeds,
    topics,
    likedCount: likedTitles.length,
  }
}

/**
 * Parses Google Takeout `subscriptions.csv` (columns: Channel Id, Channel Url, Channel Title).
 */
export function parseYouTubeTakeoutCsv(csvText: string): GoogleCurationBundle {
  const lines = csvText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  const rawSubs: { channelId: string; title: string; url: string }[] = []

  const parseCsvRow = (line: string): string[] => {
    const out: string[] = []
    let curr = ''
    let inQuotes = false
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i]
      if (ch === '"') {
        inQuotes = !inQuotes
      } else if (ch === ',' && !inQuotes) {
        out.push(curr.trim())
        curr = ''
      } else {
        curr += ch
      }
    }
    out.push(curr.trim())
    return out
  }

  for (const line of lines) {
    const cols = parseCsvRow(line)
    if (cols.length < 3) continue
    const [channelId, channelUrl, channelTitle] = cols
    if (!/^UC[\w-]{22}$/.test(channelId)) continue
    rawSubs.push({
      channelId,
      url: channelUrl || `https://www.youtube.com/channel/${channelId}`,
      title: channelTitle || channelId,
    })
  }

  if (rawSubs.length === 0) {
    throw new Error('No YouTube Channel IDs found. Export subscriptions.csv from Google Takeout (YouTube and YouTube Music → subscriptions).')
  }

  const topics = extractInterestTopics(rawSubs)
  const now = new Date()
  const ts = now.toISOString()

  const channels: MediaItem[] = rawSubs.slice(0, 60).map((sub) => {
    const report = evaluateContentValue({ title: sub.title, userFocusTopics: topics })
    return {
      id: `yt-csv-${sub.channelId}`,
      category: 'yt_channel' as const,
      title: sub.title,
      subtitle: `${report.score}/100 · ${BENEFIT_PRESETS[report.benefitLevel].shortLabel}`,
      url: sub.url,
      thumbnailUrl: '',
      tier: BENEFIT_PRESETS[report.benefitLevel].tier,
      benefitLevel: report.benefitLevel,
      status: 'queued' as const,
      progressCurrent: 0,
      progressTotal: 0,
      notes: report.reason,
      metadata: { channelId: sub.channelId, fromGoogleTakeout: true, valueScore: report.score },
      createdAt: ts,
      updatedAt: ts,
    }
  })

  const shortCreators: MediaItem[] = channels.slice(0, 8).map((ch) => ({
    ...ch,
    id: `short-csv-${String(ch.metadata.channelId)}`,
    category: 'short_creator' as const,
  }))

  const newsFeeds = buildNewsFeedsFromTopics(topics, now)

  return {
    email: null,
    channels,
    shortCreators,
    newsFeeds,
    topics,
    likedCount: 0,
  }
}
