import type { ArticleBlock, BenefitLevel, NewsArticle, ParsedArticleContent } from '../types'
import { classifyTopicBenefit } from './budgetEngine'
import { isCapacitorAndroid, nativeFetchText } from './nativeEmbed'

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

function parseNewsFeedXmlClient(xml: string, feedUrl: string) {
  const isAtom = /<feed[\s>]/i.test(xml) && /<entry[\s>]/i.test(xml)
  const feedTitleRaw = xml.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]
  let fallbackHost = 'News Feed'
  try {
    fallbackHost = new URL(feedUrl).hostname.replace(/^www\./, '')
  } catch {
    // ignore
  }
  const feedTitle = feedTitleRaw ? stripTags(feedTitleRaw) : fallbackHost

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

function extractArticleClient(html: string, articleUrl: string): ParsedArticleContent {
  let urlObj: URL
  try {
    urlObj = new URL(articleUrl)
  } catch {
    return {
      title: 'Article',
      siteName: 'Web',
      leadImage: '',
      readingMinutes: 1,
      url: articleUrl,
      blocks: [],
      fallback: true,
      reason: 'Invalid article URL.',
    }
  }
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

  const articleHtml =
    html.match(/<article[\s>][\s\S]*?<\/article>/i)?.[0] ??
    html.match(/<main[\s>][\s\S]*?<\/main>/i)?.[0] ??
    html.match(/<body[\s>][\s\S]*?<\/body>/i)?.[0] ??
    html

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

  const blocks: ArticleBlock[] = []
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

export async function fetchNewsRssFeed(
  feedUrl: string,
  feedId: string,
  defaultBenefit?: BenefitLevel,
): Promise<{ feedTitle: string; articles: NewsArticle[] }> {
  const cleanUrl = feedUrl.trim()
  let payload: {
    feedTitle?: string
    items?: {
      id: string
      title: string
      link: string
      published: string
      snippet: string
      source: string
      imageUrl: string
    }[]
  }

  if (isCapacitorAndroid()) {
    const xml = await nativeFetchText(cleanUrl)
    payload = parseNewsFeedXmlClient(xml, cleanUrl)
  } else {
    const res = await fetch(`/api/news-rss?url=${encodeURIComponent(cleanUrl)}`)
    const json = await res.json()
    if (!res.ok) {
      throw new Error(json?.error || 'Could not load news RSS feed')
    }
    payload = json
  }

  const rawItems = Array.isArray(payload?.items) ? payload.items : []
  const articles: NewsArticle[] = rawItems.map((item) => ({
    ...item,
    feedId,
    benefitLevel:
      defaultBenefit ?? classifyTopicBenefit(`${item.title} ${item.source} ${item.snippet}`),
  }))

  return {
    feedTitle: String(payload?.feedTitle || 'News Feed'),
    articles,
  }
}

export async function fetchInAppArticle(articleUrl: string): Promise<ParsedArticleContent> {
  const cleanUrl = articleUrl.trim()
  if (isCapacitorAndroid()) {
    try {
      const html = await nativeFetchText(cleanUrl)
      return extractArticleClient(html, cleanUrl)
    } catch (err) {
      let host = 'Web'
      try {
        host = new URL(cleanUrl).hostname.replace(/^www\./, '')
      } catch {
        // ignore
      }
      return {
        title: host,
        siteName: host,
        leadImage: '',
        readingMinutes: 2,
        url: cleanUrl,
        blocks: [],
        fallback: true,
        reason:
          err instanceof Error
            ? `Could not extract full page (${err.message}). Displaying available summary.`
            : 'Could not extract full page.',
      }
    }
  }
  const res = await fetch(`/api/article-reader?url=${encodeURIComponent(cleanUrl)}`)
  const payload = await res.json()
  if (!res.ok) {
    throw new Error(payload?.error || 'Could not extract article content')
  }
  return payload as ParsedArticleContent
}
