// 列印
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { inflateSync } from 'node:zlib'
import assert from 'node:assert/strict'
import { check, ctx, openDoc, page, PNG, port, run, sw, until, work } from './harness.mjs'

await run(async () => {
  await check('列印樣式：摺疊的段落照樣印出，工具列、側邊欄與摺疊按鈕不印', async () => {
    await page.bringToFront()
    await page.click('.ml-toolbar button:has-text("全部摺疊")')
    try {
      await page.emulateMedia({ media: 'print' })
      const folded = await page.$$eval('.markdown-body > [data-ml-fold]', els =>
        els.map(el => ({ cv: getComputedStyle(el).contentVisibility, h: el.getBoundingClientRect().height })),
      )
      assert.ok(folded.length > 0, '應有摺疊的內容')
      assert.ok(folded.every(f => f.cv !== 'hidden'), '摺疊的內容不應以 content-visibility 隱藏')
      assert.ok(folded.some(f => f.h > 0), '摺疊的內容應有高度')
      assert.ok(await page.locator('.markdown-body h2', { hasText: '安全性' }).isVisible())
      for (const sel of ['.ml-toolbar', '.ml-toc', '.ml-fold']) assert.equal(await page.locator(sel).first().isVisible(), false, `${sel} 不應印出`)
    } finally {
      await page.emulateMedia({ media: null })
      await page.click('.ml-toolbar button:has-text("全部展開")')
    }
  })
  await check('列印選單：加上目錄、只印目前這一節；列印後還原文件', async () => {
    await page.bringToFront()
    // 列印對話框開啟前（beforeprint）記下文件狀態
    const snap = () =>
      page.evaluate(() => {
        window.mlPrintSnap = null
        addEventListener(
          'beforeprint',
          () => {
            const toc = document.querySelector('.ml-print-toc')
            window.mlPrintSnap = {
              toc: toc && [...toc.querySelectorAll('li')].map(li => `${li.className}|${li.textContent}`),
              afterTitle: toc?.previousElementSibling?.tagName,
              section: document.documentElement.classList.contains('ml-print-section'),
              keep: [...document.querySelectorAll('.markdown-body > [data-ml-print-keep]')].map(el => el.tagName),
              keepFirst: document.querySelector('.markdown-body > [data-ml-print-keep]')?.dataset.mlText,
            }
          },
          { once: true },
        )
      })
    const menu = async label => {
      await page.click('.ml-tool-print')
      await page.click(`.ml-menu-item:has-text("${label}")`)
      await page.waitForFunction(() => !document.querySelector('.ml-tool-print').disabled)
      return page.evaluate(() => window.mlPrintSnap)
    }
    await page.click('.ml-toc-list a:text("程式碼")')
    await page.waitForFunction(() => document.querySelector('.ml-toc-list li.active > a')?.textContent === '程式碼')
    await snap()
    const withToc = await menu('列印全部（含目錄）')
    assert.ok(withToc, '列印前觸發 beforeprint')
    assert.equal(withToc.afterTitle, 'H1', '目錄放在文件標題之後')
    assert.ok(withToc.toc.includes('ml-print-toc-l1|任務清單') && withToc.toc.includes('ml-print-toc-l1|程式碼'), withToc.toc.join(' / '))
    assert.ok(!withToc.toc.some(x => x.endsWith('|Markloupe 功能測試')), '文件標題不列入目錄')
    assert.equal(withToc.section, false)
    // Chrome 會略過同一分頁中太頻繁的 window.print()：只印一節改在另一個分頁測
    const sp = await openDoc()
    try {
      await sp.click('.ml-toc-list a:text("程式碼")')
      await sp.waitForFunction(() => document.querySelector('.ml-toc-list li.active > a')?.textContent === '程式碼')
      await sp.evaluate(() =>
        addEventListener(
          'beforeprint',
          () => {
            window.mlPrintSnap = {
              section: document.documentElement.classList.contains('ml-print-section'),
              keepFirst: document.querySelector('.markdown-body > [data-ml-print-keep]')?.dataset.mlText,
              toc: !!document.querySelector('.ml-print-toc'),
            }
          },
          { once: true },
        ),
      )
      await sp.click('.ml-tool-print')
      await sp.click('.ml-menu-item:has-text("只印這一節：程式碼")')
      await sp.waitForFunction(() => !document.querySelector('.ml-tool-print').disabled)
      assert.deepEqual(await sp.evaluate(() => window.mlPrintSnap), { section: true, keepFirst: '程式碼', toc: false })
      // 列印後還原
      assert.deepEqual(
        await sp.evaluate(() => [document.querySelectorAll('.ml-print-toc, [data-ml-print-keep], [data-ml-print-path]').length, document.documentElement.classList.contains('ml-print-section')]),
        [0, false],
      )
    } finally {
      await sp.close()
    }
    assert.equal(await page.locator('.ml-print-toc').count(), 0, '加上目錄的列印結束後移除目錄')
    // 只有文件標題、沒有其他標題：「加上目錄」停用
    const only = join(work, 'print-title-only.md')
    writeFileSync(only, '# 只有標題\n\n內文\n')
    const op = await openDoc(pathToFileURL(only).href)
    try {
      await op.click('.ml-tool-print')
      assert.equal(await op.getAttribute('.ml-menu-item:has-text("列印全部（含目錄）")', 'aria-disabled'), 'true')
      await op.keyboard.press('Escape')
    } finally {
      await op.close()
    }
    // 列印樣式：只印一節時，其他內容不印
    await page.evaluate(() => {
      document.documentElement.classList.add('ml-print-section')
      document.querySelector('.markdown-body h2[data-ml-text="程式碼"]').setAttribute('data-ml-print-keep', '')
    })
    try {
      await page.emulateMedia({ media: 'print' })
      assert.equal(await page.locator('.markdown-body h2[data-ml-text="程式碼"]').isVisible(), true)
      assert.equal(await page.locator('.markdown-body h2[data-ml-text="任務清單"]').isVisible(), false)
    } finally {
      await page.emulateMedia({ media: null })
      await page.evaluate(() => {
        document.documentElement.classList.remove('ml-print-section')
        document.querySelector('[data-ml-print-keep]')?.removeAttribute('data-ml-print-keep')
      })
    }
  })
  await check('列印樣式：寬表格縮進紙張寬度內換行，不裁掉欄位（含拖拉過欄寬、不換行、引用裡的表格）', async () => {
    const file = join(work, 'print-table.md')
    const row = c => `| ${Array.from({ length: 12 }, (_, i) => `${c}${i} long content ${'x'.repeat(12)}`).join(' | ')} |`
    const table = [row('head'), `|${' --- |'.repeat(12)}`, row('a'), row('b')].join('\n')
    writeFileSync(file, `# 寬表格\n\n${table}\n\n${table}\n\n${table}\n\n> ${table.replaceAll('\n', '\n> ')}\n\n| 小 | 表 |\n| --- | --- |\n| 1 | 2 |\n`)
    const tb = await openDoc(pathToFileURL(file).href)
    try {
      // 第二張拖拉欄寬，第三張切換成不換行
      const drag = await tb.locator('.ml-table').nth(1).locator('.ml-col-resizer').first().boundingBox()
      await tb.mouse.move(drag.x + 3, drag.y + 10)
      await tb.mouse.down()
      await tb.mouse.move(drag.x + 120, drag.y + 10)
      await tb.mouse.up()
      assert.equal(await tb.locator('table.ml-sized').count(), 1)
      await tb.locator('.ml-table').nth(2).evaluate(el => el.classList.add('ml-nowrap'))
      await tb.setViewportSize({ width: 720, height: 900 })
      await tb.emulateMedia({ media: 'print' })
      const r = await tb.evaluate(() => {
        const right = document.querySelector('.markdown-body').getBoundingClientRect().right
        return [...document.querySelectorAll('.markdown-body table')].map(t => ({
          over: Math.round(t.getBoundingClientRect().right - right),
          clipped: [...t.querySelectorAll('th, td')].filter(c => c.scrollWidth > c.clientWidth + 1).length,
          width: Math.round(t.getBoundingClientRect().width),
          // 合併框線有一半畫在表格外側：貼齊版面邊緣時會被紙張裁掉
          room: right - t.getBoundingClientRect().right,
        }))
      })
      assert.equal(r.length, 5)
      assert.ok(r[0].room >= 0.5, `右側框線要留在版面內，實際離邊緣 ${r[0].room}px`)
      for (const [i, t] of r.entries()) assert.ok(t.over <= 1 && !t.clipped, `第 ${i + 1} 張：超出 ${t.over}px、${t.clipped} 格被裁`)
      assert.ok(r[4].width < 200, `小表格維持自然寬度，實際 ${r[4].width}px`)
    } finally {
      await tb.close()
    }
  })
  await check('列印：放得進紙張的表格不拆開單字（含引用、摺疊、拖拉過欄寬的表格），放不下的才拆；匯出的 HTML 相同，列印後還原', async () => {
    const file = join(work, 'print-words.md')
    const long = 'A long description of what this option does. '.repeat(8)
    const table = `| Status | Amount | Description |\n| --- | --- | --- |\n| Completed | 1,284,000 | ${long} |`
    const wide = `| ${'x'.repeat(60)} | ${'y'.repeat(60)} |\n| --- | --- |\n| Completed | ${long} |`
    writeFileSync(file, `# 列印單字\n\n${table}\n\n> ${table.replaceAll('\n', '\n> ')}\n\n${table}\n\n${wide}\n\n## 摺疊\n\n${table}\n`)
    const split = p =>
      p.$$eval('.markdown-body table', tables =>
        tables.map(t => {
          const out = []
          const walk = document.createTreeWalker(t, NodeFilter.SHOW_TEXT)
          for (let n; (n = walk.nextNode()); ) {
            for (const m of n.data.matchAll(/[\w,]+/g)) {
              const r = document.createRange()
              r.setStart(n, m.index)
              r.setEnd(n, m.index + m[0].length)
              if (new Set([...r.getClientRects()].map(b => Math.round(b.top))).size > 1) out.push(m[0].slice(0, 12))
            }
          }
          return out
        }),
      )
    const verify = async p => {
      const words = await split(p)
      for (const i of [0, 1, 2, 4]) assert.deepEqual(words[i], [], `第 ${i + 1} 張不拆開單字`)
      assert.ok(words[3].length > 0, '放不下的表格拆開單字')
      const over = await p.evaluate(() => Math.max(...[...document.querySelectorAll('.markdown-body table')].map(t => t.getBoundingClientRect().right)) - document.querySelector('.markdown-body').getBoundingClientRect().right)
      assert.ok(over <= 0, `表格超出版面 ${over}px`)
    }
    const wp = await openDoc(pathToFileURL(file).href)
    const out = join(work, 'print-words.html')
    try {
      const drag = await wp.locator('.ml-table').nth(2).locator('.ml-col-resizer').first().boundingBox()
      await wp.mouse.move(drag.x + 3, drag.y + 10)
      await wp.mouse.down()
      await wp.mouse.move(drag.x + 120, drag.y + 10)
      await wp.mouse.up()
      await wp.locator('.markdown-body h2 .ml-fold').click()
      await wp.click('.ml-tool-export')
      const [download] = await Promise.all([wp.waitForEvent('download'), wp.click('.ml-menu-item:has-text("HTML（含圖片）")')])
      await download.saveAs(out)
      assert.equal(await wp.locator('.ml-print-fit').count(), 0, '匯出後還原')
      await wp.evaluate(() => dispatchEvent(new Event('beforeprint')))
      await wp.setViewportSize({ width: 718, height: 1000 }) // A4 扣掉預設邊界
      await wp.emulateMedia({ media: 'print' })
      await verify(wp)
      await wp.evaluate(() => dispatchEvent(new Event('afterprint')))
      assert.equal(await wp.locator('.ml-print-fit, .ml-print-measure').count(), 0, '列印後還原')
    } finally {
      await wp.close()
    }
    const hp = await ctx.newPage()
    try {
      await hp.goto(pathToFileURL(out).href)
      await hp.setViewportSize({ width: 718, height: 1000 })
      await hp.emulateMedia({ media: 'print' })
      await verify(hp)
    } finally {
      await hp.close()
    }
  })
  await check('列印：只印一節時，只留這一節引用的腳註，編號不變；最後一節也不帶出其他腳註', async () => {
    const file = join(work, 'print-notes.md')
    writeFileSync(file, '# 腳註\n\n## 第一節\n\n文字[^a]\n\n## 第二節\n\n文字[^b]\n\n## 第三節\n\n沒有引用\n\n[^a]: 甲註\n[^b]: 乙註，另見[^c]\n[^c]: 丙註\n')
    for (const [name, want] of [
      ['第二節', ['2. 乙註', '3. 丙註']],
      ['第三節', []],
    ]) {
      const np = await openDoc(pathToFileURL(file).href)
      try {
        await np.click(`.ml-toc-list a:text("${name}")`)
        await np.waitForFunction(n => document.querySelector('.ml-toc-list li.active > a')?.textContent === n, name)
        // beforeprint 時還是螢幕樣式：記下要印的腳註，再由標記判斷
        await np.evaluate(() =>
          addEventListener(
            'beforeprint',
            () => {
              const items = [...document.querySelectorAll('.footnote-item')]
              const shown = el => {
                for (let e = el; !e.classList.contains('markdown-body'); e = e.parentElement) if (e.hasAttribute('data-ml-print-keep')) return true
                return false
              }
              window.mlNotes = items.filter(shown).map(el => `${el.value}. ${el.textContent.trim().slice(0, 2)}`)
            },
            { once: true },
          ),
        )
        await np.click('.ml-tool-print')
        await np.click(`.ml-menu-item:has-text("只印這一節：${name}")`)
        await np.waitForFunction(() => !document.querySelector('.ml-tool-print').disabled)
        assert.deepEqual(await np.evaluate(() => window.mlNotes), want, name)
        assert.equal(await np.locator('[data-ml-print-keep], [data-ml-print-path], .footnote-item[value]').count(), 0, '列印後還原')
      } finally {
        await np.close()
      }
    }
  })
  await check('文件自動更新時關閉開著的選單，焦點回到仍在的按鈕；重新開啟後作用在更新後的內容', async () => {
    const file = join(work, 'menu-update.md')
    const status = '### 狀態\n\n相同的內容\n\n'
    const body = '## 甲\n\n' + status + '## 乙\n\n' + status + '| a | b |\n|---|---|\n| 1 | 2 |\n\n```mermaid\ngraph LR\n  A --> B\n```\n'
    writeFileSync(file, `# 選單\n\n${body}`)
    const mp = await openDoc(pathToFileURL(file).href)
    try {
      await ctx.grantPermissions(['clipboard-read', 'clipboard-write'])
      await mp.waitForSelector('.ml-mermaid-view svg')
      const cases = {
        '複製這一節': async () => (await mp.locator('.markdown-body h3').first().hover(), mp.locator('.markdown-body h3 .ml-heading-copy').first().click()),
        表格複製: async () => (await mp.locator('.ml-table table').hover(), mp.locator('.ml-table-bar [aria-haspopup=menu]').click()),
        圖表圖片: async () => (await mp.locator('.ml-mermaid').hover(), mp.locator('.ml-mermaid-image').click()),
        列印: () => mp.click('.ml-tool-print'),
        主題: () => mp.click('.ml-tool-theme'),
      }
      let n = 0
      for (const [name, openMenu] of Object.entries(cases)) {
        await openMenu()
        assert.equal(await mp.locator('.ml-menu').count(), 1, `${name}：選單開著`)
        writeFileSync(file, `# 選單\n\n${'插入的段落\n\n'.repeat(++n)}${body}`)
        await mp.waitForFunction(k => document.querySelector('.markdown-body').textContent.split('插入的段落').length - 1 === k, n)
        assert.equal(await mp.locator('.ml-menu').count(), 0, `${name}：更新後選單關閉`)
        if (name === '列印' || name === '主題') {
          assert.equal(await mp.evaluate(() => document.activeElement.getAttribute('aria-expanded')), 'false', `${name}：焦點回到按鈕`)
        }
        await mp.waitForSelector('.ml-mermaid-view svg')
      }
      // 第二個「狀態」：前面有 n 段（各兩行）、大標題與甲節
      const twin = mp.locator('.markdown-body h3').nth(1)
      await twin.hover()
      await twin.locator('.ml-heading-copy').click()
      await mp.click('.ml-menu-item:has-text("複製檔案位置")')
      await mp.waitForSelector('.ml-toast.show')
      const line = readFileSync(file, 'utf8').split('\n').lastIndexOf('### 狀態') + 1
      assert.ok((await mp.evaluate(() => navigator.clipboard.readText())).includes(`menu-update.md:${line}-`), `第 ${line} 行`)
    } finally {
      await mp.close()
    }
  })
  {
    // 列印前等待圖片的期間：圖片放在最後面，按下列印才開始載入，3 秒後載完
    const img = name => `![慢](http://127.0.0.1:${port}/${name}.png)`
    const pdoc = (a, b, note = '甲註', name = 'slow') =>
      `# 等待列印\n\n## 甲\n\n### 狀態\n\n${a}[^n]\n\n## 乙\n\n### 狀態\n\n${b}\n\n- [ ] 任務\n\n## 尾\n\n${'填充\n\n'.repeat(150)}${img(name)}\n\n[^n]: ${note}\n`
    const openPrint = async (name, text) => {
      const file = join(work, name)
      writeFileSync(file, text)
      const p = await openDoc(pathToFileURL(file).href)
      await p.evaluate(() => {
        window.mlSnaps = []
        addEventListener('beforeprint', () =>
          window.mlSnaps.push({
            kept: [...document.querySelectorAll('[data-ml-print-keep]')].map(el => el.textContent).join(''),
            all: document.querySelector('.markdown-body').textContent,
          }),
        )
      })
      return { p, file }
    }
    const pick = async (p, label) => {
      await p.click('.ml-tool-print')
      await p.click(`.ml-menu-item:has-text("${label}")`)
      assert.equal(await p.locator('.ml-tool-print').isDisabled(), true, '等待中')
    }
    const printed = p => p.waitForFunction(() => !document.querySelector('.ml-tool-print').disabled, null, { timeout: 12000 })
    const shows = (p, text) => p.waitForFunction(t => document.querySelector('.markdown-body').textContent.includes(t), text, { timeout: 5000 })

    await check('列印等待期間文件不更新，印出按下當時的章節與腳註（含按下前已送出的讀取）；結束後顯示最後存檔的內容', async () => {
      const { p, file } = await openPrint('print-hold.md', pdoc('處理中', '等待中'))
      const url = pathToFileURL(file).href
      try {
        await p.click('.ml-toc-list a:text("狀態")')
        await p.waitForFunction(() => document.querySelector('.ml-toc-list li.active > a')?.textContent === '狀態')
        // 按下列印前送出的讀取，等 1.5 秒才回來
        await sw.evaluate(u => {
          self.heldFetch = self.fetch
          self.heldReads = 0
          self.fetch = async (input, init) => {
            const res = await self.heldFetch(input, init)
            if (String(input) !== u) return res
            const body = await res.arrayBuffer()
            self.heldReads++
            await new Promise(r => setTimeout(r, 1500))
            return new Response(body, { headers: res.headers })
          }
        }, url)
        const reads = () => sw.evaluate(() => self.heldReads)
        await until(async () => (await reads()) > 0)
        const before = await reads()
        // 甲節改掉，乙節變成甲節原本的內容：以原文辨識章節會認錯
        writeFileSync(file, pdoc('完成', '處理中', '改過的註'))
        await until(async () => (await reads()) > before)
        await pick(p, '只印這一節：狀態')
        await sw.evaluate(() => void (self.fetch = self.heldFetch))
        for (const k of [1, 2, 3]) {
          await p.waitForTimeout(300)
          writeFileSync(file, pdoc(`完成 ${k}`, '處理中', `註 ${k}`))
        }
        await printed(p)
        const [snap, ...more] = await p.evaluate(() => window.mlSnaps)
        assert.equal(more.length, 0)
        assert.ok(snap.kept.includes('處理中') && snap.kept.includes('甲註'), `印出：${snap.kept}`)
        assert.ok(!snap.all.includes('完成'), '等待期間沒有重繪')
        await shows(p, '完成 3')
        assert.ok((await p.locator('.markdown-body').textContent()).includes('註 3'))
      } finally {
        await sw.evaluate(() => void (self.fetch = self.heldFetch))
        await p.close()
      }
    })
    await check('列印等待期間顯示通知與取消；勾選與切換原始文字不動作，專注模式照常，其他提示不會蓋掉取消；取消後恢復更新，可再次列印', async () => {
      const { p, file } = await openPrint('print-wait.md', pdoc('處理中', '等待中'))
      const notice = p.locator('.ml-notice', { hasText: '正在準備列印。完成前不會自動更新，也不能勾選任務' })
      try {
        await pick(p, '列印全部')
        await p.locator('input.ml-task-box').click()
        await notice.waitFor({ timeout: 3000 })
        await p.evaluate(() => document.activeElement.blur()) // 焦點在勾選框上時，單鍵快捷鍵不觸發
        await p.keyboard.press('r')
        assert.equal(await p.evaluate(() => document.documentElement.classList.contains('ml-raw')), false)
        await p.keyboard.press('f')
        assert.equal(await p.evaluate(() => document.documentElement.classList.contains('ml-focus')), true)
        assert.ok((await p.locator('.ml-toast.show').textContent()).includes('專注模式'), '短暫提示照常顯示')
        assert.equal(await notice.isVisible(), true, '專注模式中仍可取消')
        await p.keyboard.press('f')
        await p.keyboard.press('Escape')
        writeFileSync(file, pdoc('存檔', '等待中'))
        await notice.locator('button:text("取消")').click()
        await printed(p)
        assert.deepEqual(await p.evaluate(() => window.mlSnaps), [], '取消後不列印')
        assert.equal(await notice.count(), 0, '通知收起')
        await shows(p, '存檔')
        assert.ok(!readFileSync(file, 'utf8').includes('[x]'))
        await pick(p, '列印全部')
        await printed(p)
        assert.equal((await p.evaluate(() => window.mlSnaps)).length, 1, '取消後可再次列印')
        assert.equal(await notice.count(), 0, '列印後通知收起')
      } finally {
        await p.close()
      }
    })
    await check('列印等待期間匯出 Word 與圖表另存，列印仍是淺色；全部結束後恢復深色', async () => {
      const before = (await sw.evaluate(() => Markloupe.loadSettings())).theme
      await sw.evaluate(() => Markloupe.saveSettings({ theme: 'dark' }))
      const chart = '```mermaid\ngraph LR\n  A --> B\n```\n\n'
      const { p } = await openPrint('print-light.md', `# 深色\n\n${chart}${'填充\n\n'.repeat(150)}${img('slow')}\n`)
      try {
        await p.waitForFunction(() => document.querySelector('.ml-mermaid')?.dataset.mlMermaidTheme === 'dark')
        await p.evaluate(() => {
          window.mlThemes = []
          addEventListener('beforeprint', () => window.mlThemes.push([document.documentElement.dataset.mlTheme, document.querySelector('.ml-mermaid').dataset.mlMermaidTheme]))
        })
        await pick(p, '列印全部')
        await p.locator('.ml-mermaid').hover()
        await p.click('.ml-mermaid-image')
        await Promise.all([p.waitForEvent('download'), p.click('.ml-menu-item:has-text("下載 PNG")')])
        await p.click('.ml-tool-export')
        await Promise.all([p.waitForEvent('download'), p.click('.ml-menu-item:has-text("Word")')])
        await printed(p)
        assert.deepEqual(await p.evaluate(() => window.mlThemes), [['light', 'default']])
        await p.waitForFunction(() => document.documentElement.dataset.mlTheme === 'dark' && document.querySelector('.ml-mermaid').dataset.mlMermaidTheme === 'dark', null, { timeout: 5000 })
      } finally {
        await p.close()
        await sw.evaluate(t => Markloupe.saveSettings({ theme: t }), before)
      }
    })
    await check('列印：圖片一直沒載完、圖表語法錯誤時仍會列印，之後恢復自動更新', async () => {
      const bad = '```mermaid\ngraph LR\n  A -->\n```\n\n'
      const { p, file } = await openPrint('print-timeout.md', bad + pdoc('處理中', '等待中', '甲註', 'never'))
      try {
        await pick(p, '列印全部')
        await printed(p)
        assert.equal((await p.evaluate(() => window.mlSnaps)).length, 1)
        writeFileSync(file, bad + pdoc('逾時後存檔', '等待中', '甲註', 'never'))
        await shows(p, '逾時後存檔')
      } finally {
        await p.close()
      }
    })
  }
  await check('列印：全螢幕的 Mermaid 圖表（頂層與清單裡）回到文件中的位置，不蓋住內文', async () => {
    const file = join(work, 'print-mermaid-full.md')
    const code = '```mermaid\ngraph LR\n  Apple --> Orange\n```'
    writeFileSync(file, `# 全螢幕列印\n\n${code}\n\n- 清單\n\n  ${code.replaceAll('\n', '\n  ')}\n\n內文\n`)
    const fp = await openDoc(pathToFileURL(file).href)
    try {
      await fp.waitForFunction(() => document.querySelectorAll('.ml-mermaid-view svg').length === 2)
      const boxes = () => fp.$$eval('.ml-mermaid', els => els.map(el => ({ pos: getComputedStyle(el).position, h: Math.round(el.getBoundingClientRect().height), bar: getComputedStyle(el.querySelector('.ml-code-bar')).display })))
      await fp.emulateMedia({ media: 'print' })
      const normal = await boxes()
      for (const i of [0, 1]) {
        await fp.emulateMedia({ media: null })
        await fp.locator('.ml-mermaid').nth(i).hover()
        await fp.locator('.ml-mermaid-full-btn').nth(i).click()
        assert.equal((await boxes())[i].pos, 'fixed')
        await fp.emulateMedia({ media: 'print' })
        assert.deepEqual(await boxes(), normal, `第 ${i + 1} 張`)
        await fp.emulateMedia({ media: null })
        await fp.keyboard.press('Escape')
      }
    } finally {
      await fp.close()
    }
  })
  await check('匯出 HTML 與列印後，寬表格維持原本的橫向捲動位置', async () => {
    const file = join(work, 'table-scroll.md')
    const table = '| 甲 | 乙 | 丙 |\n| --- | --- | --- |\n| 一 | 二 | 三 |'
    writeFileSync(file, `# 捲動\n\n${table}\n\n${table}\n`)
    const sp = await openDoc(pathToFileURL(file).href)
    try {
      for (const i of [0, 1]) {
        await sp.locator('.ml-table').nth(i).locator('.ml-col-resizer').first().scrollIntoViewIfNeeded()
        const b = await sp.locator('.ml-table').nth(i).locator('.ml-col-resizer').first().boundingBox()
        await sp.mouse.move(b.x + 3, b.y + 10)
        await sp.mouse.down()
        await sp.mouse.move(b.x + 1100, b.y + 10, { steps: 3 })
        await sp.mouse.up()
        const c = await sp.locator('.ml-table').nth(i).locator('.ml-col-resizer').nth(1).boundingBox()
        await sp.mouse.move(c.x + 3, c.y + 10)
        await sp.mouse.down()
        await sp.mouse.move(1690, c.y + 10, { steps: 3 })
        await sp.mouse.up()
      }
      await sp.setViewportSize({ width: 1100, height: 800 })
      const lefts = () => sp.$$eval('.ml-table-scroll', els => els.map(el => el.scrollLeft))
      await sp.$$eval('.ml-table-scroll', els => els.forEach((el, i) => (el.scrollLeft = 60 + i * 40)))
      const before = await lefts()
      assert.deepEqual(before, [60, 100])
      await sp.click('.ml-tool-export')
      await Promise.all([sp.waitForEvent('download'), sp.click('.ml-menu-item:has-text("HTML（含圖片）")')])
      assert.deepEqual(await lefts(), before, '匯出後')
      await sp.pdf()
      assert.deepEqual(await lefts(), before, '列印後')
    } finally {
      await sp.close()
    }
  })
  await check('列印的頁碼只加在接管的頁面，網址以 .md 結尾的一般網頁不受影響', async () => {
    // PDF 的內容串流解壓後，有 Tj 或 TJ 就是印了文字；網頁本身是空白的
    const texts = async pg => {
      const pdf = await pg.pdf({ margin: { top: '1in', bottom: '1in' } })
      const raw = pdf.toString('latin1')
      let n = 0
      for (const m of raw.matchAll(/stream\r?\n/g)) {
        const start = m.index + m[0].length
        try {
          n += (inflateSync(pdf.subarray(start, raw.indexOf('endstream', start))).toString('latin1').match(/\bT[jJ]\b/g) || []).length
        } catch {
          // 不是 Flate 壓縮的串流（字型、圖片）
        }
      }
      return n
    }
    const web = await ctx.newPage()
    const own = await openDoc()
    try {
      await web.goto(`http://127.0.0.1:${port}/docs/webpage.md`)
      await web.waitForFunction(() => document.documentElement.classList.contains('ml-off'))
      assert.equal(await texts(web), 0, '一般網頁沒有頁碼')
      await own.addStyleTag({ content: '#ml-root { display: none !important }' })
      assert.ok((await texts(own)) > 0, '接管的頁面有頁碼')
    } finally {
      await web.close()
      await own.close()
    }
  })
})
