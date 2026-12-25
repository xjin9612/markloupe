// 閱讀位置：錨點、記住位置、自動更新後停在同一段
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { check, ctx, openDoc, pageUntil, run, sw, until, visible, work } from './harness.mjs'

await run(async () => {
  await check('網址帶 #錨點 指向被摺疊的段落：展開並捲到該處', async () => {
    const hp = await openDoc()
    try {
      await hp.keyboard.press('[')
      assert.equal(await visible(hp, '#第三層標題'), false, '先確認已摺疊')
      await hp.evaluate(() => (location.hash = encodeURIComponent('第三層標題')))
      await hp.waitForFunction(() => {
        const el = document.getElementById('第三層標題')
        return el && el.offsetParent !== null && document.scrollingElement.scrollTop > 0
      })
    } finally {
      await hp.close()
    }
  })
  await check('閱讀位置：腳註的定義寫在文件前段時，自動更新與切換原始文字仍停在文末的腳註', async () => {
    const file = join(work, 'footnote-pos.md')
    const src = `# 腳註位置\n\n前文[^a]\n\n[^a]: ${'很長的腳註內容。'.repeat(1200)}\n\n${Array.from({ length: 80 }, (_, i) => `正文 ${i}\n`).join('\n')}`
    writeFileSync(file, src)
    const fp = await openDoc(pathToFileURL(file).href)
    try {
      const offset = () => fp.evaluate(() => Math.round(document.querySelector('.footnote-item').getBoundingClientRect().top))
      await fp.evaluate(() => scrollTo(0, scrollY + document.querySelector('.footnote-item').getBoundingClientRect().top + 60))
      const before = await offset()
      writeFileSync(file, `${src}\n新增的一段\n`)
      await fp.waitForFunction(() => document.querySelector('.markdown-body').textContent.includes('新增的一段'))
      await fp.waitForTimeout(200)
      assert.ok(Math.abs((await offset()) - before) <= 2, `更新前 ${before}，更新後 ${await offset()}`)
      await fp.keyboard.press('r')
      await fp.keyboard.press('r')
      const back = await offset()
      assert.ok(back < 200 && back > -400, `切換原始文字後，腳註在 ${back}px`)
    } finally {
      await fp.close()
    }
  })
  await check('記住閱讀位置：重新開啟同一份檔案回到原本的位置；關閉後從頂端開始', async () => {
    const sp1 = await openDoc()
    await sp1.evaluate(() => scrollTo(0, 600))
    await sp1.waitForTimeout(700) // 捲動位置延遲 400ms 才儲存
    await sp1.close()
    const sp2 = await openDoc()
    try {
      await sp2.waitForFunction(() => Math.abs(scrollY - 600) < 2, null, { timeout: 3000 })
    } finally {
      await sp2.close()
    }
    await sw.evaluate(() => Markloupe.saveSettings({ rememberScroll: false }))
    try {
      const sp3 = await openDoc()
      await sp3.waitForTimeout(500)
      assert.equal(await sp3.evaluate(() => scrollY), 0)
      await sp3.close()
    } finally {
      await sw.evaluate(() => Markloupe.saveSettings({ rememberScroll: true }))
    }
    // 無痕視窗的分頁不記錄
    const kept = await sw.evaluate(async () => {
      await HANDLERS['save-position']({ pos: 123 }, { url: 'file:///incognito.md', tab: { incognito: true } })
      await HANDLERS['save-position']({ pos: 45 }, { url: 'file:///normal.md#x', tab: { incognito: false } })
      for (const pos of [null, -1, { line: 1 }, { line: 'a', gap: 0 }]) await HANDLERS['save-position']({ pos }, { url: 'file:///normal.md', tab: {} })
      return (await chrome.storage.local.get(Markloupe.POS_KEY))[Markloupe.POS_KEY]
    })
    assert.equal(kept['file:///incognito.md'], undefined, '無痕視窗不記錄')
    assert.equal(kept['file:///normal.md'], 45)
  })
  {
    // 每節一個標題與兩段會折行的文字；視窗越窄，頁面越高
    const para = '這一段文字用來讓版面高度隨視窗寬度改變，折行越多，後面的章節就被推得越遠。'.repeat(8)
    const section = i => `## H${i}\n\n第 ${i} 節。${para}\n\n${para}（${i}）\n`
    const posDoc = (extra = '', from = 1) => `# 閱讀位置\n\n${extra}${Array.from({ length: 80 }, (_, i) => section(i + from)).join('\n')}`
    const posMd = join(work, 'position.md')
    const posUrl = pathToFileURL(posMd).href
    /** 工具列下緣到標題上緣的距離 */
    const gapOf = (pg, name) =>
      pg.evaluate(n => {
        const el = document.querySelector(`.markdown-body [data-ml-text="${n}"]`)
        return el.getBoundingClientRect().top - document.querySelector('.ml-toolbar').getBoundingClientRect().bottom
      }, name)
    const goto = (pg, name, gap = 0) =>
      pg.evaluate(
        ([n, g]) => {
          const el = document.querySelector(`.markdown-body [data-ml-text="${n}"]`)
          scrollTo(0, scrollY + el.getBoundingClientRect().top - document.querySelector('.ml-toolbar').getBoundingClientRect().bottom - g)
        },
        [name, gap],
      )
    const near = async (pg, name, want, msg, tolerance = 3) => {
      const got = await gapOf(pg, name)
      assert.ok(Math.abs(got - want) <= tolerance, `${msg}：${name} 距頂端 ${Math.round(got)}px，應為 ${Math.round(want)}px`)
    }

    await check('自動更新：上方插入或刪除內容後，畫面停在同一段；摺疊的章節維持摺疊', async () => {
      writeFileSync(posMd, posDoc())
      const pg = await openDoc(posUrl)
      try {
        await pg.locator('.markdown-body [data-ml-text="H10"] .ml-fold').click()
        await goto(pg, 'H60')
        // 捲到段落中間：同一段內的位置也要保留
        await pg.evaluate(() => scrollBy(0, 70))
        const before = await gapOf(pg, 'H60')
        writeFileSync(posMd, posDoc('插入的第一段\n\n' + `${para}\n\n`.repeat(12)))
        await pageUntil(pg, () => document.querySelector('.markdown-body').textContent.includes('插入的第一段'), 5000)
        await near(pg, 'H60', before, '插入後')
        assert.equal(await pg.locator('.markdown-body [data-ml-text="H10"].ml-folded').count(), 1, 'H10 維持摺疊')
        // 改動超過逐行比對的上限時也要找得到同一段
        writeFileSync(posMd, posDoc('插入的第二段\n\n' + Array.from({ length: 400 }, (_, i) => `第 ${i} 個短段落\n\n`).join('')))
        await pageUntil(pg, () => document.querySelector('.markdown-body').textContent.includes('插入的第二段'), 5000)
        await near(pg, 'H60', before, '大量插入後')
        writeFileSync(posMd, posDoc('', 20))
        await pageUntil(pg, () => !document.querySelector('.markdown-body [data-ml-text="H1"]'), 5000)
        await near(pg, 'H60', before, '刪除前 19 節後')

        // 原始文字
        await pg.keyboard.press('r')
        const rowTop = () => pg.evaluate(() => [...document.querySelectorAll('.ml-src-line')].find(l => l.textContent.trim() === '## H50').getBoundingClientRect().top)
        await pg.evaluate(() => scrollBy(0, [...document.querySelectorAll('.ml-src-line')].find(l => l.textContent.trim() === '## H50').getBoundingClientRect().top - 150))
        const rawBefore = await rowTop()
        writeFileSync(posMd, posDoc())
        await pageUntil(pg, () => document.querySelector('.ml-source-view').textContent.includes('## H1\n'), 5000)
        assert.ok(Math.abs((await rowTop()) - rawBefore) <= 3, `原始文字的 H50 從 ${rawBefore} 移到 ${await rowTop()}`)
      } finally {
        await pg.close()
      }
    })
    await check('記住閱讀位置：視窗寬度改變後重新開啟，回到同一個章節', async () => {
      writeFileSync(posMd, posDoc())
      const a = await openDoc(posUrl)
      await goto(a, 'H60')
      await a.waitForTimeout(700)
      await a.close()
      const b = await ctx.newPage()
      try {
        await b.setViewportSize({ width: 700, height: 900 })
        await b.goto(posUrl)
        await b.waitForSelector('#ml-root .markdown-body h1')
        await b.waitForTimeout(500)
        await near(b, 'H60', 0, '視窗變窄後')
      } finally {
        await b.close()
      }
    })
    await check('記住閱讀位置：舊紀錄的像素值先照原樣還原，之後改存原文行號', async () => {
      writeFileSync(posMd, posDoc())
      const stored = () => sw.evaluate(async u => (await chrome.storage.local.get(Markloupe.POS_KEY))[Markloupe.POS_KEY]?.[u], posUrl)
      await sw.evaluate(async u => {
        const data = (await chrome.storage.local.get(Markloupe.POS_KEY))[Markloupe.POS_KEY] || {}
        await chrome.storage.local.set({ [Markloupe.POS_KEY]: { ...data, [u]: 3000 } })
      }, posUrl)
      const pg = await openDoc(posUrl)
      try {
        await pageUntil(pg, () => Math.abs(scrollY - 3000) < 2, 3000)
        await until(async () => typeof (await stored()) === 'object')
        assert.ok((await stored()).line > 5, JSON.stringify(await stored()))
      } finally {
        await pg.close()
      }
    })
    await check('記住閱讀位置：圖表與公式畫完後仍停在同一個章節；使用者已捲動就不拉回', async () => {
      const chart = i => '```mermaid\nflowchart TD\n' + Array.from({ length: 8 }, (_, k) => `  a${i}_${k}[第 ${k} 步] --> a${i}_${k + 1}`).join('\n') + '\n```\n\n$$\n\\begin{aligned}a&=b\\\\c&=d\\\\e&=f\\end{aligned}\n$$\n'
      writeFileSync(posMd, `# 圖表\n\n${Array.from({ length: 14 }, (_, i) => `${section(i + 1)}\n${chart(i)}`).join('\n')}`)
      const drawn = () => !document.querySelector('.ml-mermaid-pending') && document.querySelectorAll('.markdown-body .katex').length >= 14
      const a = await openDoc(posUrl)
      await pageUntil(a, drawn)
      await a.waitForTimeout(300)
      await goto(a, 'H10', 120)
      await a.waitForTimeout(700)
      await a.close()
      const b = await openDoc(posUrl)
      try {
        await pageUntil(b, drawn)
        await b.waitForTimeout(600)
        await near(b, 'H10', 120, '圖表畫完後', 6)
      } finally {
        await b.close()
      }
      const c = await openDoc(posUrl)
      try {
        await c.waitForFunction(() => scrollY > 0)
        await c.mouse.move(600, 500)
        await c.mouse.wheel(0, -3000)
        await pageUntil(c, drawn)
        await c.waitForTimeout(600)
        const gap = await gapOf(c, 'H10')
        assert.ok(gap > 1500, `使用者往上捲 3000px 後，H10 距頂端 ${Math.round(gap)}px`)
      } finally {
        await c.close()
      }
    })
  }
})
