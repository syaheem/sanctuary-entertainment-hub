import type { YouTubeRssVideo } from '../types'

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
  const res = await fetch(`/api/yt-video-info?id=${encodeURIComponent(videoId.trim())}`)
  const payload = await res.json()
  if (!res.ok) {
    throw new Error(payload?.error || 'Could not inspect YouTube video')
  }
  return payload as YouTubeVideoMeta
}

export async function fetchVerticalShortsFeed(
  channelInput: string,
): Promise<{ channelId: string; playlistId: string; channelTitle: string; videos: YouTubeRssVideo[] }> {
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
