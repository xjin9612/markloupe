// 側邊欄（目錄、檔案、最近）、分頁各自的狀態、窄螢幕
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { check, ctx, fontOf, gotoPopup, inContentScript, localUrl, openDoc, opened, page, pageUntil, popupPage, root, run, shotDir, sw, until, visible, widthOf, work } from './harness.mjs'

await run(async () => {
  /* ---------- 目錄與分頁獨立 ---------- */
  const page2 = await openDoc()
  await check('側邊欄的按鈕收合；收合後工具列出現目錄按鈕，焦點接到那裡', async () => {
    assert.equal(await visible(page, '.ml-tool-side'), false, '側邊欄開著時工具列不顯示目錄按鈕')
    await page.click('.ml-shut')
    assert.equal(await visible(page, '.ml-panel'), false)
    assert.equal(await page.evaluate(() => document.activeElement.classList.contains('ml-tool-side')), true)
    const box = await page.locator('.ml-tool-side').boundingBox()
    assert.ok(box.x < 30 && box.y < 20, JSON.stringify(box))
    await page.screenshot({ path: join(shotDir, 'ml-toc-hidden.png') })
  })
  await check('收合目錄只影響目前分頁（不寫入全域設定）', async () => {
    assert.equal(await visible(page2, '.ml-panel'), true)
    assert.equal((await sw.evaluate(() => Markloupe.loadSettings())).tocHidden, false, '全域預設值不應改變')
  })
  await check('分頁狀態重新整理後保留', async () => {
    await page.reload()
    await pageUntil(page, () => !!document.querySelector('#ml-root .markdown-body h1')?.checkVisibility())
    assert.equal(await visible(page, '.ml-panel'), false)
    await page.keyboard.press('t')
    assert.equal(await visible(page, '.ml-panel'), true)
  })
  await check('寬度切換只影響目前分頁', async () => {
    await page.click('.ml-tool-layout')
    await page.click('.ml-pop [role=radio]:text-is("960")')
    assert.equal(await widthOf(page), '960px')
    await page.keyboard.press('Escape')
    assert.equal(await widthOf(page2), '1200px')
    assert.equal((await sw.evaluate(() => Markloupe.loadSettings())).textWidth, 1200, '全域預設值不應改變')
    await page.keyboard.press('w')
    assert.equal(await widthOf(page), 'none')
    await pageUntil(page, () => document.querySelector('.ml-toast.show')?.textContent === '寬度：滿版')
  })
  await check('工具列「版面」：列出全部寬度、標出目前值，鍵盤可操作，Esc 與點外面都會關閉', async () => {
    const btn = page.locator('.ml-tool-layout')
    const open = () => visible(page, '.ml-pop')
    const widths = pg => pg.$$eval('.ml-pop [role=radiogroup][aria-label=文字寬度] [role=radio]', els => els.map(e => [e.textContent, e.getAttribute('aria-checked')]))
    await btn.click()
    assert.equal(await btn.getAttribute('aria-expanded'), 'true')
    assert.deepEqual(await widths(page), [['滿版', 'true'], ['1600', 'false'], ['1200', 'false'], ['960', 'false']])
    // 方向鍵切換，立即套用
    await page.locator('.ml-pop [aria-label=文字寬度] [aria-checked=true]').focus()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    assert.equal(await widthOf(page), '1200px')
    assert.equal(await page.evaluate(() => document.activeElement.textContent), '1200', '焦點跟著選項')
    await page.keyboard.press('Escape')
    assert.equal(await open(), false)
    assert.equal(await page.evaluate(() => document.activeElement.classList.contains('ml-tool-layout')), true, '焦點回到按鈕')
    assert.equal(await btn.getAttribute('aria-expanded'), 'false')
    // 再按一次按鈕、點外面都會關閉
    await btn.click()
    await btn.click()
    assert.equal(await open(), false)
    await btn.click()
    await page.mouse.click(600, 700)
    assert.equal(await open(), false)
    // popup 設定的自訂寬度（不在預設選項中）列在最後
    await sw.evaluate(() => Markloupe.saveSettings({ textWidth: 1400 }))
    const cp = await openDoc()
    try {
      await cp.click('.ml-tool-layout')
      assert.deepEqual((await widths(cp)).at(-1), ['自訂', 'true'])
    } finally {
      await cp.close()
      await sw.evaluate(() => Markloupe.saveSettings({ textWidth: 1200 }))
    }
  })
  await check('主題即時同步所有分頁；版面設定不推送', async () => {
    await sw.evaluate(() => Markloupe.saveSettings({ theme: 'dark', textWidth: 960, tocHidden: true }))
    await pageUntil(page2, () => document.documentElement.dataset.mlTheme === 'dark', 3000)
    await pageUntil(page, () => document.documentElement.dataset.mlTheme === 'dark')
    assert.equal(await widthOf(page2), '1200px')
    assert.equal(await visible(page2, '.ml-panel'), true)
  })
  await check('新分頁套用新的預設值', async () => {
    const p3 = await openDoc()
    assert.equal(await widthOf(p3), '960px')
    assert.equal(await visible(p3, '.ml-panel'), false)
    await p3.screenshot({ path: join(shotDir, 'ml-dark.png') })
    await p3.close()
  })
  await sw.evaluate(() => Markloupe.saveSettings({ theme: 'auto', textWidth: 1200, tocHidden: false }))
  await check('字數只算文件內容，不含介面按鈕的文字', async () => {
    const file = join(work, 'stats.md')
    // 中文 4＋2＋2＋2 字，英文 const、a、1 共 3 個單字
    writeFileSync(file, '# 標題文字\n\n- [ ] 任務\n\n```js\nconst a = 1\n```\n\n| 甲乙 |\n| --- |\n| 丙丁 |\n')
    const sp = await openDoc(pathToFileURL(file).href)
    try {
      assert.match(await sp.textContent('.ml-toc-stats'), /^約 13 字/)
    } finally {
      await sp.close()
    }
  })
  await check('字級快捷鍵可到設定允許的 10 與 32；原始文字跟著字級縮放', async () => {
    const wait = px => until(async () => (await sw.evaluate(() => Markloupe.loadSettings())).fontSize === px)
    await page.bringToFront()
    try {
      await sw.evaluate(() => Markloupe.saveSettings({ fontSize: 28 }))
      await pageUntil(page, () => document.documentElement.style.getPropertyValue('--ml-font-size') === '28px')
      await page.keyboard.press('+')
      await wait(32)
      await page.keyboard.press('+')
      assert.equal(await fontOf(page), 32)
      await page.keyboard.press('r')
      assert.equal(await page.$eval('.ml-source-view', el => getComputedStyle(el).fontSize), '28px', '原始文字是內文的 .875 倍')
      await page.keyboard.press('r')
      await sw.evaluate(() => Markloupe.saveSettings({ fontSize: 12 }))
      await pageUntil(page, () => document.documentElement.style.getPropertyValue('--ml-font-size') === '12px')
      await page.keyboard.press('-')
      await wait(10)
    } finally {
      if (await page.evaluate(() => document.documentElement.classList.contains('ml-raw'))) await page.keyboard.press('r')
      await sw.evaluate(() => Markloupe.saveSettings({ fontSize: 16 }))
      await pageUntil(page, () => document.documentElement.style.getPropertyValue('--ml-font-size') === '16px')
    }
  })
  await check('字體大小：工具列選單與 +／-／0 鍵等比縮放整篇文件，所有分頁同步', async () => {
    const sizes = p =>
      p.evaluate(() => {
        const px = sel => getComputedStyle(document.querySelector(`.markdown-body ${sel}`)).fontSize
        return { p: px('p'), h1: px('h1'), pre: px('.ml-code pre'), fm: px('.ml-frontmatter dd'), td: px('td') }
      })
    const fontSize = async () => (await sw.evaluate(() => Markloupe.loadSettings())).fontSize
    try {
      assert.deepEqual(await sizes(page), { p: '16px', h1: '32px', pre: '13.6px', fm: '13px', td: '16px' })
      assert.equal(await fontOf(page), 16)
      await page.click('.ml-tool-layout')
      const percent = () => page.textContent('.ml-pop .ml-step b')
      assert.equal(await percent(), '100%')
      assert.equal(await visible(page, '.ml-pop [data-act=fontReset]'), false, '原本大小時不顯示重設')
      await page.click('.ml-pop [data-act=fontLarger]')
      await page.click('.ml-pop [data-act=fontLarger]')
      assert.equal(await percent(), '125%')
      assert.equal(await visible(page, '.ml-pop [data-act=fontReset]'), true)
      await page.keyboard.press('Escape')
      // 內文、標題、程式碼、表格以同一比例放大（1.25 倍）
      assert.deepEqual(await sizes(page), { p: '20px', h1: '40px', pre: '17px', fm: '16.25px', td: '20px' })
      assert.equal(await fontOf(page), 20)
      for (let i = 0; i < 20 && (await fontSize()) !== 20; i++) await page.waitForTimeout(50)
      assert.equal(await fontSize(), 20)
      await pageUntil(page2, () => document.documentElement.style.getPropertyValue('--ml-font-size') === '20px', 3000)
      assert.equal((await sizes(page2)).pre, '17px', '其他分頁同步縮放')
      // 快捷鍵：+ 與 = 放大一級，- 縮小一級，0 重設
      await page.keyboard.press('=')
      assert.equal(await fontOf(page), 24)
      await pageUntil(page, () => document.querySelector('.ml-toast.show')?.textContent === '字體大小：150%')
      await page.keyboard.press('-')
      await page.keyboard.press('-')
      assert.equal(await fontOf(page), 18)
      await page.keyboard.press('0')
      assert.deepEqual(await sizes(page), { p: '16px', h1: '32px', pre: '13.6px', fm: '13px', td: '16px' })
      // 寫入設定是非同步的：等全域設定回到 16
      for (let i = 0; i < 20 && (await fontSize()) !== 16; i++) await page.waitForTimeout(50)
      assert.equal(await fontSize(), 16)
    } finally {
      await sw.evaluate(() => Markloupe.saveSettings({ fontSize: 16 }))
    }
  })
  await check('Alt+Shift 快捷鍵：一般指令只作用於目前分頁，切換主題作用於所有分頁', async () => {
    // 呼叫背景程式真正的快捷鍵處理函式；沒有 tabs 權限拿不到網址，以「目前作用中的分頁」代表 page
    await page.bringToFront()
    const id = await sw.evaluate(async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0].id)
    const raw = p => p.evaluate(() => document.documentElement.classList.contains('ml-raw'))
    await sw.evaluate(tid => onCommand('toggle-raw', { id: tid }), id)
    await pageUntil(page, () => document.documentElement.classList.contains('ml-raw'))
    assert.equal(await raw(page2), false, '其他分頁不受影響')
    await sw.evaluate(tid => onCommand('toggle-raw', { id: tid }), id)
    await pageUntil(page, () => !document.documentElement.classList.contains('ml-raw'))
    await sw.evaluate(tid => onCommand('cycle-theme', { id: tid }), id)
    try {
      assert.equal((await sw.evaluate(() => Markloupe.loadSettings())).theme, 'light')
      await pageUntil(page2, () => document.documentElement.dataset.mlTheme === 'light', 3000)
    } finally {
      await sw.evaluate(() => Markloupe.saveSettings({ theme: 'auto' }))
    }
  })

  /* ---------- 窄螢幕 ---------- */
  await check('窄螢幕：420px 寬時工具列不超出畫面', async () => {
    const np = await openDoc()
    try {
      for (const lang of ['zh_TW', 'en']) {
        await sw.evaluate(l => Markloupe.saveSettings({ uiLang: l }), lang)
        await np.setViewportSize({ width: 420, height: 800 })
        await np.reload()
        await np.waitForSelector('#ml-root .markdown-body h1')
        const r = await np.$eval('.ml-toolbar', el => ({ content: el.scrollWidth, view: el.clientWidth }))
        assert.ok(r.content <= r.view, `${lang}：${r.content} > ${r.view}`)
      }
    } finally {
      await sw.evaluate(() => Markloupe.saveSettings({ uiLang: 'auto' }))
      await np.close()
    }
  })
  await check('窄螢幕：目錄為抽屜', async () => {
    await page2.bringToFront() // 背景分頁不會跑 CSS 轉場
    await page2.setViewportSize({ width: 420, height: 800 })
    await page2.waitForFunction(() => document.querySelector('.ml-panel').hidden)
    await page2.click('.ml-tool-side')
    await opened(page2, '.ml-panel')
    assert.equal(await page2.locator('.ml-panel').evaluate(el => el.getBoundingClientRect().left), 0)
    await page2.screenshot({ path: join(shotDir, 'ml-narrow.png') })
  })
  await check('窄螢幕：開抽屜時焦點移進目錄，Esc 關閉並把焦點還給目錄按鈕', async () => {
    // 接續上一項：抽屜開著
    assert.ok(await page2.evaluate(() => document.querySelector('.ml-panel').contains(document.activeElement)))
    await page2.keyboard.press('Escape')
    assert.equal(await visible(page2, '.ml-panel'), false)
    assert.ok(await page2.evaluate(() => document.activeElement.classList.contains('ml-tool-side')))
  })
  await check('矮視窗：展開的小塊與選單不超出視窗，在裡面捲動', async () => {
    await page2.setViewportSize({ width: 420, height: 240 })
    try {
      for (const [btn, sel] of [['.ml-tool-layout', '.ml-pop'], ['.ml-tool-output', '.ml-pop']]) {
        await page2.click(btn)
        const m = await page2.locator(sel).evaluate(el => {
          const r = el.getBoundingClientRect()
          return { top: r.top, bottom: r.bottom, scrolls: el.scrollHeight > el.clientHeight }
        })
        assert.ok(m.top >= 8 && m.bottom <= 240 - 8 && m.scrolls, `${btn}：${JSON.stringify(m)}`)
        await page2.keyboard.press('Escape')
      }
      await page2.click('.ml-tool-theme')
      const m = await page2.locator('.ml-menu').evaluate(el => [el.getBoundingClientRect().top, el.getBoundingClientRect().bottom])
      assert.ok(m[0] >= 8 && m[1] <= 240 - 8, JSON.stringify(m))
      await page2.keyboard.press('Escape')
    } finally {
      await page2.setViewportSize({ width: 420, height: 800 })
    }
  })
  await check('觸控裝置（hover: none）：標題、程式碼與表格的按鈕常駐，表格工具列不蓋住上方內容', async () => {
    const cdp = await ctx.newCDPSession(page2)
    // CDP 不能直接模擬 hover 媒體特性；開啟觸控模擬後 (hover: none) 成立
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
    try {
      assert.ok(await page2.evaluate(() => matchMedia('(hover: none)').matches), '模擬 hover: none')
      const r = await page2.evaluate(() => {
        const op = sel => getComputedStyle(document.querySelector(sel)).opacity
        const bar = document.querySelector('.ml-table-bar')
        const view = bar.parentElement.querySelector('.ml-table-view').getBoundingClientRect()
        return {
          ops: ['.ml-heading-tools', '.ml-code-bar', '.ml-table-bar'].map(op),
          clickable: getComputedStyle(bar).pointerEvents,
          barAboveTable: bar.getBoundingClientRect().bottom <= view.top + 1 && bar.getBoundingClientRect().top >= bar.parentElement.getBoundingClientRect().top - 1,
        }
      })
      assert.deepEqual(r, { ops: ['1', '1', '1'], clickable: 'auto', barAboveTable: true })
    } finally {
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false })
      await cdp.detach()
    }
  })
  await check('檔案分頁：同層 Markdown 自然排序、資料夾在前、預設略過隱藏與套件資料夾', async () => {
    const nav = join(work, 'nav')
    for (const d of ['sub/deeper', 'empty', 'node_modules/pkg', '.git', 'z.md']) mkdirSync(join(nav, d), { recursive: true })
    for (const [f, h] of [['1-a.md', 'A'], ['2-b.md', 'B'], ['10-c.md', 'C'], ['中文 檔名.md', '中文'], ['sub/inner.md', 'Inner'], ['sub/deeper/deep.md', 'Deep'], ['node_modules/pkg/readme.md', 'X']]) {
      writeFileSync(join(nav, f), `# ${h}\n`)
    }
    writeFileSync(join(nav, 'readme.txt'), 'x')
    const np = await openDoc(pathToFileURL(join(nav, '2-b.md')).href)
    await np.click('.ml-side-tabs button:text("檔案")')
    await np.waitForSelector('.ml-files-file')
    const rows = await np.locator('.ml-files-list > li').evaluateAll(lis => lis.map(li => li.textContent.trim()))
    assert.deepEqual(rows, ['empty', 'sub', 'z.md', '1-a.md', '2-b.md', '10-c.md', '中文 檔名.md'])
    assert.equal(await np.textContent('.ml-files-file.active'), '2-b.md')
    assert.equal(await np.textContent('.ml-files-summary'), 'nav 4 份')
    // 展開子資料夾：點開才讀取，再往下一層
    await np.click('.ml-files-dir[data-dir="sub"]')
    await np.waitForSelector('.ml-files-file a[href$="inner.md"]')
    await np.click('.ml-files-dir[data-dir="sub/deeper"]')
    await np.waitForSelector('.ml-files-file a[href$="deep.md"]')
    await np.click('.ml-files-dir[data-dir="empty"]')
    await np.waitForSelector('.ml-files-note:text("這裡沒有 Markdown 檔")')
    // 重新整理後保留分頁與展開狀態
    await np.reload()
    await np.waitForSelector('.ml-files-file a[href$="deep.md"]')
    assert.equal(await np.locator('.ml-side-tabs [aria-selected=true]').textContent(), '檔案')
    // 起點、展開狀態與清單不放頁面的 sessionStorage：同一分頁之後開啟的本機 HTML 讀得到
    const stored = await np.evaluate(() => JSON.stringify({ ...sessionStorage }))
    assert.ok(!stored.includes('inner.md') && !stored.includes('deeper') && !stored.includes('/nav/'), stored)
    // 搜尋：檔案只找已展開的資料夾
    await np.keyboard.press('/')
    await np.keyboard.type('inner')
    const hits = () => np.$$eval('.ml-hits [role=option]', els => els.map(el => el.textContent))
    assert.deepEqual(await hits(), ['inner.mdnav/sub'])
    await np.keyboard.press('Escape')
    // 點檔案在同一分頁開啟
    await np.click('.ml-files-file a[href$="10-c.md"]')
    await np.waitForURL(/10-c\.md$/)
    assert.equal(await np.getAttribute('.markdown-body h1', 'data-ml-text'), 'C')
    await np.close()
  })
  await check('檔案分頁：不能以 .. 列出上層資料夾；略過名稱可自訂', async () => {
    const url = pathToFileURL(join(work, 'nav', '1-a.md')).href
    for (const path of [['..'], ['sub', '..', '..'], ['a/b'], ['a\\b'], ['.']]) {
      const r = await sw.evaluate(([u, p]) => HANDLERS['list-dir']({ path: p }, { url: u }), [url, path])
      assert.equal(r.status, 'error', JSON.stringify(path))
    }
    const ok = await sw.evaluate(([u]) => HANDLERS['list-dir']({ path: ['sub'] }, { url: u }), [url])
    assert.deepEqual(ok.files.map(f => f.name), ['inner.md'])
    // 起點必須是本機資料夾網址，不能帶 .. 或其他協定
    const deepUrl = pathToFileURL(join(work, 'nav', 'sub', 'inner.md')).href
    const navDir = pathToFileURL(join(work, 'nav')).href + '/'
    for (const root of [navDir + 'sub/../', navDir + 'sub/./', navDir.slice(0, -1), 'http://example.com/', 'javascript:alert(1)//']) {
      const r = await sw.evaluate(([u, rt]) => HANDLERS['list-dir']({ root: rt, path: [] }, { url: u }), [deepUrl, root])
      assert.equal(r.status, 'error', root)
    }
    const up = await sw.evaluate(([u, rt]) => HANDLERS['list-dir']({ root: rt, path: ['sub'] }, { url: u }), [deepUrl, navDir])
    assert.deepEqual(up.files.map(f => f.name), ['inner.md'])
    await sw.evaluate(() => Markloupe.saveSettings({ fileIgnore: 'sub, *.md' }))
    const ip = await openDoc(pathToFileURL(join(work, 'nav', '1-a.md')).href)
    await ip.click('.ml-side-tabs button:text("檔案")')
    await ip.waitForSelector('.ml-files-dir')
    const rows = await ip.locator('.ml-files-list > li').evaluateAll(lis => lis.map(li => li.textContent.trim()))
    assert.deepEqual(rows, ['.git', 'empty', 'node_modules'])
    await ip.close()
    await sw.evaluate(d => Markloupe.saveSettings({ fileIgnore: d }), '.*, node_modules, target, dist, build')
  })
  await check('檔案分頁：點進子資料夾的檔案後起點不變，可再點回上層；「上一層」可往上一層', async () => {
    const np = await openDoc(pathToFileURL(join(work, 'nav', '1-a.md')).href)
    await np.click('.ml-side-tabs button:text("檔案")')
    await np.click('.ml-files-dir[data-dir="sub"]')
    await np.click('.ml-files-dir[data-dir="sub/deeper"]')
    await np.click('.ml-files-file a[href$="deep.md"]')
    await np.waitForURL(/deep\.md$/)
    // 起點仍是 nav，樹自動展開到目前檔案並標亮
    await np.waitForSelector('.ml-files-file.active')
    assert.equal(await np.textContent('.ml-files-summary'), 'nav 4 份')
    assert.equal(await np.textContent('.ml-files-file.active'), 'deep.md')
    await np.click('.ml-files-file a[href$="1-a.md"]')
    await np.waitForURL(/1-a\.md$/)
    // 另開新分頁直接開子資料夾的檔案：起點是該資料夾，按 ↑ 回到上一層
    const dp = await openDoc(pathToFileURL(join(work, 'nav', 'sub', 'inner.md')).href)
    await dp.click('.ml-side-tabs button:text("檔案")')
    await dp.waitForSelector('.ml-files-file.active')
    assert.equal(await dp.textContent('.ml-files-summary'), 'sub 1 份')
    assert.equal(await dp.getAttribute('.ml-files-up', 'title'), '到上一層「nav」')
    await dp.click('.ml-files-up')
    await dp.waitForFunction(() => document.querySelector('.ml-files-summary').textContent === 'nav 4 份')
    assert.equal(await dp.getAttribute('.ml-files-dir[data-dir="sub"] > button', 'aria-expanded'), 'true', '原本的資料夾維持展開')
    assert.equal(await dp.textContent('.ml-files-file.active'), 'inner.md')
    // 右鍵「以此資料夾為起點」：多按了 ↑ 也能切回來
    await dp.click('.ml-files-up')
    await dp.waitForSelector('.ml-files-dir[data-dir="nav"]')
    await dp.click('.ml-files-dir[data-dir="nav"]', { button: 'right' })
    await dp.click('.ml-menu-item:has-text("以此資料夾為起點")')
    await dp.waitForFunction(() => document.querySelector('.ml-files-summary').textContent === 'nav 4 份')
    assert.equal(await dp.getAttribute('.ml-files-dir[data-dir="sub"] > button', 'aria-expanded'), 'true', '目前檔案所在的資料夾維持展開')
    assert.equal(await dp.locator('.ml-menu').count(), 0, '選單已關閉')
    await np.close()
    await dp.close()
  })
  await check('鍵盤操作檔案、最近與 popup 的清單後，焦點留在同一項；項目移除後換到下一項', async () => {
    const dir = join(work, 'focus')
    for (const name of ['a', 'b']) mkdirSync(join(dir, name), { recursive: true }), writeFileSync(join(dir, name, 'x.md'), '# x')
    writeFileSync(join(dir, 'doc.md'), '# doc')
    const saved = await sw.evaluate(() => chrome.storage.local.get([Markloupe.RECENT_KEY, Markloupe.PINNED_KEY]))
    const entry = n => ({ url: `file:///d/${n}.md`, title: n, at: 1 })
    /** 焦點在哪一項的哪個按鈕上 */
    const at = pg => pg.evaluate(() => {
      const el = document.activeElement
      const li = el.closest('li')
      return li && [li.dataset.dir ?? li.dataset.url, el.getAttribute('aria-label') ?? '']
    })
    const key = async (pg, name, want) => {
      await pg.keyboard.press(name)
      await until(async () => JSON.stringify(await at(pg)) === JSON.stringify(want)).catch(() => {})
      assert.deepEqual(await at(pg), want)
    }
    const pg = await openDoc(pathToFileURL(join(dir, 'doc.md')).href)
    const pop = await ctx.newPage()
    try {
      await pg.click('.ml-side-tabs button:has-text("檔案")')
      await pg.waitForSelector('.ml-files-dir')
      await pg.focus('.ml-files-dir[data-dir=a] > button')
      await key(pg, 'Enter', ['a', ''])
      await pg.waitForSelector('.ml-files-file a[href$="/a/x.md"]')
      assert.deepEqual(await at(pg), ['a', ''], '讀完子資料夾之後')
      await key(pg, 'Enter', ['a', ''])

      await sw.evaluate(list => chrome.storage.local.set({ [Markloupe.RECENT_KEY]: list, [Markloupe.PINNED_KEY]: [] }), ['r1', 'r2', 'r3', 'r4'].map(entry))
      await pg.click('.ml-side-tabs button:has-text("最近")')
      await pg.waitForSelector('.ml-recent-item[data-url="file:///d/r2.md"]')
      await pg.focus('.ml-recent-item[data-url="file:///d/r2.md"] > a')
      await key(pg, 'Tab', ['file:///d/r2.md', '釘選'])
      await key(pg, 'Enter', ['file:///d/r2.md', '取消釘選'])
      await pg.focus('.ml-recent-item[data-url="file:///d/r3.md"] > a')
      await pg.keyboard.press('Tab')
      await key(pg, 'Tab', ['file:///d/r3.md', '從清單移除'])
      await key(pg, 'Enter', ['file:///d/r4.md', '從清單移除'])

      await gotoPopup(pop)
      await pop.waitForSelector('.doc[data-url="file:///d/r1.md"]')
      await pop.focus('.doc[data-url="file:///d/r1.md"] .doc-open')
      await pop.keyboard.press('Tab')
      await key(pop, 'Tab', ['file:///d/r1.md', '釘選'])
      await key(pop, 'Enter', ['file:///d/r1.md', '取消釘選'])
      await pop.focus('.doc[data-url="file:///d/r4.md"] .doc-open')
      await key(pop, 'Tab', ['file:///d/r4.md', '從清單移除'])
      await key(pop, 'Enter', ['file:///d/r1.md', '']) // 下一項是釘選的，沒有「移除」
      // 取消釘選之後，同一個位置變成「移除」：焦點要跟著釘選鈕
      await pop.keyboard.press('Tab')
      await key(pop, 'Enter', ['file:///d/r1.md', '釘選'])
      // 搜尋時只能移到看得到的項目
      await sw.evaluate(list => chrome.storage.local.set({ [Markloupe.RECENT_KEY]: list, [Markloupe.PINNED_KEY]: [] }), ['xa', 'b', 'xc'].map(entry))
      await pop.fill('#ask', 'x')
      await pop.focus('.doc[data-url="file:///d/xa.md"] .doc-open')
      await pop.keyboard.press('Tab')
      await key(pop, 'Enter', ['file:///d/xc.md', '從清單移除'])
      // 側邊欄移除最後一份之後，回到分頁的標籤
      await sw.evaluate(list => chrome.storage.local.set({ [Markloupe.RECENT_KEY]: list }), [entry('last')])
      await pg.bringToFront()
      await pg.waitForSelector('.ml-recent-item[data-url="file:///d/last.md"]')
      await pg.focus('.ml-recent-item > a')
      await pg.keyboard.press('Tab')
      await pg.keyboard.press('Tab')
      await pg.keyboard.press('Enter')
      await pg.waitForFunction(() => !document.querySelector('.ml-recent-item'))
      assert.equal(await pg.evaluate(() => document.activeElement.textContent), '最近')
    } finally {
      await sw.evaluate(s => chrome.storage.local.set(s), { 'markloupe:recent': saved['markloupe:recent'] || [], 'markloupe:pinned': saved['markloupe:pinned'] || [] })
      await pop.close()
      await pg.close()
    }
  })
  await check('清單標題旁的「清除」：側邊欄與 popup 都清除最近的紀錄、保留釘選，可以復原；清單空了就不顯示', async () => {
    const saved = await sw.evaluate(() => chrome.storage.local.get([Markloupe.RECENT_KEY, Markloupe.PINNED_KEY]))
    const entry = n => ({ url: `file:///d/${n}.md`, title: n, at: 1 })
    const lists = () => sw.evaluate(async () => { const s = await chrome.storage.local.get([Markloupe.RECENT_KEY, Markloupe.PINNED_KEY]); return [s[Markloupe.RECENT_KEY], s[Markloupe.PINNED_KEY]].map(l => l.map(e => e.title).filter(t => /^[ap]\d$/.test(t)).join()) })
    const pg = await openDoc()
    const pop = await ctx.newPage()
    try {
      await sw.evaluate(([r, p]) => chrome.storage.local.set({ [Markloupe.RECENT_KEY]: r, [Markloupe.PINNED_KEY]: p }), [['a1', 'a2'].map(entry), [entry('p1')]])
      await gotoPopup(pop)
      for (const [doc, button, undo] of [[pg, '.ml-recent-head button', '.ml-toast button'], [pop, '#recent-head button', '#status button']]) {
        await doc.bringToFront()
        if (doc === pg) {
          await pg.click('.ml-side-tabs button:has-text("最近")')
          // 清單可能比回覆先更新，固定成這個順序
          await inContentScript(pg, "{ const r = Markloupe.app.panel.recent, send = r.send; r.send = async m => { const res = await send.call(r, m); await new Promise(done => setTimeout(done, 300)); return res } }")
        }
        await doc.click(button)
        await doc.waitForSelector(button, { state: 'hidden' })
        assert.deepEqual(await lists(), ['', 'p1'])
        if (doc === pg) assert.equal(await pg.evaluate(() => document.activeElement.textContent.trim()), '最近', '焦點移到分頁標籤')
        await doc.click(undo)
        await doc.waitForSelector(button)
        assert.deepEqual(await lists(), ['a1,a2', 'p1'])
      }
    } finally {
      await sw.evaluate(s => chrome.storage.local.set(s), { 'markloupe:recent': saved['markloupe:recent'] || [], 'markloupe:pinned': saved['markloupe:pinned'] || [] })
      await pop.close()
      await pg.close()
    }
  })
  await check('最近的清單讀不到時說明，切換分頁回來就再讀一次', async () => {
    const pg = await openDoc()
    try {
      await inContentScript(pg, "{ const real = chrome.storage.local.get; chrome.storage.local.get = () => { chrome.storage.local.get = real; return Promise.reject(new Error('IO')) } }")
      await pg.click('.ml-side-tabs button:has-text("最近")')
      await pg.waitForSelector('.ml-recent .ml-files-note')
      assert.equal(await pg.locator('.ml-recent-item').count(), 0)
      await pg.click('.ml-side-tabs button:has-text("檔案")')
      await pg.click('.ml-side-tabs button:has-text("最近")')
      await pg.waitForSelector('.ml-recent-item')
    } finally {
      await pg.close()
    }
  })
  await check('Ctrl 或 Shift 加點目錄：由瀏覽器開新分頁或新視窗，原本的頁面不動', async () => {
    const pg = await openDoc()
    try {
      const before = await pg.evaluate(() => scrollY)
      for (const mod of ['Control', 'Shift']) {
        const [next] = await Promise.all([ctx.waitForEvent('page', { timeout: 5000 }), pg.click('.ml-toc-list a:text("程式碼")', { modifiers: [process.platform === 'darwin' && mod === 'Control' ? 'Meta' : mod] })])
        await next.waitForURL(url => url.hash === `#${encodeURIComponent('程式碼')}`)
        await next.close()
        assert.equal(await pg.evaluate(() => scrollY), before, mod)
      }
    } finally {
      await pg.close()
    }
  })
  await check('最近開過的文件：開啟時記錄、最多 20 份、釘選最多 20 份、無痕與關閉設定時不記；popup 可釘選、移除、清除', async () => {
    const lists = () => sw.evaluate(async () => chrome.storage.local.get([Markloupe.RECENT_KEY, Markloupe.PINNED_KEY]))
    const saved = await lists()
    try {
      await sw.evaluate(() => chrome.storage.local.set({ [Markloupe.RECENT_KEY]: [], [Markloupe.PINNED_KEY]: [] }))
      const rp = await openDoc()
      await until(async () => (await lists())['markloupe:recent']?.[0]?.url === localUrl)
      assert.equal((await lists())['markloupe:recent'][0].title, await rp.title())
      await rp.close()
      // 本機與網頁合計最多 20 份；無痕視窗、不是文件的網址不記
      await sw.evaluate(async () => {
        for (let i = 0; i < 25; i++) await HANDLERS['record-visit']({ title: `f${i}` }, { url: `file:///d/f${i}.md#x` })
        for (let i = 0; i < 3; i++) await HANDLERS['record-visit']({ title: `w${i}` }, { url: `https://example.com/w${i}.md` })
        await HANDLERS['record-visit']({ title: 'secret' }, { url: 'file:///d/secret.md', tab: { incognito: true } })
        await HANDLERS['record-visit']({ title: 'x' }, { url: 'chrome-extension://abc/x.md' })
      })
      let recent = (await lists())['markloupe:recent']
      assert.equal(recent.length, 20)
      assert.equal(recent.filter(e => e.url.startsWith('https:')).length, 3)
      assert.equal(recent[0].url, 'https://example.com/w2.md', '新的在前')
      assert.ok(recent.some(e => e.url === 'file:///d/f24.md'), '不含 #')
      assert.ok(!recent.some(e => /secret|chrome-extension/.test(e.url)))
      // popup：釘選的排在最前
      const pop = await ctx.newPage()
      try {
        await gotoPopup(pop)
        await pop.waitForSelector('.doc')
        const acts = pop.locator('.doc button[aria-pressed=false]')
        await pop.mouse.move(0, 0)
        assert.equal(await acts.last().isVisible(), false, '滑鼠：滑過才顯示')
        const cdp = await ctx.newCDPSession(pop)
        await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
        for (const btn of await pop.locator('.doc .ml-x').all()) assert.equal(await btn.isVisible(), true, '觸控：常駐')
        await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false })
        assert.equal(await pop.locator('.doc').count(), 20)
        await pop.locator('.doc').nth(1).hover()
        await pop.locator('.doc').nth(1).locator('button[aria-pressed=false]').click()
        await pop.waitForFunction(() => document.querySelector('.doc button[aria-pressed=true]'))
        assert.equal(await pop.locator('.doc').first().locator('.doc-open b').textContent(), 'w1')
        assert.deepEqual((await lists())['markloupe:pinned'], [{ url: 'https://example.com/w1.md', title: 'w1' }])
        assert.equal(await pop.locator('.doc').count(), 20)
        // 移除一份最近的
        const before = (await lists())['markloupe:recent'].length
        await pop.locator('.doc').nth(1).hover()
        await pop.locator('.doc').nth(1).locator('button[aria-label="從清單移除"]').click()
        await until(async () => (await lists())['markloupe:recent'].length === before - 1)
        // 關閉設定：清除最近的紀錄，釘選的保留，之後不再記錄
        await popupPage(pop, 'more')
        await pop.uncheck('[name=recentFiles]')
        await until(async () => (await lists())['markloupe:recent'].length === 0)
        assert.equal((await lists())['markloupe:pinned'].length, 1)
        await pop.waitForFunction(() => document.querySelectorAll('.doc').length === 1)
        await sw.evaluate(() => HANDLERS['record-visit']({ title: 'off' }, { url: 'file:///d/off.md' }))
        assert.equal((await lists())['markloupe:recent'].length, 0)
        await pop.check('[name=recentFiles]')
        // 經同步或匯入設定關閉時同樣清除
        await sw.evaluate(() => HANDLERS['record-visit']({ title: 'on' }, { url: 'file:///d/on.md' }))
        assert.equal((await lists())['markloupe:recent'].length, 1)
        await sw.evaluate(() => Markloupe.saveSettings({ recentFiles: false }))
        await until(async () => (await lists())['markloupe:recent'].length === 0)
        await sw.evaluate(() => Markloupe.saveSettings({ recentFiles: true }))
      } finally {
        await pop.close()
      }
      // 釘選最多 20 份，滿了回報 full
      const pins = await sw.evaluate(async () => {
        const out = []
        for (let i = 0; i < 21; i++) out.push((await HANDLERS['recent-update']({ action: 'pin', url: `file:///d/p${i}.md`, title: `p${i}` })).status)
        return out
      })
      assert.deepEqual([pins.filter(x => x === 'ok').length, pins.at(-1)], [19, 'full'], '已有 1 份釘選，再釘 19 份就滿')
      assert.equal((await lists())['markloupe:pinned'].length, 20)
      // 不接受其他網址與動作
      const bad = await sw.evaluate(() => Promise.all([HANDLERS['recent-update']({ action: 'pin', url: 'javascript:alert(1)' }), HANDLERS['recent-update']({ action: 'x', url: 'file:///a.md' })]))
      assert.deepEqual(bad.map(r => r.status), ['error', 'error'])
    } finally {
      await sw.evaluate(s => chrome.storage.local.set(s), { 'markloupe:recent': saved['markloupe:recent'] || [], 'markloupe:pinned': saved['markloupe:pinned'] || [] })
      await sw.evaluate(() => Markloupe.saveSettings({ recentFiles: true }))
    }
  })
  await check('側邊欄「最近」分頁：列出釘選與最近開過的文件、標出目前文件、可搜尋、釘選與開啟', async () => {
    const lists = () => sw.evaluate(async () => chrome.storage.local.get([Markloupe.RECENT_KEY, Markloupe.PINNED_KEY]))
    const saved = await lists()
    const other = pathToFileURL(join(work, 'nav', '1-a.md')).href
    try {
      await sw.evaluate(
        ([a, b]) => chrome.storage.local.set({ [Markloupe.RECENT_KEY]: [{ url: b, title: '另一份', at: 1 }], [Markloupe.PINNED_KEY]: [{ url: 'https://example.com/p.md', title: '網頁文件' }] }),
        [localUrl, other],
      )
      const rp = await openDoc()
      try {
        await rp.click('.ml-side-tabs button:text("最近")')
        await rp.waitForFunction(() => document.querySelectorAll('.ml-recent-item').length === 3)
        await rp.mouse.move(700, 10)
        const acts = () => rp.$$eval('.ml-recent-act[aria-pressed=false]', els => [...new Set(els.map(el => getComputedStyle(el).visibility))])
        assert.deepEqual(await acts(), ['hidden'], '滑鼠：滑過才顯示')
        const cdp = await ctx.newCDPSession(rp)
        await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
        assert.deepEqual(await acts(), ['visible'], '觸控：常駐')
        await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false })
        const rows = await rp.$$eval('.ml-recent-list > li', els => els.map(li => `${li.className.includes('active') ? '*' : ''}${li.querySelector('.ml-files-name')?.textContent ?? li.textContent}`))
        const title = await rp.title()
        assert.deepEqual(rows, ['釘選', '網頁文件', '最近開過清除', `*${title}`, '另一份'])
        // 搜尋
        await rp.keyboard.press('/')
        await rp.keyboard.type('另一')
        await rp.waitForFunction(() => document.querySelectorAll('.ml-hits [role=option]').length === 1)
        await rp.keyboard.press('Escape')
        // 從側邊欄釘選
        const row = rp.locator('.ml-recent-item', { hasText: '另一份' })
        await row.hover()
        await row.locator('[data-act="pin"]').click()
        await until(async () => (await lists())['markloupe:pinned'].length === 2)
        await rp.waitForFunction(() => document.querySelector('.ml-recent-list > li:nth-child(3)')?.textContent.includes('另一份'))
        // 點清單中的本機文件在同一分頁開啟，分頁維持在「最近」
        await rp.click('.ml-recent-item:has-text("另一份") a')
        await rp.waitForURL(/1-a\.md$/)
        await rp.waitForSelector('.ml-side-tabs [aria-selected=true]:text("最近")')
      } finally {
        await rp.close()
      }
    } finally {
      await sw.evaluate(s => chrome.storage.local.set(s), { 'markloupe:recent': saved['markloupe:recent'] || [], 'markloupe:pinned': saved['markloupe:pinned'] || [] })
    }
  })
})
