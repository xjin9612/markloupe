'use strict'
// 表格增強：拖拉欄寬、點表頭排序、篩選列、複製為 TSV、換行切換、全螢幕
var Markloupe = globalThis.Markloupe || (globalThis.Markloupe = {})

;(() => {
  const { h, t } = Markloupe

  const collators = new Map()
  /** 依文件語言比較文字，沒有寫語言時依介面語言 */
  function collatorFor(el) {
    const lang = el.closest('[lang]')?.lang || Markloupe.uiLanguage()
    if (!collators.has(lang)) {
      const opts = { numeric: true, sensitivity: 'base' }
      let collator
      try {
        collator = new Intl.Collator(lang, opts)
      } catch {
        // 文件寫的語言代碼不合法
        collator = new Intl.Collator(Markloupe.uiLanguage() || undefined, opts)
      }
      collators.set(lang, collator)
    }
    return collators.get(lang)
  }

  /* ---------- 排序值解析 ---------- */
  // 只換算明確的容量單位；單一字母（k、m…）可能是分鐘、公尺，不換算
  const SIZE_UNIT = { b: 1, kb: 1e3, kib: 1024, mb: 1e6, mib: 1024 ** 2, gb: 1e9, gib: 1024 ** 3, tb: 1e12, tib: 1024 ** 4 }
  const NUM_RE = /^([-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)\s*([^\d\s]{0,4})$/i

  function parseNumber(s) {
    // 去掉千分位、貨幣符號
    const t = s.replace(/[,\s_]/g, '').replace(/^(?:NT\$|US\$|[$€£¥₩])/i, '')
    const m = NUM_RE.exec(t)
    if (!m) return null
    let n = parseFloat(m[1])
    const unit = m[2].toLowerCase()
    if (unit && SIZE_UNIT[unit]) n *= SIZE_UNIT[unit]
    return Number.isFinite(n) ? n : null
  }

  // 時間長度換算成秒；m 可能是公尺，另外處理
  const TIME_UNIT = {}
  for (const [sec, names] of [
    [1e-9, 'ns'],
    [1e-6, 'us µs μs'],
    [1e-3, 'ms msec msecs 毫秒'],
    [1, 's sec secs second seconds 秒 秒鐘 秒钟'],
    [60, 'min mins minute minutes 分 分鐘 分钟'],
    [3600, 'h hr hrs hour hours 時 时 小時 小时'],
    [86400, 'd day days 天 日'],
  ]) for (const n of names.split(' ')) TIME_UNIT[n] = sec
  const DURATION_RE = /^[-+]?(?:\d[\d,]*(?:\.\d+)?\s*[a-zµμ\u4e00-\u9fff]+\s*)+$/i
  const DURATION_PART = /(\d[\d,]*(?:\.\d+)?)\s*([a-zµμ\u4e00-\u9fff]+)/gi

  /** 整欄都是時間長度（90 s、5 min、1h 30m）時回傳各值的秒數，否則回傳 null */
  function parseDurations(values) {
    let sure = false // 出現過 m 以外的時間單位，m 才當成分鐘
    let minutes = false
    const out = []
    for (const v of values) {
      if (!DURATION_RE.test(v)) return null
      let sum = 0
      for (const [, n, name] of v.matchAll(DURATION_PART)) {
        const unit = name.toLowerCase()
        if (unit === 'm') minutes = true
        else if (Object.hasOwn(TIME_UNIT, unit)) sure = true
        else return null
        sum += parseFloat(n.replaceAll(',', '')) * (unit === 'm' ? 60 : TIME_UNIT[unit])
      }
      out.push(v.startsWith('-') ? -sum : sum)
    }
    return sure || !minutes ? out : null
  }

  const NEGATIVE_NUMBER = /^-(?:\d[\d,]*(?:\.\d+)?|\.\d+)%?$/

  const DATE_RE = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2})(\.\d+)?)?\s*(?:(Z)|([-+])(\d{2}):?(\d{2}))?)?$/i
  /** 自行取出各欄位：Date.parse 把只有日期的當成 UTC、有時間的當成當地時間，混在同一欄會排錯。沒寫時區的一律當成 UTC */
  function parseDate(s) {
    const m = DATE_RE.exec(s)
    if (!m) return null
    const [y, mo, d, h, mi, sec] = m.slice(1, 7).map(v => Number(v || 0))
    const day = new Date(Date.UTC(y, mo - 1, d))
    if (day.getUTCMonth() !== mo - 1 || day.getUTCDate() !== d || h > 24 || mi > 59 || sec > 60) return null
    const offset = m[9] ? (m[9] === '-' ? -1 : 1) * (Number(m[10]) * 60 + Number(m[11])) : 0
    return day.getTime() + ((h * 60 + mi - offset) * 60 + sec + Number(m[7] || 0)) * 1000
  }

  // 表示沒有資料的寫法，視為空值
  const BLANK_RE = /^(?:[-–—―－]+|n\/a)?$/i

  function cellText(row, i) {
    const c = row.cells[i]
    return c ? c.textContent.trim() : ''
  }

  /** 各值依欄位內容轉成可比較的鍵：全為時間長度 → 秒數；全為數字 → 數字；全為日期 → 時間戳；否則文字 */
  function sortKeys(values) {
    const durations = parseDurations(values)
    if (durations) return durations
    for (const parse of [parseNumber, parseDate]) {
      const keys = values.map(parse)
      if (keys.every(k => k !== null)) return keys
    }
    return values
  }

  function makeComparator(rows, col) {
    const filled = rows.map(r => [r, cellText(r, col)]).filter(([, v]) => !BLANK_RE.test(v))
    const sorted = sortKeys(filled.map(([, v]) => v))
    const keys = new Map(rows.map(r => [r, null]))
    filled.forEach(([r], i) => keys.set(r, sorted[i]))
    const collator = collatorFor(rows[0])
    const cmp = (a, b) => (typeof a === 'number' ? a - b : collator.compare(a, b))
    return dir => (a, b) => {
      const ka = keys.get(a)
      const kb = keys.get(b)
      // 空值一律排最後
      if (ka === null && kb === null) return 0
      if (ka === null) return 1
      if (kb === null) return -1
      return dir * cmp(ka, kb)
    }
  }

  function headerRow(table) {
    if (table.tHead && table.tHead.rows.length) return table.tHead.rows[table.tHead.rows.length - 1]
    const first = table.rows[0]
    return first && first.cells.length && Array.from(first.cells).every(c => c.tagName === 'TH') ? first : null
  }

  function bodyRows(table, head) {
    return Array.from(table.tBodies).flatMap(tb => Array.from(tb.rows)).filter(r => r !== head)
  }

  /*
   * 表格的邊緣陰影：所有表格一起先讀再寫，每個畫面最多排版兩次。
   * 逐張交錯讀寫會各自強制整頁排版，表格多的文件開檔要好幾秒
   */
  const edgeQueue = new Set()
  const flushEdges = Markloupe.rafThrottle(() => {
    const tables = [...edgeQueue]
    edgeQueue.clear()
    const sizes = tables.map(({ scroller: s, inner }) => ({ max: s.scrollWidth - s.clientWidth, left: s.scrollLeft, view: s.clientWidth, inner: inner.clientWidth }))
    tables.forEach((parts, i) => {
      const { max, left, view, inner } = sizes[i]
      parts.view.classList.toggle('ml-more-left', left > 1)
      parts.view.classList.toggle('ml-more-right', left < max - 1)
      // 表格比工具窄時，工具接在列數後面，不飄到表格外；只在第一次量到寬度時決定，拖拉欄寬時不跳
      if (!parts.placed && view) {
        parts.placed = true
        parts.inner.classList.toggle('ml-snug', view < inner - 1)
      }
    })
  })

  const PRINT_WIDTH = 718 // px，A4 直印、Chrome 預設邊界的版面寬度

  /**
   * 標出不拆開單字也放得進紙張的表格，列印樣式只拆其他表格的單字；回傳還原的函式
   * 列印前讀不到使用者選的紙張，一律以 PRINT_WIDTH 判斷
   */
  Markloupe.markPrintTables = function (article) {
    const y = scrollY
    const scrolled = [...article.querySelectorAll('.ml-table-scroll')].map(el => [el, el.scrollLeft, el.scrollTop]).filter(([, x, top]) => x || top)
    article.classList.add('ml-print-measure')
    const fit = [...article.querySelectorAll('.ml-table table')].filter(table => {
      // 引用與清單裡的表格，可用寬度要扣掉縮排
      const wrap = table.closest('.ml-table')
      const indent = Math.max(0, wrap.closest('.markdown-body > *').clientWidth - wrap.clientWidth)
      const width = table.offsetWidth // 收合的 <details> 裡量不到，為 0
      return width > 0 && width + indent + 2 <= PRINT_WIDTH // 2：列印時左右各留 1px 給框線
    })
    article.classList.remove('ml-print-measure')
    for (const table of fit) table.classList.add('ml-print-fit')
    // 量測時表格與文件的大小會變，捲動位置可能被瀏覽器調整
    for (const [el, x, top] of scrolled) el.scrollTo(x, top)
    if (scrollY !== y) scrollTo(0, y)
    return () => {
      for (const table of fit) table.classList.remove('ml-print-fit')
    }
  }

  const FILTER_MIN_ROWS = 5 // 列數達此數量才顯示篩選框

  const CJK_CHAR = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}ー]/u
  const CJK_SHORT = 6 // 不超過這個字數的不折行
  const SHORT_VALUE = /^[-+~$€£¥]?\d.{0,11}$/ // 日期、147 ms、1h 30m、$1,200

  /**
   * 標出不折行與至少留幾個字寬的儲存格（content.css 的 .ml-cell-*）：
   * 中日韓文字每個字之間都能換行，欄位太窄時會一字一行；日期會在 - 後面、數值會在單位前面折行。含圖片的一律算長的，圖片與文字之間才能換行
   */
  function markCells(table) {
    for (const row of table.rows) {
      for (const cell of row.cells) {
        const text = cell.textContent.trim()
        if (SHORT_VALUE.test(text)) cell.classList.add('ml-cell-short')
        if (!CJK_CHAR.test(text)) continue
        const n = [...text.slice(0, 2 * CJK_SHORT + 2)].length // 罕用字在字串裡占兩個單位
        if (n > 1) cell.classList.add(n <= CJK_SHORT && !cell.querySelector('img') ? 'ml-cell-short' : 'ml-cell-long')
      }
    }
  }

  /**
   * 增強單一表格，回傳 { el, filterInput 篩選框（列數少時為 null）, getState, setState }；後兩者供自動更新後還原狀態
   * @param {string[]} [source] 原文的每一行：複製成 Markdown 時沿用原文的列，保留粗體、連結等格式
   */
  Markloupe.enhanceTable = function (table, settings, source) {
    const head = headerRow(table)
    const ths = head ? Array.from(head.cells) : []
    // 有合併儲存格的表頭無法對應欄位，只提供複製與換行等基本功能
    const simple = ths.length > 0 && ths.every(c => c.colSpan === 1) && !table.querySelector('td[colspan], td[rowspan], th[rowspan]')
    const headerKey = ths.map(th => th.textContent.trim()).join('\u0001')

    markCells(table)
    const scroller = h('div', { class: 'ml-table-scroll' })
    const view = h('div', { class: 'ml-table-view' }, [scroller])
    const wrap = h('div', { class: 'ml-table' })
    if (!settings.tableWrap) wrap.classList.add('ml-nowrap')
    table.replaceWith(wrap)
    scroller.append(table)

    // 每個 tbody 保存原始列順序，用於取消排序
    const original = new Map(Array.from(table.tBodies).map(tb => [tb, Array.from(tb.rows)]))
    const rowCount = bodyRows(table, head).length

    /* ----- 表格上方的工具 ----- */
    const count = Markloupe.swapLabel(h('span', { class: 'ml-table-count' }), t('tableRows', String(rowCount)), [t('tableRowsOf', String(rowCount), String(rowCount))])
    const filter =
      rowCount >= FILTER_MIN_ROWS
        ? h('input', {
            class: 'ml-table-filter',
            type: 'search',
            placeholder: t('tableFilter'),
            on: { input: () => applyFilter() },
          })
        : null
    const title = h('span', { class: 'ml-table-title' })
    const bar = h('div', { class: 'ml-tray ml-table-bar', attrs: { role: 'toolbar' } }, [
      h('span', { class: 'ml-tray-name' }, [title, count]),
      filter ? h('label', { class: 'ml-sift' }, [Markloupe.icon('filter'), filter]) : null,
      h('span', { class: 'ml-tray-gap' }),
    ])
    const copy = async (text, done) => Markloupe.toast(t((await Markloupe.copyText(text)) ? done : 'mdCopyFailed'))
    const copyItems = () => [
      { label: t('tableCopyTsv'), icon: 'copy', fn: () => copy(toTSV(), 'tableCopied') },
      { label: t('tableCopyMd'), icon: 'copy', fn: () => copy(toMarkdown(), 'mdCopied') },
    ]
    const toggleWrap = () => {
      wrap.classList.toggle('ml-nowrap')
      syncWrap()
    }
    let wrapBtn = null
    let fullBtn = null
    const syncWrap = () => wrapBtn?.setAttribute('aria-pressed', String(!wrap.classList.contains('ml-nowrap')))
    Markloupe.tools.add(wrap, () => {
      const copyBtn = Markloupe.toolButton('copy', t('copy'), null, { title: t('tableCopyTitle'), cls: 'ml-table-copy', menu: copyItems })
      const csv = Markloupe.toolButton('download', 'CSV', downloadCsv, { title: t('tableDownloadCsv'), cls: 'ml-table-csv' })
      wrapBtn = Markloupe.toolButton('wrap', t('wrap'), toggleWrap, { title: t('tableWrapTitle'), cls: 'ml-table-wrap' })
      fullBtn = Markloupe.toolButton('expand', t('tableFullscreen'), () => toggleFull(), { title: t('tableFullscreenTitle'), iconOnly: true, cls: 'ml-table-full-btn' })
      const more = Markloupe.moreButton(() => [
        ...copyItems(),
        { label: t('tableDownloadCsv'), icon: 'download', fn: downloadCsv },
        { label: t('wrap'), icon: 'wrap', fn: toggleWrap },
        ...(simple ? [{ label: t('tableReset'), icon: 'reset', fn: resetAll }] : []),
        ...(wrap.classList.contains('ml-table-full') ? [] : [{ label: t('tableFullscreen'), icon: 'expand', fn: () => toggleFull() }]),
      ])
      bar.append(Markloupe.kit([copyBtn, csv, wrapBtn, simple ? Markloupe.toolButton('reset', t('tableReset'), resetAll, { title: t('tableResetTitle'), cls: 'ml-table-reset' }) : null, more, fullBtn]))
      syncWrap()
    })
    const inner = h('div', { class: 'ml-table-inner' }, [bar, view])
    wrap.append(inner)
    // 名稱取自所在的章節，沒有章節時是文件標題：整份渲染完才設定
    queueMicrotask(() => {
      bar.setAttribute('aria-label', sectionTitle())
      filter?.setAttribute('aria-label', t('tableFilterNamed', sectionTitle()))
    })

    // 橫向捲動時，還有內容的一側顯示陰影；欄寬拖拉與視窗縮放都會改變可捲動的範圍
    const parts = { wrap, inner, view, scroller, bar }
    const edges = () => {
      edgeQueue.add(parts)
      flushEdges()
    }
    scroller.addEventListener('scroll', edges, { passive: true })
    const ro = new ResizeObserver(edges)
    ro.observe(wrap)
    ro.observe(scroller)
    ro.observe(table)

    const sectionTitle = () => Markloupe.sectionTitle(wrap)

    function applyFilter() {
      const q = filter ? filter.value.trim().toLowerCase() : ''
      const rows = bodyRows(table, head)
      let shown = 0
      for (const r of rows) {
        const hit = !q || r.textContent.toLowerCase().includes(q)
        r.hidden = !hit
        if (hit) shown++
      }
      const all = t('tableRows', String(rows.length))
      Markloupe.swapLabel(count, q ? t('tableRowsOf', String(shown), String(rows.length)) : all, [all, t('tableRowsOf', String(rows.length), String(rows.length))])
      wrap.classList.toggle('ml-filtered', !!q)
    }

    /* 複製與下載都套用目前的排序與篩選：只輸出看得到的列，依畫面上的順序 */
    const shownRows = () => bodyRows(table, head).filter(r => !r.hidden)

    function toTSV() {
      const clean = c => c.innerText.replace(/[\t\r\n]+/g, ' ').trim()
      return [head, ...shownRows()]
        .filter(Boolean)
        .map(r => Array.from(r.cells).map(clean).join('\t'))
        .join('\n')
    }

    /**
     * 原文的表頭、分隔列與每一列；對不上時回傳 null（以 HTML 寫的表格、列數與原文行數不同）
     * 表格在引用或清單裡時，去掉每行前面相同的 > 與縮排
     */
    function sourceRows() {
      const start = Number(table.dataset.mlLine)
      const end = Number(table.dataset.mlEnd)
      const rows = [...original.values()].flat().filter(r => r !== head)
      if (!source || !head || table.dataset.mlLine == null || end - start - 2 !== rows.length) return null
      const lines = source.slice(start, end)
      const prefix = /^[ \t>]*/.exec(lines[0])[0]
      if (!lines.every(l => l.startsWith(prefix) && l.includes('|'))) return null
      const strip = l => l.slice(prefix.length).trimEnd()
      return { head: strip(lines[0]), delim: strip(lines[1]), rows: new Map(rows.map((r, i) => [r, strip(lines[i + 2])])) }
    }

    function toMarkdown() {
      const src = sourceRows()
      if (src) return [src.head, src.delim, ...shownRows().map(r => src.rows.get(r))].join('\n')
      // 沒有原文：由畫面上的文字產生，格式只剩純文字；反斜線也要跳脫，否則文字裡的 \| 會被當成跳脫的 |，切錯欄
      const cell = c => c.innerText.replace(/\s*\n\s*/g, ' ').trim().replace(/[\\|]/g, '\\$&')
      const line = cells => `| ${cells.join(' | ')} |`
      const first = head || shownRows()[0]
      if (!first) return ''
      const align = c => ({ left: ':---', center: ':---:', right: '---:' })[c.style.textAlign] || '---'
      const rows = shownRows().filter(r => r !== first)
      return [line([...first.cells].map(cell)), line([...first.cells].map(align)), ...rows.map(r => line([...r.cells].map(cell)))].join('\n')
    }

    /**
     * CSV：加上 BOM，Excel 才會以 UTF-8 開啟；換行用 CRLF
     * 以 = + - @ 開頭的儲存格前面加 '，Excel 開啟時才不會把文件內容當成公式執行；
     * 只有整格是負數（-5、-1,234.5、-12%）時不加，-2+3 這類算式照樣加
     */
    function toCSV() {
      const field = c => {
        let v = c.innerText.trim()
        if (/^[=+@\t\r]/.test(v) || (v.startsWith('-') && !NEGATIVE_NUMBER.test(v))) v = `'${v}`
        return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v
      }
      const lines = [head, ...shownRows()].filter(Boolean).map(r => Array.from(r.cells).map(field).join(','))
      return `\ufeff${lines.join('\r\n')}\r\n`
    }

    function downloadCsv() {
      Markloupe.downloadBlob(new Blob([toCSV()], { type: 'text/csv;charset=utf-8' }), `${sectionTitle() || Markloupe.docBaseName()}.csv`)
    }

    function toggleFull(force) {
      Markloupe.tools.fill(wrap)
      const on = wrap.classList.toggle('ml-table-full', typeof force === 'boolean' ? force : undefined)
      if (on) title.textContent = sectionTitle()
      Markloupe.setToolButton(fullBtn, on ? 'close' : 'expand', t(on ? 'tableExitFullscreen' : 'tableFullscreen'), { title: t(on ? 'tableExitFullscreen' : 'tableFullscreenTitle') })
      document.documentElement.classList.toggle('ml-noscroll', on)
      Markloupe.fullscreenChanged(wrap, on, title.textContent, fullBtn)
    }
    Markloupe.registerFullscreen(wrap, toggleFull)

    /* ----- 排序 ----- */
    let sortCol = -1
    let sortDir = 0 // 1 升冪、-1 降冪、0 原順序

    function applySort() {
      ths.forEach((th, i) => {
        if (i === sortCol && sortDir) th.setAttribute('aria-sort', sortDir === 1 ? 'ascending' : 'descending')
        else th.removeAttribute('aria-sort')
      })
      for (const [tb, rows] of original) {
        const list = rows.filter(r => r !== head)
        const ordered = sortDir && sortCol >= 0 && list.length ? list.slice().sort(makeComparator(list, sortCol)(sortDir)) : list
        tb.append(...ordered)
      }
    }

    function sortBy(col) {
      if (sortCol !== col) {
        sortCol = col
        sortDir = 1
      } else {
        sortDir = sortDir === 1 ? -1 : sortDir === -1 ? 0 : 1
      }
      applySort()
    }

    /* ----- 拖拉欄寬 ----- */
    let cols = null

    // 第一次拖拉時把目前的自動寬度固定下來，改為 fixed layout
    function freeze(widths) {
      if (cols) return
      widths = widths || ths.map(th => th.getBoundingClientRect().width)
      const cg = h('colgroup', { class: 'ml-colgroup' }, widths.map(w => h('col', { style: { width: `${w}px` } })))
      table.prepend(cg)
      cols = Array.from(cg.children)
      table.classList.add('ml-sized')
      syncTableWidth()
    }

    function syncTableWidth() {
      table.style.width = `${cols.reduce((sum, c) => sum + parseFloat(c.style.width), 0)}px`
    }

    function unfreeze() {
      table.querySelector(':scope > colgroup.ml-colgroup')?.remove()
      cols = null
      table.classList.remove('ml-sized')
      table.style.width = ''
    }

    /** 雙擊把該欄寬度調到剛好放下內容（上限 800px） */
    function autoFit(i) {
      const prev = cols ? cols.map(c => c.style.width) : null
      unfreeze()
      table.classList.add('ml-measure')
      const natural = Math.ceil(ths[i].getBoundingClientRect().width)
      table.classList.remove('ml-measure')
      freeze()
      if (prev) prev.forEach((w, j) => j !== i && (cols[j].style.width = w))
      cols[i].style.width = `${Math.min(natural, 800)}px`
      syncTableWidth()
    }

    function resetAll() {
      unfreeze()
      sortCol = -1
      sortDir = 0
      applySort()
      if (filter) filter.value = ''
      applyFilter()
    }

    if (simple) {
      ths.forEach((th, i) => {
        th.classList.add('ml-sortable')
        th.title = t('tableSortTitle')
        // 鍵盤也能排序：Tab 移到表頭，Enter 或空白鍵
        th.tabIndex = 0
        th.addEventListener('click', e => {
          if (e.target.closest('a, .ml-col-resizer')) return
          sortBy(i)
        })
        th.addEventListener('keydown', e => {
          if (e.target !== th || (e.key !== 'Enter' && e.key !== ' ')) return
          e.preventDefault()
          sortBy(i)
        })

        const handle = h('span', { class: 'ml-col-resizer', title: t('tableResizeTitle') })
        th.append(handle)
        handle.addEventListener('click', e => e.stopPropagation())
        handle.addEventListener('dblclick', e => {
          e.stopPropagation()
          autoFit(i)
        })
        handle.addEventListener('pointerdown', e => {
          e.preventDefault()
          e.stopPropagation()
          freeze()
          const startX = e.clientX
          const startW = parseFloat(cols[i].style.width)
          handle.setPointerCapture(e.pointerId)
          wrap.classList.add('ml-resizing')
          const move = ev => {
            cols[i].style.width = `${Math.max(40, startW + ev.clientX - startX)}px`
            syncTableWidth()
          }
          const up = () => {
            handle.removeEventListener('pointermove', move)
            handle.removeEventListener('pointerup', up)
            handle.removeEventListener('pointercancel', up)
            wrap.classList.remove('ml-resizing')
          }
          handle.addEventListener('pointermove', move)
          handle.addEventListener('pointerup', up)
          handle.addEventListener('pointercancel', up)
        })
      })
    }

    /* ----- 狀態存取：自動更新重新渲染後還原 ----- */
    return {
      el: wrap,
      filterInput: filter,
      getState() {
        return {
          headerKey,
          sortCol,
          sortDir,
          widths: cols ? cols.map(c => parseFloat(c.style.width)) : null,
          filter: filter ? filter.value : '',
          nowrap: wrap.classList.contains('ml-nowrap'),
          full: wrap.classList.contains('ml-table-full'),
          // 篩選框有焦點：重新渲染後放回焦點與游標，接著打的字才不會變成頁面快捷鍵
          filterFocus: filter && document.activeElement === filter ? [filter.selectionStart, filter.selectionEnd] : null,
        }
      },
      /** 表頭內容不同就不套用，避免把狀態套到錯的欄位 */
      setState(st) {
        if (!st || st.headerKey !== headerKey) return false
        wrap.classList.toggle('ml-nowrap', st.nowrap)
        syncWrap()
        if (simple) {
          if (st.widths && st.widths.length === ths.length) freeze(st.widths)
          if (st.sortDir && st.sortCol >= 0 && st.sortCol < ths.length) {
            sortCol = st.sortCol
            sortDir = st.sortDir
            applySort()
          }
        }
        if (filter && st.filter) {
          filter.value = st.filter
          applyFilter()
        }
        if (st.full) toggleFull(true)
        if (filter && st.filterFocus) {
          filter.focus({ preventScroll: true })
          filter.setSelectionRange(...st.filterFocus)
        }
        return true
      },
    }
  }
})()
