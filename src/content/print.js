'use strict'
// 列印前在內文加上目錄、標出只印的那一節，印完還原；等待與對話框由 main.js 處理
var Markloupe = globalThis.Markloupe || (globalThis.Markloupe = {})

;(() => {
  const { h, t } = Markloupe

  /**
   * 列入列印目錄的標題；以唯一的最上層標題開頭時，那個標題（title）不列入
   * @param {Markloupe.Toc} toc 只用到標題清單 items 與層級上限 depth
   */
  Markloupe.printTocItems = function (article, toc) {
    const items = toc.items.filter(it => it.level <= toc.depth)
    const first = article.querySelector(':scope > :not(.ml-frontmatter)')
    const title = items[0]?.heading === first && items.filter(it => it.level === items[0].level).length === 1 ? first : null
    return { title, items: title ? items.slice(1) : items }
  }

  /** 列印用的目錄，層級與側邊欄相同，放在文件標題之後；回傳移除它的函式 */
  Markloupe.addPrintToc = function (article, toc) {
    const { title, items } = Markloupe.printTocItems(article, toc)
    const minLevel = items.reduce((m, it) => Math.min(m, it.level), 6)
    const nav = h('nav', { class: 'ml-print-toc', attrs: { 'aria-label': t('printTocTitle') } }, [
      h('p', { class: 'ml-print-toc-title', text: t('printTocTitle') }),
      h(
        'ul',
        {},
        items.map(it => h('li', { class: `ml-print-toc-l${it.level - minLevel + 1}` }, [h('a', { href: `#${encodeURIComponent(it.heading.id)}`, text: it.heading.dataset.mlText })])),
      ),
    ])
    if (title) title.after(nav)
    else article.prepend(nav)
    return () => nav.remove()
  }

  /**
   * 只印標題的那一節：標記要印的節點與通往標題的外層容器，其他內容由列印樣式隱藏；回傳還原的函式。
   * 文末的腳註只留這一節引用的
   */
  Markloupe.markPrintSection = function (article, heading) {
    const keep = Markloupe.sectionNodes(heading).filter(n => !n.matches('.footnotes-sep, .footnotes'))
    const path = []
    const addPath = node => {
      for (let e = node.parentElement; e && e !== article; e = e.parentElement) path.push(e)
    }
    addPath(heading)
    const notes = Markloupe.footnotesOf(article, keep)
    if (notes.length) {
      keep.push(...notes, ...article.querySelectorAll(':scope > .footnotes-sep'))
      addPath(notes[0])
    }
    // 沒印出來的項目不參與編號：寫明原本的編號
    for (const n of notes) n.value = [...n.parentElement.children].indexOf(n) + 1
    for (const n of keep) n.setAttribute('data-ml-print-keep', '')
    for (const n of path) n.setAttribute('data-ml-print-path', '')
    document.documentElement.classList.add('ml-print-section')
    return () => {
      for (const n of keep) n.removeAttribute('data-ml-print-keep')
      for (const n of path) n.removeAttribute('data-ml-print-path')
      for (const n of notes) n.removeAttribute('value')
      document.documentElement.classList.remove('ml-print-section')
    }
  }
})()
