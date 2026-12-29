const DEFAULT_HUB_URL = 'http://localhost:5173'
const EVAL_CACHE_TTL_MS = 30 * 60 * 1000
const TICK_SECONDS = 5

const evalCache = new Map() // url -> { evaluation, cachedAt }
let currentTabInfo = null // { tabId, url, domain, title, evaluation }
let lastVaultStatus = {
  remainingCreditsSec: 480 * 60,
  isLocked: false,
  redBlocked: false,
  amberBlocked: false,
  updatedAt: null,
}
let tickInterval = null

async function getSettings() {
  const data = await chrome.storage.local.get({
    hubUrl: DEFAULT_HUB_URL,
    paused: false,
    whitelist: [],
  })
  return {
    hubUrl: (data.hubUrl || DEFAULT_HUB_URL).replace(/\/+$/, ''),
    paused: Boolean(data.paused),
    whitelist: Array.isArray(data.whitelist) ? data.whitelist : [],
  }
}

function getDomain(urlStr) {
  try {
    return new URL(urlStr).hostname.replace(/^www\./i, '').toLowerCase()
  } catch {
    return ''
  }
}

function isSkippableUrl(urlStr, hubUrl) {
  if (!urlStr) return true
  if (!/^https?:\/\//i.test(urlStr)) return true
  const lower = urlStr.toLowerCase()
  if (lower.startsWith(hubUrl.toLowerCase())) return true
  const domain = getDomain(urlStr)
  if (domain === 'localhost' || domain === '127.0.0.1') return true
  return false
}

function updateBadgeForEval(evaluation, locked) {
  if (locked) {
    chrome.action.setBadgeText({ text: 'LOCK' })
    chrome.action.setBadgeBackgroundColor({ color: '#e11d48' })
    return
  }
  if (!evaluation) {
    chrome.action.setBadgeText({ text: '' })
    return
  }
  const m = Number(evaluation.multiplier ?? 1)
  const label = m === 0 ? '0x' : m === 0.5 ? '0.5' : `${m}x`
  const color =
    m <= 0 ? '#10b981' : m <= 0.5 ? '#059669' : m <= 1.0 ? '#d97706' : '#e11d48'
  chrome.action.setBadgeText({ text: label })
  chrome.action.setBadgeBackgroundColor({ color })
}

async function fetchTabMeta(tabId, fallbackTitle, fallbackDomain) {
  try {
    const res = await chrome.tabs.sendMessage(tabId, { type: 'GET_PAGE_META' })
    if (res && typeof res === 'object') {
      return {
        title: res.title || fallbackTitle || fallbackDomain,
        description: res.description || '',
      }
    }
  } catch {
    // Content script not injected yet
  }
  return { title: fallbackTitle || fallbackDomain, description: '' }
}

async function evaluateTabUrl(tab, forceRefresh = false) {
  const settings = await getSettings()
  const url = tab?.url || ''
  if (isSkippableUrl(url, settings.hubUrl)) {
    currentTabInfo = null
    updateBadgeForEval(null, false)
    return null
  }

  const domain = getDomain(url)
  if (settings.whitelist.includes(domain)) {
    const evalObj = {
      score: 95,
      benefitLevel: 'free',
      tier: 'green',
      multiplier: 0,
      category: 'Whitelisted',
      reason: `${domain} is whitelisted as 0x study/free.`,
    }
    currentTabInfo = { tabId: tab.id, url, domain, title: tab.title || domain, evaluation: evalObj }
    updateBadgeForEval(evalObj, false)
    chrome.tabs.sendMessage(tab.id, { type: 'CLEAR_LOCK' }).catch(() => {})
    chrome.tabs.sendMessage(tab.id, { type: 'SHOW_BADGE', evaluation: evalObj, hubUrl: settings.hubUrl }).catch(() => {})
    return evalObj
  }

  const cached = !forceRefresh ? evalCache.get(url) : null
  if (cached && Date.now() - cached.cachedAt < EVAL_CACHE_TTL_MS) {
    currentTabInfo = {
      tabId: tab.id,
      url,
      domain,
      title: tab.title || domain,
      evaluation: cached.evaluation,
    }
    applyEnforcementToTab(tab.id, cached.evaluation, settings.hubUrl)
    return cached.evaluation
  }

  const meta = await fetchTabMeta(tab.id, tab.title, domain)
  try {
    const res = await fetch(`${settings.hubUrl}/api/ai-evaluate-page`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url,
        title: meta.title,
        description: meta.description,
        domain,
      }),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const evaluation = await res.json()
    evalCache.set(url, { evaluation, cachedAt: Date.now() })
    if (evalCache.size > 300) {
      const oldest = evalCache.keys().next().value
      if (oldest) evalCache.delete(oldest)
    }
    currentTabInfo = {
      tabId: tab.id,
      url,
      domain,
      title: meta.title || tab.title || domain,
      evaluation,
    }
    applyEnforcementToTab(tab.id, evaluation, settings.hubUrl)
    return evaluation
  } catch {
    return null
  }
}

function isBlockedForEvaluation(evaluation) {
  if (!evaluation || Number(evaluation.multiplier) <= 0) return false
  if (lastVaultStatus.isLocked) return true
  if (evaluation.tier === 'red' && lastVaultStatus.redBlocked) return true
  if (evaluation.tier === 'amber' && lastVaultStatus.amberBlocked) return true
  return false
}

function applyEnforcementToTab(tabId, evaluation, hubUrl) {
  const blocked = isBlockedForEvaluation(evaluation)
  updateBadgeForEval(evaluation, blocked)
  if (blocked) {
    chrome.tabs
      .sendMessage(tabId, {
        type: 'SHOW_LOCK',
        hubUrl,
        reason: evaluation.reason,
      })
      .catch(() => {})
  } else {
    chrome.tabs.sendMessage(tabId, { type: 'CLEAR_LOCK' }).catch(() => {})
    chrome.tabs
      .sendMessage(tabId, { type: 'SHOW_BADGE', evaluation, hubUrl })
      .catch(() => {})
  }
}

async function sendHeartbeatTick(seconds) {
  const settings = await getSettings()
  if (settings.paused) return

  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true })
  if (!tab || !tab.url) return

  if (isSkippableUrl(tab.url, settings.hubUrl)) {
    updateBadgeForEval(null, false)
    return
  }

  let evaluation = currentTabInfo?.url === tab.url ? currentTabInfo.evaluation : null
  if (!evaluation) {
    evaluation = await evaluateTabUrl(tab, false)
  }
  if (!evaluation) return

  const domain = getDomain(tab.url)
  try {
    const res = await fetch(`${settings.hubUrl}/api/extension-heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: tab.url,
        title: currentTabInfo?.title || tab.title || domain,
        domain,
        seconds,
        evaluation,
      }),
    })
    if (res.ok) {
      const data = await res.json()
      if (data.vaultStatus) {
        lastVaultStatus = data.vaultStatus
      }
      applyEnforcementToTab(tab.id, evaluation, settings.hubUrl)
    }
  } catch {
    // Sanctuary app might be closed
  }
}

function ensureTicker() {
  if (tickInterval) return
  tickInterval = setInterval(() => {
    void sendHeartbeatTick(TICK_SECONDS)
  }, TICK_SECONDS * 1000)
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create('sanctuary-guard-alarm', { periodInMinutes: 0.5 })
  ensureTicker()
})

chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create('sanctuary-guard-alarm', { periodInMinutes: 0.5 })
  ensureTicker()
})

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'sanctuary-guard-alarm') {
    ensureTicker()
    void sendHeartbeatTick(0)
  }
})

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  ensureTicker()
  try {
    const tab = await chrome.tabs.get(tabId)
    await evaluateTabUrl(tab, false)
    void sendHeartbeatTick(0)
  } catch {
    // ignore closed tabs
  }
})

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.status === 'complete' && tab.active && tab.url) {
    ensureTicker()
    await evaluateTabUrl(tab, false)
    void sendHeartbeatTick(0)
  }
})

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'POPUP_STATUS') {
    ;(async () => {
      const settings = await getSettings()
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true })
      if (tab?.url && (!currentTabInfo || currentTabInfo.url !== tab.url)) {
        await evaluateTabUrl(tab, false)
      }
      try {
        const res = await fetch(`${settings.hubUrl}/api/extension-status`)
        if (res.ok) {
          const data = await res.json()
          if (data.vaultStatus) lastVaultStatus = data.vaultStatus
        }
      } catch {
        // offline
      }
      sendResponse({
        settings,
        currentTab: currentTabInfo,
        activeDomain: tab?.url ? getDomain(tab.url) : '',
        vaultStatus: lastVaultStatus,
      })
    })()
    return true
  }

  if (msg?.type === 'FORCE_REEVALUATE') {
    ;(async () => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true })
      const evalObj = tab ? await evaluateTabUrl(tab, true) : null
      sendResponse({ evaluation: evalObj, currentTab: currentTabInfo })
    })()
    return true
  }

  if (msg?.type === 'TOGGLE_WHITELIST') {
    ;(async () => {
      const domain = (msg.domain || '').toLowerCase()
      const settings = await getSettings()
      const exists = settings.whitelist.includes(domain)
      const next = exists
        ? settings.whitelist.filter((d) => d !== domain)
        : [...settings.whitelist, domain]
      await chrome.storage.local.set({ whitelist: next })
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true })
      if (tab) await evaluateTabUrl(tab, true)
      sendResponse({ whitelist: next, currentTab: currentTabInfo })
    })()
    return true
  }

  if (msg?.type === 'TOGGLE_PAUSE') {
    ;(async () => {
      const settings = await getSettings()
      const paused = !settings.paused
      await chrome.storage.local.set({ paused })
      sendResponse({ paused })
    })()
    return true
  }

  return false
})

ensureTicker()
