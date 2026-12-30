'use strict'
// 操作手感：光跟著游標、清單的底滑到指到的那一列、分段選擇。只改光影與底色，按鈕的大小與位置不變。閱讀頁與擴充功能頁面共用
var Markloupe = globalThis.Markloupe || (globalThis.Markloupe = {})

;(() => {
  const el = (tag, cls) => Object.assign(document.createElement(tag), { className: cls })

  /** .ml-lit 的光暈跟著游標：位置寫進 --lx、--ly，每個影格最多寫一次 */
  Markloupe.trackLight = function () {
    let last = null
    addEventListener(
      'pointermove',
      e => {
        if (e.pointerType === 'touch') return
        const first = !last
        last = e
        if (!first) return
        requestAnimationFrame(() => {
          const { target, clientX, clientY } = last
          last = null
          const lit = target.closest?.('.ml-lit')
          if (!lit) return
          const r = lit.getBoundingClientRect()
          lit.style.setProperty('--lx', `${clientX - r.left}px`)
          lit.style.setProperty('--ly', `${clientY - r.top}px`)
        })
      },
      { passive: true },
    )
  }

  /** box 裡只有一塊底，指到或以鍵盤移到哪一個 selector 就滑到哪裡；從沒有到有的那一次直接出現。box 要有定位 */
  Markloupe.glide = function (box, selector) {
    const hl = el('i', 'ml-glide')
    hl.setAttribute('aria-hidden', 'true')
    const put = target => {
      if (!target) return hl.classList.remove('on')
      if (!hl.isConnected) box.prepend(hl)
      const fresh = !hl.classList.contains('on')
      if (fresh) hl.style.transition = 'none'
      const [a, b] = [target.getBoundingClientRect(), box.getBoundingClientRect()]
      hl.style.width = `${a.width}px`
      hl.style.height = `${a.height}px`
      hl.style.transform = `translate(${a.left - b.left + box.scrollLeft - box.clientLeft}px, ${a.top - b.top + box.scrollTop - box.clientTop}px)`
      if (fresh) {
        hl.getBoundingClientRect() // 位置先生效，之後的移動才有過渡
        hl.style.transition = ''
      }
      hl.classList.add('on')
    }
    box.addEventListener('pointermove', e => {
      if (e.pointerType === 'touch') return
      const target = e.target.closest(selector)
      put(target?.disabled ? null : target)
    })
    box.addEventListener('pointerleave', () => put(null))
    box.addEventListener('focusin', e => {
      const target = e.target.closest(selector)
      if (target?.matches(':focus-visible')) put(target)
    })
    box.addEventListener('focusout', () => put(null))
  }

  /**
   * 執行 redraw 重畫 list 裡的項目；焦點原本在某一項裡時，重畫後回到同一項的同一種按鈕（data-act），沒有這種按鈕就回到第一個
   * 項目不在了就換到同一個位置的項目，清單空了就換到 empty；焦點在標題列的按鈕時，按鈕不在了也換到 empty
   * @param {(item: Element) => string} keyOf 項目重畫前後相同的識別
   */
  Markloupe.redrawKeepingFocus = function (list, { items, keyOf, empty, redraw }) {
    const all = () => [...list.querySelectorAll(items)]
    const active = document.activeElement
    const onList = list.contains(active)
    const from = onList ? active.closest(items) : null
    if (!from) {
      redraw()
      if (!onList || active.isConnected) return
      return (list.querySelector(`[data-act="${active.dataset.act}"]`) ?? empty?.())?.focus()
    }
    const at = all().indexOf(from)
    const key = keyOf(from)
    const focusable = item => [...item.querySelectorAll('a, button')]
    const act = active.dataset.act
    redraw()
    const now = all()
    const item = now.find(x => keyOf(x) === key) ?? now[Math.min(at, now.length - 1)]
    if (!item) return empty?.()?.focus()
    const buttons = focusable(item)
    buttons[0].focus() // 有些按鈕要等焦點進到這一項才顯示
    if (act) buttons.find(b => b.dataset.act === act)?.focus()
  }

  /** 會換字的文字：others 是可能換成的其他文字（最多兩個），由樣式疊在同一格留出最長的寬度 */
  Markloupe.swapLabel = function (el, now, others) {
    const rest = [...new Set(others)].filter(x => x !== now)
    el.classList.add('ml-swap')
    el.textContent = now
    el.dataset.a = rest[0] ?? ''
    el.dataset.b = rest[1] ?? ''
    return el
  }

  /**
   * 分段選擇：可以點、拖曳、用方向鍵切換
   * @param {Array<[value: any, label: string, title?: string]>} options
   * @param {{value: any, pick: (value: any) => void, label: string, tabs?: boolean}} opts tabs：分頁標籤（tablist），否則為單選
   * @returns {{el: HTMLElement, set: (value: any) => void}} set 只更新畫面，不呼叫 pick
   */
  Markloupe.segment = function (options, { value, pick, label, tabs = false }) {
    const box = el('div', 'ml-seg')
    box.setAttribute('role', tabs ? 'tablist' : 'radiogroup')
    box.setAttribute('aria-label', label)
    box.style.setProperty('--n', options.length)
    const thumb = el('i', '')
    thumb.setAttribute('aria-hidden', 'true')
    box.append(thumb)
    const buttons = options.map(([v, text, title]) => {
      const b = el('button', '')
      b.type = 'button'
      b.textContent = text
      if (title) b.title = title
      b.dataset.v = v
      b.setAttribute('role', tabs ? 'tab' : 'radio')
      box.append(b)
      return b
    })
    let at = 0
    let dragged = false
    const show = n => {
      at = n
      box.style.setProperty('--p', n)
      buttons.forEach((b, i) => {
        b.setAttribute(tabs ? 'aria-selected' : 'aria-checked', String(i === n))
        b.tabIndex = i === n ? 0 : -1
      })
    }
    const set = v => show(Math.max(0, options.findIndex(o => o[0] === v)))
    const choose = n => {
      const same = n === at
      show(n)
      if (!same) pick(options[n][0])
    }
    box.addEventListener('click', e => {
      const i = buttons.indexOf(e.target.closest('button'))
      if (i >= 0 && !dragged) choose(i)
    })
    box.addEventListener('keydown', e => {
      const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
      if (!d) return
      e.preventDefault()
      e.stopPropagation()
      const n = (at + d + buttons.length) % buttons.length
      buttons[n].focus()
      choose(n)
    })
    box.addEventListener('pointerdown', e => {
      if (e.button) return
      const x0 = e.clientX
      const w = (box.clientWidth - 8) / buttons.length
      const from = at
      let pos = at
      dragged = false
      const move = ev => {
        const dx = ev.clientX - x0
        if (!dragged && Math.abs(dx) < 6) return
        dragged = true
        pos = Math.max(0, Math.min(buttons.length - 1, from + dx / w))
        box.style.setProperty('--p', pos)
      }
      const up = () => {
        removeEventListener('pointermove', move)
        removeEventListener('pointerup', up)
        removeEventListener('pointercancel', up)
        if (!dragged) return
        choose(Math.round(pos))
        setTimeout(() => (dragged = false)) // 放開後接著送出的 click 不算
      }
      addEventListener('pointermove', move)
      addEventListener('pointerup', up)
      addEventListener('pointercancel', up)
    })
    set(value)
    return { el: box, set }
  }

  // 三種介面的小圖：粗線是按鈕，細線是內文
  const MINI = {
    entry: ['<rect x="12" y="4" width="24" height="5" rx="2.5" class="a"/><path d="M9 15h30M9 20h26M9 25h28"/>', 'shellEntry', 'shellEntryNote'],
    toolbar: ['<path d="M4 9.5h40M14 9.5V31" class="l"/><path d="M27 5.5h4M34 5.5h7M7 14h4M7 18h4M7 22h4" class="a"/><path d="M18 15h21M18 20h17M18 25h19"/>', 'shellToolbar', 'shellToolbarNote'],
    tabs: ['<path d="M7 10h24M7 15h20M7 20h23M7 25h17"/><path d="M40.5 7v3M40.5 13v3M40.5 19v3M40.5 25v3" class="a"/><path d="M36.5 4v28" class="l"/>', 'shellTabs', 'shellTabsNote'],
  }

  /** 介面三選一（閱讀頁的「版面」與 popup 共用）；說明疊在同一格，換選項時高度不變 */
  Markloupe.shellPicker = function ({ value, pick }) {
    const { t, SHELLS } = Markloupe
    const box = el('div', 'ml-picks')
    box.setAttribute('role', 'radiogroup')
    box.setAttribute('aria-label', t('shell'))
    const hint = el('p', 'ml-hint ml-stack')
    const cards = SHELLS.map(name => {
      const [svg, label, note] = MINI[name]
      const b = el('button', 'ml-pick')
      b.type = 'button'
      b.setAttribute('role', 'radio')
      b.dataset.shell = name
      b.title = t(note)
      b.innerHTML = `<svg viewBox="0 0 48 34" aria-hidden="true">${svg}</svg>`
      b.append(Object.assign(document.createElement('span'), { textContent: t(label) }))
      b.addEventListener('click', () => {
        set(name)
        pick(name)
      })
      hint.append(Object.assign(document.createElement('span'), { textContent: t(note) }))
      return b
    })
    box.append(...cards)
    const set = v =>
      SHELLS.forEach((name, i) => {
        const on = name === v
        cards[i].setAttribute('aria-checked', String(on))
        cards[i].tabIndex = on ? 0 : -1
        hint.children[i].classList.toggle('ml-gone', !on)
      })
    box.addEventListener('keydown', e => {
      const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
      if (!d) return
      e.preventDefault()
      e.stopPropagation()
      const next = cards[(cards.indexOf(document.activeElement) + d + cards.length) % cards.length]
      next.focus()
      next.click()
    })
    set(value)
    const root = el('div', 'ml-pickbox')
    root.append(box, hint)
    return { el: root, set }
  }
})()
