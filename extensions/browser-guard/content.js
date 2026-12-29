(() => {
  const BADGE_ID = 'sanctuary-ai-guard-badge'
  const LOCK_ID = 'sanctuary-ai-guard-lock'
  let dismissedForUrl = ''

  function getMeta() {
    const descEl =
      document.querySelector('meta[name="description"]') ||
      document.querySelector('meta[property="og:description"]')
    const siteEl = document.querySelector('meta[property="og:site_name"]')
    return {
      title: document.title || location.hostname,
      description: (descEl?.getAttribute('content') || '').slice(0, 320),
      siteName: (siteEl?.getAttribute('content') || location.hostname).slice(0, 80),
    }
  }

  function removeBadge() {
    const el = document.getElementById(BADGE_ID)
    if (el) el.remove()
  }

  function showBadge(evaluation, hubUrl) {
    if (!evaluation || dismissedForUrl === location.href) return
    let pill = document.getElementById(BADGE_ID)
    if (!pill) {
      pill = document.createElement('div')
      pill.id = BADGE_ID
      pill.style.cssText = [
        'position:fixed',
        'right:16px',
        'bottom:16px',
        'z-index:2147483646',
        'display:flex',
        'align-items:center',
        'gap:8px',
        'padding:7px 12px',
        'border-radius:999px',
        'background:rgba(10,13,15,0.86)',
        'backdrop-filter:blur(12px)',
        'color:#f4f4f5',
        'font-family:system-ui,-apple-system,Segoe UI,sans-serif',
        'font-size:11px',
        'font-weight:600',
        'letter-spacing:0.01em',
        'box-shadow:0 8px 30px rgba(0,0,0,0.45)',
        'border:1px solid rgba(255,255,255,0.14)',
        'cursor:pointer',
        'user-select:none',
        'transition:opacity 0.2s ease',
      ].join(';')
      document.documentElement.appendChild(pill)
    }

    const mult = Number(evaluation.multiplier ?? 1)
    const dotColor =
      mult <= 0
        ? '#34d399'
        : mult <= 0.5
          ? '#6ee7b7'
          : mult <= 1.0
            ? '#fbbf24'
            : '#fb7185'

    pill.innerHTML = ''
    const dot = document.createElement('span')
    dot.style.cssText = `width:7px;height:7px;border-radius:999px;background:${dotColor};flex-shrink:0;`
    const text = document.createElement('span')
    const cat = evaluation.category || 'Web'
    text.textContent = `Sanctuary AI · ${mult}x · ${cat}`
    const closeBtn = document.createElement('span')
    closeBtn.textContent = '×'
    closeBtn.style.cssText = 'opacity:0.6;font-size:14px;line-height:1;padding-left:2px;'
    closeBtn.onclick = (e) => {
      e.stopPropagation()
      dismissedForUrl = location.href
      removeBadge()
    }
    pill.onclick = () => {
      window.open(hubUrl || 'http://localhost:5173/', '_blank', 'noopener,noreferrer')
    }
    pill.appendChild(dot)
    pill.appendChild(text)
    pill.appendChild(closeBtn)
  }

  function clearLock() {
    const el = document.getElementById(LOCK_ID)
    if (el) el.remove()
  }

  function showLock(info) {
    if (document.getElementById(LOCK_ID)) return
    const overlay = document.createElement('div')
    overlay.id = LOCK_ID
    overlay.style.cssText = [
      'position:fixed',
      'inset:0',
      'z-index:2147483647',
      'display:flex',
      'align-items:center',
      'justify-content:center',
      'background:rgba(5,7,8,0.96)',
      'backdrop-filter:blur(22px)',
      'color:#f4f4f5',
      'font-family:system-ui,-apple-system,Segoe UI,sans-serif',
      'padding:24px',
    ].join(';')

    const card = document.createElement('div')
    card.style.cssText = [
      'max-width:440px',
      'width:100%',
      'text-align:center',
      'padding:36px 28px',
      'border-radius:28px',
      'background:rgba(20,24,27,0.92)',
      'border:1px solid rgba(52,211,153,0.28)',
      'box-shadow:0 24px 80px rgba(0,0,0,0.6)',
    ].join(';')

    const badge = document.createElement('div')
    badge.textContent = 'SANCTUARY VAULT LOCKED'
    badge.style.cssText = 'font-size:10px;letter-spacing:0.22em;color:#fb7185;font-weight:700;'

    const heading = document.createElement('h1')
    heading.textContent = 'Daily Dopamine Budget Reached'
    heading.style.cssText = 'margin:14px 0 8px;font-size:24px;font-weight:600;color:#fff;'

    const desc = document.createElement('p')
    desc.textContent =
      info?.reason ||
      'This site consumes your entertainment budget. Reading books and study tools remain unlocked (0x).'
    desc.style.cssText = 'margin:0 0 24px;font-size:13px;line-height:1.55;color:#a1a1aa;'

    const btn = document.createElement('a')
    btn.href = `${info?.hubUrl || 'http://localhost:5173/'}#/bookmarks`
    btn.textContent = 'Open Reading Sanctuary (0x Free)'
    btn.style.cssText = [
      'display:inline-block',
      'padding:12px 22px',
      'border-radius:999px',
      'background:#34d399',
      'color:#050708',
      'font-size:13px',
      'font-weight:700',
      'text-decoration:none',
    ].join(';')

    card.appendChild(badge)
    card.appendChild(heading)
    card.appendChild(desc)
    card.appendChild(btn)
    overlay.appendChild(card)
    document.documentElement.appendChild(overlay)
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === 'GET_PAGE_META') {
      sendResponse(getMeta())
      return true
    }
    if (msg?.type === 'SHOW_BADGE') {
      showBadge(msg.evaluation, msg.hubUrl)
      sendResponse({ ok: true })
      return true
    }
    if (msg?.type === 'REMOVE_BADGE') {
      removeBadge()
      sendResponse({ ok: true })
      return true
    }
    if (msg?.type === 'SHOW_LOCK') {
      showLock(msg)
      sendResponse({ ok: true })
      return true
    }
    if (msg?.type === 'CLEAR_LOCK') {
      clearLock()
      sendResponse({ ok: true })
      return true
    }
    return false
  })
})()
