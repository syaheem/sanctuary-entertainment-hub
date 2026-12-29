import type { BenefitLevel } from '../types'

export interface ContentValueReport {
  score: number // 0 - 100
  benefitLevel: BenefitLevel // 'beneficial' | 'balanced' | 'entertainment'
  multiplier: number // 0.5 | 1.0 | 2.0 | 2.5
  reason: string
  signals: string[]
}

const HIGH_VALUE_KEYWORDS: { term: string; weight: number; tag: string; generic?: boolean }[] = [
  // Deep learning & generic explainer terms (blocked from boosting pure gaming/drama)
  { term: 'tutorial', weight: 18, tag: 'Tutorial', generic: true },
  { term: 'guide', weight: 14, tag: 'Guide', generic: true },
  { term: 'how to', weight: 14, tag: 'How-To', generic: true },
  { term: 'explained', weight: 16, tag: 'Explainer', generic: true },
  { term: 'deep dive', weight: 18, tag: 'Deep Dive', generic: true },
  { term: 'breakdown', weight: 14, tag: 'Breakdown', generic: true },
  { term: 'lessons', weight: 14, tag: 'Learning', generic: true },
  { term: 'tips', weight: 12, tag: 'Tips', generic: true },
  { term: 'analysis', weight: 16, tag: 'Analysis', generic: true },
  { term: 'documentary', weight: 20, tag: 'Documentary' },
  { term: 'lecture', weight: 22, tag: 'Lecture' },
  { term: 'course', weight: 18, tag: 'Course' },
  { term: 'research', weight: 18, tag: 'Research' },
  { term: 'how it works', weight: 16, tag: 'Mechanics' },
  { term: 'book summary', weight: 18, tag: 'Books' },
  { term: 'interview', weight: 10, tag: 'Interview' },
  { term: 'paper', weight: 12, tag: 'Research' },

  // Productivity, Neuroscience & Self-Improvement
  { term: 'dopamine', weight: 20, tag: 'Neuroscience' },
  { term: 'habits', weight: 18, tag: 'Habits' },
  { term: 'habit', weight: 16, tag: 'Habits' },
  { term: 'productivity', weight: 20, tag: 'Productivity' },
  { term: 'productive', weight: 18, tag: 'Productivity' },
  { term: 'discipline', weight: 18, tag: 'Discipline' },
  { term: 'focus', weight: 16, tag: 'Focus' },
  { term: 'neuroscience', weight: 20, tag: 'Neuroscience' },
  { term: 'brain', weight: 12, tag: 'Neuroscience' },
  { term: 'mindset', weight: 15, tag: 'Mindset' },
  { term: 'routine', weight: 14, tag: 'Routine' },
  { term: 'self improvement', weight: 18, tag: 'Growth' },
  { term: 'self-improvement', weight: 18, tag: 'Growth' },
  { term: 'mental health', weight: 16, tag: 'Health' },
  { term: 'anxiety', weight: 12, tag: 'Mental Health' },
  { term: 'stress', weight: 12, tag: 'Health' },
  { term: 'sleep', weight: 14, tag: 'Health' },
  { term: 'attention', weight: 14, tag: 'Focus' },
  { term: 'rewire', weight: 14, tag: 'Habits' },
  { term: 'addiction', weight: 14, tag: 'Health' },
  { term: 'scrolling', weight: 12, tag: 'Focus' },
  { term: 'studying', weight: 16, tag: 'Study' },
  { term: 'study', weight: 14, tag: 'Study' },
  { term: 'learning', weight: 15, tag: 'Learning' },
  { term: 'memory', weight: 14, tag: 'Learning' },
  { term: 'career', weight: 14, tag: 'Career' },
  { term: 'tj power', weight: 20, tag: 'Neuroscience' },
  { term: 'huberman', weight: 18, tag: 'Neuroscience' },
  { term: 'cal newport', weight: 18, tag: 'Focus' },
  { term: 'james clear', weight: 18, tag: 'Habits' },
  { term: 'ali abdaal', weight: 14, tag: 'Productivity' },

  // Science, Engineering & Tech
  { term: 'science', weight: 15, tag: 'Science' },
  { term: 'physics', weight: 18, tag: 'Physics' },
  { term: 'quantum', weight: 18, tag: 'Science' },
  { term: 'mathematics', weight: 18, tag: 'Math' },
  { term: 'math', weight: 14, tag: 'Math' },
  { term: 'engineering', weight: 16, tag: 'Engineering' },
  { term: 'programming', weight: 18, tag: 'Coding' },
  { term: 'coding', weight: 16, tag: 'Coding' },
  { term: 'software', weight: 14, tag: 'Software' },
  { term: 'linux', weight: 16, tag: 'Systems' },
  { term: 'artificial intelligence', weight: 15, tag: 'AI' },
  { term: ' ai ', weight: 12, tag: 'AI' },
  { term: 'biology', weight: 15, tag: 'Biology' },
  { term: 'climate', weight: 14, tag: 'Climate' },
  { term: 'veritasium', weight: 16, tag: 'Science' },
  { term: 'kurzgesagt', weight: 16, tag: 'Science' },
  { term: 'mit technology', weight: 16, tag: 'Deep Tech' },
  { term: 'hacker news', weight: 12, tag: 'Tech Depth' },

  // Finance, History, Philosophy, Wisdom
  { term: 'economics', weight: 16, tag: 'Economics' },
  { term: 'personal finance', weight: 18, tag: 'Finance' },
  { term: 'finance', weight: 15, tag: 'Finance' },
  { term: 'investing', weight: 16, tag: 'Finance' },
  { term: 'business', weight: 12, tag: 'Business' },
  { term: 'entrepreneur', weight: 14, tag: 'Business' },
  { term: 'startup', weight: 14, tag: 'Startup' },
  { term: 'history', weight: 14, tag: 'History' },
  { term: 'art history', weight: 12, tag: 'Art History' },
  { term: 'philosophy', weight: 16, tag: 'Philosophy' },
  { term: 'psychology', weight: 16, tag: 'Psychology' },
  { term: 'geopolitics', weight: 16, tag: 'World Affairs' },
  { term: 'mythology', weight: 10, tag: 'Mythology' },
  { term: 'greek', weight: 5, tag: 'Culture' },
  { term: 'roman', weight: 8, tag: 'History' },
  { term: 'ancient', weight: 8, tag: 'History' },
  { term: 'civilization', weight: 10, tag: 'History' },
  { term: 'empire', weight: 8, tag: 'History' },
  { term: 'geography', weight: 12, tag: 'Geography' },
  { term: 'culture', weight: 10, tag: 'Culture' },
  { term: 'literature', weight: 12, tag: 'Literature' },
  { term: 'full story', weight: 5, tag: 'Storytelling' },
  { term: 'story of', weight: 5, tag: 'Storytelling' },
  { term: 'timeline', weight: 8, tag: 'History' },
  { term: 'world war', weight: 12, tag: 'History' },
  { term: 'medieval', weight: 8, tag: 'History' },
  { term: 'evolution', weight: 12, tag: 'Science' },
  { term: 'astronomy', weight: 14, tag: 'Astronomy' },
  { term: 'space', weight: 10, tag: 'Space' },
  { term: 'architecture', weight: 10, tag: 'Architecture' },
  { term: 'biography', weight: 10, tag: 'Biography' },
  { term: 'origins', weight: 8, tag: 'History' },
  { term: 'islam', weight: 16, tag: 'Wisdom' },
  { term: 'quran', weight: 18, tag: 'Wisdom' },
  { term: 'tafsir', weight: 18, tag: 'Wisdom' },
  { term: 'wisdom', weight: 14, tag: 'Wisdom' },
  { term: 'health', weight: 12, tag: 'Health' },
]

const CHEAP_DOPAMINE_KEYWORDS: { term: string; weight: number; tag: string; strong?: boolean }[] = [
  // Gaming & Ranking formats
  { term: 'btd6', weight: 28, tag: 'Gaming', strong: true },
  { term: 'bloons', weight: 26, tag: 'Gaming', strong: true },
  { term: 'paragon', weight: 24, tag: 'Gaming', strong: true },
  { term: 'minecraft', weight: 24, tag: 'Gaming', strong: true },
  { term: 'roblox', weight: 26, tag: 'Gaming', strong: true },
  { term: 'fortnite', weight: 26, tag: 'Gaming', strong: true },
  { term: 'valorant', weight: 24, tag: 'Gaming', strong: true },
  { term: 'league of legends', weight: 24, tag: 'Gaming', strong: true },
  { term: 'elden ring', weight: 22, tag: 'Gaming', strong: true },
  { term: 'genshin', weight: 24, tag: 'Gaming', strong: true },
  { term: 'gta', weight: 22, tag: 'Gaming', strong: true },
  { term: 'call of duty', weight: 24, tag: 'Gaming', strong: true },
  { term: 'gameplay', weight: 22, tag: 'Gameplay', strong: true },
  { term: 'playthrough', weight: 22, tag: 'Gameplay', strong: true },
  { term: 'walkthrough', weight: 18, tag: 'Gaming', strong: true },
  { term: 'speedrun', weight: 20, tag: 'Gaming', strong: true },
  { term: 'tower defense', weight: 22, tag: 'Gaming', strong: true },
  { term: 'ranks every', weight: 22, tag: 'Ranking', strong: true },
  { term: 'ranking', weight: 18, tag: 'Ranking', strong: true },
  { term: 'tier list', weight: 24, tag: 'Tier List', strong: true },
  { term: 'clutch', weight: 20, tag: 'Gaming', strong: true },
  { term: 'montage', weight: 20, tag: 'Gaming', strong: true },
  { term: '100 days', weight: 22, tag: 'Challenge', strong: true },
  { term: 'modded', weight: 16, tag: 'Gaming', strong: true },
  { term: 'nerf', weight: 14, tag: 'Gaming' },
  { term: 'meta build', weight: 16, tag: 'Gaming' },
  { term: 'hbomb', weight: 18, tag: 'Gaming', strong: true },

  // Pure entertainment, drama, hype
  { term: 'prank', weight: 32, tag: 'Prank', strong: true },
  { term: 'drama', weight: 28, tag: 'Drama', strong: true },
  { term: 'gossip', weight: 30, tag: 'Gossip', strong: true },
  { term: 'celebrity', weight: 26, tag: 'Celebrity', strong: true },
  { term: 'meme', weight: 26, tag: 'Meme', strong: true },
  { term: 'try not to laugh', weight: 34, tag: 'Pure Fun', strong: true },
  { term: 'compilation', weight: 24, tag: 'Compilation', strong: true },
  { term: 'funny moments', weight: 28, tag: 'Comedy', strong: true },
  { term: 'fails', weight: 26, tag: 'Pure Fun', strong: true },
  { term: 'reaction', weight: 20, tag: 'Reaction', strong: true },
  { term: 'reacts', weight: 20, tag: 'Reaction', strong: true },
  { term: 'roast', weight: 24, tag: 'Roast', strong: true },
  { term: 'trapdoor', weight: 28, tag: 'Stunt', strong: true },
  { term: 'gone wrong', weight: 28, tag: 'Clickbait', strong: true },
  { term: 'exposed', weight: 24, tag: 'Drama', strong: true },
  { term: 'shocking', weight: 16, tag: 'Clickbait' },
  { term: 'reality tv', weight: 28, tag: 'Reality TV', strong: true },
  { term: 'unboxing', weight: 18, tag: 'Consumer', strong: true },
  { term: 'challenge', weight: 22, tag: 'Challenge', strong: true },
  { term: 'anime', weight: 18, tag: 'Anime', strong: true },
  { term: 'manga', weight: 16, tag: 'Manga', strong: true },
  { term: 'recap', weight: 14, tag: 'Recap' },
  { term: 'box office', weight: 22, tag: 'Pop Culture', strong: true },
  { term: 'hollywood', weight: 20, tag: 'Pop Culture', strong: true },
  { term: 'trailer', weight: 18, tag: 'Trailer', strong: true },
  { term: 'netflix', weight: 16, tag: 'Pop Culture', strong: true },
  { term: 'vlog', weight: 18, tag: 'Vlog', strong: true },
  { term: 'mrbeast', weight: 26, tag: 'Pure Fun', strong: true },
  { term: 'dude perfect', weight: 24, tag: 'Stunt', strong: true },
  { term: 'insane', weight: 10, tag: 'Hype Hook' },
  { term: 'crazy', weight: 10, tag: 'Hype Hook' },
  { term: 'destroyed', weight: 14, tag: 'Clickbait' },
  { term: 'secret they', weight: 16, tag: 'Clickbait' },
  { term: 'illegal', weight: 8, tag: 'Hype Hook' },
  { term: 'weird', weight: 6, tag: 'Curiosity Hook' },
  { term: 'bizarre', weight: 8, tag: 'Curiosity Hook' },
]

export function evaluateContentValue(input: {
  title: string
  source?: string
  snippet?: string
  tags?: string[]
  isShort?: boolean
  category?: string
  durationSeconds?: number
  channelDefault?: BenefitLevel
  userFocusTopics?: string[]
}): ContentValueReport {
  const rawTitle = input.title || ''
  const primaryText = ` ${rawTitle} ${input.source ?? ''} `.toLowerCase()
  const secondaryText = ` ${input.snippet ?? ''} ${(input.tags ?? []).join(' ')} `.toLowerCase()

  let score = 50
  const positiveSignals: string[] = []
  const negativeSignals: string[] = []

  // Category classification: split hard Gaming vs soft entertainment (Comedy/Entertainment/etc.)
  const cat = (input.category ?? '').trim()
  const isHardGamingCategory = /^(Gaming)$/i.test(cat)
  const isSoftEntertainmentCategory = /^(Comedy|Entertainment|Film & Animation|Pets & Animals|Sports)$/i.test(cat)
  const isEduCategory = /^(Education|Science & Technology|Howto & Style)$/i.test(cat)
  const isNewsCategory = /^(News & Politics|Nonprofits & Activism)$/i.test(cat)

  // Check strong gaming/prank/drama/stunt signals in title/channel
  let isHardTimeSink = isHardGamingCategory
  for (const kw of CHEAP_DOPAMINE_KEYWORDS) {
    if (kw.strong && primaryText.includes(kw.term)) {
      isHardTimeSink = true
      break
    }
  }

  // Channel baseline influence (ignored if an individual video is clearly a hard time sink)
  if (input.channelDefault === 'beneficial' && !isHardTimeSink) {
    score += 10
  } else if (input.channelDefault === 'entertainment') {
    score -= 12
  }

  // Category scoring
  if (isEduCategory && !isHardTimeSink) {
    score += 22
    positiveSignals.push(cat)
  } else if (isNewsCategory) {
    score += 10
    positiveSignals.push('Current Affairs')
  } else if (isHardGamingCategory) {
    score -= 24
    negativeSignals.push(cat)
  } else if (isSoftEntertainmentCategory) {
    score -= 10
    negativeSignals.push(cat)
  }

  // Cheap-dopamine / gaming / clickbait keywords (primary full weight, secondary half weight)
  let negTotal = 0
  for (const kw of CHEAP_DOPAMINE_KEYWORDS) {
    const inPrimary = primaryText.includes(kw.term)
    const inSecondary = !inPrimary && secondaryText.includes(kw.term)
    if (inPrimary || inSecondary) {
      const delta = inPrimary ? kw.weight : Math.round(kw.weight * 0.45)
      if (negTotal < 46) {
        score -= delta
        negTotal += delta
      }
      if (!negativeSignals.includes(kw.tag) && negativeSignals.length < 3) {
        negativeSignals.push(kw.tag)
      }
    }
  }

  // High-value depth keywords:
  // - Block generic tutorial/guide/explainer tags from boosting hard gaming/time-sinks OR soft entertainment spam.
  // - Still allow genuine cultural/historical/mythology/educational topics in soft entertainment categories (e.g. Comedy).
  const posCap = isSoftEntertainmentCategory ? 20 : 38
  let posTotal = 0
  for (const kw of HIGH_VALUE_KEYWORDS) {
    if (kw.generic && (isHardTimeSink || isSoftEntertainmentCategory)) continue
    const inPrimary = primaryText.includes(kw.term)
    const inSecondary = !inPrimary && !isHardTimeSink && secondaryText.includes(kw.term)
    if (inPrimary || inSecondary) {
      const delta = inPrimary ? kw.weight : Math.round(kw.weight * 0.45)
      const applied = Math.min(delta, posCap - posTotal)
      if (applied > 0) {
        score += applied
        posTotal += applied
      }
      if (!positiveSignals.includes(kw.tag) && positiveSignals.length < 3) {
        positiveSignals.push(kw.tag)
      }
    }
  }

  const isSoftEdutainment = isSoftEntertainmentCategory && !isHardTimeSink && posTotal > 0

  // Personal focus topics boost (only if NOT a hard time sink)
  if (!isHardTimeSink) {
    const focusTopics = input.userFocusTopics ?? []
    for (const topic of focusTopics) {
      const clean = topic.trim().toLowerCase()
      if (!clean) continue
      const tokens = clean.split(/[\s&/,]+/).filter((t) => t.length >= 3)
      if (tokens.some((tok) => primaryText.includes(tok))) {
        score += isSoftEntertainmentCategory ? 6 : 14
        if (!positiveSignals.includes('Matches Goal') && positiveSignals.length < 3) {
          positiveSignals.unshift('Matches Goal')
        }
        break
      }
    }
  }

  // Excessive ALL-CAPS shouting detection
  const letters = rawTitle.replace(/[^a-zA-Z]/g, '')
  if (letters.length >= 10) {
    const upper = rawTitle.replace(/[^A-Z]/g, '').length
    if (upper / letters.length >= 0.45) {
      score -= 10
      negativeSignals.push('Loud Caps')
    }
  }

  // Excessive punctuation hooks
  if (/[!?]{2,}/.test(rawTitle)) {
    score -= 8
    negativeSignals.push('Hype Punctuation')
  }

  // DIRECTIONAL DURATION WEIGHTING:
  // Long + good => BIG bonus | Long + bad => BIG penalty | Neutral / Soft Edutainment => NO blind length bias!
  const rawQualityDelta = score - 50
  const dur = input.durationSeconds ?? 0
  const mins = dur / 60

  if (input.isShort || (dur > 0 && dur <= 65)) {
    score -= 18
    if (!negativeSignals.includes('Short Form') && negativeSignals.length < 3) {
      negativeSignals.push('Short Form')
    }
  } else if (mins >= 10 && !isSoftEdutainment) {
    const mRounded = Math.round(mins)
    if (rawQualityDelta >= 12) {
      // Long AND genuinely beneficial
      const bonus = mins >= 45 ? 20 : mins >= 20 ? 15 : 10
      score += bonus
      const tag = mins >= 45 ? `Deep Dive ${mRounded}m` : `Deep Study ${mRounded}m`
      if (positiveSignals.length < 3) positiveSignals.push(tag)
    } else if (rawQualityDelta <= -12) {
      // Long AND low-value / gaming / time-sink => major time sink!
      const penalty = mins >= 45 ? 25 : mins >= 20 ? 18 : 12
      score -= penalty
      const tag = mins >= 45 ? `Time Sink ${mRounded}m` : `Long Distraction ${mRounded}m`
      if (negativeSignals.length < 3) negativeSignals.push(tag)
    }
    // Neutral (-11..+11) videos get NO blind duration modifier
  }

  // Edutainment guard: comedy/entertainment wrapped knowledge lands cleanly in Balanced (45-65)
  if (isSoftEdutainment && !(input.isShort || (dur > 0 && dur <= 65))) {
    score = Math.max(45, Math.min(65, score))
  }

  const clamped = Math.max(5, Math.min(98, Math.round(score)))

  let benefitLevel: BenefitLevel
  let multiplier: number
  let reason: string

  if (clamped >= 68) {
    benefitLevel = 'beneficial'
    multiplier = 0.5
    reason =
      positiveSignals.length > 0
        ? `High value (${positiveSignals.slice(0, 3).join(' · ')}) — half drain`
        : 'Substantial learning value — half drain'
  } else if (clamped >= 42) {
    benefitLevel = 'balanced'
    multiplier = 1.0
    const mixedLabels = [...positiveSignals.slice(0, 1), ...negativeSignals.slice(0, 1)]
    reason =
      mixedLabels.length > 0
        ? `Mixed value (${mixedLabels.join(' · ')}) — normal drain`
        : 'Balanced leisure / general update — normal drain'
  } else if (clamped >= 22) {
    benefitLevel = 'entertainment'
    multiplier = 2.0
    reason =
      negativeSignals.length > 0
        ? `Entertainment (${negativeSignals.slice(0, 2).join(' · ')}) — 2x fast drain`
        : 'Pure entertainment format — eats budget 2x faster'
  } else {
    benefitLevel = 'entertainment'
    multiplier = 2.5
    reason =
      negativeSignals.length > 0
        ? `Major time sink (${negativeSignals.slice(0, 2).join(' · ')}) — 2.5x drain`
        : 'Heavy low-value time sink — eats budget 2.5x faster'
  }

  const signals =
    benefitLevel === 'beneficial'
      ? positiveSignals.slice(0, 3)
      : benefitLevel === 'entertainment'
        ? negativeSignals.slice(0, 3)
        : [...positiveSignals.slice(0, 1), ...negativeSignals.slice(0, 1)]

  return { score: clamped, benefitLevel, multiplier, reason, signals }
}

const TOPIC_BUCKETS: { label: string; query: string; terms: string[] }[] = [
  {
    label: 'AI & Software Engineering',
    query: 'artificial intelligence OR software engineering',
    terms: ['ai', 'programming', 'coding', 'code', 'software', 'developer', 'linux', 'tech', 'computer', 'fireship', 'ml', 'data science', 'python', 'javascript', 'open source'],
  },
  {
    label: 'Science & Physics',
    query: 'science OR physics OR space discovery',
    terms: ['science', 'physics', 'space', 'astronomy', 'biology', 'chemistry', 'veritasium', 'kurzgesagt', 'vsauce', 'engineering', 'experiment', 'math', 'quantum', 'nature'],
  },
  {
    label: 'Finance & Economics',
    query: 'economics OR personal finance OR investing',
    terms: ['finance', 'investing', 'stock', 'economy', 'economics', 'money', 'crypto', 'market', 'wealth', 'business', 'startup', 'entrepreneur'],
  },
  {
    label: 'World Affairs & Geopolitics',
    query: 'world news OR geopolitics OR global policy',
    terms: ['geopolitics', 'news', 'world', 'politics', 'policy', 'global', 'international', 'war', 'diplomacy', 'climate'],
  },
  {
    label: 'History & Philosophy',
    query: 'history OR philosophy OR psychology research',
    terms: ['history', 'philosophy', 'psychology', 'stoic', 'mindset', 'documentary', 'culture', 'books', 'literature', 'essay'],
  },
  {
    label: 'Health & Human Performance',
    query: 'health science OR nutrition OR fitness research',
    terms: ['health', 'fitness', 'workout', 'nutrition', 'sleep', 'medicine', 'neuroscience', 'longevity', 'wellness', 'doctor'],
  },
  {
    label: 'Design & Technology',
    query: 'consumer technology OR product design',
    terms: ['design', 'ui', 'ux', 'product', 'hardware', 'apple', 'android', 'mkbhd', 'gadget', 'architecture', 'creative'],
  },
]

export function extractInterestTopics(
  channels: { title: string; description?: string }[],
  likedTitles: string[] = [],
): string[] {
  const corpus = [
    ...channels.map((c) => `${c.title} ${c.description ?? ''}`),
    ...likedTitles,
  ]
    .join(' ')
    .toLowerCase()

  const scored = TOPIC_BUCKETS.map((bucket) => {
    let hits = 0
    for (const term of bucket.terms) {
      if (corpus.includes(term)) hits += 1
    }
    return { label: bucket.label, hits }
  })
    .filter((x) => x.hits > 0)
    .sort((a, b) => b.hits - a.hits)
    .slice(0, 4)
    .map((x) => x.label)

  if (scored.length === 0) {
    return ['AI & Software Engineering', 'Science & Physics', 'Finance & Economics']
  }
  return scored
}

export function buildGoogleNewsFeedUrl(topic: string): string {
  const bucket = TOPIC_BUCKETS.find((b) => b.label.toLowerCase() === topic.toLowerCase())
  const q = bucket ? bucket.query : topic.trim()
  return `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`
}
