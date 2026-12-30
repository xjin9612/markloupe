'use strict'
// 下拉選單：主題（單選，目前的值打勾）、複製、更多、檔案分頁資料夾的右鍵選單共用
// 鍵盤：開啟時焦點落在目前選項（或第一項），↑↓／Home／End 移動，Enter／空白鍵選取，Esc 關閉並把焦點還給按鈕
var Markloupe = globalThis.Markloupe || (globalThis.Markloupe = {})

;(() => {
  const { h } = Markloupe
  let current = null // { el, anchor, cleanup, title }

  Markloupe.closeMenu = function ({ restoreFocus = false } = {}) {
    if (!current) return
    const { el, anchor, cleanup, title } = current
    current = null
    cleanup()
    el.remove()
    if (title) anchor.title = title
    anchor?.setAttribute('aria-expanded', 'false')
    if (restoreFocus) anchor?.focus()
  }

  /** 展開的東西 el 對齊按鈕 anchor：左緣對齊，右邊放不下就改為右緣對齊，都放不下時往視窗內收。動畫從按鈕的位置展開 */
  Markloupe.alignTo = function (el, anchor) {
    const r = anchor.getBoundingClientRect()
    const room = document.documentElement.clientWidth - 8 - el.offsetWidth
    const x = Math.max(8, r.left <= room ? r.left : Math.min(r.right - el.offsetWidth, room))
    el.style.left = `${x}px`
    el.style.transformOrigin = `${r.left + r.width / 2 - x}px 0`
  }

  /** 選單是否正由這個按鈕開著（再按一次按鈕＝關閉） */
  Markloupe.menuOpenFor = anchor => current?.anchor === anchor

  /**
   * 開啟選單
   * @param {object} opts
   * @param {HTMLElement} opts.anchor 觸發的按鈕；選單貼在它下方，關閉後焦點回到它
   * @param {Array<{label: string, icon?: string, key?: string, checked?: boolean, disabled?: string, fn: Function}>} opts.items
   *   disabled：無法使用的原因；項目顯示為停用（仍可用鍵盤移到），選取時以提示說明原因，不執行 fn
   * @param {boolean} [opts.radio] 單選（項目旁顯示勾號、公開 aria-checked）；沒有 checked 的項目是一般動作（例如放大、縮小）
   * @param {{x: number, y: number}} [opts.at] 指定位置（右鍵選單用滑鼠座標）
   * @param {string} [opts.label] 選單名稱（螢幕閱讀器）
   */
  Markloupe.openMenu = function ({ anchor, items, radio = false, at, label }) {
    Markloupe.closeMenu()
    const buttons = items.map(it => {
      const isRadio = radio && it.checked !== undefined
      return h(
        'button',
        {
          class: `ml-menu-item${it.checked ? ' checked' : ''}`,
          type: 'button',
          title: it.disabled,
          attrs: {
            ...(isRadio ? { role: 'menuitemradio', 'aria-checked': String(!!it.checked) } : { role: 'menuitem' }),
            ...(it.disabled ? { 'aria-disabled': 'true' } : {}),
          },
          on: {
            click: () => {
              Markloupe.closeMenu({ restoreFocus: true })
              if (it.disabled) Markloupe.toast(it.disabled)
              else it.fn()
            },
          },
        },
        [
          it.icon ? Markloupe.icon(it.icon) : null,
          h('span', { class: 'ml-menu-text', text: it.label }),
          it.key ? h('kbd', { text: it.key, attrs: { 'aria-hidden': 'true' } }) : null,
          radio ? h('span', { class: 'ml-menu-check' }, it.checked ? [Markloupe.icon('check')] : []) : null,
        ],
      )
    })
    const el = h('div', { class: 'ml-menu', attrs: { role: 'menu', ...(label ? { 'aria-label': label } : {}) } }, buttons)
    document.body.append(el)
    Markloupe.glide(el, '.ml-menu-item')

    // 位置：貼在按鈕下方，放不下就放到上方；超出視窗時往內收
    const r = anchor.getBoundingClientRect()
    const above = r.bottom + 6 + el.offsetHeight > innerHeight - 8 && r.top > el.offsetHeight + 14
    if (at) el.style.left = `${Math.max(8, Math.min(at.x, innerWidth - el.offsetWidth - 8))}px`
    else Markloupe.alignTo(el, anchor)
    const y = at ? at.y : above ? r.top - el.offsetHeight - 6 : r.bottom + 6
    const top = Math.max(8, Math.min(y, innerHeight - el.offsetHeight - 8))
    el.style.top = `${top}px`
    // 動畫從按下的地方展開：往上開時從下緣，右鍵選單從滑鼠的位置
    if (at) el.style.transformOrigin = `${at.x - parseFloat(el.style.left)}px ${at.y - top}px`
    else if (above) {
      el.style.transformOrigin = el.style.transformOrigin.replace(/\S+$/, '100%')
      el.style.setProperty('--from-y', '8px')
    }

    const onKey = e => {
      const i = buttons.indexOf(document.activeElement)
      const go = n => buttons[(n + buttons.length) % buttons.length].focus()
      if (e.key === 'Escape') Markloupe.closeMenu({ restoreFocus: true })
      else if (e.key === 'ArrowDown') go(i + 1)
      else if (e.key === 'ArrowUp') go(i < 0 ? -1 : i - 1)
      else if (e.key === 'Home') go(0)
      else if (e.key === 'End') go(-1)
      else if (e.key === 'Tab') return Markloupe.closeMenu() // 讓 Tab 照常移到下一個元素
      else return
      e.preventDefault()
      e.stopPropagation() // 選單開著時不觸發頁面的單鍵快捷鍵
    }
    // 點選單外面、捲動頁面、調整視窗大小都關閉（點觸發按鈕本身交給按鈕處理，才能「再按一次關閉」）
    const onOutside = e => {
      if (el.contains(e.target) || anchor.contains(e.target)) return
      Markloupe.closeMenu()
    }
    // 只看頁面本身的捲動（不用捕獲階段）：側邊欄目錄自動捲到目前章節時不該關閉選單
    const onScroll = () => Markloupe.closeMenu()
    const onResize = () => Markloupe.closeMenu()
    el.addEventListener('keydown', onKey)
    addEventListener('pointerdown', onOutside, true)
    addEventListener('scroll', onScroll)
    addEventListener('resize', onResize)
    current = {
      el,
      anchor,
      cleanup: () => {
        removeEventListener('pointerdown', onOutside, true)
        removeEventListener('scroll', onScroll)
        removeEventListener('resize', onResize)
      },
    }
    anchor.setAttribute('aria-expanded', 'true')
    // 滑鼠停在按鈕上時瀏覽器的說明框會蓋住選單：開著時先拿掉
    const { title } = anchor
    anchor.removeAttribute('title')
    current.title = title
    ;(buttons.find(b => b.classList.contains('checked')) || buttons[0]).focus()
  }
})()
