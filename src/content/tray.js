'use strict'
// 內文旁的工具：標題旁的按鈕，以及程式碼、表格、圖表上方那一列。按鈕靜止時就有框與底色，出現、換字時不改變大小
var Markloupe = globalThis.Markloupe || (globalThis.Markloupe = {})

;(() => {
  const { h, t, icon } = Markloupe
  const AHEAD = 600 // 上下這個距離內還有沒放按鈕的就補（px）
  const FILL = 4000 // 每次補到這個距離，捲動時才不會一直插入元素（px）

  /**
   * 工具按鈕
   * @param {string} name 圖示
   * @param {string} label 文字；iconOnly 時只給螢幕閱讀器與滑過的提示
   * @param {() => void} fn
   * @param {{title?: string, cls?: string, iconOnly?: boolean, menu?: () => Array, others?: string[]}} [opts]
   *   menu：按下展開的選單項目，再按一次收起；others：文字可能換成的其他字，先留好寬度
   */
  Markloupe.toolButton = function (name, label, fn, { title = label, cls = '', iconOnly = false, menu, others = [] } = {}) {
    const text = iconOnly ? null : Markloupe.swapLabel(h('span', {}), label, others)
    const b = h('button', { class: cls, type: 'button', title, attrs: { ...(iconOnly ? { 'aria-label': label } : {}), ...(menu ? { 'aria-haspopup': 'menu', 'aria-expanded': 'false' } : {}) } }, [
      icon(name),
      text,
      menu && !iconOnly ? h('span', { class: 'ml-kit-caret' }, [icon('chevron-down')]) : null,
    ])
    b.addEventListener('click', () => {
      if (!menu) return fn()
      if (Markloupe.menuOpenFor(b)) Markloupe.closeMenu()
      else Markloupe.openMenu({ anchor: b, label: title, items: menu() })
    })
    return b
  }

  /** 換圖示與文字（或只有圖示的按鈕的名稱） */
  Markloupe.setToolButton = function (b, name, label, { title = label, others = [] } = {}) {
    b.querySelector('.ml-icon').replaceWith(icon(name))
    const text = b.querySelector(':scope > .ml-swap')
    if (text) Markloupe.swapLabel(text, label, others)
    else b.setAttribute('aria-label', label)
    b.title = title
  }

  Markloupe.kit = buttons => h('span', { class: 'ml-kit' }, buttons)
  /** 窄視窗的「更多」：放不下的按鈕收在這裡 */
  Markloupe.moreButton = items => Markloupe.toolButton('more', t('more'), null, { iconOnly: true, cls: 'ml-more', menu: items })

  /**
   * 按鈕快捲到時才放進去：一份文件可能有上千個區塊，一次全部放會拖慢開檔
   * 不用 IntersectionObserver：目標上萬個時，捲動的每一格都要全部算一次
   */
  Markloupe.LazyTools = class {
    constructor() {
      this.jobs = new Map() // 元素 → 放按鈕的函式
      this.order = []
    }

    reset() {
      this.jobs.clear()
      this.order = null
    }

    /** el 快捲到時執行一次 fill */
    add(el, fill) {
      this.jobs.set(el, fill)
      this.order = null
    }

    /** 立刻放好這一個（例如要從程式打開全螢幕） */
    fill(el) {
      const job = this.jobs.get(el)
      this.jobs.delete(el)
      job?.()
    }

    near() {
      if (!this.jobs.size) return
      this.order ??= [...this.jobs.keys()].sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
      const { order } = this
      const pick = reach => {
        let lo = 0
        let hi = order.length
        while (lo < hi) {
          const mid = (lo + hi) >> 1
          if (order[mid].getBoundingClientRect().bottom < -reach) lo = mid + 1
          else hi = mid
        }
        const out = []
        for (let i = lo; i < order.length && order[i].getBoundingClientRect().top < innerHeight + reach; i++) {
          if (order[i].closest('.ml-later')) break // 還沒顯示的大檔後段
          if (this.jobs.has(order[i])) out.push(order[i])
        }
        return out
      }
      if (pick(AHEAD).length) for (const el of pick(FILL)) this.fill(el)
    }
  }
  Markloupe.tools = new Markloupe.LazyTools()

  /**
   * 標題旁的按鈕：連結、複製這一節、更多；窄視窗只留「更多」
   * @param {{fold?: () => void, link: () => void, copy?: () => void, location?: () => void, print: () => void}} on
   *   fold：不能摺疊時省略；copy、location：原文中以 HTML 寫的標題沒有行號，切不出章節時省略
   */
  Markloupe.addHeadingTools = function (heading, on) {
    const folded = () => heading.classList.contains('ml-folded')
    const items = () => [
      ...(on.fold ? [{ label: t(folded() ? 'unfoldThis' : 'foldThis'), icon: folded() ? 'unfold-all' : 'fold-all', fn: on.fold }] : []),
      ...(on.copy ? [{ label: t('headingCopy'), icon: 'copy', fn: on.copy }] : []),
      { label: t('headingAnchor'), icon: 'link', fn: on.link },
      ...(on.location ? [{ label: t('selectCopyLocation'), icon: 'file', fn: on.location }] : []),
      { label: t('printThis'), icon: 'print', fn: on.print },
    ]
    const button = (name, label, fn, cls, menu) => Markloupe.toolButton(name, label, fn, { iconOnly: true, cls: `ml-x ${cls}`, menu })
    heading.append(
      h('span', { class: 'ml-heading-tools' }, [
        button('link', t('headingAnchor'), on.link, 'ml-anchor'),
        on.copy ? button('copy', t('headingCopy'), on.copy, 'ml-heading-copy') : null,
        button('more', t('more'), null, 'ml-heading-more', items),
      ]),
    )
  }
})()
