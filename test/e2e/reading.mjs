// 安裝引導頁、渲染、版面、無障礙、摺疊、擴充語法、網頁上的文件
import { createServer } from 'node:http'
import { writeFileSync, copyFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { act, check, ctx, exportFrom, gotoPopup, inContentScript, listen, openDoc, opened, page, pageUntil, PNG, port, realManifest, root, run, shotDir, sw, until, visible, widthOf, work } from './harness.mjs'

await run(async () => {
  /* ---------- 首次安裝引導頁 ---------- */
  await check('首次安裝自動開啟引導頁，並顯示檔案存取狀態', async () => {
    const isWelcome = p => p.url().endsWith('/src/welcome/welcome.html')
    const wp = ctx.pages().find(isWelcome) || (await ctx.waitForEvent('page', { predicate: isWelcome, timeout: 5000 }))
    await wp.waitForSelector('#file-status[data-state="ok"]')
    assert.ok((await wp.textContent('#version')).startsWith('Markloupe '))
    assert.equal(await wp.locator('#file-status :visible').textContent(), '已開啟，可以閱讀本機檔案')
    assert.equal(await wp.locator('#open-details').isVisible(), false, '已開啟時隱藏設定按鈕')
    // 還沒開啟的樣子：換狀態時版面不動
    const boxes = () => wp.evaluate(() => [...document.querySelectorAll('.card')].map(c => c.getBoundingClientRect().height))
    const before = await boxes()
    await wp.evaluate(() => {
      chrome.extension.isAllowedFileSchemeAccess = done => done(false)
      dispatchEvent(new Event('focus'))
    })
    assert.equal(await wp.locator('#file-status :visible').textContent(), '還沒開啟')
    assert.equal(await wp.locator('#open-details').isVisible(), true)
    assert.deepEqual(await boxes(), before)
    // 導覽：點選後標出那一段；捲動後標出看到的段落
    const current = () => wp.locator('.nav [aria-current]').getAttribute('href')
    assert.equal(await current(), '#step-1')
    await wp.click('.nav a[href="#step-4"]')
    assert.equal(await current(), '#step-4')
    await wp.waitForFunction(() => scrollY > 0 && Math.ceil(scrollY + innerHeight) >= document.documentElement.scrollHeight)
    await wp.mouse.move(700, 300)
    await wp.mouse.wheel(0, -5000)
    await wp.waitForFunction(() => document.querySelector('.nav [aria-current]').getAttribute('href') === '#step-1')
    await wp.setViewportSize({ width: 1000, height: 1400 })
    await wp.screenshot({ path: join(shotDir, 'ml-welcome.png'), fullPage: true })
    await wp.close()
  })
  await check('網頁上的 .md：manifest 只處理本機檔案、網站權限為選用；授予後以相同腳本註冊到網頁網址', async () => {
    assert.ok(realManifest.content_scripts.every(c => c.matches.every(m => m.startsWith('file:///'))), '固定注入只限本機檔案')
    assert.deepEqual(realManifest.optional_host_permissions, ['*://*/*'])
    assert.equal(realManifest.host_permissions, undefined, '安裝時不要求網站權限')
    const warnings = await sw.evaluate(m => chrome.management.getPermissionWarningsByManifest(m), JSON.stringify(realManifest))
    assert.deepEqual(warnings, [], '安裝時沒有權限警告')
    const regs = () => sw.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts()).sort((a, b) => a.id.localeCompare(b.id)))
    await until(async () => (await regs()).length === 2)
    // 同時觸發多次同步（例如安裝與授權事件一起發生）也不會重複註冊或失敗
    await sw.evaluate(() => Promise.all([syncWebScripts(), syncWebScripts(), syncWebScripts()]))
    const r = await regs()
    assert.equal(r.length, 2)
    realManifest.content_scripts.forEach((c, i) => {
      assert.deepEqual(r[i].js, c.js)
      assert.deepEqual(r[i].css || [], c.css || [])
      assert.equal(r[i].runAt, c.run_at)
      // Chrome 回傳的比對網址順序與註冊時不同
      assert.deepEqual([...r[i].matches].sort(), c.matches.map(m => m.replace('file:///', '*://*/')).sort())
    })
    const pp = await ctx.newPage()
    await gotoPopup(pp)
    await pp.waitForFunction(() => document.querySelector('#web-access').checked)
    await pp.close()
    // 網站存取限制為特定網站時，只註冊到那些網站
    const sites = await sw.evaluate(() => webMatches(['file:///*.md', 'file:///*.markdown'], ['https://example.com/*', 'file:///*', '*://*.test.org/*']))
    assert.deepEqual(sites, ['https://example.com/*.md', 'https://example.com/*.markdown', '*://*.test.org/*.md', '*://*.test.org/*.markdown'])
  })

  await check('副檔名的大小寫：提供網站授權的網址都會接管，不接管的不提供', async () => {
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('# 標題\n')
    })
    const webPort = await listen(server)
    const pg = await ctx.newPage()
    try {
      for (const [ext, want] of [['md', true], ['MD', true], ['Markdown', true], ['Md', false], ['MarkDown', false]]) {
        const url = `http://127.0.0.1:${webPort}/a.${ext}`
        await pg.goto(url)
        if (want) await pg.waitForSelector('#ml-root .markdown-body h1')
        else await pg.waitForTimeout(500)
        assert.equal(await pg.locator('#ml-root').count(), want ? 1 : 0, `${ext} 接管`)
        assert.equal(await sw.evaluate(u => Markloupe.isMarkdownUrl(u), url), want, `${ext} 提供授權`)
      }
    } finally {
      await pg.close()
      server.closeAllConnections()
      server.close()
    }
  })

  /* ---------- 渲染 ---------- */
  await check('file:// 渲染且標題正確', async () => {
    assert.equal(await page.title(), 'Markloupe 功能測試')
  })
  await check('UTF-8 中文正確', async () => {
    assert.ok((await page.textContent('.markdown-body p')).includes('這是一段中文段落'))
  })
  await check('Emoji 短碼；程式碼、時間與 :) 不轉換', async () => {
    const t = await page.locator('.markdown-body p', { hasText: 'Emoji：' }).innerText()
    assert.equal(t, 'Emoji：🎉 👍 :)，程式碼 :tada: 與時間 10:30:45 不轉換。')
  })
  await check('front matter 顯示為預設收合的區塊', async () => {
    assert.equal(await page.$eval('.ml-frontmatter', el => el.tagName), 'DETAILS')
    assert.equal(await page.$eval('.ml-frontmatter', el => el.open), false, '預設收合')
    // 單層的 key: value 以兩欄顯示；行內清單攤平
    const pairs = await page.$$eval('.ml-fm-list > *', els => els.map(e => e.textContent))
    assert.deepEqual(pairs, ['title', 'Markloupe 測試文件', 'tags', 'markdown, test'])
    assert.equal(await page.locator('.ml-frontmatter .ml-table').count(), 0, '不是文件裡的表格，沒有表格工具列')
  })
  await check('front matter：引號、行尾註解與空值；有巢狀結構時照原文顯示', async () => {
    const show = async (name, fm) => {
      const file = join(work, name)
      writeFileSync(file, `---\n${fm}\n---\n\n# 標題\n`)
      const fp = await openDoc(pathToFileURL(file).href)
      const r = await fp.evaluate(() => ({
        pairs: [...document.querySelectorAll('.ml-fm-list > *')].map(e => e.textContent),
        pre: document.querySelector('.ml-frontmatter pre')?.textContent ?? null,
      }))
      await fp.close()
      return r
    }
    const flat = await show('fm-flat.md', 'title: "引號: 冒號" # 註解\ndraft:\n# 整行註解\nlist: [ "a", b ]')
    assert.deepEqual(flat, { pairs: ['title', '引號: 冒號', 'draft', '', 'list', 'a, b'], pre: null })
    const nested = 'author:\n  name: 某人\nsummary: |\n  多行'
    assert.deepEqual(await show('fm-nested.md', nested), { pairs: [], pre: nested })
  })
  await check('刪除線與表格對齊', async () => {
    assert.equal(await page.textContent('.markdown-body s'), '刪除線')
    assert.equal(await page.$eval('.ml-table td:nth-child(2)', el => getComputedStyle(el).textAlign), 'right')
    // 文件內容不保留 style
    assert.equal(await page.locator('.markdown-body [style]:not(td):not(th):not(table)').count(), 0)
  })
  await check('==mark== 與 Alert', async () => {
    assert.equal(await page.textContent('.markdown-body mark'), '螢光標記')
    assert.equal(await page.locator('.markdown-alert').count(), 2)
    assert.equal(await page.textContent('.markdown-alert-note .markdown-alert-title'), 'Note')
  })
  await check('任務清單（緊湊與鬆散清單）', async () => {
    assert.equal(await page.locator('.task-list-item input[type=checkbox]').count(), 3)
    assert.equal(await page.locator('.task-list-item input:checked').count(), 1)
    const loose = await page.textContent('.task-list-item:has(strong)')
    assert.ok(!loose.includes('[ ]'), loose)
    assert.ok(loose.trim().startsWith('Step 1'), loose)
  })
  await check('程式碼高亮與語言標籤', async () => {
    assert.ok((await page.locator('.ml-code .hljs-keyword').count()) > 0)
    assert.equal(await page.textContent('.ml-code-lang'), 'js')
  })
  await check('程式碼區塊中英對齊（框線字元表格每列等寬）', async () => {
    await pageUntil(page, () => document.documentElement.dataset.mlCodeFont)
    const info = JSON.parse(await page.evaluate(() => document.documentElement.dataset.mlCodeFont))
    const widths = await page.$eval('.ml-code code.language-text', code =>
      [...code.querySelectorAll('.code-line')].map(line => {
        const r = document.createRange()
        r.selectNodeContents(line)
        return r.getBoundingClientRect().width
      }),
    )
    const spread = Math.max(...widths) - Math.min(...widths)
    assert.ok(spread < 0.5, `各列寬度差 ${spread.toFixed(2)}px：${widths.map(w => w.toFixed(1)).join(', ')}；${JSON.stringify(info)}`)
  })
  await check('腳註：正文的上標連到底部的說明，說明的返回連結指回正文', async () => {
    const r = await page.evaluate(() => {
      const ref = document.querySelector('.markdown-body sup.footnote-ref a')
      const note = ref && document.getElementById(decodeURIComponent(ref.hash.slice(1)))
      const back = note?.querySelector('a.footnote-backref')
      return { note: note?.textContent ?? null, backTo: back ? document.getElementById(decodeURIComponent(back.hash.slice(1))) === ref : false }
    })
    assert.ok(r.note?.includes('這是腳註內容'), JSON.stringify(r))
    assert.equal(r.backTo, true, '返回連結應指向正文的上標')
    assert.equal(await page.locator('.footnotes li').count(), 1)
  })
  await check('腳註預覽：滑過或聚焦上標時顯示腳註內容，離開、Esc 收起', async () => {
    const ref = page.locator('.markdown-body sup.footnote-ref a').first()
    const pop = page.locator('.ml-fn-pop')
    await ref.evaluate(el => el.scrollIntoView({ block: 'center' }))
    await ref.hover()
    await pop.waitFor()
    assert.ok((await pop.textContent()).includes('這是腳註內容'))
    assert.equal(await pop.locator('.footnote-backref, [id]').count(), 0, '不含返回連結，也不重複 id')
    assert.equal(await ref.getAttribute('aria-describedby'), 'ml-fn-pop')
    // 滑鼠移進預覽框不收起，離開後收起
    await pop.hover()
    await page.waitForTimeout(400)
    assert.equal(await pop.count(), 1)
    await page.mouse.move(5, 5)
    await pop.waitFor({ state: 'detached' })
    assert.equal(await ref.getAttribute('aria-describedby'), null)
    // 鍵盤聚焦也顯示，Esc 收起
    await ref.focus()
    await pop.waitFor()
    await page.keyboard.press('Escape')
    await pop.waitFor({ state: 'detached' })
    await ref.blur()
  })
  await check('XSS 全部被過濾', async () => {
    await page.waitForTimeout(300)
    assert.equal(await page.evaluate(() => document.body.dataset.xss), undefined)
    assert.equal(await page.locator('.markdown-body script').count(), 0)
    assert.equal(await page.locator('.markdown-body [onerror]').count(), 0)
    assert.equal(await page.getAttribute('.markdown-body a:text("惡意連結")', 'href'), null)
    assert.equal(await page.getAttribute('.markdown-body a:text("編碼繞過")', 'href'), null)
    assert.equal(await page.locator('.markdown-body details kbd').count(), 2)
  })
  await check('獨立行的行內 HTML 歸入文字欄', async () => {
    const left = await page.$eval('.markdown-body > p', el => el.getBoundingClientRect().left)
    const a = await page.$eval('.markdown-body a:text("編碼繞過")', el => el.getBoundingClientRect().left)
    assert.ok(Math.abs(a - left) < 2, `p=${left} a=${a}`)
  })
  await check('重複標題 id 去重、目錄文字不含 #', async () => {
    const ids = await page.$$eval('.markdown-body h2', els => els.map(e => e.id))
    assert.ok(ids.includes('重複標題') && ids.includes('重複標題-1'), ids.join(','))
    const first = await page.textContent('.ml-toc-list li a')
    assert.equal(first, 'Markloupe 功能測試')
  })

  /* ---------- 版面：文字欄與寬表格 ---------- */
  await check('文字欄限制 1200px；寬表格預設留在文字欄內橫向捲動，右側顯示陰影', async () => {
    const p = await page.$eval('.markdown-body > p', el => el.getBoundingClientRect().width)
    const wide = page.locator('.markdown-body > .ml-table').nth(2)
    assert.ok(p <= 1200, `p=${p}`)
    assert.equal(Math.round(await wide.evaluate(el => el.getBoundingClientRect().width)), 1200)
    await wide.locator('.ml-table-view.ml-more-right').waitFor({ timeout: 2000 })
    assert.equal(await wide.locator('.ml-table-view.ml-more-left').count(), 0)
  })
  await check('設定「可超出文字欄」：寬表格左緣對齊文字欄，往右撐開到版面右緣', async () => {
    await page.evaluate(() => document.documentElement.classList.add('ml-wide-blocks'))
    try {
      const r = await page.evaluate(() => {
        const p = document.querySelector('.markdown-body > p').getBoundingClientRect()
        const t = document.querySelectorAll('.markdown-body > .ml-table')[2].getBoundingClientRect()
        const body = document.querySelector('.ml-body')
        const right = body.getBoundingClientRect().right - parseFloat(getComputedStyle(body).paddingRight)
        return { pLeft: p.left, tLeft: t.left, tRight: t.right, width: t.width, right }
      })
      assert.equal(Math.round(r.tLeft), Math.round(r.pLeft), JSON.stringify(r))
      assert.ok(r.width > 1200 && r.tRight <= r.right + 1, JSON.stringify(r))
    } finally {
      await page.evaluate(() => document.documentElement.classList.remove('ml-wide-blocks'))
    }
  })
  await check('小表格對齊文字欄寬度', async () => {
    const t = await page.locator('.markdown-body > .ml-table').nth(1).evaluate(el => el.getBoundingClientRect().width)
    assert.equal(Math.round(t), 1200)
  })

  /* ---------- 原始文字 ---------- */
  await check('原始文字：切換時捲到畫面頂端的同一行，在頁首時留在頁首', async () => {
    const heading = page.locator('.markdown-body h2', { hasText: '程式碼' })
    await heading.evaluate(el => scrollTo(0, scrollY + el.getBoundingClientRect().top - document.querySelector('.ml-toolbar').getBoundingClientRect().bottom))
    const line = Number(await heading.getAttribute('data-ml-line')) + 1
    await page.click('.ml-tool-raw')
    const row = await page.evaluate(() => {
      const t = document.querySelector('.ml-toolbar').getBoundingClientRect().bottom
      const el = [...document.querySelectorAll('.ml-src-line')].find(r => Math.abs(r.getBoundingClientRect().top - t) < 1)
      return el ? Number(el.dataset.n) : null
    })
    assert.equal(row, line)
    // 原文往下捲兩行再切回：捲到涵蓋那一行的區塊（程式碼區塊）裡對應的位置
    await page.evaluate(() => scrollBy(0, document.querySelector('.ml-src-line').getBoundingClientRect().height * 2))
    await page.click('.ml-tool-raw')
    const block = await page.evaluate(n => {
      const t = document.querySelector('.ml-toolbar').getBoundingClientRect().bottom
      const el = [...document.querySelectorAll('.markdown-body [data-ml-line][data-ml-end]')].findLast(e => +e.dataset.mlLine <= n && n < +e.dataset.mlEnd)
      const r = el.getBoundingClientRect()
      return { tag: el.tagName, covers: r.top <= t + 1 && r.bottom > t }
    }, line + 1)
    assert.ok(block.covers, JSON.stringify(block))
    // 在頁首切換：留在頁首
    await page.evaluate(() => scrollTo(0, 0))
    await page.click('.ml-tool-raw')
    assert.equal(await page.evaluate(() => scrollY), 0)
    await page.click('.ml-tool-raw')
    assert.equal(await page.evaluate(() => scrollY), 0)
  })
  await check('原始文字：工具列可返回', async () => {
    await page.click('.ml-tool-raw')
    assert.equal(await visible(page, '.ml-source-view'), true)
    assert.equal(await visible(page, '.ml-body'), false)
    assert.equal(await page.textContent('.ml-tool-raw'), '返回閱讀')
    await page.click('.ml-tool-raw')
    assert.equal(await visible(page, '.ml-body'), true)
    assert.equal(await visible(page, '.ml-source-view'), false)
  })

  /* ---------- 無障礙 ---------- */
  await check('無障礙：按鈕都有可念的名稱，不宣告未實作方向鍵的 tree', async () => {
    const bad = await page.$$eval('#ml-root button', btns =>
      btns
        .filter(b => b.offsetParent)
        .map(b => {
          // 名稱：aria-label，否則是沒有 aria-hidden 的文字
          const clone = b.cloneNode(true)
          clone.querySelectorAll('[aria-hidden="true"]').forEach(n => n.remove())
          return { cls: b.className, name: (b.getAttribute('aria-label') || clone.textContent).trim() }
        })
        .filter(x => !/[\p{L}\p{N}]/u.test(x.name)),
    )
    assert.deepEqual(bad, [], JSON.stringify(bad))
    assert.equal(await page.locator('[role="tree"], [role="treeitem"]').count(), 0)
  })
  await check('無障礙：標題的名稱是文字與圖片的替代文字，不含摺疊、連結與複製按鈕', async () => {
    const file = join(work, 'heading-names.md')
    writeFileSync(file, '# 第一章 `code`\n\n內文\n\n<h2 aria-label="自訂">第二章</h2>\n\n## ![成功](ok.png)部署 <b>結果</b>\n\n## [![架構圖](a.png)](b.md)\n')
    const ap = await openDoc(pathToFileURL(file).href)
    try {
      const { nodes } = await (await ctx.newCDPSession(ap)).send('Accessibility.getFullAXTree')
      const names = nodes.filter(n => n.role?.value === 'heading').map(n => n.name.value)
      assert.deepEqual(names, ['第一章 code', '第二章', '成功 部署 結果', '架構圖'])
      const { html } = await exportFrom(ap)
      assert.ok(!/<h[1-6][^>]*aria-label/.test(html), '匯出檔沒有這些按鈕，不帶名稱')
    } finally {
      await ap.close()
    }
  })
  await check('無障礙：鍵盤焦點有外框；可點擊元素至少 24×24', async () => {
    await page.locator('.ml-body').click({ position: { x: 5, y: 5 } })
    await page.keyboard.press('Tab')
    const outline = await page.evaluate(() => {
      const s = getComputedStyle(document.activeElement)
      return `${s.outlineStyle} ${s.outlineWidth}`
    })
    assert.equal(outline, 'solid 2px')
    const small = await page.$$eval('#ml-root :is(button, .ml-row, .ml-table-filter)', els =>
      els
        .filter(el => el.offsetParent)
        .map(el => {
          const r = el.getBoundingClientRect()
          // 摺疊鈕以 ::after 延伸點擊範圍
          const hit = el.classList.contains('ml-fold') ? parseFloat(getComputedStyle(el, '::after').height) : r.height
          return { cls: el.className, w: Math.round(r.width), h: Math.round(hit) }
        })
        .filter(x => x.w < 24 || x.h < 24),
    )
    assert.deepEqual(small, [], JSON.stringify(small))
    await page.keyboard.press('Escape')
  })
  await check('窄視窗與觸控：三種介面的按鈕、清單與內文的工具，按得到的範圍至少 44px', async () => {
    try {
      for (const shell of ['entry', 'toolbar', 'tabs']) {
        await sw.evaluate(shell => Markloupe.saveSettings({ shell }), shell)
        for (const touch of [false, true]) {
          const pg = await openDoc()
          try {
            await pg.setViewportSize(touch ? { width: 1440, height: 900 } : { width: 420, height: 800 })
            if (touch) {
              const cdp = await ctx.newCDPSession(pg)
              await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
              await pg.waitForFunction(() => matchMedia('(pointer: coarse)').matches)
            }
            /** 從中心往四個方向走，直到點到的不是這個按鈕；捲得到的才算 */
            const small = (sel = '#ml-root :is(button, a.ml-row), .ml-menu button, .ml-toast button', must = '.ml-toast button') => pg.$$eval(sel, (els, must) => {
              const out = []
              for (const el of els) {
                if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue
                el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
                const r = el.getBoundingClientRect()
                const [x, y] = [r.x + r.width / 2, r.y + r.height / 2]
                const hit = (dx, dy) => el.contains(document.elementFromPoint(x + dx, y + dy))
                if (!hit(0, 0)) {
                  if (el.matches(must)) out.push({ cls: el.className, covered: true })
                  continue // 被面板蓋住
                }
                const reach = (dx, dy) => {
                  let n = 0
                  while (n < 44 && hit(dx * (n + 1), dy * (n + 1))) n++
                  return n
                }
                const [w, h] = [reach(-1, 0) + reach(1, 0) + 1, reach(0, -1) + reach(0, 1) + 1]
                if (w < 43 || h < 43) out.push({ cls: el.className || el.textContent, w, h })
              }
              return out
            }, must)
            const label = `${shell} ${touch ? '觸控' : '窄視窗'}`
            await inContentScript(pg, "Markloupe.toast('提示', [{ label: '復原', fn() {} }], 60000)")
            await pg.waitForSelector('.ml-toast.show button')
            assert.equal(await pg.locator('.ml-fold').count() > 0, true)
            assert.deepEqual(await small(), [], label)
            await inContentScript(pg, "Markloupe.toast('', [], 1)")
            await pg.waitForFunction(() => !document.querySelector('.ml-toast.show'))
            const menuBtn = pg.locator('.ml-table-copy, .ml-table .ml-more').filter({ visible: true }).first()
            await menuBtn.scrollIntoViewIfNeeded()
            await pg.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))) // 捲動事件晚到會關閉選單
            await menuBtn.click()
            await pg.waitForSelector('.ml-menu button')
            await opened(pg, '.ml-menu')
            assert.deepEqual(await small('.ml-menu button', '*'), [], `${label}：選單`) // 選單會蓋住旁邊的按鈕，只量選單
            await pg.keyboard.press('Escape')
            if (!touch) {
              await pg.keyboard.press('/')
              await pg.waitForSelector('.ml-panel')
              await pg.$eval('.ml-panel', el => Promise.all(el.getAnimations().map(a => a.finished))) // 展開時有縮放，量到的比實際小
              assert.deepEqual(await small(), [], `${label}：面板`)
            }
          } finally {
            await pg.close()
          }
        }
      }
    } finally {
      await sw.evaluate(() => Markloupe.saveSettings({ shell: 'toolbar' }))
    }
  })
  await check('觸控：排序的箭頭與拖拉欄寬的把手不重疊，每一欄的把手都加寬', async () => {
    const pg = await openDoc()
    try {
      const cdp = await ctx.newCDPSession(pg)
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
      await pg.waitForFunction(() => matchMedia('(pointer: coarse)').matches)
      const heads = await pg.locator('.ml-table th').evaluateAll(ths => {
        const table = ths[0].closest('table')
        return ths.filter(th => th.closest('table') === table).map(th => {
          th.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
          const r = th.getBoundingClientRect()
          const arrow = r.right - parseFloat(getComputedStyle(th, '::after').right) - 3
          return { arrow: document.elementFromPoint(arrow, r.y + r.height / 2) === th, grip: th.querySelector('.ml-col-resizer').offsetWidth }
        })
      })
      assert.ok(heads.length > 1)
      assert.deepEqual(heads.map(h => h.arrow), heads.map(() => true))
      assert.deepEqual(heads.map(h => h.grip), [...heads.slice(1).map(() => 24), 16])
    } finally {
      await pg.close()
    }
  })
  await check('圖片放大：鍵盤可開啟，焦點移到關閉鈕，Esc 關閉後焦點回到圖片', async () => {
    const img = page.locator('img.ml-zoomable').first()
    await img.focus()
    await page.keyboard.press('Enter')
    assert.equal(await visible(page, '.ml-viewer.open'), true)
    assert.equal(await page.evaluate(() => document.activeElement.className), 'ml-viewer-close')
    await page.keyboard.press('Escape')
    assert.equal(await visible(page, '.ml-viewer.open'), false)
    assert.equal(await page.evaluate(() => document.activeElement.classList.contains('ml-zoomable')), true)
    assert.equal(await page.getAttribute('img[alt="示意圖"]', 'aria-label'), '放大圖片：示意圖')
  })
  await check('圖片放大：對話框以圖片說明命名；開著時背景不能捲動，內文不重新換行，關閉後恢復', async () => {
    writeFileSync(join(work, 'view.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200"/></svg>')
    const file = join(work, 'viewer.md')
    writeFileSync(file, `# 圖片\n\n![架構圖](view.svg)\n\n![](view.svg)\n\n${'一段文字。\n\n'.repeat(120)}`)
    const vp = await openDoc(pathToFileURL(file).href)
    try {
      const width = () => vp.$eval('.markdown-body', el => el.getBoundingClientRect().width)
      const scrolled = async () => {
        const y = await vp.evaluate(() => scrollY)
        await vp.mouse.move(300, 500)
        await vp.mouse.wheel(0, 200)
        await vp.waitForTimeout(300)
        return (await vp.evaluate(() => scrollY)) !== y
      }
      const before = await width()
      for (const [i, name] of ['架構圖', '圖片'].entries()) {
        await vp.locator('img.ml-zoomable').nth(i).click()
        assert.equal(await vp.getAttribute('.ml-viewer.open', 'aria-label'), name)
        assert.equal(await scrolled(), false, '背景不捲動')
        assert.equal(await width(), before, '內文寬度不變')
        await vp.keyboard.press('Escape')
      }
      assert.equal(await scrolled(), true, '關閉後恢復捲動')
      assert.equal(await vp.evaluate(() => document.documentElement.className.includes('ml-viewing')), false)
    } finally {
      await vp.close()
    }
  })
  await check('原始文字：快捷鍵 r 來回切換', async () => {
    await page.keyboard.press('r')
    assert.equal(await visible(page, '.ml-source-view'), true)
    await page.keyboard.press('r')
    assert.equal(await visible(page, '.ml-body'), true)
  })
  await check('搜尋：按 / 進入，章節、功能、檔案一起找；方向鍵與 Enter 選取，輸入框內按 r 不觸發，Esc 先清除再離開', async () => {
    await page.locator('.ml-body').click({ position: { x: 5, y: 5 } })
    await page.keyboard.press('/')
    const inAsk = () => page.evaluate(() => document.activeElement.classList.contains('ml-ask-input'))
    const hits = () => page.$$eval('.ml-hits [role=option]', els => els.map(el => el.querySelector('.ml-row-name').firstChild.textContent + (el.getAttribute('aria-selected') === 'true' ? '*' : '')))
    assert.equal(await inAsk(), true)
    // 焦點框只畫在外層容器，輸入框本身不再疊一層
    assert.equal(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle), 'none')
    await page.keyboard.type('r')
    assert.equal(await visible(page, '.ml-body'), true, '輸入框裡的 r 不應切換原始文字')
    await page.fill('.ml-ask-input', '安全性')
    assert.deepEqual(await page.$$eval('.ml-hits .ml-group', els => els.map(el => el.textContent)), ['章節'])
    await page.keyboard.press('Enter')
    assert.equal(await page.evaluate(() => decodeURIComponent(location.hash)), '#安全性')
    assert.equal(await inAsk(), false, '選取後離開輸入框，快捷鍵才能接著用')
    // 功能：別名也找得到
    await page.keyboard.press('/')
    await page.keyboard.type('dark')
    assert.ok((await page.textContent('.ml-hits')).includes('主題：深色'))
    await page.keyboard.press('Escape')
    assert.equal(await page.inputValue('.ml-ask-input'), '')
    assert.equal(await visible(page, '.ml-hits'), false)
    assert.equal(await inAsk(), true, '第一次 Esc 清除文字')
    await page.keyboard.press('Escape')
    assert.equal(await inAsk(), false, '第二次離開輸入框')
    await page.keyboard.press('/')
    await page.keyboard.type('找不到這種東西')
    assert.equal(await page.textContent('.ml-hits'), '找不到「找不到這種東西」')
    await page.click('.ml-ask-clear')
    assert.equal(await visible(page, '.ml-hits'), false)
    // 方向鍵移動選取
    await page.keyboard.type('列印')
    const first = await hits()
    await page.keyboard.press('ArrowDown')
    const second = await hits()
    assert.ok(first[0].endsWith('*') && second[1].endsWith('*') && !second[0].endsWith('*'), JSON.stringify([first, second]))
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
  })
  await check('跳到內容：第一次 Tab 出現，按下後焦點移到畫面頂端的段落，不捲動；專注模式不需要', async () => {
    const file = join(work, 'skip.md')
    writeFileSync(file, `# 標題\n\n${Array.from({ length: 80 }, (_, i) => `第 ${i} 段 [連結${i}](https://example.com/${i})\n\n`).join('')}`)
    const sp = await openDoc(pathToFileURL(file).href)
    try {
      const skip = sp.locator('.ml-skip')
      const shown = () => skip.evaluate(el => getComputedStyle(el).opacity === '1')
      assert.equal(await shown(), false)
      await sp.keyboard.press('Tab')
      assert.equal(await sp.evaluate(() => document.activeElement.className.includes('ml-skip')), true)
      assert.equal(await shown(), true)
      await sp.keyboard.press('Enter')
      assert.equal(await sp.evaluate(() => document.activeElement.tagName), 'H1')
      // 捲到中間：從畫面頂端那一段接著走
      await sp.evaluate(() => scrollTo(0, 1500))
      await sp.waitForTimeout(100)
      const y = await sp.evaluate(() => scrollY)
      await skip.focus()
      await sp.keyboard.press('Enter')
      const [top, first] = await sp.evaluate(() => [scrollY, document.activeElement.textContent])
      assert.equal(top, y, '不捲動')
      await sp.keyboard.press('Tab')
      const [text, tabindex] = await sp.evaluate(() => [document.activeElement.textContent, document.querySelectorAll('.markdown-body > [tabindex]').length])
      assert.match(text, /^連結\d+$/)
      assert.ok(first.includes(text), `${first} → ${text}`)
      assert.equal(tabindex, 0, '離開後不留 tabindex')
      await sp.evaluate(() => document.activeElement.blur())
      await sp.keyboard.press('r')
      await skip.focus()
      await sp.keyboard.press('Enter')
      assert.equal(await sp.evaluate(() => document.activeElement.className), 'ml-source-view', '原始文字')
      await sp.keyboard.press('r')
      await sp.keyboard.press('f')
      assert.equal(await skip.isVisible(), false)
    } finally {
      await sp.close()
    }
  })
  await check('單鍵快捷鍵可以關閉：按鍵不作用，按鈕提示不再註明按鍵；Esc、Tab 與瀏覽器快捷鍵照常', async () => {
    await sw.evaluate(() => Markloupe.saveSettings({ singleKeys: false }))
    const kp = await openDoc(`http://127.0.0.1:${port}/docs/single-keys.md`) // 測試的擴充功能查得到網頁分頁的網址
    try {
      const state = () => kp.evaluate(() => [document.documentElement.className, document.activeElement.tagName, getComputedStyle(document.documentElement).fontSize, document.querySelector('.markdown-body').style.cssText])
      const before = await state()
      for (const key of ['t', 'r', 'w', 'd', '[', ']', 'f', 'n', 'p', '+', '-', '0', '/']) await kp.keyboard.press(key)
      assert.deepEqual(await state(), before)
      assert.equal((await sw.evaluate(() => Markloupe.loadSettings())).theme, 'auto')
      const titles = await kp.$$eval('#ml-root button[title]', els => els.map(el => el.title))
      assert.deepEqual(titles.filter(s => /（(?:[a-z/[\]] ?|.*鍵)/.test(s)), [])
      assert.ok(['切換原始文字', '專注模式', '離開專注模式', '顯示或隱藏側邊欄'].every(x => titles.includes(x)), titles.join('|'))
      await sw.evaluate(async url => onCommand('toggle-raw', (await chrome.tabs.query({ url }))[0]), kp.url())
      await kp.waitForFunction(() => document.documentElement.classList.contains('ml-raw'))
      await kp.setViewportSize({ width: 420, height: 800 })
      await sw.evaluate(async url => onCommand('toggle-raw', (await chrome.tabs.query({ url }))[0]), kp.url())
      await kp.waitForFunction(() => !document.documentElement.classList.contains('ml-raw'))
      await kp.click('.ml-tool-side')
      await kp.keyboard.press('Escape')
      assert.equal(await visible(kp, '.ml-panel'), false, 'Esc 照常')
    } finally {
      await kp.close()
      await sw.evaluate(() => Markloupe.saveSettings({ singleKeys: true }))
    }
  })
  await check('任務勾選框以任務文字命名，不含下層清單，操作提示作為說明', async () => {
    const file = join(work, 'task-names.md')
    writeFileSync(file, '# 任務\n\n- [ ] 買 **蘋果**\n  - [ ] 切片\n\n1. [x] 鬆散\n\n   補充說明\n')
    const ap = await openDoc(pathToFileURL(file).href)
    try {
      const boxes = await ap.$$eval('input.ml-task-box', els => els.map(el => [el.getAttribute('aria-label'), !!el.title]))
      assert.deepEqual(boxes, [['買 蘋果', true], ['切片', true], ['鬆散', true]])
    } finally {
      await ap.close()
    }
  })
  await check('窄螢幕收起的側邊欄不能取得焦點；打開後可以，改回寬視窗後恢復', async () => {
    const np = await openDoc()
    try {
      const closed = () => np.$eval('.ml-panel', el => el.hidden)
      assert.equal(await closed(), false)
      await np.setViewportSize({ width: 420, height: 800 })
      await np.waitForFunction(() => document.querySelector('.ml-panel').hidden)
      await np.keyboard.press('Tab')
      assert.equal(await np.evaluate(() => !!document.activeElement.closest('.ml-panel')), false)
      await np.click('.ml-tool-side')
      assert.equal(await closed(), false)
      assert.equal(await np.evaluate(() => !!document.activeElement.closest('.ml-panel')), true, '打開後焦點在側邊欄')
      for (const key of ['Tab', 'Shift+Tab']) {
        const seen = new Set()
        for (let i = 0; i < 40; i++) {
          await np.keyboard.press(key)
          seen.add(await np.evaluate(() => (document.activeElement.closest('.ml-panel') ? 'in' : document.activeElement.className)))
        }
        assert.deepEqual([...seen], ['in'], `${key} 留在側邊欄`)
      }
      await np.keyboard.press('Escape')
      assert.equal(await closed(), true)
      assert.equal(await np.evaluate(() => document.activeElement.classList.contains('ml-tool-side')), true, '關閉後焦點回到按鈕')
      await np.keyboard.press('/')
      await np.keyboard.type('a')
      for (let i = 0; i < 2; i++) await np.keyboard.press('Escape') // 先清除文字，再關側邊欄
      assert.equal(await np.evaluate(() => document.activeElement.classList.contains('ml-tool-side')), true, '從搜尋關閉後焦點也回到按鈕')
      for (const mode of ['r', 'f']) {
        await np.keyboard.press('t')
        await np.keyboard.press(mode)
        assert.equal(await closed(), true, `按 ${mode} 後側邊欄收起`)
        // 側邊欄沒有把 Tab 攔下來。Shift+Tab 會不會把焦點移出頁面各平台不同，只看第一次 Tab 的焦點
        await np.evaluate(() => {
          window.mlOnTab = e => e.key === 'Tab' && (window.mlTab = e)
          addEventListener('keydown', window.mlOnTab)
        })
        const tabs = []
        for (const key of ['Tab', 'Shift+Tab', 'Tab']) {
          await np.keyboard.press(key)
          tabs.push(await np.evaluate(() => [window.mlTab.defaultPrevented, document.activeElement.tagName, !!document.activeElement.closest('.ml-panel')]))
        }
        await np.evaluate(() => removeEventListener('keydown', window.mlOnTab))
        assert.deepEqual(tabs.map(([prevented, , inToc]) => prevented || inToc), [false, false, false], `按 ${mode} 後：${JSON.stringify(tabs)}`)
        assert.notEqual(tabs[0][1], 'BODY', `按 ${mode} 後 Tab 移到看得見的按鈕：${JSON.stringify(tabs)}`)
        await np.evaluate(() => document.activeElement.blur())
        await np.keyboard.press(mode)
      }
      await np.setViewportSize({ width: 1400, height: 800 })
      await np.waitForFunction(() => !document.querySelector('.ml-panel').hidden)
    } finally {
      await np.close()
    }
  })

  /* ---------- 摺疊 ---------- */
  const hiddenCount = () => page.locator('.markdown-body > [hidden]').count()
  await check('全部摺疊：單一 H1 時改摺 H2，H1 不摺', async () => {
    await act(page, 'foldAll')
    const h1Folded = await page.$eval('.markdown-body > h1', el => el.classList.contains('ml-folded'))
    assert.equal(h1Folded, false)
    assert.ok((await hiddenCount()) > 5)
    assert.equal(await visible(page, '.markdown-body > h2'), true)
  })
  await check('摺疊內容高度為 0', async () => {
    const hgt = await page.$eval('.markdown-body > .contains-task-list', el => el.getBoundingClientRect().height)
    assert.ok(hgt < 1, `height=${hgt}`)
  })
  await check('目錄標示被摺疊的段落', async () => {
    assert.ok((await page.locator('.ml-toc-folded').count()) >= 3)
    assert.ok((await page.locator('.ml-toc-inside-fold').count()) >= 1)
  })
  await check('快捷鍵 n／p：跳到下一個或上一個標題，略過被摺疊的標題', async () => {
    const np = await openDoc(`${pathToFileURL(join(root, 'docs/demo.md')).href}#capacity`)
    // 停在頂端（scroll-margin-top 的位置）的標題
    const atTop = () =>
      np.evaluate(() => {
        const hs = [...document.querySelectorAll('.markdown-body :is(h1, h2, h3, h4, h5, h6)')]
        const line = parseFloat(getComputedStyle(hs[0]).scrollMarginTop)
        return hs.find(h => Math.abs(h.getBoundingClientRect().top - line) < 2)?.id ?? null
      })
    const press = async (key, id) => {
      await np.keyboard.press(key)
      await np.waitForFunction(i => location.hash === `#${i}`, id, { timeout: 3000 }).catch(async () => {
        throw new Error(`按 ${key} 應跳到 #${id}，實際是 ${await np.evaluate(() => location.hash)}`)
      })
    }
    try {
      await np.bringToFront()
      // 圖表畫完、字型載入後版面才固定，之前跳到的標題會被往下推
      await np.waitForFunction(() => !document.querySelector('.ml-mermaid-pending') && document.querySelector('.ml-mermaid svg'))
      await np.evaluate(() => document.fonts.ready)
      await np.evaluate(() => document.getElementById('capacity').scrollIntoView({ block: 'start' }))
      await press('n', 'rollback')
      assert.equal(await atTop(), 'rollback')
      await press('p', 'capacity')
      assert.equal(await atTop(), 'capacity')
      await press('n', 'rollback')
      await press('n', 'risks')
      // 摺疊 Risks：底下的兩個小節看不到，下一個是 Timeline
      await np.click('#risks .ml-fold')
      await press('n', 'timeline')
      // 頁尾的標題捲不到頂端，連按 n 仍逐一往下，不會停在同一個
      await press('n', 'appendix')
      await press('n', 'contacts')
      await press('n', 'glossary')
      await press('p', 'contacts')
      // 在頁首按 n：第一個標題已在眼前，直接到第二個
      await np.evaluate(() => scrollTo(0, 0))
      await press('n', 'checklist')
    } finally {
      await np.close()
    }
  })
  await check('專注模式：f 或工具列的按鈕（窄螢幕在「更多」裡）進入，隱藏工具列與側邊欄；重新整理後保留，按 f 或右上角按鈕離開', async () => {
    const fp = await openDoc()
    const visible = sel => fp.locator(sel).first().isVisible()
    try {
      await fp.bringToFront()
      await fp.keyboard.press('f')
      await fp.waitForFunction(() => document.documentElement.classList.contains('ml-focus'))
      assert.equal(await visible('.ml-toolbar'), false)
      assert.equal(await visible('.ml-panel'), false)
      assert.ok((await fp.textContent('.ml-toast')).includes('按 f 或右上角的按鈕離開'))
      // 只影響目前分頁，重新整理後保留
      await fp.reload()
      await fp.waitForFunction(() => document.documentElement.classList.contains('ml-focus'))
      await fp.keyboard.press('f')
      await fp.waitForFunction(() => !document.documentElement.classList.contains('ml-focus'))
      assert.equal(await visible('.ml-toolbar'), true)
      await fp.click('.ml-tool-focus')
      await fp.waitForFunction(() => document.documentElement.classList.contains('ml-focus'))
      // 只用滑鼠：右上角的按鈕離開
      await fp.click('.ml-focus-exit')
      await fp.waitForFunction(() => !document.documentElement.classList.contains('ml-focus'))
      assert.equal(await visible('.ml-focus-exit'), false)
      await fp.setViewportSize({ width: 420, height: 800 })
      await fp.click('.ml-tool-more')
      await fp.click('.ml-menu-item:has-text("專注模式")')
      await fp.waitForFunction(() => document.documentElement.classList.contains('ml-focus'))
      await fp.click('.ml-focus-exit')
      await fp.waitForFunction(() => !document.documentElement.classList.contains('ml-focus'))
    } finally {
      await fp.close()
    }
  })
  await check('目錄的任務完成數：每一節含子章節，全部完成時換色，沒有任務的章節不顯示', async () => {
    const file = join(work, 'toc-tasks.md')
    writeFileSync(file, ['# 甲', '', '## 乙', '', '- [x] 乙一', '- [ ] 乙二', '', '## 丙', '', '- [x] 丙一', '', '# 丁', '', '沒有任務'].join('\n'))
    const tp = await openDoc(pathToFileURL(file).href)
    try {
      const badge = name => tp.locator('.ml-toc-list li', { has: tp.locator(`a:text-is("${name}")`) }).locator('.ml-toc-tasks')
      assert.equal(await badge('甲').textContent(), '2/3')
      assert.equal(await badge('乙').textContent(), '1/2')
      assert.equal(await badge('丙').textContent(), '1/1')
      assert.equal(await badge('丙').evaluate(el => el.classList.contains('ml-toc-tasks-done')), true)
      assert.equal(await badge('乙').getAttribute('title'), '完成 1／2 項任務')
      assert.equal(await badge('丁').count(), 0)
    } finally {
      await tp.close()
    }
  })
  await check('目錄高亮：頁尾的短章節捲不到頂端，跳轉的目標與捲到底時仍標示正確', async () => {
    const demoUrl = pathToFileURL(join(root, 'docs/demo.md')).href
    const tp = await openDoc(`${demoUrl}#glossary`)
    const active = () => tp.locator('.ml-toc-list li.active > a').textContent()
    let step = ''
    const activeIs = (text, name) => {
      step = name
      return tp.waitForFunction(t => document.querySelector('.ml-toc-list li.active > a')?.textContent === t, text)
    }
    try {
      // 圖表畫好時高度會變，瀏覽器跟著調整捲動位置：正好在捲動時畫好，就捲不到開頭
      await tp.waitForSelector('.ml-mermaid svg:not(.ml-icon)', { state: 'attached', timeout: 45000 })
      // 網址 #glossary 開啟：捲到底，Glossary 到不了頂端
      await activeIs('Glossary', '開啟 #glossary')
      // 從目錄點 Contacts：同樣在頁尾，要標示 Contacts 而不是最後一個標題
      await tp.click('.ml-toc-list a:text-is("Contacts")')
      await activeIs('Contacts', '點 Contacts')
      // 網址改成 #rollback：一般的章節照樣標示
      await tp.evaluate(() => (location.hash = '#rollback'))
      await activeIs('Rollback', '換成 #rollback')
      // 自己捲到底（沒有跳轉目標）：標示畫面內最後一個標題；滾輪要送到最前面的分頁
      await tp.bringToFront()
      await tp.mouse.move(800, 500)
      await tp.mouse.wheel(0, 5000)
      await activeIs('Glossary', '捲到底')
      // 往上捲回開頭：恢復一般規則
      await tp.mouse.wheel(0, -50000)
      await activeIs('Release Plan — v2.4', '捲回開頭')
    } catch (e) {
      throw new Error(`${e.message.split('\n')[0]}；${step}時標示 ${await active().catch(() => '無')}，捲到 ${await tp.evaluate(() => `${scrollY}/${document.documentElement.scrollHeight - innerHeight}`)}`)
    } finally {
      await tp.close()
    }
  })
  await check('目錄很長時，目前章節一直在清單的可見範圍內；頁面不跟著捲動，Tab 的起點不移到目錄', async () => {
    const file = join(work, 'long-toc.md')
    writeFileSync(file, `# 長目錄\n\n${Array.from({ length: 80 }, (_, i) => `## 節 ${i}\n\n${'內文。\n\n'.repeat(8)}`).join('')}`)
    const tp = await openDoc(pathToFileURL(file).href)
    try {
      const state = () =>
        tp.evaluate(() => {
          const box = document.querySelector('.ml-toc-nav').getBoundingClientRect()
          const li = document.querySelector('.ml-toc-list li.active')
          const r = li.getBoundingClientRect()
          return { text: li.textContent, seen: r.top >= box.top - 1 && r.bottom <= box.bottom + 1 }
        })
      for (const n of [60, 79, 5]) {
        await tp.evaluate(n => scrollTo(0, scrollY + document.querySelectorAll('.markdown-body h2')[n].getBoundingClientRect().top - 60), n)
        const y = await tp.evaluate(() => scrollY)
        await tp.waitForFunction(n => [...document.querySelectorAll('.ml-toc-list li')].findIndex(li => li.classList.contains('active')) >= Math.min(n, 70), n)
        await tp.waitForTimeout(100)
        const { text, seen } = await state()
        assert.ok(seen, `捲到第 ${n} 節：${text}`)
        assert.equal(await tp.evaluate(() => scrollY), y)
      }
      await tp.keyboard.press('Tab')
      assert.equal(await tp.evaluate(() => !!document.activeElement.closest('.ml-panel')), false)
    } finally {
      await tp.close()
    }
  })
  await check('回到頂部按鈕：捲動後才出現，出現前保留位置，其他按鈕不位移', async () => {
    const tp = await openDoc(pathToFileURL(join(root, 'docs/demo.md')).href)
    try {
      const xs = () => tp.$$eval('.ml-toolbar button:not(.ml-up)', els => els.map(el => Math.round(el.getBoundingClientRect().left)))
      // 同一份文件會還原上次的捲動位置（其他檢查可能捲過），先回到頂端
      // 還原可能在這之後才完成，所以邊等邊捲
      await tp.waitForFunction(() => (scrollTo(0, 0), getComputedStyle(document.querySelector('.ml-toolbar .ml-up')).visibility === 'hidden'))
      const before = await xs()
      await tp.evaluate(() => scrollTo(0, 1200))
      await tp.waitForFunction(() => getComputedStyle(document.querySelector('.ml-toolbar .ml-up')).visibility === 'visible')
      assert.deepEqual(await xs(), before, '其他按鈕的位置不變')
      await tp.click('.ml-toolbar .ml-up')
      await tp.waitForFunction(() => scrollY === 0)
    } finally {
      await tp.close()
    }
  })
  await check('寬視窗下對齊文字欄：數學公式區塊、Mermaid 錯誤訊息不會超出或偏離文字欄', async () => {
    const edges = async (file, sel) => {
      const p = await openDoc(pathToFileURL(join(root, file)).href)
      try {
        await p.setViewportSize({ width: 1900, height: 900 })
        await p.waitForSelector(sel, { timeout: 15000 })
        return await p.evaluate(sel => {
          const box = el => [Math.round(el.getBoundingClientRect().left), Math.round(el.getBoundingClientRect().right)]
          const target = document.querySelector(sel)
          return { text: box(document.querySelector('.markdown-body > h1')), block: box(target.closest('.markdown-body > *')) }
        }, sel)
      } finally {
        await p.close()
      }
    }
    // 外距簡寫（margin: 0 0 16px）會蓋掉文字欄置中用的左右 auto
    const math = await edges('test/fixtures/math.md', '.markdown-body > .math-display')
    assert.deepEqual(math.block, math.text, '數學公式區塊應與文字欄同寬同位置')
    // 很長的錯誤訊息不應把區塊撐出文字欄
    const err = await edges('test/fixtures/mermaid.md', '.ml-mermaid-error')
    assert.ok(err.block[0] >= err.text[0] && err.block[1] <= err.text[1], `Mermaid 錯誤區塊 ${err.block} 應在文字欄 ${err.text} 內`)
  })
  await check('再按全部摺疊不會卡住；全部展開恢復', async () => {
    await act(page, 'foldAll')
    assert.ok((await hiddenCount()) > 0, '再按一次仍是摺疊狀態')
    await act(page, 'unfoldAll')
    assert.equal(await hiddenCount(), 0)
    assert.equal(await page.locator('.ml-toc-folded').count(), 0)
  })
  await check('快捷鍵 [ ] 摺疊與展開', async () => {
    await page.keyboard.press('[')
    assert.ok((await hiddenCount()) > 0)
    await page.keyboard.press(']')
    assert.equal(await hiddenCount(), 0)
  })
  await check('單一標題摺疊與展開', async () => {
    const h2 = page.locator('.markdown-body > h2').first()
    await h2.locator('.ml-fold').click()
    assert.equal(await visible(page, '.markdown-body .contains-task-list'), false)
    await h2.locator('.ml-fold').click()
    assert.equal(await visible(page, '.markdown-body .contains-task-list'), true)
  })
  await check('Ctrl+F 命中摺疊內容（beforematch）自動展開', async () => {
    const h2 = page.locator('.markdown-body > h2').first()
    await h2.locator('.ml-fold').click()
    assert.equal(await page.getAttribute('.markdown-body > .contains-task-list', 'hidden'), 'until-found')
    // 模擬瀏覽器尋找：先移除 hidden 再觸發 beforematch
    await page.$eval('.markdown-body > .contains-task-list', el => {
      el.removeAttribute('hidden')
      el.dispatchEvent(new Event('beforematch', { bubbles: true }))
    })
    assert.equal(await h2.evaluate(el => el.classList.contains('ml-folded')), false)
    assert.equal(await hiddenCount(), 0)
  })
  await check('大檔摺疊改用一般隱藏（fast 模式）', async () => {
    const big = join(work, 'big.md')
    const parts = ['# 大檔']
    for (let i = 0; i < 400; i++) parts.push(`## 第 ${i} 章`, ...Array.from({ length: 8 }, (_, j) => `段落 ${i}-${j}`))
    writeFileSync(big, parts.join('\n\n'))
    const bp = await openDoc(pathToFileURL(big).href)
    assert.equal(await bp.$eval('.markdown-body', el => el.dataset.mlFoldMode), 'fast')
    await bp.keyboard.press('[')
    const hidden = await bp.$$eval('.markdown-body > [data-ml-fold]', els => [els.length, els.filter(e => e.hasAttribute('hidden')).length, getComputedStyle(els[0]).display])
    assert.ok(hidden[0] > 3000, `摺疊節點 ${hidden[0]}`)
    assert.equal(hidden[1], 0, '大檔不應使用 hidden=until-found')
    assert.equal(hidden[2], 'none')
    await bp.keyboard.press(']')
    assert.equal(await bp.locator('.markdown-body > [data-ml-fold]').count(), 0)
    assert.equal(await page.$eval('.markdown-body', el => el.dataset.mlFoldMode), 'find')
    await bp.close()
  })
  await check('點目錄中被摺疊的項目會展開並跳轉', async () => {
    await page.keyboard.press('[')
    await page.click('.ml-toc-list a:text("第三層標題")')
    assert.equal(await visible(page, '#第三層標題'), true)
    // 確實捲到該標題（位於工具列下方附近）
    // 其餘段落仍摺疊、文件變短時捲不到頂端，此時應已捲到底
    const r = await page.locator('#第三層標題').evaluate(el => {
      const se = document.scrollingElement
      return { top: el.getBoundingClientRect().top, atEnd: se.scrollTop + innerHeight >= se.scrollHeight - 2, scrolled: se.scrollTop > 0 }
    })
    assert.ok(r.scrolled && r.top >= 0 && (r.top < 120 || r.atEnd), JSON.stringify(r))
    await page.keyboard.press(']')
  })

  /* ---------- http ---------- */
  const p4 = await openDoc(`http://127.0.0.1:${port}/docs/readme.md`)
  await check('http:// 渲染', async () => {
    assert.equal(await p4.locator('.markdown-body h1').count(), 1)
    assert.equal(await p4.locator('.ml-side-tabs button:text("檔案")').isVisible(), false, '網路上的頁面沒有檔案分頁')
    // 網頁上沒有最近分頁：同源的網站讀得到頁面 DOM
    assert.equal(await p4.locator('.ml-recent').count(), 0)
    assert.equal(await p4.locator('.ml-side-tabs button:text("最近")').isVisible(), false)
    assert.equal(await p4.locator('input.ml-task-box').first().getAttribute('data-ml-readonly'), 'taskReadonlyRemote')
  })
  await check('網頁上的分頁狀態不寫進網站的儲存空間（網站無法藉此偵測 Markloupe）', async () => {
    await p4.bringToFront()
    await p4.locator('.ml-body').click({ position: { x: 5, y: 5 } })
    const before = await widthOf(p4)
    await p4.keyboard.press('w')
    assert.notEqual(await widthOf(p4), before, '寬度仍可在本頁切換')
    const keys = await p4.evaluate(() => [...Object.keys(sessionStorage), ...Object.keys(localStorage)])
    assert.deepEqual(keys.filter(k => k.startsWith('markloupe')), [])
    await p4.reload()
    await p4.waitForSelector('#ml-root .markdown-body h1')
    assert.equal(await widthOf(p4), before, '重新整理後回到預設值')
  })
  await check('外部連結開新分頁；錨點、腳註、同站連結不受影響', async () => {
    const attrs = (pg, sel) => pg.locator(sel).first().evaluate(a => `${a.target}|${a.rel}`)
    assert.equal(await attrs(page, '.markdown-body a[href="https://example.com"]'), '_blank|noopener noreferrer')
    assert.equal(await attrs(p4, '.markdown-body a[href="https://example.com"]'), '_blank|noopener noreferrer')
    assert.equal(await attrs(p4, '.markdown-body a[href="./other.md"]'), '|')
    assert.equal(await page.locator('.markdown-body a[target][href^="#"]').count(), 0)
  })
  await check('非 .md 網址不接管', async () => {
    await p4.goto(`http://127.0.0.1:${port}/notes.txt`)
    await p4.waitForTimeout(500)
    assert.equal(await p4.locator('#ml-root').count(), 0)
  })
  await check('關閉「外部連結開新分頁」後連結維持原樣', async () => {
    await sw.evaluate(() => Markloupe.saveSettings({ linkNewTab: false }))
    try {
      const lp = await openDoc()
      assert.equal(await lp.locator('.markdown-body a[target]').count(), 0)
      await lp.close()
    } finally {
      await sw.evaluate(() => Markloupe.saveSettings({ linkNewTab: true }))
    }
  })
  await check('front matter 的 lang：去掉引號與行尾註解後套用到閱讀頁', async () => {
    const lang = join(work, 'export', 'lang.md')
    writeFileSync(lang, "---\ntitle: x\nlang: 'en' # 註解\n---\n\n# x\n")
    const gp = await openDoc(pathToFileURL(lang).href)
    try {
      assert.equal(await gp.$eval('.markdown-body', el => el.lang), 'en', '單引號與行尾註解')
    } finally {
      await gp.close()
    }
  })
  await check('擴充語法：容器區塊套用提示框樣式、details 可摺疊、定義清單', async () => {
    const ep = await openDoc(pathToFileURL(join(root, 'test/fixtures/extended.md')).href)
    try {
      const alerts = await ep.$$eval('.markdown-body blockquote.markdown-alert', els =>
        els.map(el => [el.className.replace('markdown-alert ', ''), el.querySelector('.markdown-alert-title')?.textContent]),
      )
      assert.deepEqual(alerts, [
        ['markdown-alert-tip', 'Tip'],
        ['markdown-alert-warning', '自訂標題'],
        ['markdown-alert-caution', 'Caution'],
        ['markdown-alert-note', '方括號標題'],
      ])
      assert.equal(await ep.locator('blockquote.markdown-alert-warning li').count(), 1, '容器內的 Markdown 照常解析')
      assert.equal(await ep.textContent('.markdown-body details > summary'), '點我展開')
      assert.equal(await ep.locator('.markdown-body details[open]').count(), 0, 'details 預設收合')
      assert.ok((await ep.textContent('.markdown-body')).includes('::: unknown'), '未知的容器保留原文')
      assert.deepEqual(await ep.$$eval('.markdown-body dl > *', els => els.map(el => el.tagName)), ['DT', 'DD', 'DT', 'DD', 'DD'])
    } finally {
      await ep.close()
    }
  })
  await check('解析邊界：大量特殊寫法不卡住渲染；行首 $$ 公式後接文字不吞掉後文；引用編號連結、提示框類型與 front matter', async () => {
    const dir = join(work, 'edge-render')
    mkdirSync(dir, { recursive: true })
    const heavy = [
      '# 大量特殊寫法',
      '',
      `> [!note] x${' '.repeat(40000)}y`,
      '',
      Array.from({ length: 8000 }, () => '$$x').join('\n'),
      '',
      '$` '.repeat(80000),
      '',
      `\`\`\`js {${Array.from({ length: 1700 }, (_, i) => `${i * 10001 + 1}-${i * 10001 + 10001}`).join(',')}}`,
      'a',
      '```',
      '',
      '## 結尾',
      '',
    ].join('\n')
    writeFileSync(join(dir, 'heavy.md'), heavy)
    const t0 = Date.now()
    const hp = await openDoc(pathToFileURL(join(dir, 'heavy.md')).href, 20000)
    try {
      await hp.waitForSelector('.markdown-body h2')
      assert.ok(Date.now() - t0 < 10000, `渲染耗時 ${Date.now() - t0}ms`)
      assert.equal(await hp.locator('.markdown-body pre .code-line').count(), 1)
    } finally {
      await hp.close()
    }
    const md = [
      '---',
      'title: "a # b"',
      'note: 文字 # 註解',
      'a: 1\rb: 2',
      '---',
      '# 解析邊界',
      '',
      '$$E=mc^2$$ is famous.',
      '',
      '## 公式後的標題',
      '',
      '$$ is the shell PID.',
      '',
      'Price: 5$$',
      '',
      'See [[1]](https://example.com/ref) and [[筆記]]',
      '',
      '> [!constructor]',
      '> 內容',
      '',
      '- [ ] 第一項',
      '-',
      '  [ ] 下一行才寫勾選框',
      '- - [ ] 兩個清單符號',
      '',
    ].join('\n')
    writeFileSync(join(dir, 'edge.md'), md)
    const ep = await openDoc(pathToFileURL(join(dir, 'edge.md')).href)
    try {
      assert.equal(await ep.getAttribute('.markdown-body h2', 'data-ml-text'), '公式後的標題', '$$ 公式後接文字不吞掉後面的標題')
      assert.equal(await ep.locator('.markdown-body p .math-display, .markdown-body p .katex-display').count() > 0, true, '行內的 $$ 公式')
      assert.ok((await ep.textContent('.markdown-body')).includes('$$ is the shell PID.'), '沒有結尾的 $$ 照原文')
      assert.deepEqual(await ep.$eval('.markdown-body a[href="https://example.com/ref"]', a => a.textContent), '[1]')
      assert.equal(await ep.locator('.markdown-body a[href="筆記.md"], .markdown-body a[href="%E7%AD%86%E8%A8%98.md"]').count(), 1)
      assert.equal(await ep.locator('blockquote.markdown-alert-note').count(), 1, '[!constructor] 照未知類型顯示成 note')
      const fm = await ep.$$eval('.ml-fm-list > *', els => els.map(e => e.textContent))
      assert.deepEqual(fm, ['title', 'a # b', 'note', '文字', 'a', '1', 'b', '2'])
      // front matter 中單獨的 \r 也算一行（0 起算）：第一項在第 21 行，下一行才寫勾選框的在第 23 行
      const lines = await ep.$$eval('input.ml-task-box', els => els.map(b => b.dataset.mlLine))
      assert.deepEqual(lines, ['21', '23', '24'])
    } finally {
      await ep.close()
    }
    writeFileSync(join(dir, 'empty-fm.md'), '---\n---\n# 空的 front matter\n')
    const fp = await openDoc(pathToFileURL(join(dir, 'empty-fm.md')).href)
    try {
      assert.equal(await fp.locator('.ml-frontmatter, .markdown-body hr').count(), 0)
    } finally {
      await fp.close()
    }
  })
  await check('標題 id 不使用介面保留的 ml- 前綴；腳註預覽只顯示腳註區的內容', async () => {
    const dir = join(work, 'edge-render')
    writeFileSync(
      join(dir, 'ids.md'),
      ['# ml-mermaid-1', '', '```mermaid', 'flowchart LR', '  A --> B', '```', '', '## dml-mermaid-1', '', '偽造的腳註<sup class="footnote-ref"><a href="#ml-root">1</a></sup>', ''].join('\n'),
    )
    const ip = await openDoc(pathToFileURL(join(dir, 'ids.md')).href)
    try {
      await ip.waitForSelector('.ml-mermaid-view svg')
      assert.deepEqual(await ip.$$eval('.markdown-body :is(h1, h2)', els => els.map(e => e.id)), ['h-ml-mermaid-1', 'h-dml-mermaid-1'])
      await ip.hover('.markdown-body sup.footnote-ref a')
      await ip.waitForTimeout(600)
      assert.equal(await ip.locator('.ml-fn-pop').count(), 0)
    } finally {
      await ip.close()
    }
  })
  await check('Obsidian 語法：[[Page.mdx]] 連到 .mdx 檔，不補 .md', async () => {
    const file = join(work, 'wikilink-mdx.md')
    writeFileSync(file, '# 連結\n\n[[Page.mdx]]\n')
    const wp = await openDoc(pathToFileURL(file).href)
    try {
      assert.equal(await wp.getAttribute('.markdown-body p a', 'href'), 'Page.mdx')
    } finally {
      await wp.close()
    }
  })
  await check('Obsidian 語法：[[wikilink]] 連到同資料夾的筆記與標題，![[圖片]] 顯示圖片，提示框可摺疊與自訂標題', async () => {
    const dir = join(work, 'obsidian')
    mkdirSync(dir, { recursive: true })
    copyFileSync(join(root, 'test/fixtures/obsidian.md'), join(dir, 'obsidian.md'))
    writeFileSync(join(dir, 'pic.png'), PNG)
    const op = await openDoc(pathToFileURL(join(dir, 'obsidian.md')).href)
    try {
      const links = await op.$$eval('.markdown-body :is(p, td) > a', els => els.map(a => [a.getAttribute('href'), a.textContent]))
      assert.deepEqual(links, [
        ['Other%20Note.md', 'Other Note'],
        ['Folder/Sub%20Note.md', '別名'],
        ['Other%20Note.md#some-heading', 'Other Note > Some Heading'],
        [`#${encodeURIComponent('本頁標題')}`, '本頁標題'],
        ['Other%20Note.md', 'Other Note > ^abc123'],
        ['report.pdf', 'report.pdf'],
        ['v1.2%20notes.md', 'v1.2 notes'],
        ['Embedded%20Note.md', 'Embedded Note'],
        ['Other%20Note.md', '表格別名'],
      ])
      assert.equal(await op.textContent('.markdown-body p code'), '[[不是連結]]')
      assert.ok((await op.textContent('.markdown-body')).includes('與 [[跳脫]] 保持原文'))
      await op.waitForFunction(() => document.querySelector('.markdown-body img').complete)
      assert.deepEqual(await op.$eval('.markdown-body img', img => [img.getAttribute('src'), img.getAttribute('width'), img.naturalWidth]), ['pic.png', '120', 1])
      const callouts = () =>
        op.$$eval('.markdown-body .markdown-alert', els =>
          els.map(el => [el.tagName, el.className.replace('markdown-alert ', ''), el.querySelector('.markdown-alert-title').innerHTML, el.open ?? null]),
        )
      assert.deepEqual(await callouts(), [
        ['DETAILS', 'markdown-alert-note', '可以收合嗎？', false],
        ['DETAILS', 'markdown-alert-tip', '預設展開', true],
        ['BLOCKQUOTE', 'markdown-alert-caution', '自訂 <strong>標題</strong>', null],
        ['BLOCKQUOTE', 'markdown-alert-note', 'Custom', null],
        ['BLOCKQUOTE', 'markdown-alert-note', 'Note', null],
      ])
      assert.equal(await op.locator('.markdown-body p:text-is("收合的內容")').isVisible(), false)
      await op.click('summary:has-text("可以收合嗎")')
      assert.equal(await op.locator('.markdown-body p:text-is("收合的內容")').isVisible(), true)
      await op.screenshot({ path: join(shotDir, 'ml-obsidian.png'), fullPage: true })
    } finally {
      await op.close()
    }
  })
  await check('程式碼行號：{2,4-5} 標示指定行、跨行的語法標色每行各自完整；行號依設定與區塊標記顯示，複製不含行號', async () => {
    const md = [
      '# 程式碼行號', '',
      '```js {2,4-5}', 'const a = 1', 'const b = 2', '/* 跨行', '註解 */', 'const c = 3', '```', '',
      '```py showLineNumbers', 'print(1)', '```', '',
      '```txt :no-line-numbers', 'x', '```', '',
      '    indented', '    code', '',
      '```', ...Array.from({ length: 1000 }, (_, i) => `line ${i + 1}`), '```', '',
    ].join('\n')
    const file = join(work, 'code-lines.md')
    writeFileSync(file, md)
    const numbers = pg => pg.$$eval('.markdown-body pre > code', els => els.map(c => getComputedStyle(c.querySelector('.code-line'), '::before').content !== 'none'))
    let lp = await openDoc(pathToFileURL(file).href)
    try {
      const first = await lp.$eval('.markdown-body pre > code', c => ({
        text: c.textContent,
        lines: c.querySelectorAll(':scope > .code-line').length,
        hl: [...c.querySelectorAll(':scope > .code-line')].flatMap((l, i) => (l.classList.contains('code-line-hl') ? [i + 1] : [])),
        comments: [...c.querySelectorAll(':scope > .code-line')].map(l => l.querySelector('.hljs-comment')?.textContent ?? null),
      }))
      assert.deepEqual(first, {
        text: 'const a = 1\nconst b = 2\n/* 跨行\n註解 */\nconst c = 3\n',
        lines: 5,
        hl: [2, 4, 5],
        comments: [null, null, '/* 跨行', '註解 */', null],
      })
      assert.ok(await lp.$eval('.markdown-body pre > code', c => c.classList.contains('language-js')), '語言後的 {…} 不影響語言辨識')
      assert.deepEqual(await numbers(lp), [false, true, false, false, false])
      assert.ok(await lp.$eval('.markdown-body .ml-code:last-of-type code', c => c.classList.contains('code-digits-4')))
      await ctx.grantPermissions(['clipboard-read', 'clipboard-write'])
      await lp.bringToFront()
      await lp.click('.ml-code >> nth=0 >> .ml-code-copy')
      await until(async () => (await lp.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n') === 'const a = 1\nconst b = 2\n/* 跨行\n註解 */\nconst c = 3\n')
    } finally {
      await lp.close()
    }
    await sw.evaluate(() => Markloupe.saveSettings({ codeLineNumbers: true }))
    lp = await openDoc(pathToFileURL(file).href)
    try {
      assert.deepEqual(await numbers(lp), [true, true, false, true, true])
      const gutter = await lp.$$eval('.markdown-body pre > code', els => els.map(c => getComputedStyle(c).getPropertyValue('--ml-gutter').trim()))
      assert.equal(gutter[4], '4ch')
    } finally {
      await lp.close()
      await sw.evaluate(() => Markloupe.saveSettings({ codeLineNumbers: false }))
    }
  })
  await check('失效連結：本機文件中指向不存在的檔案或資料夾的相對連結加上標示，建立檔案後自動更新會取消；匯出不帶標示', async () => {
    const dir = join(work, 'links')
    mkdirSync(join(dir, 'sub'), { recursive: true })
    writeFileSync(join(dir, 'exists.md'), '# x\n')
    writeFileSync(join(dir, 'sub', 'inner.md'), '# x\n')
    const doc = [
      '# 連結檢查', '',
      '[存在](exists.md) [不存在](missing.md) [子資料夾](sub/inner.md) [子資料夾中不存在](sub/none.md)',
      '[不存在的資料夾](nodir/x.md) [上一層](../links/exists.md) [資料夾](sub/) [錨點](exists.md#x) [本頁](#連結檢查)',
      '[網址](https://example.com/none.md) [[missing note]] [大小寫](EXISTS.md) [有標題](gone.md "原標題")', '',
    ].join('\n')
    const file = join(dir, 'doc.md')
    writeFileSync(file, doc)
    const broken = pg => pg.$$eval('.markdown-body a.ml-link-broken', els => els.map(a => [a.textContent, a.title]))
    // Windows 與 macOS 的檔案系統不分大小寫
    const caseBroken = process.platform === 'linux' ? [['大小寫', '找不到這個檔案']] : []
    const want = [
      ['不存在', '找不到這個檔案'],
      ['子資料夾中不存在', '找不到這個檔案'],
      ['不存在的資料夾', '找不到這個檔案'],
      ['missing note', '找不到這個檔案'],
      ...caseBroken,
      ['有標題', '原標題\n找不到這個檔案'],
    ]
    const lp = await openDoc(pathToFileURL(file).href)
    try {
      await lp.bringToFront()
      await until(async () => (await broken(lp)).length === want.length, 5000).catch(() => {})
      assert.deepEqual(await broken(lp), want)
      const { html } = await exportFrom(lp)
      assert.ok(!/class="[^"]*ml-link-broken/.test(html))
      assert.ok(!html.includes('找不到這個檔案'))
      assert.match(html, /title="原標題"/)
      writeFileSync(join(dir, 'missing.md'), '# x\n')
      writeFileSync(file, doc + '\n已建立 missing.md\n')
      await pageUntil(lp, () => document.body.innerText.includes('已建立 missing.md'), 8000)
      await until(async () => (await broken(lp)).length === want.length - 1, 5000).catch(() => {})
      assert.deepEqual(await broken(lp), want.slice(1))
    } finally {
      await lp.close()
    }
    await sw.evaluate(() => Markloupe.saveSettings({ linkCheck: false }))
    const off = await openDoc(pathToFileURL(file).href)
    try {
      await new Promise(r => setTimeout(r, 500))
      assert.deepEqual(await broken(off), [])
    } finally {
      await off.close()
      await sw.evaluate(() => Markloupe.saveSettings({ linkCheck: true }))
    }
  })
})
