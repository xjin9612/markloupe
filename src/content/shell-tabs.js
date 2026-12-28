'use strict'
// 介面「側邊標籤」：右邊五個標籤，拉開的抽屜把內文讓開；窄視窗改成下方一排，內容從下面拉上來
var Markloupe = globalThis.Markloupe || (globalThis.Markloupe = {})

;(() => {
  const { h, t, icon } = Markloupe
  const ICONS = { toc: 'list', files: 'folder', recent: 'clock', look: 'sliders', output: 'share' }
  const TITLES = { look: 'layoutTitle', output: 'outputTitle' }

  Markloupe.shellMakers.tabs = app => {
    const { parts, panel } = app
    const TABS = Object.keys(ICONS).filter(k => (k !== 'files' && k !== 'recent') || panel.files)
    const buttons = TABS.map(k => {
      const name = panel.titleOf(k)
      // 選到時字會加粗：以隱形的粗體字留好寬度（data-bold，見 shell.css）
      const text = h('span', { text: name, attrs: { 'data-bold': name } })
      return h('button', { class: 'ml-rail-tab', type: 'button', title: TITLES[k] ? t(TITLES[k]) : name, attrs: { 'data-tab': k, 'aria-controls': 'ml-panel', 'aria-expanded': 'false' }, on: { click: () => pull(k) } }, [
        icon(ICONS[k]),
        text,
      ])
    })
    const rail = h('nav', { class: 'ml-rail', attrs: { 'aria-label': t('shellTabs') } }, [
      h('div', { class: 'ml-rail-tabs' }, buttons),
      h('div', { class: 'ml-rail-end' }, [parts.changesButton(), parts.topButton()]),
      h('i', { class: 'ml-bar' }),
    ])
    rail.addEventListener('keydown', e => {
      const i = buttons.indexOf(document.activeElement)
      const d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]
      if (!d || i < 0) return
      e.preventDefault()
      buttons[(i + d + buttons.length) % buttons.length].focus()
    })

    const current = () => (TABS.includes(panel.tab) ? panel.tab : panel.tab === 'do' ? 'look' : 'toc')
    const sync = () => {
      for (const b of buttons) {
        const on = !!panel.mode && b.dataset.tab === panel.tab
        b.classList.toggle('on', on)
        b.setAttribute('aria-expanded', String(on))
      }
    }
    const show = () => {
      if (panel.tab !== current()) app.setView({ sideTab: current() })
      const wide = !app.isNarrow()
      panel.show(wide ? 'drawer' : 'sheet', { tabs: TABS, back: () => buttons.find(b => b.dataset.tab === current()), shut: wide ? () => pull(current()) : undefined })
      sync()
    }
    /** 拉開這個標籤；已經開著就收起 */
    const pull = k => {
      if (panel.mode && panel.tab === k) {
        if (app.isNarrow()) return panel.close()
        const inside = panel.el.contains(document.activeElement)
        app.setSide(false)
        if (inside) buttons.find(b => b.dataset.tab === k).focus({ preventScroll: true })
        return
      }
      if (panel.mode) return panel.setTab(k)
      app.setView({ sideTab: k })
      if (app.isNarrow()) show()
      else app.setSide(true)
    }

    return {
      mount() {
        app.main.after(rail)
      },
      unmount() {
        rail.remove()
      },
      arrange() {
        if (!app.isNarrow() && !app.view.tocHidden) show()
        else panel.close(false)
        sync()
      },
      toggle: () => pull(current()),
      search() {
        if (!panel.mode) pull(current())
        panel.focusAsk()
      },
      showLook() {
        if (!panel.mode || panel.tab !== 'look') pull('look')
        panel.focusLook()
      },
      panelClosed: sync,
      tabChanged: sync,
    }
  }
})()
