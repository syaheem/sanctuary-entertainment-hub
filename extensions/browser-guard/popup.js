function formatDuration(sec) {
  const safe = Math.max(0, Math.floor(sec || 0))
  const h = Math.floor(safe / 3600)
  const m = Math.floor((safe % 3600) / 60)
  const s = safe % 60
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`
  return `${m}:${String(s).padStart(2, '0')}`
}

let activeDomain = ''
let hubUrl = 'http://localhost:5173'

function render(state) {
  hubUrl = state?.settings?.hubUrl || 'http://localhost:5173'
  activeDomain = state?.activeDomain || ''

  const vault = state?.vaultStatus
  const timeEl = document.getElementById('vault-time')
  const statusEl = document.getElementById('vault-status')
  if (vault && vault.updatedAt) {
    timeEl.textContent = formatDuration(vault.remainingCreditsSec)
    if (vault.isLocked) {
      statusEl.textContent = 'Locked'
      statusEl.className = 'pill pill-red'
    } else {
      statusEl.textContent = state?.settings?.paused ? 'Paused' : 'Live'
      statusEl.className = state?.settings?.paused ? 'pill pill-amber' : 'pill pill-green'
    }
  } else {
    timeEl.textContent = 'Offline'
    statusEl.textContent = 'Open Hub'
    statusEl.className = 'pill pill-amber'
  }

  const pauseBtn = document.getElementById('btn-pause')
  pauseBtn.textContent = state?.settings?.paused ? 'Resume Guard' : 'Pause Guard'

  const wlBtn = document.getElementById('btn-whitelist')
  const isWhitelisted = (state?.settings?.whitelist || []).includes(activeDomain)
  wlBtn.textContent = isWhitelisted ? 'Remove 0x' : 'Whitelist (0x)'
  wlBtn.disabled = !activeDomain

  const tab = state?.currentTab
  const titleEl = document.getElementById('site-title')
  const metaEl = document.getElementById('site-meta')
  const reasonEl = document.getElementById('site-reason')
  const pillEl = document.getElementById('mult-pill')

  if (!tab || !tab.evaluation) {
    titleEl.textContent = activeDomain || 'Sanctuary / System Tab'
    metaEl.textContent = 'Not draining timer'
    reasonEl.textContent = 'Open any website to let Sanctuary AI score its value and drain rate.'
    pillEl.textContent = '0x'
    pillEl.className = 'pill pill-green'
    return
  }

  const ev = tab.evaluation
  const mult = Number(ev.multiplier ?? 1)
  titleEl.textContent = tab.title || tab.domain
  metaEl.textContent = `${tab.domain} · Score ${ev.score}/100 · ${ev.category || 'Web'}`
  reasonEl.textContent = ev.reason || ''
  pillEl.textContent = `${mult}x`
  pillEl.className =
    mult <= 0.5 ? 'pill pill-green' : mult <= 1.0 ? 'pill pill-amber' : 'pill pill-red'
}

function refresh() {
  chrome.runtime.sendMessage({ type: 'POPUP_STATUS' }, (res) => {
    if (res) render(res)
  })
}

document.getElementById('btn-whitelist').onclick = () => {
  if (!activeDomain) return
  chrome.runtime.sendMessage({ type: 'TOGGLE_WHITELIST', domain: activeDomain }, () => refresh())
}

document.getElementById('btn-pause').onclick = () => {
  chrome.runtime.sendMessage({ type: 'TOGGLE_PAUSE' }, () => refresh())
}

document.getElementById('btn-reeval').onclick = () => {
  const btn = document.getElementById('btn-reeval')
  btn.textContent = 'Evaluating...'
  chrome.runtime.sendMessage({ type: 'FORCE_REEVALUATE' }, () => {
    btn.textContent = 'Re-evaluate Tab with AI'
    refresh()
  })
}

document.getElementById('btn-open-hub').onclick = () => {
  chrome.tabs.create({ url: `${hubUrl}/` })
}

refresh()
