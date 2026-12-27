'use strict'
// 介面「工具列」：上方一列分組的按鈕，目錄停在左邊；窄視窗的目錄從左邊滑出
var Markloupe = globalThis.Markloupe || (globalThis.Markloupe = {})

;(() => {
  const { h, t, icon, keyTitle } = Markloupe

  Markloupe.shellMakers.toolbar = app => {
    const { parts, panel } = app
    const TABS = ['toc', 'files', 'recent']

    /** menu：會展開選單（menu）或一小塊頁面（dialog） */
    const button = (id, name, label, title, fn, menu) => {
      const text = h('span', { class: 'ml-tool-label', text: label })
      return h(
        'button',
        {
          class: `ml-tool ml-tool-${id}`,
          type: 'button',
          title,
          attrs: menu ? { 'aria-haspopup': menu, 'aria-expanded': 'false' } : {},
          on: { click: fn },
        },
        [icon(name), text, menu ? h('span', { class: 'ml-tool-caret' }, [icon('chevron-down')]) : null],
      )
    }
    const group = (...buttons) => h('div', { class: 'ml-tool-group' }, buttons)

    /* ---------- 「版面」與「輸出」：按鈕下方展開一小塊 ---------- */
    const pop = h('section', { class: 'ml-pop', hidden: true, attrs: { role: 'dialog' } })
    let from = null // 展開它的按鈕
    let page = null
    const fold = focus => {
      if (!from) return
      const opener = from
      from = page = null
      pop.hidden = true
      opener.setAttribute('aria-expanded', 'false')
      if (focus) opener.focus({ preventScroll: true })
    }
    const unfold = (opener, make) => {
      if (from === opener) return fold(true)
      fold()
      Markloupe.closeMenu()
      from = opener
      page = make(() => fold(true))
      pop.setAttribute('aria-label', opener.textContent)
      pop.replaceChildren(...page.els)
      pop.hidden = false
      pop.scrollTop = 0
      const r = opener.getBoundingClientRect()
      const x = Math.max(8, Math.min(r.left, document.documentElement.clientWidth - pop.offsetWidth - 8))
      pop.style.left = `${x}px`
      pop.style.transformOrigin = `${r.left + r.width / 2 - x}px 0`
      opener.setAttribute('aria-expanded', 'true')
      ;(pop.querySelector('.ml-seg button[tabindex="0"]') || pop.querySelector('button')).focus({ preventScroll: true })
    }
    pop.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      fold(true)
    })
    const onOutside = e => {
      if (from && !pop.contains(e.target) && !from.contains(e.target) && !e.target.closest?.('.ml-messages')) fold()
    }

    const openLayout = () => unfold(layout, after => parts.lookPage(after, ['foldAll', 'unfoldAll']))
    const menuButton = (b, open) => (Markloupe.menuOpenFor(b) ? Markloupe.closeMenu() : (fold(), open()))

    const side = button('side', 'dock', t('tabToc'), keyTitle('toolTocTitle'), () => shell.toggle())
    side.setAttribute('aria-controls', 'ml-panel')
    const layout = button('layout', 'sliders', t('layoutTab'), t('layoutTitle'), openLayout, 'dialog')
    const theme = button('theme', 'auto', '', keyTitle('toolThemeTitle'), () => menuButton(theme, () => Markloupe.openThemeMenu(theme, app.settings.theme, v => app.setTheme(v))), 'menu')
    const output = button('output', 'share', t('output'), t('outputTitle'), () => unfold(output, after => parts.outputPage(after)), 'dialog')
    const edit = button('edit', 'edit', t('toolEdit'), t('toolEditTitle'), () => app.openInEditor())
    edit.hidden = !app.canEdit
    const raw = button('raw', 'code', '', keyTitle('toolRawTitle'), () => app.toggleRaw())
    const focus = button('focus', 'focus', t('focusName'), keyTitle('focusMode'), () => app.toggleFocus(true))
    // 放不下時，少用的按鈕收進這裡
    const more = Markloupe.iconButton('more', t('more'), () =>
      menuButton(more, () =>
        Markloupe.openMenu({
          anchor: more,
          label: t('more'),
          items: parts.actions().doc.filter(a => ['focus', 'edit', 'top'].includes(a.id)).map(a => ({ label: a.label, icon: a.icon, key: a.key, fn: a.run })),
        }),
      ),
    )
    more.classList.add('ml-tool-more')
    more.setAttribute('aria-haspopup', 'menu')
    more.setAttribute('aria-expanded', 'false')
    const where = parts.where()
    const bar = h('header', { class: 'ml-toolbar', attrs: { role: 'toolbar', 'aria-label': t('shellToolbar') } }, [
      h('div', { class: 'ml-toolbar-left' }, [side, where.el]),
      h('div', { class: 'ml-toolbar-right' }, [parts.changesButton(), group(layout, theme), group(output), group(edit, raw, focus), more, parts.topButton()]),
      h('i', { class: 'ml-bar' }),
    ])

    const syncLook = () => {
      const now = Markloupe.THEME_LABELS[app.settings.theme] || Markloupe.THEME_LABELS.auto
      theme.firstChild.replaceWith(icon(now[0]))
      Markloupe.swapLabel(theme.querySelector('.ml-tool-label'), t(now[1]), Object.values(Markloupe.THEME_LABELS).map(x => t(x[1])))
    }
    const syncRaw = () => {
      const on = app.isRaw
      raw.firstChild.replaceWith(icon(on ? 'arrow-left' : 'code'))
      Markloupe.swapLabel(raw.querySelector('.ml-tool-label'), t(on ? 'toolBack' : 'toolRaw'), [t('toolBack'), t('toolRaw')])
      raw.classList.toggle('active', on)
    }
    const syncSide = () => side.setAttribute('aria-expanded', String(!!panel.mode))
    const show = mode => {
      fold()
      panel.show(mode, { tabs: TABS, back: () => side, shut: mode === 'side' ? () => shell.toggle() : undefined })
      syncSide()
    }

    const shell = {
      bar,
      mount() {
        app.main.before(bar)
        app.root.append(pop)
        addEventListener('pointerdown', onOutside)
        syncLook()
        syncRaw()
        where.sync()
      },
      unmount() {
        fold()
        bar.remove()
        pop.remove()
        removeEventListener('pointerdown', onOutside)
      },
      arrange() {
        fold()
        if (!app.isNarrow() && !app.view.tocHidden) show('side')
        else panel.close(false)
        syncSide()
      },
      sync(what) {
        if (what === 'look') syncLook()
        else if (what === 'raw') syncRaw()
        else if (what === 'busy') output.setAttribute('aria-busy', String(!!(app.exporting || app.paused)))
        where.sync()
        page?.sync()
      },
      toggle() {
        if (!app.isNarrow()) {
          const inside = panel.el.contains(document.activeElement)
          app.setSide(app.view.tocHidden)
          if (inside && !panel.mode) side.focus({ preventScroll: true })
        } else if (panel.mode) panel.close()
        else {
          show('slide')
          panel.focusCurrent()
        }
      },
      search() {
        if (!panel.mode) this.toggle()
        panel.focusAsk()
      },
      showLook() {
        if (from !== layout) openLayout()
        pop.querySelector('.ml-pick[aria-checked=true]')?.focus({ preventScroll: true })
      },
      escape() {
        if (!from) return false
        fold(true)
        return true
      },
      panelClosed: syncSide,
    }
    return shell
  }
})()
