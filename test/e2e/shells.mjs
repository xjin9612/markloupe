// 三種介面：搜尋框、工具列、側邊標籤的操作、切換與升級提示
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { act, check, ctx, inContentScript, openDoc, opened, pageUntil, root, run, sw, until, visible, work } from './harness.mjs'

const SHELLS = ['entry', 'toolbar', 'tabs']
const demo = pathToFileURL(join(root, 'docs/demo.md')).href
const use = shell => sw.evaluate(v => Markloupe.saveSettings({ shell: v }), shell)
const mode = pg => pg.evaluate(() => document.documentElement.dataset.mlPanel ?? '')
/** 新分頁，沒有這個分頁先前的狀態 */
async function openWith(shell, url = demo, size = { width: 1440, height: 900 }) {
  await use(shell)
  const pg = await ctx.newPage()
  await pg.setViewportSize(size)
  await pg.close()
  const doc = await openDoc(url)
  await doc.setViewportSize(size)
  await doc.evaluate(() => sessionStorage.clear())
  await doc.reload()
  await doc.waitForSelector('#ml-root .markdown-body h1')
  await doc.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation-duration: .01s !important; }' })
  await doc.bringToFront()
  return doc
}
const long = join(work, 'shells.md')
writeFileSync(
  long,
  `# 介面\n\n${Array.from({ length: 40 }, (_, i) => `## 第 ${i} 節\n\n${'這一段文字會隨欄寬折行，用來確認換介面之後正在讀的那一行還在。'.repeat(6)}\n\n- [ ] 任務 ${i}\n`).join('\n')}\n| 項目 | 值 |\n|---|---|\n${Array.from({ length: 6 }, (_, i) => `| 列${i} | ${i} |`).join('\n')}\n`,
)
const longUrl = pathToFileURL(long).href

await run(async () => {
  await check('預設是搜尋框：寬視窗把面板停在左邊，1200px 以下收起；設定可以預設隱藏', async () => {
    assert.equal(await sw.evaluate(() => Markloupe.DEFAULTS.shell), 'entry')
    for (const [width, want] of [[1440, 'side'], [1100, ''], [420, '']]) {
      const pg = await openWith('entry', demo, { width, height: 900 })
      try {
        assert.equal(await mode(pg), want, `${width}px`)
        assert.equal(await visible(pg, '.ml-cap'), want === '', `${width}px`)
      } finally {
        await pg.close()
      }
    }
    await sw.evaluate(() => Markloupe.saveSettings({ tocHidden: true }))
    const pg = await openWith('entry')
    try {
      assert.equal(await mode(pg), '')
    } finally {
      await pg.close()
      await sw.evaluate(() => Markloupe.saveSettings({ tocHidden: false }))
    }
  })

  await check('搜尋框：點開是目錄與功能並排的面板；選了就收起、Esc 與點旁邊都關閉，焦點回到搜尋框；可固定在側邊', async () => {
    const pg = await openWith('entry', demo, { width: 1100, height: 800 })
    const focused = sel => pg.evaluate(s => document.activeElement.matches(s), sel)
    try {
      assert.match(await pg.textContent('.ml-cap'), /Release Plan/)
      await pg.click('.ml-cap')
      assert.equal(await mode(pg), 'float')
      assert.ok(await focused('.ml-ask-input'))
      assert.ok((await visible(pg, '.ml-toc-nav')) && (await visible(pg, '.ml-page [data-act=exportDocx]')), '目錄與功能同時看得到')
      // Tab 留在面板裡
      for (let i = 0; i < 80; i++) await pg.keyboard.press('Tab')
      assert.ok(await focused('#ml-panel *'))
      await pg.keyboard.press('Escape')
      assert.equal(await mode(pg), '')
      assert.ok(await focused('.ml-cap'))
      await pg.keyboard.press('/')
      await pg.mouse.click(5, 600)
      assert.equal(await mode(pg), '', '點旁邊')
      await pg.keyboard.press('/')
      await pg.click('.ml-toc-list a:text("Rollback")')
      assert.equal(await mode(pg), '', '選了章節')
      await pg.waitForFunction(() => document.querySelector('.ml-cap').textContent.includes('Rollback'))
      // 固定在側邊，重新整理後保留
      await pg.keyboard.press('/')
      await pg.click('.ml-pin')
      assert.equal(await mode(pg), 'side')
      assert.equal(await visible(pg, '.ml-cap'), false)
      await pg.reload()
      await pg.waitForSelector('#ml-root .markdown-body h1')
      assert.equal(await mode(pg), 'side')
      await pg.keyboard.press('t')
      assert.equal(await mode(pg), '')
    } finally {
      await pg.close()
    }
  })

  await check('搜尋框：短的提示顯示在搜尋框裡，放不下或面板開著時在底部', async () => {
    const pg = await openWith('entry', demo, { width: 1100, height: 800 })
    const place = () =>
      pg.evaluate(() => {
        const r = document.querySelector('.ml-toast.show')?.getBoundingClientRect()
        return r && [r.top < 100 ? '上' : '下', document.querySelector('.ml-cap').classList.contains('ml-talk')]
      })
    try {
      await pg.keyboard.press('w')
      assert.deepEqual(await place(), ['上', true])
      await pg.keyboard.press('/')
      assert.deepEqual(await place(), ['下', false], '面板開著')
      await pg.keyboard.press('Escape')
      assert.deepEqual(await place(), ['上', true])
      await pg.waitForFunction(() => !document.querySelector('.ml-toast').classList.contains('show'))
      assert.equal(await pg.evaluate(() => document.querySelector('.ml-cap').classList.contains('ml-talk')), false, '提示收起後恢復')
      await pg.setViewportSize({ width: 340, height: 700 })
      await pg.keyboard.press('f')
      await pg.keyboard.press('f')
      await pg.locator('.markdown-body input.ml-task-box').first().click()
      await pg.waitForSelector('.ml-toast.show button')
      const [bar, toast] = await pg.evaluate(() => ['.ml-toast-time', '.ml-toast'].map(q => document.querySelector(q).getBoundingClientRect().toJSON()))
      assert.ok(Math.abs(bar.bottom - toast.bottom) <= 2 && bar.left >= toast.left, '剩下的時間畫在提示裡')
      const over = await pg.evaluate(() => {
        const t = document.querySelector('.ml-toast')
        return t.scrollWidth > t.clientWidth + 1
      })
      assert.equal(over, false, '文字沒有被截斷')
    } finally {
      await pg.close()
    }
  })

  await check('搜尋框：提示顯示在裡面時，按下去照樣打開；提示的按鈕仍可按', async () => {
    const pg = await openWith('entry', demo, { width: 1100, height: 800 })
    try {
      const press = async () => {
        await pg.waitForSelector('.ml-toast.show.ml-in-host')
        const b = await pg.locator('.ml-cap').boundingBox()
        await pg.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
      }
      await pg.keyboard.press('w')
      await press()
      assert.equal(await mode(pg), 'float')
      await pg.keyboard.press('Escape')
      await inContentScript(pg, "Markloupe.toast('提示', [{ label: '按鈕', fn: () => (document.documentElement.dataset.pressed = '1') }])")
      await pg.waitForSelector('.ml-toast.show.ml-in-host')
      await pg.click('.ml-toast button')
      assert.equal(await pg.evaluate(() => document.documentElement.dataset.pressed), '1')
      assert.equal(await mode(pg), '')
      // 滑鼠停在文字上時不倒數，移開才收起
      await pg.mouse.move(5, 700)
      await inContentScript(pg, "Markloupe.toast('讀久一點', [{ label: '復原', fn() {} }], 900)")
      const text = await pg.locator('.ml-toast.show.ml-in-host span').boundingBox()
      await pg.mouse.move(text.x + 4, text.y + 4)
      await pg.waitForTimeout(1600)
      assert.equal(await pg.locator('.ml-toast.show').count(), 1)
      await pg.mouse.move(5, 700)
      await pg.waitForFunction(() => !document.querySelector('.ml-toast.show'), null, { timeout: 3000 })
    } finally {
      await pg.close()
    }
  })

  await check('面板蓋在內文上時，提示仍在最上面；換介面存不起來時，畫面換回原本的介面', async () => {
    const pg = await openWith('entry', demo, { width: 420, height: 800 })
    try {
      await pg.click('.ml-cap')
      assert.equal(await mode(pg), 'float')
      await inContentScript(pg, "Markloupe.toast('無法儲存')")
      const top = () => pg.evaluate(() => {
        const r = document.querySelector('.ml-toast.show').getBoundingClientRect()
        return !!document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('.ml-toast')
      })
      assert.equal(await top(), true)
      await sw.evaluate(() => {
        self.realSet = chrome.storage.local.set
        chrome.storage.local.set = () => Promise.reject(new Error('QUOTA_BYTES'))
      })
      // 存檔很快就失敗：在同一個工作裡確認真的換過
      await inContentScript(pg, "Markloupe.app.setShell('tabs'); document.documentElement.dataset.was = document.documentElement.dataset.mlShell")
      assert.equal(await pg.evaluate(() => document.documentElement.dataset.was), 'tabs')
      await pg.waitForFunction(() => document.documentElement.dataset.mlShell === 'entry', null, { timeout: 5000 })
    } finally {
      await sw.evaluate(() => self.realSet && (chrome.storage.local.set = self.realSet))
      await pg.close()
    }
  })

  await check('面板蓋在內文上時，按 Tab 到得了提示上的「復原」，再按就回到面板', async () => {
    for (const [shell, open, want] of [['entry', '.ml-cap', 'float'], ['toolbar', '.ml-tool-side', 'slide']]) {
      const pg = await openWith(shell, demo, { width: 420, height: 800 })
      const at = () => pg.evaluate(() => { const a = document.activeElement; return a.closest('.ml-toast') ? '提示' : a.closest('.ml-panel') ? '面板' : '外面' })
      try {
        await sw.evaluate(() => chrome.storage.local.set({ [Markloupe.RECENT_KEY]: [{ url: 'file:///d/x1.md', title: 'x1', at: 1 }] }))
        await pg.locator(open).first().click()
        assert.equal(await mode(pg), want)
        await pg.click('.ml-side-tabs button:has-text("最近")')
        await pg.focus('.ml-recent-head button')
        await pg.keyboard.press('Enter')
        await pg.waitForSelector('.ml-toast.show button')
        const visited = new Set()
        for (let i = 0; i < 30 && (await at()) !== '提示'; i++) {
          visited.add(await at())
          await pg.keyboard.press('Tab')
        }
        assert.equal(await at(), '提示', `${shell}：${[...visited]}`)
        assert.deepEqual([...visited], ['面板'])
        await pg.keyboard.press('Tab')
        assert.equal(await at(), '面板')
        await pg.keyboard.press('Shift+Tab')
        assert.equal(await at(), '提示')
        await pg.keyboard.press('Enter')
        await until(async () => (await sw.evaluate(async () => (await chrome.storage.local.get(Markloupe.RECENT_KEY))[Markloupe.RECENT_KEY])).some(e => e.title === 'x1'))
      } finally {
        await sw.evaluate(() => chrome.storage.local.remove(Markloupe.RECENT_KEY))
        await pg.close()
      }
    }
  })

  await check('換介面再換回來，提示的暫停只綁一次', async () => {
    const pg = await openWith('entry', demo, { width: 1100, height: 800 })
    try {
      const count = await inContentScript(pg, `(() => {
        const cap = document.querySelector('.ml-cap'), add = cap.addEventListener
        let n = 0
        cap.addEventListener = function (type, ...rest) { if (type === 'mouseenter') n++; return add.call(this, type, ...rest) }
        for (const shell of ['toolbar', 'entry', 'toolbar', 'entry']) { Markloupe.app.ui.use(shell); Markloupe.toast('提示') }
        return n
      })()`)
      assert.ok(count <= 1, `綁了 ${count} 次`)
    } finally {
      await pg.close()
    }
  })

  await check('減少動態：三種面板與選單都直接出現；平常有動畫', async () => {
    // 記下播放過的動畫：動畫很短，查看當下的狀態可能已經播完
    const watch = pg => pg.evaluate(() => {
      window.mlMoved = []
      window.mlMoving ??= document.addEventListener('animationstart', e => window.mlMoved.push(e.animationName), true) ?? true
    })
    const moved = pg => pg.evaluate(() => [...new Set(window.mlMoved)].filter(n => ['ml-grow', 'ml-slide', 'ml-rise', 'ml-pop'].includes(n)))
    const targets = { 'ml-grow': '.ml-panel', 'ml-slide': '.ml-panel', 'ml-rise': '.ml-panel', 'ml-pop': '.ml-menu, .ml-pop' }
    for (const [shell, width, name, open] of [
      ['entry', 800, 'ml-grow', pg => pg.keyboard.press('/')],
      ['toolbar', 800, 'ml-slide', pg => pg.keyboard.press('t')],
      ['tabs', 420, 'ml-rise', pg => pg.keyboard.press('/')],
      ['toolbar', 1440, 'ml-pop', pg => pg.click('.ml-tool-theme')],
      ['toolbar', 1440, 'ml-pop', pg => pg.click('.ml-tool-output')],
    ]) {
      await use(shell)
      const pg = await openDoc(demo)
      try {
        await pg.setViewportSize({ width, height: 800 })
        // 縮窄後面板才收起；還開著時按下去只移動焦點，沒有打開的動畫
        if (width < 1200) await pg.waitForFunction(() => !document.documentElement.dataset.mlPanel)
        for (const [reducedMotion, want] of [['no-preference', [name]], ['reduce', []]]) {
          await pg.emulateMedia({ reducedMotion })
          await watch(pg)
          await open(pg)
          await pg.locator(targets[name]).filter({ visible: true }).first().waitFor()
          if (want.length) await until(async () => (await moved(pg)).length).catch(() => {})
          else await pg.waitForTimeout(300)
          assert.deepEqual(await moved(pg), want, `${shell} ${name} ${reducedMotion}，面板：${await mode(pg)}`)
          await pg.keyboard.press('Escape')
          await pg.waitForTimeout(300)
        }
      } finally {
        await pg.close()
      }
    }
  })

  await check('選單從按下的地方展開：往下開從上緣，往上開從下緣，右鍵選單從滑鼠的位置', async () => {
    const pg = await openWith('toolbar', demo, { width: 1440, height: 460 })
    const origin = () => pg.evaluate(() => {
      const el = document.querySelector('.ml-menu')
      const [x, y] = getComputedStyle(el).transformOrigin.split(' ').map(parseFloat)
      return { x: x + parseFloat(el.style.left), y: y + parseFloat(el.style.top), height: el.offsetHeight, top: parseFloat(el.style.top) }
    })
    try {
      const button = pg.locator('.ml-table-copy').first()
      for (const [bottom, edge] of [[120, 'top'], [450, 'bottom']]) {
        await button.evaluate((el, bottom) => scrollBy(0, el.getBoundingClientRect().bottom - bottom), bottom)
        await pg.waitForTimeout(200)
        await button.click()
        const [o, b] = [await origin(), await button.boundingBox()]
        assert.ok(Math.abs(o.x - (b.x + b.width / 2)) < 1, `${edge}：${o.x}`)
        assert.ok(Math.abs(o.y - (edge === 'top' ? o.top : o.top + o.height)) < 1, `${edge}：${JSON.stringify(o)}`)
        assert.equal(o.top > b.y, edge === 'top')
        await pg.keyboard.press('Escape')
      }
      await pg.click('.ml-side-tabs button:has-text("檔案")')
      const dir = await pg.locator('.ml-files-dir > button').first().boundingBox()
      await pg.mouse.click(dir.x + 40, dir.y + 10, { button: 'right' })
      const o = await origin()
      assert.ok(Math.abs(o.x - dir.x - 40) < 1 && Math.abs(o.y - dir.y - 10) < 1, JSON.stringify(o))
    } finally {
      await pg.close()
    }
  })

  await check('側邊標籤：拉開的抽屜把內文讓開，再按一次收起；方向鍵移動；窄視窗從下方拉上來', async () => {
    const pg = await openWith('tabs')
    const tab = k => pg.click(`.ml-rail-tab[data-tab=${k}]`)
    const expanded = () => pg.$$eval('.ml-rail-tab[aria-expanded=true]', els => els.map(e => e.dataset.tab).join())
    try {
      assert.equal(await mode(pg), 'drawer')
      assert.equal(await expanded(), 'toc')
      const clear = () => pg.evaluate(() => document.querySelector('.ml-main').getBoundingClientRect().right <= document.querySelector('.ml-panel').getBoundingClientRect().left + 1)
      assert.ok(await clear(), '內文不被蓋住')
      await tab('output')
      assert.ok(await visible(pg, '.ml-page [data-act=exportEmbed]'))
      assert.equal(await expanded(), 'output')
      await tab('output')
      assert.equal(await mode(pg), '')
      assert.equal(await expanded(), '')
      await pg.focus('.ml-rail-tab[data-tab=toc]')
      await pg.keyboard.press('ArrowUp')
      assert.equal(await pg.evaluate(() => document.activeElement.dataset.tab), 'output', '繞到最後一個')
      await pg.keyboard.press('t')
      assert.equal(await expanded(), 'output', 't 拉開上次的標籤')
      await pg.setViewportSize({ width: 420, height: 800 })
      await pg.waitForFunction(() => document.documentElement.dataset.mlPanel === '')
      await tab('look')
      assert.equal(await mode(pg), 'sheet')
      await opened(pg, '.ml-panel')
      const [sheet, rail] = [await pg.locator('.ml-panel').boundingBox(), await pg.locator('.ml-rail').boundingBox()]
      assert.ok(sheet.y > 200 && Math.abs(sheet.y + sheet.height - rail.y) <= 1, JSON.stringify([sheet, rail]))
      await pg.keyboard.press('Escape')
      assert.equal(await mode(pg), '')
    } finally {
      await pg.close()
    }
  })

  await check('三種介面的功能相同：動作一個都不少，窄視窗也是', async () => {
    const reach = {
      entry: async (pg, seen) => {
        await pg.keyboard.press('/')
        if (await pg.locator('.ml-side-tabs [data-v=do]').count()) await pg.click('.ml-side-tabs [data-v=do]')
        await seen()
      },
      toolbar: async (pg, seen) => {
        for (const id of ['layout', 'output']) {
          await pg.click(`.ml-tool-${id}`)
          await seen()
          await pg.keyboard.press('Escape')
        }
      },
      tabs: async (pg, seen) => {
        for (const id of ['look', 'output']) {
          if (!(await pg.locator(`.ml-rail-tab[data-tab=${id}][aria-expanded=true]`).count())) await pg.click(`.ml-rail-tab[data-tab=${id}]`)
          await seen()
        }
      },
    }
    const want = ['copyContent', 'copyLocation', 'exportDocx', 'exportEmbed', 'exportLinked', 'foldAll', 'fontLarger', 'fontSmaller', 'printAll', 'printSection', 'printWithToc', 'sectionCopy', 'sectionLink', 'unfoldAll']
    for (const width of [1440, 420]) {
      for (const shell of SHELLS) {
        const pg = await openWith(shell, demo, { width, height: 900 })
        try {
          const ids = new Set()
          let picks = 0
          await reach[shell](pg, async () => {
            for (const id of await pg.$$eval('#ml-root [data-act]', els => els.filter(e => e.offsetParent).map(e => e.dataset.act))) ids.add(id)
            picks = Math.max(picks, await pg.locator('.ml-pick:visible').count())
          })
          assert.deepEqual(want.filter(id => !ids.has(id)), [], `${shell} ${width}px 缺少的動作`)
          assert.equal(picks, 3, `${shell} ${width}px 的介面選項`)
          const wide = await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
          assert.ok(wide <= 0, `${shell} ${width}px 橫向溢出`)
        } finally {
          await pg.close()
        }
      }
    }
  })

  await check('頁面的捲軸從上方的列底下開始，專注模式從最上面開始', async () => {
    const pg = await openWith('entry', demo, { width: 1100, height: 800 })
    // 頁面捲軸的樣式來自 body：body 有捲軸樣式時，Chrome 不看 html 的
    const start = () => pg.evaluate(() => parseFloat(getComputedStyle(document.body, '::-webkit-scrollbar-track').marginTop))
    const bar = () => pg.evaluate(() => [...document.querySelectorAll('.ml-strip, .ml-toolbar')].find(e => e.checkVisibility())?.offsetHeight ?? 0)
    try {
      for (const shell of SHELLS) {
        await use(shell)
        await pg.waitForFunction(s => document.documentElement.dataset.mlShell === s, shell)
        const height = await bar()
        assert.equal(height > 0, shell !== 'tabs', shell)
        assert.equal(await start(), height, shell)
      }
      await use('toolbar')
      await pageUntil(pg, () => document.documentElement.dataset.mlShell === 'toolbar', 5000)
      await pg.keyboard.press('f')
      await pageUntil(pg, () => document.documentElement.classList.contains('ml-focus'), 5000)
      assert.equal(await start(), 0)
    } finally {
      await pg.close()
    }
  })

  await check('換介面：正在讀的那一行留在原處，不被上方的列蓋住；來回換很多次也不會越差越多；摺疊與篩選保留', async () => {
    const pg = await openWith('tabs', longUrl)
    /** 內容上緣那一行：原文行號與距離 */
    const line = () =>
      pg.evaluate(() => {
        const top = Math.max(0, ...[...document.querySelectorAll('.ml-toolbar, .ml-strip')].map(e => e.getBoundingClientRect().bottom))
        const el = [...document.querySelectorAll('.markdown-body > [data-ml-line]')].find(e => e.getBoundingClientRect().bottom > top)
        const r = el.getBoundingClientRect()
        return +el.dataset.mlLine + Math.max(0, (top - r.top) / r.height) * (el.dataset.mlEnd - el.dataset.mlLine)
      })
    const change = async shell => {
      await use(shell)
      await pageUntil(pg, `document.documentElement.dataset.mlShell === '${shell}'`)
    }
    try {
      await pg.locator('.ml-table-filter').fill('列3')
      await pg.evaluate(() => document.querySelectorAll('.markdown-body > h2')[2].querySelector('.ml-fold').click())
      await pg.evaluate(() => {
        const el = document.querySelectorAll('.markdown-body > p')[20]
        scrollTo(0, scrollY + el.getBoundingClientRect().top + 40)
      })
      const before = await line()
      for (let i = 0; i < 9; i++) await change(SHELLS[i % 3])
      assert.ok(Math.abs((await line()) - before) < 0.15, `${before} → ${await line()}`)
      assert.equal(await pg.locator('.ml-folded').count(), 1)
      assert.equal(await pg.locator('.ml-table tbody tr:not([hidden])').count(), 1)
      // 原始文字也一樣
      await pg.evaluate(() => document.activeElement.blur()) // 離開篩選框
      await pg.keyboard.press('r')
      const raw = () => pg.evaluate(() => {
        const top = Math.max(0, ...[...document.querySelectorAll('.ml-toolbar, .ml-strip')].map(e => e.getBoundingClientRect().bottom))
        return +[...document.querySelectorAll('.ml-src-line')].find(e => e.getBoundingClientRect().bottom > top + 5).dataset.n
      })
      const at = await raw()
      for (const s of ['toolbar', 'entry', 'tabs', 'toolbar', 'tabs']) await change(s)
      assert.equal(await raw(), at)
    } finally {
      await pg.close()
    }
  })

  await check('在「版面」裡換介面：新的介面停在同一個地方，其他分頁同步；設定記住', async () => {
    const other = await openWith('toolbar')
    const pg = await openWith('toolbar')
    try {
      await pg.click('.ml-tool-layout')
      for (const shell of ['entry', 'tabs', 'toolbar', 'tabs', 'entry']) {
        await pg.click(`.ml-pick[data-shell=${shell}]:visible`)
        assert.equal(await pg.evaluate(() => document.documentElement.dataset.mlShell), shell)
        assert.equal(await pg.evaluate(() => document.activeElement.dataset.shell), shell, `${shell}：焦點在目前的介面上`)
        assert.ok(await pg.evaluate(() => document.activeElement.checkVisibility()), shell)
        await pageUntil(other, `document.documentElement.dataset.mlShell === '${shell}'`)
      }
      await until(async () => (await sw.evaluate(() => Markloupe.loadSettings())).shell === 'entry')
    } finally {
      await pg.close()
      await other.close()
    }
  })

  await check('從 2.0 以前的版本更新：維持工具列，第一次開啟文件時提示一次；2.0 之後的更新不改', async () => {
    await use('tabs')
    await sw.evaluate(() => keepToolbar('2.0.0'))
    assert.equal((await sw.evaluate(() => Markloupe.loadSettings())).shell, 'tabs')
    await sw.evaluate(() => chrome.storage.sync.clear())
    await sw.evaluate(() => keepToolbar('1.14.0'))
    assert.equal((await sw.evaluate(() => Markloupe.loadSettings())).shell, 'toolbar')
    const pg = await openDoc(demo)
    try {
      const notice = pg.locator('.ml-notice', { hasText: '三種介面' })
      await notice.waitFor()
      await notice.locator('button:text("看看其他介面")').click()
      assert.equal(await notice.count(), 0)
      assert.equal(await pg.evaluate(() => document.activeElement.dataset.shell), 'toolbar', '打開版面並停在目前的介面')
      const next = await openDoc(demo)
      await next.waitForTimeout(500)
      assert.equal(await next.locator('.ml-notice').count(), 0, '只提示一次')
      await next.close()
    } finally {
      await pg.close()
    }
  })

  await check('從舊版更新：其他電腦同步過來的介面與設定保留，不提示；雲端沒有介面設定時維持工具列', async () => {
    const KEY = 'markloupe:settings'
    /** 雲端是其他電腦寫的 remote，本機是舊版留下、沒有這幾個鍵的設定，然後更新 */
    const update = async remote => {
      await sw.evaluate(async ([key, remote]) => {
        await Markloupe.setSyncEnabled(false)
        await chrome.storage.local.remove(Markloupe.SHELL_NOTICE_KEY)
        await chrome.storage.sync.set({ [key]: { ...remote, _from: 'other-computer' } })
        const local = await Markloupe.loadSettings()
        for (const k of ['shell', 'singleKeys']) delete local[k]
        await chrome.storage.local.set({ [key]: local, [Markloupe.SYNC_FLAG_KEY]: true })
        await onUpdated('1.13.0')
        await new Promise(done => setTimeout(done, 1200)) // 合併的上傳在一秒內完成
      }, [KEY, remote])
      return sw.evaluate(async key => {
        const pick = ({ shell, singleKeys }) => ({ shell, singleKeys })
        const notice = (await chrome.storage.local.get(Markloupe.SHELL_NOTICE_KEY))[Markloupe.SHELL_NOTICE_KEY] === true
        return { local: pick(await Markloupe.loadSettings()), cloud: pick((await chrome.storage.sync.get(key))[key]), notice }
      }, KEY)
    }
    try {
      for (const shell of ['tabs', 'entry']) {
        const want = { shell, singleKeys: false }
        assert.deepEqual(await update(want), { local: want, cloud: want, notice: false })
      }
      const want = { shell: 'toolbar', singleKeys: false }
      assert.deepEqual(await update({ singleKeys: false }), { local: want, cloud: want, notice: true })
    } finally {
      await sw.evaluate(async () => {
        await chrome.storage.local.remove(Markloupe.SHELL_NOTICE_KEY)
        await chrome.storage.sync.clear()
        await Markloupe.saveSettings({ singleKeys: true })
      })
    }
  })

  await check('引用與清單裡的標題：不能摺疊，其他章節動作照常', async () => {
    const file = join(work, 'nested-heading.md')
    writeFileSync(file, `# 文件\n\n> ## 引用標題\n>\n> 內容\n\n${'段落\n\n'.repeat(60)}`)
    const pg = await openWith('toolbar', pathToFileURL(file).href)
    try {
      const found = async q => {
        await pg.fill('.ml-ask-input', q)
        return pg.$$eval('#ml-hits [role=option] .ml-row-name', els => els.map(e => e.textContent))
      }
      assert.ok((await found('這一節')).includes('摺疊這一節'))
      await pg.fill('.ml-ask-input', '')
      await pg.click('.ml-toc-list a:text("引用標題")')
      const names = await found('這一節')
      assert.ok(!names.includes('摺疊這一節') && names.includes('複製這一節'), names.join('、'))
    } finally {
      await pg.close()
    }
  })

  await check('原始文字：每種介面都能返回；目錄照樣可以跳章節', async () => {
    for (const shell of SHELLS) {
      const pg = await openWith(shell, longUrl)
      try {
        await pg.keyboard.press('r')
        await pg.click('.ml-toc-list a:text("第 20 節")')
        await pageUntil(pg, () => document.querySelector('.ml-toc-list li.active > a').textContent === '第 20 節')
        const top = await pg.evaluate(() => [...document.querySelectorAll('.ml-src-line')].find(e => e.textContent.startsWith('## 第 20 節')).getBoundingClientRect().top)
        assert.ok(top >= 0 && top < 120, `${shell}：${top}`)
        await pg.click(shell === 'toolbar' ? '.ml-tool-raw' : '.ml-back')
        assert.equal(await visible(pg, '.ml-body'), true, shell)
      } finally {
        await pg.close()
      }
    }
  })

  await check('原始文字加專注模式：返回與離開兩個按鈕維持原本的高度，不重疊', async () => {
    for (const shell of ['entry', 'tabs']) {
      for (const width of [1440, 820, 420]) {
        const pg = await openWith(shell, longUrl, { width, height: 800 })
        try {
          await pg.keyboard.press('r')
          const box = sel => pg.locator(sel).boundingBox()
          const { height } = await box('.ml-back')
          await pg.keyboard.press('f')
          const [back, exit] = [await box('.ml-back'), await box('.ml-focus-exit')]
          assert.equal(back.height, height, `${shell} ${width}px`)
          assert.ok(back.y >= exit.y + exit.height, `${shell} ${width}px：重疊`)
        } finally {
          await pg.close()
        }
      }
    }
  })

  await check('列印與匯出：不管哪一種介面都不印出介面，匯出檔不帶介面的樣式', async () => {
    for (const shell of SHELLS) {
      const pg = await openWith(shell)
      try {
        await pg.emulateMedia({ media: 'print' })
        const shown = await pg.$$eval('#ml-root > *, .ml-messages', els => els.filter(e => e.getClientRects().length).map(e => e.className))
        assert.deepEqual(shown, ['ml-main'], shell)
        assert.equal(await pg.evaluate(() => document.querySelector('.ml-body').getBoundingClientRect().left), 0, `${shell}：內文不留側邊的寬度`)
      } finally {
        await pg.close()
      }
    }
    const pg = await openWith('toolbar')
    try {
      const [dl] = await Promise.all([pg.waitForEvent('download'), act(pg, 'exportLinked')])
      const { readFileSync } = await import('node:fs')
      assert.ok(!readFileSync(await dl.path(), 'utf8').includes('.ml-toolbar'))
    } finally {
      await pg.close()
    }
  })
})
