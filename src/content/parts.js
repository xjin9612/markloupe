'use strict'
// 三種介面共用的內容：動作清單、「版面」與「輸出」的頁面、搜尋、目前位置。介面（shell-*.js）與面板（panel.js）只決定擺在哪裡
var Markloupe = globalThis.Markloupe || (globalThis.Markloupe = {})

;(() => {
  const { h, t, icon, keyTitle } = Markloupe
  Markloupe.THEME_LABELS = { auto: ['auto', 'themeAuto'], light: ['sun', 'themeLight'], dark: ['moon', 'themeDark'] } // 主題 → [圖示, 語系鍵]
  const SHELL_LABELS = { entry: 'shellEntry', toolbar: 'shellToolbar', tabs: 'shellTabs' }
  const themeName = theme => t(Markloupe.THEME_LABELS[theme][1])
  Markloupe.encodingName = choice => (choice === 'auto' ? t('themeAuto') : choice)
  const widthName = (w, custom) => (w && custom ? `${t('widthCustomShort')} ${w}` : Markloupe.widthLabel(w))

  /** 只有圖示的按鈕 */
  Markloupe.iconButton = (name, label, fn, cls = '') =>
    h('button', { class: `ml-x ml-lit ${cls}`.trim(), type: 'button', title: label, attrs: { 'aria-label': label }, on: { click: fn } }, [icon(name)])

  /** 名稱符合搜尋字串的程度：包含時 100 減去位置；英數字也接受依序出現的字母；不符合為 0 */
  function score(name, q) {
    const s = name.toLowerCase()
    const at = s.indexOf(q)
    if (at >= 0) return Math.max(1, 100 - at)
    if (!/^[a-z0-9 ]{2,}$/.test(q)) return 0
    let i = -1
    let sum = 20
    for (const c of q.replace(/\s/g, '')) {
      const j = s.indexOf(c, i + 1)
      if (j < 0) return 0
      sum -= Math.min(6, j - i - 1)
      i = j
    }
    return Math.max(0, sum)
  }
  /** 第一個名稱最重要，後面的（別名、所在位置）逐項扣分 */
  const best = (q, ...names) => Math.max(...names.map((s, i) => (s ? score(s, q) - i * 18 : 0)))

  Markloupe.Parts = class {
    constructor(app) {
      this.app = app
      this.countButtons = [] // 各處的「N 處改動」
    }

    get heading() {
      return this.app.currentHeading
    }

    /**
     * 所有動作，分組給各頁面與搜尋使用
     * @returns {Record<string, Array<{id: string, label: string, icon: string, title?: string, key?: string, words?: string, tile?: string, on?: boolean, disabled?: string, busy?: boolean, run: () => void}>>}
     *   words：搜尋用的別名；tile：按鈕上的短名稱，省略時用 label；on：目前的值；disabled：不能用的原因，按下時顯示；busy：處理中，暫時不能按
     */
    actions() {
      const { app } = this
      const s = app.settings
      const cur = this.heading
      const folded = !!cur?.classList.contains('ml-folded')
      const hasLines = cur?.dataset.mlLine != null // 原文中以 HTML 寫的標題沒有行號，切不出章節
      const needSection = cur ? undefined : t('printSectionNoneTitle')
      const nested = cur && cur.parentElement !== app.article ? t('foldNested') : undefined
      const key = k => (s.singleKeys ? k : undefined)
      const output = { busy: app.exporting }
      const print = { busy: !!app.paused }
      return {
        theme: Markloupe.THEME_ORDER.map(v => ({
          id: `theme-${v}`, label: t('toolTheme', themeName(v)), icon: Markloupe.THEME_LABELS[v][0], key: key('d'), on: s.theme === v, words: 'theme dark light 深淺 深浅 夜間 夜间', run: () => app.setTheme(v),
        })),
        width: app.widthChoices().map(v => ({
          id: `width-${v}`, label: t('toolWidth', widthName(v, !Markloupe.WIDTH_PRESETS.includes(v))), icon: 'width', key: key('w'), on: app.view.textWidth === v, words: 'width', run: () => app.setWidth(v),
        })),
        font: [
          { id: 'fontLarger', label: t('fontLarger'), icon: 'plus', key: key('+'), words: 'font size zoom 字級 字号', run: () => app.stepFont(1) },
          { id: 'fontSmaller', label: t('fontSmaller'), icon: 'minus', key: key('−'), words: 'font size zoom 字級 字号', run: () => app.stepFont(-1) },
          { id: 'fontReset', label: t('fontResetShort'), icon: 'reset', key: key('0'), words: 'font size zoom 字體 字体', run: () => app.setFontSize(Markloupe.DEFAULTS.fontSize) },
        ],
        shell: Markloupe.SHELLS.map(v => ({ id: `shell-${v}`, label: t('shellOf', t(SHELL_LABELS[v])), icon: 'dock', on: s.shell === v, words: 'interface layout 版面 布局', run: () => app.setShell(v) })),
        encoding: app.canPickEncoding
          ? encodingChoices(app).map(e => ({ id: `encoding-${e.choice}`, label: t('encodingOf', e.name), tile: e.name, icon: 'text-size', on: e.on, words: 'encoding charset 編碼 编码 亂碼 乱码', run: e.run }))
          : [],
        section: [
          { id: 'sectionFold', label: t(folded ? 'unfoldThis' : 'foldThis'), icon: folded ? 'unfold-all' : 'fold-all', words: 'fold section', disabled: needSection ?? nested, run: () => app.foldSection(cur) },
          { id: 'sectionCopy', label: t('headingCopy'), icon: 'copy', words: 'copy section', disabled: hasLines ? undefined : t('printSectionNoneTitle'), run: () => app.copyContent(cur) },
          { id: 'sectionLink', label: t('headingAnchor'), icon: 'link', words: 'anchor link 錨點 锚点', disabled: needSection, run: () => app.copyAnchor(cur) },
          { id: 'printSection', label: t('printThis'), icon: 'print', words: 'print pdf section', disabled: needSection, ...print, run: () => app.print({ section: cur }) },
        ],
        doc: [
          { id: 'foldAll', label: t('toolFoldAll'), icon: 'fold-all', key: key('['), words: 'fold all collapse', run: () => app.foldAll(true) },
          { id: 'unfoldAll', label: t('toolUnfoldAll'), icon: 'unfold-all', key: key(']'), words: 'unfold all expand', run: () => app.foldAll(false) },
          { id: 'raw', label: t(app.isRaw ? 'toolBack' : 'toolRaw'), icon: app.isRaw ? 'arrow-left' : 'code', key: key('r'), words: 'raw source markdown 原始碼 源代码', run: () => app.toggleRaw() },
          { id: 'focus', label: t('focusName'), icon: 'focus', key: key('f'), words: 'focus zen', run: () => app.toggleFocus(true) },
          ...(app.canEdit ? [{ id: 'edit', label: t('editorOpen'), title: t('toolEditTitle'), icon: 'edit', words: 'edit vscode 編輯 编辑', run: () => app.openInEditor() }] : []),
          { id: 'top', label: t('toolTopTitle'), icon: 'arrow-up', words: 'top', run: () => app.scrollTop() },
        ],
        copy: [
          { id: 'copyContent', label: t('copyDoc'), title: t('copyDocTitle'), icon: 'copy', words: 'copy content markdown', run: () => app.copyContent() },
          { id: 'copyLocation', label: t('selectCopyLocation'), title: t('copyPathTitle'), icon: 'file', words: 'copy path location line 路徑 路径 行號 行号', run: () => app.copyLocation() },
        ],
        export: [
          { id: 'exportEmbed', label: t('exportEmbed'), title: t('exportEmbedTitle'), icon: 'download', words: 'export 匯出 导出 embed', ...output, run: () => app.exportHtml(true) },
          { id: 'exportLinked', label: t('exportLinked'), title: t('exportLinkedTitle'), icon: 'download', words: 'export 匯出 导出 link', ...output, run: () => app.exportHtml(false) },
          { id: 'exportDocx', label: t('exportDocx'), icon: 'word', words: 'export 匯出 导出 docx', ...output, run: () => app.exportDocx() },
        ],
        print: [
          { id: 'printAll', label: t('printAll'), title: t('toolPrintTitle'), icon: 'print', words: 'print pdf', ...print, run: () => app.print() },
          { id: 'printWithToc', label: t('printWithToc'), title: t('printWithTocTitle'), icon: 'print', words: 'print pdf contents', disabled: app.hasPrintToc ? undefined : t('printTocEmpty'), ...print, run: () => app.print({ toc: true }) },
        ],
      }
    }

    /** 可以搜尋的表格：跳到表格並把游標放進篩選框 */
    tableActions() {
      return this.app.tables
        .filter(x => x.filterInput)
        .slice(0, 40)
        .map(x => ({ id: 'tableFilter', label: t('tableFilterNamed', Markloupe.sectionTitle(x.el)), icon: 'filter', el: x.el, words: 'table filter 表格', run: () => this.app.focusFilter(x) }))
    }

    /* ---------- 頁面的零件；每一個都有 el 與 sync（狀態變了就更新） ---------- */
    group(text, bold) {
      return h('div', { class: 'ml-group' }, bold ? [text, h('b', { text: bold })] : [text])
    }

    /**
     * 一組動作按鈕
     * @param {() => Array} list 取得這一組的動作
     * @param {() => void} [after] 按下後先做的事（例如收起選單）
     */
    tiles(list, after) {
      const el = h('div', { class: 'ml-set' })
      Markloupe.glide(el, '.ml-tile')
      let drawn = ''
      const tile = a => {
        const b = h(
          'button',
          {
            class: 'ml-tile',
            type: 'button',
            title: a.disabled || a.title || a.label,
            disabled: !!a.busy,
            attrs: { 'data-act': a.id, ...(a.on === undefined ? {} : { 'aria-pressed': String(a.on) }), ...(a.disabled ? { 'aria-disabled': 'true' } : {}) },
            on: {
              click: () => {
                if (a.disabled) return Markloupe.toast(a.disabled)
                after?.()
                a.run()
              },
            },
          },
          [icon(a.on ? 'check' : a.icon), h('span', { text: a.tile ?? a.label })],
        )
        if (a.key) b.append(h('kbd', { class: 'ml-key', text: a.key, attrs: { 'aria-hidden': 'true' } }))
        return b
      }
      const sync = () => {
        const items = list()
        const state = JSON.stringify(items)
        const target = this.heading
        // 動作的內容相同、但「這一節」換了，也要重畫：按鈕記著它作用的標題
        if (state === drawn && target === el.mlHeading) return
        drawn = state
        el.mlHeading = target
        const focused = el.contains(document.activeElement) ? document.activeElement.dataset.act : null
        el.replaceChildren(...items.map(tile))
        if (focused) el.querySelector(`[data-act="${focused}"]`)?.focus({ preventScroll: true })
      }
      sync()
      return { el, sync }
    }

    /** 主題、寬度、字體大小、介面 */
    look() {
      const { app } = this
      const theme = Markloupe.segment(Markloupe.THEME_ORDER.map(v => [v, themeName(v)]), { value: app.settings.theme, pick: v => app.setTheme(v), label: t('theme') })
      const width = Markloupe.segment(
        app.widthChoices().map(v => [v, Markloupe.WIDTH_PRESETS.includes(v) ? Markloupe.widthLabel(v) : t('widthCustomShort'), v ? `${v} px` : undefined]),
        { value: app.view.textWidth, pick: v => app.setWidth(v), label: t('textWidth') },
      )
      const picker = Markloupe.shellPicker({ value: app.settings.shell, pick: v => app.setShell(v) })
      const step = (name, key, act, dir) =>
        h('button', { class: 'ml-button ml-lit', type: 'button', title: t(key), attrs: { 'aria-label': t(key), 'data-act': act }, on: { click: () => app.stepFont(dir) } }, [icon(name)])
      const size = h('b', {})
      const reset = h('button', { class: 'ml-lk', type: 'button', text: t('zoomReset'), title: t('fontResetShort'), attrs: { 'data-act': 'fontReset' }, on: { click: () => app.setFontSize(Markloupe.DEFAULTS.fontSize) } })
      const stepper = h('div', { class: 'ml-step', attrs: { role: 'group', 'aria-label': t('fontSize') } }, [step('minus', 'fontSmaller', 'fontSmaller', -1), size, step('plus', 'fontLarger', 'fontLarger', 1)])
      const row = (key, el) => h('div', { class: 'ml-tune' }, [h('span', { text: t(key) }), el])
      const el = h('div', { class: 'ml-tunes' }, [row('theme', theme.el), row('widthShort', width.el), row('fontSize', h('div', { class: 'ml-stepline' }, [stepper, reset])), row('shell', picker.el)])
      const sync = () => {
        theme.set(app.settings.theme)
        width.set(app.view.textWidth)
        picker.set(app.settings.shell)
        size.textContent = Markloupe.fontPercent(app.settings.fontSize)
        const same = app.settings.fontSize === Markloupe.DEFAULTS.fontSize
        if (same && document.activeElement === reset) stepper.firstChild.focus() // 按鈕隱藏後焦點不能掉到頁面上
        reset.classList.toggle('ml-gone', same)
      }
      sync()
      return { el, sync }
    }

    /** 「這一節」的標題與動作：跟著讀到的地方換 */
    section(after) {
      const [before] = t('thisSection', '\n').split('\n')
      const name = h('b', {})
      const tiles = this.tiles(() => this.actions().section, after)
      const sync = () => {
        name.textContent = this.heading?.dataset.mlText ?? ''
        tiles.sync()
      }
      sync()
      return { el: h('div', {}, [h('div', { class: 'ml-group' }, [before, name]), tiles.el]), sync }
    }

    /** 「文件編碼」：不是 UTF-8 的本機文件才出現 */
    encoding(after) {
      const tiles = this.tiles(() => this.actions().encoding, after)
      const el = h('div', {}, [this.group(t('encoding')), tiles.el])
      const sync = () => {
        el.hidden = !this.app.canPickEncoding
        tiles.sync()
      }
      sync()
      return { el, sync }
    }

    page(...parts) {
      return { els: parts.map(p => p.el ?? p), sync: () => parts.forEach(p => p.sync?.()) }
    }

    /** @param {string[]} [only] 介面自己已經有按鈕的動作不重複放：只列這幾個 */
    lookPage(after, only) {
      return this.page(this.look(), this.group(t('wholeDoc')), this.tiles(() => this.actions().doc.filter(a => !only || only.includes(a.id)), after), this.encoding(after))
    }

    outputPage(after) {
      const of = pick => this.tiles(() => pick(this.actions()), after)
      return this.page(
        this.group(t('copyMenu')), of(A => [...A.copy, ...A.section.filter(a => a.id === 'sectionCopy' || a.id === 'sectionLink')]),
        this.group(t('toolExport')), of(A => A.export),
        this.group(t('toolPrint')), of(A => [...A.print, ...A.section.filter(a => a.id === 'printSection')]),
      )
    }

    allPage(after) {
      const of = pick => this.tiles(() => pick(this.actions()), after)
      return this.page(
        this.look(), this.section(after),
        this.group(t('wholeDoc')), of(A => A.doc), this.encoding(after),
        this.group(t('copyMenu')), of(A => A.copy),
        this.group(t('toolExport')), of(A => A.export),
        this.group(t('toolPrint')), of(A => A.print),
      )
    }

    /* ---------- 各介面都有的按鈕 ---------- */
    /** 「N 處改動」：沒有改動時只是看不見，出現時不推開旁邊的按鈕 */
    changesButton() {
      const text = h('span', {})
      const b = h('button', { class: 'ml-button ml-lit ml-changes', type: 'button', title: t('changesCountTitle'), on: { click: () => this.app.nextChange() } }, [text, icon('arrow-down')])
      const sync = () => {
        const n = this.app.changeMarks.size
        Markloupe.swapLabel(text, t('changesCount', String(n)), [t('changesCount', '999')])
        b.setAttribute('aria-label', `${text.textContent}. ${t('changesCountTitle')}`)
        b.classList.toggle('ml-gone', !n)
      }
      sync()
      this.countButtons.push(sync)
      return b
    }

    syncChanges() {
      for (const sync of this.countButtons) sync()
    }

    /** 回到頂部：捲動前看不見、點不到、鍵盤也移不到，但保留位置（見 shell.css 的 .ml-scrolled） */
    topButton(cls = 'ml-x') {
      return h('button', { class: `${cls} ml-lit ml-up`, type: 'button', title: t('toolTopTitle'), attrs: { 'aria-label': t('toolTopTitle') }, on: { click: () => this.app.scrollTop() } }, [icon('arrow-up')])
    }

    /** 目前讀到哪裡：文件 › 章節；原始文字模式為檔名 */
    where() {
      const el = h('span', { class: 'ml-where' })
      const sync = () => {
        const first = this.app.article.querySelector('h1')?.dataset.mlText || document.title
        const now = this.heading?.dataset.mlText
        const parts = this.app.isRaw ? [t('toolRaw'), this.app.fileName] : now && now !== first ? [first, now] : [first]
        if (el.mlText === parts.join('\n')) return
        el.mlText = parts.join('\n')
        el.title = parts.at(-1)
        el.replaceChildren(...parts.map((text, i) => h('span', { class: i === parts.length - 1 ? 'ml-where-sec' : 'ml-where-doc', text })))
      }
      sync()
      return { el, sync }
    }

    /* ---------- 搜尋：章節、功能、檔案、最近一起找 ---------- */
    /** @returns {Array<[group: string, Array<{label: string, sub?: string, icon: string, key?: string, on?: boolean, run?: () => void, href?: string, el?: Element}>]>} 最符合的一組在前；el：結果指向的標題或表格 */
    find(q) {
      const { app } = this
      const { toc, files, recent } = app.panel
      const commands = [...Object.values(this.actions()).flat(), ...this.tableActions()].filter(a => !a.busy && !a.disabled)
      const groups = [
        [t('searchHeadings'), toc.items.map((it, i) => ({ label: it.heading.dataset.mlText, icon: 'section', item: i, el: it.heading, run: () => toc.go(it), s: best(q, it.text) }))],
        [t('tabDo'), commands.map(a => ({ ...a, s: best(q, a.label, a.words) }))],
        ...(files ? [[t('tabFiles'), files.loaded().map(f => ({ label: f.name, sub: f.dir, icon: 'file', on: f.current, href: f.url, s: best(q, f.name, f.dir) }))]] : []),
        ...(recent ? [[t('tabRecent'), recent.entries().map(e => ({ label: e.name, sub: e.where, icon: 'clock', on: e.current, href: e.url, s: best(q, e.name, e.where) }))]] : []),
      ]
        .map(([name, list]) => [name, list.filter(x => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 7)])
        .filter(([, list]) => list.length)
      for (const x of groups.flatMap(([, list]) => list)) if (x.item !== undefined) x.sub = toc.parentOf(x.item)?.heading.dataset.mlText
      return groups.sort((a, b) => b[1][0].s - a[1][0].s)
    }
  }

  const encodingChoices = app =>
    ['auto', ...Markloupe.ENCODINGS].map(choice => ({ choice, name: Markloupe.encodingName(choice), on: (app.encodingChoice ?? 'auto') === choice, run: () => app.setEncoding(choice) }))

  /** 文件編碼的選單，目前的值打勾 */
  Markloupe.openEncodingMenu = function (anchor, app) {
    const items = encodingChoices(app).map(e => ({ label: e.name, checked: e.on, fn: e.run }))
    Markloupe.openMenu({ anchor, items, radio: true, label: t('encoding') })
  }

  /** 主題的選單，目前的值打勾 */
  Markloupe.openThemeMenu = function (anchor, current, setTheme) {
    const items = Markloupe.THEME_ORDER.map(theme => ({ label: themeName(theme), icon: Markloupe.THEME_LABELS[theme][0], checked: theme === current, fn: () => setTheme(theme) }))
    Markloupe.openMenu({ anchor, items, radio: true, label: t('themeMenu') })
  }
})()
