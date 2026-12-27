'use strict'
// 設定面板：表單欄位名稱與設定鍵一一對應，變更即存
;(async () => {
  const { t } = Markloupe
  await Markloupe.initI18n()
  Markloupe.localize()
  const form = document.body
  const $ = sel => document.querySelector(sel)
  const status = $('#status')
  const customRow = $('#custom-width-row')
  const widthSel = form.querySelector('[name=textWidth]')
  const customInput = form.querySelector('[name=customWidth]')

  /** action：{ label, fn }，在提示後面加一顆按鈕；滑鼠停在提示上或焦點在按鈕上時暫停倒數 */
  function say(text, ms = 1500, action = null) {
    status.replaceChildren(text)
    if (action) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.textContent = action.label
      btn.addEventListener('click', action.fn)
      status.append(' ', btn)
    }
    say.ms = ms
    clearTimeout(say.t)
    say.t = setTimeout(() => status.replaceChildren(), ms)
  }
  const resumeStatus = () => {
    clearTimeout(say.t)
    if (status.hasChildNodes()) say.t = setTimeout(() => status.replaceChildren(), say.ms)
  }
  for (const type of ['mouseenter', 'focusin']) status.addEventListener(type, () => clearTimeout(say.t))
  status.addEventListener('mouseleave', () => status.contains(document.activeElement) || resumeStatus())
  status.addEventListener('focusout', () => status.matches(':hover') || resumeStatus())

  // 目前分頁是 Markloupe 的閱讀頁時，「重新整理後套用」的提示附上重新整理按鈕
  // 設定頁開在分頁裡（匯入設定等）時沒有要重新整理的閱讀頁；閱讀頁的 content script 回應任何訊息
  const readerTab = (async () => {
    if (await chrome.tabs.getCurrent()) return null
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    if (!tab) return null
    const res = await chrome.tabs.sendMessage(tab.id, { type: 'ping' }).catch(() => null)
    return res?.ok ? tab.id : null
  })()

  async function sayReload() {
    const tabId = await readerTab
    if (!tabId) return say(t('statusSavedReload'), 4000)
    say(t('statusSavedReload'), 8000, {
      label: t('reloadTab'),
      fn: () => {
        chrome.tabs.reload(tabId)
        window.close()
      },
    })
  }

  function fill(s) {
    for (const el of form.querySelectorAll('[name]')) {
      const key = el.name
      if (!(key in s)) continue
      if (el.type === 'checkbox') el.checked = !!s[key]
      else el.value = String(s[key])
    }
    // 不在預設選項中的寬度視為自訂
    const preset = Markloupe.WIDTH_PRESETS.includes(s.textWidth)
    widthSel.value = preset ? String(s.textWidth) : 'custom'
    customRow.hidden = preset
    customInput.value = preset ? '' : String(s.textWidth)
    $('#editor-url-row').hidden = s.editor !== 'custom'
    fillColors(s)
    fillFonts(s)
  }

  /** 改用設定中的介面語言，並重寫由程式產生的文字 */
  async function applyLanguage(setting) {
    await Markloupe.initI18n(setting)
    Markloupe.localize()
    labelColors()
    renderRecent()
    showTemplate()
  }
  /** 其他途徑（匯入、開啟同步）改了設定：重新填入表單並套用介面語言 */
  async function reload() {
    const s = await Markloupe.loadSettings()
    fill({ ...s, syncEnabled: await Markloupe.isSyncEnabled() })
    await applyLanguage(s.uiLang)
  }

  /* ---------- 匯出 Word 的字型：清單裡沒有的字型名稱視為自訂 ---------- */
  const customRowOf = key => form.querySelector(`[data-font-custom="${key}"]`).closest('label')
  function fillFonts(s) {
    for (const sel of form.querySelectorAll('select[data-font]')) {
      const key = sel.dataset.font
      const listed = [...sel.options].some(o => o.value && o.value === s[key])
      sel.value = listed ? s[key] : ''
      customRowOf(key).hidden = listed
      form.querySelector(`[data-font-custom="${key}"]`).value = listed ? '' : s[key]
    }
  }
  async function saveFont(el) {
    const key = el.dataset.font || el.dataset.fontCustom
    if (el.dataset.font && !el.value) {
      customRowOf(key).hidden = false
      return form.querySelector(`[data-font-custom="${key}"]`).focus()
    }
    const value = el.value.trim()
    if (!value) return
    if (el.dataset.font) customRowOf(key).hidden = true
    await Markloupe.saveSettings({ [key]: value })
    say(t('statusSaved'))
  }

  /* ---------- 自訂配色 ---------- */
  const COLOR_NAMES = { bg: 'colorBg', fg: 'colorFg', accent: 'colorAccent' }
  const THEME_NAMES = { light: 'themeLight', dark: 'themeDark' }
  let colors = Markloupe.DEFAULTS.customColors
  const colorName = cc => {
    const [theme, key] = cc.split('.')
    return t('colorName', t(THEME_NAMES[theme]), t(COLOR_NAMES[key]))
  }
  const withColor = (all, cc, value) => {
    const [theme, key] = cc.split('.')
    return { ...all, [theme]: { ...all[theme], [key]: value } }
  }
  const colorOf = cc => {
    const [theme, key] = cc.split('.')
    return colors[theme][key]
  }

  /** 只更新這個顏色的色碼欄位與色塊，不重填其他正在輸入的欄位 */
  function showColor(cc, value) {
    const input = form.querySelector(`input[data-cc="${cc}"]`)
    input.value = value
    input.removeAttribute('aria-invalid')
    form.querySelector(`[data-swatch="${cc}"]`).style.background = value
  }

  function fillColors(s) {
    if (picker.cc) {
      hidePicker()
      preview(null)
    }
    $('#custom-colors').hidden = s.palette !== 'custom'
    colors = { light: Markloupe.customColorsFor(s.customColors, 'light'), dark: Markloupe.customColorsFor(s.customColors, 'dark') }
    for (const el of form.querySelectorAll('input[data-cc]')) showColor(el.dataset.cc, colorOf(el.dataset.cc))
    labelColors()
  }

  /** 依介面語言寫入的文字；切換介面語言時要重寫 */
  function labelColors() {
    for (const el of form.querySelectorAll('[data-cc], [data-swatch]')) el.setAttribute('aria-label', colorName(el.dataset.cc || el.dataset.swatch))
    if (picker.cc) $('#cc-picker-name').textContent = colorName(picker.cc)
    showContrast()
  }

  /** 文字與強調色由使用者決定，不自動調整；對比不足時提醒 */
  function showContrast() {
    const low = []
    for (const theme of ['light', 'dark']) {
      for (const key of ['fg', 'accent']) {
        const ratio = Markloupe.contrastRatio(colors[theme][key], colors[theme].bg)
        if (ratio < 4.5) low.push(`${colorName(`${theme}.${key}`)} ${ratio.toFixed(1)}:1`)
      }
    }
    $('#cc-warning').hidden = !low.length
    $('#cc-warning').textContent = low.length ? t('colorLowContrast', low.join(' / ')) : ''
  }

  async function setColor(cc, value) {
    colors = withColor(colors, cc, value)
    showColor(cc, value)
    showContrast()
    await storeColors(stored => withColor(stored, cc, value))
    say(t('statusSaved'))
  }

  async function saveColor(el) {
    const value = Markloupe.parseHexColor(el.value)
    if (!value) {
      el.setAttribute('aria-invalid', 'true')
      return say(t('colorInvalid'))
    }
    if (picker.cc === el.dataset.cc) {
      Object.assign(picker, { original: value }, hexToHsv(value))
      drawPicker()
    }
    await setColor(el.dataset.cc, value)
  }

  /**
   * customColors 整份寫入，所以存檔依序執行，每次以儲存中的最新值為底：
   * 連續修改、其他分頁或同步帶來的變更都不會被 popup 開啟時的舊值蓋掉
   */
  let colorQueue = Promise.resolve()
  function storeColors(update) {
    const run = colorQueue.then(async () => {
      const cur = (await Markloupe.loadSettings()).customColors
      const stored = { light: Markloupe.customColorsFor(cur, 'light'), dark: Markloupe.customColorsFor(cur, 'dark') }
      await Markloupe.saveSettings({ customColors: update(stored) })
    })
    colorQueue = run.catch(() => {})
    return run
  }

  /* 調色區塊：拖動時只預覽，按「完成」才存檔；「取消」或關閉 popup 都回到原本的顏色 */
  const picker = { cc: null, original: '', h: 0, s: 0, v: 0 }
  const sv = $('.cc-sv')
  const hue = $('.cc-hue')
  const clamp = x => Math.min(1, Math.max(0, x))

  function hexToHsv(hex) {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    const max = Math.max(r, g, b)
    const d = max - Math.min(r, g, b)
    let h = 0
    if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
    return { h: (h * 60 + 360) % 360, s: max ? d / max : 0, v: max }
  }

  function hsvToHex({ h, s, v }) {
    const f = n => {
      const k = (n + h / 60) % 6
      return v - v * s * Math.max(0, Math.min(k, 4 - k, 1))
    }
    return `#${[5, 3, 1].map(n => Math.round(f(n) * 255).toString(16).padStart(2, '0')).join('')}`
  }

  function drawPicker() {
    sv.style.background = `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${picker.h} 100% 50%))`
    sv.firstElementChild.style.left = `${picker.s * 100}%`
    sv.firstElementChild.style.top = `${(1 - picker.v) * 100}%`
    sv.setAttribute('aria-valuetext', hsvToHex(picker))
    hue.value = String(Math.round(picker.h))
  }

  function openPicker(cc) {
    if (picker.cc === cc) return
    if (picker.cc) donePicker()
    Object.assign(picker, { cc, original: colorOf(cc) }, hexToHsv(colorOf(cc)))
    $('#cc-picker-name').textContent = colorName(cc)
    $('#cc-picker').hidden = false
    form.querySelector(`[data-swatch="${cc}"]`).setAttribute('aria-expanded', 'true')
    drawPicker()
    sv.focus()
  }

  function hidePicker() {
    cancelAnimationFrame(previewFrame)
    form.querySelector(`[data-swatch="${picker.cc}"]`).setAttribute('aria-expanded', 'false')
    picker.cc = null
    $('#cc-picker').hidden = true
  }

  function pickerChanged() {
    const hex = hsvToHex(picker)
    colors = withColor(colors, picker.cc, hex)
    showColor(picker.cc, hex)
    showContrast()
    drawPicker()
    schedulePreview()
  }

  // 先存檔再結束預覽，閱讀頁不會閃回舊顏色
  function donePicker() {
    const { cc } = picker
    hidePicker()
    setColor(cc, colorOf(cc)).finally(() => preview(null))
  }

  function cancelPicker() {
    const { cc, original } = picker
    hidePicker()
    colors = withColor(colors, cc, original)
    showColor(cc, original)
    showContrast()
    preview(null)
  }

  function pickAt(e) {
    const r = sv.getBoundingClientRect()
    picker.s = clamp((e.clientX - r.left) / r.width)
    picker.v = 1 - clamp((e.clientY - r.top) / r.height)
    pickerChanged()
  }
  sv.addEventListener('pointerdown', e => {
    sv.setPointerCapture(e.pointerId)
    pickAt(e)
  })
  sv.addEventListener('pointermove', e => {
    if (sv.hasPointerCapture(e.pointerId)) pickAt(e)
  })
  sv.addEventListener('keydown', e => {
    const step = e.shiftKey ? 0.1 : 0.02
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key]
    if (!d) return
    e.preventDefault()
    picker.s = clamp(picker.s + d[0])
    picker.v = clamp(picker.v + d[1])
    pickerChanged()
  })
  hue.addEventListener('input', () => {
    picker.h = Number(hue.value)
    pickerChanged()
  })
  $('#cc-picker').addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') donePicker()
  })
  for (const el of form.querySelectorAll('[data-swatch]')) el.addEventListener('click', () => openPicker(el.dataset.swatch))
  $('#cc-done').addEventListener('click', donePicker)
  $('#cc-cancel').addEventListener('click', cancelPicker)

  /**
   * 預覽送到每個分頁的閱讀頁（null 表示結束預覽）；popup 關閉時連線中斷，閱讀頁回到設定中的顏色。
   * 不是閱讀頁的分頁沒有接收端，連線會立即中斷
   */
  let ports = null
  async function preview(next) {
    if (!ports && next === null) return
    ports ??= chrome.tabs.query({}).then(tabs =>
      tabs.flatMap(tab => {
        try {
          const port = chrome.tabs.connect(tab.id, { name: 'ml-color-preview' })
          port.onDisconnect.addListener(() => void chrome.runtime.lastError)
          return [port]
        } catch {
          return [] // 分頁已關閉
        }
      })
    )
    for (const port of await ports) {
      try {
        port.postMessage(next)
      } catch {
        // 已中斷的連線
      }
    }
  }
  let previewFrame = 0
  function schedulePreview() {
    cancelAnimationFrame(previewFrame)
    previewFrame = requestAnimationFrame(() => preview(colors))
  }

  function readValue(el) {
    if (el.type === 'checkbox') return el.checked
    if (el.dataset.type === 'number' || el.type === 'number') return Number(el.value)
    return el.value
  }

  /* ---------- 釘選與最近開過的文件 ---------- */
  const RECENT_SHOWN = 5 // 平常列出幾份釘選與幾份最近開過的文件，其餘按「還有 N 份」才列出
  let recentAll = false
  function node(tag, props, kids = []) {
    const n = Object.assign(document.createElement(tag), props)
    n.append(...kids)
    return n
  }
  /** 顯示用的名稱與位置：本機檔案為檔名與所在的上兩層資料夾，網頁為路徑最後一段與網站 */
  function describe(url) {
    try {
      const u = new URL(url)
      let path = u.pathname
      try {
        path = decodeURIComponent(path)
      } catch {
        // 不合法的 % 編碼：沿用原字串
      }
      const parts = path.split('/').filter(Boolean)
      const name = parts.pop() || u.host
      const file = u.protocol === 'file:'
      return { name, where: file ? parts.slice(-2).join('/') : u.host, full: file ? path.replace(/^\/(?=[A-Za-z]:)/, '') : url }
    } catch {
      return { name: url, where: '', full: url }
    }
  }
  const updateRecent = msg => chrome.runtime.sendMessage({ type: 'recent-update', ...msg }).catch(() => {})
  function recentRow(entry, pinned) {
    const { name, where, full } = describe(entry.url)
    const open = node('button', { type: 'button', className: 'recent-open', title: full }, [
      node('span', { className: 'recent-title', textContent: entry.title || name }),
      node('span', { className: 'recent-where', textContent: where }),
    ])
    open.addEventListener('click', () => {
      chrome.tabs.create({ url: entry.url })
      window.close()
    })
    const label = t(pinned ? 'recentUnpin' : 'recentPin')
    const pin = node('button', { type: 'button', className: 'icon-btn', title: label }, [Markloupe.icon('pin')])
    pin.setAttribute('aria-pressed', String(pinned))
    pin.setAttribute('aria-label', label)
    pin.addEventListener('click', async () => {
      const res = await updateRecent({ action: pinned ? 'unpin' : 'pin', url: entry.url, title: entry.title })
      if (res?.status === 'full') say(t('recentPinFull', res.limit), 4000)
    })
    const kids = [open, pin]
    if (!pinned) {
      const remove = node('button', { type: 'button', className: 'icon-btn', title: t('recentRemove') }, [Markloupe.icon('close')])
      remove.setAttribute('aria-label', t('recentRemove'))
      remove.addEventListener('click', () => updateRecent({ action: 'remove', url: entry.url }))
      kids.push(remove)
    }
    return node('li', { className: 'recent-item' }, kids)
  }
  async function renderRecent() {
    const data = await chrome.storage.local.get([Markloupe.RECENT_KEY, Markloupe.PINNED_KEY])
    const pinned = data[Markloupe.PINNED_KEY] || []
    const pinnedUrls = new Set(pinned.map(e => e.url))
    const recent = (data[Markloupe.RECENT_KEY] || []).filter(e => !pinnedUrls.has(e.url))
    const [pins, shown] = [pinned, recent].map(list => (recentAll ? list : list.slice(0, RECENT_SHOWN)))
    $('#recent-list').replaceChildren(...pins.map(e => recentRow(e, true)), ...shown.map(e => recentRow(e, false)))
    $('#recent-empty').hidden = pinned.length + recent.length > 0
    const more = $('#recent-more')
    const rest = pinned.length + recent.length - pins.length - shown.length
    more.hidden = !rest
    more.textContent = t('recentMore', rest)
    $('#recent-clear').disabled = !(data[Markloupe.RECENT_KEY] || []).length
  }
  $('#recent-more').addEventListener('click', () => {
    recentAll = true
    renderRecent()
  })
  $('#recent-clear').addEventListener('click', () => updateRecent({ action: 'clear' }))
  $('#positions-clear').addEventListener('click', async () => {
    const res = await chrome.runtime.sendMessage({ type: 'clear-positions' }).catch(() => null)
    say(t(res?.status === 'ok' ? 'positionsCleared' : 'failed'))
  })
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (Markloupe.RECENT_KEY in changes || Markloupe.PINNED_KEY in changes)) renderRecent()
  })
  renderRecent()

  fill({ ...(await Markloupe.loadSettings()), syncEnabled: await Markloupe.isSyncEnabled() })

  // 外觀設定（LIVE_KEYS）以外，不必重新整理閱讀頁就生效的設定
  const IMMEDIATE_KEYS = ['enabled', 'syncEnabled', 'recentFiles', 'docxFontSize', 'docxPaper']
  form.addEventListener('change', async e => {
    const el = e.target
    if (el.dataset.cc) return saveColor(el)
    if (el.dataset.font || el.dataset.fontCustom) return saveFont(el)
    if (!el.name) return
    if (el.name === 'palette') {
      if (picker.cc) cancelPicker()
      $('#custom-colors').hidden = el.value !== 'custom'
    }
    if (el.name === 'textWidth') {
      if (el.value === 'custom') {
        customRow.hidden = false
        customInput.focus()
        return
      }
      customRow.hidden = true
      await Markloupe.saveSettings({ textWidth: Number(el.value) })
    } else if (el.name === 'editor') {
      $('#editor-url-row').hidden = el.value !== 'custom'
      await Markloupe.saveSettings({ editor: el.value })
    } else if (el.name === 'editorUrl') {
      const s = await Markloupe.saveSettings({ editorUrl: el.value.trim() })
      if (el.value.trim() && !Markloupe.editorTemplate(s)) return say(t('editorInvalid'))
    } else if (el.name === 'uiLang') {
      // 介面語言：popup 立即換成新語言；閱讀頁重新整理後套用
      await Markloupe.saveSettings({ uiLang: el.value })
      await applyLanguage(el.value)
    } else if (el.name === 'syncEnabled') {
      // 開啟時若雲端已有設定會套用到這台電腦，重新填入表單
      await Markloupe.setSyncEnabled(el.checked)
      await reload()
    } else if (el.name === 'customCss') {
      await Markloupe.saveSettings({ customCss: el.value })
      if (Markloupe.cssBytes(el.value) > Markloupe.CUSTOM_CSS_MAX_BYTES) return say(t('customCssTooLarge'))
    } else if (el.name === 'customWidth') {
      const w = Math.min(4000, Math.max(480, Number(el.value) || 0))
      await Markloupe.saveSettings({ textWidth: w })
      el.value = String(w)
    } else {
      if (el.type === 'number' && !el.checkValidity()) return say(t('statusOutOfRange'))
      await Markloupe.saveSettings({ [el.name]: readValue(el) })
    }
    if (Markloupe.LIVE_KEYS.includes(el.name) || IMMEDIATE_KEYS.includes(el.name)) say(t('statusSaved'))
    else sayReload()
  })

  // 可收合區塊的展開狀態：只是這台電腦上的介面偏好，存在 localStorage
  const OPEN_KEY = 'markloupe:popup-open'
  let opened = []
  try {
    opened = JSON.parse(localStorage.getItem(OPEN_KEY)) || []
  } catch {
    // 讀不到就全部收合
  }
  for (const d of document.querySelectorAll('details.sec')) {
    d.open = opened.includes(d.dataset.sec)
    d.addEventListener('toggle', () => {
      const now = [...document.querySelectorAll('details.sec[open]')].map(x => x.dataset.sec)
      try {
        localStorage.setItem(OPEN_KEY, JSON.stringify(now))
      } catch {
        // 存不了就下次再收合
      }
    })
  }

  $('#cc-reset').addEventListener('click', async () => {
    fillColors({ palette: 'custom', customColors: Markloupe.DEFAULTS.customColors })
    await storeColors(() => Markloupe.DEFAULTS.customColors)
    say(t('statusSaved'))
  })

  /* ---------- 設定匯出與匯入 ---------- */
  // 與跨裝置同步的範圍相同，另含自訂編輯器網址；授權資料夾、閱讀位置與側邊欄寬度屬於這台電腦，不匯出
  const EXPORT_KEYS = [...Markloupe.SYNC_KEYS, 'customCss', 'editorUrl']
  const CHOICES = {
    uiLang: ['auto', 'en', 'zh_TW', 'zh_CN'],
    theme: ['auto', 'light', 'dark'],
    palette: Markloupe.PALETTES,
    shell: Markloupe.SHELLS,
    tableWidth: ['text', 'full'],
    autoRefresh: ['off', 'local', 'all'],
    editor: ['none', 'vscode', 'custom'],
    tocDepth: [1, 2, 3, 4, 6],
    docxPaper: ['A4', 'Letter'],
  }
  const RANGES = { fontSize: [10, 32], lineHeight: [1.2, 2.4], textWidth: [0, 4000], refreshInterval: [300, 10000], docxFontSize: [10, 14] }

  /** 匯入檔的設定逐項檢查型別、選項與範圍；不合法的略過 */
  function importable(data) {
    const src = data?.settings
    if (!src || typeof src !== 'object' || data.markloupe !== 1) return null
    const patch = {}
    let skipped = 0
    for (const key of EXPORT_KEYS) {
      if (!(key in src)) continue
      const v = src[key]
      const def = Markloupe.DEFAULTS[key]
      let ok = typeof v === typeof def
      if (ok && CHOICES[key]) ok = CHOICES[key].includes(v)
      if (ok && RANGES[key]) ok = Number.isFinite(v) && v >= RANGES[key][0] && v <= RANGES[key][1]
      if (ok && key === 'textWidth') ok = v === 0 || v >= 480
      if (ok && key === 'customColors') patch[key] = { light: Markloupe.customColorsFor(v, 'light'), dark: Markloupe.customColorsFor(v, 'dark') }
      else if (ok) patch[key] = v
      else skipped++
    }
    return { patch, skipped }
  }

  $('#settings-export').addEventListener('click', async () => {
    const s = await Markloupe.loadSettings()
    const data = { markloupe: 1, exported: new Date().toISOString(), settings: Object.fromEntries(EXPORT_KEYS.map(k => [k, s[k]])) }
    const url = URL.createObjectURL(new Blob([`${JSON.stringify(data, null, 2)}\n`], { type: 'application/json' }))
    const a = document.createElement('a')
    a.href = url
    a.download = 'markloupe-settings.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 10000)
  })

  /*
   * 匯入直接在 popup 選檔。macOS 的 Chrome 全螢幕時，檔案選擇視窗會讓 popup 關閉、收不到選取的檔案
   * （https://issues.chromium.org/issues/398288319），這時改在分頁中選檔。
   * 全螢幕狀態先取好：按下按鈕後才等待查詢，檔案選擇視窗可能因為已不是使用者操作而開不起來
   */
  const importPage = new URLSearchParams(location.search).has('import')
  const templatePage = new URLSearchParams(location.search).has('template')
  const mac = /mac/i.test(navigator.userAgentData?.platform ?? navigator.platform)
  let importInTab = false
  if (mac && !importPage && !templatePage) chrome.windows.getCurrent().then(w => (importInTab = w.state === 'fullscreen'))
  $('#settings-import').addEventListener('click', () => {
    if (importInTab) chrome.tabs.create({ url: chrome.runtime.getURL('src/popup/popup.html?import') })
    else $('#settings-file').click()
  })
  if (importPage) {
    $('#settings-import-hint').hidden = false
    $('#settings-import').scrollIntoView({ block: 'center' })
    $('#settings-import').focus()
  }
  $('#settings-file').addEventListener('change', async e => {
    const file = e.target.files[0]
    e.target.value = '' // 同一個檔案可以再選一次
    if (!file) return
    let result = null
    try {
      result = importable(JSON.parse(await file.text()))
    } catch {
      // 不是 JSON
    }
    if (!result || !Object.keys(result.patch).length) return say(t('importInvalid'), 4000)
    await Markloupe.saveSettings(result.patch)
    await reload()
    say(t(result.skipped ? 'importPartial' : 'importDone', String(Object.keys(result.patch).length), String(result.skipped)), 4000)
  })

  /* ---------- 匯出 Word 的範本：只存在這台電腦 ---------- */
  async function showTemplate() {
    const tpl = (await chrome.storage.local.get(Markloupe.DOCX_TEMPLATE_KEY))[Markloupe.DOCX_TEMPLATE_KEY]
    $('#docx-template-name').textContent = tpl ? tpl.name : t('docxTemplateNone')
    $('#docx-template-name').title = tpl?.name || ''
    $('#docx-template-remove').hidden = !tpl
  }
  $('#docx-template-pick').addEventListener('click', () => {
    if (importInTab) chrome.tabs.create({ url: chrome.runtime.getURL('src/popup/popup.html?template') })
    else $('#docx-template-file').click()
  })
  if (templatePage) {
    $('#docx-template-pick').closest('details').open = true
    $('#docx-template-pick').scrollIntoView({ block: 'center' })
    $('#docx-template-pick').focus()
  }
  $('#docx-template-file').addEventListener('change', async e => {
    const file = e.target.files[0]
    e.target.value = '' // 同一個檔案可以再選一次
    if (!file) return
    try {
      const tpl = await Markloupe.readDocxTemplate(file)
      await chrome.storage.local.set({ [Markloupe.DOCX_TEMPLATE_KEY]: tpl })
      say(t('docxTemplateSaved', tpl.name), 4000)
    } catch (err) {
      say(t(err.message.startsWith('docxTemplate') ? err.message : 'docxTemplateInvalid'), 4000)
    }
    showTemplate()
  })
  $('#docx-template-remove').addEventListener('click', async () => {
    await chrome.storage.local.remove(Markloupe.DOCX_TEMPLATE_KEY)
    showTemplate()
  })
  showTemplate()

  /* ---------- 網站授權 ---------- */
  // 從工具列開啟時，activeTab 讓 popup 讀得到目前分頁的網址；設定頁開在分頁裡時沒有對應的網頁
  async function markdownTab() {
    if (await chrome.tabs.getCurrent()) return null
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    if (!Markloupe.siteOrigin(tab?.url) || !Markloupe.isMarkdownUrl(tab.url)) return null
    // 網址是 .md、內容是網頁的（例如 GitHub 的檔案頁）授權了也不會套用
    const type = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => document.contentType }).then(r => r[0].result, () => null)
    return type === 'text/html' ? null : tab
  }
  markdownTab().catch(() => null).then(tab => {
    chrome.storage.session.remove(Markloupe.GRANT_RELOAD_KEY) // 上次沒有回答權限對話框時留下的
    Markloupe.bindWebAccess($('#web-access'), tab)
    Markloupe.bindSites({ row: $('#site-access-row'), box: $('#site-access'), text: $('#site-access-text'), list: $('#sites') }, tab)
  })

  // 本機檔案存取權限提示
  chrome.extension.isAllowedFileSchemeAccess(allowed => {
    $('#file-warning').hidden = allowed
  })
  $('#open-details').addEventListener('click', () => {
    chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` })
  })
  $('#manage-roots').addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('src/grant/grant.html') })
  })
  $('#help').append(Markloupe.icon('help'))
  $('#shortcuts').append(Markloupe.icon('keyboard'))
  $('#help').addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('src/welcome/welcome.html') })
  })
  $('#shortcuts').addEventListener('click', () => {
    chrome.tabs.create({ url: 'chrome://extensions/shortcuts' })
  })
})()
