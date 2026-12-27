// 複製內容、原文與位置
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { act, check, ctx, localMd, localMermaid, openDoc, PNG, run, sw, until, work } from './harness.mjs'

await run(async () => {
  // Windows 的剪貼簿會把 \n 存成 \r\n，讀回時統一換行再比對
  const clip = pg => pg.evaluate(() => navigator.clipboard.readText()).then(t => t.replace(/\r\n/g, '\n'))
  async function copyVia(pg, button, item) {
    await pg.evaluate(() => document.querySelector('.ml-toast')?.classList.remove('show'))
    await button.click()
    await pg.click(`.ml-menu-item:has-text("${item}")`)
    await pg.waitForSelector('.ml-toast.show')
  }
  async function copyClick(pg, button) {
    await pg.evaluate(() => document.querySelector('.ml-toast')?.classList.remove('show'))
    await button.click()
    await pg.waitForSelector('.ml-toast.show')
  }
  async function copyAct(pg, id) {
    await pg.evaluate(() => document.querySelector('.ml-toast')?.classList.remove('show'))
    await act(pg, id)
    await pg.waitForSelector('.ml-toast.show')
  }
  await check('複製內容：HTML 裡的 Mermaid 圖換成淺色 PNG，語法錯誤的保留原始碼，純文字仍是 Markdown', async () => {
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'])
    const before = (await sw.evaluate(() => Markloupe.loadSettings())).theme
    const cp = await openDoc(pathToFileURL(localMermaid).href)
    try {
      await cp.bringToFront()
      await sw.evaluate(() => Markloupe.saveSettings({ theme: 'dark' }))
      const themes = () => cp.$$eval('.ml-mermaid', els => els.map(el => el.dataset.mlMermaidTheme ?? 'none'))
      await until(async () => (await themes()).filter(x => x.startsWith('dark')).length === 2, 15000).catch(async e => {
        throw new Error(`${e.message}：${JSON.stringify(await themes())} ${await cp.evaluate(() => document.documentElement.dataset.mlTheme)}`)
      })
      await copyAct(cp, 'copyContent')
      assert.equal(await clip(cp), readFileSync(localMermaid, 'utf8'))
      const html = await cp.evaluate(async () => {
        const [item] = await navigator.clipboard.read()
        return (await item.getType('text/html')).text()
      })
      const imgs = [...html.matchAll(/<img [^>]*src="(data:image\/png;base64,[^"]+)"[^>]*>/g)]
      assert.equal(imgs.length, 2, '兩張畫好的圖換成 PNG')
      assert.ok(!html.includes('<svg'), '不含 SVG')
      // 文件裡有 3 個 mermaid 區塊與 1 個一般程式碼區塊：剩下的 <pre> 是語法錯誤圖表的錯誤訊息與原始碼、一般程式碼
      assert.equal((html.match(/<pre[\s>]/g) || []).length, 3, '畫好的圖不附原始碼')
      assert.ok(html.includes('未關閉的括號'), '語法錯誤的圖表保留原始碼')
      assert.match(imgs[0][0], /width="\d+" height="\d+"/)
      const corner = await cp.evaluate(async url => {
        const bmp = await createImageBitmap(await (await fetch(url)).blob())
        const c = new OffscreenCanvas(bmp.width, bmp.height)
        const g = c.getContext('2d')
        g.drawImage(bmp, 0, 0)
        return [...g.getImageData(2, 2, 1, 1).data]
      }, imgs[0][1])
      assert.ok(corner[0] > 240 && corner[1] > 240 && corner[2] > 240, `淺色底：${corner}`)
      assert.equal(await cp.evaluate(() => document.documentElement.dataset.mlTheme), 'dark', '複製後還原深色')
    } finally {
      await sw.evaluate(t => Markloupe.saveSettings({ theme: t }), before)
      await cp.close()
    }
  })
  await check('複製：工具列與章節的選單，複製內容附 HTML 格式，複製位置為路徑與行號', async () => {
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'])
    const cp = await openDoc()
    try {
      await cp.bringToFront()
      const src = readFileSync(localMd, 'utf8')
      await copyAct(cp, 'copyContent')
      assert.equal(await clip(cp), src)
      const html = await cp.evaluate(async () => {
        const [item] = await navigator.clipboard.read()
        return (await item.getType('text/html')).text()
      })
      assert.ok(html.includes('<h1') && html.includes('任務清單'), 'HTML 含渲染後的內容')
      assert.ok(!/ml-(fold|heading-tools|tray)|data-ml-line/.test(html), 'HTML 不含閱讀介面元件與行號屬性')

      await copyAct(cp, 'copyLocation')
      assert.equal(await clip(cp), localMd, '整份文件的位置是檔案路徑')

      const heading = cp.locator('.markdown-body h2', { hasText: /^任務清單/ }).first()
      await heading.hover()
      await copyClick(cp, heading.locator('.ml-heading-copy'))
      const section = await clip(cp)
      assert.ok(section.startsWith('## 任務清單\n'), JSON.stringify(section.slice(0, 40)))
      assert.ok(!section.includes('## 寬表格'), '不應包含下一節')
      assert.ok(section.includes('- [ ]'), '應包含任務清單內容')

      const lines = src.split('\n')
      const from = lines.indexOf('## 任務清單')
      let to = lines.indexOf('## 寬表格')
      while (!lines[to - 1].trim()) to--
      await heading.hover()
      await copyVia(cp, heading.locator('.ml-heading-more'), '複製檔案位置')
      assert.equal(await clip(cp), `${localMd}:${from + 1}-${to} (任務清單)`)
    } finally {
      await cp.close()
    }
  })
  const nestedMd = join(work, 'nested.md')
  writeFileSync(
    nestedMd,
    ['# 巢狀', '', '## A', '', '> ## 引用中的標題', '> 引用內容', '', 'A 的後續段落', '', '[ref]: https://example.com', '', '## B', '', 'B 的內容', ''].join('\n'),
  )
  await check('複製：引用中的標題只複製到引用結尾；章節不會被引用中的同級標題截斷，並含連結定義', async () => {
    const np = await openDoc(pathToFileURL(nestedMd).href)
    try {
      await np.bringToFront()
      const a = np.locator('.markdown-body > h2', { hasText: /^A/ })
      await a.hover()
      await copyClick(np, a.locator('.ml-heading-copy'))
      assert.equal(await clip(np), '## A\n\n> ## 引用中的標題\n> 引用內容\n\nA 的後續段落\n\n[ref]: https://example.com\n')
      const q = np.locator('blockquote h2')
      await q.hover()
      await copyClick(np, q.locator('.ml-heading-copy'))
      assert.equal(await clip(np), '> ## 引用中的標題\n> 引用內容\n')
      await q.hover()
      await copyVia(np, q.locator('.ml-heading-more'), '複製檔案位置')
      assert.equal(await clip(np), `${nestedMd}:5-6 (引用中的標題)`)
    } finally {
      await np.close()
    }
  })
  await check('複製：選取文字後可複製對應的原文與位置', async () => {
    const np = await openDoc(pathToFileURL(nestedMd).href)
    try {
      await np.bringToFront()
      // 從引用內容選到「A 的後續段落」，跨兩個區塊
      const select = (fromSel, toSel, from = 1, to = 2) =>
        np.evaluate(([f, t, a, b]) => {
          const r = document.createRange()
          r.setStart(document.querySelector(f).firstChild, a)
          r.setEnd(document.querySelector(t).firstChild, b)
          getSelection().removeAllRanges()
          getSelection().addRange(r)
          document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
        }, [fromSel, toSel, from, to])
      await select('.markdown-body blockquote p', '.markdown-body > p')
      await np.waitForSelector('.ml-select-bar:not([hidden])')
      await np.click('.ml-select-btn:has-text("複製檔案位置")')
      await np.waitForSelector('.ml-toast.show')
      assert.equal(await clip(np), `${nestedMd}:6-8`)
      await select('.markdown-body > p', '.markdown-body > p', 0, 3)
      await np.waitForSelector('.ml-select-bar:not([hidden])')
      await np.click('.ml-select-btn:has-text("複製 Markdown")')
      await np.waitForFunction(() => document.querySelector('.ml-toast.show')?.textContent.includes('Markdown'))
      assert.equal(await clip(np), 'A 的後續段落\n')
      await np.evaluate(() => getSelection().removeAllRanges())
      await np.waitForSelector('.ml-select-bar[hidden]', { state: 'attached' })
    } finally {
      await np.close()
    }
  })
  await check('複製：選取從任務的勾選框開始（例如三連擊選取一行），位置是那一行', async () => {
    const file = join(work, 'task-select.md')
    writeFileSync(file, '# 任務\n\n- [ ] 第一項\n- [x] 第二項\n')
    const tp = await openDoc(pathToFileURL(file).href)
    try {
      await tp.bringToFront()
      await tp.evaluate(() => {
        const li = document.querySelector('.task-list-item')
        const r = document.createRange()
        r.setStart(li, 0) // 起點是勾選框
        r.setEnd(li.lastChild, li.lastChild.textContent.length)
        getSelection().removeAllRanges()
        getSelection().addRange(r)
        document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
      })
      await tp.waitForSelector('.ml-select-bar:not([hidden])')
      await tp.evaluate(() => document.querySelector('.ml-toast')?.classList.remove('show'))
      await tp.click('.ml-select-btn:has-text("複製檔案位置")')
      await tp.waitForSelector('.ml-toast.show')
      assert.equal(await clip(tp), `${file}:3`)
    } finally {
      await tp.close()
    }
  })
  await check('原始文字：顯示行號，點行號複製該行位置，選取時只能複製檔案位置', async () => {
    const np = await openDoc(pathToFileURL(nestedMd).href)
    try {
      await np.bringToFront()
      await np.keyboard.press('r')
      const view = np.locator('.ml-source-view')
      assert.equal(await view.locator('.ml-src-line').count(), 14)
      assert.equal(await view.textContent(), readFileSync(nestedMd, 'utf8'), '畫面上的文字與原文相同，不含行號')
      await view.locator('.ml-src-line').nth(2).click({ position: { x: 4, y: 4 } })
      await np.waitForSelector('.ml-toast.show')
      assert.equal(await clip(np), `${nestedMd}:3`)
      await np.evaluate(() => {
        const ls = document.querySelectorAll('.ml-src-line')
        const r = document.createRange()
        r.setStart(ls[4].firstChild, 0)
        r.setEnd(ls[7].firstChild, 3)
        getSelection().removeAllRanges()
        getSelection().addRange(r)
        document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
      })
      await np.waitForSelector('.ml-select-bar:not([hidden])')
      assert.equal(await np.locator('.ml-select-btn:has-text("複製 Markdown")').isVisible(), false)
      await np.evaluate(() => document.querySelector('.ml-toast')?.classList.remove('show'))
      await np.click('.ml-select-btn:has-text("複製檔案位置")')
      await np.waitForSelector('.ml-toast.show')
      assert.equal(await clip(np), `${nestedMd}:5-8`)
    } finally {
      await np.close()
    }
  })
})
