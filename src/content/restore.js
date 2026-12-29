'use strict'
// 自動更新會重新渲染整份內文：找出更新前後是同一處的區塊，把使用者調整過的狀態接回去
var Markloupe = globalThis.Markloupe || (globalThis.Markloupe = {})

;(() => {
  const SELECTOR = { headings: 'h1, h2, h3, h4, h5, h6', details: 'details', codes: '.ml-code', tables: '.ml-table' }
  const HEAD_LINES = 3 // 辨認章節時，標題加上後面內容的非空白行數

  /**
   * 一個區塊用來比對的資料。line：原文行號，沒有時為 -1；all：整塊的原文，first、rest：第一行與其餘；
   * name：全文對不上時用來辨認的名稱，沒有時只看位置與原文
   */
  function describe(kind, el, lines) {
    const range = Markloupe.innerRange(el)
    const line = range?.[0] ?? -1
    let own = range ? lines.slice(...range) : [el.textContent]
    if (kind === 'headings') {
      own = [el.dataset.mlText]
      for (let i = line + 1; line >= 0 && i < lines.length && own.length < HEAD_LINES; i++) if (lines[i].trim()) own.push(lines[i])
    }
    own = own.map(s => s.trimEnd())
    const name = { headings: own[0], details: el.querySelector('summary')?.textContent, tables: own[0] }[kind]
    return { el, line, name, first: own[0], all: own.join('\n'), rest: own.slice(1).join('\n') }
  }

  /** @param {keyof SELECTOR} kind */
  Markloupe.blocksOf = (article, kind, lines) => Array.from(article.querySelectorAll(SELECTOR[kind]), el => describe(kind, el, lines))

  /**
   * 更新前的元素 → 更新後同一處的元素。依序以原文完全相同且只有一處、原文行號、名稱對應；已刪除的不在結果裡
   * @param {(line: number) => number} lineOf 見 Markloupe.lineMapper
   */
  Markloupe.pairBlocks = function (before, after, lineOf) {
    const pairs = new Map()
    const left = new Set(after)
    const take = (b, a) => {
      if (!a) return
      pairs.set(b.el, a.el)
      left.delete(a)
    }
    const group = (list, key) => {
      const out = new Map()
      for (const x of list) {
        if (!out.has(x[key])) out.set(x[key], [])
        out.get(x[key]).push(x)
      }
      return out
    }
    const [was, now] = [group(before, 'all'), group(after, 'all')]
    for (const [all, list] of was) if (list.length === 1 && now.get(all)?.length === 1) take(list[0], now.get(all)[0])

    const byLine = new Map(after.map(a => [a.line, a]))
    for (const b of before) {
      if (pairs.has(b.el) || b.line < 0) continue
      const a = byLine.get(lineOf(b.line))
      // 第一行改寫過而其餘也不同，是換成了別的內容
      if (a && a.line >= 0 && left.has(a) && (a.first === b.first || a.rest === b.rest)) take(b, a)
    }

    const named = group(left, 'name')
    for (const b of before) if (!pairs.has(b.el) && b.name !== undefined) take(b, named.get(b.name)?.find(a => left.has(a)))
    return pairs
  }

  /** 可以捲動的區塊裡，實際捲動的元素 */
  const scrollerOf = el => el.querySelector('.ml-table-scroll') ?? el.querySelector('pre')

  /** 更新前捲動過的程式碼與表格；回傳在更新後還原的函式，傳入更新前後元素的對應 */
  Markloupe.keepScrolls = function (blocks) {
    const moved = blocks.map(({ el }) => [el, scrollerOf(el)]).map(([el, s]) => [el, s?.scrollLeft, s?.scrollTop]).filter(([, x, y]) => x || y)
    return pairs => {
      for (const [el, x, y] of moved) if (pairs.has(el)) scrollerOf(pairs.get(el)).scrollTo({ left: x, top: y, behavior: 'instant' })
    }
  }
})()
