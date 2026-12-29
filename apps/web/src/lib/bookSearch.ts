export interface BookSearchResult {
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

export const GOOGLE_FLOW_URL = 'https://labs.google/fx/tools/flow'

export interface FlowArtStyle {
  id: string
  label: string
  direction: string
}

export const FLOW_ART_STYLES: FlowArtStyle[] = [
  {
    id: 'cinematic_study',
    label: 'Cinematic Study',
    direction:
      'moody candlelit architectural library inspired by the themes of the book, dramatic volumetric window light, rich shadows, 35mm film grain, calm contemplative atmosphere, wide 16:9 composition, no text, no letters',
  },
  {
    id: 'editorial_oil',
    label: 'Editorial Oil',
    direction:
      'classical fine-art oil painting with visible impasto brushwork evoking the central metaphor of the book, deep obsidian, muted emerald, and warm antique gold palette, museum lighting, wide 16:9 frame, no text, no watermark',
  },
  {
    id: 'ghibli_watercolor',
    label: 'Watercolor Dream',
    direction:
      'hand-painted atmospheric watercolor and gouache illustration inspired by the world of the book, soft dusk skies, quiet glowing lantern light, serene reading sanctuary mood, wide 16:9 landscape, no text',
  },
  {
    id: 'obsidian_minimal',
    label: 'Obsidian Minimal',
    direction:
      'ultra-minimalist luxury editorial still life representing the essence of the book on dark matte slate stone, single sculpted light beam, subtle emerald and amber reflections, Leica studio photography, wide 16:9, no text',
  },
  {
    id: 'parchment_gold',
    label: 'Mythic Gold',
    direction:
      'ornate timeless allegorical scene inspired by the book, gilded brass astrolabe motifs, parchment shadows, atmospheric dust motes in a dark cathedral-like chamber, chiaroscuro lighting, wide 16:9, no text',
  },
  {
    id: 'ambient_loop',
    label: 'Ambient Video Loop',
    direction:
      'seamless 8-second slow ambient cinema loop inspired by the world of the book, gentle drifting dust motes and shifting volumetric light rays through rain-streaked arched windows, calm slow camera drift, rich dark tones suitable as a reading backdrop, 16:9, no text, no dialogue',
  },
]

export function buildGoogleFlowPrompt(params: {
  title: string
  author?: string
  subjects?: string[] | string
  styleId?: string
}): string {
  const style =
    FLOW_ART_STYLES.find((s) => s.id === params.styleId) ?? FLOW_ART_STYLES[0]
  const rawSubjects = Array.isArray(params.subjects)
    ? params.subjects.filter(Boolean).slice(0, 4).join(', ')
    : (params.subjects ?? '').trim()
  const authorPart = params.author ? ` by ${params.author}` : ''
  const themePart = rawSubjects ? ` Themes & motifs: ${rawSubjects}.` : ''

  return `Atmospheric sanctuary backdrop art inspired by the book "${params.title}"${authorPart}.${themePart} Visual style: ${style.direction}. Keep the center calm and low-clutter so a subtle reading timer sits cleanly over it.`
}

function normalizeBookKey(title: string, author: string): string {
  const cleanTitle = title
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]|:.*$/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
  const firstAuthor =
    (author || '')
      .toLowerCase()
      .split(/[,;&]/)[0]
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .split(/\s+/)[0] ?? ''
  return `${cleanTitle}::${firstAuthor}`
}

function stripSimpleHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

async function searchBooksDirectInBrowser(query: string): Promise<BookSearchResult[]> {
  const [itunesRes, olRes] = await Promise.allSettled([
    fetch(`https://itunes.apple.com/search?media=ebook&term=${encodeURIComponent(query)}&limit=14`).then(
      async (r) => {
        if (!r.ok) throw new Error(`iTunes HTTP ${r.status}`)
        return (await r.json()) as {
          results?: {
            trackId?: number
            trackName?: string
            artistName?: string
            artworkUrl100?: string
            releaseDate?: string
            genres?: string[]
            description?: string
          }[]
        }
      },
    ),
    fetch(
      `https://openlibrary.org/search.json?q=${encodeURIComponent(query)}&limit=14&fields=key,title,author_name,first_publish_year,number_of_pages_median,cover_i,isbn,subject`,
    ).then(async (r) => {
      if (!r.ok) throw new Error(`Open Library HTTP ${r.status}`)
      return (await r.json()) as {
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
      }
    }),
  ])

  const merged = new Map<string, BookSearchResult>()
  const upsert = (entry: BookSearchResult) => {
    if (!entry.title.trim()) return
    const key = normalizeBookKey(entry.title, entry.author)
    const existing = merged.get(key)
    if (!existing) {
      merged.set(key, entry)
      return
    }
    const betterCover =
      existing.coverUrl && existing.coverUrl.includes('mzstatic.com')
        ? existing.coverUrl
        : entry.coverUrl && entry.coverUrl.includes('mzstatic.com')
          ? entry.coverUrl
          : existing.coverUrl || entry.coverUrl
    merged.set(key, {
      ...existing,
      author: existing.author || entry.author,
      coverUrl: betterCover,
      pageCount: existing.pageCount || entry.pageCount,
      publishYear: existing.publishYear ?? entry.publishYear,
      subjects: existing.subjects.length > 0 ? existing.subjects : entry.subjects,
      description: existing.description || entry.description,
    })
  }

  if (itunesRes.status === 'fulfilled' && Array.isArray(itunesRes.value.results)) {
    for (const item of itunesRes.value.results) {
      const yearMatch = (item.releaseDate ?? '').match(/^(\d{4})/)
      upsert({
        id: `itunes_${item.trackId ?? Math.random().toString(36).slice(2, 9)}`,
        title: stripSimpleHtml(item.trackName ?? ''),
        author: stripSimpleHtml(item.artistName ?? ''),
        coverUrl: item.artworkUrl100
          ? item.artworkUrl100.replace('100x100bb', '600x600bb').replace(/^http:\/\//i, 'https://')
          : '',
        pageCount: 0,
        publishYear: yearMatch ? parseInt(yearMatch[1], 10) : null,
        subjects: (item.genres ?? []).filter((g) => g.toLowerCase() !== 'books').slice(0, 4),
        description: stripSimpleHtml(item.description ?? '').slice(0, 320),
        source: 'iTunes Books',
      })
    }
  }

  if (olRes.status === 'fulfilled' && Array.isArray(olRes.value.docs)) {
    for (const doc of olRes.value.docs) {
      const coverUrl = doc.cover_i
        ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg`
        : doc.isbn?.[0]
          ? `https://covers.openlibrary.org/b/isbn/${doc.isbn[0]}-L.jpg`
          : ''
      upsert({
        id: `ol_${(doc.key ?? '').replace(/[^a-zA-Z0-9_-]/g, '') || Math.random().toString(36).slice(2, 9)}`,
        title: (doc.title ?? '').trim(),
        author: (doc.author_name ?? []).slice(0, 2).join(', '),
        coverUrl,
        pageCount: doc.number_of_pages_median || 0,
        publishYear: doc.first_publish_year ?? null,
        subjects: (doc.subject ?? []).slice(0, 4),
        description: '',
        source: 'Open Library',
      })
    }
  }

  return [...merged.values()]
    .sort((a, b) => Number(Boolean(b.coverUrl)) - Number(Boolean(a.coverUrl)))
    .slice(0, 18)
}

export async function searchOnlineBooks(query: string): Promise<BookSearchResult[]> {
  const trimmed = query.trim()
  if (trimmed.length < 2) return []

  try {
    const res = await fetch(`/api/book-search?q=${encodeURIComponent(trimmed)}`)
    const ct = res.headers.get('content-type') || ''
    if (res.ok && ct.includes('application/json')) {
      const data = (await res.json()) as { results?: BookSearchResult[] }
      if (Array.isArray(data.results)) return data.results
    }
  } catch {
    // Static host (e.g. GitHub Pages / mobile PWA) — fall back directly to public APIs
  }

  return searchBooksDirectInBrowser(trimmed)
}
