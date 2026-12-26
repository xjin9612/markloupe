'use strict'
// 畫面位置與原文行號互相換算：閱讀畫面（article）與原始文字畫面（rawView，每行一個元素）。top 一律是內容可見範圍的頂端（px）
var Markloupe = globalThis.Markloupe || (globalThis.Markloupe = {})

;(() => {
  /**
   * 閱讀位置：畫面頂端對應的原文行號 line（0 起算，小數為該行之內的比例），以及頂端到那一處的距離 gap（px）
   * 取蓋住頂端的最內層區塊，依頂端在區塊內的比例推算；頂端落在沒有行號的區塊或空隙時，取下一個區塊的開頭，gap 為到它的距離
   * @returns {{line: number, gap: number} | number} 在頁首，或頂端之後沒有帶行號的區塊時，為捲動的像素值
   */
  Markloupe.readingPosition = function (article, top) {
    if (scrollY <= 0) return 0
    let hit = null
    for (const el of article.querySelectorAll('[data-ml-line][data-ml-end]')) {
      const r = el.getBoundingClientRect()
      // 摺疊中的元素看不到，但仍有外框
      if (!r.height || r.bottom <= top || el.closest('[data-ml-fold]')) continue
      if (r.top > top) {
        hit ??= { el, r }
        break
      }
      hit = { el, r }
    }
    if (!hit) return scrollY
    const start = +hit.el.dataset.mlLine
    if (hit.r.top > top) return { line: start, gap: hit.r.top - top }
    return { line: start + ((top - hit.r.top) / hit.r.height) * (+hit.el.dataset.mlEnd - start), gap: 0 }
  }

  /**
   * 涵蓋這一行、符合 usable 的最內層區塊；沒有時為之後的第一個區塊
   * 腳註畫在文末，行號不照畫面順序，不能遇到較大的行號就停
   */
  Markloupe.blockAt = function (article, line, usable = () => true) {
    let hit = null
    let next = null
    for (const el of article.querySelectorAll('[data-ml-line][data-ml-end]')) {
      if (+el.dataset.mlLine > line) {
        if (!hit && !next && usable(el)) next = el
      } else if (+el.dataset.mlEnd > line && usable(el)) hit = el
    }
    return hit || next
  }

  /** 捲到 readingPosition 的位置，不展開摺疊的章節；那一處看不到時取之後第一個看得到的區塊 */
  Markloupe.scrollToPosition = function (article, pos, top) {
    if (typeof pos === 'number') return scrollTo(0, pos)
    const { line, gap } = pos
    const hit = Markloupe.blockAt(article, line, el => !el.closest('[data-ml-fold]') && el.getClientRects().length)
    if (!hit) return scrollTo(0, document.documentElement.scrollHeight)
    const start = +hit.dataset.mlLine
    const frac = Math.max(0, (line - start) / (+hit.dataset.mlEnd - start))
    const r = hit.getBoundingClientRect()
    scrollTo(0, scrollY + r.top + frac * r.height - gap - top)
  }

  /** 原始文字畫面頂端的行號，0 起算：第一個有一半以上露出的行 */
  Markloupe.rawTopLine = function (rawView, top) {
    const rows = rawView.children
    if (!rows.length) return null
    let lo = 0
    let hi = rows.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      const r = rows[mid].getBoundingClientRect()
      if (r.top + r.height / 2 <= top) lo = mid + 1
      else hi = mid
    }
    return lo
  }

  Markloupe.scrollToRawLine = function (rawView, line, top, gap = 0) {
    const row = rawView.children[line]
    if (row) scrollTo(0, scrollY + row.getBoundingClientRect().top - top - gap)
  }

  /** 原始文字畫面的位置：頂端的行號，與頂端到那一行上緣的距離（可為負值）；在頁首時為 0 */
  Markloupe.rawPosition = function (rawView, top) {
    const line = scrollY > 0 ? Markloupe.rawTopLine(rawView, top) : null
    return line == null ? 0 : { line, gap: rawView.children[line].getBoundingClientRect().top - top }
  }

  Markloupe.scrollToRawPosition = function (rawView, pos, top) {
    if (typeof pos === 'number') scrollTo(0, pos)
    else Markloupe.scrollToRawLine(rawView, Math.min(Math.floor(pos.line), rawView.children.length - 1), top, pos.gap)
  }

  /** 原始文字畫面中選取的範圍 → 原文行號 [start, end)（0 起算） */
  Markloupe.rawSelectionRange = function (rawView, range) {
    const lineOf = node => (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement)?.closest('.ml-src-line')
    const { startContainer: sc, startOffset: so, endContainer: ec, endOffset: eo } = range
    const a = sc === rawView ? rawView.children[so] : lineOf(sc)
    let b = ec === rawView ? rawView.children[eo - 1] : lineOf(ec)
    // 選到下一行的開頭時，那一行不算
    if (b && b !== a && ec !== rawView && eo === 0) b = b.previousElementSibling
    if (!a || !b) return null
    return [+a.dataset.n - 1, +b.dataset.n]
  }
})()
