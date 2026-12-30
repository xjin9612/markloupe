'use strict'
// 面板的「最近」分頁（只在本機文件）：釘選與最近開過的文件，與 popup 共用 background 記錄的清單
var Markloupe = globalThis.Markloupe || (globalThis.Markloupe = {})

;(() => {
  const { h, t, icon } = Markloupe

  /** 顯示在標題下方的位置：本機檔案為所在的上兩層資料夾，網頁為網站 */
  function where(url) {
    try {
      const u = new URL(url)
      if (u.protocol !== 'file:') return u.host
      return decodeURIComponent(u.pathname).split('/').filter(Boolean).slice(-3, -1).join('/')
    } catch {
      return ''
    }
  }

  function readable(url) {
    try {
      return decodeURI(url)
    } catch {
      return url // 不合法的 % 編碼
    }
  }
  const nameOf = entry => entry.title || readable(entry.url).split('/').pop()

  Markloupe.RecentList = class {
    /** @param {() => void} onChange 清單變了，搜尋結果要更新 */
    constructor(onChange) {
      this.onChange = onChange
      this.page = location.href.split('#')[0]
      this.pinned = []
      this.recent = []
      this.started = false
      this.failed = false // 讀不到清單
      this.list = h('ul', { class: 'ml-files-list ml-recent-list' })
      this.el = h('nav', { class: 'ml-files ml-recent ml-list' }, [this.list])
      this.list.addEventListener('click', e => this.onClick(e))
      chrome.storage.onChanged.addListener((changes, area) => {
        if ((this.started || this.failed) && area === 'local' && (Markloupe.RECENT_KEY in changes || Markloupe.PINNED_KEY in changes)) this.load()
      })
    }

    async load() {
      this.started = true
      try {
        const data = await chrome.storage.local.get([Markloupe.RECENT_KEY, Markloupe.PINNED_KEY])
        this.pinned = data[Markloupe.PINNED_KEY] || []
        this.recent = data[Markloupe.RECENT_KEY] || []
        this.failed = false
      } catch {
        this.failed = true // 維持上次的清單
        this.started = false // 下次打開再讀一次
      }
      this.render()
    }

    /** 釘選與最近的文件，供搜尋用：{ name, where, url, current } */
    entries() {
      const pinned = new Set(this.pinned.map(e => e.url))
      return [...this.pinned, ...this.recent.filter(e => !pinned.has(e.url))].map(e => ({ name: nameOf(e), where: where(e.url), url: e.url, current: e.url === this.page }))
    }

    render() {
      const { pinned } = this
      const pinnedUrls = new Set(pinned.map(e => e.url))
      const recent = this.recent.filter(e => !pinnedUrls.has(e.url))
      const items = []
      if (pinned.length) items.push(this.head(t('recentPinned')), ...pinned.map(e => this.item(e, true)))
      if (recent.length) items.push(this.head(t('recentRecent'), this.clearButton()), ...recent.map(e => this.item(e, false)))
      if (!items.length) items.push(h('li', { class: 'ml-files-note', text: t(this.failed ? 'recentError' : 'recentEmpty') }))
      const redraw = () => this.list.replaceChildren(...items)
      Markloupe.redrawKeepingFocus(this.list, { items: '.ml-recent-item', keyOf: li => li.dataset.url, empty: () => Markloupe.app.panel.currentTab(), redraw })
      this.onChange()
    }

    head(text, button) {
      return h('li', { class: 'ml-recent-head ml-group' }, [h('span', { text }), button])
    }

    clearButton() {
      const label = t('recentClear')
      return h('button', { class: 'ml-lk', type: 'button', text: t('recentClearShort'), title: label, attrs: { 'aria-label': label, 'data-act': 'clear' }, on: { click: () => this.clear() } })
    }

    item(entry, pinned) {
      const current = entry.url === this.page
      const full = readable(entry.url)
      const name = nameOf(entry)
      const action = (act, iconName, label) =>
        h('button', { class: 'ml-recent-act ml-x', type: 'button', title: label, attrs: { 'aria-label': label, 'data-act': act } }, [icon(iconName)])
      const pin = action('pin', 'pin', t(pinned ? 'recentUnpin' : 'recentPin'))
      pin.setAttribute('aria-pressed', String(pinned))
      return h('li', { class: `ml-files-file ml-recent-item${current ? ' active' : ''}`, attrs: { 'data-url': entry.url } }, [
        h('a', { class: 'ml-files-row ml-row', href: entry.url, title: full, attrs: current ? { 'aria-current': 'page' } : {} }, [
          icon('file'),
          h('span', { class: 'ml-recent-text' }, [h('span', { class: 'ml-files-name', text: name }), h('span', { class: 'ml-recent-where', text: where(entry.url) })]),
        ]),
        pin,
        ...(pinned ? [] : [action('remove', 'close', t('recentRemove'))]),
      ])
    }

    /** @returns {Promise<object|null>} 沒有完成時已在這裡說明，回傳 null */
    async send(msg) {
      if (!Markloupe.alive()) return Markloupe.app.onOrphaned(), null
      const res = await chrome.runtime.sendMessage(msg).catch(() => null)
      if (['ok', 'full', 'stale'].includes(res?.status)) return res
      Markloupe.toast(t('saveFailed'))
      return null
    }

    async clear() {
      const res = await this.send({ type: 'clear', what: 'recent' })
      if (!res) return
      const undo = async () => {
        const back = await this.send({ type: 'restore', what: 'recent', undo: res.undo })
        if (back) Markloupe.toast(t(back.status === 'ok' ? 'restored' : 'undoStale'))
        else Markloupe.toast(t('saveFailed'), [{ label: t('undo'), fn: undo }], 8000)
      }
      Markloupe.toast(t('recentCleared'), res.undo ? [{ label: t('undo'), fn: undo }] : [], 8000)
    }

    async onClick(e) {
      const li = e.target.closest('.ml-recent-item')
      if (!li) return
      const url = li.dataset.url
      const act = e.target.closest('[data-act]')?.dataset.act
      if (act) {
        const pinned = this.pinned.some(x => x.url === url)
        const entry = [...this.pinned, ...this.recent].find(x => x.url === url)
        const res = await this.send({ type: 'recent-update', action: act === 'pin' && pinned ? 'unpin' : act, url, title: entry?.title })
        if (res?.status === 'full') Markloupe.toast(t('recentPinFull', res.limit))
        return
      }
      // 一般連結：同分頁開啟，中鍵或 Ctrl＋點擊開新分頁
    }
  }
})()
