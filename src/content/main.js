'use strict'
// 進入點：偵測 Markdown 頁面、組裝版面、套用設定、自動更新
var Markloupe = globalThis.Markloupe || (globalThis.Markloupe = {})

;(() => {
  const { h, t, keyTitle } = Markloupe
  const CONTENT_TYPES = ['text/plain', 'text/markdown', 'text/x-markdown']
  const VIEW_KEY = 'markloupe:view' // 分頁狀態，存在 sessionStorage
  const NARROW = 900
  const WIDE = 1200
  const NEAR_LINE = 40 // 標題頂端在基準線下方這個距離內，視為目前的標題（px）
  const JUMP_GAP = 14 // 跳到標題時與內容上緣的距離（px），與 shell.css 的 scroll-margin-top 一致

  const toLf = text => text.replace(/\r\n?/g, '\n')

  /** 瀏覽器把純文字顯示成 <body><pre>…</pre></body>（空檔沒有 <pre>），只接管這種頁面 */
  function sourcePre() {
    if (!CONTENT_TYPES.includes(document.contentType)) return null
    const pre = document.querySelector('body > pre')
    // 0 個位元組的檔案，Chrome 不建立 <pre>：補上空的，之後寫入內容時才會自動更新
    return pre || (document.body && !document.body.firstChild ? document.body.appendChild(document.createElement('pre')) : null)
  }

  /** 沒有 H1 時以檔名當標題；路徑含不合法的 % 編碼時退回原字串 */
  function fileName() {
    const name = location.pathname.split('/').pop()
    try {
      return decodeURIComponent(name)
    } catch {
      return name
    }
  }

  /*
   * ---------- 分頁狀態：只影響目前分頁，重新整理後保留，關閉分頁即清除 ----------
   * 只有本機檔案存進 sessionStorage。網頁上的 sessionStorage 屬於該網站，同分頁之後開啟的同站頁面讀得到，
   * 網站可藉此得知裝了 Markloupe；所以網頁上的分頁狀態只留在記憶體，重新整理後回到預設值。
   */
  const PERSIST_VIEW = location.protocol === 'file:'
  function readView() {
    if (!PERSIST_VIEW) return {}
    try {
      return JSON.parse(sessionStorage.getItem(VIEW_KEY)) || {}
    } catch {
      return {}
    }
  }
  function writeView(view) {
    if (!PERSIST_VIEW) return
    try {
      sessionStorage.setItem(VIEW_KEY, JSON.stringify(view))
    } catch {
      // 無法寫入（例如隱私設定）時只在記憶體中生效
    }
  }

  Markloupe.DRAW_WAIT_MS = 15000 // 匯出與列印前等待圖表與公式的上限
  const LOOPBACK = /^(?:(?:.+\.)?localhost|127(?:\.\d+){3}|\[::1\])$/ // location.hostname 一律是小寫
  // 網頁上的自動更新每次都向網站請求（自己電腦上的不受下限限制）：間隔的下限，與連續失敗時加倍的上限
  Markloupe.WEB_REFRESH_MS = 5000
  Markloupe.WEB_REFRESH_MAX_MS = 60000
  const FAIL_COUNT = 3
  Markloupe.FAIL_NOTICE_MS = 10000
  const BIG_DOC = 150000 // 原文超過這個字數時，排版前先顯示「載入中」

  /** 網址 #… 的部分；不合法的 % 編碼照原樣 */
  function hashId() {
    const id = location.hash.slice(1)
    try {
      return decodeURIComponent(id)
    } catch {
      return id
    }
  }

  const LIST_WAIT_MS = 500 // 等側邊清單的上限
  const PART_BLOCKS = 150 // 先顯示的段落數，足夠填滿很高的畫面
  const PART_MS = 100 // 之後每批排版的時間；每批都有固定的重畫成本，太小反而拖長

  /** 等到目前的畫面真的畫出來；背景分頁沒有影格，不等 */
  function painted() {
    const frame = () => new Promise(done => requestAnimationFrame(done))
    return Promise.race([frame().then(frame), new Promise(done => setTimeout(done, document.hidden ? 0 : 500))])
  }

  class App {
    /**
     * @param {null|'taskNotUtf8'|'taskUnreadable'} rawError raw 不是以 UTF-8 精確讀到的原文時的原因（語系鍵），此時不能勾選寫回
     * @param {string|null} [rawDigest] 開頁時讀到的檔案不是 UTF-8：那份內容的雜湊
     */
    constructor(settings, pre, raw, rawError, rawDigest = null) {
      this.settings = settings
      Markloupe.singleKeys = settings.singleKeys
      this.pre = pre
      this.raw = raw
      this.rawError = rawError
      // 畫面是瀏覽器解碼非 UTF-8 檔案的結果時，那份內容的雜湊（見 Markloupe.NotUtf8）；還不知道時是 null，rawError 為 null 時不使用
      this.rawDigest = rawDigest
      this.openedNotUtf8 = rawError === 'taskNotUtf8' // 開頁時就不是 UTF-8：document.characterSet 是瀏覽器替這份內容判斷的編碼
      this.encodingChoice = undefined // 這份文件選的編碼（見 ENCODINGS_KEY）；沒選過是 undefined
      this.encodingPending = undefined // 剛選、還在重新讀取檔案的編碼；讀到內容才算換成
      this.tasksWritten = null // 點過的任務都寫完，或開始重讀檔案（沒寫成）時完成的 Promise：列印要等到那時
      this.taskQueue = [] // 處理勾選時又點了別的任務：依序等候的行號
      this.refreshFailures = 0 // 自動更新連續讀取失敗的次數，見 countFailure
      this.everRead = false // 自動更新讀到過內容
      this.taskBusy = false // 勾選處理中（含衝突後的重讀）：期間只有它能更換內容，自動更新讀到的不採用
      this.staleToast = null // 「畫面仍是舊內容」這類短暫提示（見 Markloupe.toast），畫面換成新內容時收起
      this.stale = null // 自動更新讀到的內容不能顯示：原因與開始的時間，見 keepStale
      this.staleNotice = null // 上述狀態的通知。使用者關閉後仍留著，到 endStale 之前同一個原因不再提示
      this.liveWrites = new Map() // 本分頁還沒寫完的全域外觀設定：鍵 → 寫入數
      this.liveEpoch = 0 // 套用設定通知的次數；讀取期間有變動，讀到的值就可能比通知舊
      this.md = Markloupe.createMarkdown()
      this.tables = []
      this.refreshTimer = null
      this.changeState = { base: raw, seen: Markloupe.noChanges() } // 見 Markloupe.trackChanges
      this.changeMarks = new Map() // 標出改動的元素 → 它代表的改動（目前原文的行號）
      this.changeWatch = new Markloupe.ChangeWatch({ top: () => this.viewTop(), onSeen: els => this.changesSeen(els) })
      this.held = null // 圖表與公式畫完前要維持的閱讀位置，見 holdPosition
      this.drawn = Promise.resolve() // 這次渲染的圖表與公式都畫完
      this.paused = null // 列印等待期間不更新文件：恢復時完成的 Promise，見 pauseUpdates
      // 下一次自動更新讀完整內容，不問背景程式有沒有變；讀取途中設為 true 時，那一次讀到的不採用
      this.fullRead = !!rawError
      this.hiddenScrolls = null // 原始文字模式中，內文裡程式碼與表格的捲動位置，見 Markloupe.scrollsOf
      this.lightHolds = new Set() // 正在使用淺色的操作，見 holdLight
      this.linkGen = 0 // 每次渲染加一；檢查連結的結果回來時已重新渲染就丟棄
      this.darkQuery = matchMedia('(prefers-color-scheme: dark)')
      // Mermaid 圖表另存圖片時暫時改用淺色（同列印與匯出 Word），取完圖再還原
      Markloupe.withLightTheme = async fn => {
        const hold = {}
        await this.holdLight(hold)
        try {
          return await fn()
        } finally {
          this.releaseLight(hold)
        }
      }
      // 分頁狀態：以全域預設值為底，套上本分頁先前的調整
      const saved = readView()
      this.view = {
        // 工具列以外的介面，視窗夠寬才一開始就把側邊拉開
        tocHidden: saved.tocHidden ?? (settings.tocHidden || (settings.shell !== 'toolbar' && innerWidth < WIDE)),
        tocWidth: Math.max(Markloupe.SIDE_MIN, saved.tocWidth ?? settings.tocWidth),
        textWidth: saved.textWidth ?? settings.textWidth,
        focus: saved.focus ?? false, // 專注模式：只留內文
        sideTab: saved.sideTab ?? 'toc', // 面板的分頁：toc | files | recent | look | output | do
      }
    }

    async mount() {
      const root = document.documentElement
      // 擴充功能更新後才會用到的提示，先取一次存進快取（屆時 chrome.i18n 已無法使用）
      for (const k of ['orphanNotice', 'orphanReload']) t(k)
      root.classList.add('markloupe')

      this.article = h('article', { class: 'ml-body markdown-body' })
      this.parts = new Markloupe.Parts(this)
      this.panel = new Markloupe.Panel(this)
      this.toc = this.panel.toc
      // 原始文字的 <pre> 移進主區塊；畫面上顯示的是帶行號的 rawView
      this.pre.classList.add('ml-source')
      this.rawView = h('div', { class: 'ml-source-view', on: { click: e => this.onRawClick(e) } })
      this.main = h('main', { class: 'ml-main' }, [this.article, this.pre, this.rawView])
      // 專注模式只留內文，只用滑鼠的人從這個按鈕離開
      const focusExit = h('button', { class: 'ml-button ml-lit ml-focus-exit', type: 'button', title: keyTitle('focusExitTitle'), on: { click: () => this.toggleFocus(false) } }, [
        Markloupe.icon('close'),
        h('span', { text: t('focusExit') }),
      ])
      // 平常看不到，按 Tab 移到時才出現：鍵盤使用者不必逐一經過側邊欄與工具列
      const skip = h('button', { class: 'ml-button ml-skip', type: 'button', text: t('skipToContent'), on: { click: () => this.focusContent() } })
      this.ui = new Markloupe.Shells(this)
      this.root = h('div', { id: 'ml-root' }, [skip, this.panel.el, this.panel.shade, this.main, this.ui.fab, this.ui.back, focusExit])
      document.body.append(this.root)
      this.applyView()
      this.ui.use(this.settings.shell)
      Markloupe.trackLight()

      Markloupe.bindFoldSearch(this.article)
      this.bindTaskClicks()
      this.bindSelection()
      Markloupe.bindFootnotes(this.article)
      this.article.addEventListener('markloupe:fold', () => {
        this.toc.syncFold()
        this.onScroll()
        this.ui.sync('section')
      })

      const big = this.raw.length > BIG_DOC
      if (big) await this.showLoading()
      this.render(this.raw)
      this.applyLive()
      if (big) await this.showStart()
      this.startRefresh()
      // 記進 popup 的「最近開過的文件」；是否記錄由 background 依設定與無痕視窗判斷
      chrome.runtime.sendMessage({ type: 'record-visit', title: document.title }).catch(() => {})

      this.saveScroll = Markloupe.debounce(() => this.persistScroll(), 400)
      addEventListener('scroll', Markloupe.rafThrottle(() => this.onScroll()), { passive: true })
      addEventListener('resize', Markloupe.rafThrottle(() => this.onScroll()))
      addEventListener('resize', () => this.ui.onResize())
      // 使用者自己捲動或操作後，圖表畫完時就不拉回還原的位置
      for (const type of ['wheel', 'touchmove', 'pointerdown', 'keydown']) addEventListener(type, () => (this.held = null), { passive: true, capture: true })
      addEventListener('hashchange', () => this.scrollToHash())
      addEventListener('keydown', e => this.onKey(e))
      this.darkQuery.addEventListener('change', () => this.applyLive())
      // Ctrl+P 也改用淺色列印；圖表來不及重繪，列印按鈕才會等圖表重繪完
      addEventListener('beforeprint', () => {
        this.unmarkTables?.()
        this.unmarkTables = Markloupe.markPrintTables(this.article)
        this.holdLight('dialog')
      })
      addEventListener('afterprint', () => this.dialogClosed())

      // 只有外觀設定即時同步；其餘設定是新分頁的預設值
      chrome.storage.onChanged.addListener((changes, area) => {
        const c = area === 'local' && changes[Markloupe.SETTINGS_KEY]
        if (!c) return
        const next = Markloupe.known({ ...Markloupe.DEFAULTS, ...c.newValue })
        if (!next.enabled) return location.reload()
        for (const k of Markloupe.LIVE_KEYS) {
          // 本分頁還有這個鍵沒寫完時，通知帶的是較舊的值
          if (this.liveWrites.get(k)) continue
          this.settings[k] = next[k]
        }
        this.liveEpoch++
        this.applyStored()
      })
      chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
        if (msg?.type === 'command') this.runCommand(msg.name, true)
        reply({ ok: true })
      })
      // popup 調色時的預覽：只改畫面、不存檔；popup 關閉（連線中斷）時回到設定中的顏色
      chrome.runtime.onConnect.addListener(port => {
        if (port.name !== 'ml-color-preview') return
        port.onMessage.addListener(colors => {
          this.previewColors = colors
          if (colors) this.applyPalette('custom')
          else this.applyLive()
        })
        port.onDisconnect.addListener(() => {
          if (!this.previewColors) return
          this.previewColors = null
          this.applyLive()
        })
      })

      this.offerShells()
      this.offerEncoding()
      Markloupe.tools.near()

      const restored = location.hash ? this.scrollToHash() : this.settings.rememberScroll && this.restoreScroll()
      if (!big) return
      await restored
      this.main.querySelector('.ml-loading').remove()
      this.showInParts()
    }

    /**
     * 大檔排版要一秒以上，期間畫面不會動。分段進行，每一段先畫出來再往下：
     * 介面與「載入中」→ 側邊的檔案清單 →（render）→ 目錄 → 內文的開頭 → 其餘內文（showInParts）
     */
    async showLoading() {
      const loading = h('div', { class: 'ml-loading', attrs: { role: 'status' } }, [h('i', {}), h('span', { text: t('loading') })])
      this.main.append(loading)
      this.toc.list.append(h('li', { class: 'ml-files-note', text: t('loading') }))
      this.applyLive()
      this.doneLoading = () => {
        loading.remove()
        this.showAll()
      }
      await Markloupe.revealPage?.()
      await painted()
      // 清單由背景程式讀取，回覆要等主執行緒空下來才收得到：排版前先等它
      await Promise.race([this.panel.listReady, new Promise(done => setTimeout(done, LIST_WAIT_MS))])
      await painted()
      this.article.classList.add('ml-later') // 內文不顯示就不排版：目錄先出來
      this.partial = true
    }

    /** 目錄畫出來之後，先只顯示內文的開頭，到上次讀到的位置或網址的 #標題 為止 */
    async showStart() {
      await painted()
      const blocks = [...this.article.children]
      let to = 0
      const id = hashId()
      const pos = !id && this.settings.rememberScroll && (await this.savedPosition().catch(() => null))
      const target = id ? document.getElementById(id) : pos?.line ? Markloupe.blockAt(this.article, pos.line) : null
      if (target) to = blocks.findIndex(b => b.contains(target))
      else if (id || pos) to = blocks.length // 找不到是哪一段：全部顯示才捲得到
      this.waiting = blocks.slice(to + PART_BLOCKS)
      for (const b of this.waiting) b.classList.add('ml-later')
      this.article.classList.remove('ml-later')
      this.partial = this.waiting.length > 0
      this.toc.update()
      // 使用者要操作時一次補完：跳到章節、列印、切換原始文字都要量整份文件
      for (const type of ['pointerdown', 'click', 'keydown', 'beforeprint']) addEventListener(type, () => this.showAll(), { capture: true, once: true })
    }

    /** 其餘的內文分批顯示，每批排版約 PART_MS；都接在下方，正在看的地方不會移動 */
    async showInParts() {
      let size = 300
      for (;;) {
        await painted()
        if (!this.partial) return // 等待期間使用者操作，已經一次補完
        const start = performance.now()
        for (const b of this.waiting.splice(0, size)) b.classList.remove('ml-later')
        this.article.getBoundingClientRect() // 現在就排版，才量得到這一批花多久
        size = Math.max(300, Math.min(1500, Math.round((size * PART_MS) / Math.max(1, performance.now() - start))))
        if (!this.waiting.length) this.showAll()
      }
    }

    /** 立刻顯示全部的內文 */
    showAll() {
      if (!this.partial) return
      this.partial = false
      for (const b of [this.article, ...(this.waiting ?? [])]) b.classList.remove('ml-later')
      this.waiting = null
      this.onScroll()
    }

    /* ---------- 介面用到的狀態 ---------- */
    get isRaw() {
      return document.documentElement.classList.contains('ml-raw')
    }

    /** 目前讀到的標題；第一個標題之前為 undefined */
    get currentHeading() {
      return this.toc.items[this.toc.activeIndex]?.heading
    }

    get fileName() {
      return fileName()
    }

    /** 用編輯器開啟：設定中選了編輯器且為本機檔案 */
    get canEdit() {
      return location.protocol === 'file:' && !!Markloupe.editorTemplate(this.settings)
    }

    get hasPrintToc() {
      return Markloupe.printTocItems(this.article, this.toc).items.length > 0
    }

    /** 可以選的文字寬度；popup 設定的自訂寬度不在預設選項裡，列在最後 */
    widthChoices() {
      return [...new Set([...Markloupe.WIDTH_PRESETS, this.settings.textWidth, this.view.textWidth])]
    }

    /**
     * @param {string} name 指令名稱
     * @param {boolean} [announce] 由快捷鍵觸發：寬度與主題切換後以提示顯示切到哪一個（按鍵時看不到選單）
     */
    runCommand(name, announce = false) {
      this.showAll()
      if (Markloupe.currentFullscreen()) return // 全螢幕鎖住頁面捲動，切換後的畫面會捲不動
      switch (name) {
        case 'toggle-toc':
          return this.toggleToc()
        case 'cycle-width':
          this.cycleWidth()
          if (announce) Markloupe.toast(t('toolWidth', Markloupe.widthLabel(this.view.textWidth)), [], 1500)
          return
        case 'cycle-theme': {
          const next = Markloupe.nextOf(Markloupe.THEME_ORDER, this.settings.theme)
          this.setTheme(next)
          if (announce) Markloupe.toast(t('toolTheme', t(Markloupe.THEME_LABELS[next][1])), [], 1500)
          return
        }
        case 'font-larger':
        case 'font-smaller':
        case 'font-reset': {
          const px =
            name === 'font-reset' ? Markloupe.DEFAULTS.fontSize : Markloupe.stepFontSize(this.settings.fontSize, name === 'font-larger' ? 1 : -1)
          this.setFontSize(px)
          if (announce) Markloupe.toast(t('toolFontSize', Markloupe.fontPercent(px)), [], 1500)
          return
        }
        case 'toggle-raw':
          return this.toggleRaw()
        case 'fold-all':
          return this.foldAll(true)
        case 'unfold-all':
          return this.foldAll(false)
        case 'toggle-focus':
          return this.toggleFocus()
        case 'next-heading':
          return this.jumpHeading(1)
        case 'prev-heading':
          return this.jumpHeading(-1)
      }
    }

    /** 專注模式只影響目前分頁；進入時提示離開的方法 */
    toggleFocus(force) {
      const on = force ?? !this.view.focus
      if (!this.panel.docked) this.panel.close(false)
      this.keepPlace(() => this.setView({ focus: on }))
      Markloupe.toast(t(on ? (this.settings.singleKeys ? 'focusOn' : 'focusOnButton') : 'focusOff'), [], on ? 4000 : 1500)
    }

    /** 跳到下一個或上一個看得到的標題；被摺疊的略過，原始文字模式不動作 */
    jumpHeading(dir) {
      if (this.isRaw) return
      // 摺疊用 hidden="until-found"，被摺疊的標題仍有外框，checkVisibility() 看不出來
      const all = [...this.article.querySelectorAll('h1, h2, h3, h4, h5, h6')].filter(el => !el.closest('[data-ml-fold]') && el.checkVisibility())
      if (!all.length) return
      const line = this.jumpTop()
      const top = el => el.getBoundingClientRect().top - line
      // 頁尾的標題捲不到基準線，依位置判斷會一直選到同一個；已捲到底且上次跳到的標題還在畫面內時，從它接著找
      const atBottom = scrollY + innerHeight >= document.documentElement.scrollHeight - 2
      const r = this.lastJump?.getBoundingClientRect()
      const last = atBottom && r && r.bottom > 0 && r.top < innerHeight ? all.indexOf(this.lastJump) : -1
      // 頁首的第一個標題比基準線低一段外距，往下找時要越過它，否則畫面只捲動幾個像素
      const el = last >= 0 ? all[last + dir] : dir > 0 ? all.find(h => top(h) > NEAR_LINE) : all.findLast(h => top(h) < -1)
      if (!el) return
      el.scrollIntoView({ block: 'start' })
      this.lastJump = el
      if (el.id) history.replaceState(null, '', `#${encodeURIComponent(el.id)}`)
      this.toc.setTarget(el)
    }

    /** 頁內單鍵快捷鍵；輸入框有焦點、按著修飾鍵或有疊層開著時不觸發 */
    onKey(e) {
      if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return
      const t = e.target
      if (t?.closest?.('.ml-menu')) return // 選單開著時按鍵交給選單
      if (document.querySelector('.ml-viewer.open')) return // 圖片檢視器自己處理 Esc 與 Tab
      const full = Markloupe.currentFullscreen()
      if (full) {
        if (e.key === 'Escape' && !e.defaultPrevented) {
          e.preventDefault()
          Markloupe.setFullscreen(full, false)
        } else if (e.key === 'Tab') Markloupe.trapTab(e, full)
        return
      }
      if (e.key === 'Escape' && !e.defaultPrevented && this.ui.escape()) return e.preventDefault()
      // 面板蓋在內文上：Tab 留在面板裡
      if (e.key === 'Tab' && this.panel.modal) return Markloupe.trapTab(e, this.panel.el)
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return
      if (!this.settings.singleKeys) return
      if (e.key === '/') {
        e.preventDefault()
        return this.view.focus ? undefined : this.ui.search()
      }
      const map = {
        t: 'toggle-toc',
        r: 'toggle-raw',
        w: 'cycle-width',
        d: 'cycle-theme',
        '[': 'fold-all',
        ']': 'unfold-all',
        f: 'toggle-focus',
        n: 'next-heading',
        p: 'prev-heading',
        // 字體大小：= 與 + 同一個鍵（不必按 Shift），數字鍵盤的 + − 也可以
        '+': 'font-larger',
        '=': 'font-larger',
        '-': 'font-smaller',
        0: 'font-reset',
      }
      const name = map[e.key]
      if (!name) return
      e.preventDefault()
      this.runCommand(name, true)
    }

    /* ---------- 渲染 ---------- */
    render(src) {
      if (this.waiting) this.showAll()
      const { frontMatter, body } = Markloupe.splitFrontMatter(src)
      // 去掉 front matter 後的行號要加回偏移，才能對應原文
      // 換行與 Markloupe.splitLines 一致：CRLF、LF 與單獨的 CR
      const lineOffset = (src.slice(0, src.length - body.length).match(/\r\n|\r|\n/g) || []).length
      const frag = Markloupe.sanitize(this.md.render(body, { lineOffset }), this.md.markloupeNonce)
      this.article.textContent = ''
      const lang = Markloupe.frontMatterLang(frontMatter)
      if (lang) this.article.lang = lang
      else this.article.removeAttribute('lang')
      // 空的 front matter（--- 緊接 ---）不顯示
      if (frontMatter?.trim()) {
        // 單層的 key: value 以兩欄顯示；用 dl 而不是 table，才不會被當成文件裡的表格加上排序與工具列
        const entries = Markloupe.frontMatterEntries(frontMatter)
        const body = entries
          ? h('dl', { class: 'ml-fm-list' }, entries.flatMap(([k, v]) => [h('dt', { text: k }), h('dd', { text: v })]))
          : h('pre', {}, [h('code', { text: frontMatter })])
        this.article.append(h('details', { class: 'ml-frontmatter' }, [h('summary', { text: 'Front matter' }), body]))
      }
      this.article.append(frag)
      Markloupe.groupInline(this.article)
      Markloupe.setFoldMode(this.article)

      Markloupe.applyLineRanges(this.article, this.md.markloupeNonce)
      const headings = Markloupe.processHeadings(this.article)
      Markloupe.tools.reset()
      for (const el of headings) {
        const hasLine = el.dataset.mlLine != null // 原文中以 HTML 寫的標題沒有行號，無法切出章節
        Markloupe.tools.add(el, () =>
          Markloupe.addHeadingTools(el, {
            fold: el.parentElement === this.article ? () => this.foldSection(el) : undefined,
            link: () => this.copyAnchor(el),
            copy: hasLine ? () => this.copyContent(el) : undefined,
            location: hasLine ? () => this.copyLocation(el) : undefined,
            print: () => this.print({ section: el }),
          }),
        )
      }
      Markloupe.processTaskLists(this.article, this.md.markloupeNonce)
      this.panel.setStats(Markloupe.readingStats(this.article)) // 在加上程式碼、表格等按鈕之前，按鈕文字才不會算進字數
      this.enableTaskBoxes()
      Markloupe.processAlerts(this.article)
      this.detailsOpen = new Map(Array.from(this.article.querySelectorAll('details'), el => [el, el.open]))
      Markloupe.processCodeBlocks(this.article)
      this.drawn = Promise.all([Markloupe.renderMermaid(this.article, this.settings.mermaid), Markloupe.renderMath(this.article, this.settings.math)])
      Markloupe.processImages(this.article)
      Markloupe.processLinks(this.article, this.settings.linkNewTab)
      this.checkLinks()
      this.tables = Array.from(this.article.querySelectorAll('table'), t => Markloupe.enhanceTable(t, this.settings, this.lines()))

      this.toc.build(headings, this.settings.tocDepth)
      const h1 = this.article.querySelector('h1')
      document.title = h1 ? h1.dataset.mlText : fileName()
      this.ui.sync('section')
    }

    /**
     * 自動更新時重新渲染，保留閱讀位置、摺疊狀態與表格狀態
     * reencoded：同一份內容換了編碼。行號不變，也不標示改動
     */
    update(src, { reencoded = false } = {}) {
      this.endStale()
      this.staleToast?.close()
      // 選單的項目可能指向即將被換掉的標題、表格或圖表
      Markloupe.closeMenu({ restoreFocus: true })
      this.hideSelectBar()
      const restore = this.keepState()
      // 全螢幕的表格與圖表鎖住頁面捲動、不佔版面，先解除才量得到閱讀位置，還原狀態時再套回
      document.documentElement.classList.remove('ml-noscroll')
      Markloupe.currentFullscreen()?.classList.remove('ml-table-full', 'ml-mermaid-full')
      const rawMode = document.documentElement.classList.contains('ml-raw')
      const pos = rawMode ? Markloupe.rawPosition(this.rawView, this.viewTop()) : this.held?.pos ?? Markloupe.readingPosition(this.article, this.viewTop())
      const old = this.raw
      this.raw = src
      if (location.protocol === 'file:') this.rawError = this.readError
      if (!this.rawError) this.encodingNotice?.()
      this.pre.textContent = src
      this.render(src)
      // 表格還原排序前標記，標在列上的 class 才會跟著列移動
      this.showChanges(old, src, reencoded)
      this.syncRawView()
      // 全螢幕的表格不佔版面：先還原其他狀態並捲到閱讀位置，最後才套回全螢幕
      const last = restore(reencoded ? line => line : Markloupe.lineMapper(old, src))
      const target = typeof pos === 'number' || reencoded ? pos : { ...pos, line: Markloupe.mapLine(old, src, pos.line) }
      this.held = null
      if (rawMode) Markloupe.scrollToRawPosition(this.rawView, target, this.viewTop())
      else this.holdPosition(target)
      const pairs = last()
      Markloupe.tools.near()
      this.panel.refreshHits(pairs)
      this.ui.sync('look')
    }

    /**
     * 記下重新渲染會失去的狀態：摺疊、展開的 <details>、程式碼的換行與捲動、圖表顯示的原始碼、表格、全螢幕、目錄的捲動與焦點
     * @returns {(lineOf: (line: number) => number) => () => Map<Element, Element>} 重新渲染後還原；回傳的函式在捲到閱讀位置後呼叫，結果是更新前後元素的對應
     */
    keepState() {
      const { article } = this
      const blocks = kind => Markloupe.blocksOf(article, kind, this.lines())
      const headings = blocks('headings')
      const codes = blocks('codes')
      const tables = blocks('tables')
      const folded = headings.filter(b => b.el.classList.contains('ml-folded'))
      const flipped = codes.filter(b => b.el.classList.contains('ml-code-wrap-toggled'))
      const sources = codes.filter(b => Markloupe.mermaidSourceChosen(b.el))
      const states = this.tables.map(t => [t.el, t.getState()])
      const chart = article.querySelector('.ml-mermaid-full')
      const chartAt = [...article.querySelectorAll('.ml-mermaid')].indexOf(chart)
      const zoom = chart && Markloupe.mermaidZoom(chart)
      const scrolls = this.hiddenScrolls ?? Markloupe.scrollsOf(article)
      // 只還原使用者動過的，其餘照原文寫的展開或收起
      const toggled = [...article.querySelectorAll('details')].filter(el => el.open !== this.detailsOpen.get(el))
      const details = toggled.length ? blocks('details') : []
      const toc = this.toc.keep()
      return lineOf => {
        const now = {}
        for (const [kind, before] of Object.entries({ headings, codes, tables, details })) now[kind] = before.length ? Markloupe.pairBlocks(before, blocks(kind), lineOf) : new Map()
        for (const el of toggled) if (now.details.has(el)) now.details.get(el).open = el.open
        for (const { el } of flipped) now.codes.get(el)?.classList.add('ml-code-wrap-toggled')
        for (const { el } of sources) if (now.codes.get(el)?.matches('.ml-mermaid')) Markloupe.showMermaidSource(now.codes.get(el), true)
        const tableOf = new Map(this.tables.map(t => [t.el, t]))
        const kept = states.map(([el, st]) => [tableOf.get(now.tables.get(el)), st]).filter(([t]) => t)
        for (const [t, st] of kept) t.setState({ ...st, full: false })
        const all = new Map([...now.headings, ...now.codes, ...now.tables])
        const moved = new Map([...scrolls].filter(([el]) => all.has(el)).map(([el, xy]) => [all.get(el), xy]))
        if (this.hiddenScrolls) this.hiddenScrolls = moved
        else Markloupe.setScrolls(moved) // 收合之後就捲不動，要在摺疊之前
        Markloupe.foldHeadings(article, folded.map(b => now.headings.get(b.el)))
        const fullTable = kept.find(([, st]) => st.full)
        const fullChart = chart && this.chartFor(now.codes.get(chart), chart.dataset.mlMermaidCode, chartAt)
        // 可能移進了收合的地方：看不到的全螢幕會鎖住頁面捲動
        for (const el of [fullTable?.[0].el, fullChart]) if (el) this.uncover(el)
        return () => {
          toc(now.headings)
          if (fullTable) {
            fullTable[0].setState(fullTable[1])
            Markloupe.setScrolls(moved)
          }
          if (fullChart) {
            Markloupe.setFullscreen(fullChart, true)
            Markloupe.mermaidZoom(fullChart, zoom)
          }
          return all
        }
      }
    }

    /** 更新後對應的圖表；paired 不是圖表時，取原始碼相同、位置最接近的一張 */
    chartFor(paired, code, index) {
      if (paired?.matches('.ml-mermaid')) return paired
      const wraps = [...this.article.querySelectorAll('.ml-mermaid')]
      const far = w => Math.abs(wraps.indexOf(w) - index)
      return wraps.filter(w => w.dataset.mlMermaidCode === code).sort((a, b) => far(a) - far(b))[0]
    }

    /** 展開遮住 el 的章節與 <details> */
    uncover(el) {
      Markloupe.revealElement(this.article, el)
      for (let d = el.closest('details'); d; d = d.parentElement.closest('details')) d.open = true
    }

    /** 本機文件裡指向不存在的本機檔案或資料夾的連結，加上 ml-link-broken 與提示 */
    async checkLinks() {
      const gen = ++this.linkGen
      if (!this.settings.linkCheck || location.protocol !== 'file:' || Markloupe.networkFile) return
      const here = location.href.split(/[?#]/)[0]
      const links = new Map()
      for (const a of this.article.querySelectorAll('a[href]')) {
        let url
        try {
          url = new URL(a.getAttribute('href'), location.href)
        } catch {
          continue
        }
        const target = url.href.split(/[?#]/)[0]
        if (url.protocol !== 'file:' || url.host || target === here) continue
        if (!links.has(target)) links.set(target, [])
        links.get(target).push(a)
      }
      if (!links.size || !Markloupe.alive()) return
      let res
      try {
        res = await chrome.runtime.sendMessage({ type: 'check-links', urls: [...links.keys()] })
      } catch {
        return
      }
      if (gen !== this.linkGen || res?.status !== 'ok') return
      for (const url of res.missing) {
        for (const a of links.get(url) || []) {
          // 原本的 title 記下來，匯出時還原
          a.dataset.mlTitle = a.getAttribute('title') ?? ''
          a.classList.add('ml-link-broken')
          a.title = a.dataset.mlTitle ? `${a.dataset.mlTitle}\n${t('linkBroken')}` : t('linkBroken')
        }
      }
    }

    /* ---------- 標出改動 ---------- */
    showChanges(old, src, reencoded) {
      const changes = this.settings.refreshHighlight && !reencoded ? Markloupe.trackChanges(this.changeState, old, src) : Markloupe.noChanges()
      const marks = Markloupe.markChanges(this.article, changes, this.lines())
      Markloupe.carryTimes(old, src, this.changeMarks, marks)
      this.changeMarks = marks
      if (!marks.size) this.restartChanges()
      this.changeWatch.watch(marks)
      this.syncChangeCount()
    }

    /** 看過的改動：移除標記，之後的更新不再標示 */
    changesSeen(els) {
      for (const el of els) {
        const m = this.changeMarks.get(el)
        this.changeMarks.delete(el)
        for (const l of m.lines) this.changeState.seen.lines.add(l)
        for (const d of m.dels) this.changeState.seen.dels.add(d)
        el.classList.remove(...Markloupe.CHANGE_CLASSES)
        if (!el.classList.length) el.removeAttribute('class')
      }
      if (!this.changeMarks.size) this.restartChanges()
      this.syncChangeCount()
    }

    /** 改動都看過了：以目前原文為新的比對基準 */
    restartChanges() {
      this.changeState = { base: this.raw, seen: Markloupe.noChanges() }
    }

    syncChangeCount() {
      this.parts.syncChanges()
    }

    /** 跳到目前位置之後的下一處改動，到底後從頭開始；摺疊中的先展開 */
    nextChange() {
      const els = [...this.changeMarks.keys()]
        .filter(el => el.isConnected && !el.closest('tr[hidden]'))
        .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
      if (!els.length) return
      const y = el => {
        // 摺疊中的元素沒有位置，改用遮住它的標題
        let block = el
        while (block.parentElement !== this.article) block = block.parentElement
        if (!block.dataset.mlFold) return el.getBoundingClientRect().top
        while (block?.dataset.mlFold) block = block.previousElementSibling
        return (block || el).getBoundingClientRect().top + 1
      }
      // 上次跳到的元素還在、之後沒捲動過：直接換下一處（接近文件結尾捲不到中間時，靠位置找會一直找到同一處）
      const last = this.lastChange
      let i = last && Math.abs(scrollY - last.scroll) < 2 ? els.indexOf(last.el) : -1
      if (i >= 0) i = (i + 1) % els.length
      else i = Math.max(0, els.findIndex(el => y(el) > innerHeight / 2 + 1))
      const target = els[i]
      Markloupe.revealElement(this.article, target)
      target.scrollIntoView({ block: 'center', behavior: 'instant' })
      const r = target.getBoundingClientRect()
      if (r.height > innerHeight / 2 && !Markloupe.markInView(this.viewTop())(target)) {
        // 區塊很高，刪除線在畫面外：改捲到刪除線
        scrollBy({ top: (target.classList.contains('ml-changed-del') ? r.top : r.bottom) - innerHeight / 2, behavior: 'instant' })
      }
      this.lastChange = { el: target, scroll: scrollY }
      // 短暫加框，同一畫面有好幾處時看得出跳到哪一處
      for (const el of this.article.querySelectorAll('.ml-changed-current')) el.classList.remove('ml-changed-current')
      target.classList.add('ml-changed-current')
      setTimeout(() => target.classList.remove('ml-changed-current'), 1200)
    }

    /* ---------- 設定 ---------- */
    /**
     * 即時同步的外觀設定
     * @returns {Promise<void>} Mermaid 圖表依新主題重繪完成
     */
    applyLive() {
      const s = this.settings
      const rs = document.documentElement.style
      rs.setProperty('--ml-font-size', `${s.fontSize}px`)
      // 縮放倍率（以預設字體大小為 100%）：給無法用 em 表示大小的內容（Mermaid 圖表）等比縮放
      rs.setProperty('--ml-scale', String(s.fontSize / Markloupe.DEFAULTS.fontSize))
      rs.setProperty('--ml-line-height', String(s.lineHeight))
      const body = Markloupe.bodyFontStack(s.bodyFont)
      if (body) rs.setProperty('--ml-body-font', body)
      else rs.removeProperty('--ml-body-font')
      const dark = s.theme === 'dark' || (s.theme === 'auto' && this.darkQuery.matches)
      // 列印時一律淺色：紙張不印背景，深色主題的淺色文字印出來看不清楚
      document.documentElement.dataset.mlTheme = dark && !this.lightHolds.size ? 'dark' : 'light'
      // 自訂配色以主題色加上使用者 CSS 為推算基準，所以先套用使用者 CSS
      this.applyCustomCss(s.customCss)
      this.applyPalette(Markloupe.PALETTES.includes(s.palette) ? s.palette : 'github')
      // 給下一次開檔的等待畫面用（early.js）；只寫本機檔案的儲存空間，網站讀不到
      if (location.protocol === 'file:') {
        try {
          localStorage.setItem('markloupe:theme', dark ? 'dark' : 'light')
        } catch {
          // 無法寫入時下次等待畫面跟隨系統
        }
      }
      this.ui.sync('look')
      if (s.fontSize !== this.alignedFontSize) {
        this.alignedFontSize = s.fontSize
        // 程式碼區塊中英對齊（非同步，字型換好後瀏覽器會自動重排）；程式碼字級是 content.css 的內文 .85 倍
        Markloupe.alignCodeFont(s.fontSize * 0.85).then(info => {
          if (info) document.documentElement.dataset.mlCodeFont = JSON.stringify(info)
        })
      }
      return this.article ? Markloupe.rethemeMermaid(this.article) : Promise.resolve()
    }

    /** 分頁狀態與只在載入時套用的設定 */
    applyView() {
      const v = this.view
      const root = document.documentElement
      const rs = root.style
      rs.setProperty('--ml-text-max', v.textWidth ? `${v.textWidth}px` : 'none')
      rs.setProperty('--ml-text-min', v.textWidth ? `min(100%, ${v.textWidth}px)` : '100%')
      rs.setProperty('--ml-toc-width', `${v.tocWidth}px`)
      root.classList.toggle('ml-focus', v.focus)
      root.classList.toggle('ml-code-wrap', this.settings.codeWrap)
      root.classList.toggle('ml-code-numbers', this.settings.codeLineNumbers)
      root.classList.toggle('ml-wide-blocks', this.settings.tableWidth !== 'text')
    }

    setView(patch) {
      Object.assign(this.view, patch)
      writeView(this.view)
      this.applyView()
      this.ui.sync('look')
    }

    /** 全域外觀設定（LIVE_KEYS）：本分頁立即套用，寫入後由 storage.onChanged 同步到其他分頁 */
    saveLive(patch) {
      Object.assign(this.settings, patch)
      this.applyLive()
      const keys = Object.keys(patch)
      for (const k of keys) this.liveWrites.set(k, (this.liveWrites.get(k) || 0) + 1)
      Markloupe.saveSettings(patch)
        .catch(() => Markloupe.toast(t('saveFailed')))
        .finally(() => {
          for (const k of keys) this.liveWrites.set(k, this.liveWrites.get(k) - 1)
          this.syncLive(keys)
        })
    }

    /** 寫入期間略過的通知可能來自其他頁面：這些鍵都寫完後，改以儲存的值為準 */
    async syncLive(keys) {
      if (keys.some(k => this.liveWrites.get(k)) || !Markloupe.alive()) return
      const epoch = this.liveEpoch
      const stored = await Markloupe.loadSettings().then(Markloupe.known, () => null)
      if (epoch !== this.liveEpoch) return
      const changed = stored && keys.filter(k => !this.liveWrites.get(k) && stored[k] !== this.settings[k])
      if (!changed?.length) return
      for (const k of changed) this.settings[k] = stored[k]
      this.applyStored()
    }

    /** 外觀設定換成存著的值之後套用；介面不同時一併換掉 */
    applyStored() {
      const { shell } = this.settings
      if (shell !== document.documentElement.dataset.mlShell) this.useShell()
      this.applyLive()
    }

    setTheme(theme) {
      if (!Markloupe.alive()) return this.onOrphaned()
      this.saveLive({ theme })
    }

    setFontSize(px) {
      if (!Markloupe.alive()) return this.onOrphaned()
      const fontSize = Math.min(Markloupe.FONT_MAX, Math.max(Markloupe.FONT_MIN, Math.round(px)))
      if (fontSize === this.settings.fontSize) return
      this.keepPlace(() => this.saveLive({ fontSize }))
    }

    stepFont(dir) {
      this.setFontSize(Markloupe.stepFontSize(this.settings.fontSize, dir))
    }

    setShell(shell) {
      if (!Markloupe.alive()) return this.onOrphaned()
      if (shell === this.settings.shell) return
      this.saveLive({ shell })
      this.useShell()
    }

    /** 從 2.0 以前的版本更新後，第一次開啟文件時提示可以換介面；只提示一次 */
    async offerShells() {
      const res = await chrome.runtime.sendMessage({ type: 'take-shell-notice' }).catch(() => null)
      if (!res?.show) return
      const close = Markloupe.notice(t('upgradeNotice'), [
        { label: t('upgradeLook'), fn: () => {
          close()
          if (this.view.focus) this.toggleFocus(false)
          this.ui.now.showLook()
        } },
        { label: t('close'), fn: () => close() },
      ])
    }

    /** 換成設定的介面；正在讀的那一行留在原處，被上方的列蓋住時移到它的下緣 */
    useShell() {
      Markloupe.closeMenu()
      this.keepPlace(() => this.ui.use(this.settings.shell))
    }

    /**
     * 執行會改變版面的動作，內容上緣的那一行留在上緣
     * 捲動位置只能是整數，每次還原會差不到 1px：中間沒有捲動過就沿用上一次的位置，連續切換才不會越差越多
     */
    keepPlace(fn) {
      const raw = this.isRaw
      if (scrollY <= 0 || Markloupe.currentFullscreen()) {
        fn()
        return this.onScroll()
      }
      const last = this.kept
      const pos = this.held?.pos ?? (last && last.raw === raw && last.y === scrollY ? last.pos : raw ? Markloupe.rawPosition(this.rawView, this.viewTop()) : Markloupe.readingPosition(this.article, this.viewTop()))
      fn()
      if (raw) Markloupe.scrollToRawPosition(this.rawView, pos, this.viewTop())
      else Markloupe.scrollToPosition(this.article, pos, this.viewTop())
      this.kept = { raw, pos, y: scrollY }
      this.onScroll()
    }

    foldAll(on) {
      this.leaveRaw()
      this.keepPlace(() => (on ? Markloupe.foldAll : Markloupe.unfoldAll)(this.article))
    }

    foldSection(heading) {
      this.leaveRaw()
      Markloupe.toggleFold(heading)
    }

    scrollTop() {
      scrollTo({ top: 0 })
    }

    async copyAnchor(heading) {
      const ok = await Markloupe.copyText(`${location.href.split('#')[0]}#${encodeURIComponent(heading.id)}`)
      Markloupe.toast(t(ok ? 'anchorCopied' : 'mdCopyFailed'))
    }

    /** 捲到表格並把游標放進篩選框 */
    focusFilter(table) {
      this.leaveRaw()
      Markloupe.revealElement(this.article, table.el)
      table.el.scrollIntoView({ block: 'center' })
      table.filterInput.focus({ preventScroll: true })
    }

    /** 原文切行（Markloupe.splitLines），與 markdown-it 的行號一致 */
    lines() {
      if (this.linesFor !== this.raw) {
        this.linesCache = Markloupe.splitLines(this.raw)
        this.linesFor = this.raw
      }
      return this.linesCache
    }

    /** 複製 Markdown 原文並附上 HTML 格式；heading 省略時為整份文件 */
    async copyContent(heading) {
      let text = this.raw
      let nodes = Array.from(this.article.childNodes)
      if (heading) {
        const range = Markloupe.sectionRange(this.article, heading, this.lines())
        text = this.lines().slice(range[0], range[1]).join('').trimEnd() + '\n'
        nodes = Markloupe.sectionNodes(heading)
      }
      // 有剪貼簿 API 時圖表換成圖片；一般 http 網頁只能同步複製，等不了轉圖，維持原樣
      const canWait = !!navigator.clipboard?.write && typeof ClipboardItem === 'function'
      const ok = await Markloupe.copyRich(text, canWait ? Markloupe.clipboardHtml(nodes) : Markloupe.staticHtml(nodes))
      Markloupe.toast(t(!ok ? 'mdCopyFailed' : heading ? 'sectionCopied' : 'mdCopied'))
    }

    async copyLocation(heading) {
      const text = heading
        ? Markloupe.formatLocation(Markloupe.sectionRange(this.article, heading, this.lines()), heading.dataset.mlText)
        : Markloupe.formatLocation(this.topLineRange())
      Markloupe.toast((await Markloupe.copyText(text)) ? t('locationCopied', text) : t('mdCopyFailed'))
    }

    /** 畫面頂端那一行的範圍；在頁首時為 undefined，代表整份文件 */
    topLineRange() {
      const line = scrollY > 0 ? (this.isRaw ? Markloupe.rawTopLine(this.rawView, this.viewTop()) : this.readingTopLine()) : null
      return line == null ? undefined : [line, line + 1]
    }

    /* ---------- 選取文字：複製對應的原文或位置 ---------- */
    bindSelection() {
      const btn = (key, kind) => h('button', { class: 'ml-select-btn', type: 'button', text: t(key), on: { click: () => this.copySelection(kind) } })
      this.sourceBtn = btn('selectCopySource', 'source')
      const bar = h('div', { class: 'ml-select-bar', attrs: { role: 'toolbar', 'aria-label': t('selectBar') } }, [this.sourceBtn, btn('selectCopyLocation', 'location')])
      bar.hidden = true
      // 按下按鈕不能清掉選取
      bar.addEventListener('mousedown', e => e.preventDefault())
      document.body.append(bar)
      this.selectBar = bar
      const show = () => {
        const sel = getSelection()
        const range = sel.rangeCount && !sel.isCollapsed ? sel.getRangeAt(0) : null
        const raw = document.documentElement.classList.contains('ml-raw')
        const host = raw ? this.rawView : this.article
        if (!range || !host?.contains(range.commonAncestorContainer) || !sel.toString().trim()) return (bar.hidden = true)
        this.selRange = range.cloneRange()
        this.sourceBtn.hidden = raw // 原始文字模式選到的就是原文
        bar.hidden = false
        const rects = range.getClientRects()
        const r = rects[rects.length - 1] || range.getBoundingClientRect()
        const left = Math.max(8, Math.min(r.right - bar.offsetWidth, innerWidth - bar.offsetWidth - 8))
        bar.style.left = `${left + scrollX}px`
        bar.style.top = `${r.bottom + scrollY + 6}px`
      }
      document.addEventListener('mouseup', e => bar.contains(e.target) || setTimeout(show))
      document.addEventListener('keyup', e => (e.shiftKey || e.key === 'Shift') && show())
      document.addEventListener('selectionchange', () => getSelection().isCollapsed && (bar.hidden = true))
    }

    /** 內容換掉後，記下的選取範圍指到別的地方，不能再複製 */
    hideSelectBar() {
      this.selectBar.hidden = true
      this.selRange = null
    }

    async copySelection(kind) {
      const range = this.selRange
      this.hideSelectBar()
      if (!range) return
      const r = document.documentElement.classList.contains('ml-raw') ? Markloupe.rawSelectionRange(this.rawView, range) : Markloupe.selectionRange(this.article, range, this.lines())
      if (!r) return Markloupe.toast(t('locationUnknown'))
      const text = kind === 'location' ? Markloupe.formatLocation(r) : this.lines().slice(r[0], r[1]).join('').trimEnd() + '\n'
      const ok = await Markloupe.copyText(text)
      if (!ok) return Markloupe.toast(t('mdCopyFailed'))
      Markloupe.toast(kind === 'location' ? t('locationCopied', text) : t('mdCopied'))
    }

    /** 以設定的編輯器開啟目前檔案；正在閱讀某個章節時跳到該標題所在行 */
    openInEditor() {
      const heading = this.currentHeading
      const line = heading?.dataset.mlLine != null ? Number(heading.dataset.mlLine) + 1 : 1
      const url = Markloupe.editorUrl(this.settings, location.href, line)
      if (!url) return Markloupe.toast(t('editorInvalid'))
      this.root.dataset.mlHref = url // 供測試確認
      // 自訂協定由瀏覽器詢問是否開啟外部程式，不會離開目前頁面
      const a = h('a', { href: url })
      a.click()
    }

    /** 等圖表與公式畫完；最多等 DRAW_WAIT_MS，之後沒畫好的以原始碼輸出 */
    waitDrawn() {
      return Promise.race([this.drawn, new Promise(r => setTimeout(r, Markloupe.DRAW_WAIT_MS))])
    }

    /** 圖表與公式畫完後以 owner 的名義改用淺色，並等圖表重繪；兩段合計最多等 DRAW_WAIT_MS */
    async drawInLight(owner, canceled = () => false) {
      const limit = new Promise(r => setTimeout(r, Markloupe.DRAW_WAIT_MS))
      await Promise.race([this.drawn, limit])
      if (!canceled()) await Promise.race([this.holdLight(owner), limit])
    }

    /** missedKey：有圖片沒放進檔案時的訊息 */
    exportToast(missedKey, { name, missed, needsWebAccess }) {
      if (!missed) return Markloupe.toast(t('exportDone', name))
      Markloupe.toast(`${t(missedKey, name, missed)}${needsWebAccess ? t('exportNeedsWebAccess', t('optWebAccess')) : ''}`, [], 10000)
    }

    /** @param {string} [format] 匯出的格式；省略時表示匯出結束 */
    setExporting(format) {
      this.exporting = !!format
      this.exportNotice?.close()
      this.exportNotice = format ? Markloupe.waiting(t('exporting', format)) : null
      this.ui.sync('busy')
    }

    async exportDocx() {
      if (!Markloupe.alive()) return this.onOrphaned()
      if (this.exporting) return
      this.leaveRaw()
      this.setExporting('Word')
      try {
        // 和列印一樣改用淺色：Mermaid 圖表以淺色重繪後再轉成圖片
        await this.drawInLight('docx')
        this.exportToast('exportDocxMissed', await Markloupe.exportDocx(this.article, await Markloupe.loadSettings()))
      } catch (err) {
        Markloupe.toast(t('exportFailed', err.message))
      } finally {
        this.releaseLight('docx')
        this.setExporting()
      }
    }

    async exportHtml(embed) {
      if (!Markloupe.alive()) return this.onOrphaned()
      if (this.exporting) return
      this.leaveRaw()
      this.setExporting('HTML')
      try {
        await this.waitDrawn()
        this.exportToast('exportMissed', await Markloupe.exportHtml(this.article, { embed }))
      } catch (err) {
        Markloupe.toast(t('exportFailed', err.message))
      } finally {
        this.setExporting()
      }
    }

    /**
     * 自訂配色依目前主題推算後放進自己的樣式表，Markloupe.paletteCss 供匯出檔沿用。
     * 推算要讀主題本身的語法標示與提示框色，所以先移除配色屬性再讀
     */
    applyPalette(palette) {
      const root = document.documentElement
      if (!this.paletteSheet) {
        this.paletteSheet = new CSSStyleSheet()
        document.adoptedStyleSheets = [this.paletteSheet, ...document.adoptedStyleSheets]
      }
      delete root.dataset.mlPalette
      Markloupe.paletteCss = ''
      if (palette === 'custom') {
        const css = getComputedStyle(root)
        const base = Object.fromEntries(Markloupe.CUSTOM_BASE_VARS.map(n => [n, css.getPropertyValue(n).trim()]))
        const colors = Markloupe.customColorsFor(this.previewColors || this.settings.customColors, root.dataset.mlTheme)
        Markloupe.paletteCss = Markloupe.customPaletteCss(Markloupe.customPaletteVars(colors, base))
      }
      this.paletteSheet.replaceSync(Markloupe.paletteCss)
      if (palette !== 'github') root.dataset.mlPalette = palette
    }

    /**
     * 使用者自訂的 CSS：以 constructable stylesheet 套用，不受網站 CSP 的 style-src 限制；
     * 語法錯誤的規則由瀏覽器略過，不影響其他規則
     */
    applyCustomCss(css) {
      if (!this.customSheet) {
        if (!css) return
        this.customSheet = new CSSStyleSheet()
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, this.customSheet]
      }
      this.customSheet.replaceSync(css || '')
    }

    /** 還原 beforeprint 做的準備 */
    dialogClosed() {
      this.unmarkTables?.()
      this.unmarkTables = null
      this.releaseLight('dialog')
    }

    /** 以 owner 的名義改用淺色，所有 owner 都 releaseLight 後才還原；回傳圖表重繪完成的 Promise */
    holdLight(owner) {
      this.lightHolds.add(owner)
      return this.applyLive()
    }

    releaseLight(owner) {
      if (this.lightHolds.delete(owner) && !this.lightHolds.size) this.applyLive()
    }

    /**
     * 暫停更新文件，讓等待列印的期間內容與章節維持按下當時的樣子；回傳恢復的函式
     * 暫停前送出的讀取可能在暫停中才回來而被捨棄，背景程式卻已記住那次內容：恢復後要讀完整內容
     */
    pauseUpdates() {
      let done
      this.paused = new Promise(r => (done = r))
      return () => {
        this.paused = null
        this.fullRead = true
        done()
      }
    }

    /**
     * 列印／存成 PDF：先等圖表與公式畫完，改用淺色並等 Mermaid 重繪、延遲載入的圖片載完，再開啟列印對話框
     * 摺疊的段落與篩選掉的表格列由列印樣式（content.css 的 @media print）顯示
     * @param {{toc?: boolean, section?: HTMLElement}} [opts] toc：開頭加上目錄；section：只印這個標題的那一節
     */
    async print({ toc = false, section = null } = {}) {
      if (this.paused) return
      this.leaveRaw()
      const undo = [this.pauseUpdates()]
      this.ui.sync('busy')
      let canceled = false
      let cancel
      const cancelClick = new Promise(r => (cancel = () => r((canceled = true))))
      this.printNotice = Markloupe.waiting(t('printPreparing'), [{ label: t('cancel'), fn: cancel }], { first: true })
      const prepare = async () => {
        await this.tasksWritten // 按下前點過的任務也要印出勾選的結果
        await this.drawInLight('print', () => canceled)
        await Markloupe.loadImages(this.article)
      }
      try {
        await Promise.race([prepare(), cancelClick])
        this.printNotice.close()
        if (canceled) return
        if (toc) undo.push(Markloupe.addPrintToc(this.article, this.toc))
        if (section) undo.push(Markloupe.markPrintSection(this.article, section))
        window.print() // 對話框關閉後才返回
      } finally {
        this.printNotice.close()
        for (const fn of undo.reverse()) fn()
        this.dialogClosed() // 不是每次都會送出 afterprint
        this.releaseLight('print')
        this.ui.sync('busy')
      }
    }

    cycleWidth() {
      this.setWidth(Markloupe.nextOf(Markloupe.WIDTH_PRESETS, this.view.textWidth))
    }

    setWidth(textWidth) {
      this.keepPlace(() => this.setView({ textWidth }))
    }

    /* ---------- 側邊 ---------- */
    isNarrow() {
      return innerWidth <= NARROW
    }

    toggleToc() {
      if (this.view.focus) return
      this.ui.toggle()
    }

    /** 面板要不要停在旁邊 */
    setSide(open) {
      this.keepPlace(() => {
        this.setView({ tocHidden: !open })
        this.ui.arrange()
      })
    }

    /** 焦點移到畫面頂端的那一段，接著按 Tab 從那裡往下走；畫面不捲動 */
    focusContent() {
      const raw = this.isRaw
      const top = this.viewTop()
      const el = raw ? this.rawView : [...this.article.children].find(c => c.checkVisibility() && c.getBoundingClientRect().bottom > top) || this.article
      el.tabIndex = -1
      el.addEventListener('blur', () => el.removeAttribute('tabindex'), { once: true })
      el.focus({ preventScroll: true })
    }

    /* ---------- 原始文字 ---------- */
    toggleRaw() {
      if (this.paused) return this.printNotice.show() // 原始文字模式隱藏內文，會印成原始文字
      const root = document.documentElement
      const on = !root.classList.contains('ml-raw')
      // 切換後捲到畫面頂端的同一行；在頁首時留在頁首
      const line = scrollY > 0 ? (on ? this.readingTopLine() : Markloupe.rawTopLine(this.rawView, this.viewTop())) : null
      if (!this.panel.docked) this.panel.close(false)
      if (on) this.hiddenScrolls = Markloupe.scrollsOf(this.article)
      root.classList.toggle('ml-raw', on)
      if (!on) {
        Markloupe.setScrolls(this.hiddenScrolls)
        this.hiddenScrolls = null
      }
      this.syncRawView()
      if (line == null) scrollTo(0, 0)
      else if (on) Markloupe.scrollToRawLine(this.rawView, line, this.viewTop())
      else this.scrollToReadingLine(line)
      this.toc.update()
      this.ui.sync('raw')
    }

    /** 摺疊、匯出、列印要用到排好版的內文 */
    leaveRaw() {
      if (this.isRaw) this.toggleRaw()
    }

    /** 內容可見範圍的頂端：上方有工具列時是它的下緣 */
    viewTop() {
      return this.ui?.top() ?? 0
    }

    /** 跳到標題時，標題停在這個高度 */
    jumpTop() {
      return this.viewTop() + JUMP_GAP
    }

    /** 閱讀畫面頂端對應的原文行號，0 起算 */
    readingTopLine() {
      const pos = Markloupe.readingPosition(this.article, this.viewTop())
      return typeof pos === 'number' ? null : Math.floor(pos.line)
    }

    /** 原始文字模式看不到內文，全螢幕的表格與圖表不佔版面：這兩種情況量不到閱讀位置 */
    canMeasure() {
      return !this.isRaw && !Markloupe.currentFullscreen()
    }

    /** 捲到 pos；圖表與公式畫完會改變高度，期間使用者沒有捲動，就在畫完後再定位一次 */
    async holdPosition(pos) {
      Markloupe.scrollToPosition(this.article, pos, this.viewTop())
      const held = { pos, y: scrollY, height: document.documentElement.scrollHeight }
      this.held = held
      await this.drawn
      await document.fonts.ready // 公式的字型
      if (this.held !== held) return
      this.held = null
      if (this.canMeasure()) Markloupe.scrollToPosition(this.article, pos, this.viewTop())
      this.onScroll()
    }

    /** 高度沒變而捲動位置變了，是使用者捲動；高度變了則是瀏覽器因應上方內容的變化自行調整 */
    checkHeld() {
      if (!this.held) return
      const height = document.documentElement.scrollHeight
      if (height === this.held.height && Math.abs(scrollY - this.held.y) > 1) this.held = null
      else Object.assign(this.held, { height, y: scrollY })
    }

    /**
     * 捲到涵蓋這一行、畫面上看得到的最內層區塊；這一行在區塊之間（空白行）時捲到下一個區塊
     * 區塊在摺疊的章節裡就先展開；在收合的 <details> 裡時改用外層的區塊
     */
    scrollToReadingLine(line) {
      const target = Markloupe.blockAt(this.article, line)
      if (target) Markloupe.revealElement(this.article, target)
      Markloupe.scrollToPosition(this.article, { line, gap: 0 }, this.viewTop())
    }

    /** 原始文字模式才建立逐行的畫面（大檔有數萬行）；原文變了就重建 */
    syncRawView() {
      if (!document.documentElement.classList.contains('ml-raw') || this.rawViewFor === this.raw) return
      const lines = this.lines()
      const frag = document.createDocumentFragment()
      lines.forEach((line, i) => {
        // 換行字元統一為 \n：單獨的 \r 在畫面上不會換行
        const el = h('div', { class: 'ml-src-line', text: line.replace(/\r\n?$/, '\n') })
        el.dataset.n = i + 1
        frag.append(el)
      })
      this.hideSelectBar()
      this.rawView.replaceChildren(frag)
      this.rawView.style.setProperty('--ml-gutter', `${String(lines.length).length}ch`)
      this.rawView.title = t('rawLineTitle')
      this.rawViewFor = this.raw
    }

    /** 點行號（每行左側的留白）複製該行的位置 */
    async onRawClick(e) {
      const line = e.target.closest?.('.ml-src-line')
      if (!line || !getSelection().isCollapsed) return
      if (e.clientX - line.getBoundingClientRect().left > parseFloat(getComputedStyle(line).paddingLeft)) return
      const n = +line.dataset.n - 1
      const text = Markloupe.formatLocation([n, n + 1])
      Markloupe.toast((await Markloupe.copyText(text)) ? t('locationCopied', text) : t('mdCopyFailed'))
    }

    /* ---------- 捲動 ---------- */
    onScroll() {
      this.checkHeld()
      this.ui.onScroll()
      if (!this.isRaw) Markloupe.tools.near()
      this.toc.update()
      if (this.settings.rememberScroll && this.saveScroll) this.saveScroll()
    }

    scrollToHash() {
      const id = hashId()
      const el = id && document.getElementById(id)
      if (!el) return
      if (el.closest('.ml-later')) this.showAll()
      Markloupe.revealElement(this.article, el)
      el.scrollIntoView({ block: 'start' })
      this.toc.setTarget(el)
    }

    posKey() {
      return location.href.split('#')[0]
    }

    async persistScroll() {
      if (!Markloupe.alive()) return this.onOrphaned()
      if (this.held || !this.canMeasure()) return
      try {
        await chrome.runtime.sendMessage({ type: 'save-position', pos: Markloupe.readingPosition(this.article, this.viewTop()) })
      } catch {
        // 記住捲動位置是附加功能，失敗不影響閱讀
      }
    }

    async restoreScroll() {
      try {
        const pos = await this.savedPosition()
        if (pos) this.holdPosition(pos)
      } catch {
        // 同上
      }
    }

    async savedPosition() {
      const data = (await chrome.storage.local.get(Markloupe.POS_KEY))[Markloupe.POS_KEY] || {}
      return data[this.posKey()]
    }

    /* ---------- 任務勾選寫回 ---------- */
    /** 無法寫回的原因（訊息 key）；可以寫回時回傳 null */
    taskReadonlyReason() {
      if (location.protocol !== 'file:') return 'taskReadonlyRemote'
      if (Markloupe.networkFile) return 'taskReadonlyNetwork'
      if (!this.settings.taskWrite) return 'taskReadonlyOff'
      return this.rawError // 不是原文時，寫回可能損壞原檔的文字
    }

    /**
     * 有原文行號的勾選框改為可點擊；無法寫回時維持原狀態，點擊與滑過時說明原因，
     * 避免看起來像壞掉（停用的 checkbox 不會觸發任何事件，所以不用 disabled）
     */
    enableTaskBoxes() {
      const reason = this.taskReadonlyReason()
      for (const box of this.article.querySelectorAll('input.ml-task-box[data-ml-line]')) {
        box.disabled = false
        if (reason) {
          box.dataset.mlReadonly = reason
          box.title = t(reason)
        } else {
          delete box.dataset.mlReadonly
          box.title = t('taskTitle')
        }
        // 暫時讀不到的不算停用：點擊會重新讀取，讀得到就能勾選
        if (reason && reason !== 'taskUnreadable') box.setAttribute('aria-disabled', 'true')
        else box.removeAttribute('aria-disabled')
      }
    }

    /** 剛讀到的文字不能勾選寫回的原因：以其他編碼解出的，寫回時只能存成 UTF-8 */
    get readError() {
      return Markloupe.readAs ? 'taskNotUtf8' : null
    }

    /** 內容不必重繪，只更新能不能勾選 */
    setRawError(error) {
      if (this.rawError === error) return
      this.rawError = error
      if (!error) {
        this.staleToast?.close()
        this.encodingNotice?.()
      }
      this.enableTaskBoxes()
      this.ui.sync('look')
    }

    /* ---------- 不是 UTF-8 的本機文件：選擇編碼 ---------- */
    get canPickEncoding() {
      return location.protocol === 'file:' && (this.rawError === 'taskNotUtf8' || this.staleNotice?.reason === 'refreshNotUtf8')
    }

    /** 開頁時不是 UTF-8、也沒選過編碼：提示目前的編碼；關閉就記成「自動」，之後不再提示 */
    offerEncoding() {
      if (!this.openedNotUtf8 || this.encodingChoice) return
      this.encodingNotice = Markloupe.notice(t('encodingNotice', document.characterSet), [
        { label: t('encodingPick'), fn: (_close, button) => Markloupe.openEncodingMenu(button, this) },
        { label: t('close'), fn: () => this.setEncoding('auto', { quiet: true }) },
      ])
    }

    /** 選擇對應的 Markloupe.encoding；開頁時是 UTF-8 的，瀏覽器沒有判斷結果可用 */
    encodingFor(choice) {
      if (choice === 'auto') return this.openedNotUtf8 ? document.characterSet : null
      return choice ?? null
    }

    /** @param {string} choice Markloupe.ENCODINGS 之一或 'auto'；quiet：不提示已經換好 */
    async setEncoding(choice, { quiet = false } = {}) {
      if (!Markloupe.alive()) return this.onOrphaned()
      this.encodingNotice?.()
      if (choice === (this.encodingPending ?? this.encodingChoice) && !this.staleNotice) return
      this.encodingPending = choice
      const save = () => chrome.runtime.sendMessage({ type: 'save-encoding', choice }).then(res => res?.status === 'ok', () => false)
      // 開頁時是 UTF-8、之後才存成其他編碼的：瀏覽器還沒判斷過這份內容，重新載入才有結果
      if (choice === 'auto' && !this.openedNotUtf8) {
        await save()
        return location.reload()
      }
      Markloupe.encoding = this.encodingFor(choice)
      const src = await this.rereadSource()
      if (this.encodingPending !== choice) return // 讀取期間又選了別的
      this.encodingPending = undefined
      if (!src || typeof src !== 'string') {
        Markloupe.encoding = this.encodingFor(this.encodingChoice)
        return Markloupe.toast(t('encodingFailed'))
      }
      this.encodingChoice = choice
      this.ui.sync('look')
      const saved = save()
      // 畫面已經是這份檔案的內容，只是換一種編碼；提示「保留舊內容」時檔案是另一份內容
      const reencoded = this.rawError === 'taskNotUtf8' && !this.staleNotice
      if (src === this.raw) {
        this.endStale()
        this.setRawError(this.readError)
      } else if (!this.adoptRaw(src)) this.update(src, { reencoded })
      if (!quiet) Markloupe.toast(t('encodingApplied', Markloupe.encodingName(choice)))
      if (!(await saved)) Markloupe.toast(t('saveFailed'))
    }

    /**
     * 開頁時沒讀到原文，現在讀到 src：與畫面只差換行字元時（瀏覽器把 \r\n 與 \r 換成 \n）不必重繪，改用原文並恢復可勾選
     * @returns {boolean} 是否相同
     */
    adoptRaw(src) {
      if (!this.rawError || toLf(src) !== toLf(this.raw)) return false
      this.setSource(src)
      this.restartChanges()
      this.setRawError(this.readError)
      return true
    }

    /** 換掉頁面持有的原文，不重繪 */
    setSource(src) {
      this.endStale()
      this.raw = src
      this.pre.textContent = src
      this.syncRawView()
    }

    bindTaskClicks() {
      this.article.addEventListener('click', e => {
        const box = e.target.closest?.('input.ml-task-box[data-ml-line]')
        if (!box || box.disabled) return
        // 先維持原狀，等寫回成功才改變勾選狀態
        e.preventDefault()
        const reason = box.dataset.mlReadonly
        if (reason && reason !== this.rawError) return Markloupe.toast(t(reason))
        this.toggleTask(Number(box.dataset.mlLine))
      })
    }

    /**
     * 重新讀取頁面所在的檔案；列印等待期間延到恢復後才讀，等待期間檔案可能又變了
     * @returns {Promise<string|Markloupe.NotUtf8|null>} 同 Markloupe.fetchSource
     */
    async rereadSource() {
      this.tasksDone?.() // 重讀要等列印結束，列印不能反過來等它
      let src
      do {
        await this.paused
        src = await Markloupe.fetchSource()
        if (typeof src === 'string') src = await settledSource(src)
      } while (this.paused)
      this.fullRead = true // 這次讀到的不經過自動更新：背景程式已記住，畫面不一定採用
      return src
    }

    /** 採用重新讀到的內容並提示；沒有內容可用（讀不到、不是 UTF-8，或編輯器寫入中途的空檔）時保留畫面 */
    adoptSource(src, message) {
      if (src && typeof src === 'string') {
        this.update(src)
        Markloupe.toast(message)
      } else {
        this.showStale(t('taskConflictKept'))
      }
    }

    /** 提示畫面可能不是檔案目前的內容，附「重新載入」；上方的通知已有這個按鈕時不重複 */
    showStale(text) {
      const actions = this.staleNotice?.open ? [] : [{ label: t('reloadPage'), fn: () => location.reload() }]
      this.staleToast = Markloupe.toast(text, actions, 8000)
    }

    /** 頁面持有的不是原文時再讀一次；回傳是否可以接著勾選，其他情況在這裡提示 */
    async recoverRaw() {
      const src = await this.rereadSource()
      if (typeof src !== 'string') {
        this.setRawError(src instanceof Markloupe.NotUtf8 ? 'taskNotUtf8' : 'taskUnreadable')
        this.staleToast = Markloupe.toast(t(this.rawError))
        return false
      }
      const same = this.adoptRaw(src)
      if (!same) this.adoptSource(src, t('taskReread'))
      if (!this.rawError) return same
      this.staleToast = Markloupe.toast(t(this.rawError))
      return false
    }

    toggleTask(line) {
      const box = this.taskBox(line)
      if (!box) return
      if (this.paused) return this.printNotice.show()
      if (!Markloupe.alive()) return this.onOrphaned()
      if (box.classList.contains('ml-busy')) return // 同一項連點只算一次
      box.classList.add('ml-busy')
      this.taskQueue.push(line)
      if (!this.taskBusy) this.runTasks()
    }

    /** 依序處理點過的任務，期間按了列印也處理完。沒有寫入時（例如檔案已在別處修改）行號可能指到別的任務，排在後面的都不處理 */
    async runTasks() {
      this.taskBusy = true
      this.tasksWritten = new Promise(r => (this.tasksDone = r))
      try {
        while (this.taskQueue.length) {
          const line = this.taskQueue[0]
          if (this.rawError && !(await this.recoverRaw())) break
          if (!(await this.writeTask(line, this.taskBox(line)))) break
          this.taskBox(line).classList.remove('ml-busy')
          this.taskQueue.shift()
        }
      } finally {
        for (const line of this.taskQueue.splice(0)) this.taskBox(line)?.classList.remove('ml-busy')
        this.taskBusy = false
        this.tasksDone()
        this.fullRead = true // 背景程式處理勾選時讀過檔案，結果不經過自動更新
      }
    }

    taskBox(line) {
      return this.article.querySelector(`input.ml-task-box[data-ml-line="${line}"]`)
    }

    /** @returns {Promise<boolean>} 是否已寫入；沒有寫入時在這裡提示原因 */
    async writeTask(line, box) {
      const from = box.dataset.mlState
      const to = from === 'x' ? ' ' : 'x'
      let res
      try {
        res = await chrome.runtime.sendMessage({
          type: 'toggle-task',
          line,
          from,
          to,
          hash: await Markloupe.sha256(this.raw),
        })
      } catch (err) {
        res = { status: 'error', error: err.message }
      }

      const openGrant = () => chrome.runtime.sendMessage({ type: 'open-grant' })
      switch (res?.status) {
        case 'ok': {
          // 頁面原文同步為寫入後的內容，自動更新就不會重新渲染
          this.setSource(res.text)
          // 自己寫回的勾選不算改動
          if (this.changeMarks.size) this.changeState.seen.lines.add(line)
          else this.restartChanges()
          box.checked = to === 'x'
          box.dataset.mlState = to
          this.toc.syncTasks()
          // 復原前那一行已被改過（自動更新換了內容）：行號可能指到別的任務，不復原
          const written = Markloupe.splitLines(res.text)[line]
          const undo = () => (Markloupe.splitLines(this.raw)[line] === written ? this.toggleTask(line) : Markloupe.toast(t('taskUndoStale')))
          if (res.unread) this.showStale(t('taskUnread'))
          else Markloupe.toast(t(to === 'x' ? 'taskChecked' : 'taskUnchecked'), [{ label: t('undo'), fn: undo }])
          return true
        }
        case 'no-root':
          Markloupe.toast(t('taskNoRoot'), [{ label: t('authorizeFolder'), fn: openGrant }], 8000)
          break
        case 'bad-name':
          Markloupe.toast(t('taskBadName'), [], 8000)
          break
        case 'permission':
          Markloupe.toast(t('taskPermission', res.root), [{ label: t('goConfirm'), fn: openGrant }], 8000)
          break
        case 'conflict':
          this.adoptSource(await this.rereadSource(), t('taskConflict'))
          break
        case 'not-utf8':
          Markloupe.toast(t('taskNotUtf8'))
          break
        default:
          Markloupe.toast(t('taskError', res?.error || t('unknownError')))
      }
      return false
    }

    /**
     * 擴充功能被重新載入後，這個分頁的 content script 已失去連線：
     * 停止所有需要 chrome.* 的背景工作，保留目前畫面，並提示重新整理
     */
    onOrphaned() {
      if (this.orphaned) return
      this.orphaned = true
      clearTimeout(this.refreshTimer)
      Markloupe.notice(t('orphanNotice'), [{ label: t('orphanReload'), fn: () => location.reload() }])
    }

    /* ---------- 自動更新 ---------- */
    /**
     * 檔案變成空的，或不是 UTF-8（reason 是提示的語系鍵）：畫面保留先前的內容，持續 2 秒才提示，因為存檔途中也會短暫如此。
     * 兩次檢查之間的變化看不到，提示可能早一點出現；讀到能顯示的內容就收起
     * @param {{reason: string, since: number}|null} last 上一輪檢查的狀態
     */
    keepStale(reason, last) {
      this.stale = last?.reason === reason ? last : { reason, since: performance.now() }
      if (performance.now() - this.stale.since < 2000 || this.staleNotice?.reason === reason) return
      this.staleNotice?.close()
      this.encodingNotice?.() // 這則通知也有「選擇編碼」
      const close = Markloupe.notice(t(reason), [
        ...(reason === 'refreshNotUtf8' && location.protocol === 'file:' ? [{ label: t('encodingPick'), fn: (_close, button) => Markloupe.openEncodingMenu(button, this) }] : []),
        { label: t('reloadPage'), fn: () => location.reload() },
        { label: t('close'), fn: () => notice.close() },
      ])
      const notice = {
        reason,
        open: true,
        close: () => {
          notice.open = false
          close()
        },
      }
      this.staleNotice = notice
      this.staleToast?.dropActions()
      this.ui.sync('look')
    }

    /** 畫面換成檔案的內容，或檔案就是畫面上的內容 */
    endStale() {
      this.stale = null
      if (!this.staleNotice) return
      this.staleNotice.close()
      this.staleNotice = null
      this.ui.sync('look')
    }

    /**
     * 連續讀不到檔案或網站：畫面停在舊內容，持續一段時間後提示，讀到就收起。
     * 部分編輯器存檔時先刪除再建立，網站也可能短暫連不上，所以次數與時間都要達到
     */
    countFailure(failed) {
      if (!failed) {
        this.refreshFailures = 0
        this.failNotice?.()
        this.failNotice = null
        return
      }
      if (!this.refreshFailures++) this.failSince = performance.now()
      if (this.failNotice || this.refreshFailures < FAIL_COUNT || performance.now() - this.failSince < Markloupe.FAIL_NOTICE_MS) return
      const close = Markloupe.notice(t(location.protocol === 'file:' ? 'refreshFailedFile' : 'refreshFailedWeb'), [{ label: t('close'), fn: () => close() }])
      this.failNotice = close // 使用者關閉後留著：同一次中斷不再提示
    }

    refreshDelay() {
      const interval = Math.max(300, this.settings.refreshInterval)
      if (location.protocol === 'file:') return interval
      // 自己電腦上的預覽伺服器照設定的間隔；重新啟動期間連不上，恢復後最多等 WEB_REFRESH_MS
      if (LOOPBACK.test(location.hostname)) return Math.min(interval * 2 ** this.refreshFailures, Math.max(Markloupe.WEB_REFRESH_MS, interval))
      return Math.min(Math.max(Markloupe.WEB_REFRESH_MS, interval) * 2 ** this.refreshFailures, Markloupe.WEB_REFRESH_MAX_MS)
    }

    startRefresh() {
      clearTimeout(this.refreshTimer)
      const mode = this.settings.autoRefresh
      if (mode === 'off' || (mode === 'local' && location.protocol !== 'file:') || Markloupe.networkFile) return
      /** 回傳 true：這一頁不可能讀到，不必再檢查 */
      const check = async () => {
        const lastStale = this.stale
        this.stale = null
        if (document.hidden || this.paused || this.taskBusy) return
        const before = this.raw
        const full = this.fullRead
        this.fullRead = false
        let src = await Markloupe.fetchSource({ ifChanged: !full })
        if (src === null && !this.everRead && (await Markloupe.readBlocked())) return true
        this.everRead ||= src !== null
        this.countFailure(src === null)
        const fresh = src !== Markloupe.UNCHANGED
        if (!fresh) src = this.raw
        else if (typeof src === 'string' && src !== this.raw && location.protocol === 'file:') src = await settledSource(src)
        // 讀取期間分頁切到背景、按了列印或勾選任務：這一輪讀到的不採用。列印與勾選在讀取期間就結束的，會留下 fullRead
        if (document.hidden || this.paused || this.taskBusy || this.raw !== before || this.fullRead) src = null
        if (src === null) {
          // 讀取失敗或不採用。背景程式已記住這次讀到的內容，之後只會回傳 UNCHANGED：下一次要讀完整內容
          this.fullRead = true
        } else if (src instanceof Markloupe.NotUtf8) {
          if (this.rawError) {
            this.setRawError('taskNotUtf8')
            this.rawDigest ??= src.digest // 開頁時讀不到：第一次讀到的當作畫面上的內容
          }
          const same = this.rawError ? src.digest === this.rawDigest : src.shown !== undefined && toLf(src.shown) === toLf(this.raw)
          if (same) this.endStale()
          else this.keepStale('refreshNotUtf8', lastStale)
        } else if (src === '' && this.raw !== '') {
          this.keepStale('refreshEmpty', lastStale)
        } else if (src !== this.raw && !this.adoptRaw(src)) {
          this.update(src)
        } else if (fresh) {
          // 檔案的內容就是畫面上的
          this.endStale()
          this.setRawError(this.readError)
          this.staleToast?.close()
        }
      }
      const tick = async () => {
        if (!Markloupe.alive()) return this.onOrphaned()
        try {
          if (await check()) return
        } catch (err) {
          // 這一輪出錯（例如文件內容觸發渲染的例外）：之後照常檢查
          console.error('[Markloupe]', err)
        }
        this.refreshTimer = setTimeout(tick, this.refreshDelay())
      }
      this.refreshTimer = setTimeout(tick, this.refreshDelay())
    }
  }

  /**
   * 本機檔案寫入中途可能讀到寫到一半的內容：每隔 100ms 再讀，連續兩次相同才採用。
   * 最多再讀 5 次，之後採用最後讀到的內容；途中讀取失敗或不是 UTF-8 時回傳該結果，不採用先前讀到的
   */
  async function settledSource(src) {
    for (let i = 0; i < 5; i++) {
      await new Promise(r => setTimeout(r, 100))
      const again = await Markloupe.fetchSource()
      if (typeof again !== 'string' || again === src) return again
      src = again
    }
    return src
  }

  /** 不接管這一頁：取消 content.css 載入期間對原始文字的隱藏，並立刻結束換頁轉場 */
  function reveal() {
    document.documentElement.classList.add('ml-off')
    Markloupe.revealPage?.()
  }

  /** 這份文件選過的編碼；沒選過或讀不到時是 undefined */
  async function savedEncoding() {
    try {
      const saved = (await chrome.storage.local.get(Markloupe.ENCODINGS_KEY))[Markloupe.ENCODINGS_KEY]?.[location.href.split('#')[0]]
      return Markloupe.isEncodingChoice(saved) ? saved : undefined
    } catch {
      return undefined
    }
  }

  async function boot() {
    const pre = sourcePre()
    if (!pre) return reveal()
    const settings = Markloupe.known(await Markloupe.loadSettings())
    if (!settings.enabled) {
      reveal()
      // 停用時仍監聽設定，重新啟用後重新整理頁面
      chrome.storage.onChanged.addListener(c => {
        if (c[Markloupe.SETTINGS_KEY]?.newValue?.enabled) location.reload()
      })
      // 讀取設定到掛上監聽之間若剛好被重新啟用，會漏掉通知：再確認一次
      if ((await Markloupe.loadSettings()).enabled) location.reload()
      return
    }
    let raw = pre.textContent
    let rawError = null
    let rawDigest = null
    let choice
    if (location.protocol === 'file:' && !Markloupe.networkFile) {
      choice = await savedEncoding()
      if (choice !== 'auto') Markloupe.encoding = choice ?? null
      // 以 UTF-8 重新讀取，修正瀏覽器猜錯編碼的情況；不是 UTF-8 時用選過的編碼
      const text = await Markloupe.fetchSource()
      if (typeof text === 'string') {
        raw = text
        pre.textContent = text
        if (Markloupe.readAs) rawError = 'taskNotUtf8'
      } else if (text instanceof Markloupe.NotUtf8) {
        rawError = 'taskNotUtf8'
        rawDigest = text.digest
        if (choice === 'auto') Markloupe.encoding = document.characterSet
      } else {
        rawError = 'taskUnreadable'
      }
    }
    await Markloupe.initI18n(settings.uiLang)
    Markloupe.app = new App(settings, pre, raw, rawError, rawDigest)
    Markloupe.app.encodingChoice = choice
    await Markloupe.app.mount()
    // 排版完成：結束換頁轉場，從舊畫面直接換成新頁
    Markloupe.revealPage?.()
  }

  boot().catch(err => {
    Markloupe.app?.doneLoading?.()
    reveal()
    console.error('[Markloupe]', err)
  })
})()
