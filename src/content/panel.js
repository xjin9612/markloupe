'use strict'
// 面板：搜尋框、目錄、檔案、最近，加上「版面」「輸出」「功能」的頁面。三種介面共用一塊，擺法由介面決定（html[data-ml-panel]）：
//   side   停在左邊            drawer 停在右邊的標籤旁
//   float  浮在中間（搜尋框）  slide  從左邊滑出（窄視窗）   sheet  從下面拉上來（窄視窗的側邊標籤）
var Markloupe = globalThis.Markloupe || (globalThis.Markloupe = {})

;(() => {
  const { h, t, icon, keyTitle } = Markloupe
  const root = document.documentElement
  const LISTS = ['toc', 'files', 'recent']
  const PAGES = { look: 'lookPage', output: 'outputPage', do: 'allPage' }
  const TITLES = { toc: 'tabToc', files: 'tabFiles', recent: 'tabRecent', look: 'layoutTab', output: 'output', do: 'tabDo' }
  const MODAL = ['float', 'slide']
  const FLOAT_SINGLE = 760 // 浮動面板比這個窄時，目錄與功能輪流出現（px）
  Markloupe.SIDE_MIN = 264
  Markloupe.SIDE_MAX = 600

  Markloupe.Panel = class {
    constructor(app) {
      this.app = app
      this.mode = '' // 目前的擺法，關閉時為空字串
      this.tabs = [] // 目前的介面用到的分頁
      this.hits = []
      this.hitAt = 0
      this.toc = new Markloupe.Toc(app)
      // 「檔案」與「最近」只有本機文件才有：網路上的資料夾無法列出內容；
      // 面板畫在頁面的 DOM 裡，網頁上同源的視窗讀得到，最近的清單（其他文件的網址與標題）不能放在網頁上
      if (location.protocol === 'file:') {
        this.files = new Markloupe.FileTree(() => this.refreshHits())
        this.recent = new Markloupe.RecentList(() => this.refreshHits())
      }

      this.ask = h('input', {
        class: 'ml-ask-input',
        type: 'text',
        placeholder: t('searchHint'),
        attrs: { role: 'combobox', 'aria-label': t('searchAll'), 'aria-expanded': 'false', 'aria-controls': 'ml-hits', 'aria-autocomplete': 'list', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'go' },
        on: { input: () => this.search(), focus: () => this.loadLists(), keydown: e => this.onAskKey(e) },
      })
      this.clearBtn = Markloupe.iconButton('close', t('clear'), () => this.clear(true), 'ml-ask-clear ml-gone')
      this.pinBtn = Markloupe.iconButton('dock', keyTitle('pinSide'), () => app.ui.toggle(), 'ml-pin')
      this.shutBtn = Markloupe.iconButton('close', t('close'), () => this.onShut(), 'ml-shut')
      this.title = h('h2', { class: 'ml-panel-title', hidden: true })
      this.tabsBox = h('div', { class: 'ml-side-tabs' })
      this.go = h('div', { class: 'ml-go' }, [this.title, this.tabsBox, this.toc.el, this.files?.el, this.recent?.el])
      this.pageBox = h('div', { class: 'ml-page' })
      this.hitBox = h('div', { class: 'ml-hits', id: 'ml-hits', hidden: true, attrs: { role: 'listbox', 'aria-label': t('searchAll') } })
      this.stats = h('span', { class: 'ml-toc-stats' })
      this.grip = h('div', {
        class: 'ml-grip',
        title: t('tocResizeTitle'),
        attrs: { role: 'separator', tabindex: '0', 'aria-orientation': 'vertical', 'aria-label': t('tocResizeTitle'), 'aria-valuemin': Markloupe.SIDE_MIN, 'aria-valuemax': Markloupe.SIDE_MAX },
      })
      this.el = h('aside', { class: 'ml-panel', id: 'ml-panel', hidden: true, attrs: { 'aria-label': t('tocLabel') } }, [
        h('div', { class: 'ml-panel-top' }, [h('label', { class: 'ml-ask' }, [icon('search'), this.ask, this.clearBtn, h('i', { class: 'ml-bar' })]), this.pinBtn, this.shutBtn]),
        h('div', { class: 'ml-panel-body' }, [this.go, this.pageBox, this.hitBox]),
        h('div', { class: 'ml-foot' }, [this.stats, h('span', { class: 'ml-foot-act' }, [app.parts.changesButton(), app.parts.topButton()])]),
        this.grip,
      ])
      this.shade = h('div', { class: 'ml-shade', hidden: true, on: { click: () => this.close() } })

      for (const box of [this.toc.el, this.files?.el, this.recent?.el]) if (box) Markloupe.glide(box, '.ml-row')
      this.bindHits()
      this.bindGrip()
      this.el.addEventListener('keydown', e => {
        if (e.key !== 'Escape' || this.docked) return
        e.preventDefault()
        this.close()
      })
      // 浮在中間時按旁邊就收起；點選單、提示與遮罩不算
      addEventListener('pointerdown', e => {
        if (this.mode === 'float' && !this.el.contains(e.target) && !e.target.closest?.('.ml-menu, .ml-messages, .ml-shade')) this.close(false)
      })
      addEventListener('resize', () => {
        if (this.mode && this.single !== this.wasSingle) this.draw()
      })
    }

    /** 停在畫面旁邊，內文讓開：選了項目也不收起 */
    get docked() {
      return this.mode === 'side' || this.mode === 'drawer'
    }

    get modal() {
      return MODAL.includes(this.mode)
    }

    /** 只有一欄：目錄與功能輪流出現 */
    get single() {
      return this.mode !== 'float' || innerWidth <= FLOAT_SINGLE
    }

    get tab() {
      return this.app.view.sideTab
    }

    titleOf(tab) {
      return t(TITLES[tab])
    }

    setStats({ chars, minutes }) {
      const text = t('tocStats', chars.toLocaleString(), minutes)
      const at = text.indexOf('·')
      this.stats.replaceChildren(h('span', { text: text.slice(0, at) }), h('span', { text: text.slice(at) }))
    }

    /* ---------- 開、關、擺法 ---------- */
    /**
     * @param {'side'|'drawer'|'float'|'slide'|'sheet'} mode
     * @param {{tabs: string[], back: () => HTMLElement|null, shut?: () => void}} opts
     *   tabs：用到的分頁；back：關閉後焦點回到哪裡；shut：按面板的關閉鈕時的動作，省略時只關閉面板
     */
    show(mode, { tabs, back, shut }) {
      this.el.classList.remove('ml-out')
      this.mode = mode
      this.tabs = tabs.filter(k => (k !== 'files' && k !== 'recent') || this.files)
      this.back = back
      this.shut = shut
      root.dataset.mlPanel = mode
      this.el.hidden = false
      this.shade.hidden = !(mode === 'slide' || (mode === 'float' && this.app.isNarrow()))
      if (this.modal) {
        this.el.setAttribute('role', 'dialog')
        this.el.setAttribute('aria-modal', 'true')
      } else {
        for (const a of ['role', 'aria-modal']) this.el.removeAttribute(a)
      }
      const left = mode === 'side' || mode === 'slide'
      const label = left ? keyTitle('toolTocTitle') : t('close')
      this.shutBtn.replaceChildren(icon(left ? 'dock' : 'close'))
      this.shutBtn.title = label
      this.shutBtn.setAttribute('aria-label', left ? t('toggleSidebar') : label)
      this.clear()
      this.draw()
      Markloupe.placeToast()
    }

    onShut() {
      if (this.shut) this.shut()
      else this.close()
    }

    /** @param {boolean} [focus] 焦點還給打開面板的按鈕 */
    close(focus = true) {
      if (!this.mode) return
      const animate = this.mode === 'float' && !matchMedia('(prefers-reduced-motion: reduce)').matches
      const inside = this.el.contains(document.activeElement)
      this.mode = ''
      this.shade.hidden = true
      root.dataset.mlPanel = ''
      this.clear()
      if (animate) {
        this.el.classList.add('ml-out')
        clearTimeout(this.outTimer)
        this.outTimer = setTimeout(() => this.mode || this.hide(), 130)
      } else this.hide()
      this.app.ui.panelClosed() // 打開面板的按鈕可能要先恢復顯示，才能取得焦點
      if (focus && inside) this.back?.()?.focus({ preventScroll: true })
      Markloupe.placeToast()
    }

    hide() {
      this.el.hidden = true
      this.el.classList.remove('ml-out')
    }

    /** 換介面或跨過窄視窗的寬度：立刻收起，不播動畫、不移動焦點 */
    reset() {
      this.mode = ''
      this.shade.hidden = true
      root.dataset.mlPanel = ''
      this.hide()
    }

    /* ---------- 內容 ---------- */
    setTab(tab) {
      this.clear()
      this.app.setView({ sideTab: tab })
      this.draw()
      this.app.ui.tabChanged()
    }

    draw() {
      if (!this.mode) return
      this.wasSingle = this.single
      const two = !this.single
      let { tab } = this
      if (!this.tabs.includes(tab)) tab = !PAGES[tab] ? 'toc' : this.tabs.includes('do') ? 'do' : this.tabs.includes('look') ? 'look' : 'toc'
      if (two && PAGES[tab]) tab = 'toc'
      if (tab !== this.tab) this.app.setView({ sideTab: tab })
      const paging = !two && !!PAGES[tab]
      this.el.classList.toggle('ml-single', !two)
      this.el.classList.toggle('ml-paging', paging)

      // 側邊標籤的分頁在面板外面，面板裡只寫標題
      const outside = this.mode === 'drawer' || this.mode === 'sheet'
      this.title.hidden = !outside
      this.title.textContent = this.titleOf(tab)
      const shown = outside ? [] : this.tabs.filter(k => !(two && PAGES[k]))
      const key = shown.join()
      if (key !== this.segKey) {
        this.segKey = key
        this.seg = shown.length > 1 ? Markloupe.segment(shown.map(k => [k, this.titleOf(k)]), { value: tab, pick: k => this.setTab(k), label: t('tocLabel'), tabs: true }) : null
        this.tabsBox.replaceChildren(...(this.seg ? [this.seg.el] : []))
      } else this.seg?.set(tab)

      for (const k of LISTS) if (this[k]) this[k].el.hidden = paging || k !== tab
      if (tab === 'files' && !this.files.started) this.listReady = this.files.init()
      if (tab === 'recent' && !this.recent.started) this.listReady = this.recent.load()
      const page = paging ? PAGES[tab] : two ? 'allPage' : ''
      if (page !== this.pageKey || this.pageDocked !== this.docked) {
        this.pageKey = page
        this.pageDocked = this.docked
        // 停在旁邊的面板按了動作不收起
        this.pageNow = page ? this.app.parts[page](this.docked || this.mode === 'sheet' ? undefined : () => this.close(false)) : null
        this.pageBox.replaceChildren(...(this.pageNow?.els ?? []))
        this.pageBox.scrollTop = 0
      } else this.pageNow?.sync()
      this.toc.revealActive()
    }

    /** 動作、外觀或目前章節變了 */
    sync() {
      if (this.mode) this.pageNow?.sync()
    }

    /** 目前分頁的標籤：在面板上方，或在側邊的那一排 */
    currentTab() {
      return this.tabsBox.querySelector('[tabindex="0"]') ?? document.querySelector('.ml-rail-tab.on')
    }

    /** 焦點移到目前章節；不在目錄分頁時移到目前的分頁標籤或第一個按鈕 */
    focusCurrent() {
      const active = this.tab === 'toc' ? this.toc.activeLink : null
      const target = active || this.currentTab() || this.pageBox.querySelector('button') || this.ask
      target.focus({ preventScroll: true })
    }

    /** 焦點移到「版面」裡目前的介面 */
    focusLook() {
      this.pageBox.querySelector('.ml-pick[aria-checked=true]')?.focus({ preventScroll: true })
    }

    /* ---------- 搜尋 ---------- */
    focusAsk() {
      this.ask.focus({ preventScroll: true })
      this.ask.select()
    }

    clear(focus = false) {
      this.ask.value = ''
      this.search()
      if (focus) this.ask.focus()
    }

    /** 檔案與最近的清單第一次用到時才讀取 */
    loadLists() {
      if (this.files && !this.files.started) this.files.init()
      if (this.recent && !this.recent.started) this.recent.load()
    }

    /**
     * 內文、檔案清單或最近的文件變了：重新搜尋，選取停在同一項
     * @param {Map<Element, Element>} [pairs] 內文重新渲染時，更新前後元素的對應
     */
    refreshHits(pairs) {
      if (!this.ask.value.trim()) return
      const { hits, hitAt } = this
      const picked = hits[hitAt]
      const top = this.hitBox.scrollTop
      this.search()
      // 清單載入後可能有更符合的排到前面：還沒用方向鍵選過就停在第一項
      if (!hits.length || (!pairs && !hitAt)) return
      if (!picked) return this.unpick()
      const el = picked.el && pairs ? pairs.get(picked.el) : picked.el
      const alike = x => !!x.el && x.icon === picked.icon
      let at = this.hits.findIndex(x => (picked.el ? alike(x) && x.el === el : x.label === picked.label && x.href === picked.href))
      if (at < 0 && picked.el) {
        // 選到的章節或表格刪掉了：改選同一類裡相鄰的，不能落到按 Enter 就執行的功能上
        const near = this.hits.flatMap((x, i) => (alike(x) ? [i] : []))
        at = near[Math.min(hits.slice(0, hitAt).filter(alike).length, near.length - 1)] ?? -1
      }
      if (at < 0) return this.unpick()
      this.pickHit(at, false)
      this.hitBox.scrollTop = top
    }

    search() {
      const typed = this.ask.value.trim()
      const q = typed.toLowerCase()
      if (!q && !this.hits.length && this.hitBox.hidden) return
      this.el.classList.toggle('ml-finding', !!q)
      this.hitBox.hidden = !q
      this.clearBtn.classList.toggle('ml-gone', !this.ask.value)
      this.ask.setAttribute('aria-expanded', String(!!q))
      this.hits = []
      if (!q) return this.ask.removeAttribute('aria-activedescendant')
      const kids = this.app.parts.find(q).flatMap(([name, list]) => [
        h('div', { class: 'ml-group', text: name, attrs: { role: 'presentation' } }),
        ...list.map(x => {
          const i = this.hits.push(x) - 1
          return h('div', { class: 'ml-row', id: `ml-hit-${i}`, attrs: { role: 'option', 'data-k': i, 'aria-selected': 'false' } }, [
            icon(x.icon),
            h('span', { class: 'ml-row-name' }, [...Markloupe.highlight(x.label, q), x.sub ? h('small', { text: x.sub }) : null]),
            x.on ? icon('check') : null,
            x.key ? h('kbd', { class: 'ml-key', text: x.key }) : null,
          ])
        }),
      ])
      this.hitBox.replaceChildren(...(kids.length ? kids : [h('div', { class: 'ml-none', text: t('searchNone', typed) })]))
      this.pickHit(0)
    }

    /** 沒有選取任何結果：按 Enter 不動作，方向鍵從頭或從尾選起 */
    unpick() {
      this.hitAt = -1
      this.ask.removeAttribute('aria-activedescendant')
      this.hitBox.querySelector('[aria-selected=true]')?.setAttribute('aria-selected', 'false')
    }

    pickHit(n, scroll = true) {
      if (!this.hits.length) return this.ask.removeAttribute('aria-activedescendant')
      this.hitAt = (n + this.hits.length) % this.hits.length
      const rows = this.hitBox.querySelectorAll('[role=option]')
      rows.forEach((row, i) => row.setAttribute('aria-selected', String(i === this.hitAt)))
      this.ask.setAttribute('aria-activedescendant', `ml-hit-${this.hitAt}`)
      if (!scroll) return
      const row = rows[this.hitAt]
      const box = this.hitBox
      if (!this.hitAt) box.scrollTop = 0
      else if (row.offsetTop < box.scrollTop) box.scrollTop = row.offsetTop - 34
      else if (row.offsetTop + row.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = row.offsetTop + row.offsetHeight - box.clientHeight + 12
    }

    runHit(hit, newTab = false) {
      if (!hit) return
      this.clear()
      // 離開輸入框，單鍵快捷鍵才能接著用
      if (this.docked) this.ask.blur()
      else this.close(false)
      if (!hit.href) return hit.run()
      if (hit.on) return
      h('a', { href: hit.href, ...(newTab ? { target: '_blank', rel: 'noopener' } : {}) }).click()
    }

    onAskKey(e) {
      if (e.isComposing) return
      const down = e.key === 'ArrowDown'
      if (e.key === 'Escape') {
        if (this.ask.value) this.clear()
        else if (this.docked) this.ask.blur()
        else return // 交給面板關閉
        e.preventDefault()
        e.stopPropagation()
      } else if (this.hits.length && (down || e.key === 'ArrowUp')) {
        e.preventDefault()
        this.pickHit(down ? this.hitAt + 1 : Math.max(this.hitAt, 0) - 1)
      } else if (e.key === 'Enter') {
        e.preventDefault()
        this.runHit(this.hits[this.hitAt], e.ctrlKey || e.metaKey)
      } else if (down) {
        e.preventDefault()
        this.focusCurrent()
      }
    }

    bindHits() {
      const hitOf = e => this.hits[e.target.closest('[data-k]')?.dataset.k]
      this.hitBox.addEventListener('pointermove', e => {
        const k = e.target.closest('[data-k]')?.dataset.k
        if (k !== undefined && +k !== this.hitAt) this.pickHit(+k, false)
      })
      this.hitBox.addEventListener('mousedown', e => e.preventDefault()) // 焦點留在輸入框
      this.hitBox.addEventListener('click', e => this.runHit(hitOf(e), e.ctrlKey || e.metaKey))
      this.hitBox.addEventListener('auxclick', e => e.button === 1 && this.runHit(hitOf(e), true))
    }

    /* ---------- 寬度 ---------- */
    /** 停在左邊時往右拉變寬，停在右邊時往左拉變寬 */
    bindGrip() {
      const { grip } = this
      const sign = () => (this.mode === 'drawer' ? -1 : 1)
      const set = w => {
        const width = Math.round(Math.min(Markloupe.SIDE_MAX, Math.max(Markloupe.SIDE_MIN, w)))
        this.app.setView({ tocWidth: width })
      }
      // 同時記成新分頁的預設值（不影響已開的分頁）
      const save = () => Markloupe.alive() && Markloupe.saveSettings({ tocWidth: this.app.view.tocWidth }).catch(() => {})
      grip.addEventListener('pointerdown', e => {
        e.preventDefault()
        grip.setPointerCapture(e.pointerId)
        root.classList.add('ml-dragging')
        const from = this.el.offsetWidth
        const move = ev => set(from + (ev.clientX - e.clientX) * sign())
        grip.addEventListener('pointermove', move)
        // 拖拉被系統中斷（例如切換視窗）時一樣會送出，不會一直停在拖拉狀態
        grip.addEventListener(
          'lostpointercapture',
          () => {
            grip.removeEventListener('pointermove', move)
            root.classList.remove('ml-dragging')
            save()
          },
          { once: true },
        )
      })
      grip.addEventListener('dblclick', () => {
        set(Markloupe.DEFAULTS.tocWidth)
        save()
      })
      grip.addEventListener('keydown', e => {
        const d = { ArrowLeft: -16, ArrowRight: 16 }[e.key]
        if (!d) return
        e.preventDefault()
        set(this.el.offsetWidth + d * sign())
        save()
      })
    }
  }

  /** 標出搜尋字串（大小寫不分） */
  Markloupe.highlight = function (text, q) {
    if (!q) return [text]
    const out = []
    const lower = text.toLowerCase()
    let i = 0
    let j
    while ((j = lower.indexOf(q, i)) >= 0) {
      out.push(text.slice(i, j), h('mark', { text: text.slice(j, j + q.length) }))
      i = j + q.length
    }
    out.push(text.slice(i))
    return out
  }
})()
