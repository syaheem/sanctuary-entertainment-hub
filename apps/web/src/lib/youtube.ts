import type { YouTubeRssVideo } from '../types'
import { fetchNativeYouTubeInfo, isCapacitorAndroid, nativeFetchText } from './nativeEmbed'

const unwrapXmlCdata = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
const stripXmlTags = (s: string) =>
  unwrapXmlCdata(s)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

async function resolveChannelIdNative(rawInput: string): Promise<string> {
  const trimmed = rawInput.trim()
  if (/^UC[\w-]{22}$/.test(trimmed)) return trimmed
  const mDirect = trimmed.match(/youtube\.com\/channel\/(UC[\w-]{22})/i)
  if (mDirect) return mDirect[1]
  let pageUrl = trimmed
  if (trimmed.startsWith('@')) pageUrl = `https://www.youtube.com/${trimmed}`
  else if (!/^https?:\/\//i.test(trimmed)) pageUrl = `https://www.youtube.com/@${trimmed}`
  const html = await nativeFetchText(pageUrl)
  const patterns = [
    /"channelId":"(UC[\w-]{22})"/,
    /"externalId":"(UC[\w-]{22})"/,
    /itemprop="identifier"\s+content="(UC[\w-]{22})"/,
    /feeds\/videos\.xml\?channel_id=(UC[\w-]{22})/,
  ]
  for (const p of patterns) {
    const match = html.match(p)
    if (match?.[1]) return match[1]
  }
  throw new Error('Could not resolve YouTube channel ID')
}

function parseYouTubeRssNative(xml: string, channelId: string, forceShorts = false) {
  const channelTitle = stripXmlTags(xml.match(/<title[^>]*>([\s\S]*?)<\/title>/)?.[1] ?? 'YouTube Channel')
  const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)]
  const videos: YouTubeRssVideo[] = entries
    .map((m) => {
      const block = m[1]
      const videoId = block.match(/<yt:videoId>([^<]+)<\/yt:videoId>/)?.[1] ?? ''
      const title = stripXmlTags(block.match(/<title[^>]*>([\s\S]*?)<\/title>/)?.[1] ?? 'Untitled Video')
      const published = block.match(/<published>([^<]+)<\/published>/)?.[1] ?? ''
      const author = stripXmlTags(block.match(/<name>([^<]+)<\/name>/)?.[1] ?? channelTitle)
      const link = block.match(/<link[^>]+href="([^"]+)"/)?.[1] ?? `https://www.youtube.com/watch?v=${videoId}`
      const isShort = forceShorts || /\/shorts\//i.test(link) || /#shorts\b/i.test(title)
      return {
        videoId,
        title,
        published,
        author,
        channelId,
        thumbnailUrl: forceShorts
          ? `https://i.ytimg.com/vi/${videoId}/oar2.jpg`
          : `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
        isShort,
      }
    })
    .filter((v) => v.videoId.length > 0)
  return { channelId, channelTitle: forceShorts ? videos[0]?.author || channelTitle : channelTitle, videos }
}

export interface ParsedYouTubeVideo {
  videoId: string
  isShort: boolean
  cleanUrl: string
  thumbnailUrl: string
}

export function parseYouTubeVideoUrl(raw: string): ParsedYouTubeVideo | null {
  const input = raw.trim()
  if (!input) return null

  // Direct 11-char ID
  if (/^[a-zA-Z0-9_-]{11}$/.test(input)) {
    return {
      videoId: input,
      isShort: false,
      cleanUrl: `https://www.youtube.com/watch?v=${input}`,
      thumbnailUrl: `https://i.ytimg.com/vi/${input}/mqdefault.jpg`,
    }
  }

  try {
    const url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`)
    const host = url.hostname.replace(/^www\./, '').toLowerCase()

    if (host === 'youtu.be') {
      const id = url.pathname.split('/').filter(Boolean)[0]
      if (id && /^[a-zA-Z0-9_-]{11}$/.test(id)) {
        return {
          videoId: id,
          isShort: false,
          cleanUrl: `https://www.youtube.com/watch?v=${id}`,
          thumbnailUrl: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
        }
      }
    }

    if (host.endsWith('youtube.com') || host.endsWith('youtube-nocookie.com')) {
      if (url.pathname.startsWith('/shorts/')) {
        const id = url.pathname.split('/')[2]
        if (id && /^[a-zA-Z0-9_-]{11}$/.test(id)) {
          return {
            videoId: id,
            isShort: true,
            cleanUrl: `https://www.youtube.com/shorts/${id}`,
            thumbnailUrl: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
          }
        }
      }
      if (url.pathname.startsWith('/embed/')) {
        const id = url.pathname.split('/')[2]
        if (id && /^[a-zA-Z0-9_-]{11}$/.test(id)) {
          return {
            videoId: id,
            isShort: false,
            cleanUrl: `https://www.youtube.com/watch?v=${id}`,
            thumbnailUrl: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
          }
        }
      }
      const v = url.searchParams.get('v')
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) {
        return {
          videoId: v,
          isShort: false,
          cleanUrl: `https://www.youtube.com/watch?v=${v}`,
          thumbnailUrl: `https://i.ytimg.com/vi/${v}/mqdefault.jpg`,
        }
      }
    }
  } catch {
    return null
  }

  return null
}

export async function fetchYouTubeChannelFeed(
  channelInput: string,
): Promise<{ channelId: string; channelTitle: string; videos: YouTubeRssVideo[] }> {
  if (isCapacitorAndroid()) {
    const channelId = await resolveChannelIdNative(channelInput)
    const xml = await nativeFetchText(`https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`)
    return parseYouTubeRssNative(xml, channelId, false)
  }
  const res = await fetch(`/api/yt-rss?q=${encodeURIComponent(channelInput.trim())}`)
  const payload = await res.json()
  if (!res.ok) {
    throw new Error(payload?.error || 'Could not load YouTube channel RSS feed')
  }
  return payload
}

export interface YouTubeVideoMeta {
  videoId: string
  title: string
  author: string
  category: string
  lengthSeconds: number
  description: string
  tags?: string[]
}

export async function fetchYouTubeVideoInfo(videoId: string): Promise<YouTubeVideoMeta> {
  const cleanId = videoId.trim()
  if (isCapacitorAndroid()) {
    return fetchNativeYouTubeInfo(cleanId)
  }
  const res = await fetch(`/api/yt-video-info?id=${encodeURIComponent(cleanId)}`)
  const payload = await res.json()
  if (!res.ok) {
    throw new Error(payload?.error || 'Could not inspect YouTube video')
  }
  return payload as YouTubeVideoMeta
}

export async function fetchVerticalShortsFeed(
  channelInput: string,
): Promise<{ channelId: string; playlistId: string; channelTitle: string; videos: YouTubeRssVideo[] }> {
  if (isCapacitorAndroid()) {
    const channelId = await resolveChannelIdNative(channelInput)
    const playlistId = `UUSH${channelId.slice(2)}`
    const xml = await nativeFetchText(`https://www.youtube.com/feeds/videos.xml?playlist_id=${playlistId}`)
    const parsed = parseYouTubeRssNative(xml, channelId, true)
    return { ...parsed, playlistId }
  }
  const res = await fetch(`/api/shorts-rss?q=${encodeURIComponent(channelInput.trim())}`)
  const payload = await res.json()
  if (!res.ok) {
    throw new Error(payload?.error || 'Could not load vertical Shorts feed')
  }
  return payload
}

export interface ParsedTikTokLink {
  videoId: string
  author: string
  cleanUrl: string
  embedUrl: string
}

export function parseTikTokUrl(raw: string): ParsedTikTokLink | null {
  const input = raw.trim()
  if (!input) return null
  try {
    const url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`)
    const match = url.pathname.match(/\/(@[^/]+)\/video\/(\d+)/i)
    if (match) {
      const author = match[1]
      const videoId = match[2]
      return {
        videoId,
        author,
        cleanUrl: `https://www.tiktok.com/${author}/video/${videoId}`,
        embedUrl: `https://www.tiktok.com/embed/v2/${videoId}`,
      }
    }
    if (url.hostname.includes('tiktok.com')) {
      return {
        videoId: '',
        author: '@tiktok',
        cleanUrl: url.toString(),
        embedUrl: '',
      }
    }
  } catch {
    return null
  }
  return null
}
