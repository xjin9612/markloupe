'use strict'
// 介面「搜尋框」：上方一個寫著讀到哪裡的搜尋框，點開是面板；固定在側邊時搜尋框收起，面板停在左邊
var Markloupe = globalThis.Markloupe || (globalThis.Markloupe = {})

;(() => {
  const { h, t, icon, keyTitle } = Markloupe

  Markloupe.shellMakers.entry = app => {
    const { parts, panel } = app
    const TABS = ['toc', 'files', 'recent', 'do']
    const where = parts.where()
    const tasks = h('span', { class: 'ml-cap-tasks' })
    const label = keyTitle('searchTitle')
    const cap = h('button', { class: 'ml-cap ml-lit', type: 'button', attrs: { 'aria-haspopup': 'dialog', 'aria-controls': 'ml-panel', 'aria-expanded': 'false' }, on: { click: () => open() } }, [
      icon('search'),
      where.el,
      tasks,
      app.settings.singleKeys ? h('kbd', { class: 'ml-key', text: '/' }) : null,
      h('i', { class: 'ml-bar' }),
    ])
    const strip = h('header', { class: 'ml-strip' }, [cap, h('div', { class: 'ml-strip-side' }, [parts.topButton('ml-button'), parts.changesButton()])])

    const sync = () => {
      where.sync()
      const now = where.el.title
      cap.title = `${label}\n${now}`
      cap.setAttribute('aria-label', `${label} ${now}`)
      const count = app.isRaw ? null : app.toc.items[app.toc.activeIndex]?.tasks
      tasks.textContent = count ? `${count.done}/${count.total}` : ''
    }
    const syncOpen = () => cap.setAttribute('aria-expanded', String(!!panel.mode))
    const show = mode => {
      panel.show(mode, { tabs: TABS, back: () => cap, shut: mode === 'side' ? () => shell.toggle() : undefined })
      syncOpen()
    }
    const open = () => {
      show('float')
      panel.focusAsk()
    }

    const shell = {
      bar: strip,
      mount() {
        app.main.before(strip)
        Markloupe.toastHost = { el: cap, ready: () => !panel.mode && !app.view.focus && !Markloupe.currentFullscreen() }
        sync()
      },
      unmount() {
        strip.remove()
        Markloupe.toastHost = null
      },
      arrange() {
        if (!app.isNarrow() && !app.view.tocHidden) show('side')
        else panel.close(false)
        syncOpen()
      },
      sync,
      toggle() {
        if (app.isNarrow()) return panel.mode ? panel.close() : open()
        const inside = panel.el.contains(document.activeElement)
        app.setSide(!panel.docked)
        if (inside && !panel.mode) cap.focus({ preventScroll: true })
      },
      search() {
        if (panel.mode) panel.focusAsk()
        else open()
      },
      showLook() {
        if (!panel.mode) show('float')
        if (panel.single) panel.setTab('do')
        panel.focusLook()
      },
      panelClosed: syncOpen,
    }
    return shell
  }
})()
