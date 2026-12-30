import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { GoogleGenAI } from '@google/genai'
import { defineConfig, type Plugin } from 'vite'
import type { IncomingMessage, ServerResponse } from 'node:http'

function isAllowedPublicHttpUrl(raw: string): URL | null {
  try {
    const parsed = new URL(raw)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    const host = parsed.hostname.toLowerCase()
    if (
      host === 'localhost' ||
      host === '0.0.0.0' ||
      host === '[::1]' ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return null
    }
    return parsed
  } catch {
    return null
  }
}

const unwrapCdata = (str: string): string =>
  str.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')

const decodeEntities = (str: string): string =>
  unwrapCdata(str)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))

const stripTags = (html: string): string =>
  decodeEntities(decodeEntities(unwrapCdata(html)).replace(/<[^>]+>/g, ' '))
    .replace(/\]\]>/g, '')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * Local middleware providing:
 * - /api/yt-rss?q=...          Official public YouTube RSS feeds (zero API key)
 * - /api/news-rss?url=...      RSS 2.0 / Atom news feeds with zero CORS issues
 * - /api/article-reader?url=... In-app editorial article extractor
 */
function sanctuaryFeedsPlugin(): Plugin {
  const fetchText = async (url: string, timeoutMs = 12000): Promise<string> => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9',
          Accept: 'text/html,application/xhtml+xml,application/xml,text/xml;q=0.9,*/*;q=0.8',
        },
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return await res.text()
    } finally {
      clearTimeout(timer)
    }
  }

  const resolveChannelId = async (rawInput: string): Promise<string | null> => {
    const trimmed = rawInput.trim()
    if (/^UC[\w-]{22}$/.test(trimmed)) return trimmed

    const channelIdMatch = trimmed.match(/youtube\.com\/channel\/(UC[\w-]{22})/i)
    if (channelIdMatch) return channelIdMatch[1]

    let pageUrl = trimmed
    if (trimmed.startsWith('@')) {
      pageUrl = `https://www.youtube.com/${trimmed}`
    } else if (!/^https?:\/\//i.test(trimmed)) {
      pageUrl = `https://www.youtube.com/@${trimmed}`
    }

    const html = await fetchText(pageUrl)
    const patterns = [
      /"channelId":"(UC[\w-]{22})"/,
      /"externalId":"(UC[\w-]{22})"/,
      /itemprop="identifier"\s+content="(UC[\w-]{22})"/,
      /feeds\/videos\.xml\?channel_id=(UC[\w-]{22})/,
    ]
    for (const pattern of patterns) {
      const m = html.match(pattern)
      if (m?.[1]) return m[1]
    }
    return null
  }

  const parseYouTubeFeedXml = (xml: string, channelId: string) => {
    const channelTitle = stripTags(xml.match(/<title[^>]*>([\s\S]*?)<\/title>/)?.[1] ?? 'YouTube Channel')
    const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)]
    const videos = entries
      .map((match) => {
        const block = match[1]
        const videoId = block.match(/<yt:videoId>([^<]+)<\/yt:videoId>/)?.[1] ?? ''
        const title = stripTags(block.match(/<title[^>]*>([\s\S]*?)<\/title>/)?.[1] ?? 'Untitled Video')
        const published = block.match(/<published>([^<]+)<\/published>/)?.[1] ?? ''
        const author = stripTags(block.match(/<name>([^<]+)<\/name>/)?.[1] ?? channelTitle)
        const link = block.match(/<link[^>]+href="([^"]+)"/)?.[1] ?? `https://www.youtube.com/watch?v=${videoId}`
        const isShort = /\/shorts\//i.test(link) || /#shorts\b/i.test(title)
        return {
          videoId,
          title,
          published,
          author,
          channelId,
          thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
          isShort,
        }
      })
      .filter((v) => v.videoId.length > 0)

    return { channelId, channelTitle, videos }
  }

  const parseNewsFeedXml = (xml: string, feedUrl: string) => {
    const isAtom = /<feed[\s>]/i.test(xml) && /<entry[\s>]/i.test(xml)
    const feedTitleRaw = xml.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]
    const feedTitle = feedTitleRaw
      ? stripTags(feedTitleRaw)
      : new URL(feedUrl).hostname.replace(/^www\./, '')

    const rawItems = isAtom
      ? [...xml.matchAll(/<entry[\s>][\s\S]*?<\/entry>/gi)].map((m) => m[0])
      : [...xml.matchAll(/<item[\s>][\s\S]*?<\/item>/gi)].map((m) => m[0])

    const items = rawItems
      .slice(0, 24)
      .map((block, idx) => {
        const title = stripTags(block.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '')
        let link = ''
        if (isAtom) {
          link =
            block.match(/<link[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["']/i)?.[1] ??
            block.match(/<link[^>]*href=["']([^"']+)["']/i)?.[1] ??
            ''
        } else {
          link = decodeEntities(block.match(/<link[^>]*>([\s\S]*?)<\/link>/i)?.[1] ?? '').trim()
          if (!link) {
            const guid = decodeEntities(block.match(/<guid[^>]*>([\s\S]*?)<\/guid>/i)?.[1] ?? '').trim()
            if (/^https?:\/\//i.test(guid)) link = guid
          }
        }

        const published =
          block.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i)?.[1]?.trim() ??
          block.match(/<published[^>]*>([\s\S]*?)<\/published>/i)?.[1]?.trim() ??
          block.match(/<updated[^>]*>([\s\S]*?)<\/updated>/i)?.[1]?.trim() ??
          ''

        const descRaw =
          block.match(/<description[^>]*>([\s\S]*?)<\/description>/i)?.[1] ??
          block.match(/<summary[^>]*>([\s\S]*?)<\/summary>/i)?.[1] ??
          block.match(/<content[^>]*>([\s\S]*?)<\/content>/i)?.[1] ??
          ''
        const snippet = stripTags(descRaw).slice(0, 220)

        const imageUrl =
          block.match(/<media:thumbnail[^>]*url=["']([^"']+)["']/i)?.[1] ??
          block.match(/<media:content[^>]*url=["']([^"']+)["']/i)?.[1] ??
          block.match(/<enclosure[^>]*url=["']([^"']+\.(?:jpg|jpeg|png|webp)[^"']*)["']/i)?.[1] ??
          decodeEntities(descRaw).match(/<img[^>]*src=["'](https?:\/\/[^"']+)["']/i)?.[1] ??
          ''

        const rawSourceTag = block.match(/<source[^>]*>([\s\S]*?)<\/source>/i)?.[1]
        const itemPublisher = rawSourceTag ? stripTags(rawSourceTag) : ''
        let cleanTitle = title || 'Untitled Article'
        if (itemPublisher && cleanTitle.endsWith(` - ${itemPublisher}`)) {
          cleanTitle = cleanTitle.slice(0, -(itemPublisher.length + 3)).trim()
        }

        return {
          id: `${feedUrl}::${idx}::${link || cleanTitle}`,
          title: cleanTitle,
          link: decodeEntities(link),
          published,
          snippet,
          source: itemPublisher || feedTitle,
          imageUrl: decodeEntities(imageUrl),
        }
      })
      .filter((item) => item.title && item.link.startsWith('http'))

    return { feedTitle, items }
  }

  const extractArticleContent = (html: string, urlObj: URL) => {
    const getMeta = (regex: RegExp) => decodeEntities(html.match(regex)?.[1] ?? '').trim()

    const title =
      getMeta(/<meta[^>]*property=["']og:title["'][^>]*content=["']([^"']+)["']/i) ||
      getMeta(/<meta[^>]*content=["']([^"']+)["'][^>]*property=["']og:title["']/i) ||
      stripTags(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? '') ||
      stripTags(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '') ||
      urlObj.hostname

    const siteName =
      getMeta(/<meta[^>]*property=["']og:site_name["'][^>]*content=["']([^"']+)["']/i) ||
      urlObj.hostname.replace(/^www\./, '')

    const rawLeadImage =
      getMeta(/<meta[^>]*property=["']og:image["'][^>]*content=["']([^"']+)["']/i) ||
      getMeta(/<meta[^>]*name=["']twitter:image["'][^>]*content=["']([^"']+)["']/i)
    let leadImage = ''
    if (rawLeadImage) {
      try {
        leadImage = new URL(rawLeadImage, urlObj.toString()).toString()
      } catch {
        leadImage = ''
      }
    }

    // Focus on <article>, else <main>, else <body>
    const articleHtml =
      html.match(/<article[\s>][\s\S]*?<\/article>/i)?.[0] ??
      html.match(/<main[\s>][\s\S]*?<\/main>/i)?.[0] ??
      html.match(/<body[\s>][\s\S]*?<\/body>/i)?.[0] ??
      html

    // Remove noise tags
    const cleaned = articleHtml
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, '')
      .replace(/<svg[\s\S]*?<\/svg>/gi, '')
      .replace(/<nav[\s\S]*?<\/nav>/gi, '')
      .replace(/<header[\s\S]*?<\/header>/gi, '')
      .replace(/<footer[\s\S]*?<\/footer>/gi, '')
      .replace(/<aside[\s\S]*?<\/aside>/gi, '')
      .replace(/<form[\s\S]*?<\/form>/gi, '')
      .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')

    const blocks: { type: 'h2' | 'h3' | 'p' | 'quote' | 'li'; text: string }[] = []
    const tagRegex = /<(h2|h3|p|blockquote|li)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi
    let match: RegExpExecArray | null
    while ((match = tagRegex.exec(cleaned)) !== null && blocks.length < 180) {
      const tag = match[1].toLowerCase()
      const text = stripTags(match[2])
      if (!text) continue
      if (tag === 'p' && text.length < 28) continue
      if (tag === 'li' && text.length < 18) continue
      if (tag === 'h2' || tag === 'h3' || tag === 'p' || tag === 'li') {
        blocks.push({ type: tag, text })
      } else if (tag === 'blockquote' && text.length >= 20) {
        blocks.push({ type: 'quote', text })
      }
    }

    const totalWords = blocks.reduce((acc, b) => acc + b.text.split(/\s+/).length, 0)
    const readingMinutes = Math.max(1, Math.round(totalWords / 210))

    return {
      title,
      siteName,
      leadImage,
      readingMinutes,
      url: urlObj.toString(),
      blocks,
      fallback: blocks.length < 2,
      reason:
        blocks.length < 2
          ? 'This site restricts full automated article extraction. Showing feed preview below.'
          : undefined,
    }
  }

  const videoInfoCache = new Map<
    string,
    {
      videoId: string
      title: string
      author: string
      category: string
      lengthSeconds: number
      description: string
      tags: string[]
    }
  >()

  interface BookSearchEntry {
    id: string
    title: string
    author: string
    coverUrl: string
    pageCount: number
    publishYear: number | null
    subjects: string[]
    description: string
    source: string
  }

  const bookSearchCache = new Map<string, BookSearchEntry[]>()

  const normalizeBookKey = (title: string, author: string): string => {
    const cleanTitle = title
      .toLowerCase()
      .replace(/\(.*?\)|\[.*?\]|:.*$/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
    const firstAuthor = (author || '')
      .toLowerCase()
      .split(/[,;&]/)[0]
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .split(/\s+/)[0] ?? ''
    return `${cleanTitle}::${firstAuthor}`
  }

  const fetchJson = async <T,>(url: string, timeoutMs = 10000): Promise<T> => {
    const raw = await fetchText(url, timeoutMs)
    return JSON.parse(raw) as T
  }

  const decodeJsonString = (raw: string): string => {
    try {
      return JSON.parse(`"${raw}"`)
    } catch {
      return raw.replace(/\\n/g, ' ').replace(/\\"/g, '"').replace(/\\\\/g, '\\')
    }
  }

  return {
    name: 'sanctuary-feeds-proxy',
    configureServer(server) {
      server.middlewares.use('/api/yt-rss', async (req, res) => {
        try {
          const urlObj = new URL(req.url ?? '', 'http://localhost')
          const q = urlObj.searchParams.get('q') ?? ''
          if (!q.trim()) {
            res.statusCode = 400
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ error: 'Missing ?q= channel URL, @handle, or UC... channel ID' }))
            return
          }

          const channelId = await resolveChannelId(q)
          if (!channelId) {
            res.statusCode = 404
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ error: 'Could not resolve YouTube channel ID from input' }))
            return
          }

          const xml = await fetchText(`https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`)
          const data = parseYouTubeFeedXml(xml, channelId)

          res.statusCode = 200
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify(data))
        } catch (err) {
          res.statusCode = 502
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'Failed to fetch YouTube RSS' }))
        }
      })

      server.middlewares.use('/api/shorts-rss', async (req, res) => {
        try {
          const urlObj = new URL(req.url ?? '', 'http://localhost')
          const q = urlObj.searchParams.get('q') ?? ''
          if (!q.trim()) {
            res.statusCode = 400
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ error: 'Missing ?q= channel URL, @handle, or UC... channel ID' }))
            return
          }

          const channelId = await resolveChannelId(q)
          if (!channelId) {
            res.statusCode = 404
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ error: 'Could not resolve creator channel ID from input' }))
            return
          }

          const uushId = `UUSH${channelId.slice(2)}`
          const xml = await fetchText(`https://www.youtube.com/feeds/videos.xml?playlist_id=${uushId}`)
          const parsed = parseYouTubeFeedXml(xml, channelId)
          const videos = parsed.videos.map((v) => ({
            ...v,
            isShort: true,
            thumbnailUrl: `https://i.ytimg.com/vi/${v.videoId}/oar2.jpg`,
          }))

          const resolvedName = videos[0]?.author || parsed.channelTitle
          res.statusCode = 200
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ channelId, playlistId: uushId, channelTitle: resolvedName, videos }))
        } catch (err) {
          res.statusCode = 502
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'Failed to fetch vertical Shorts RSS' }))
        }
      })

      server.middlewares.use('/api/yt-video-info', async (req, res) => {
        try {
          const urlObj = new URL(req.url ?? '', 'http://localhost')
          const id = (urlObj.searchParams.get('id') ?? '').trim()
          if (!/^[a-zA-Z0-9_-]{11}$/.test(id)) {
            res.statusCode = 400
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ error: 'Invalid 11-char YouTube video ID' }))
            return
          }

          const cached = videoInfoCache.get(id)
          if (cached) {
            res.statusCode = 200
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify(cached))
            return
          }

          const [oembedRes, htmlRes] = await Promise.allSettled([
            fetchText(`https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${id}&format=json`, 8000),
            fetchText(`https://www.youtube.com/watch?v=${id}`, 10000),
          ])

          let title = `YouTube Video (${id})`
          let author = 'YouTube'
          if (oembedRes.status === 'fulfilled') {
            try {
              const oe = JSON.parse(oembedRes.value) as { title?: string; author_name?: string }
              if (oe.title) title = oe.title
              if (oe.author_name) author = oe.author_name
            } catch {
              // ignore JSON parse errors
            }
          }

          let lengthSeconds = 0
          let category = ''
          let description = ''
          let tags: string[] = []
          if (htmlRes.status === 'fulfilled') {
            const html = htmlRes.value
            const lenMatch = html.match(/"lengthSeconds":"(\d+)"/)
            if (lenMatch?.[1]) lengthSeconds = parseInt(lenMatch[1], 10) || 0
            const catMatch = html.match(/"category":"([^"]+)"/)
            if (catMatch?.[1]) category = decodeJsonString(catMatch[1])
            const descMatch = html.match(/"shortDescription":"((?:\\.|[^"\\]){0,900})/)
            if (descMatch?.[1]) description = decodeJsonString(descMatch[1])
            const kwMatch = html.match(/"keywords":\[([^\]]{0,1800})\]/)
            if (kwMatch?.[1]) {
              try {
                const parsedKw = JSON.parse(`[${kwMatch[1]}]`)
                if (Array.isArray(parsedKw)) {
                  tags = parsedKw.slice(0, 20).map(String)
                }
              } catch {
                // ignore malformed keywords
              }
            }
          }

          const info = {
            videoId: id,
            title,
            author,
            category,
            lengthSeconds,
            description,
            tags,
          }
          if (videoInfoCache.size > 200) {
            const firstKey = videoInfoCache.keys().next().value
            if (firstKey) videoInfoCache.delete(firstKey)
          }
          videoInfoCache.set(id, info)

          res.statusCode = 200
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify(info))
        } catch (err) {
          res.statusCode = 502
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'Failed to inspect YouTube video' }))
        }
      })

      server.middlewares.use('/api/book-search', async (req, res) => {
        try {
          const reqUrl = new URL(req.url ?? '', 'http://localhost')
          const q = (reqUrl.searchParams.get('q') ?? '').trim()
          if (q.length < 2) {
            res.statusCode = 400
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ error: 'Query must be at least 2 characters' }))
            return
          }

          const cacheKey = q.toLowerCase()
          const cached = bookSearchCache.get(cacheKey)
          if (cached) {
            res.statusCode = 200
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ results: cached }))
            return
          }

          const [itunesRes, olRes, gbRes] = await Promise.allSettled([
            fetchJson<{
              results?: {
                trackId?: number
                trackName?: string
                artistName?: string
                artworkUrl100?: string
                releaseDate?: string
                genres?: string[]
                description?: string
              }[]
            }>(`https://itunes.apple.com/search?media=ebook&term=${encodeURIComponent(q)}&limit=14`, 9000),
            fetchJson<{
              docs?: {
                key?: string
                title?: string
                author_name?: string[]
                first_publish_year?: number
                number_of_pages_median?: number
                cover_i?: number
                isbn?: string[]
                subject?: string[]
              }[]
            }>(
              `https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&limit=16&fields=key,title,author_name,first_publish_year,number_of_pages_median,cover_i,isbn,subject`,
              9000,
            ),
            fetchJson<{
              items?: {
                id?: string
                volumeInfo?: {
                  title?: string
                  authors?: string[]
                  publishedDate?: string
                  pageCount?: number
                  categories?: string[]
                  description?: string
                  imageLinks?: { thumbnail?: string; smallThumbnail?: string }
                }
              }[]
            }>(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q)}&maxResults=10`, 6000),
          ])

          const merged = new Map<string, BookSearchEntry>()

          const upsert = (entry: BookSearchEntry) => {
            if (!entry.title.trim()) return
            const key = normalizeBookKey(entry.title, entry.author)
            const existing = merged.get(key)
            if (!existing) {
              merged.set(key, entry)
              return
            }
            const pickBetterCover = () => {
              if (!existing.coverUrl) return entry.coverUrl
              if (!entry.coverUrl) return existing.coverUrl
              const existingIsItunes = existing.coverUrl.includes('mzstatic.com')
              const nextIsItunes = entry.coverUrl.includes('mzstatic.com')
              if (nextIsItunes && !existingIsItunes) return entry.coverUrl
              if (existingIsItunes && !nextIsItunes) return existing.coverUrl
              return existing.coverUrl
            }
            merged.set(key, {
              ...existing,
              author: existing.author || entry.author,
              coverUrl: pickBetterCover(),
              pageCount: existing.pageCount || entry.pageCount,
              publishYear: existing.publishYear ?? entry.publishYear,
              subjects: existing.subjects.length > 0 ? existing.subjects : entry.subjects,
              description: existing.description || entry.description,
              source: existing.coverUrl ? existing.source : entry.source,
            })
          }

          if (itunesRes.status === 'fulfilled' && Array.isArray(itunesRes.value.results)) {
            for (const item of itunesRes.value.results) {
              const title = stripTags(item.trackName ?? '')
              const author = stripTags(item.artistName ?? '')
              const coverUrl = item.artworkUrl100
                ? item.artworkUrl100.replace('100x100bb', '600x600bb').replace(/^http:\/\//i, 'https://')
                : ''
              const yearMatch = (item.releaseDate ?? '').match(/^(\d{4})/)
              upsert({
                id: `itunes_${item.trackId ?? Math.random().toString(36).slice(2, 9)}`,
                title,
                author,
                coverUrl,
                pageCount: 0,
                publishYear: yearMatch ? parseInt(yearMatch[1], 10) : null,
                subjects: (item.genres ?? []).filter((g) => g.toLowerCase() !== 'books').slice(0, 4),
                description: stripTags(item.description ?? '').slice(0, 320),
                source: 'iTunes Books',
              })
            }
          }

          if (olRes.status === 'fulfilled' && Array.isArray(olRes.value.docs)) {
            for (const doc of olRes.value.docs) {
              const title = (doc.title ?? '').trim()
              const author = (doc.author_name ?? []).slice(0, 2).join(', ')
              const coverUrl = doc.cover_i
                ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg`
                : doc.isbn?.[0]
                  ? `https://covers.openlibrary.org/b/isbn/${doc.isbn[0]}-L.jpg`
                  : ''
              upsert({
                id: `ol_${(doc.key ?? '').replace(/[^a-zA-Z0-9_-]/g, '') || Math.random().toString(36).slice(2, 9)}`,
                title,
                author,
                coverUrl,
                pageCount: doc.number_of_pages_median || 0,
                publishYear: doc.first_publish_year ?? null,
                subjects: (doc.subject ?? []).slice(0, 4),
                description: '',
                source: 'Open Library',
              })
            }
          }

          if (gbRes.status === 'fulfilled' && Array.isArray(gbRes.value.items)) {
            for (const item of gbRes.value.items) {
              const vi = item.volumeInfo
              if (!vi?.title) continue
              const rawThumb = vi.imageLinks?.thumbnail ?? vi.imageLinks?.smallThumbnail ?? ''
              const coverUrl = rawThumb
                ? rawThumb.replace(/^http:\/\//i, 'https://').replace('&edge=curl', '')
                : ''
              const yearMatch = (vi.publishedDate ?? '').match(/^(\d{4})/)
              upsert({
                id: `gb_${item.id ?? Math.random().toString(36).slice(2, 9)}`,
                title: vi.title.trim(),
                author: (vi.authors ?? []).slice(0, 2).join(', '),
                coverUrl,
                pageCount: vi.pageCount || 0,
                publishYear: yearMatch ? parseInt(yearMatch[1], 10) : null,
                subjects: (vi.categories ?? []).slice(0, 4),
                description: stripTags(vi.description ?? '').slice(0, 320),
                source: 'Google Books',
              })
            }
          }

          const results = [...merged.values()]
            .sort((a, b) => Number(Boolean(b.coverUrl)) - Number(Boolean(a.coverUrl)))
            .slice(0, 18)

          if (bookSearchCache.size >= 100) {
            const firstKey = bookSearchCache.keys().next().value
            if (firstKey) bookSearchCache.delete(firstKey)
          }
          bookSearchCache.set(cacheKey, results)

          res.statusCode = 200
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ results }))
        } catch (err) {
          res.statusCode = 502
          res.setHeader('Content-Type', 'application/json')
          res.end(
            JSON.stringify({
              error: err instanceof Error ? err.message : 'Book search failed',
              results: [],
            }),
          )
        }
      })

      server.middlewares.use('/api/news-rss', async (req, res) => {
        try {
          const reqUrl = new URL(req.url ?? '', 'http://localhost')
          const target = reqUrl.searchParams.get('url') ?? ''
          const parsedTarget = isAllowedPublicHttpUrl(target)
          if (!parsedTarget) {
            res.statusCode = 400
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ error: 'Invalid or restricted RSS URL' }))
            return
          }

          const xml = await fetchText(parsedTarget.toString())
          const data = parseNewsFeedXml(xml, parsedTarget.toString())

          res.statusCode = 200
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify(data))
        } catch (err) {
          res.statusCode = 502
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'Failed to fetch RSS feed' }))
        }
      })

      server.middlewares.use('/api/article-reader', async (req, res) => {
        const reqUrl = new URL(req.url ?? '', 'http://localhost')
        const target = reqUrl.searchParams.get('url') ?? ''
        const parsedTarget = isAllowedPublicHttpUrl(target)
        if (!parsedTarget) {
          res.statusCode = 400
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: 'Invalid or restricted article URL' }))
          return
        }

        try {
          const html = await fetchText(parsedTarget.toString())
          const data = extractArticleContent(html, parsedTarget)
          res.statusCode = 200
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify(data))
        } catch (err) {
          res.statusCode = 200
          res.setHeader('Content-Type', 'application/json')
          res.end(
            JSON.stringify({
              title: parsedTarget.hostname.replace(/^www\./, ''),
              siteName: parsedTarget.hostname.replace(/^www\./, ''),
              leadImage: '',
              readingMinutes: 2,
              url: parsedTarget.toString(),
              blocks: [],
              fallback: true,
              reason:
                err instanceof Error
                  ? `Could not extract full page (${err.message}). Displaying available summary inside Sanctuary.`
                  : 'Could not extract full page.',
            }),
          )
        }
      })

      // ─── AI Helpers (Gemini) & Chrome Extension Bridge ───
      const setCorsHeaders = (res: ServerResponse) => {
        res.setHeader('Access-Control-Allow-Origin', '*')
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
      }

      const handlePreflight = (req: IncomingMessage, res: ServerResponse): boolean => {
        setCorsHeaders(res)
        if (req.method === 'OPTIONS') {
          res.statusCode = 204
          res.end()
          return true
        }
        return false
      }

      const readJsonBody = async <T,>(req: IncomingMessage, maxBytes = 1024 * 1024): Promise<T> => {
        const chunks: Buffer[] = []
        let total = 0
        for await (const chunk of req) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
          total += buf.length
          if (total > maxBytes) throw new Error('Payload too large')
          chunks.push(buf)
        }
        const raw = Buffer.concat(chunks).toString('utf8').trim()
        return (raw ? JSON.parse(raw) : {}) as T
      }

      const readEnvKeyFromFile = (keyName: string): string => {
        try {
          const envPath = path.resolve(process.cwd(), '.env')
          if (!fs.existsSync(envPath)) return ''
          const content = fs.readFileSync(envPath, 'utf8')
          for (const line of content.split(/\r?\n/)) {
            const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/)
            if (match?.[1] === keyName) {
              return match[2].trim().replace(/^["']|["']$/g, '')
            }
          }
        } catch {
          // ignore
        }
        return ''
      }

      let geminiClient: GoogleGenAI | null = null
      const getGeminiClient = (): GoogleGenAI => {
        if (geminiClient) return geminiClient
        const apiKey =
          process.env.GEMINI_API_KEY ||
          process.env.GOOGLE_API_KEY ||
          readEnvKeyFromFile('GEMINI_API_KEY') ||
          readEnvKeyFromFile('VITE_GEMINI_API_KEY')
        if (!apiKey) {
          throw new Error('GEMINI_API_KEY is not configured in environment or .env')
        }
        geminiClient = new GoogleGenAI({ apiKey })
        return geminiClient
      }

      const extractInteractionText = (resp: unknown): string => {
        const obj = resp as {
          output_text?: string | null
          steps?: { type?: string; content?: { type?: string; text?: string }[] }[]
          text?: string
        }
        if (typeof obj?.output_text === 'string' && obj.output_text.trim()) {
          return obj.output_text.trim()
        }
        if (typeof obj?.text === 'string' && obj.text.trim()) {
          return obj.text.trim()
        }
        if (Array.isArray(obj?.steps)) {
          const parts: string[] = []
          for (const step of obj.steps) {
            if (Array.isArray(step.content)) {
              for (const c of step.content) {
                if (c?.type === 'text' && typeof c.text === 'string') parts.push(c.text)
              }
            }
          }
          if (parts.length > 0) return parts.join('\n').trim()
        }
        return ''
      }

      const extractInteractionImage = (resp: unknown): { base64: string; mimeType: string } | null => {
        const obj = resp as {
          output_image?: { data?: string; mime_type?: string } | null
          steps?: { content?: { type?: string; data?: string; mime_type?: string }[] }[]
          candidates?: {
            content?: {
              parts?: { inlineData?: { data?: string; mimeType?: string } }[]
            }
          }[]
        }
        if (obj?.output_image?.data) {
          return {
            base64: obj.output_image.data,
            mimeType: obj.output_image.mime_type || 'image/png',
          }
        }
        if (Array.isArray(obj?.steps)) {
          for (const step of obj.steps) {
            if (Array.isArray(step.content)) {
              for (const c of step.content) {
                if (c?.type === 'image' && c.data) {
                  return { base64: c.data, mimeType: c.mime_type || 'image/png' }
                }
              }
            }
          }
        }
        const candParts = obj?.candidates?.[0]?.content?.parts
        if (Array.isArray(candParts)) {
          for (const part of candParts) {
            if (part?.inlineData?.data) {
              return {
                base64: part.inlineData.data,
                mimeType: part.inlineData.mimeType || 'image/png',
              }
            }
          }
        }
        return null
      }

      const parseLooseJson = <T,>(raw: string): T => {
        const stripped = raw
          .replace(/^```json\s*/i, '')
          .replace(/^```\s*/i, '')
          .replace(/\s*```$/i, '')
          .trim()
        return JSON.parse(stripped) as T
      }

      const callGeminiJson = async <T,>(
        prompt: string,
        schema: Record<string, unknown>,
        preferredModels?: string[],
        options?: { useSearch?: boolean },
      ): Promise<{ data: T; model: string }> => {
        const ai = getGeminiClient()
        const models = preferredModels ?? ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-helium']
        let lastErr: unknown = null
        for (const model of models) {
          // Use fast generateContent + thinkingBudget: 0 directly for search-grounded JSON
          // so large chapter breakdowns finish in ~9-14s instead of hanging on deep thinking.
          if (options?.useSearch) {
            const attempts: Record<string, unknown>[] = [
              {
                responseMimeType: 'application/json',
                responseSchema: schema,
                tools: [{ googleSearch: {} }],
                thinkingConfig: { thinkingBudget: 0 },
              },
              {
                responseMimeType: 'application/json',
                responseSchema: schema,
                tools: [{ googleSearch: {} }],
              },
              {
                responseMimeType: 'application/json',
                tools: [{ googleSearch: {} }],
              },
            ]
            for (const cfg of attempts) {
              try {
                const resp = await ai.models.generateContent({
                  model,
                  contents: prompt,
                  config: cfg as never,
                })
                const txt = extractInteractionText(resp)
                if (txt) return { data: parseLooseJson<T>(txt), model }
              } catch (err) {
                lastErr = err
              }
            }
            continue
          }

          try {
            const resp = await ai.interactions.create({
              model,
              input: prompt,
              response_format: {
                type: 'text',
                mime_type: 'application/json',
                schema,
              },
            })
            const text = extractInteractionText(resp)
            if (text) return { data: parseLooseJson<T>(text), model }
          } catch (err) {
            lastErr = err
            try {
              const fallbackResp = await ai.models.generateContent({
                model,
                contents: prompt,
                config: { responseMimeType: 'application/json' },
              })
              const txt = extractInteractionText(fallbackResp)
              if (txt) return { data: parseLooseJson<T>(txt), model }
            } catch (innerErr) {
              lastErr = innerErr
            }
          }
        }
        throw lastErr instanceof Error ? lastErr : new Error('Gemini JSON generation failed')
      }

      // 1. In-App Gemini Book Art Generator
      server.middlewares.use('/api/generate-book-art', async (req, res) => {
        if (handlePreflight(req, res)) return
        if (req.method !== 'POST') {
          res.statusCode = 405
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: 'Use POST' }))
          return
        }
        try {
          const body = await readJsonBody<{
            prompt?: string
            aspectRatio?: '16:9' | '2:3'
            title?: string
          }>(req)
          const prompt = (body.prompt ?? '').trim()
          if (!prompt) {
            res.statusCode = 400
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ error: 'Missing prompt' }))
            return
          }
          const aspectRatio = body.aspectRatio === '2:3' ? '2:3' : '16:9'
          const ai = getGeminiClient()
          const imageModels = ['gemini-3.1-flash-image-preview', 'gemini-3-pro-image']
          let lastErr: unknown = null

          for (const model of imageModels) {
            try {
              const interaction = await ai.interactions.create({
                model,
                input: prompt,
                response_modalities: ['image'],
                response_format: {
                  type: 'image',
                  aspect_ratio: aspectRatio,
                  image_size: '1K',
                },
              })
              const img = extractInteractionImage(interaction)
              if (img) {
                res.statusCode = 200
                res.setHeader('Content-Type', 'application/json')
                res.end(
                  JSON.stringify({
                    base64: img.base64,
                    mimeType: img.mimeType,
                    dataUrl: `data:${img.mimeType};base64,${img.base64}`,
                    model,
                  }),
                )
                return
              }
            } catch (err) {
              lastErr = err
              try {
                const gcResp = await ai.models.generateContent({
                  model,
                  contents: `${prompt}\nAspect ratio: ${aspectRatio}.`,
                  config: { responseModalities: ['IMAGE'] },
                })
                const img = extractInteractionImage(gcResp)
                if (img) {
                  res.statusCode = 200
                  res.setHeader('Content-Type', 'application/json')
                  res.end(
                    JSON.stringify({
                      base64: img.base64,
                      mimeType: img.mimeType,
                      dataUrl: `data:${img.mimeType};base64,${img.base64}`,
                      model,
                    }),
                  )
                  return
                }
              } catch (innerErr) {
                lastErr = innerErr
              }
            }
          }

          throw lastErr instanceof Error ? lastErr : new Error('All image models failed')
        } catch (err) {
          res.statusCode = 502
          res.setHeader('Content-Type', 'application/json')
          res.end(
            JSON.stringify({
              error: err instanceof Error ? err.message : 'Failed to generate book artwork',
            }),
          )
        }
      })

      // 2. Book Side-Activity AI (Spoiler-Safe Quiz, Story Arcs, Reflection Companion)
      server.middlewares.use('/api/book-activity', async (req, res) => {
        if (handlePreflight(req, res)) return
        if (req.method !== 'POST') {
          res.statusCode = 405
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: 'Use POST' }))
          return
        }
        try {
          const body = await readJsonBody<{
            mode?: 'quiz' | 'arcs' | 'arc_deep_recap' | 'reflection_feedback'
            title?: string
            author?: string
            subjects?: string
            bookBlurb?: string
            publishYear?: number
            currentPage?: number
            totalPages?: number
            reflection?: string
            includeSpoilers?: boolean
            detailLevel?: 'arcs' | 'chapters' | 'deep_chapters'
            arcName?: string
            timeframe?: string
            summary?: string
          }>(req)

          const title = (body.title ?? '').trim()
          if (!title) {
            res.statusCode = 400
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ error: 'Missing book title' }))
            return
          }
          const author = (body.author ?? '').trim()
          const subjects = (body.subjects ?? '').trim()
          const bookBlurb = (body.bookBlurb ?? '').trim().slice(0, 450)
          const publishYear =
            typeof body.publishYear === 'number' && Number.isFinite(body.publishYear)
              ? body.publishYear
              : undefined
          const cur = Math.max(0, Number(body.currentPage) || 0)
          const tot = Math.max(1, Number(body.totalPages) || 300)
          const pct = Math.min(100, Math.round((cur / tot) * 100))
          const bookAnchor = `Exact book identity: "${title}"${author ? ` by ${author}` : ''}${publishYear ? ` (${publishYear})` : ''}${subjects ? ` [${subjects}]` : ''}.${bookBlurb ? `\nPublisher blurb for disambiguation: ${bookBlurb}` : ''}`

          if (body.mode === 'quiz') {
            const prompt = `Create a 4-question multiple-choice comprehension quiz for the book "${title}"${author ? ` by ${author}` : ''}${subjects ? ` (topics: ${subjects})` : ''}.
The reader is currently at page ${cur} of ${tot} (~${pct}% through).
IMPORTANT: Avoid major late-book ending spoilers unless progress is >= 85%. If progress is low (<25%), focus on the book's premise, early chapters, core themes, or foundational concepts.
Return JSON matching the schema with 4 options per question, correctIndex 0-3, concise explanations, and a short spoilerNote.`

            const { data, model } = await callGeminiJson<{
              spoilerNote: string
              questions: {
                id: string
                question: string
                options: string[]
                correctIndex: number
                explanation: string
              }[]
            }>(prompt, {
              type: 'object',
              properties: {
                spoilerNote: { type: 'string' },
                questions: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      id: { type: 'string' },
                      question: { type: 'string' },
                      options: { type: 'array', items: { type: 'string' } },
                      correctIndex: { type: 'integer' },
                      explanation: { type: 'string' },
                    },
                    required: ['id', 'question', 'options', 'correctIndex', 'explanation'],
                  },
                },
              },
              required: ['spoilerNote', 'questions'],
            })

            res.statusCode = 200
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ ...data, model }))
            return
          }

          if (body.mode === 'arcs') {
            const includeSpoilers = body.includeSpoilers !== false
            const detailLevel: 'arcs' | 'chapters' | 'deep_chapters' =
              body.detailLevel === 'arcs'
                ? 'arcs'
                : body.detailLevel === 'deep_chapters'
                  ? 'deep_chapters'
                  : 'chapters'
            const targetCount =
              detailLevel === 'deep_chapters'
                ? '20 to 26 chronological chapter-by-chapter sections covering THIS exact single book thoroughly from its opening/prologue to its exact final chapter'
                : detailLevel === 'chapters'
                  ? '12 to 16 chronological chapter-by-chapter sections covering THIS exact single book evenly from its opening/prologue to its exact final chapter'
                  : '8 to 10 distinct chronological story arcs or major parts covering THIS exact single book from start to finish'
            const summaryLength =
              detailLevel === 'deep_chapters'
                ? '5 to 7 rich, concrete sentences giving a complete readable synopsis of what happens in these chapters'
                : '4 to 6 concrete sentences giving a standalone readable synopsis of what happens in this section'
            const momentCount =
              detailLevel === 'deep_chapters'
                ? '4 to 6 specific bullet points'
                : '4 to 5 specific bullet points'

            const spoilerRule = includeSpoilers
              ? `The reader has ALREADY FINISHED this exact book and does NOT want spoiler protection — they forgot the details and need blunt, crystal-clear reminders.
NO-TEASER / EXPLICIT ALLEGIANCES RULE (MANDATORY):
- Write plainly like a knowledgeable friend jogging the memory of someone who already read the entire book.
- NEVER use vague or spoiler-dodging phrasing like "a shocking betrayal", "an ally turns traitor", "a key companion dies", "a secret enemy strikes", or "hidden motives come to light".
- ALWAYS name BOTH sides explicitly every time: state EXACTLY WHO betrays WHOM (and why/how), WHO stays loyal or is deceived/framed without betraying, WHO dies and WHO kills them, and what exact secret or twist is revealed.
- Keep every claim strictly grounded in "${title}" itself — zero sequels.`
              : `Keep events strictly spoiler-safe up to roughly page ${cur} of ${tot} (~${pct}% through). Do NOT reveal later-book twists or the ending beyond that point.`

            const prompt = `Use Google Search to verify the REAL plot, exact chapter structure, character names, and ending of THIS SINGLE BOOK ONLY:
${bookAnchor}

Break it down into ${targetCount} in strict reading order.
${spoilerRule}

STRICT SINGLE-BOOK BOUNDARY (MANDATORY):
- Include ONLY events, characters, POVs, creatures, locations, and twists that ACTUALLY occur inside "${title}"${author ? ` by ${author}` : ''} itself.
- DO NOT include ANY plotlines, battles, character turns, deaths, or POVs from sequels, prequels, later books in the same series, or any other book sharing a similar title!
- Stop cleanly at the EXACT final chapter/ending of "${title}" — do NOT summarize what happens in Book 2 or beyond.
- Verify factual details via Google Search (for example, animal companions, mentor names, royal titles, who betrays whom, and which book a subplot starts in). Never guess or invent scenes.

WRITING QUALITY RULES:
- Write each summary like a clear, standalone chapter synopsis so the reader can remember every beat WITHOUT rereading the book.
- NEVER write vague filler like "the protagonist faces challenges", "tensions rise", or "they learn about themselves".
- Name exact characters, places, fights, schemes, twists, revelations, or (for non-fiction) exact frameworks, studies, and concepts.

For each item return:
- id: short unique slug like "ch-1" or "arc-1"
- name: specific evocative title grounded in this book's real events
- timeframe: exact chapter range if verifiable (e.g. "Prologue–Ch. 4", "Ch. 5–8")
- summary: ${summaryLength}
- allegianceNotes: ${includeSpoilers ? '1 to 2 blunt sentences explicitly clarifying betrayals, secret loyalties, who did NOT betray whom (e.g. who was deceived or framed), deaths, or major reveals in these chapters (or "" if none occur here)' : 'brief spoiler-safe note on character goals/alliances so far (or "")'}
- keyMoments: ${momentCount} naming exact scenes, decisions, twists, or revelations
- standoutCharacters: 2 to 5 real characters featured in these exact chapters

Return ONLY a JSON object with this exact top-level key: {"arcs":[{"id":"ch-1","name":"...","timeframe":"...","summary":"...","allegianceNotes":"...","keyMoments":["..."],"standoutCharacters":["..."]}]}.`

            const minItemsCount =
              detailLevel === 'deep_chapters' ? 20 : detailLevel === 'chapters' ? 12 : 8
            const { data, model } = await callGeminiJson<unknown>(
              prompt,
              {
                type: 'object',
                properties: {
                  arcs: {
                    type: 'array',
                    minItems: minItemsCount,
                    items: {
                      type: 'object',
                      properties: {
                        id: { type: 'string' },
                        name: { type: 'string' },
                        timeframe: { type: 'string' },
                        summary: { type: 'string' },
                        allegianceNotes: { type: 'string' },
                        keyMoments: { type: 'array', items: { type: 'string' } },
                        standoutCharacters: { type: 'array', items: { type: 'string' } },
                      },
                      required: ['id', 'name', 'timeframe', 'summary', 'allegianceNotes', 'keyMoments', 'standoutCharacters'],
                    },
                  },
                },
                required: ['arcs'],
              },
              ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-helium'],
              { useSearch: true },
            )

            const extractArcsArray = (raw: unknown): Record<string, unknown>[] => {
              if (Array.isArray(raw)) return raw as Record<string, unknown>[]
              if (raw && typeof raw === 'object') {
                const obj = raw as Record<string, unknown>
                for (const key of ['arcs', 'chapters', 'sections', 'breakdown', 'storyArcs', 'items']) {
                  if (Array.isArray(obj[key])) return obj[key] as Record<string, unknown>[]
                }
              }
              return []
            }

            const rawArcs = extractArcsArray(data)
            const normalizedArcs = rawArcs
              .map((item, idx) => ({
                id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `ch-${idx + 1}`,
                name: typeof item.name === 'string' ? item.name.trim() : String(item.title ?? `Section ${idx + 1}`),
                timeframe:
                  typeof item.timeframe === 'string'
                    ? item.timeframe.trim()
                    : String(item.chapters ?? item.range ?? `Part ${idx + 1}`),
                summary:
                  typeof item.summary === 'string'
                    ? item.summary.trim()
                    : String(item.synopsis ?? item.description ?? ''),
                allegianceNotes:
                  typeof item.allegianceNotes === 'string'
                    ? item.allegianceNotes.trim()
                    : typeof item.allegiance_notes === 'string'
                      ? item.allegiance_notes.trim()
                      : '',
                keyMoments: Array.isArray(item.keyMoments)
                  ? item.keyMoments.map(String).filter(Boolean)
                  : Array.isArray(item.key_moments)
                    ? item.key_moments.map(String).filter(Boolean)
                    : [],
                standoutCharacters: Array.isArray(item.standoutCharacters)
                  ? item.standoutCharacters.map(String).filter(Boolean)
                  : Array.isArray(item.characters)
                    ? item.characters.map(String).filter(Boolean)
                    : [],
              }))
              .filter((a) => a.name && a.summary)

            if (normalizedArcs.length === 0) {
              res.statusCode = 502
              res.setHeader('Content-Type', 'application/json')
              res.end(
                JSON.stringify({
                  error: 'AI returned an unexpected format with no chapter synopses. Please click Regenerate Breakdown again.',
                }),
              )
              return
            }

            res.statusCode = 200
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ arcs: normalizedArcs, model }))
            return
          }

          if (body.mode === 'arc_deep_recap') {
            const arcName = (body.arcName ?? '').trim()
            if (!arcName) {
              res.statusCode = 400
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify({ error: 'Missing arcName' }))
              return
            }
            const includeSpoilers = body.includeSpoilers !== false
            const prompt = `Use Google Search to verify the exact events of this section in THIS SINGLE BOOK ONLY:
${bookAnchor}
Section: "${arcName}"${body.timeframe ? ` (${body.timeframe})` : ''}
${body.summary ? `Context: ${body.summary}` : ''}

STRICT SINGLE-BOOK BOUNDARY:
- Include ONLY events and characters from "${title}"${author ? ` by ${author}` : ''} itself. NEVER pull scenes, POVs, or twists from sequels, prequels, or other books in the series.
${includeSpoilers ? `The reader has ALREADY FINISHED this book and does NOT want spoiler protection.
NO-TEASER / EXPLICIT ALLEGIANCES RULE:
- NEVER write vague teaser phrases like "a shocking betrayal", "an ally turns traitor", or "a key character dies".
- Explicitly state WHO betrays WHOM (and why/how), WHO stays loyal or is misled without betraying, WHO dies and WHO kills them, and every concrete outcome plainly.` : 'Stay spoiler-safe for events within this section only; do not spoil later sections.'}

Avoid vague generic phrasing. Return ONLY a JSON object with this exact shape: {"recap":"6 to 8 concrete sentences","sceneBullets":["scene 1","scene 2","scene 3","scene 4","scene 5","scene 6"]}`

            const { data, model } = await callGeminiJson<Record<string, unknown>>(
              prompt,
              {
                type: 'object',
                properties: {
                  recap: { type: 'string' },
                  sceneBullets: { type: 'array', items: { type: 'string' } },
                },
                required: ['recap', 'sceneBullets'],
              },
              ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-helium'],
              { useSearch: true },
            )

            const recapText =
              typeof data?.recap === 'string' && data.recap.trim()
                ? data.recap.trim()
                : typeof data?.summary === 'string'
                  ? data.summary.trim()
                  : ''
            const bullets = Array.isArray(data?.sceneBullets)
              ? data.sceneBullets.map(String).filter(Boolean)
              : Array.isArray(data?.bullets)
                ? data.bullets.map(String).filter(Boolean)
                : []

            if (!recapText) {
              res.statusCode = 502
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify({ error: 'Deep recap returned an empty response. Please try again.' }))
              return
            }

            res.statusCode = 200
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ recap: recapText, sceneBullets: bullets, model }))
            return
          }

          if (body.mode === 'reflection_feedback') {
            const reflection = (body.reflection ?? '').trim()
            if (!reflection) {
              res.statusCode = 400
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify({ error: 'Missing reflection text' }))
              return
            }
            const prompt = `A reader is reading "${title}"${author ? ` by ${author}` : ''} (page ${cur} of ${tot}).
They wrote what they enjoyed / noticed:
"${reflection}"
Respond warmly and thoughtfully as a concise literary companion (avoid spoiling later parts).
Return JSON with:
- insight: 2 sentences connecting their reflection to a deeper theme or craft choice
- followUpQuestion: 1 thoughtful open question to deepen their reflection
- keyThemes: 2 to 4 short theme tags`

            const { data, model } = await callGeminiJson<{
              insight: string
              followUpQuestion: string
              keyThemes: string[]
            }>(prompt, {
              type: 'object',
              properties: {
                insight: { type: 'string' },
                followUpQuestion: { type: 'string' },
                keyThemes: { type: 'array', items: { type: 'string' } },
              },
              required: ['insight', 'followUpQuestion', 'keyThemes'],
            })

            res.statusCode = 200
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ ...data, model }))
            return
          }

          res.statusCode = 400
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: 'Invalid mode' }))
        } catch (err) {
          res.statusCode = 502
          res.setHeader('Content-Type', 'application/json')
          res.end(
            JSON.stringify({
              error: err instanceof Error ? err.message : 'Book AI activity failed',
            }),
          )
        }
      })

      // 3. AI Page Value Evaluator for Chrome Extension
      interface PageEvaluation {
        score: number
        benefitLevel: 'free' | 'beneficial' | 'balanced' | 'entertainment'
        tier: 'green' | 'amber' | 'red'
        multiplier: number
        category: string
        reason: string
        engine: 'gemini' | 'heuristic'
      }

      const pageEvalCache = new Map<string, { evaluation: PageEvaluation; cachedAt: number }>()

      const heuristicEvaluatePage = (url: string, title: string, domain: string): PageEvaluation => {
        const hay = `${domain} ${title} ${url}`.toLowerCase()
        if (
          /\b(github\.com|stackoverflow|developer\.mozilla|mdn|docs\.|wikipedia\.org|arxiv\.org|scholar\.google|khanacademy|coursera|leetcode|notion\.so|iium\.edu\.my)\b/.test(
            hay,
          )
        ) {
          return {
            score: 92,
            benefitLevel: 'free',
            tier: 'green',
            multiplier: 0,
            category: 'Study / Docs',
            reason: 'Educational, coding, or research site — 0x free access.',
            engine: 'heuristic',
          }
        }
        if (
          /\b(tiktok|reels|shorts|9gag|reddit\.com\/r\/memes|twitch\.tv|kick\.com|crunchyroll|netflix|disneyplus|hulu|anilist|myanimelist|mangadex|webtoons|valorant|roblox|steam|itch\.io|poki|crazygames|twitter\.com|x\.com|instagram\.com|facebook\.com)\b/.test(
            hay,
          )
        ) {
          const heavy = /\b(tiktok|reels|shorts|9gag|memes|poki|crazygames|roblox|valorant)\b/.test(hay)
          return {
            score: heavy ? 12 : 28,
            benefitLevel: 'entertainment',
            tier: 'red',
            multiplier: heavy ? 2.5 : 2.0,
            category: heavy ? 'Cheap Dopamine' : 'Entertainment',
            reason: heavy
              ? 'High-dopamine scrolling or gaming site — 2.5x fast drain.'
              : 'Streaming, social, or leisure entertainment — 2.0x drain.',
            engine: 'heuristic',
          }
        }
        if (
          /\b(news|substack|medium\.com|technologyreview|economist|nature\.com|science|history|philosophy|paulgraham|hackernews|news\.ycombinator)\b/.test(
            hay,
          )
        ) {
          return {
            score: 76,
            benefitLevel: 'beneficial',
            tier: 'amber',
            multiplier: 0.5,
            category: 'Reading / News',
            reason: 'Informative reading or deep-tech commentary — 0.5x drain.',
            engine: 'heuristic',
          }
        }
        return {
          score: 52,
          benefitLevel: 'balanced',
          tier: 'amber',
          multiplier: 1.0,
          category: 'General Web',
          reason: 'Neutral web browsing — normal 1.0x drain.',
          engine: 'heuristic',
        }
      }

      server.middlewares.use('/api/ai-evaluate-page', async (req, res) => {
        if (handlePreflight(req, res)) return
        if (req.method !== 'POST') {
          res.statusCode = 405
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: 'Use POST' }))
          return
        }
        try {
          const body = await readJsonBody<{
            url?: string
            title?: string
            description?: string
            domain?: string
          }>(req)
          const url = (body.url ?? '').trim()
          const title = (body.title ?? '').trim()
          const description = (body.description ?? '').trim().slice(0, 320)
          const domain = (body.domain ?? '').trim().toLowerCase()
          const cacheKey = `${domain}::${title.toLowerCase().slice(0, 120)}`

          const cached = pageEvalCache.get(cacheKey)
          if (cached && Date.now() - cached.cachedAt < 30 * 60 * 1000) {
            res.statusCode = 200
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify(cached.evaluation))
            return
          }

          let evaluation: PageEvaluation
          try {
            const prompt = `Evaluate this webpage for a personal anti-cheap-dopamine focus timer.
Domain: ${domain}
Title: ${title}
Description: ${description || '(none)'}
URL: ${url}

Assign:
- score (0-100): higher = more genuinely educational, productive, or enriching
- benefitLevel: "free" (study/docs/university/work tools), "beneficial" (science/history/engineering/quality journalism), "balanced" (neutral utility/edutainment/general news), or "entertainment" (anime/streaming/social scrolling/gaming/drama/memes)
- tier: "green" (if free), "amber" (if beneficial or balanced), or "red" (if entertainment)
- multiplier: 0 (free), 0.5 (beneficial), 1.0 (balanced), 2.0 (standard entertainment/anime/movies), or 2.5 (heavy cheap dopamine/reels/memes/addictive gaming)
- category: 1-3 word label
- reason: 1 crisp sentence explaining why`

            const { data } = await callGeminiJson<Omit<PageEvaluation, 'engine'>>(prompt, {
              type: 'object',
              properties: {
                score: { type: 'integer' },
                benefitLevel: { type: 'string', enum: ['free', 'beneficial', 'balanced', 'entertainment'] },
                tier: { type: 'string', enum: ['green', 'amber', 'red'] },
                multiplier: { type: 'number' },
                category: { type: 'string' },
                reason: { type: 'string' },
              },
              required: ['score', 'benefitLevel', 'tier', 'multiplier', 'category', 'reason'],
            })
            const allowedMults = [0, 0.5, 1, 2, 2.5]
            const safeMult = allowedMults.reduce((prev, curr) =>
              Math.abs(curr - Number(data.multiplier)) < Math.abs(prev - Number(data.multiplier)) ? curr : prev,
            )
            evaluation = {
              score: Math.max(0, Math.min(100, Math.round(Number(data.score) || 50))),
              benefitLevel: data.benefitLevel,
              tier: safeMult === 0 ? 'green' : data.tier,
              multiplier: safeMult,
              category: String(data.category || 'Web').slice(0, 28),
              reason: String(data.reason || 'Evaluated by Sanctuary AI.').slice(0, 180),
              engine: 'gemini',
            }
          } catch {
            evaluation = heuristicEvaluatePage(url, title, domain)
          }

          if (pageEvalCache.size >= 300) {
            const oldest = pageEvalCache.keys().next().value
            if (oldest) pageEvalCache.delete(oldest)
          }
          pageEvalCache.set(cacheKey, { evaluation, cachedAt: Date.now() })

          res.statusCode = 200
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify(evaluation))
        } catch (err) {
          res.statusCode = 500
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'Eval error' }))
        }
      })

      // 4. Chrome Extension Bridge (Heartbeat / Status / Vault Sync)
      interface ExtensionTick {
        tier: 'green' | 'amber' | 'red'
        multiplier: number
        seconds: number
        title: string
        domain: string
        url: string
        timestamp: string
      }

      interface ExtensionTabEntry {
        url: string
        title: string
        domain: string
        evaluation: PageEvaluation
        totalSec: number
        lastSeenAt: string
      }

      const bridgeState: {
        vaultStatus: {
          remainingCreditsSec: number
          isLocked: boolean
          redBlocked: boolean
          amberBlocked: boolean
          updatedAt: string | null
        }
        pendingTicks: ExtensionTick[]
        activeTab: ExtensionTabEntry | null
        recentTabs: ExtensionTabEntry[]
        lastHeartbeatAt: number
      } = {
        vaultStatus: {
          remainingCreditsSec: 480 * 60,
          isLocked: false,
          redBlocked: false,
          amberBlocked: false,
          updatedAt: null,
        },
        pendingTicks: [],
        activeTab: null,
        recentTabs: [],
        lastHeartbeatAt: 0,
      }

      server.middlewares.use('/api/extension-heartbeat', async (req, res) => {
        if (handlePreflight(req, res)) return
        if (req.method !== 'POST') {
          res.statusCode = 405
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: 'Use POST' }))
          return
        }
        try {
          const body = await readJsonBody<{
            url?: string
            title?: string
            domain?: string
            seconds?: number
            evaluation?: PageEvaluation
          }>(req)
          const nowIso = new Date().toISOString()
          const sec = Math.max(0, Math.min(60, Math.round(Number(body.seconds) || 0)))
          const domain = (body.domain ?? '').trim().toLowerCase()
          const url = (body.url ?? '').trim()
          const title = (body.title ?? domain).trim()
          const evaluation = body.evaluation
          bridgeState.lastHeartbeatAt = Date.now()

          if (evaluation && domain) {
            const existingIdx = bridgeState.recentTabs.findIndex((t) => t.domain === domain)
            const prevSec = existingIdx >= 0 ? bridgeState.recentTabs[existingIdx].totalSec : 0
            const entry: ExtensionTabEntry = {
              url,
              title,
              domain,
              evaluation,
              totalSec: prevSec + sec,
              lastSeenAt: nowIso,
            }
            bridgeState.activeTab = entry
            if (existingIdx >= 0) bridgeState.recentTabs.splice(existingIdx, 1)
            bridgeState.recentTabs.unshift(entry)
            if (bridgeState.recentTabs.length > 12) bridgeState.recentTabs.length = 12

            if (sec > 0 && Number(evaluation.multiplier) > 0) {
              bridgeState.pendingTicks.push({
                tier: evaluation.tier === 'red' ? 'red' : evaluation.tier === 'green' ? 'green' : 'amber',
                multiplier: Number(evaluation.multiplier),
                seconds: sec,
                title,
                domain,
                url,
                timestamp: nowIso,
              })
              if (bridgeState.pendingTicks.length > 100) {
                bridgeState.pendingTicks.splice(0, bridgeState.pendingTicks.length - 100)
              }
            }
          }

          res.statusCode = 200
          res.setHeader('Content-Type', 'application/json')
          res.end(
            JSON.stringify({
              ok: true,
              vaultStatus: bridgeState.vaultStatus,
            }),
          )
        } catch (err) {
          res.statusCode = 400
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'Bad heartbeat' }))
        }
      })

      server.middlewares.use('/api/extension-status', (req, res) => {
        if (handlePreflight(req, res)) return
        res.statusCode = 200
        res.setHeader('Content-Type', 'application/json')
        res.end(
          JSON.stringify({
            connected: Date.now() - bridgeState.lastHeartbeatAt < 25_000,
            vaultStatus: bridgeState.vaultStatus,
            activeTab: bridgeState.activeTab,
            recentTabs: bridgeState.recentTabs,
          }),
        )
      })

      // 5. Custom In-App Search Engine Proxy (DuckDuckGo HTML + Wikipedia fallback)
      server.middlewares.use('/api/web-search', async (req, res) => {
        if (handlePreflight(req, res)) return
        try {
          const reqUrl = new URL(req.url ?? '', 'http://localhost')
          const q = (reqUrl.searchParams.get('q') ?? '').trim()
          if (q.length < 2) {
            res.statusCode = 400
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ error: 'Query must be at least 2 characters', results: [] }))
            return
          }

          interface WebSearchResult {
            title: string
            url: string
            snippet: string
            domain: string
            suggestedMult: number
            suggestedTier: 'green' | 'amber' | 'red'
            suggestedCategory: string
          }

          const quickScore = (u: string, t: string, d: string) => {
            const hay = `${d} ${t} ${u}`.toLowerCase()
            if (
              /\b(github\.com|stackoverflow|developer\.mozilla|mdn|docs\.|wikipedia\.org|arxiv\.org|scholar\.google|khanacademy|coursera|leetcode|iium\.edu\.my)\b/.test(
                hay,
              )
            ) {
              return { mult: 0, tier: 'green' as const, category: 'Study / Docs' }
            }
            if (
              /\b(tiktok|reels|shorts|9gag|reddit\.com\/r\/memes|twitch\.tv|kick\.com|crunchyroll|netflix|disneyplus|hulu|anilist|myanimelist|mangadex|webtoons|valorant|roblox|steam|itch\.io|poki|crazygames|twitter\.com|x\.com|instagram\.com|facebook\.com)\b/.test(
                hay,
              )
            ) {
              const heavy = /\b(tiktok|reels|shorts|9gag|memes|poki|crazygames|roblox|valorant)\b/.test(hay)
              return {
                mult: heavy ? 2.5 : 2.0,
                tier: 'red' as const,
                category: heavy ? 'Cheap Dopamine' : 'Entertainment',
              }
            }
            if (
              /\b(news|substack|medium\.com|technologyreview|economist|nature\.com|science|history|philosophy|paulgraham|news\.ycombinator)\b/.test(
                hay,
              )
            ) {
              return { mult: 0.5, tier: 'amber' as const, category: 'Reading / News' }
            }
            return { mult: 1.0, tier: 'amber' as const, category: 'General Web' }
          }

          const extractDdgTarget = (rawHref: string): string => {
            const decoded = decodeEntities(rawHref)
            if (decoded.includes('uddg=')) {
              try {
                const parsed = new URL(decoded.startsWith('//') ? `https:${decoded}` : decoded)
                const real = parsed.searchParams.get('uddg')
                if (real && /^https?:\/\//i.test(real)) return real
              } catch {
                // fallback below
              }
            }
            if (decoded.startsWith('//')) return `https:${decoded}`
            return decoded
          }

          const results: WebSearchResult[] = []
          const seen = new Set<string>()

          const pushResult = (title: string, rawUrl: string, snippet: string) => {
            const cleanUrl = rawUrl.trim()
            if (!/^https?:\/\//i.test(cleanUrl)) return
            const normalized = cleanUrl.replace(/#.*$/, '')
            if (seen.has(normalized)) return
            let domain = ''
            try {
              domain = new URL(cleanUrl).hostname.replace(/^www\./i, '').toLowerCase()
            } catch {
              return
            }
            if (!domain || isAllowedPublicHttpUrl(cleanUrl) === null) return
            seen.add(normalized)
            const sc = quickScore(cleanUrl, title, domain)
            results.push({
              title: stripTags(title).slice(0, 140),
              url: cleanUrl,
              snippet: stripTags(snippet).slice(0, 240),
              domain,
              suggestedMult: sc.mult,
              suggestedTier: sc.tier,
              suggestedCategory: sc.category,
            })
          }

          const [ddgRes, wikiRes] = await Promise.allSettled([
            fetchText(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`, 9000),
            fetchJson<{
              query?: { search?: { title?: string; snippet?: string; pageid?: number }[] }
            }>(
              `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
                q,
              )}&srlimit=5&format=json&utf8=1`,
              7000,
            ),
          ])

          if (ddgRes.status === 'fulfilled') {
            const html = ddgRes.value
            const blocks = html.split(/class="result\s+results_links/i).slice(1)
            for (const block of blocks) {
              if (results.length >= 14) break
              const linkMatch = block.match(/class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i)
              if (!linkMatch) continue
              const targetUrl = extractDdgTarget(linkMatch[1])
              const title = linkMatch[2]
              const snippetMatch = block.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/a>/i)
              pushResult(title, targetUrl, snippetMatch?.[1] ?? '')
            }
          }

          if (wikiRes.status === 'fulfilled' && Array.isArray(wikiRes.value.query?.search)) {
            for (const item of wikiRes.value.query.search) {
              if (!item.title) continue
              const wikiUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(
                item.title.replace(/\s+/g, '_'),
              )}`
              pushResult(`${item.title} — Wikipedia`, wikiUrl, item.snippet ?? '')
            }
          }

          res.statusCode = 200
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ query: q, results: results.slice(0, 16) }))
        } catch (err) {
          res.statusCode = 502
          res.setHeader('Content-Type', 'application/json')
          res.end(
            JSON.stringify({
              error: err instanceof Error ? err.message : 'Search failed',
              results: [],
            }),
          )
        }
      })

      // 6. PC <-> Phone LAN Live Sync Endpoints (/api/lan-info & /api/hub-state)
      const syncStateFile = path.resolve(process.cwd(), '.sanctuary-sync-state.json')
      let persistedHubSync: { state: unknown; updatedAt: string | null } = {
        state: null,
        updatedAt: null,
      }
      try {
        if (fs.existsSync(syncStateFile)) {
          const parsed = JSON.parse(fs.readFileSync(syncStateFile, 'utf8')) as {
            state?: unknown
            updatedAt?: string | null
          }
          if (parsed && typeof parsed === 'object' && parsed.state) {
            persistedHubSync = {
              state: parsed.state,
              updatedAt: parsed.updatedAt || new Date().toISOString(),
            }
          }
        }
      } catch {
        // ignore corrupted cache
      }

      const detectLanIpv4 = (): string => {
        const nets = os.networkInterfaces()
        let fallback = '127.0.0.1'
        for (const name of Object.keys(nets)) {
          if (/vethernet|virtual|loopback|docker/i.test(name)) continue
          for (const iface of nets[name] ?? []) {
            if (iface.family === 'IPv4' && !iface.internal && !iface.address.startsWith('169.254.')) {
              if (iface.address.startsWith('192.168.')) return iface.address
              fallback = iface.address
            }
          }
        }
        return fallback
      }

      server.middlewares.use('/api/lan-info', (req, res) => {
        if (handlePreflight(req, res)) return
        const ip = detectLanIpv4()
        res.statusCode = 200
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify({ ip, lanUrl: `http://${ip}:5173`, hasState: Boolean(persistedHubSync.state) }))
      })

      server.middlewares.use('/api/hub-state', async (req, res) => {
        if (handlePreflight(req, res)) return
        if (req.method === 'GET') {
          res.statusCode = 200
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify(persistedHubSync))
          return
        }
        if (req.method === 'POST') {
          try {
            const body = await readJsonBody<{ state?: unknown; updatedAt?: string }>(req, 8 * 1024 * 1024)
            if (!body || !body.state) {
              res.statusCode = 400
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify({ error: 'Missing state payload' }))
              return
            }
            const updatedAt = body.updatedAt || new Date().toISOString()
            persistedHubSync = { state: body.state, updatedAt }
            try {
              fs.writeFileSync(syncStateFile, JSON.stringify(persistedHubSync), 'utf8')
            } catch {
              // ignore disk write issues
            }
            res.statusCode = 200
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ ok: true, updatedAt }))
          } catch (err) {
            res.statusCode = 400
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'Invalid sync state' }))
          }
          return
        }
        res.statusCode = 405
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify({ error: 'Use GET or POST' }))
      })

      // 6b. PC <-> Phone Book AI Art Sync (/api/book-arts)
      const bookArtsDir = path.resolve(process.cwd(), '.sanctuary-book-arts')
      const ensureBookArtsDir = () => {
        if (!fs.existsSync(bookArtsDir)) {
          fs.mkdirSync(bookArtsDir, { recursive: true })
        }
      }
      const safeArtId = (raw: string) => raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 100)

      server.middlewares.use('/api/book-arts', async (req, res) => {
        if (handlePreflight(req, res)) return
        ensureBookArtsDir()
        const reqPath = (req.url ?? '').split('?')[0].replace(/^\/+/, '')
        const reqUrl = new URL(req.url ?? '', 'http://localhost')

        // GET /api/book-arts -> list manifest
        if (req.method === 'GET' && !reqPath) {
          const arts: {
            bookId: string
            kind: 'image' | 'video'
            fileName: string
            mimeType: string
            updatedAt: string
            size: number
          }[] = []
          try {
            for (const f of fs.readdirSync(bookArtsDir)) {
              if (!f.endsWith('.meta.json')) continue
              try {
                const meta = JSON.parse(fs.readFileSync(path.join(bookArtsDir, f), 'utf8'))
                const binPath = path.join(bookArtsDir, `${meta.bookId}.bin`)
                if (fs.existsSync(binPath)) {
                  const stat = fs.statSync(binPath)
                  arts.push({ ...meta, size: stat.size })
                }
              } catch {
                // ignore bad meta
              }
            }
          } catch {
            // ignore
          }
          res.statusCode = 200
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ arts }))
          return
        }

        // POST /api/book-arts -> upload/upsert art (base64 JSON)
        if (req.method === 'POST' && !reqPath) {
          try {
            const body = await readJsonBody<{
              bookId?: string
              kind?: 'image' | 'video'
              fileName?: string
              mimeType?: string
              base64?: string
              updatedAt?: string
            }>(req, 32 * 1024 * 1024)
            const id = safeArtId(body.bookId ?? '')
            if (!id || !body.base64) {
              res.statusCode = 400
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify({ error: 'Missing bookId or base64 data' }))
              return
            }
            const buf = Buffer.from(body.base64, 'base64')
            const meta = {
              bookId: id,
              kind: body.kind === 'video' ? 'video' : 'image',
              fileName: body.fileName || `${id}.png`,
              mimeType: body.mimeType || (body.kind === 'video' ? 'video/mp4' : 'image/png'),
              updatedAt: body.updatedAt || new Date().toISOString(),
            }
            fs.writeFileSync(path.join(bookArtsDir, `${id}.bin`), buf)
            fs.writeFileSync(path.join(bookArtsDir, `${id}.meta.json`), JSON.stringify(meta), 'utf8')
            res.statusCode = 200
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ ok: true, bookId: id, size: buf.length }))
          } catch (err) {
            res.statusCode = 400
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'Upload failed' }))
          }
          return
        }

        const id = safeArtId(decodeURIComponent(reqPath))
        const metaPath = path.join(bookArtsDir, `${id}.meta.json`)
        const binPath = path.join(bookArtsDir, `${id}.bin`)

        if (req.method === 'DELETE' && id) {
          try { if (fs.existsSync(binPath)) fs.unlinkSync(binPath) } catch { /* ignore */ }
          try { if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath) } catch { /* ignore */ }
          res.statusCode = 200
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ ok: true }))
          return
        }

        if (req.method === 'GET' && id) {
          if (!fs.existsSync(binPath) || !fs.existsSync(metaPath)) {
            res.statusCode = 404
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ error: 'Book art not found' }))
            return
          }
          try {
            const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'))
            const buf = fs.readFileSync(binPath)
            if (reqUrl.searchParams.get('format') === 'json') {
              res.statusCode = 200
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify({ ...meta, base64: buf.toString('base64') }))
              return
            }
            res.statusCode = 200
            res.setHeader('Content-Type', meta.mimeType || 'application/octet-stream')
            res.end(buf)
          } catch (err) {
            res.statusCode = 500
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'Read failed' }))
          }
          return
        }

        res.statusCode = 405
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify({ error: 'Unsupported method' }))
      })

      server.middlewares.use('/api/extension-vault-sync', async (req, res) => {
        if (handlePreflight(req, res)) return
        if (req.method !== 'POST') {
          res.statusCode = 405
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: 'Use POST' }))
          return
        }
        try {
          const body = await readJsonBody<{
            remainingCreditsSec?: number
            isLocked?: boolean
            redBlocked?: boolean
            amberBlocked?: boolean
          }>(req)
          bridgeState.vaultStatus = {
            remainingCreditsSec: Math.max(0, Number(body.remainingCreditsSec) || 0),
            isLocked: Boolean(body.isLocked),
            redBlocked: Boolean(body.redBlocked),
            amberBlocked: Boolean(body.amberBlocked),
            updatedAt: new Date().toISOString(),
          }
          const ticks = bridgeState.pendingTicks.splice(0, bridgeState.pendingTicks.length)
          res.statusCode = 200
          res.setHeader('Content-Type', 'application/json')
          res.end(
            JSON.stringify({
              ticks,
              activeTab: bridgeState.activeTab,
              recentTabs: bridgeState.recentTabs,
              extensionConnected: Date.now() - bridgeState.lastHeartbeatAt < 25_000,
            }),
          )
        } catch (err) {
          res.statusCode = 400
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'Sync failed' }))
        }
      })
    },
  }
}

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), sanctuaryFeedsPlugin()],
  server: {
    host: true,
    port: 5173,
  },
})
