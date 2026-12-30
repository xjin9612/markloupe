// 載入時的畫面、擴充功能重新載入
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { check, ctx, errors, fixture, localMd, localUrl, openDoc, page, pageUntil, run, sw, until, visible, work } from './harness.mjs'

await run(async () => {
  /* ---------- 載入時不閃出原始文字 ---------- */
  await check('載入中先隱藏原始文字；停用 Markloupe 時原文照常顯示', async () => {
    // 樣式表比程式早套用：程式接手前原文是隱藏的
    const hp = await ctx.newPage()
    await hp.addInitScript(() => {
      new MutationObserver((_, obs) => {
        const pre = document.querySelector('body > pre')
        if (!pre) return
        window.__preVis = getComputedStyle(pre).visibility
        obs.disconnect()
      }).observe(document, { childList: true, subtree: true })
    })
    await hp.goto(localUrl)
    await hp.waitForSelector('#ml-root .markdown-body h1')
    assert.equal(await hp.evaluate(() => window.__preVis), 'hidden')
    await hp.close()
    await sw.evaluate(() => Markloupe.saveSettings({ enabled: false }))
    try {
      const op = await ctx.newPage()
      await op.goto(localUrl)
      await op.waitForFunction(() => document.documentElement.classList.contains('ml-off'))
      assert.equal(await op.locator('#ml-root').count(), 0)
      assert.equal(await op.locator('body > pre').evaluate(el => getComputedStyle(el).visibility), 'visible')
      await op.close()
    } finally {
      await sw.evaluate(() => Markloupe.saveSettings({ enabled: true }))
    }
    // 停用／啟用會重新整理所有已開啟的分頁：等主要分頁重新渲染，後面的檢查才能繼續用
    await pageUntil(page, () => !!document.querySelector('#ml-root .markdown-body h1')?.checkVisibility(), 10000)
    await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; }' })
  })
  await check('同分頁換檔：舊畫面保留到新頁排好版（沒有空白頁），檔案清單不出現「讀取中」', async () => {
    const nav = join(work, 'nav')
    mkdirSync(nav)
    writeFileSync(join(nav, '1-a.md'), '# A\n')
    writeFileSync(join(nav, '2-b.md'), '# B\n')
    const vp = await openDoc(pathToFileURL(join(nav, '1-a.md')).href)
    try {
      await vp.click('.ml-side-tabs button:text("檔案")')
      await vp.waitForSelector('.ml-files-file a[href$="2-b.md"]')
      // 新頁一開始就記錄：轉場物件、排版完成與轉場結束的時間、是否出現過「讀取中」
      await vp.addInitScript(() => {
        const r = (window.__nav = { loading: false })
        addEventListener('pagereveal', e => {
          r.vt = !!e.viewTransition
          e.viewTransition?.finished.then(() => (r.vtEnd = performance.now()))
        })
        new MutationObserver(() => {
          if (!r.root && document.getElementById('ml-root')) r.root = performance.now()
          if ([...document.querySelectorAll('.ml-files-note')].some(n => n.textContent.includes('讀取中'))) r.loading = true
        }).observe(document, { childList: true, subtree: true, characterData: true })
      })
      await vp.click('.ml-files-file a[href$="2-b.md"]')
      await vp.waitForURL(/2-b\.md$/)
      await vp.waitForSelector('#ml-root .markdown-body h1:text("B")')
      await vp.waitForFunction(() => window.__nav.vtEnd)
      const r = await vp.evaluate(() => window.__nav)
      assert.equal(r.vt, true, '應有跨文件轉場')
      // 排版完成才結束轉場，也不是等到 1.5 秒的保底；慢的機器要半秒
      assert.ok(r.vtEnd >= r.root && r.vtEnd - r.root < 1000, JSON.stringify(r))
      assert.equal(r.loading, false, '不應出現「讀取中」')
      assert.equal(await vp.textContent('.ml-files-file.active'), '2-b.md')
    } finally {
      await vp.close()
    }
  })
  await check('大檔：先換到新頁，顯示介面與「載入中」，側邊先有內容，內文分批補完；小檔不出現', async () => {
    const dir = join(work, 'big')
    mkdirSync(dir)
    writeFileSync(join(dir, 'small.md'), '# 小\n\n[大](big.md)\n')
    writeFileSync(join(dir, 'big.md'), `# 大\n\n${'## 節\n\n這一段文字用來把文件撐大，內容重複很多次。\n\n'.repeat(6000)}[小](small.md)\n`)
    const pg = await openDoc(pathToFileURL(join(dir, 'small.md')).href)
    try {
      // 每個影格記下看得到什麼：載入中、介面、內文
      await pg.addInitScript(() => {
        const r = (window.__seen = [])
        const tick = () => {
          const seen = q => +!!document.querySelector(q)?.checkVisibility()
          const s = ['.ml-loading', '.ml-toolbar', '.ml-files-file', '.markdown-body h1'].map(seen).join('')
          if (r.at(-1) !== s) r.push(s)
          requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      })
      const go = async (text, h1) => {
        await pg.evaluate(t => [...document.querySelectorAll('.markdown-body a')].find(a => a.textContent === t).click(), text)
        await pg.waitForFunction(t => document.querySelector('.markdown-body h1')?.checkVisibility() && !document.querySelector('.ml-later') && document.title === t, h1, { timeout: 30000 })
        await pg.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
        return pg.evaluate(() => window.__seen)
      }
      await pg.click('.ml-side-tabs button:text("檔案")')
      const big = await go('大', '大')
      assert.ok(big.includes('1110'), `排版前要先看到載入中、介面與檔案清單：${big}`)
      assert.equal(big.at(-1), '0111', `${big}`)
      const small = await go('小', '小')
      assert.ok(small.every(s => s[0] === '0'), `${small}`)
      // 從網址的 #標題 打開：直接停在那一節
      const url = pathToFileURL(join(dir, 'big.md')).href
      await pg.goto(`${url}#${encodeURIComponent('節-3000')}`)
      await pg.waitForFunction(() => document.querySelector('.markdown-body h1')?.checkVisibility() && !document.querySelector('.ml-loading'), null, { timeout: 30000 })
      const top = () => pg.evaluate(() => Math.round(document.getElementById('節-3000').getBoundingClientRect().top))
      const at = await top()
      assert.ok(at >= 0 && at < 200, `標題在 ${at}px`)
      await pg.waitForFunction(() => !document.querySelector('.ml-later'), null, { timeout: 30000 })
      assert.equal(await top(), at, '補完後面的內文，畫面不移動')
      // 還沒補完就操作：立刻補完，跳到最後一節
      await pg.goto(url)
      await pg.waitForFunction(() => document.querySelector('.ml-later:not(.markdown-body)'), null, { timeout: 30000, polling: 'raf' })
      await pg.keyboard.press('End')
      await pg.waitForFunction(() => !document.querySelector('.ml-later') && scrollY > 100000, null, { timeout: 30000 })
      await pg.waitForTimeout(300) // 分批的那一輪結束，沒有錯誤（最後一項檢查）
      // 還沒補完就換網址的 #標題（瀏覽器的上一頁、下一頁）：補完並跳到那一節。換一份檔案，上次讀到的位置才不影響結果
      writeFileSync(join(dir, 'big-2.md'), readFileSync(join(dir, 'big.md')))
      await pg.goto(pathToFileURL(join(dir, 'big-2.md')).href)
      await pg.waitForFunction(() => document.querySelector('.ml-later:not(.markdown-body)') && !document.querySelector('.ml-loading'), null, { timeout: 30000, polling: 'raf' })
      const hidden = await pg.evaluate(() => {
        const far = !document.getElementById('節-5900').checkVisibility()
        location.hash = '節-5900'
        return far
      })
      assert.ok(hidden, '換 #標題 時，那一節應該還沒顯示')
      await pg.waitForFunction(() => !document.querySelector('.ml-later'), null, { timeout: 30000 })
      const end = await pg.evaluate(() => Math.round(document.getElementById('節-5900').getBoundingClientRect().top))
      assert.ok(end >= 0 && end < 200, `標題在 ${end}px`)
    } finally {
      await pg.close()
    }
  })
  await check('開新分頁時，等待畫面的每個影格都沿用上次的主題（Markloupe 深色、系統淺色），同時開好幾個分頁也一樣', async () => {
    const before = (await sw.evaluate(() => Markloupe.loadSettings())).theme
    const opened = []
    /** 開新分頁，回傳排版完成前每個影格的背景色 */
    const waitingFrames = async url => {
      const bp = await ctx.newPage()
      opened.push(bp)
      await bp.addInitScript(() => {
        const frames = (window.__frames = [])
        new MutationObserver((_, obs) => {
          if (!document.querySelector('body > pre')) return
          obs.disconnect()
          // 這時才排進影格：擴充功能在 document_start 排的會先執行，量到的是每個影格畫出來的背景
          const tick = () => {
            if (document.documentElement.classList.contains('markloupe')) return
            frames.push(getComputedStyle(document.documentElement).backgroundColor)
            requestAnimationFrame(tick)
          }
          requestAnimationFrame(tick)
        }).observe(document, { childList: true, subtree: true })
      })
      await bp.goto(url)
      // 等待畫面畫出影格之後，才讓背景程式回覆這一頁的原文
      await until(() => bp.evaluate(() => window.__frames.length >= 3), 10000)
      await sw.evaluate(url => {
        self.mlFree.add(url)
        self.mlHeld.get(url)?.()
      }, url)
      await bp.waitForSelector('#ml-root .markdown-body h1')
      const frames = await bp.evaluate(() => window.__frames)
      await bp.close()
      return frames
    }
    try {
      await sw.evaluate(() => Markloupe.saveSettings({ theme: 'dark' }))
      await (await openDoc()).close() // 讓深色主題寫進本機檔案的儲存空間
      await sw.evaluate(() => {
        // 網址帶 #ml-waiting 的分頁先不回覆原文，等測試把網址放進 self.mlFree
        self.mlHeld = new Map()
        self.mlFree = new Set()
        self.mlReadSelf = HANDLERS['read-self']
        HANDLERS['read-self'] = async (msg, sender) => {
          if (sender.url.includes('#ml-waiting') && !self.mlFree.has(sender.url)) await new Promise(done => self.mlHeld.set(sender.url, done))
          return self.mlReadSelf(msg, sender)
        }
      })
      // 在文件一開始就讀儲存空間，同時開 6 個分頁時約每 10 個有 1 個讀不到主題：開 48 個才抓得到
      for (let round = 0; round < 8; round++) {
        const urls = Array.from({ length: 6 }, (_, i) => `${localUrl}#ml-waiting-${round}-${i}`)
        for (const frames of await Promise.all(urls.map(waitingFrames))) assert.deepEqual([...new Set(frames)], ['rgb(13, 17, 23)'])
      }
    } finally {
      await sw.evaluate(t => {
        for (const done of self.mlHeld?.values() ?? []) done()
        if (self.mlReadSelf) HANDLERS['read-self'] = self.mlReadSelf
        self.mlReadSelf = null
        return Markloupe.saveSettings({ theme: t })
      }, before)
      for (const bp of opened) await bp.close().catch(() => {})
    }
  })

  /* ---------- 擴充功能重新載入：已開分頁的 content script 失去連線 ---------- */
  // 放在最後：重新載入後原本的 service worker 會失效
  await check('擴充功能重新載入後，舊分頁不報錯並提示重新整理', async () => {
    const before = errors.length
    await page.bringToFront()
    await sw.evaluate(() => chrome.runtime.reload()).catch(() => {})
    await page.waitForTimeout(500)
    // 觸發捲動位置儲存與自動更新
    await page.mouse.wheel(0, 400)
    writeFileSync(localMd, readFileSync(fixture, 'utf8') + '\n\n重新載入後的修改\n')
    // 重新載入當下若有一個讀檔請求還在等背景程式回應，要等它失敗後下一輪才發現失聯，所以多給一點時間
    await pageUntil(page, () => !![...document.querySelectorAll('.ml-notice')].some(n => n.textContent.includes('已更新') && n.checkVisibility()), 8000)
    await page.waitForTimeout(800)
    assert.deepEqual(errors.slice(before), [])
    const wrap = page.locator('.ml-table').first()
    await wrap.hover()
    await wrap.locator('.ml-table-bar button').last().click()
    assert.equal(await wrap.locator('.ml-table-bar button').last().getAttribute('aria-label'), '離開全螢幕', '失聯後才用到的文字應是翻譯而不是 key')
    assert.match(await wrap.locator('.ml-table-count').textContent(), /^\d+ 列$/, '失聯後才用到的文字應是翻譯而不是 key')
  })
})
