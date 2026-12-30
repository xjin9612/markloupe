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
   * name：全文對不上時用來辨認的名稱，沒有時只看位置與原文。end：章節結尾的行號
   */
  function describe(kind, el, lines, end = lines.length) {
    const range = Markloupe.innerRange(el)
    const line = range?.[0] ?? -1
    let own = range ? lines.slice(...range) : [el.textContent]
    if (kind === 'headings') {
      own = [el.dataset.mlText]
      for (let i = line + 1; line >= 0 && i < end && own.length < HEAD_LINES; i++) if (lines[i].trim()) own.push(lines[i])
    }
    own = own.map(s => s.trimEnd())
    const name = { headings: own[0], details: el.querySelector('summary')?.textContent, tables: own[0] }[kind]
    return { el, line, name, first: own[0], all: own.join('\n'), rest: own.slice(1).join('\n') }
  }

  /** 第一行以外的行；只有符號的行不算 */
  const wordLines = x => x.rest.split('\n').filter(s => WORD.test(s))

  /** 第一行以外，相同的行數加上開頭詞相同的行數（改寫一行時開頭通常還在）；沒有相同的行時為 0 */
  function likeness(a, b) {
    const count = (xs, ys) => {
      const has = new Set(ys)
      return xs.filter(x => has.has(x)).length
    }
    const [as, bs] = [a, b].map(wordLines)
    const same = count(as, bs)
    const head = s => WORD.exec(s)[0]
    return same && same + count(as.map(head), bs.map(head))
  }

  /** @param {keyof SELECTOR} kind */
  Markloupe.blocksOf = function (article, kind, lines) {
    const found = []
    const path = [] // 目前位置的各層標題
    const ends = new Map()
    for (const el of article.querySelectorAll(`${SELECTOR.headings}, ${SELECTOR[kind]}`)) {
      const { mlLevel: level, mlText: text } = el.dataset
      while (level && path.at(-1)?.level >= level) ends.set(path.pop().el, Markloupe.innerRange(el)?.[0])
      if (el.matches(SELECTOR[kind])) found.push({ el, section: path.map(h => h.text).join('\n') })
      if (level) path.push({ el, level, text })
    }
    return found.map(({ el, section }) => ({ ...describe(kind, el, lines, ends.get(el)), section }))
  }

  function group(list, keyOf) {
    const out = new Map()
    for (const x of list) {
      const key = keyOf(x)
      if (!out.has(key)) out.set(key, [])
      out.get(key).push(x)
    }
    return out
  }

  const sameSection = (a, b) => a.section === b.section
  /** 同一章節裡第一行相同的區塊，這個值相同 */
  const placeOf = x => `${x.section}\n\n${x.first}`

  /** 區塊 → 在 placeOf 相同的區塊裡是第幾個、共幾個 */
  function seatsOf(list) {
    const out = new Map()
    for (const same of group(list, placeOf).values()) same.forEach((x, i) => out.set(x, `${i}/${same.length}`))
    return out
  }

  const closest = (x, y) => y.alike - x.alike || y.line - x.line

  /** 能繞回原本章節的配對：從搬去的章節，沿著其他配對回得到搬出的章節 */
  function cyclesOf(moves) {
    const next = group(moves, m => m.b.section)
    return new Set(
      moves.filter(m => {
        const reached = new Set([m.a.section])
        for (const at of reached) for (const n of next.get(at) ?? []) reached.add(n.a.section)
        return reached.has(m.b.section)
      }),
    )
  }

  /**
   * 搬到別的章節的配對：比原本章節裡的都像，而且原本章節裡的也都是從別的章節搬來的。
   * 章節之間形成循環時，原本章節裡的要是改過的同一塊才影響判定：相似度過半，而且沒有別的區塊和它一樣像
   */
  function movesOf(scored) {
    const stay = scored.filter(s => s.near)
    const best = new Map()
    for (const { b, alike } of stay) best.set(b, Math.max(alike, best.get(b) ?? 0))
    // likeness 的上限是行數的兩倍
    const isEdited = ({ a, b, alike }) => alike > Math.max(wordLines(a).length, wordLines(b).length) && !scored.some(o => o.a === a && o.b !== b && o.alike >= alike)
    let moves = []
    const used = new Set()
    for (const s of scored.filter(s => !s.near && s.alike > (best.get(s.b) ?? 0)).sort(closest)) {
      if (used.has(s.a) || used.has(s.b)) continue
      moves.push(s)
      used.add(s.a).add(s.b)
    }
    for (;;) {
      const from = new Set(moves.map(m => m.b))
      const to = new Set(moves.map(m => m.a))
      const cycles = cyclesOf(moves)
      const kept = moves.filter(m => {
        const cyclic = cycles.has(m)
        const held = stay.some(s => s.b === m.b && !to.has(s.a) && (!cyclic || isEdited(s)))
        const taken = m.alike < Infinity && stay.some(s => s.a === m.a && !from.has(s.b) && !(cyclic && s.alike < m.alike))
        return !held && !taken
      })
      if (kept.length === moves.length) return moves
      moves = kept
    }
  }

  /**
   * 更新前的元素 → 更新後同一處的元素；已刪除的不在結果裡。
   * 依序比對：同一章節裡原文相同的、同一章節裡只改了第一行的、第一行相同之中最接近的（先找章節之間互換的，再依章節、內容、行號比較）、
   * 別的章節裡原文相同的、同一行、名稱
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
    /** keyOf 的值相同，而且更新前後都只有一處 */
    const takeUnique = (keyOf, accept) => {
      const [was, now] = [before.filter(b => !pairs.has(b.el)), left].map(list => group(list, keyOf))
      for (const [key, [b, ...more]] of was) {
        const same = now.get(key) ?? []
        if (!more.length && same.length === 1 && accept(same[0], b)) take(b, same[0])
      }
    }
    takeUnique(x => x.all, sameSection)

    const byLine = new Map(after.map(a => [a.line, a]))
    const takeSameLine = accept => {
      for (const b of before) {
        if (pairs.has(b.el) || b.line < 0) continue
        const a = byLine.get(lineOf(b.line))
        if (a && a.line >= 0 && left.has(a) && accept(a, b)) take(b, a)
      }
    }
    takeSameLine((a, b) => a.all === b.all && sameSection(a, b))

    const places = group(left, placeOf)
    takeUnique(x => `${x.section}\n\n${x.rest}`, (a, b) => WORD.test(b.rest) && !places.has(placeOf(b)))

    const [seatWas, seatNow] = [seatsOf(before), seatsOf(after)]
    const rivals = group(left, x => x.first)
    for (const [first, list] of group(before.filter(b => !pairs.has(b.el)), x => x.first)) {
      const others = rivals.get(first) ?? []
      if (list.length * others.length > MAX_COMPARES) continue
      const score = (a, b) => ({ a, b, near: sameSection(a, b), alike: a.all === b.all ? Infinity : likeness(a, b), line: b.line >= 0 && a.line === lineOf(b.line) })
      const scored = list.flatMap(b => others.map(a => score(a, b))).filter(({ a, b, near, alike }) => alike || (near && (b.name !== undefined || seatWas.get(b) === seatNow.get(a))))
      for (const { a, b } of movesOf(scored)) take(b, a)
      scored.sort((x, y) => y.near - x.near || closest(x, y))
      for (const { a, b } of scored) if (left.has(a) && !pairs.has(b.el)) take(b, a)
    }

    takeUnique(x => x.all, () => true)

    // 第一行改寫過而其餘也不同，是換成了別的內容
    takeSameLine((a, b) => a.first === b.first || a.rest === b.rest)

    const named = group(left, x => x.name)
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
