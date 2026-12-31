'use strict'
// 共用小工具
var Markloupe = globalThis.Markloupe || (globalThis.Markloupe = {})

/**
 * 建立元素
 * @param {string} tag
 * @param {object} [props] class / text / title / attrs / on / style
 * @param {Array<Node|string>} [children]
 */
Markloupe.h = function (tag, props = {}, children = []) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) {
    if (v == null) continue
    if (k === 'class') el.className = v
    else if (k === 'text') el.textContent = v
    else if (k === 'attrs') for (const [ak, av] of Object.entries(v)) el.setAttribute(ak, av)
    else if (k === 'on') for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn)
    else if (k === 'style') Object.assign(el.style, v)
    else el[k] = v
  }
  for (const c of [].concat(children)) {
    if (c == null) continue
    el.append(c)
  }
  return el
}

/**
 * 擴充功能是否仍可用
 * 擴充功能被重新載入或更新後，已開分頁裡的舊 content script 會失去連線（chrome.runtime.id 變成 undefined），
 * 之後任何 chrome.* 呼叫都會拋出 "Extension context invalidated"
 */
Markloupe.alive = function () {
  try {
    return !!chrome.runtime?.id
  } catch {
    return false
  }
}

/** 以 requestAnimationFrame 節流 */
Markloupe.rafThrottle = function (fn) {
  let pending = false
  return (...args) => {
    if (pending) return
    pending = true
    requestAnimationFrame(() => {
      pending = false
      fn(...args)
    })
  }
}

Markloupe.debounce = function (fn, ms) {
  let t
  return (...args) => {
    clearTimeout(t)
    t = setTimeout(() => fn(...args), ms)
  }
}

/**
 * 讓延遲載入的圖片立刻載入，等全部載完（或失敗）再繼續；列印前用，否則還沒捲到的圖片印出來是空白
 * 最多等 ms 毫秒，避免一張很慢的遠端圖片卡住列印
 */
Markloupe.loadImages = function (root, ms = 5000) {
  const waits = []
  for (const img of root.querySelectorAll('img')) {
    if (img.loading === 'lazy') img.loading = 'eager'
    if (img.complete) continue
    waits.push(
      new Promise(done => {
        img.addEventListener('load', done, { once: true })
        img.addEventListener('error', done, { once: true })
      }),
    )
  }
  return Promise.race([Promise.all(waits), new Promise(r => setTimeout(r, ms))])
}

/** 下載產生的檔案（匯出 HTML、表格 CSV） */
Markloupe.downloadBlob = function (blob, name) {
  const url = URL.createObjectURL(blob)
  const a = Markloupe.h('a', { href: url, download: name })
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}

// Markdown 副檔名：匯出的檔名與匯出檔裡改寫的 .md 連結共用，兩者才對得上
Markloupe.MD_EXT = /\.(md|markdown|mkd|mdx)$/i

/** 按鈕提示：文字最後以括號註明單鍵快捷鍵；單鍵快捷鍵關閉時（Markloupe.singleKeys）去掉括號 */
Markloupe.keyTitle = function (key) {
  const text = Markloupe.t(key)
  return Markloupe.singleKeys === false ? text.replace(/\s*[（(][^（(]*[）)]$/, '') : text
}

/** 文件的檔名，不含 Markdown 副檔名（匯出與下載的預設檔名） */
Markloupe.docBaseName = function () {
  let base = location.pathname.split('/').pop() || 'document'
  try {
    base = decodeURIComponent(base)
  } catch {
    // 不合法的 % 編碼：沿用原字串
  }
  return base.replace(Markloupe.MD_EXT, '')
}

/** 元素所在章節的標題文字（往前找文章最上層的標題）；沒有標題時是文件標題 */
Markloupe.sectionTitle = function (el) {
  let n = el
  while (n.parentElement && !n.parentElement.classList.contains('markdown-body')) n = n.parentElement
  while ((n = n.previousElementSibling) && !/^H[1-6]$/.test(n.tagName));
  return n?.dataset.mlText || document.title
}

/** 複製文字；非安全環境（一般 http）退回 execCommand */
Markloupe.copyText = async function (text) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const ta = Markloupe.h('textarea', { value: text, style: { position: 'fixed', top: '-1000px' } })
    document.body.append(ta)
    ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    return ok
  }
}

/**
 * 複製純文字並附上 HTML：支援格式的程式貼上時取 HTML，純文字輸入框取純文字
 * 一般 http 網頁沒有 Clipboard API，改在 copy 事件裡寫入兩種格式
 * @param {string | Promise<string>} html 需要時間產生時傳 Promise，交給剪貼簿等待，不會失去使用者操作的授權
 */
Markloupe.copyRich = async function (text, html) {
  try {
    await navigator.clipboard.write([
      new ClipboardItem({
        'text/plain': new Blob([text], { type: 'text/plain' }),
        'text/html': Promise.resolve(html).then(s => new Blob([s], { type: 'text/html' })),
      }),
    ])
    return true
  } catch {
    html = await html
    const onCopy = e => {
      e.clipboardData.setData('text/plain', text)
      e.clipboardData.setData('text/html', html)
      e.preventDefault()
    }
    document.addEventListener('copy', onCopy, true)
    try {
      return document.execCommand('copy')
    } finally {
      document.removeEventListener('copy', onCopy, true)
    }
  }
}

Markloupe.UNCHANGED = Symbol('unchanged')
// 本機檔案不是 UTF-8 時，請 background 用來解碼的編碼；null 是不指定，fetchSource 回傳 NotUtf8
Markloupe.encoding = null
// 最近一次由 fetchSource 讀到的文字，是以哪個編碼解出的；UTF-8 與網頁是 null
Markloupe.readAs = null
/**
 * fetchSource 讀到的內容不是合法的 UTF-8，也不是網站標明的編碼。
 * digest：本機檔案的雜湊，相同就是同一份內容；shown：網頁以瀏覽器開頁時採用的編碼解出的文字
 */
Markloupe.NotUtf8 = class {
  constructor(digest, shown) {
    this.digest = digest
    this.shown = shown
  }
}

/**
 * WSL（file://wsl.localhost/…）與網路共用（file://主機/…）上的檔案：Chrome 不讓擴充功能讀取帶主機名稱的 file:// 網址，
 * 只能顯示頁面上已有的內容；檔案清單、自動更新與勾選寫回都無法使用
 */
Markloupe.networkFile = location.protocol === 'file:' && (location.host !== '' || location.pathname.startsWith('//'))

// 向網站讀取文件的期限：多久沒有收到資料就放棄，以及整份的上限。沒有期限的話，網站一直不回應時自動更新就停住
Markloupe.WEB_IDLE_MS = 15000
Markloupe.WEB_TOTAL_MS = 120000

/** 網頁的內容先當成 UTF-8，不合法時採用網站標明的編碼 */
function decodeWeb(bytes, contentType) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    // 不是 UTF-8
  }
  const charset = /charset\s*=\s*"?([^\s;"]+)/i.exec(contentType)?.[1]
  try {
    const decoder = new TextDecoder(charset, { fatal: true })
    if (decoder.encoding !== 'utf-8') return decoder.decode(bytes)
  } catch {
    // 內容不完整，或瀏覽器不認得的編碼名稱
  }
  return new Markloupe.NotUtf8(undefined, new TextDecoder(document.characterSet).decode(bytes))
}

/** 網站有回應，但不允許沒有自己來源的頁面讀取內容：這種頁面怎麼試都讀不到，與連不上不同 */
Markloupe.readBlocked = async function () {
  if (location.protocol === 'file:' || self.origin !== 'null') return false // 本機檔案的來源也是 null
  try {
    await fetch(location.href, { cache: 'no-store', credentials: 'omit', mode: 'no-cors', signal: AbortSignal.timeout(Markloupe.WEB_IDLE_MS) })
    return true
  } catch {
    return false
  }
}

/** 讀取網頁上的文件；失敗或逾時回傳 null */
async function fetchWeb(url) {
  const stalled = new AbortController()
  let timer
  const wait = () => {
    clearTimeout(timer)
    timer = setTimeout(() => stalled.abort(), Markloupe.WEB_IDLE_MS)
  }
  wait()
  try {
    const signal = AbortSignal.any([stalled.signal, AbortSignal.timeout(Markloupe.WEB_TOTAL_MS)])
    // CSP 含 sandbox 的頁面（例如 raw.githubusercontent.com）沒有自己的來源，請求算跨站：帶 cookie 就讀不到
    const credentials = self.origin === 'null' ? 'omit' : 'include'
    const res = await fetch(url, { cache: 'no-store', credentials, signal })
    if (!res.ok) {
      stalled.abort()
      return null
    }
    const reader = res.body?.getReader()
    const parts = []
    for (let part; reader && !(part = await reader.read()).done; wait()) parts.push(part.value)
    return decodeWeb(await new Blob(parts).arrayBuffer(), res.headers.get('content-type'))
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 讀取目前頁面的原始內容；讀取失敗回傳 null，解不出文字時回傳 Markloupe.NotUtf8
 * - file://：content script 無法直接讀（CORS），交給 background 讀 bytes 並以 UTF-8 嚴格解碼，
 *   同時修正 Chrome 對無 BOM 檔案猜錯編碼造成的中文亂碼
 * - http(s)：fetch（同源，不需額外權限）
 * @param {{ifChanged?: boolean}} [opts] ifChanged：本機檔案與上次讀取時相同，回傳 Markloupe.UNCHANGED，
 *   不必把整份內容傳回頁面（自動更新每秒檢查一次，大檔時可省下大量傳輸與比對）；空內容與不是 UTF-8 的內容不會回傳 UNCHANGED
 */
Markloupe.fetchSource = async function (opts = {}) {
  if (location.protocol === 'file:') {
    try {
      const res = await chrome.runtime.sendMessage({ type: 'read-self', ifChanged: !!opts.ifChanged, encoding: Markloupe.encoding })
      if (res?.unchanged) return Markloupe.UNCHANGED
      if (res?.notUtf8) return new Markloupe.NotUtf8(res.notUtf8)
      if (typeof res?.text !== 'string') return null
      Markloupe.readAs = res.encoding ?? null
      return res.text
    } catch {
      return null
    }
  }
  const url = location.href.split('#')[0]
  return fetchWeb(url)
}

/** 通知與短暫提示共用的容器：上下排列，視窗太矮時各自縮小並捲動，不會重疊 */
function messageBox() {
  let box = document.querySelector('.ml-messages')
  if (!box) {
    document.body.append((box = Markloupe.h('div', { class: 'ml-messages' })))
    new ResizeObserver(deferToast).observe(box) // 視窗縮小後可能就放不下
  }
  return box
}

/**
 * 有固定在最前面的通知（取消列印）時，短暫提示要讓出高度：放不下整則就先收起，按鈕才不會被裁掉；
 * 通知關閉後再顯示，重新計時
 */
function deferToast() {
  const el = document.querySelector('.ml-toast.show')
  if (!el || !document.querySelector('.ml-notice-first') || el.scrollHeight <= el.clientHeight + 1) return
  clearTimeout(Markloupe.toast.timer)
  hideToast()
  Markloupe.toast.deferred = true
}

function hideToast() {
  document.querySelector('.ml-toast')?.classList.remove('show')
  Markloupe.placeToast()
}

/** 重新計時，時間到就收起；提示下緣的線跟著縮短 */
function countDown(el) {
  const { toast } = Markloupe
  clearTimeout(toast.timer)
  toast.timer = setTimeout(hideToast, toast.ms)
  el.style.setProperty('--ms', `${toast.ms}ms`)
  el.classList.remove('ml-counting')
  el.getBoundingClientRect() // 動畫從頭開始
  el.classList.add('ml-counting')
}

/** 介面可以指定短暫提示顯示在哪個元素的位置：{ el, ready() 現在能不能用 }；為 null 時顯示在底部 */
Markloupe.toastHost = null
const pausing = new WeakSet() // 換介面時 toastHost 重建，元素沿用：同一個元素只綁一次
/** 放得進介面指定的位置（一行、最多一個按鈕）就顯示在那裡，否則在底部；介面的樣子變了也要重新決定 */
Markloupe.placeToast = function () {
  const el = document.querySelector('.ml-toast')
  if (!el) return
  const host = Markloupe.toastHost
  const inside = !!host?.ready() && el.classList.contains('show') && el.querySelectorAll('button').length < 2
  el.classList.toggle('ml-in-host', inside)
  if (inside && el.scrollWidth > el.clientWidth) el.classList.remove('ml-in-host')
  host?.el.classList.toggle('ml-talk', el.classList.contains('ml-in-host'))
  // 提示的文字讓點擊穿過去，滑鼠停在上面時收到事件的是底下的元素
  if (host && !pausing.has(host.el)) {
    pausing.add(host.el)
    Markloupe.toast.pauseOn(host.el)
  }
}

/**
 * 頁面底部的短暫提示，可附操作按鈕；同時只顯示一則
 * @param {string} text
 * @param {Array<{label:string, fn:Function}>} [actions]
 * @param {number} [ms]
 * @returns {{close: () => void, dropActions: () => void}} 收起這則提示、只拿掉按鈕（正在操作時不拿掉）；已換成別則時不作用
 */
Markloupe.toast = function (text, actions = [], ms = 5000) {
  const toast = Markloupe.toast
  let el = document.querySelector('.ml-toast')
  if (!el) {
    el = Markloupe.h('div', { class: 'ml-toast', attrs: { role: 'status' } })
    // 滑鼠停在提示上或焦點在提示的按鈕上時暫停倒數，離開後重新計時，才來得及按「復原」
    const pause = () => {
      clearTimeout(toast.timer)
      el.classList.remove('ml-counting')
    }
    const resume = () => el.classList.contains('show') && countDown(el)
    toast.pauseOn = target => {
      target.addEventListener('mouseenter', pause)
      target.addEventListener('mouseleave', () => el.contains(document.activeElement) || resume())
    }
    toast.pauseOn(el)
    el.addEventListener('focusin', pause)
    el.addEventListener('focusout', e => el.contains(e.relatedTarget) || el.matches(':hover') || resume())
    messageBox().append(el)
  }
  toast.ms = ms
  toast.deferred = false
  el.textContent = ''
  el.append(Markloupe.h('span', { text }))
  for (const a of actions) {
    el.append(
      Markloupe.h('button', {
        class: 'ml-button ml-lit',
        type: 'button',
        text: a.label,
        on: {
          click: () => {
            hideToast()
            a.fn()
          },
        },
      }),
    )
  }
  el.append(Markloupe.h('i', { class: 'ml-toast-time' }))
  toast.show = () => {
    toast.deferred = false
    el.classList.add('show')
    Markloupe.placeToast()
    countDown(el)
  }
  toast.show()
  deferToast()
  const id = (toast.current = {})
  return {
    close() {
      if (toast.current !== id) return
      toast.deferred = false
      hideToast()
    },
    dropActions() {
      if (toast.current !== id || el.matches(':hover') || el.contains(document.activeElement)) return
      for (const button of el.querySelectorAll('button')) button.remove()
    },
  }
}

/**
 * 需要使用者處理或等待的通知：一直顯示到關閉，可同時有好幾則，不會被 toast 或其他通知換掉
 * @param {string} text
 * @param {Array<{label:string, fn:Function}>} actions 按下後不會自動關閉，需要時在 fn 呼叫傳入的 close；第二個參數是按下的按鈕
 * @param {{first?: boolean, aside?: HTMLElement}} [opts] first：排在其他通知前面，視窗再矮都不必捲動就看得到；aside：放在文字後面的元素
 * @returns {() => void} 關閉這則通知
 */
Markloupe.notice = function (text, actions, { first = false, aside } = {}) {
  let box = document.querySelector('.ml-notices')
  if (!box) {
    box = Markloupe.h('div', { class: 'ml-notices', attrs: { role: 'status' } })
    messageBox().prepend(box)
  }
  const close = () => {
    el.remove()
    if (first && Markloupe.toast.deferred) Markloupe.toast.show()
  }
  const buttons = actions.map(a => Markloupe.h('button', { class: 'ml-button ml-lit', type: 'button', text: a.label, on: { click: e => a.fn(close, e.currentTarget) } }))
  const el = Markloupe.h('div', { class: first ? 'ml-notice ml-notice-first' : 'ml-notice' }, [Markloupe.h('span', { text }), aside, ...buttons])
  if (first) {
    box.prepend(el)
    box.scrollTop = 0
    deferToast()
  } else {
    box.append(el)
  }
  return close
}

/**
 * 等待中的通知：滿 500 ms 才出現，滿 2 秒寫出已經等了幾秒
 * @returns {{show: () => void, close: () => void}} show：立刻出現
 */
Markloupe.waiting = function (text, actions = [], opts = {}) {
  const { t } = Markloupe
  const start = Date.now()
  // 一開始就佔好位置，秒數出現時通知不會變寬；每秒都變，不由螢幕閱讀器念出
  const time = Markloupe.h('small', { class: 'ml-waited ml-gone', attrs: { 'aria-hidden': 'true' } })
  const write = seconds => Markloupe.swapLabel(time, t('waited', String(seconds)), [t('waited', '99')])
  write(0)
  let close = null
  let done = false
  let ticker = 0
  const tick = () => {
    const seconds = Math.floor((Date.now() - start) / 1000)
    if (seconds < 2) return
    write(seconds)
    time.classList.remove('ml-gone')
  }
  const show = () => {
    clearTimeout(timer)
    if (close || done) return
    close = Markloupe.notice(text, actions, { ...opts, aside: time })
    ticker = setInterval(tick, 250)
  }
  const timer = setTimeout(show, 500)
  return {
    show,
    close() {
      done = true
      clearTimeout(timer)
      clearInterval(ticker)
      close?.()
    },
  }
}

/* ---------- 全螢幕的表格與 Mermaid 圖表：Esc 與 Tab 由 main.js 的 onKey 統一處理 ---------- */
;(() => {
  const fullscreenToggles = new WeakMap()

  /** toggle(on) 切換 el 的全螢幕，供 Esc 關閉與自動更新後還原 */
  Markloupe.registerFullscreen = function (el, toggle) {
    fullscreenToggles.set(el, toggle)
  }

  Markloupe.setFullscreen = function (el, on) {
    fullscreenToggles.get(el)?.(on)
  }

  Markloupe.currentFullscreen = function () {
    return document.querySelector('.ml-table-full, .ml-mermaid-full')
  }

  /** 全螢幕時標成對話框；進入時焦點不在 el 內就移到 focusTarget，離開時焦點回到 focusTarget */
  Markloupe.fullscreenChanged = function (el, on, label, focusTarget) {
    if (on) {
      el.setAttribute('role', 'dialog')
      el.setAttribute('aria-modal', 'true')
      el.setAttribute('aria-label', label)
      if (!el.contains(document.activeElement)) focusTarget.focus()
    } else {
      for (const a of ['role', 'aria-modal', 'aria-label']) el.removeAttribute(a)
      focusTarget.focus()
    }
  }

  const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])'

  /**
   * Tab 鍵停在 container 與畫面上的提示裡：從最後一個往後跳回第一個，反之亦然；焦點在外面時移進來
   * 提示不在 container 裡，但「復原」這類按鈕要按得到
   */
  Markloupe.trapTab = function (e, container) {
    const boxes = [container, document.querySelector('.ml-messages')].filter(Boolean)
    const boxOf = el => boxes.find(b => b.contains(el))
    const items = boxes.flatMap(b => [...b.querySelectorAll(FOCUSABLE)]).filter(el => el.tabIndex >= 0 && el.checkVisibility({ visibilityProperty: true }))
    if (!items.length) return e.preventDefault()
    const active = document.activeElement
    const i = items.indexOf(active)
    let next = null
    if (i < 0) next = boxOf(active) ? null : e.shiftKey ? items.at(-1) : items[0]
    else {
      const to = i + (e.shiftKey ? -1 : 1)
      const item = items.at(to % items.length)
      if (!items[to] || boxOf(item) !== boxOf(active)) next = item
    }
    if (!next) return
    e.preventDefault()
    next.focus()
  }
})()
