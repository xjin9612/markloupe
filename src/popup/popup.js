'use strict'
// 設定面板：表單欄位名稱與設定鍵一一對應，變更即存
if (chrome.extension.getViews({ type: 'popup' }).includes(window)) document.documentElement.classList.add('in-popup')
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
  const ask = $('#ask')

  function node(tag, props, kids = []) {
    const n = Object.assign(document.createElement(tag), props)
    n.append(...kids)
    return n
  }
  const iconButton = (name, label, fn) => {
    const b = node('button', { type: 'button', className: 'ml-x ml-lit', title: label, onclick: fn }, [Markloupe.icon(name)])
    b.setAttribute('aria-label', label)
    return b
  }

  /**
   * action：{ label, fn }，在提示後面加一顆按鈕；滑鼠停在提示上或焦點在按鈕上時暫停倒數
   * bad：沒有照使用者要的完成；欄位的值不能用時不用這個，說明寫在欄位下面
   */
  function say(text, { bad = false, ms = bad ? 6000 : 1500, action = null } = {}) {
    status.classList.toggle('bad', bad)
    status.replaceChildren(Markloupe.icon(bad ? 'warn' : 'check'), node('span', { textContent: text }))
    if (action) status.append(node('button', { type: 'button', className: 'ml-button', textContent: action.label, onclick: action.fn }))
    say.ms = ms
    clearTimeout(say.t)
    say.t = setTimeout(() => status.replaceChildren(), ms)
  }
  /** 沒有完成時拋出例外；釘選已滿（full）與不能復原（stale）不算 */
  async function send(msg) {
    const res = await chrome.runtime.sendMessage(msg)
    if (!['ok', 'full', 'stale'].includes(res?.status)) throw new Error(res?.error)
    return res
  }
  /**
   * 清除 what（見 background 的 clear）並附「復原」；復原沒有完成時按鈕留著，可以再按
   * @param {() => unknown} [after] 清除與復原之後更新畫面
   */
  async function clear(what, text, after = () => {}) {
    const { had, undo } = await send({ type: 'clear', what })
    const refresh = async () => after() // 畫面沒更新成功時，結果與「復原」照樣要說
    const action = {
      label: t('undo'),
      fn: async () => {
        const res = await send({ type: 'restore', what: what.split('-')[0], undo }).catch(() => null)
        if (!res) return say(t('saveFailed'), { bad: true, ms: 8000, action })
        say(t(res.status === 'ok' ? 'restored' : 'undoStale'), { bad: res.status !== 'ok' })
        await refresh().catch(() => {})
      },
    }
    if (undo) say(text, { ms: 8000, action })
    else say(what === 'recent-off' && !had ? t('statusSaved') : text)
    await refresh().catch(() => {})
  }
  /** 事件處理函式存檔失敗時說明；選項換回存著的值，輸入的文字與其他欄位不動 */
  const saving = fn => async e => {
    try {
      await fn(e)
    } catch {
      say(t('saveFailed'), { bad: true })
      if (!e?.target?.matches?.('textarea, input[type=text]')) await showStored(e?.target).catch(() => {})
    }
  }
  /** 把 el 換回存著的值；沒有 el 時是主題與介面的選擇 */
  async function showStored(el) {
    const s = Markloupe.known({ ...(await Markloupe.loadSettings()), syncEnabled: await Markloupe.isSyncEnabled() })
    if (el?.dataset?.font) fillFonts(s, el.dataset.font)
    else if (el?.name === 'textWidth' || el?.name === 'customWidth') fillWidth(s)
    else if (el?.name) fillField(el, s)
    if (el?.name === 'editor') showUrl()
    if (el?.name === 'enabled') showEnabled(s.enabled)
    if (!el?.name) theme?.set(s.theme), shell?.set(s.shell)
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
    if (!tabId) return say(t('statusSavedReload'), { ms: 4000 })
    const fn = () => {
      chrome.tabs.reload(tabId)
      window.close()
    }
    say(t('statusSavedReload'), { ms: 8000, action: { label: t('reloadTab'), fn } })
  }

  function fillField(el, s) {
    const value = s[el.name]
    if (value === undefined) return
    if (el.type === 'checkbox') el.checked = !!value
    else if (el.type === 'radio') {
      for (const r of form.querySelectorAll(`[name="${el.name}"]`)) r.checked = r.value === value
    } else el.value = String(value)
  }

  /** 不在預設選項中的寬度視為自訂 */
  function fillWidth(s) {
    const preset = Markloupe.WIDTH_PRESETS.includes(s.textWidth)
    widthSel.value = preset ? String(s.textWidth) : 'custom'
    customRow.hidden = preset
    customInput.value = preset ? '' : String(s.textWidth)
  }

  function fill(stored) {
    const s = Markloupe.known(stored)
    for (const el of form.querySelectorAll('[name]')) fillField(el, s)
    fillWidth(s)
    showUrl()
    showEnabled(s.enabled)
    theme?.set(s.theme)
    shell?.set(s.shell)
    fillColors(s)
    fillFonts(s)
    summarize(s)
  }

  function showEnabled(on) {
    Markloupe.swapLabel($('#enabled-text'), t(on ? 'popupEnable' : 'popupOff'), [t('popupEnable'), t('popupOff')])
  }

  /** 標出欄位的值不能用，並把說明 note 連到欄位；隱藏的說明仍會被念出，沒有錯時要拿掉 */
  function markFault(input, note, on) {
    if (on) input.setAttribute('aria-describedby', note.id)
    else input.removeAttribute('aria-describedby')
    input.setAttribute('aria-invalid', String(on))
  }
  const editorUrlBad = url => !!url && !Markloupe.editorTemplate({ editor: 'custom', editorUrl: url })
  /** 選了「自訂」才顯示網址；網址不能用時說明 */
  function showUrl() {
    const input = form.querySelector('[name=editorUrl]')
    const custom = form.querySelector('[name=editor]').value === 'custom'
    const bad = custom && editorUrlBad(input.value.trim())
    $('#editor-url-row').hidden = !custom
    $('#editor-url-fault').hidden = !bad
    markFault(input, $('#editor-url-fault'), bad)
  }

  /** 首頁每個分類下面的一行字：目前的設定 */
  function summarize(stored) {
    const s = Markloupe.known(stored)
    const width = s.textWidth ? String(s.textWidth) : t('widthFull')
    const text = {
      layout: `${t({ entry: 'shellEntry', toolbar: 'shellToolbar', tabs: 'shellTabs' }[s.shell])}・${width}`,
      reading: `${t('secRefresh')}${t('colon')}${t({ off: 'refreshOff', local: 'refreshLocalShort', all: 'refreshAllShort' }[s.autoRefresh])}`,
      files: `${t('secEditor')}${t('colon')}${{ none: t('editorNone'), vscode: 'VS Code', custom: t('widthCustomShort') }[s.editor]}`,
      word: `${s.docxPaper}・${s.docxFontSize} pt`,
      more: `${t('uiLang')}・CSS`,
    }
    for (const [page, line] of Object.entries(text)) $(`[data-go=${page}] small`).textContent = line
  }

  /** 設定已經存好：讀不到時只是摘要沒更新 */
  const showSummary = () => Markloupe.loadSettings().then(summarize, () => {})

  /** 改用設定中的介面語言，並重寫由程式產生的文字 */
  async function applyLanguage(setting) {
    await Markloupe.initI18n(setting)
    Markloupe.localize()
    labelColors()
    buildChoices()
    sizeSelects()
    const s = await Markloupe.loadSettings()
    summarize(s)
    showEnabled(s.enabled)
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
  function fillFonts(s, only) {
    for (const sel of form.querySelectorAll('select[data-font]')) {
      const key = sel.dataset.font
      if (only && key !== only) continue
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
    markFault(input, $('#cc-warning'), false)
    form.querySelector(`[data-swatch="${cc}"]`).style.background = value
  }

  function fillColors(s) {
    preview(null)
    colors = { light: Markloupe.customColorsFor(s.customColors, 'light'), dark: Markloupe.customColorsFor(s.customColors, 'dark') }
    for (const el of form.querySelectorAll('input[data-cc]')) showColor(el.dataset.cc, colorOf(el.dataset.cc))
    pickColor(picker.cc)
    showPalettes()
    labelColors()
  }

  /** 配色選項上的小圖：每一組的底色、文字與強調色取自 tokens.css，自訂的取自設定 */
  function showPalettes() {
    const dark = document.documentElement.dataset.mlTheme === 'dark' ? 'dark' : 'light'
    const rules = [...document.styleSheets].flatMap(sheet => [...sheet.cssRules]).filter(x => x.selectorText?.includes(`[data-ml-theme="${dark}"]`))
    for (const el of form.querySelectorAll('.pal')) {
      const name = el.dataset.palette
      const of = selector => rules.find(x => x.selectorText.includes(selector) && x.style.getPropertyValue('--bg'))?.style
      const css = name === 'custom' ? null : of(name === 'github' ? 'html.ml-ui' : `[data-ml-palette="${name}"]`)
      for (const [v, key] of [['--b', 'bg'], ['--f', 'fg'], ['--a', 'accent']]) el.style.setProperty(v, css ? css.getPropertyValue(`--${key}`) : colors[dark][key])
    }
  }

  /** 依介面語言寫入的文字；切換介面語言時要重寫 */
  function labelColors() {
    for (const el of form.querySelectorAll('[data-cc], [data-swatch]')) el.setAttribute('aria-label', colorName(el.dataset.cc || el.dataset.swatch))
    showContrast()
  }

  /** 文字與強調色由使用者決定，不自動調整；對比不足時提醒。有色碼不能用時先說明色碼 */
  function showContrast() {
    const bad = !!form.querySelector('[data-cc][aria-invalid=true]')
    $('#cc-warning').classList.toggle('fault', bad)
    if (bad) return ($('#cc-warning').textContent = t('colorInvalid'))
    const low = []
    for (const theme of ['light', 'dark']) {
      for (const key of ['fg', 'accent']) {
        const ratio = Markloupe.contrastRatio(colors[theme][key], colors[theme].bg)
        if (ratio < 4.5) low.push(`${colorName(`${theme}.${key}`)} ${ratio.toFixed(1)}:1`)
      }
    }
    $('#cc-warning').textContent = low.length ? t('colorLowContrast', low.join(' / ')) : ''
  }

  async function setColor(cc, value) {
    colors = withColor(colors, cc, value)
    showColor(cc, value)
    showContrast()
    await send({ type: 'save-color', cc, value })
    say(t('statusSaved'))
  }

  async function saveColor(el) {
    const value = Markloupe.parseHexColor(el.value)
    if (!value) {
      markFault(el, $('#cc-warning'), true)
      return showContrast()
    }
    await setColor(el.dataset.cc, value)
    pickColor(el.dataset.cc)
  }

  /* 調色區塊：拖動時閱讀頁即時預覽，放開才存檔；拖到一半關閉 popup 時回到原本的顏色 */
  const picker = { cc: 'light.bg', h: 0, s: 0, v: 0 }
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

  /** 換成調整這個顏色 */
  function pickColor(cc) {
    Object.assign(picker, { cc }, hexToHsv(colorOf(cc)))
    for (const el of form.querySelectorAll('[data-swatch]')) el.setAttribute('aria-pressed', String(el.dataset.swatch === cc))
    drawPicker()
  }

  function pickerChanged() {
    const hex = hsvToHex(picker)
    colors = withColor(colors, picker.cc, hex)
    showColor(picker.cc, hex)
    showContrast()
    drawPicker()
    schedulePreview()
  }

  /** 先存檔再結束預覽，閱讀頁不會閃回舊顏色 */
  function commitColor() {
    cancelAnimationFrame(previewFrame)
    const { cc } = picker
    const value = colorOf(cc)
    saving(async () => {
      try {
        await setColor(cc, value)
      } catch (err) {
        const [theme, key] = cc.split('.')
        const stored = Markloupe.customColorsFor((await Markloupe.loadSettings()).customColors, theme)[key]
        if (colorOf(cc) !== value) throw err // 又換了顏色
        colors = withColor(colors, cc, stored)
        showColor(cc, colorOf(cc))
        showContrast()
        if (picker.cc === cc) pickColor(cc)
        throw err
      }
    })().finally(() => preview(null))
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
  sv.addEventListener('lostpointercapture', commitColor)
  sv.addEventListener('keydown', e => {
    const step = e.shiftKey ? 0.1 : 0.02
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key]
    if (!d) return
    e.preventDefault()
    picker.s = clamp(picker.s + d[0])
    picker.v = clamp(picker.v + d[1])
    pickerChanged()
    commitColor()
  })
  hue.addEventListener('input', () => {
    picker.h = Number(hue.value)
    if (picker.s < 0.02) picker.s = 0.3 // 灰階沒有色相，調了看不出變化
    pickerChanged()
  })
  hue.addEventListener('change', commitColor)
  for (const el of form.querySelectorAll('[data-swatch]')) {
    el.addEventListener('click', () => {
      pickColor(el.dataset.swatch)
      sv.focus()
    })
  }
  for (const el of form.querySelectorAll('input[data-cc]')) el.addEventListener('focus', () => pickColor(el.dataset.cc))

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
  const updateRecent = msg => send({ type: 'recent-update', ...msg })
  function recentRow(entry, pinned) {
    const { name, where, full } = describe(entry.url)
    const title = entry.title || name
    const open = node('button', { type: 'button', className: 'doc-open', title: full }, [node('b', { textContent: title }), node('small', { textContent: where })])
    open.addEventListener('click', () => {
      chrome.tabs.create({ url: entry.url })
      window.close()
    })
    const pin = iconButton('pin', t(pinned ? 'recentUnpin' : 'recentPin'), saving(async () => {
      const res = await updateRecent({ action: pinned ? 'unpin' : 'pin', url: entry.url, title: entry.title })
      if (res.status === 'full') say(t('recentPinFull', res.limit), { bad: true })
    }))
    pin.setAttribute('aria-pressed', String(pinned))
    const remove = pinned ? [] : [iconButton('close', t('recentRemove'), saving(() => updateRecent({ action: 'remove', url: entry.url })))]
    pin.dataset.act = 'pin'
    if (remove[0]) remove[0].dataset.act = 'remove'
    const li = node('li', { className: 'doc' }, [open, ...remove, pin])
    li.dataset.words = `${title} ${where}`.toLowerCase()
    li.dataset.url = entry.url
    return li
  }
  async function renderRecent() {
    const data = await chrome.storage.local.get([Markloupe.RECENT_KEY, Markloupe.PINNED_KEY])
    const pinned = data[Markloupe.PINNED_KEY] || []
    const pinnedUrls = new Set(pinned.map(e => e.url))
    const recent = (data[Markloupe.RECENT_KEY] || []).filter(e => !pinnedUrls.has(e.url))
    const list = $('#recent-list')
    const redraw = () => {
      list.replaceChildren(...pinned.map(e => recentRow(e, true)), ...recent.map(e => recentRow(e, false)))
      list.hidden = !list.children.length
      if (ask.value) search() // 焦點只能放在搜尋後還看得到的項目
    }
    Markloupe.redrawKeepingFocus(list, { items: '.doc:not(.miss)', keyOf: li => li.dataset.url, empty: () => ask, redraw })
    $('#recent-empty').hidden = !list.hidden
    const any = !!data[Markloupe.RECENT_KEY]?.length
    const at = document.activeElement
    $('#recent-head').hidden = !any
    $('#recent-clear').disabled = !any
    if (any) return
    // 剛按下的「清除」不能再按了
    if ($('#recent-head').contains(at)) ask.focus()
    else if (at === $('#recent-clear')) $('#f-recentFiles').focus()
  }
  Markloupe.glide($('#recent-list'), '.doc')
  const CLEARED = { recent: 'recentCleared', positions: 'positionsCleared' }
  for (const el of form.querySelectorAll('[data-clear]')) el.addEventListener('click', saving(() => clear(el.dataset.clear, t(CLEARED[el.dataset.clear]))))
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (Markloupe.RECENT_KEY in changes || Markloupe.PINNED_KEY in changes)) renderRecent()
  })
  renderRecent()

  /* ---------- 頁面 ---------- */
  const pages = $('#pages')
  let at = 'home'
  /** 換到另一頁；回到首頁時焦點回到剛才的分類 */
  function go(page) {
    const from = at
    at = page
    ask.value = ''
    search()
    const el = $(`[data-page=${page}]`)
    el.classList.remove('fwd', 'back-in')
    el.classList.add(page === 'home' ? 'back-in' : 'fwd')
    pages.scrollTop = 0
    const target = page === 'home' ? $(`[data-go=${from}]`) || $('.pal input:checked') : el.querySelector('.back')
    target?.focus({ preventScroll: true })
  }
  for (const el of form.querySelectorAll('[data-go]')) el.addEventListener('click', () => go(el.dataset.go))
  for (const el of form.querySelectorAll('.back')) {
    el.append(Markloupe.icon('chevron-left'))
    el.addEventListener('click', () => go('home'))
  }
  // 選「自訂」就進去調色；已經選了自訂時再按一次也會進去
  $('.pal[data-palette=custom] input').addEventListener('click', () => go('colors'))

  /* ---------- 搜尋：各頁符合的設定直接列出來改 ---------- */
  let english = {} // 用英文名稱也找得到
  fetch(chrome.runtime.getURL('_locales/en/messages.json')).then(async res => (english = await res.json()), () => {})
  function wordsOf(el) {
    const keys = [...el.querySelectorAll('[data-i18n]')].map(x => english[x.dataset.i18n]?.message)
    const names = [...el.querySelectorAll('[name], [data-font]')].map(x => x.name || x.dataset.font)
    const titles = [...el.querySelectorAll('[title]')].map(x => x.title)
    const section = el.closest('.set')?.previousElementSibling
    // 這一組沒有自己的標題時，用頁面的標題找得到
    const heading = section?.matches('.sec') && !section.querySelector('[data-i18n]:not(small)') ? el.closest('.page').querySelector('h2') : null
    if (heading) keys.push(heading.textContent, english[heading.dataset.i18n]?.message)
    return [el.textContent, section?.matches('.sec') ? section.textContent : '', ...keys, ...names, ...titles].join(' ').toLowerCase()
  }
  function search() {
    const q = ask.value.trim().toLowerCase()
    document.body.classList.toggle('searching', !!q)
    $('#ask-clear').classList.toggle('ml-gone', !ask.value)
    let any = false
    for (const page of form.querySelectorAll('.page')) {
      let hits = 0
      for (const el of page.querySelectorAll('.item, .doc, .look, .cc')) {
        const words = el.matches('.doc') ? el.dataset.words : el.matches('.cc') ? '' : el.matches('.look') ? `${wordsOf(el)} ${wordsOf($('.cc-grid'))} ${t('popupMain')} ${t('theme')} ${t('fontSize')} theme palette color font size` : wordsOf(el)
        const hit = !q || words.toLowerCase().includes(q)
        el.classList.toggle('miss', !hit)
        if (hit) hits++
      }
      for (const set of page.querySelectorAll('.set')) set.classList.toggle('miss', !!q && !set.querySelector('.item:not(.miss)'))
      page.hidden = q ? !hits : page.dataset.page !== at
      any ||= hits > 0
    }
    $('#no-hits').hidden = !q || any
  }
  ask.addEventListener('input', () => {
    pages.scrollTop = 0
    search()
  })
  $('#ask-clear').addEventListener('click', () => {
    ask.value = ''
    search()
    ask.focus()
  })
  form.addEventListener('keydown', e => {
    if (e.key === '/' && !e.target.closest('input, textarea, select')) {
      e.preventDefault()
      ask.focus()
    } else if (e.key === 'Escape' && !e.defaultPrevented && (ask.value || at !== 'home')) {
      e.preventDefault() // 先清除搜尋、再回首頁，最後一次才由瀏覽器關閉 popup
      if (!ask.value) return go('home')
      ask.value = ''
      search()
    }
  })

  /* ---------- 控制項 ---------- */
  let theme = null
  let shell = null
  /** 主題與介面的選項：文字依介面語言，換語言時重建 */
  function buildChoices() {
    const pick = key => saving(async value => {
      await Markloupe.saveSettings({ [key]: value })
      say(t('statusSaved'))
      await showSummary()
    })
    const now = { theme: theme?.value ?? 'auto', shell: shell?.value ?? Markloupe.DEFAULTS.shell }
    const keep = (key, control) => ({
      value: now[key],
      set(v) {
        this.value = v
        control.set(v)
      },
    })
    const save = { theme: pick('theme'), shell: pick('shell') }
    const seg = Markloupe.segment([['auto', t('themeSystem')], ['light', t('themeLight')], ['dark', t('themeDark')]], { value: now.theme, pick: v => ((theme.value = v), save.theme(v)), label: t('theme') })
    const picks = Markloupe.shellPicker({ value: now.shell, pick: v => ((shell.value = v), save.shell(v)) })
    $('#theme').replaceChildren(seg.el)
    $('#shell').replaceChildren(picks.el)
    theme = keep('theme', seg)
    shell = keep('shell', picks)
  }
  // 主題由 shared/theme.js 套用，配色選項的小圖跟著換
  new MutationObserver(showPalettes).observe(document.documentElement, { attributeFilter: ['data-ml-theme'] })

  /** 下拉選單照最長的選項留寬度，換選項時不變 */
  function sizeSelects() {
    const pen = new OffscreenCanvas(1, 1).getContext('2d')
    pen.font = `600 14px ${getComputedStyle(document.body).fontFamily}`
    for (const sel of form.querySelectorAll('select')) sel.style.width = `${Math.ceil(Math.max(...[...sel.options].map(o => pen.measureText(o.textContent).width))) + 48}px`
  }

  for (const input of form.querySelectorAll('input[type=number]')) {
    input.id ||= `f-${input.name}`
    const label = input.closest('label')
    if (label) label.htmlFor = input.id // 標籤裡第一個控制項會變成減少鈕，要指名是輸入框
    const letter = input.name === 'fontSize'
    const step = (dir, icon) => {
      const b = node('button', { type: 'button', className: 'ml-button', tabIndex: -1 }, [letter ? `A${dir < 0 ? '−' : '+'}` : Markloupe.icon(icon)])
      b.setAttribute('aria-hidden', 'true') // 鍵盤與螢幕閱讀器直接操作輸入框
      b.addEventListener('click', () => {
        if (dir < 0) input.stepDown()
        else input.stepUp()
        input.dispatchEvent(new Event('change', { bubbles: true }))
      })
      return b
    }
    const box = node('span', { className: 'num' })
    input.replaceWith(box)
    box.append(step(-1, 'minus'), input, step(1, 'plus'))
  }
  for (const el of form.querySelectorAll('[data-icon]')) el.prepend(Markloupe.icon(el.dataset.icon))
  for (const el of form.querySelectorAll('.cat')) el.append(Markloupe.icon('chevron-right'))
  $('.ask').prepend(Markloupe.icon('search'))
  $('#ask-clear').append(Markloupe.icon('close'))
  $('#site-access-row .card-icon').append(Markloupe.icon('globe'))
  $('#local-row .card-icon').append(Markloupe.icon('file'))
  $('#local-row .card-ok').append(Markloupe.icon('check'))
  Markloupe.glide($('.cats'), '.cat')
  Markloupe.trackLight()

  buildChoices()
  sizeSelects()
  fill({ ...(await Markloupe.loadSettings()), syncEnabled: await Markloupe.isSyncEnabled() })

  /** 超出範圍或不合間隔的數值，取最接近的 */
  function nearest(el) {
    const [min, max, step, typed] = [el.min, el.max, el.step, el.value].map(Number)
    const near = Math.min(max, Math.max(min, typed))
    return Number((min + Math.round((near - min) / step) * step).toFixed(2))
  }

  // 外觀設定（LIVE_KEYS）以外，不必重新整理閱讀頁就生效的設定
  const IMMEDIATE_KEYS = ['enabled', 'syncEnabled', 'recentFiles', 'docxFontSize', 'docxPaper']
  form.addEventListener('change', saving(async e => {
    const el = e.target
    if (el.dataset.cc) return saveColor(el)
    if (el.dataset.font || el.dataset.fontCustom) return saveFont(el)
    if (!el.name) return
    let note = '' // 存了，但不完全照輸入的值
    if (el.name === 'enabled') showEnabled(el.checked)
    if (el.name === 'textWidth') {
      if (el.value === 'custom') {
        customRow.hidden = false
        customInput.focus()
        return
      }
      customRow.hidden = true
      await Markloupe.saveSettings({ textWidth: Number(el.value) })
    } else if (el.name === 'editor') {
      showUrl()
      await Markloupe.saveSettings({ editor: el.value })
    } else if (el.name === 'editorUrl') {
      const editorUrl = el.value.trim()
      showUrl()
      if (editorUrlBad(editorUrl)) return
      await Markloupe.saveSettings({ editorUrl })
    } else if (el.name === 'recentFiles' && !el.checked) {
      return clear('recent-off', t('recentCleared'), async () => fillField(el, await Markloupe.loadSettings()))
    } else if (el.name === 'recentFiles') {
      await Markloupe.saveSettings({ recentFiles: true })
      el.checked = true // 前一次的關閉可能剛把它換回去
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
      if (Markloupe.cssBytes(el.value) > Markloupe.CUSTOM_CSS_MAX_BYTES) note = t('customCssTooLarge')
    } else if (el.type === 'number') {
      if (el.value === '') {
        const s = await Markloupe.loadSettings()
        if (el.value !== '') return // 等待期間又開始輸入
        return el === customInput ? fillWidth(s) : fillField(el, s)
      }
      const value = nearest(el)
      if (value !== Number(el.value)) note = t('statusOutOfRange', String(value))
      el.value = String(value)
      await Markloupe.saveSettings({ [el === customInput ? 'textWidth' : el.name]: value })
    } else await Markloupe.saveSettings({ [el.name]: readValue(el) })
    if (note) say(note, { bad: true })
    else if (Markloupe.LIVE_KEYS.includes(el.name) || IMMEDIATE_KEYS.includes(el.name)) say(t('statusSaved'))
    else sayReload()
    await showSummary()
  }))

  $('#cc-reset').addEventListener('click', saving(() => clear('colors', t('colorsReset'), async () => fillColors(await Markloupe.loadSettings()))))

  /* ---------- 設定匯出與匯入 ---------- */
  // 與跨裝置同步的範圍相同，另含自訂編輯器網址；授權資料夾、閱讀位置與側邊欄寬度屬於這台電腦，不匯出
  const EXPORT_KEYS = [...Markloupe.SYNC_KEYS, 'customCss', 'editorUrl']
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
      if (ok && Markloupe.CHOICES[key]) ok = Markloupe.CHOICES[key].includes(v)
      if (ok && RANGES[key]) ok = Number.isFinite(v) && v >= RANGES[key][0] && v <= RANGES[key][1]
      if (ok && key === 'textWidth') ok = v === 0 || v >= 480
      if (ok && key === 'editorUrl') ok = !editorUrlBad(v.trim())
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
    go('more')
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
    if (!result || !Object.keys(result.patch).length) return say(t('importInvalid'), { bad: true })
    try {
      await Markloupe.saveSettings(result.patch)
    } catch {
      return say(t('saveFailed'), { bad: true })
    }
    await reload()
    say(t(result.skipped ? 'importPartial' : 'importDone', String(Object.keys(result.patch).length), String(result.skipped)), { bad: !!result.skipped, ms: 4000 })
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
    go('word')
    $('#docx-template-pick').scrollIntoView({ block: 'center' })
    $('#docx-template-pick').focus()
  }
  $('#docx-template-file').addEventListener('change', async e => {
    const file = e.target.files[0]
    e.target.value = '' // 同一個檔案可以再選一次
    if (!file) return
    let tpl
    try {
      tpl = await Markloupe.readDocxTemplate(file)
    } catch (err) {
      return say(t(err.message.startsWith('docxTemplate') ? err.message : 'docxTemplateInvalid'), { bad: true })
    }
    try {
      await send({ type: 'save-template', value: tpl })
      say(t('docxTemplateSaved', tpl.name), { ms: 4000 })
    } catch {
      say(t('saveFailed'), { bad: true })
    }
    showTemplate()
  })
  $('#docx-template-remove').addEventListener('click', saving(() => clear('template', t('docxTemplateRemoved'), showTemplate)))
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
    Markloupe.bindSites({ row: $('#site-access-row'), box: $('#site-access'), text: $('#site-host'), list: $('#sites') }, tab)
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
  // 目前的分頁是本機文件，而且讀得到網址：顯示檔名
  chrome.tabs.getCurrent().then(async self => {
    if (self) return
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    if (!tab?.url?.startsWith('file:') || !Markloupe.isMarkdownUrl(tab.url)) return
    $('#local-name').textContent = $('#local-name').title = describe(tab.url).name
    $('#local-row').hidden = false
  })
  $('#help').addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('src/welcome/welcome.html') })
  })
  $('#shortcuts').addEventListener('click', () => {
    chrome.tabs.create({ url: 'chrome://extensions/shortcuts' })
  })
})()
