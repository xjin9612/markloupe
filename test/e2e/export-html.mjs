// 匯出 HTML
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { check, ctx, exportFrom, imgDir, openDoc, otherPort, page, pageUntil, port, run, sw, work } from './harness.mjs'

await run(async () => {
  await check('匯出 HTML：單一檔案、不含程式碼、全部展開，開啟後樣式正常', async () => {
    await page.bringToFront()
    await page.click('.ml-toolbar button:has-text("全部摺疊")')
    const { name, file, html } = await exportFrom(page)
    await page.click('.ml-toolbar button:has-text("全部展開")')
    assert.equal(name, 'sample.html', '檔名')
    assert.ok(!/<script/i.test(html), '不應含 script')
    assert.ok(html.includes('http-equiv="Content-Security-Policy"'))
    const body = html.slice(html.indexOf('<body>'))
    assert.ok(!/class="[^"]*\bml-(fold|anchor|code-bar|table-bar)\b/.test(body), '不應含閱讀頁的互動元件')
    assert.ok(!/data-ml-fold="/.test(body) && !/ml-folded/.test(body), '應全部展開')
    assert.equal(await page.locator('.ml-toast.show').textContent(), '已匯出 sample.html', '提示')
    const xp = await ctx.newPage()
    const xerr = []
    xp.on('console', m => m.type() === 'error' && !m.text().includes('ERR_FILE_NOT_FOUND') && xerr.push(m.text()))
    await xp.goto(pathToFileURL(file).href)
    assert.equal(await xp.locator('#ml-root').count(), 1, 'ml-root')
    assert.equal(await xp.title(), await page.title(), '標題')
    assert.ok(await xp.locator('.markdown-body h2', { hasText: '安全性' }).isVisible(), '摺疊的段落應顯示')
    const kw = await xp.locator('.hljs-keyword').first().evaluate(el => getComputedStyle(el).color)
    const text = await xp.locator('.markdown-body p').first().evaluate(el => getComputedStyle(el).color)
    assert.notEqual(kw, text, '程式碼高亮樣式應內嵌')
    assert.ok(await xp.locator('.markdown-alert-note').isVisible())
    // 勾選狀態與閱讀頁一致
    const checked = pg => pg.locator('input.ml-task-box:checked').count()
    assert.equal(await checked(xp), await checked(page), '勾選狀態')
    // 程式碼中英對齊的字型設定一併寫入（本機有中文字型、未裝更紗黑體時才會有）
    const codeFont = await page.evaluate(() => JSON.parse(document.documentElement.dataset.mlCodeFont || '{}'))
    if (codeFont.loaded) assert.ok(html.includes('font-family: "Markloupe CJK Mono"; src: local('), '應含程式碼對齊字型')
    else assert.ok(codeFont.skipped, `沒有寫入對齊字型時應記錄原因：${JSON.stringify(codeFont)}`)
    assert.deepEqual(xerr, [])
    await xp.close()
  })
  /** 匯出檔中 alt 為指定文字的圖片網址 */
  const imgSrc = (html, alt) => html.match(new RegExp(`<img[^>]*alt="${alt}"[^>]*>`))?.[0].match(/src="([^"]*)"/)?.[1]
  await check('匯出 HTML：單一檔內嵌本機與網路圖片，讀不到或不是圖片的維持原網址並提示張數', async () => {
    const md = join(work, 'export', 'images.md')
    writeFileSync(
      md,
      [
        '# 圖片匯出',
        '![本機](img/pic.png)',
        '![本機重複](img/pic.png)',
        `![允許跨站](http://127.0.0.1:${port}/img/cors.png)`,
        `![不允許跨站](http://127.0.0.1:${port}/img/nocors.png)`,
        '![不存在](img/missing.png)',
        '![不是圖片](img/fake.png)',
      ].join('\n\n'),
    )
    const ip = await openDoc(pathToFileURL(md).href)
    try {
      const { html, file } = await exportFrom(ip, 'HTML（含圖片）')
      // 測試環境已授予網站權限：不允許跨站讀取的網路圖片也能由背景程式讀到
      for (const alt of ['本機', '本機重複', '允許跨站', '不允許跨站']) assert.ok(imgSrc(html, alt)?.startsWith('data:image/png;base64,'), `${alt} 應內嵌`)
      // 單一檔不帶出本機路徑：沒有內嵌的本機圖片維持原文的相對路徑
      assert.equal(imgSrc(html, '不存在'), 'img/missing.png')
      assert.equal(imgSrc(html, '不是圖片'), 'img/fake.png')
      assert.ok(html.includes('<html class='), '沒有 front matter 的 lang 時不輸出 lang')
      assert.equal(await ip.locator('.ml-toast.show').textContent(), '已匯出 images.html。有 2 張圖片無法放進檔案，仍使用原網址')
      const xp = await ctx.newPage()
      await xp.goto(pathToFileURL(file).href)
      // 檢查前先等圖片解碼完：只等 load 事件時，偶爾還讀到寬度 0
      await xp.$eval('img[alt="本機"]', img => img.decode().catch(() => {}))
      assert.equal(await xp.$eval('img[alt="本機"]', img => img.naturalWidth), 1, '匯出檔的內嵌圖片應能顯示')
      await xp.close()
      // 保留連結：圖片一律是絕對網址
      const linked = (await exportFrom(ip)).html
      assert.equal(imgSrc(linked, '本機'), pathToFileURL(join(imgDir, 'pic.png')).href)
      assert.ok(!linked.includes('data:image/png'), '保留連結時不應內嵌圖片')
    } finally {
      await ip.close()
    }
  })
  await check('匯出 HTML：圖表與公式還沒畫好就按匯出，等畫完才輸出；超過等待上限的保留原始碼', async () => {
    const md = join(work, 'export', 'pending.md')
    const chart = i => `\`\`\`mermaid\nflowchart TD\n${Array.from({ length: 20 }, (_, k) => `  n${i}_${k}[第 ${k} 步] --> n${i}_${k + 1}`).join('\n')}\n\`\`\``
    writeFileSync(md, `# 還沒畫好\n\n行內 $a^2$ 公式\n\n${Array.from({ length: 8 }, (_, i) => chart(i)).join('\n\n')}\n`)
    const ep = await openDoc(pathToFileURL(md).href)
    try {
      const { html } = await exportFrom(ep)
      const xp = await ctx.newPage()
      await xp.setContent(html)
      assert.equal(await xp.locator('.ml-mermaid-view svg').count(), 8, '每張圖表都已畫好')
      assert.equal(await xp.locator('.katex').count(), 1, '公式已畫好')
      await xp.close()
    } finally {
      await ep.close()
    }
    // 網頁上的文件才能從背景程式操作 content script：模擬一直畫不完
    const url = `http://127.0.0.1:${port}/docs/mermaid-hang.md`
    const hp = await openDoc(url)
    try {
      await hp.waitForSelector('.ml-mermaid-view svg')
      await sw.evaluate(async u => {
        const [tab] = await chrome.tabs.query({ url: u })
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: () => {
            Markloupe.DRAW_WAIT_MS = 300
            Markloupe.app.drawn = new Promise(() => {})
            const wrap = document.querySelector('.ml-mermaid')
            const view = wrap.querySelector('.ml-mermaid-view')
            view.classList.add('ml-mermaid-pending')
            view.textContent = '繪製中'
            const math = Object.assign(document.createElement('span'), { className: 'math-inline ml-math-pending', textContent: 'x^2' })
            document.querySelector('.markdown-body').append(math)
          },
        })
      }, url)
      const { html } = await exportFrom(hp)
      const xp = await ctx.newPage()
      await xp.setContent(html)
      const first = xp.locator('.ml-mermaid').first()
      assert.equal(await first.locator('pre').isVisible(), true, '沒畫好的圖表顯示原始碼')
      assert.equal(await first.locator('.ml-mermaid-view').count(), 0)
      assert.equal(await xp.locator('.math-inline').last().textContent(), '$x^2$', '沒畫好的公式補回 $')
      await xp.close()
    } finally {
      await hp.close()
    }
  })
  await check('匯出 HTML：帶上程式碼行號的設定，表頭不留排序提示與手指游標', async () => {
    const md = join(work, 'export', 'numbers.md')
    writeFileSync(md, '# 行號\n\n```js\nconst a = 1\nconst b = 2\n```\n\n| 名稱 | 值 |\n| --- | --- |\n| a | 1 |\n')
    await sw.evaluate(() => Markloupe.saveSettings({ codeLineNumbers: true }))
    const ep = await openDoc(pathToFileURL(md).href)
    try {
      const { html } = await exportFrom(ep)
      const xp = await ctx.newPage()
      await xp.setContent(html)
      const r = await xp.evaluate(() => ({
        number: getComputedStyle(document.querySelector('.code-line'), '::before').content,
        cursor: getComputedStyle(document.querySelector('th')).cursor,
        title: document.querySelector('th').title,
      }))
      assert.notEqual(r.number, 'none', '顯示行號')
      assert.equal(r.cursor, 'auto')
      assert.equal(r.title, '')
      await xp.close()
    } finally {
      await sw.evaluate(() => Markloupe.saveSettings({ codeLineNumbers: false }))
      await ep.close()
    }
  })
  /** 匯出檔中文字為指定內容的連結網址 */
  const linkHref = (html, text) => html.match(new RegExp(`<a[^>]*\\shref="([^"]*)"[^>]*>${text}</a>`))?.[1]
  await check('匯出 HTML：單一檔的本機連結保留相對路徑並改成 .html，不帶出本機路徑；保留連結時改成絕對網址', async () => {
    const md = join(work, 'export', 'links.md')
    const src = [
      '---',
      'lang: "zh-TW"',
      '---',
      '# 第一節',
      '[總覽](seo-aeo-總覽.md#第一節)',
      '[參照][ref]',
      '[子資料夾](docs/x.md)',
      '[其他檔案](img/pic.png)',
      '[網站](https://example.com/a.md)',
      '[頁內](#第一節)',
      '<a href="總覽.md">原文中文</a> <a href="%E7%B8%BD.md">原文編碼</a> <a href="file:///ml-測試/x.md">原文本機網址</a>',
      '<video src="clip.mp4" poster="poster.png" controls></video>',
      '<img src="img/pic.png" srcset="img/pic.png 2x" alt="多尺寸">',
      '<picture><source srcset="img/pic.png"><img src="img/missing.png" alt="picture"></picture>',
      '[ref]: other.MARKDOWN?v=1#x',
    ].join('\n\n')
    writeFileSync(md, src)
    const lp = await openDoc(pathToFileURL(md).href)
    try {
      assert.equal(await lp.$eval('.markdown-body', el => el.lang), 'zh-TW', '閱讀頁套用 front matter 的 lang')
      const { html } = await exportFrom(lp, 'HTML（含圖片）')
      assert.ok(html.includes('<html lang="zh-TW" class='), '匯出檔的 lang')
      // Markdown 語法的連結由 markdown-it 編碼；原文 HTML 的網址照原文
      assert.equal(linkHref(html, '總覽'), encodeURI('seo-aeo-總覽.html#第一節'))
      assert.equal(linkHref(html, '參照'), 'other.html?v=1#x')
      assert.equal(linkHref(html, '子資料夾'), 'docs/x.html')
      assert.equal(linkHref(html, '其他檔案'), 'img/pic.png')
      assert.equal(linkHref(html, '網站'), 'https://example.com/a.md')
      assert.ok(linkHref(html, '頁內')?.startsWith('#'), '頁內錨點')
      assert.equal(linkHref(html, '原文中文'), '總覽.html')
      assert.equal(linkHref(html, '原文編碼'), '%E7%B8%BD.html')
      assert.equal(linkHref(html, '原文本機網址'), 'file:///ml-測試/x.md', '原文自己寫的 file: 網址照原文保留')
      const video = html.match(/<video[^>]*>/)?.[0] || ''
      assert.ok(video.includes('src="clip.mp4"') && video.includes('poster="poster.png"'), `影片：${video}`)
      assert.ok(imgSrc(html, '多尺寸')?.startsWith('data:image/png;base64,'), '有 srcset 的圖片應內嵌')
      assert.equal(imgSrc(html, 'picture'), 'img/missing.png')
      // sanitizer 不允許 srcset；開放時要一併改寫，否則單一檔會帶出本機路徑
      assert.ok(!/\ssrcset=/.test(html), '不應含 srcset')
      // 匯出器不產生 file: 網址：出現的都要是原文寫的。比對前兩邊都解碼，同一個網址可能寫成編碼或未編碼
      const decode = s => {
        try {
          return decodeURI(s)
        } catch {
          return s
        }
      }
      const files = [...html.matchAll(/(?:href|src|poster)="(file:[^"]*)"/g)].map(m => m[1])
      for (const u of files) assert.ok(decode(src).includes(decode(u)), `匯出器產生了 file: 網址：${u}`)
      assert.equal(files.length, 1, `file: 網址：${files}`)

      const linked = (await exportFrom(lp)).html
      assert.match(linkHref(linked, '總覽'), /^file:.*\.md#/)
      assert.match(linked.match(/<video[^>]*>/)?.[0] || '', /poster="file:/)
      assert.equal(linkHref(linked, '網站'), 'https://example.com/a.md')
    } finally {
      await lp.close()
    }
  })
  await check('匯出 HTML：網路上的文件不能把本機圖片內嵌進匯出檔', async () => {
    const wp = await openDoc(`http://127.0.0.1:${port}/docs/local-image.md`)
    try {
      const { html } = await exportFrom(wp, 'HTML（含圖片）')
      assert.ok(imgSrc(html, '網路')?.startsWith('data:image/png;base64,'), '網路圖片應內嵌')
      // 渲染時已移除網路文件中的 file:// 圖片；背景程式的拒絕由下面直接驗證
      assert.ok(!imgSrc(html, '本機')?.startsWith('data:'), '本機圖片不應內嵌')
      // 背景程式的規則：網路上的文件不能讀 file:// 與內網圖片，同源除外；本機文件不受限
      const read = (url, from) => sw.evaluate(([u, f]) => HANDLERS['read-image']({ url: u }, { url: f }).then(r => r.reason || r.status), [url, from])
      const web = `http://127.0.0.1:${port}/docs/local-image.md`
      const other = 'https://example.com/a.md'
      const fileDoc = pathToFileURL(join(work, 'export', 'images.md')).href
      const cors = `http://127.0.0.1:${port}/img/cors.png`
      assert.equal(await read(pathToFileURL(join(imgDir, 'pic.png')).href, web), 'not-allowed', '網路文件讀 file://')
      for (const u of ['http://192.168.0.1/x.png', 'http://10.1.2.3/x.png', 'http://2130706433/x.png', 'http://localhost/x.png', 'http://localhost./x.png', 'http://[::1]/x.png', 'http://[::ffff:7f00:1]/x.png', 'http://intranet/x.png', 'http://printer.local./x.png', cors]) {
        assert.equal(await read(u, other), 'not-allowed', `網路文件讀內網圖片：${u}`)
      }
      assert.equal(await read(cors, web), 'ok', '與文件同源')
      assert.equal(await read(`http://127.0.0.1:${otherPort}/x.png`, fileDoc), 'ok', '本機文件可讀另一個來源')
      assert.equal(await read(`http://127.0.0.1:${port}/img/to-other-origin.png`, web), 'not-allowed', '重新導向到其他來源的本機服務')
      assert.equal(await read('http://10.0.0.1/x.png', ''), 'not-allowed', '來源網址無效')
      assert.equal(await read(cors, fileDoc), 'ok', '本機文件')
      assert.equal(await read(`http://127.0.0.1:${port}/img/big.png`, fileDoc), 'too-large', '沒有 Content-Length 也要擋下超過上限的圖片')
      assert.equal(await read('http://127.0.0.1:1/x.png', fileDoc), 'unreachable', '連不上時不應誤報為缺網站權限')
    } finally {
      await wp.close()
    }
  })
  await check('匯出 HTML：自訂配色帶進匯出檔', async () => {
    await page.bringToFront()
    try {
      await sw.evaluate(() =>
        Markloupe.saveSettings({ theme: 'dark', palette: 'custom', customColors: { dark: { bg: '#1e1e2e', fg: '#cdd6f4', accent: '#89b4fa' } } })
      )
      await pageUntil(page, () => getComputedStyle(document.body).backgroundColor === 'rgb(30, 30, 46)')
      const { file } = await exportFrom(page)
      const xp = await ctx.newPage()
      await xp.goto(pathToFileURL(file).href)
      assert.equal(await xp.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(30, 30, 46)')
      assert.equal(await xp.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--link').trim()), '#89b4fa')
      await xp.close()
    } finally {
      await sw.evaluate(() => Markloupe.saveSettings({ theme: 'auto', palette: 'github', customColors: Markloupe.DEFAULTS.customColors }))
    }
  })
})
