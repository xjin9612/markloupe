'use strict'
// 目錄：標題清單、目前章節高亮、摺疊標記、任務完成數；放在面板裡（panel.js）
var Markloupe = globalThis.Markloupe || (globalThis.Markloupe = {})

;(() => {
  const { h, t } = Markloupe
  const LINE = 50 // 標題頂端在內容可見範圍上緣下方這個距離內，就算進入這一節（px）

  Markloupe.Toc = class {
    constructor(app) {
      this.app = app
      this.items = [] // { heading, li, level, text }
      this.activeIndex = -1
      this.target = null // 從目錄或網址 #… 跳到的標題，見 update()
      this.hovering = false
      this.holding = false // 自動更新途中，見 keep()
      this.list = h('ul', { class: 'ml-toc-list' })
      this.el = h('nav', { class: 'ml-toc-nav ml-list' }, [this.list])
      this.el.addEventListener('mouseenter', () => (this.hovering = true))
      this.el.addEventListener('mouseleave', () => (this.hovering = false))
      this.list.addEventListener('click', e => {
        const a = e.target.closest('a')
        const it = a && this.items.find(x => x.li.contains(a))
        if (!a || e.ctrlKey || e.metaKey || e.shiftKey) return // 開新分頁或新視窗由瀏覽器處理
        e.preventDefault()
        if (!it) return
        if (!app.panel.docked) app.panel.close(false)
        this.go(it)
      })
      this.bindTargetRelease()
    }

    build(headings, depth) {
      this.depth = depth
      this.list.textContent = ''
      const minLevel = headings.reduce((m, el) => Math.min(m, +el.dataset.mlLevel), 6)
      this.items = headings.map(heading => {
        const level = +heading.dataset.mlLevel
        const text = heading.dataset.mlText
        const a = h('a', { class: 'ml-row', href: `#${encodeURIComponent(heading.id)}`, text, title: text })
        const li = h('li', { class: `ml-toc-l${level - minLevel + 1}`, hidden: level > depth }, [a])
        this.list.append(li)
        return { heading, li, level, text: text.toLowerCase() }
      })
      this.activeIndex = -1
      this.syncFold()
      this.syncTasks()
      // 延到下一個畫面再量位置，避免在建立目錄時強制整頁排版
      requestAnimationFrame(() => this.update())
    }

    /** 第 i 項的上一層標題 */
    parentOf(i) {
      const { level } = this.items[i]
      while (--i >= 0) if (this.items[i].level < level) return this.items[i]
      return null
    }

    /** 摺疊標記：被摺疊的標題前加小箭頭（CSS），被收在摺疊段落裡的標題變淡 */
    syncFold() {
      for (const it of this.items) {
        it.li.classList.toggle('ml-toc-folded', it.heading.classList.contains('ml-folded'))
        it.li.classList.toggle('ml-toc-inside-fold', !!it.heading.dataset.mlFold)
      }
      // 未被摺疊隱藏的標題，供 update() 二分搜尋
      this.visible = this.items.filter(it => !it.heading.dataset.mlFold)
      this.withLine = this.items.filter(it => it.heading.dataset.mlLine != null)
    }

    /**
     * 每一節（含子章節）的任務完成數，顯示在目錄項目右側；沒有任務的章節不顯示
     * 依文件順序掃一次標題與勾選框：勾選框算進目前所有層級還沒結束的標題
     */
    syncTasks() {
      const count = new Map(this.items.map(it => [it.heading, { done: 0, total: 0 }]))
      const open = []
      for (const el of this.app.article.querySelectorAll('h1, h2, h3, h4, h5, h6, input.ml-task-box')) {
        if (el.tagName === 'INPUT') {
          for (const c of open) {
            c.total++
            if (el.checked) c.done++
          }
          continue
        }
        const c = count.get(el)
        if (!c) continue
        while (open.length && open.at(-1).level >= +el.dataset.mlLevel) open.pop()
        c.level = +el.dataset.mlLevel
        open.push(c)
      }
      for (const it of this.items) {
        const { done, total } = count.get(it.heading)
        it.tasks = total ? { done, total } : null
        let badge = it.li.querySelector('.ml-toc-tasks')
        it.li.classList.toggle('ml-toc-has-tasks', total > 0)
        if (!total) {
          badge?.remove()
          continue
        }
        if (!badge) it.li.append((badge = h('span', { class: 'ml-toc-tasks' })))
        badge.textContent = `${done}/${total}`
        badge.title = t('tocTasks', String(done), String(total))
        badge.classList.toggle('ml-toc-tasks-done', done === total)
      }
    }

    /** 跳到這一節；摺疊中的先展開。原始文字模式捲到標題所在的行 */
    go(it) {
      if (this.app.isRaw) {
        const line = it.heading.dataset.mlLine
        if (line != null) Markloupe.scrollToRawLine(this.app.rawView, +line, this.app.jumpTop())
      } else {
        Markloupe.revealElement(this.app.article, it.heading)
        // 點被摺疊的標題本身：順便展開它
        if (it.heading.classList.contains('ml-folded')) Markloupe.toggleFold(it.heading, false)
        it.heading.scrollIntoView({ block: 'start' })
      }
      history.replaceState(null, '', `#${encodeURIComponent(it.heading.id)}`)
      this.setTarget(it.heading)
    }

    /**
     * 記住剛跳到的標題（不是目錄中的標題時清除），之後使用者自己捲動、點擊或按鍵就放掉
     * 頁尾的短章節捲不到頂端，只靠位置判斷會一直標示前面的章節
     */
    setTarget(el) {
      this.target = this.items.some(it => it.heading === el) ? el : null
      this.update()
    }

    /**
     * 自動更新重建清單前呼叫；目前章節沒變時，清單維持使用者捲到的地方。回傳更新後還原的函式
     * @returns {(pairs: Map<Element, Element>) => void} pairs：更新前後標題的對應
     */
    keep() {
      this.holding = true
      const { target } = this
      const active = this.items[this.activeIndex]?.heading
      const focused = this.items.find(it => it.li.contains(document.activeElement))?.heading
      const top = this.el.scrollTop
      return pairs => {
        this.setTarget(pairs.get(target))
        this.el.scrollTop = top
        this.holding = false
        const now = this.items[this.activeIndex]?.heading
        if (now !== pairs.get(active) && !this.hovering) this.revealActive()
        const link = focused && this.items.find(it => it.heading === pairs.get(focused))?.li.firstChild
        link?.focus({ preventScroll: true })
      }
    }

    /** 使用者自己操作捲動時放掉跳轉目標；在面板、工具列與選單上的操作不算 */
    bindTargetRelease() {
      const release = e => {
        const ui = e.target.closest?.('#ml-root, .ml-menu, .ml-messages')
        if (!ui || e.target.closest('.ml-main')) this.target = null
      }
      for (const type of ['wheel', 'touchstart', 'keydown', 'mousedown']) addEventListener(type, release, { passive: true, capture: true })
    }

    /** 標題在畫面上的位置；原始文字模式是它所在的行 */
    rectOf(heading) {
      if (this.app.partial && heading.closest('.ml-later')) return { top: Infinity, bottom: Infinity } // 還沒排版，見 showInParts
      return (this.app.isRaw ? this.app.rawView.children[+heading.dataset.mlLine] : heading)?.getBoundingClientRect() ?? { top: Infinity, bottom: Infinity }
    }

    /** list 中最後一個頂端在 y 以上的標題（二分搜尋：標題依文件順序排列、位置遞增，只量少數幾個標題） */
    lastAbove(list, y) {
      let lo = 0
      let hi = list.length - 1
      let found = -1
      while (lo <= hi) {
        const mid = (lo + hi) >> 1
        if (this.rectOf(list[mid].heading).top <= y) {
          found = mid
          lo = mid + 1
        } else {
          hi = mid - 1
        }
      }
      return found
    }

    /**
     * 捲動時高亮目前章節，依序：
     * 1. 剛跳到的標題仍在畫面內：標示它
     * 2. 已捲到底：標示畫面內最後一個標題（頁尾的短章節永遠到不了頂端）
     * 3. 其餘：最後一個頂端已越過內容上緣的標題
     */
    update() {
      const list = this.app.isRaw ? this.withLine : this.visible
      let found = -1
      const target = this.target ? list.findIndex(it => it.heading === this.target) : -1
      if (target >= 0) {
        const r = this.rectOf(this.target)
        if (r.bottom > 0 && r.top < innerHeight) found = target
      }
      if (found < 0) {
        const atBottom = scrollY > 0 && scrollY + innerHeight >= document.documentElement.scrollHeight - 2
        found = this.lastAbove(list, atBottom ? innerHeight : this.app.viewTop() + LINE)
      }
      const idx = found < 0 ? -1 : this.items.indexOf(list[found])
      if (idx === this.activeIndex) return
      const old = this.items[this.activeIndex]
      old?.li.classList.remove('active')
      old?.li.firstChild.removeAttribute('aria-current')
      this.activeIndex = idx
      const cur = this.items[idx]
      cur?.li.classList.add('active')
      cur?.li.firstChild.setAttribute('aria-current', 'location')
      // 滑鼠在目錄上時不要自動捲動目錄，避免干擾操作
      if (!this.hovering && !this.holding) this.revealActive()
      this.app.ui?.sync('section')
    }

    get activeLink() {
      const cur = this.items[this.activeIndex]
      return cur && !cur.li.hidden ? cur.li.firstChild : null
    }

    /** 把目前章節捲進清單的可見範圍。不用 scrollIntoView()：Chrome 150 會連 Tab 的起點一起移到那裡 */
    revealActive() {
      const link = this.activeLink
      if (!link?.offsetParent) return
      const [box, r] = [this.el.getBoundingClientRect(), link.getBoundingClientRect()]
      if (r.top < box.top) this.el.scrollTop += r.top - box.top
      else if (r.bottom > box.bottom) this.el.scrollTop += r.bottom - box.bottom
    }
  }
})()
