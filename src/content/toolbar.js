'use strict'
// 工具列的按鈕與寬度、主題、字級的選單
var Markloupe = globalThis.Markloupe || (globalThis.Markloupe = {})

;(() => {
  const { h, t, keyTitle } = Markloupe
  Markloupe.THEME_LABELS = { auto: ['auto', 'themeAuto'], light: ['sun', 'themeLight'], dark: ['moon', 'themeDark'] } // 主題 → [圖示, 語系鍵]

  /**
   * 工具列按鈕的內容：圖示＋文字（窄螢幕或放不下時文字只在畫面上隱藏，螢幕閱讀器仍念得到）
   * 會展開選單的按鈕（aria-haspopup）在最後加一個向下的小箭頭
   */
  Markloupe.setTool = function (btn, icon, label) {
    btn.replaceChildren(
      Markloupe.icon(icon),
      label ? h('span', { class: 'ml-tool-label', text: label }) : '',
      btn.hasAttribute('aria-haspopup') ? h('span', { class: 'ml-tool-caret' }, [Markloupe.icon('chevron-down')]) : '',
    )
  }

  /**
   * 工具列。會變的狀態（寬度、主題、字級、改動數、是否為原始文字）由 main.js 以 setTool 更新
   * @param {Record<'toc'|'width'|'theme'|'font'|'copy'|'export'|'print'|'raw'|'edit'|'top'|'changes'|'fold'|'unfold', () => void>} on
   *   按下各按鈕的動作；width、theme、font、copy、export、print 是打開選單，再按一次由這裡關閉
   * @returns {{el: HTMLElement, fit: () => void} & Record<string, HTMLButtonElement>} 各按鈕的鍵與 on 相同
   */
  Markloupe.createToolbar = function (on) {
    const btn = (cls, icon, label, title, fn) => {
      const b = h('button', { class: `ml-tool ml-tool-${cls}`, title, on: { click: fn } })
      Markloupe.setTool(b, icon, label)
      return b
    }
    const menuBtn = (key, icon, label, title) => {
      const b = btn(key, icon, '', title, () => (Markloupe.menuOpenFor(b) ? Markloupe.closeMenu() : on[key]()))
      b.setAttribute('aria-haspopup', 'menu')
      b.setAttribute('aria-expanded', 'false')
      Markloupe.setTool(b, icon, label) // 有 aria-haspopup 之後才會加上小箭頭
      return b
    }
    const tools = {
      toc: btn('toc', 'menu', '', keyTitle('toolTocTitle'), on.toc),
      // 寬度與主題：按下展開選項清單（目前的值打勾）；快捷鍵 w／d 仍依序切換
      width: menuBtn('width', 'width', '', keyTitle('toolWidthTitle')),
      theme: menuBtn('theme', 'auto', '', keyTitle('toolThemeTitle')),
      font: menuBtn('font', 'text-size', '', keyTitle('toolFontSizeTitle')),
      copy: menuBtn('copy', 'copy', t('toolCopyMd'), t('toolCopyMdTitle')),
      export: menuBtn('export', 'download', t('toolExport'), t('toolExportTitle')),
      print: menuBtn('print', 'print', t('toolPrint'), t('toolPrintTitle')),
      raw: btn('raw', 'code', t('toolRaw'), keyTitle('toolRawTitle'), on.raw),
      edit: btn('edit', 'edit', t('toolEdit'), t('toolEditTitle'), on.edit),
      top: btn('top', 'arrow-up', t('toolTop'), t('toolTopTitle'), on.top),
      changes: btn('changes', 'arrow-down', '', '', on.changes),
      fold: btn('fold', 'fold-all', t('toolFoldAll'), keyTitle('toolFoldAllTitle'), on.fold),
      unfold: btn('unfold', 'unfold-all', t('toolUnfoldAll'), keyTitle('toolUnfoldAllTitle'), on.unfold),
    }
    tools.toc.setAttribute('aria-label', t('toggleSidebar'))
    tools.changes.hidden = true
    const el = h('div', { class: 'ml-toolbar', attrs: { role: 'toolbar' } }, [
      tools.toc,
      h('span', { class: 'ml-spacer' }),
      h('span', { class: 'ml-reading-only' }, [tools.changes, tools.fold, tools.unfold, tools.width, tools.font, tools.copy, tools.export, tools.print]),
      tools.theme,
      tools.edit,
      tools.raw,
      tools.top,
    ])
    /** 放不下時依序把按鈕改成只顯示圖示，次要的先收 */
    const fit = () => {
      const order = ['unfold', 'fold', 'export', 'print', 'copy', 'edit', 'raw', 'top', 'font', 'width', 'theme', 'changes'].map(k => tools[k])
      for (const b of order) b.classList.remove('ml-tool-icon')
      for (const b of order) {
        if (el.scrollWidth <= el.clientWidth + 1) break
        b.classList.add('ml-tool-icon')
      }
    }
    return { ...tools, el, fit }
  }

  /** 文字欄寬度的選單，目前的值打勾 */
  Markloupe.openWidthMenu = function (anchor, current, { setWidth, focus }) {
    const items = Markloupe.WIDTH_PRESETS.map(w => ({
      label: w ? `${w} px` : t('widthFull'),
      checked: w === current,
      fn: () => setWidth(w),
    }))
    // popup 設定的自訂寬度不在預設選項裡：列在最後並打勾
    if (!Markloupe.WIDTH_PRESETS.includes(current)) items.push({ label: t('widthCustomItem', current), checked: true, fn: () => {} })
    items.push({ label: t('focusMode'), fn: focus })
    Markloupe.openMenu({ anchor, items, radio: true, label: t('widthMenu') })
  }

  /** 主題的選單，目前的值打勾 */
  Markloupe.openThemeMenu = function (anchor, current, setTheme) {
    const items = Markloupe.THEME_ORDER.map(theme => {
      const [icon, name] = Markloupe.THEME_LABELS[theme]
      return { label: t(name), icon, checked: theme === current, fn: () => setTheme(theme) }
    })
    Markloupe.openMenu({ anchor, items, radio: true, label: t('themeMenu') })
  }

  /** 字體大小：放大、縮小、重設，以及預設尺寸（目前的值打勾） */
  Markloupe.openFontMenu = function (anchor, current, { step, setSize, focus }) {
    const def = Markloupe.DEFAULTS.fontSize
    const items = [
      { label: t('fontLarger'), icon: 'plus', fn: () => step(1) },
      { label: t('fontSmaller'), icon: 'minus', fn: () => step(-1) },
      { label: t('fontReset', `${def} px`), fn: () => setSize(def) },
      ...Markloupe.FONT_PRESETS.map(px => ({
        label: t('fontSizeItem', px, Markloupe.fontPercent(px)),
        checked: px === current,
        fn: () => setSize(px),
      })),
    ]
    if (!Markloupe.FONT_PRESETS.includes(current)) items.push({ label: t('fontCustomItem', current), checked: true, fn: () => {} })
    // 窄螢幕藏起寬度按鈕，專注模式改從這裡進入；其他情況不傳 focus
    if (focus) items.push({ label: t('focusMode'), fn: focus })
    Markloupe.openMenu({ anchor, items, radio: true, label: t('fontMenu') })
  }
})()
