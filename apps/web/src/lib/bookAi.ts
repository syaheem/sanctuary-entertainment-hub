export interface GeneratedBookArt {
  file: File
  dataUrl: string
  mimeType: string
  model: string
}

export interface BookQuizQuestion {
  id: string
  question: string
  options: string[]
  correctIndex: number
  explanation: string
}

export interface BookQuizResponse {
  spoilerNote: string
  questions: BookQuizQuestion[]
  model?: string
}

export interface BookArcDeepRecap {
  recap: string
  sceneBullets: string[]
  model?: string
}

export interface BookArcItem {
  id: string
  name: string
  timeframe: string
  summary: string
  allegianceNotes?: string
  keyMoments?: string[]
  standoutCharacters?: string[]
  deepRecap?: BookArcDeepRecap
}

export interface BookArcsResponse {
  arcs: BookArcItem[]
  model?: string
}

export interface BookReflectionFeedback {
  insight: string
  followUpQuestion: string
  keyThemes: string[]
  model?: string
}

const MOBILE_GEMINI_KEY_STORAGE = 'sanctuary_gemini_key_v1'

export function getSavedMobileGeminiKey(): string {
  try {
    return (localStorage.getItem(MOBILE_GEMINI_KEY_STORAGE) || '').trim()
  } catch {
    return ''
  }
}

export function saveMobileGeminiKey(key: string): void {
  try {
    const trimmed = key.trim()
    if (trimmed) {
      localStorage.setItem(MOBILE_GEMINI_KEY_STORAGE, trimmed)
    } else {
      localStorage.removeItem(MOBILE_GEMINI_KEY_STORAGE)
    }
  } catch {
    // ignore storage errors
  }
}

function parseLooseJson<T>(raw: string): T {
  const stripped = raw
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
  return JSON.parse(stripped) as T
}

async function callMobileGeminiJson<T>(
  prompt: string,
  preferredModels?: string[],
  useSearch?: boolean,
): Promise<{ data: T; model: string }> {
  const apiKey = getSavedMobileGeminiKey()
  if (!apiKey) {
    throw new Error(
      'AI features on this hosted phone app need your Gemini API key. Open Budget & Lock → Mobile AI Key (saved only on your phone), or run from your PC server.',
    )
  }
  const models = preferredModels ?? ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-helium']
  let lastErr = 'Gemini API failed.'
  for (const model of models) {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          ...(useSearch ? { tools: [{ google_search: {} }] } : {}),
          generationConfig: {
            responseMimeType: 'application/json',
            ...(useSearch ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
          },
        }),
      },
    )
    if (!res.ok) {
      lastErr = `Gemini API failed (HTTP ${res.status}). Check your Mobile AI Key in Budget & Lock.`
      continue
    }
    const json = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[]
    }
    const text = json.candidates?.[0]?.content?.parts?.[0]?.text || ''
    if (text) return { data: parseLooseJson<T>(text), model }
  }
  throw new Error(lastErr)
}

async function callMobileGeminiImage(prompt: string, aspectRatio: '16:9' | '2:3'): Promise<{
  base64: string
  mimeType: string
  dataUrl: string
  model: string
}> {
  const apiKey = getSavedMobileGeminiKey()
  if (!apiKey) {
    throw new Error(
      'AI art generation on this hosted phone app needs your Gemini API key. Open Budget & Lock → Mobile AI Key (saved only on your phone), or run from your PC server.',
    )
  }
  const models = ['gemini-3-pro-image', 'gemini-3.1-flash-image-preview']
  let lastErr = 'Image generation failed.'
  for (const model of models) {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: `${prompt}\nAspect ratio: ${aspectRatio}.` }] }],
          generationConfig: { responseModalities: ['IMAGE'] },
        }),
      },
    )
    if (!res.ok) {
      lastErr = `Gemini image HTTP ${res.status}`
      continue
    }
    const json = (await res.json()) as {
      candidates?: {
        content?: {
          parts?: { inlineData?: { data?: string; mimeType?: string } }[]
        }
      }[]
    }
    const part = json.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)
    if (part?.inlineData?.data) {
      const mimeType = part.inlineData.mimeType || 'image/jpeg'
      return {
        base64: part.inlineData.data,
        mimeType,
        dataUrl: `data:${mimeType};base64,${part.inlineData.data}`,
        model,
      }
    }
  }
  throw new Error(lastErr)
}

function base64ToFile(base64: string, mimeType: string, fileName: string): File {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new File([bytes], fileName, { type: mimeType })
}

function makeArtFile(base64: string, mimeType: string, title?: string): File {
  const ext = mimeType.includes('jpeg') || mimeType.includes('jpg') ? 'jpg' : mimeType.includes('webp') ? 'webp' : 'png'
  const slug = (title || 'book-art')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40)
  return base64ToFile(base64, mimeType, `${slug || 'book-art'}-ai.${ext}`)
}

export async function generateBookArtInApp(params: {
  prompt: string
  aspectRatio?: '16:9' | '2:3'
  title?: string
}): Promise<GeneratedBookArt> {
  const aspectRatio = params.aspectRatio === '2:3' ? '2:3' : '16:9'
  try {
    const res = await fetch('/api/generate-book-art', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    })
    const ct = res.headers.get('content-type') || ''
    if (ct.includes('application/json')) {
      const data = (await res.json()) as {
        base64?: string
        mimeType?: string
        dataUrl?: string
        model?: string
        error?: string
      }
      if (!res.ok || !data.base64) {
        throw new Error(data.error || `Image generation failed (HTTP ${res.status})`)
      }
      const mimeType = data.mimeType || 'image/png'
      return {
        file: makeArtFile(data.base64, mimeType, params.title),
        dataUrl: data.dataUrl || `data:${mimeType};base64,${data.base64}`,
        mimeType,
        model: data.model || 'gemini-image',
      }
    }
  } catch (err) {
    if (err instanceof Error && !/Failed to fetch|NetworkError|Unexpected token/i.test(err.message)) {
      throw err
    }
  }

  const direct = await callMobileGeminiImage(params.prompt, aspectRatio)
  return {
    file: makeArtFile(direct.base64, direct.mimeType, params.title),
    dataUrl: direct.dataUrl,
    mimeType: direct.mimeType,
    model: direct.model,
  }
}

export async function generateBookQuiz(params: {
  title: string
  author?: string
  subjects?: string
  currentPage?: number
  totalPages?: number
}): Promise<BookQuizResponse> {
  try {
    const res = await fetch('/api/book-activity', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'quiz', ...params }),
    })
    const ct = res.headers.get('content-type') || ''
    if (ct.includes('application/json')) {
      const data = (await res.json()) as BookQuizResponse & { error?: string }
      if (!res.ok || !Array.isArray(data.questions)) {
        throw new Error(data.error || `Quiz generation failed (HTTP ${res.status})`)
      }
      return data
    }
  } catch (err) {
    if (err instanceof Error && !/Failed to fetch|NetworkError|Unexpected token/i.test(err.message)) {
      throw err
    }
  }

  const cur = Math.max(0, Number(params.currentPage) || 0)
  const tot = Math.max(1, Number(params.totalPages) || 300)
  const pct = Math.min(100, Math.round((cur / tot) * 100))
  const prompt = `Create a 4-question multiple-choice comprehension quiz for "${params.title}"${params.author ? ` by ${params.author}` : ''}. The reader is at page ${cur} of ${tot} (~${pct}%). Avoid late-book ending spoilers unless >=85%. Return strict JSON: {"spoilerNote":"...","questions":[{"id":"q1","question":"...","options":["a","b","c","d"],"correctIndex":0,"explanation":"..."}]}`
  const { data, model } = await callMobileGeminiJson<BookQuizResponse>(prompt)
  return { ...data, model }
}

function normalizeArcsResponse(raw: unknown): BookArcItem[] | null {
  let list: unknown[] | null = null
  if (Array.isArray(raw)) {
    list = raw
  } else if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>
    for (const key of ['arcs', 'chapters', 'sections', 'breakdown', 'storyArcs', 'items']) {
      if (Array.isArray(obj[key])) {
        list = obj[key] as unknown[]
        break
      }
    }
  }
  if (!list || list.length === 0) return null
  const out = list
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item, idx) => ({
      id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `ch-${idx + 1}`,
      name:
        typeof item.name === 'string' && item.name.trim()
          ? item.name.trim()
          : String(item.title ?? `Section ${idx + 1}`),
      timeframe:
        typeof item.timeframe === 'string' && item.timeframe.trim()
          ? item.timeframe.trim()
          : String(item.chapters ?? item.range ?? `Part ${idx + 1}`),
      summary:
        typeof item.summary === 'string'
          ? item.summary.trim()
          : String(item.synopsis ?? item.description ?? ''),
      allegianceNotes:
        typeof item.allegianceNotes === 'string' && item.allegianceNotes.trim()
          ? item.allegianceNotes.trim()
          : typeof item.allegiance_notes === 'string' && item.allegiance_notes.trim()
            ? item.allegiance_notes.trim()
            : undefined,
      keyMoments: Array.isArray(item.keyMoments)
        ? item.keyMoments.map(String).filter(Boolean)
        : Array.isArray(item.key_moments)
          ? item.key_moments.map(String).filter(Boolean)
          : undefined,
      standoutCharacters: Array.isArray(item.standoutCharacters)
        ? item.standoutCharacters.map(String).filter(Boolean)
        : Array.isArray(item.characters)
          ? item.characters.map(String).filter(Boolean)
          : undefined,
    }))
    .filter((a) => a.name && a.summary)
  return out.length > 0 ? out : null
}

export async function discoverBookArcs(params: {
  title: string
  author?: string
  subjects?: string
  bookBlurb?: string
  publishYear?: number
  includeSpoilers?: boolean
  detailLevel?: 'arcs' | 'chapters' | 'deep_chapters'
  currentPage?: number
  totalPages?: number
}): Promise<BookArcsResponse> {
  try {
    const res = await fetch('/api/book-activity', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'arcs', ...params }),
    })
    const ct = res.headers.get('content-type') || ''
    if (ct.includes('application/json')) {
      const data = (await res.json()) as Record<string, unknown>
      const normalized = normalizeArcsResponse(data)
      if (!res.ok || !normalized) {
        const errMsg = typeof data?.error === 'string' ? data.error : `Arc discovery failed (HTTP ${res.status})`
        throw new Error(errMsg)
      }
      return {
        arcs: normalized,
        model: typeof data.model === 'string' ? data.model : undefined,
      }
    }
  } catch (err) {
    if (err instanceof Error && !/Failed to fetch|NetworkError|Unexpected token/i.test(err.message)) {
      throw err
    }
  }

  const includeSpoilers = params.includeSpoilers !== false
  const detailLevel =
    params.detailLevel === 'arcs'
      ? 'arcs'
      : params.detailLevel === 'deep_chapters'
        ? 'deep_chapters'
        : 'chapters'
  const countText =
    detailLevel === 'deep_chapters'
      ? '20 to 26 chronological chapter-by-chapter sections covering THIS exact single book thoroughly from prologue to exact final chapter'
      : detailLevel === 'chapters'
        ? '12 to 16 chronological chapter-by-chapter sections covering THIS exact single book from prologue to exact final chapter'
        : '8 to 10 distinct chronological story arcs covering THIS exact single book from start to finish'
  const summaryLen =
    detailLevel === 'deep_chapters'
      ? '5 to 7 concrete sentences giving a full readable chapter synopsis'
      : '4 to 6 concrete sentences giving a standalone readable chapter synopsis'
  const spoilerText = includeSpoilers
    ? 'NO-TEASER / EXPLICIT ALLEGIANCES RULE: The reader already finished this book. Include FULL concrete spoilers FROM THIS BOOK ONLY. NEVER write vague teasers like "an ally betrays them" or "a key character dies". Explicitly name WHO betrays WHOM (and why), WHO stays loyal or is deceived without betraying, WHO kills WHOM, and every twist plainly.'
    : `Keep spoiler-safe up to page ${params.currentPage ?? 0} of ${params.totalPages ?? 300}.`
  const anchor = `"${params.title}"${params.author ? ` by ${params.author}` : ''}${params.publishYear ? ` (${params.publishYear})` : ''}${params.bookBlurb ? ` — Blurb: ${params.bookBlurb.slice(0, 350)}` : ''}`
  const prompt = `Use Google Search to verify the real plot of THIS SINGLE BOOK ONLY: ${anchor}.
Break it down into ${countText}. ${spoilerText}
STRICT SINGLE-BOOK BOUNDARY: Include ONLY events, characters, POVs, and twists from "${params.title}" itself — NEVER include sequels, prequels, later books in the series, or other books sharing a similar title. Stop at the exact ending of "${params.title}".
Never use vague filler. Return strict JSON: {"arcs":[{"id":"ch-1","name":"...","timeframe":"Prologue–Ch. 4","summary":"${summaryLen}","allegianceNotes":"1-2 blunt sentences explicitly naming betrayals, who stayed loyal / did NOT betray, deaths, or reveals (or empty string)","keyMoments":["specific scene 1","specific scene 2","specific scene 3","specific scene 4"],"standoutCharacters":["Name 1","Name 2"]}]}`
  const { data, model } = await callMobileGeminiJson<unknown>(
    prompt,
    ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-helium'],
    true,
  )
  const normalized = normalizeArcsResponse(data)
  if (!normalized) {
    throw new Error('AI returned an unexpected format with no chapter synopses. Please try again.')
  }
  return { arcs: normalized, model }
}

export async function getArcDeepRecap(params: {
  title: string
  author?: string
  bookBlurb?: string
  publishYear?: number
  arcName: string
  timeframe?: string
  summary?: string
  includeSpoilers?: boolean
}): Promise<BookArcDeepRecap> {
  try {
    const res = await fetch('/api/book-activity', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'arc_deep_recap', ...params }),
    })
    const ct = res.headers.get('content-type') || ''
    if (ct.includes('application/json')) {
      const data = (await res.json()) as BookArcDeepRecap & { error?: string }
      if (!res.ok || !data.recap) {
        throw new Error(data.error || `Deep recap failed (HTTP ${res.status})`)
      }
      return data
    }
  } catch (err) {
    if (err instanceof Error && !/Failed to fetch|NetworkError|Unexpected token/i.test(err.message)) {
      throw err
    }
  }

  const anchor = `"${params.title}"${params.author ? ` by ${params.author}` : ''}${params.publishYear ? ` (${params.publishYear})` : ''}`
  const prompt = `Use Google Search to verify this exact section in THIS SINGLE BOOK ONLY: "${params.arcName}"${params.timeframe ? ` (${params.timeframe})` : ''} of ${anchor}. NEVER include events or characters from sequels, prequels, or other books in the series. ${params.includeSpoilers !== false ? 'NO-TEASER RULE: The reader already finished this book. Explicitly name WHO betrays WHOM (and why), WHO stays loyal or is misled without betraying, WHO dies and WHO kills them, and every concrete twist plainly — never speak in riddles.' : 'Stay spoiler-safe to this section only.'} Return strict JSON: {"recap":"6-8 concrete sentences giving a full readable synopsis","sceneBullets":["scene 1","scene 2","scene 3","scene 4","scene 5","scene 6"]}`
  const { data, model } = await callMobileGeminiJson<BookArcDeepRecap>(
    prompt,
    ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-helium'],
    true,
  )
  return { ...data, model }
}

export async function getReflectionFeedback(params: {
  title: string
  author?: string
  reflection: string
  currentPage?: number
  totalPages?: number
}): Promise<BookReflectionFeedback> {
  try {
    const res = await fetch('/api/book-activity', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'reflection_feedback', ...params }),
    })
    const ct = res.headers.get('content-type') || ''
    if (ct.includes('application/json')) {
      const data = (await res.json()) as BookReflectionFeedback & { error?: string }
      if (!res.ok || !data.insight) {
        throw new Error(data.error || `Reflection feedback failed (HTTP ${res.status})`)
      }
      return data
    }
  } catch (err) {
    if (err instanceof Error && !/Failed to fetch|NetworkError|Unexpected token/i.test(err.message)) {
      throw err
    }
  }

  const prompt = `A reader reading "${params.title}"${params.author ? ` by ${params.author}` : ''} wrote: "${params.reflection}". Respond warmly as a concise literary companion without late-book spoilers. Return strict JSON: {"insight":"2 sentences","followUpQuestion":"1 open question","keyThemes":["Theme 1","Theme 2"]}`
  const { data, model } = await callMobileGeminiJson<BookReflectionFeedback>(prompt)
  return { ...data, model }
}
