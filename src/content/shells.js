'use strict'
// 三種介面的登記處：切換、把狀態變化轉給目前的介面，以及窄視窗右下角的浮動按鈕
var Markloupe = globalThis.Markloupe || (globalThis.Markloupe = {})

;(() => {
  const { h, t, icon, keyTitle } = Markloupe
  const root = document.documentElement
  const FAR = 300 // 捲動超過這個距離才顯示「回到頂部」（px）

  /**
   * 每種介面是 (app) => 物件，第一次用到時建立。物件的成員：
   *   mount／unmount   放上與拿掉自己的元素
   *   arrange          依視窗寬度與設定決定面板要不要停著
   *   toggle           t 鍵：打開或收起側邊
   *   search           / 鍵：把游標放進搜尋框，需要時先打開面板
   *   showLook         打開「版面」並停在介面選項
   *   bar              固定在上方、會蓋住內文的元素；沒有時省略
   *   sync(what)       狀態變了：look 外觀、section 目前章節、raw 原始文字、busy 匯出或列印中
   *   escape           Esc 鍵；處理了回傳 true
   *   panelClosed、tabChanged  面板關閉、換了分頁
   */
  Markloupe.shellMakers = {}

  Markloupe.Shells = class {
    constructor(app) {
      this.app = app
      this.made = {}
      this.now = null
      this.fab = h('div', { class: 'ml-fab' }, [app.parts.changesButton(), app.parts.topButton('ml-button')])
      // 原始文字模式的返回按鈕；工具列介面的按鈕自己會換成「返回閱讀」
      this.back = h('button', { class: 'ml-button ml-lit ml-back', type: 'button', title: keyTitle('toolRawTitle'), on: { click: () => app.toggleRaw() } }, [icon('arrow-left'), h('span', { text: t('toolBack') })])
    }

    use(name) {
      const { app } = this
      // 從「版面」裡換介面時，新的介面也停在同一個地方
      const picking = !!document.activeElement?.closest?.('.ml-pick')
      this.now?.unmount()
      app.panel.reset()
      root.dataset.mlShell = name
      this.now = this.made[name] ??= Markloupe.shellMakers[name](app)
      this.now.mount()
      this.now.arrange()
      if (picking) this.now.showLook()
      this.narrow = app.isNarrow()
      this.onScroll()
    }

    arrange() {
      this.now.arrange()
    }

    onResize() {
      if (this.app.isNarrow() === this.narrow) return
      this.narrow = this.app.isNarrow()
      this.app.panel.reset()
      this.arrange()
    }

    onScroll() {
      const far = scrollY >= FAR
      if (far !== root.classList.contains('ml-scrolled')) root.classList.toggle('ml-scrolled', far)
    }

    /** @param {'look'|'section'|'raw'|'busy'} what */
    sync(what) {
      this.now?.sync?.(what)
      this.app.panel.sync()
    }

    /** 內容可見範圍的上緣：上方的列蓋住的地方不算 */
    top() {
      const r = this.now?.bar?.getBoundingClientRect()
      return r?.height ? r.bottom : 0
    }

    toggle() {
      this.now.toggle()
    }

    search() {
      this.now.search()
    }

    /** @returns {boolean} 是否收起了什麼 */
    escape() {
      if (this.now.escape?.()) return true
      const { panel } = this.app
      if (!panel.mode || panel.docked) return false
      panel.close()
      return true
    }

    panelClosed() {
      this.now?.panelClosed?.()
    }

    tabChanged() {
      this.now?.tabChanged?.()
    }
  }
})()
