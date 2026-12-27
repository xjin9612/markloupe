// 表格：排序、篩選、欄寬、複製、全螢幕，自動更新後保留狀態
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { check, ctx, fixture, localMd, openDoc, page, pageUntil, run, shotDir, sw, until, work } from './harness.mjs'

await run(async () => {
  /* ---------- 表格 ---------- */
  const firstCol = () => page.$eval('.ml-table', w => Array.from(w.querySelectorAll('tbody tr'), r => r.cells[0].textContent.trim()))
  const th = n => page.locator('.ml-table').first().locator('th').nth(n)
  await check('工具列平常隱藏、滑過才出現；小表格沒有篩選框', async () => {
    const bar = page.locator('.ml-table-bar').first()
    assert.equal(await bar.evaluate(el => getComputedStyle(el).opacity), '0')
    await page.locator('.ml-table').first().hover()
    await page.waitForTimeout(250)
    assert.equal(await bar.evaluate(el => getComputedStyle(el).opacity), '1')
    // 表格比工具列寬：工具列對齊表格右緣
    const right = await page.locator('.ml-table-inner').first().evaluate(i => [i, i.querySelector('.ml-table-bar')].map(e => Math.round(e.getBoundingClientRect().right)))
    assert.equal(right[1], right[0])
    assert.equal(await page.locator('.ml-table').nth(1).locator('.ml-table-filter').count(), 0)
  })
  await check('表格複製選單：TSV、Markdown（沿用原文的列）、下載 CSV，都套用目前的篩選', async () => {
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'])
    const md = [
      '# 匯出表格',
      '前言',
      '',
      '> | 項目 | 金額 |',
      '> |:---|---:|',
      '> | **粗體** [連結](https://example.com) | 1,200 |',
      '> | =1+1 | -5 |',
      '> | -2+3+cmd | "引號" |',
      '> | @SUM(A1) | a,b |',
      '> | 其他 | 0 |',
      '',
    ].join('\n')
    const file = join(work, 'table-copy.md')
    writeFileSync(file, md)
    const tp = await openDoc(pathToFileURL(file).href)
    const tbl = tp.locator('.ml-table').first()
    const pick = async label => {
      // 外框佔滿整欄，窄表格靠左：滑鼠要停在表格本身，工具列才會出現
      await tbl.locator('table').hover()
      await tbl.locator('.ml-table-bar button:text-is("複製")').click()
      await tp.click(`.ml-menu-item:has-text("${label}")`)
    }
    const clipIs = want => until(async () => (await tp.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n') === want)
    const src = md.split('\n').filter(l => l.startsWith('> ')).map(l => l.slice(2))
    try {
      await tp.bringToFront()
      // 工具列比窄表格寬：對齊表格左緣往右延伸，不超出文字欄左側
      await tbl.locator('table').hover()
      const edge = await tbl.evaluate(w => {
        const [i, b] = ['.ml-table-inner', '.ml-table-bar'].map(s => w.querySelector(s).getBoundingClientRect())
        return { inner: Math.round(i.left), bar: Math.round(b.left), wider: b.width > i.width }
      })
      assert.ok(edge.wider, '測試的前提：工具列比表格寬')
      assert.equal(edge.bar, edge.inner)
      await pick('複製到試算表（TSV）')
      await clipIs('項目\t金額\n粗體 連結\t1,200\n=1+1\t-5\n-2+3+cmd\t"引號"\n@SUM(A1)\ta,b\n其他\t0')
      // Markdown 取原文的列：保留格式，去掉引用的 >
      await pick('複製為 Markdown')
      await clipIs(src.join('\n'))
      // 篩選後只輸出看得到的列
      await tbl.locator('table').hover()
      await tbl.locator('.ml-table-filter').fill('1')
      await pick('複製為 Markdown')
      await clipIs([src[0], src[1], src[2], src[3], src[5]].join('\n'))
      // CSV：BOM、CRLF；公式開頭的儲存格前面加 '，負數不加，- 開頭的算式要加
      await tbl.locator('.ml-table-filter').fill('')
      const [dl] = await Promise.all([tp.waitForEvent('download'), pick('下載 CSV')])
      assert.equal(dl.suggestedFilename(), '匯出表格.csv')
      const csvFile = join(work, `table-${Date.now()}.csv`)
      await dl.saveAs(csvFile)
      assert.equal(
        readFileSync(csvFile, 'utf8'),
        '﻿項目,金額\r\n粗體 連結,"1,200"\r\n\'=1+1,-5\r\n\'-2+3+cmd,"""引號"""\r\n\'@SUM(A1),"a,b"\r\n其他,0\r\n',
      )
    } finally {
      await tp.close()
    }
  })
  await check('表格複製為 Markdown：以 HTML 寫的表格由畫面文字產生，反斜線與 | 都跳脫', async () => {
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'])
    const file = join(work, 'table-html.md')
    writeFileSync(file, '# HTML 表格\n\n<table><tr><th>路徑</th><th>說明</th></tr><tr><td>C:\\dir</td><td>a\\|b | c</td></tr></table>\n')
    const hp = await openDoc(pathToFileURL(file).href)
    try {
      await hp.bringToFront()
      const tbl = hp.locator('.ml-table').first()
      await tbl.locator('table').hover()
      await tbl.locator('.ml-table-bar button:text-is("複製")').click()
      await hp.click('.ml-menu-item:has-text("複製為 Markdown")')
      const want = '| 路徑 | 說明 |\n| --- | --- |\n| C:\\\\dir | a\\\\\\|b \\| c |'
      await until(async () => (await hp.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n') === want)
    } finally {
      await hp.close()
    }
  })
  await check('表格工具列：欄寬比工具列窄時換行，不撐出頁面', async () => {
    // 多層清單把欄寬壓到比工具列窄，表格本身也很窄
    const indent = n => ' '.repeat(2 * n)
    const md = ['# 窄欄', '', ...[1, 2, 3, 4, 5, 6, 7].map(n => `${indent(n - 1)}- ${n}`), '', ...['| a | b |', '|---|---|', '| 1 | 2 |'].map(l => indent(7) + l), ''].join('\n')
    const file = join(work, 'table-bar-narrow.md')
    writeFileSync(file, md)
    const np = await openDoc(pathToFileURL(file).href)
    try {
      await np.setViewportSize({ width: 420, height: 800 })
      await np.bringToFront()
      await np.locator('.ml-table table').hover()
      await until(() => np.evaluate(() => getComputedStyle(document.querySelector('.ml-table-bar')).opacity === '1'))
      const r = await np.evaluate(() => {
        const wrap = document.querySelector('.ml-table')
        const bar = wrap.querySelector('.ml-table-bar')
        const items = [...bar.children].filter(c => c.offsetWidth)
        const natural = items.reduce((s, c) => s + c.offsetWidth, 0) + 4 * (items.length - 1)
        return {
          natural,
          col: wrap.clientWidth,
          barRight: Math.round(Math.max(...[bar, ...items].map(c => c.getBoundingClientRect().right))),
          colRight: Math.round(wrap.getBoundingClientRect().right),
          pageOverflow: document.documentElement.scrollWidth - innerWidth,
        }
      })
      assert.ok(r.natural > r.col, `測試的前提：工具列（${r.natural}）比欄寬（${r.col}）寬`)
      assert.ok(r.barRight <= r.colRight + 1, `工具列或其中的按鈕右緣 ${r.barRight} 超出欄位右緣 ${r.colRight}`)
      assert.ok(r.pageOverflow <= 0, `整頁橫向溢出 ${r.pageOverflow}px`)
    } finally {
      await np.close()
    }
  })
  await check('排序圖示平常隱藏', async () => {
    await page.mouse.move(5, 500)
    await page.waitForTimeout(100)
    const op = await th(1).evaluate(el => getComputedStyle(el, '::after').opacity)
    assert.equal(op, '0')
  })
  await check('排序：數字（千分位）升冪、空值置底', async () => {
    await th(1).click()
    assert.deepEqual(await firstCol(), ['Banana', 'Elder', '櫻桃', '蘋果', 'Date'])
  })
  await check('排序：降冪', async () => {
    await th(1).click()
    assert.deepEqual(await firstCol(), ['蘋果', '櫻桃', 'Elder', 'Banana', 'Date'])
  })
  await check('排序：第三次回原順序', async () => {
    await th(1).click()
    assert.deepEqual(await firstCol(), ['蘋果', 'Banana', '櫻桃', 'Date', 'Elder'])
  })
  await check('排序：容量單位', async () => {
    await th(2).click()
    assert.deepEqual(await firstCol(), ['櫻桃', 'Elder', '蘋果', 'Banana', 'Date'])
  })
  await check('排序：日期', async () => {
    await th(3).click()
    assert.deepEqual(await firstCol(), ['Date', 'Elder', 'Banana', '櫻桃', '蘋果'])
  })
  await check('排序：鍵盤（Tab 到表頭，Enter／空白鍵）', async () => {
    await th(3).focus()
    await page.keyboard.press('Enter')
    assert.equal(await th(3).getAttribute('aria-sort'), 'descending')
    await page.keyboard.press(' ')
    assert.equal(await th(3).getAttribute('aria-sort'), null)
    await page.keyboard.press('Enter')
    assert.equal(await th(3).getAttribute('aria-sort'), 'ascending')
    assert.equal(await page.evaluate(() => document.activeElement.tagName), 'TH', '焦點留在表頭')
  })
  /** 開啟只有一張表格的文件，依 col 欄升冪排序後回傳第一欄 */
  async function sortedBy(name, rows, { col = 1, front = '' } = {}) {
    const file = join(work, `sort-${name}.md`)
    writeFileSync(file, `${front}# 排序\n\n| 項目 | 值 |\n| --- | --- |\n${rows.map(r => `| ${r.join(' | ')} |`).join('\n')}\n`)
    const sp = await openDoc(pathToFileURL(file).href)
    try {
      await sp.locator('th').nth(col).click()
      return await sp.$$eval('tbody tr', trs => trs.map(r => r.cells[0].textContent.trim()).join(' '))
    } finally {
      await sp.close()
    }
  }
  await check('排序：-、—、N/A 視為空值，其餘照數字排序', async () => {
    assert.equal(await sortedBy('blank', [['a', '1,000'], ['b', '-'], ['c', '9'], ['d', '—'], ['e', 'N/A'], ['f', '-5']]), 'f c a b d e')
  })
  await check('排序：整欄都是時間單位時換算後比較；m 混在公尺等其他單位時不當成分鐘', async () => {
    assert.equal(await sortedBy('time', [['a', '90 s'], ['b', '5 min'], ['c', '2 h'], ['d', '800ms'], ['e', '1h 30m'], ['f', '3 分鐘']]), 'd a f b e c')
    assert.equal(await sortedBy('metre', [['a', '10 m'], ['b', '9 m'], ['c', '100 m']]), 'b a c')
    assert.equal(await sortedBy('mixed', [['a', '5 kg'], ['b', '90 s'], ['c', '2 h']]), 'c a b', '單位不全是時間：照數字')
  })
  await check('排序：日期有無時間、有無時區混在同一欄', async () => {
    const rows = [['a', '2026-01-05 07:00'], ['b', '2026-01-05'], ['c', '2026/1/4 23:59:30'], ['d', '2026-01-05 0:30'], ['e', '2026.01.06']]
    assert.equal(await sortedBy('date', rows), 'c b d a e')
    assert.equal(await sortedBy('tz', [['a', '2026-01-05T07:00:00+08:00'], ['b', '2026-01-05T00:00:00Z'], ['c', '2026-01-04T22:00:00.500Z']]), 'c a b')
    assert.equal(await sortedBy('notdate', [['a', '2026-02-10'], ['b', '2026-02-30']]), 'a b', '不存在的日期照文字排序')
  })
  await check('排序：文字依文件語言，沒有寫語言時依介面語言', async () => {
    // 瑞典文的 ä 排在 z 之後，德文與 a 同級；中文（台灣）依筆畫，中國依拼音
    const latin = [['z', 'z'], ['ä', 'ä'], ['b', 'b']]
    assert.equal(await sortedBy('sv', latin, { front: '---\nlang: sv\n---\n\n' }), 'b z ä')
    assert.equal(await sortedBy('de', latin, { front: '---\nlang: de\n---\n\n' }), 'ä b z')
    const han = [['一', '一'], ['阿', '阿'], ['丁', '丁']]
    assert.equal(await sortedBy('tw', han), '一 丁 阿')
    assert.equal(await sortedBy('cn', han, { front: '---\nlang: zh-CN\n---\n\n' }), '阿 丁 一')
    assert.equal(await sortedBy('bad', latin, { front: '---\nlang: not_a_lang!\n---\n\n' }), 'ä b z', '不合法的語言代碼改用介面語言')
  })
  await check('拖拉欄寬', async () => {
    const before = (await th(4).boundingBox()).width
    const b = await th(4).locator('.ml-col-resizer').boundingBox()
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
    await page.mouse.down()
    await page.mouse.move(b.x - 150, b.y + b.height / 2, { steps: 5 })
    await page.mouse.up()
    const after = (await th(4).boundingBox()).width
    assert.ok(after < before - 100, `before=${before} after=${after}`)
  })
  await check('篩選', async () => {
    await page.locator('.ml-table').first().hover()
    await page.fill('.ml-table-filter', '櫻')
    assert.equal(await page.locator('.ml-table').first().locator('tbody tr:not([hidden])').count(), 1)
    assert.equal(await page.textContent('.ml-table-count'), '1 / 5')
  })
  await page.screenshot({ path: join(shotDir, 'ml-light.png') })

  /* ---------- 自動更新保留狀態 ---------- */
  await check('自動更新後保留表格排序、欄寬、篩選', async () => {
    const width = (await th(4).boundingBox()).width
    writeFileSync(localMd, readFileSync(fixture, 'utf8').replace('# Markloupe 功能測試', '# 已更新的標題'))
    await pageUntil(page, () => document.title === '已更新的標題', 4000)
    assert.equal(await th(3).getAttribute('aria-sort'), 'ascending')
    assert.equal(await page.inputValue('.ml-table-filter'), '櫻')
    assert.equal(await page.locator('.ml-table').first().locator('tbody tr:not([hidden])').count(), 1)
    const w2 = (await th(4).boundingBox()).width
    assert.ok(Math.abs(w2 - width) < 2, `${width} → ${w2}`)
    await page.fill('.ml-table-filter', '')
  })
  await check('自動更新時篩選框有焦點：保留焦點與游標，接著打的字不觸發快捷鍵', async () => {
    const filter = page.locator('.ml-table-filter').first()
    await filter.fill('櫻花')
    await filter.evaluate(el => el.setSelectionRange(1, 1))
    writeFileSync(localMd, readFileSync(fixture, 'utf8').replace('# Markloupe 功能測試', '# 篩選中更新'))
    await pageUntil(page, () => document.title === '篩選中更新', 4000)
    const st = await page.evaluate(() => {
      const el = document.activeElement
      return { cls: el.className, start: el.selectionStart, end: el.selectionEnd }
    })
    assert.deepEqual(st, { cls: 'ml-table-filter', start: 1, end: 1 })
    await page.keyboard.press('t')
    assert.equal(await page.inputValue('.ml-table-filter'), '櫻t花')
    await page.fill('.ml-table-filter', '')
  })
  await check('自動更新時表格全螢幕：重新開啟並把焦點移進表格，Esc 可離開', async () => {
    const wrap = page.locator('.ml-table').first()
    await wrap.hover()
    await wrap.locator('.ml-table-bar button:text("全螢幕")').click()
    writeFileSync(localMd, readFileSync(fixture, 'utf8').replace('# Markloupe 功能測試', '# 全螢幕中更新'))
    await pageUntil(page, () => document.title === '全螢幕中更新', 4000)
    const full = page.locator('.ml-table-full')
    assert.equal(await full.count(), 1)
    assert.ok(await full.evaluate(el => el.contains(document.activeElement)))
    await page.keyboard.press('Escape')
    assert.equal(await page.locator('.ml-table-full').count(), 0)
  })
  await check('自動更新讀到寫入中途的空檔案時保留畫面，寫完後更新，表格狀態保留', async () => {
    // 寫入新內容後的前 3 次讀取回傳空內容：等同編輯器清空檔案後，隔了超過一次自動更新才寫入
    await sw.evaluate(() => {
      const orig = self.fetch
      self.mlEmptyReads = 0
      self.fetch = async (url, opts) => {
        const res = await orig(url, opts)
        if (!String(url).endsWith('/sample.md') || self.mlEmptyReads >= 3) return res
        if (!(await res.clone().text()).includes('寫入中途的標題')) return res
        self.mlEmptyReads++
        return new Response('')
      }
      self.mlRestoreFetch = () => (self.fetch = orig)
    })
    try {
      await page.evaluate(() => {
        window.mlTitles = []
        new MutationObserver(() => window.mlTitles.push(document.title)).observe(document.head, { childList: true, characterData: true, subtree: true })
      })
      writeFileSync(localMd, readFileSync(fixture, 'utf8').replace('# Markloupe 功能測試', '# 寫入中途的標題'))
      await pageUntil(page, () => document.title === '寫入中途的標題', 8000)
      assert.equal(await sw.evaluate(() => self.mlEmptyReads), 3, '空內容應在寫入後被讀到')
      // 空白文件沒有 H1，標題會退回檔名
      const titles = await page.evaluate(() => window.mlTitles)
      assert.ok(!titles.includes('sample.md'), `不應先顯示空白文件：${titles.join(' → ')}`)
      assert.equal(await th(3).getAttribute('aria-sort'), 'ascending')
    } finally {
      await sw.evaluate(() => self.mlRestoreFetch())
    }
  })
  await check('窄視窗的中文表格：短的文字不拆行，長的文字一行至少 6 個字；列印與拖拉欄寬時不受限', async () => {
    const file = join(work, 'cjk-table.md')
    writeFileSync(file, `# 表格

| 項目 | 負責人 | 狀態 | 期限 | 說明 |
|---|---|---|---|---|
| 登入頁改版 | 林雅婷 | 進行中 | 2026-12-31 | 需要與設計團隊確認登入流程的細節，並補上錯誤訊息的文案 |
| 報表 | 𠮷𠮷田𠮷𠮷𠮷 | 未開始 | 2027-01-15 | 匯出格式支援 CSV 與 Excel，並保留欄位順序與篩選條件 |
| 一二三四五六 | 王小明 | 完成 | 2027-02-01 | 一二三四五六七 |
`)
    const np = await openDoc(pathToFileURL(file).href)
    try {
      await np.setViewportSize({ width: 420, height: 800 })
      // macOS 的中文字略寬於 1em：以字距模擬
      await np.addStyleTag({ content: '.markdown-body table { letter-spacing: .02em }' })
      const cells = () =>
        np.evaluate(() =>
          [...document.querySelector('.markdown-body table').rows].map(row =>
            [...row.cells].map(c => {
              const range = document.createRange()
              range.selectNodeContents(c.firstChild) // 表頭後面還有排序圖示與欄寬把手
              const lines = new Set([...range.getClientRects()].map(r => Math.round(r.top))).size
              const s = getComputedStyle(c)
              return { lines, em: (c.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight)) / parseFloat(s.fontSize) }
            }),
          ),
        )
      const rows = await cells()
      for (const row of rows) for (const i of [0, 1, 2]) assert.equal(row[i].lines, 1, `第 ${i + 1} 欄：${JSON.stringify(rows)}`)
      assert.ok(rows[1][4].em >= 5.9, `說明欄寬 ${rows[1][4].em} 個字`)
      const wrap = await np.$$eval('.markdown-body td', els => Object.fromEntries(els.map(el => [el.textContent, getComputedStyle(el).whiteSpace])))
      assert.deepEqual([wrap['一二三四五六'], wrap['𠮷𠮷田𠮷𠮷𠮷'], wrap['一二三四五六七']], ['nowrap', 'nowrap', 'normal'], '6 個字以內不折行，罕用字算一個字')
      assert.ok(await np.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '頁面本身不橫向捲動')
      const limits = () =>
        np.$$eval('.markdown-body td', els => [...new Set(els.map(el => (s => `${s.minWidth} ${s.whiteSpace}`)(getComputedStyle(el))))])
      await np.emulateMedia({ media: 'print' })
      assert.deepEqual(await limits(), ['0px normal'])
      await np.emulateMedia({ media: null })
      await np.evaluate(() => document.querySelector('.markdown-body table').classList.add('ml-sized'))
      assert.deepEqual(await limits(), ['0px normal'])
    } finally {
      await np.close()
    }
  })
  await check('剛好放得下的小表格不出現水平捲軸（各種文字欄寬度）', async () => {
    await page.bringToFront()
    await page.evaluate(() => scrollTo(0, 0))
    await page.locator('.ml-body').click({ position: { x: 5, y: 5 } })
    const scroll = page.locator('.ml-table-scroll', { has: page.locator('th', { hasText: '小表格' }) })
    const seen = new Set()
    // 依序切過每一種寬度（回到起點為止），每種寬度都檢查
    for (let i = 0; i < 8; i++) {
      const label = await page.textContent('.ml-tool-width')
      if (seen.has(label)) break
      seen.add(label)
      const r = await scroll.evaluate(s => [s.scrollWidth, s.clientWidth])
      assert.ok(r[0] <= r[1], `${label}：scrollWidth ${r[0]} > clientWidth ${r[1]}`)
      await page.keyboard.press('w')
    }
    assert.ok(seen.size >= 3, [...seen].join('|'))
  })

  /* ---------- 其他閱讀功能 ---------- */
  await check('表格全螢幕：按鈕切換，Esc 離開，頁面恢復捲動', async () => {
    await page.bringToFront()
    const wrap = page.locator('.ml-table').first()
    await wrap.hover()
    assert.equal(await wrap.locator('.ml-table-esc').isVisible(), false, '一般模式不顯示 Esc 提示')
    await wrap.locator('.ml-table-bar button:text("全螢幕")').click()
    assert.equal(await wrap.evaluate(el => el.classList.contains('ml-table-full')), true)
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('ml-noscroll')), true)
    assert.match(await wrap.locator('.ml-table-title').textContent(), /^.+ · \d+ 列$/, '標題是章節名稱與列數')
    assert.ok(await wrap.locator('.ml-table-esc').isVisible())
    // 疊層開著時頁面快捷鍵不作用；點到儲存格後焦點落在 body，Esc 仍能離開
    await page.keyboard.press('r')
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('ml-raw')), false, 'r 不切換原始文字')
    assert.equal(await wrap.getAttribute('role'), 'dialog')
    assert.equal(await wrap.getAttribute('aria-modal'), 'true')
    await wrap.locator('tbody td').first().click()
    // Tab 停在全螢幕表格裡
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab')
      assert.ok(await wrap.evaluate(el => el.contains(document.activeElement)), `第 ${i + 1} 次 Tab 後焦點在表格內`)
    }
    await page.keyboard.press('Escape')
    assert.equal(await wrap.evaluate(el => el.classList.contains('ml-table-full')), false)
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('ml-noscroll')), false)
    assert.equal(await wrap.getAttribute('role'), null)
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), '全螢幕', '焦點回到全螢幕按鈕')
  })
  await check('全螢幕：引用與清單裡的表格、圖表也能填滿畫面；全螢幕時快捷鍵不切換原始文字', async () => {
    const file = join(work, 'nested-full.md')
    writeFileSync(file, `# 巢狀\n\n> | a | b |\n> | --- | --- |\n> | 1 | 2 |\n\n- 項目\n\n  \`\`\`mermaid\n  graph LR\n  A --> B\n  \`\`\`\n\n${'段落\n\n'.repeat(80)}`)
    const np = await openDoc(pathToFileURL(file).href)
    try {
      await np.waitForSelector('.ml-mermaid-view svg')
      for (const [sel, btn, inside] of [['blockquote .ml-table', '.ml-table-bar button:has-text("全螢幕")', 'td'], ['li .ml-mermaid', '.ml-mermaid-full-btn', 'svg']]) {
        const el = np.locator(sel)
        await el.locator(inside).first().hover()
        await el.locator(btn).click()
        const box = await el.boundingBox()
        const view = np.viewportSize()
        assert.ok(box.x === 0 && box.y === 0 && box.width >= view.width - 20 && box.height === view.height, `${sel} ${JSON.stringify(box)}`)
        await np.bringToFront()
        const tab = await sw.evaluate(async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0].id)
        await sw.evaluate(id => onCommand('toggle-raw', { id }), tab)
        await np.waitForTimeout(150)
        assert.equal(await np.evaluate(() => document.documentElement.classList.contains('ml-raw')), false, '不切換原始文字')
        await np.keyboard.press('Escape')
        assert.equal(await np.evaluate(() => document.documentElement.classList.contains('ml-noscroll')), false)
      }
    } finally {
      await np.close()
    }
  })
  await check('表格很多時開檔：量測與套用樣式分開進行，不逐張強制排版', async () => {
    const file = join(work, 'many-tables.md')
    writeFileSync(file, `# 很多表格\n\n${'| a | b |\n| --- | --- |\n| 1 | 2 |\n\n文字\n\n'.repeat(300)}`)
    const mp = await ctx.newPage()
    try {
      const cdp = await ctx.newCDPSession(mp)
      await cdp.send('Performance.enable')
      await mp.goto(pathToFileURL(file).href)
      await mp.waitForSelector('#ml-root .markdown-body h1')
      await mp.waitForTimeout(600)
      const { metrics } = await cdp.send('Performance.getMetrics')
      const layouts = metrics.find(m => m.name === 'LayoutCount').value
      assert.ok(layouts < 100, `300 張表格排版了 ${layouts} 次`)
    } finally {
      await mp.close()
    }
  })
})
