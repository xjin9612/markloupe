'use strict'
// 自動更新會重新渲染整份內文：找出更新前後是同一處的區塊，把使用者調整過的狀態接回去
var Markloupe = globalThis.Markloupe || (globalThis.Markloupe = {})

;(() => {
  const SELECTOR = { headings: 'h1, h2, h3, h4, h5, h6', details: 'details', codes: '.ml-code', tables: '.ml-table' }
  const WORD = /[\p{L}\p{N}]+/u
  const MAX_COMPARES = 2500 // 第一行相同的區塊太多時不逐一比較內容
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

  /** 第一行以外，相同的行數加上開頭詞相同的行數（改寫一行時開頭通常還在）；沒有相同的行時為 0。只有符號的行不算 */
  function likeness(a, b) {
    const count = (xs, ys) => {
      const has = new Set(ys)
      return xs.filter(x => has.has(x)).length
    }
    const [as, bs] = [a, b].map(x => x.rest.split('\n').filter(s => WORD.test(s)))
    const same = count(as, bs)
    const head = s => WORD.exec(s)[0]
    return same && same + count(as.map(head), bs.map(head))
  }

  /** @param {keyof SELECTOR} kind */
  Markloupe.blocksOf = function (article, kind, lines) {
    const out = []
    const path = [] // 目前位置的各層標題
    for (const el of article.querySelectorAll(`${SELECTOR.headings}, ${SELECTOR[kind]}`)) {
      const { mlLevel: level, mlText: text } = el.dataset
      while (level && path.at(-1)?.level >= level) path.pop()
      if (el.matches(SELECTOR[kind])) out.push({ ...describe(kind, el, lines), section: path.map(h => h.text).join('\n') })
      if (level) path.push({ level, text })
    }
    return out
  }

  /**
   * 更新前的元素 → 更新後同一處的元素；已刪除的不在結果裡。
   * 依序比對：同一章節裡原文相同的、第一行相同之中最接近的（章節、內容、行號依序比較）、別的章節裡原文相同的、同一行、名稱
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
    const sameSection = (a, b) => a.section === b.section
    /** 原文相同，而且更新前後都只有一處 */
    const takeUnique = accept => {
      const [was, now] = [before.filter(b => !pairs.has(b.el)), left].map(list => group(list, 'all'))
      for (const [all, [b, ...more]] of was) {
        const same = now.get(all) ?? []
        if (!more.length && same.length === 1 && accept(same[0], b)) take(b, same[0])
      }
    }
    takeUnique(sameSection)

    const byLine = new Map(after.map(a => [a.line, a]))
    const takeSameLine = accept => {
      for (const b of before) {
        if (pairs.has(b.el) || b.line < 0) continue
        const a = byLine.get(lineOf(b.line))
        if (a && a.line >= 0 && left.has(a) && accept(a, b)) take(b, a)
      }
    }
    takeSameLine((a, b) => a.all === b.all && sameSection(a, b))

    const rivals = group(left, 'first')
    for (const [first, list] of group(before.filter(b => !pairs.has(b.el)), 'first')) {
      const others = rivals.get(first) ?? []
      if (list.length * others.length > MAX_COMPARES) continue
      const close = (a, b) => [+sameSection(a, b), likeness(a, b), +(b.line >= 0 && a.line === lineOf(b.line))]
      const scored = list.flatMap(b => others.map(a => ({ a, b, score: close(a, b) }))).filter(({ b, score: [section, alike] }) => alike || (section && b.name !== undefined))
      scored.sort(({ score: x }, { score: y }) => y[0] - x[0] || y[1] - x[1] || y[2] - x[2])
      for (const { a, b } of scored) if (left.has(a) && !pairs.has(b.el)) take(b, a)
    }

    takeUnique(() => true)

    // 第一行改寫過而其餘也不同，是換成了別的內容
    takeSameLine((a, b) => a.first === b.first || a.rest === b.rest)

    const named = group(left, 'name')
    for (const b of before) if (!pairs.has(b.el) && b.name !== undefined) take(b, named.get(b.name)?.find(a => left.has(a)))
    return pairs
  }

  /** 可以捲動的區塊裡，實際捲動的元素 */
  const scrollerOf = el => el.querySelector('.ml-table-scroll') ?? el.querySelector('pre')

  /** 捲動過的程式碼與表格 → [x, y]。內文隱藏時（原始文字模式）量不到 */
  Markloupe.scrollsOf = function (article) {
    const all = Array.from(article.querySelectorAll('.ml-code, .ml-table'), el => [el, scrollerOf(el)])
    return new Map(all.filter(([, s]) => s && (s.scrollLeft || s.scrollTop)).map(([el, s]) => [el, [s.scrollLeft, s.scrollTop]]))
  }

  /** @param {Map<Element, [number, number]>} scrolls 見 scrollsOf */
  Markloupe.setScrolls = function (scrolls) {
    for (const [el, [left, top]] of scrolls) scrollerOf(el).scrollTo({ left, top, behavior: 'instant' })
  }
})()
