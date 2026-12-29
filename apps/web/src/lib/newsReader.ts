import type { BenefitLevel, NewsArticle, ParsedArticleContent } from '../types'
import { classifyTopicBenefit } from './budgetEngine'

export async function fetchNewsRssFeed(
  feedUrl: string,
  feedId: string,
  defaultBenefit?: BenefitLevel,
): Promise<{ feedTitle: string; articles: NewsArticle[] }> {
  const res = await fetch(`/api/news-rss?url=${encodeURIComponent(feedUrl.trim())}`)
  const payload = await res.json()
  if (!res.ok) {
    throw new Error(payload?.error || 'Could not load news RSS feed')
  }

  const rawItems = Array.isArray(payload?.items) ? payload.items : []
  const articles: NewsArticle[] = rawItems.map((item: {
    id: string
    title: string
    link: string
    published: string
    snippet: string
    source: string
    imageUrl: string
  }) => ({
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
  const res = await fetch(`/api/article-reader?url=${encodeURIComponent(articleUrl.trim())}`)
  const payload = await res.json()
  if (!res.ok) {
    throw new Error(payload?.error || 'Could not extract article content')
  }
  return payload as ParsedArticleContent
}
