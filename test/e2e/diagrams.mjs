// Mermaid 圖表、數學公式、配色
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { act, check, ctx, errors, exportFrom, gotoPopup, localMermaid, mermaidFixture, openDoc, page, pageUntil, PNG, popupPage, port, root, run, shotDir, sw, until, work } from './harness.mjs'

await run(async () => {
  /* ---------- Mermaid ---------- */
  await check('Mermaid：沒有 mermaid 區塊的文件不載入程式庫', async () => {
    assert.equal(await page.evaluate(() => document.documentElement.dataset.mlMermaid), undefined)
  })
  const mp = await openDoc(pathToFileURL(localMermaid).href)
  await mp.bringToFront()
  const mermaidThemes = () => mp.$$eval('.ml-mermaid', els => els.map(el => el.dataset.mlMermaidTheme ?? 'none'))
  await check('Mermaid：本機檔案繪製成圖表', async () => {
    // 第一次載入 2.7MB 的程式庫，磁碟忙碌時要十幾秒
    await mp.waitForFunction(() => document.querySelectorAll('.ml-mermaid-view svg').length === 2, null, { timeout: 45000 })
    assert.equal(await mp.evaluate(() => document.documentElement.dataset.mlMermaid), 'loaded')
    assert.ok((await mp.textContent('.ml-mermaid-view svg')).includes('載入程式庫'))
    assert.equal(await mp.locator('.ml-code:not(.ml-mermaid) pre').count(), 1, '一般程式碼區塊不受影響')
  })
  await check('Mermaid：語法錯誤顯示訊息與原始碼', async () => {
    const bad = mp.locator('.ml-mermaid').nth(2)
    await bad.locator('.ml-mermaid-error').waitFor()
    assert.ok((await bad.textContent()).includes('Mermaid 語法錯誤'))
    assert.equal(await bad.locator(':scope > pre').isVisible(), true)
  })
  await check('Mermaid：標籤注入與點擊事件無效', async () => {
    const dialogs = []
    const onDialog = d => {
      dialogs.push(d.message())
      d.dismiss().catch(() => {})
    }
    mp.on('dialog', onDialog)
    try {
      // 圖中寫了 click A call alert()：點節點 A 不應跳出對話框
      await mp.locator('.ml-mermaid-view .node', { hasText: '讀取檔案' }).first().click()
      await mp.waitForTimeout(300)
    } finally {
      mp.off('dialog', onDialog)
    }
    assert.deepEqual(dialogs, [])
    assert.equal(await mp.evaluate(() => document.body.dataset.xss), undefined)
    assert.equal(await mp.locator('.ml-mermaid-view img[onerror], .ml-mermaid-view script').count(), 0)
  })
  await check('Mermaid：切換圖表／原始碼', async () => {
    const first = mp.locator('.ml-mermaid').first()
    await first.hover()
    await first.locator('.ml-mermaid-toggle').click()
    assert.equal(await first.locator(':scope > pre').isVisible(), true)
    assert.equal(await first.locator('.ml-mermaid-view svg').isVisible(), false)
    await first.locator('.ml-mermaid-toggle').click()
    assert.equal(await first.locator('.ml-mermaid-view svg').isVisible(), true)
  })
  await mp.screenshot({ path: join(shotDir, 'ml-mermaid.png'), fullPage: true })
  await check('Mermaid：圖表跟著字體大小等比縮放', async () => {
    const width = () => mp.evaluate(() => document.querySelector('.ml-mermaid-view svg').getBoundingClientRect().width)
    const before = await width()
    await sw.evaluate(() => Markloupe.saveSettings({ fontSize: 20 }))
    try {
      await mp.waitForFunction(() => document.documentElement.style.getPropertyValue('--ml-scale') === '1.25')
      const ratio = (await width()) / before
      assert.ok(Math.abs(ratio - 1.25) < 0.02, `圖表寬度比例 ${ratio}`)
    } finally {
      await sw.evaluate(() => Markloupe.saveSettings({ fontSize: 16 }))
      await mp.waitForFunction(() => document.documentElement.style.getPropertyValue('--ml-scale') === '1')
    }
  })
  await check('Mermaid：全螢幕檢視，滾輪縮放、拖曳平移、雙擊重設，Esc 離開', async () => {
    const wrap = mp.locator('.ml-mermaid').first()
    const vars = () =>
      wrap.evaluate(el => ['--ml-zoom', '--ml-pan-x', '--ml-pan-y'].map(v => el.style.getPropertyValue(v)))
    await wrap.hover()
    await wrap.locator('.ml-mermaid-full-btn').click()
    try {
      assert.ok(await wrap.evaluate(el => el.classList.contains('ml-mermaid-full')))
      const box = await wrap.boundingBox()
      const vp = mp.viewportSize()
      assert.ok(box.x === 0 && box.y === 0 && box.width === vp.width && box.height === vp.height, `填滿畫面：${JSON.stringify(box)}`)
      assert.ok(await mp.evaluate(() => document.documentElement.classList.contains('ml-noscroll')), '鎖住頁面捲動')
      assert.ok(await wrap.locator('.ml-mermaid-zoom').first().isVisible(), '全螢幕時顯示縮放按鈕')
      const view = await wrap.locator('.ml-mermaid-view').boundingBox()
      // 滾輪以游標為中心縮放：游標下的節點留在原處
      const node = wrap.locator('.ml-mermaid-view .node').first()
      const n0 = await node.boundingBox()
      await mp.mouse.move(n0.x + n0.width / 2, n0.y + n0.height / 2)
      await mp.mouse.wheel(0, -300)
      await mp.waitForFunction(() => parseFloat(document.querySelector('.ml-mermaid-full').style.getPropertyValue('--ml-zoom')) > 1)
      const n1 = await node.boundingBox()
      const shift = Math.hypot(n1.x + n1.width / 2 - n0.x - n0.width / 2, n1.y + n1.height / 2 - n0.y - n0.height / 2)
      assert.ok(n1.width > n0.width * 1.3 && shift < 3, `節點放大 ${(n1.width / n0.width).toFixed(2)} 倍、位移 ${shift.toFixed(1)}px`)
      const [, xBefore] = await vars()
      await mp.mouse.move(view.x + view.width / 2, view.y + view.height / 2)
      await mp.mouse.down()
      await mp.mouse.move(view.x + view.width / 2 + 120, view.y + view.height / 2 + 40, { steps: 5 })
      await mp.mouse.up()
      const [, xAfter] = await vars()
      const moved = parseFloat(xAfter) - parseFloat(xBefore)
      assert.ok(Math.abs(moved - 120) < 0.01, `拖曳平移：${xBefore} → ${xAfter}`)
      await mp.mouse.dblclick(view.x + view.width / 2, view.y + view.height / 2)
      assert.deepEqual(await vars(), ['1', '0px', '0px'], '雙擊重設')
      await wrap.locator('.ml-mermaid-zoom[aria-label=放大]').click()
      assert.ok(parseFloat((await vars())[0]) > 1, '放大按鈕')
      await mp.keyboard.press('Escape')
      assert.equal(await wrap.evaluate(el => el.classList.contains('ml-mermaid-full')), false)
      assert.equal(await mp.evaluate(() => document.documentElement.classList.contains('ml-noscroll')), false)
      assert.equal(await mp.evaluate(() => document.activeElement?.className), 'ml-mermaid-full-btn', '焦點回到全螢幕按鈕')
      assert.equal(await wrap.locator('.ml-mermaid-zoom').first().isVisible(), false, '離開後隱藏縮放按鈕')
    } finally {
      // 失敗時也離開全螢幕，以免蓋住工具列影響後面的檢查
      await wrap.evaluate(el => {
        if (el.classList.contains('ml-mermaid-full')) el.querySelector('.ml-mermaid-full-btn').click()
      })
    }
  })
  await check('Mermaid：沒有圖可縮放時（語法錯誤、還在繪製），全螢幕的縮放按鈕與滾輪不出錯', async () => {
    const file = join(work, 'mermaid-bad.md')
    writeFileSync(file, '# 錯誤的圖\n\n```mermaid\nflowchart TD\n  A --> \n```\n')
    const mp = await openDoc(pathToFileURL(file).href)
    const errs = []
    mp.on('pageerror', e => errs.push(e.message))
    try {
      await mp.waitForSelector('.ml-mermaid-error')
      await mp.locator('.ml-mermaid').hover()
      await mp.click('.ml-mermaid-toggle')
      await mp.click('.ml-mermaid-full-btn')
      await mp.locator('.ml-mermaid-zoom').first().click()
      await mp.mouse.move(400, 300)
      await mp.mouse.wheel(0, 200)
      await mp.waitForTimeout(200)
      assert.deepEqual(errs, [])
    } finally {
      await mp.close()
    }
  })
  await check('Mermaid 與 KaTeX 載入失敗時顯示原始碼，之後的更新會再試一次', async () => {
    const url = `http://127.0.0.1:${port}/docs/retry.md`
    const before = errors.length
    const rp = await openDoc(url)
    try {
      const run = (broken, title) =>
        sw.evaluate(
          async ([u, bad, h]) => {
            const [tab] = await chrome.tabs.query({ url: u })
            await chrome.scripting.executeScript({
              target: { tabId: tab.id },
              args: [bad, h],
              func: async (bad, h) => {
                self.realGetURL ??= chrome.runtime.getURL
                chrome.runtime.getURL = bad ? () => 'chrome-extension://invalid/x.js' : self.realGetURL
                Markloupe.app.update(`# ${h}\n\n\`\`\`mermaid\ngraph LR\n  A --> B\n\`\`\`\n\n公式 $x^2$\n`)
                await Markloupe.app.drawn
              },
            })
          },
          [url, broken, title],
        )
      await run(true, '失敗')
      assert.equal(await rp.locator('.ml-mermaid pre').first().isVisible(), true, '顯示原始碼')
      assert.equal(await rp.locator('.ml-mermaid-pending').count(), 0)
      assert.equal(await rp.locator('.ml-mermaid-error strong').textContent(), '無法載入圖表功能')
      assert.equal(await rp.locator('.math-inline').textContent(), '$x^2$')
      await run(false, '重試')
      assert.equal(await rp.locator('.ml-mermaid-view svg').count(), 1, '重新載入後畫出圖表')
      assert.equal(await rp.locator('.katex').count(), 1, '重新載入後畫出公式')
    } finally {
      await rp.close()
      // 故意載入不存在的程式庫時，Chrome 記下的錯誤
      errors.splice(before, Infinity, ...errors.slice(before).filter(e => !e.includes('chrome-extension://invalid/')))
    }
  })
  await check('Mermaid：圖片選單在深色主題下也輸出淺色的 PNG 與 SVG，可複製 PNG，完成後還原深色', async () => {
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'])
    const before = (await sw.evaluate(() => Markloupe.loadSettings())).theme
    const wrap = mp.locator('.ml-mermaid').first()
    const pick = async label => {
      await wrap.hover()
      await wrap.locator('.ml-mermaid-image').click()
      await mp.click(`.ml-menu-item:has-text("${label}")`)
    }
    try {
      await sw.evaluate(() => Markloupe.saveSettings({ theme: 'dark' }))
      await mp.waitForFunction(() => document.querySelector('.ml-mermaid').dataset.mlMermaidTheme === 'dark')
      assert.equal(await mp.locator('.ml-mermaid').nth(2).locator('.ml-mermaid-image').isVisible(), false, '語法錯誤的圖表沒有圖片選單')
      const size = await wrap.evaluate(el => {
        const box = el.querySelector('.ml-mermaid-view svg').viewBox.baseVal
        return { w: box.width, h: box.height }
      })

      const [png] = await Promise.all([mp.waitForEvent('download'), pick('下載 PNG')])
      assert.match(png.suggestedFilename(), /\.png$/)
      const pngFile = join(work, `diagram-${Date.now()}.png`)
      await png.saveAs(pngFile)
      const bytes = readFileSync(pngFile)
      assert.equal(bytes.subarray(1, 4).toString(), 'PNG')
      // 兩倍解析度、四周各留白 16px
      assert.equal(bytes.readUInt32BE(16), Math.round((size.w + 32) * 2))
      assert.equal(bytes.readUInt32BE(20), Math.round((size.h + 32) * 2))
      const corner = await mp.evaluate(async b64 => {
        const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob())
        const c = new OffscreenCanvas(bmp.width, bmp.height)
        const g = c.getContext('2d')
        g.drawImage(bmp, 0, 0)
        return [...g.getImageData(2, 2, 1, 1).data]
      }, bytes.toString('base64'))
      assert.ok(corner[0] > 240 && corner[1] > 240 && corner[2] > 240 && corner[3] === 255, `背景應是不透明的淺色：${corner}`)
      assert.equal(await mp.evaluate(() => document.documentElement.dataset.mlTheme), 'dark', '取完圖還原深色')

      const [svg] = await Promise.all([mp.waitForEvent('download'), pick('下載 SVG')])
      assert.match(svg.suggestedFilename(), /\.svg$/)
      const svgFile = join(work, `diagram-${Date.now()}.svg`)
      await svg.saveAs(svgFile)
      const text = readFileSync(svgFile, 'utf8')
      assert.ok(text.startsWith('<?xml') && text.includes('<svg') && text.includes('載入程式庫'))
      assert.ok(!/<script|foreignObject/i.test(text), 'SVG 不含腳本與 HTML')
      assert.ok(!text.includes('var(--'), '顏色是色碼，單獨開啟時不會失去顏色')

      await pick('複製為 PNG')
      await mp.waitForFunction(() => document.querySelector('.ml-toast.show')?.textContent.includes('已複製圖表圖片'))
      assert.ok((await mp.evaluate(async () => (await navigator.clipboard.read())[0].types)).includes('image/png'))
      await mp.waitForFunction(() => document.querySelector('.ml-mermaid').dataset.mlMermaidTheme === 'dark')
    } finally {
      await sw.evaluate(t => Markloupe.saveSettings({ theme: t }), before)
      await mp.waitForFunction(() => document.querySelector('.ml-mermaid').dataset.mlMermaidTheme !== 'dark' || document.documentElement.dataset.mlTheme === 'dark')
    }
  })
  await check('Mermaid：圖表還在繪製時切換主題，畫完後依新主題重繪', async () => {
    const before = (await sw.evaluate(() => Markloupe.loadSettings())).theme
    const light = before === 'dark' ? 'light' : before
    await sw.evaluate(t => Markloupe.saveSettings({ theme: t }), light)
    const rp = await openDoc(pathToFileURL(localMermaid).href)
    try {
      // 開頁後立刻切換：第一張圖多半還在繪製
      await sw.evaluate(() => Markloupe.saveSettings({ theme: 'dark' }))
      const themes = () => rp.$$eval('.ml-mermaid', els => els.map(el => el.dataset.mlMermaidTheme ?? 'none'))
      await until(async () => (await themes()).filter(x => x.startsWith('dark')).length === 2, 45000).catch(async e => {
        throw new Error(`${e.message}：${JSON.stringify(await themes())}`)
      })
    } finally {
      await sw.evaluate(t => Markloupe.saveSettings({ theme: t }), before)
      await rp.close()
    }
  })
  await check('Mermaid：一般 http 網頁不能複製圖片，選單說明原因', async () => {
    const hp = await openDoc(`http://insecure.test:${port}/docs/mermaid.md`)
    try {
      assert.equal(await hp.evaluate(() => isSecureContext), false, '測試的前提：不安全的 http 頁面')
      await hp.waitForSelector('.ml-mermaid-view svg', { timeout: 15000 })
      const wrap = hp.locator('.ml-mermaid').first()
      await wrap.hover()
      await wrap.locator('.ml-mermaid-image').click()
      const item = hp.locator('.ml-menu-item:has-text("複製為 PNG")')
      assert.equal(await item.getAttribute('aria-disabled'), 'true')
      // Playwright 不點 aria-disabled 的元素；用鍵盤選取，與使用者以鍵盤操作相同
      await item.focus()
      await hp.keyboard.press('Enter')
      await hp.waitForFunction(() => document.querySelector('.ml-toast.show')?.textContent.includes('不能複製圖片'))
    } finally {
      await hp.close()
    }
  })
  await check('配色：米色、高對比、綠色、灰色套用到閱讀頁，Mermaid 依配色重繪，GitHub 不設屬性', async () => {
    const bg = () => mp.evaluate(() => getComputedStyle(document.body).backgroundColor)
    const apply = async (theme, palette) => {
      await sw.evaluate(s => Markloupe.saveSettings(s), { theme, palette })
      await mp.waitForFunction(([t, p]) => document.documentElement.dataset.mlPalette === p && document.documentElement.dataset.mlTheme === t, [theme, palette])
    }
    const mermaidTheme = name =>
      mp.waitForFunction(n => [...document.querySelectorAll('.ml-mermaid[data-ml-mermaid-theme]')].every(el => el.dataset.mlMermaidTheme === n), name)
    try {
      await apply('light', 'sepia')
      assert.equal(await bg(), 'rgb(252, 250, 245)')
      await mermaidTheme('default-sepia')
      await apply('dark', 'contrast')
      assert.equal(await bg(), 'rgb(0, 0, 0)')
      await apply('light', 'green')
      assert.equal(await bg(), 'rgb(246, 250, 246)')
      await mermaidTheme('default-green')
      await apply('dark', 'graphite')
      assert.equal(await bg(), 'rgb(35, 36, 39)')
      await mermaidTheme('dark-graphite')
      // 灰色連語法標示一起替換
      const keyword = await mp.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--hl-keyword').trim())
      assert.equal(keyword, '#d99a78')
      await sw.evaluate(() => Markloupe.saveSettings({ palette: 'github' }))
      await mp.waitForFunction(() => !('mlPalette' in document.documentElement.dataset))
    } finally {
      await sw.evaluate(() => Markloupe.saveSettings({ theme: 'auto', palette: 'github' }))
    }
  })
  /**
   * 逐一套用 [配色, 主題]，回傳對比不足 4.5:1 的項目；自訂配色只有設定中的主題有推算結果
   * @param {string[][]} [elements] [文字的選擇器, 底色的選擇器]，量畫面上的元素
   */
  const contrastFailures = (pg, combos, extraPairs = [], elements = []) =>
    pg.evaluate(([combos, extraPairs, elements]) => {
      const root = document.documentElement
      const saved = { theme: root.dataset.mlTheme, palette: root.dataset.mlPalette }
      const canvas = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })
      // 由瀏覽器算出顏色，color-mix() 也可以；不是不透明的顏色時回傳 null
      const rgb = value => {
        canvas.clearRect(0, 0, 1, 1)
        canvas.fillStyle = 'transparent'
        canvas.fillStyle = value
        canvas.fillRect(0, 0, 1, 1)
        const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data
        return a === 255 ? [r, g, b].map(x => x / 255) : null
      }
      const lum = c => {
        const [r, g, b] = c.map(x => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
      }
      const ratio = (a, b) => {
        const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
        return (hi + 0.05) / (lo + 0.05)
      }
      const text = ['--fg', '--muted', '--faint', '--link']
      const hl = ['keyword', 'string', 'number', 'comment', 'title', 'attr', 'builtin', 'meta'].map(n => `--hl-${n}`)
      const alerts = ['note', 'tip', 'important', 'warning', 'caution'].map(n => `--alert-${n}`)
      const pairs = [
        ...text.flatMap(f => ['--bg', '--subtle', '--code-bg'].map(b => [f, b])),
        ...hl.map(f => [f, '--code-bg']),
        ...alerts.map(f => [f, '--bg']),
        ['--on-accent', '--accent'],
        ...extraPairs,
      ]
      const out = []
      try {
        for (const [palette, theme] of combos) {
          root.dataset.mlTheme = theme
          if (palette === 'github') delete root.dataset.mlPalette
          else root.dataset.mlPalette = palette
          const css = getComputedStyle(root)
          for (const [f, b] of pairs) {
            const [fc, bc] = [f, b].map(v => rgb(css.getPropertyValue(v).trim()))
            if (!fc || !bc) out.push(`${palette}/${theme} ${f} 或 ${b} 不是不透明的顏色`)
            else if (ratio(fc, bc) < 4.5) out.push(`${palette}/${theme} ${f} on ${b} = ${ratio(fc, bc).toFixed(2)}`)
          }
          for (const [f, b] of elements) {
            const n = ratio(rgb(getComputedStyle(document.querySelector(f)).color), rgb(getComputedStyle(document.querySelector(b)).backgroundColor))
            if (n < 4.5) out.push(`${palette}/${theme} ${f} = ${n.toFixed(2)}`)
          }
        }
      } finally {
        root.dataset.mlTheme = saved.theme
        if (saved.palette) root.dataset.mlPalette = saved.palette
        else delete root.dataset.mlPalette
      }
      return out
    }, [combos, extraPairs, elements])
  await check('配色對比：每組配色的文字、連結、語法標示、提示框標題、按鈕上的文字、圖表的錯誤標題與檔案數都至少 4.5:1', async () => {
    const palettes = (await sw.evaluate(() => Markloupe.PALETTES)).filter(p => p !== 'custom')
    // 按鈕、輸入框與浮在頁面上的面板
    const surfaces = [['--fg', '--well'], ['--muted', '--well'], ['--fg', '--pane'], ['--muted', '--pane'], ['--fg', '--well-2']]
    const failures = await contrastFailures(mp, palettes.flatMap(p => [[p, 'light'], [p, 'dark']]), surfaces, [['.ml-mermaid-error strong', '.ml-mermaid-error'], ['.ml-mermaid-error', '.ml-mermaid-error'], ['.ml-files-count', '.ml-files-count']])
    assert.deepEqual(failures, [], failures.join('\n'))
  })
  await check('自訂配色：由三色推算其餘顏色並維持 4.5:1，改色時 Mermaid 重繪，不合法的色碼改用預設值', async () => {
    const vars = names => mp.evaluate(n => n.map(v => getComputedStyle(document.documentElement).getPropertyValue(v).trim()), names)
    const mermaidTheme = name =>
      mp.waitForFunction(n => [...document.querySelectorAll('.ml-mermaid[data-ml-mermaid-theme]')].every(el => el.dataset.mlMermaidTheme === n), name)
    try {
      // 灰底上 GitHub 的語法標示與提示框色不到 4.5:1，要由推算調整
      const gray = { bg: '#c8c8c8', fg: '#111111', accent: '#003a99' }
      await sw.evaluate(c => Markloupe.saveSettings({ theme: 'light', palette: 'custom', customColors: { light: c } }), gray)
      await mp.waitForFunction(() => getComputedStyle(document.body).backgroundColor === 'rgb(200, 200, 200)')
      assert.deepEqual(await vars(['--fg', '--link']), ['#111111', '#003a99'])
      // 自訂配色另外推算螢光標記的底色
      assert.deepEqual(await contrastFailures(mp, [['custom', 'light']], [['--fg', '--mark']]), [])
      await mermaidTheme('default-custom-c8c8c8-111111-003a99')
      await sw.evaluate(() => Markloupe.saveSettings({ customColors: { light: { bg: '#c8c8c8', fg: '#111111', accent: '#7a1f00' } } }))
      await mermaidTheme('default-custom-c8c8c8-111111-7a1f00')
      // 深色主題沒有設定，用預設值（與 GitHub 深色相同）
      await sw.evaluate(() => Markloupe.saveSettings({ theme: 'dark' }))
      await mp.waitForFunction(() => getComputedStyle(document.body).backgroundColor === 'rgb(13, 17, 23)')
      assert.deepEqual(await contrastFailures(mp, [['custom', 'dark']], [['--fg', '--mark']]), [])
      // 淺色主題用黑底白字：標記底色不能沿用主題的淡黃色
      await sw.evaluate(() =>
        Markloupe.saveSettings({ theme: 'light', customColors: { light: { bg: '#000000', fg: '#ffffff', accent: '#66aaff' } } })
      )
      await mp.waitForFunction(() => getComputedStyle(document.body).backgroundColor === 'rgb(0, 0, 0)')
      assert.deepEqual(await contrastFailures(mp, [['custom', 'light']], [['--fg', '--mark']]), [])
      // 文字色剛好 4.5:1：任何黃色都會讓對比不足，標記底色退回底色本身
      await sw.evaluate(() => Markloupe.saveSettings({ customColors: { light: { bg: '#ffffff', fg: '#767676', accent: '#0550ae' } } }))
      await mp.waitForFunction(() => getComputedStyle(document.body).color === 'rgb(118, 118, 118)')
      assert.deepEqual(await contrastFailures(mp, [['custom', 'light']], [['--fg', '--mark']], [['.ml-mermaid-error strong', '.ml-mermaid-error'], ['.ml-mermaid-error', '.ml-mermaid-error'], ['.ml-files-count', '.ml-panel']]), [])
      // 深色主題的錯誤標題混入文字色之後會不足
      await sw.evaluate(() => Markloupe.saveSettings({ theme: 'dark', customColors: { dark: { bg: '#222222', fg: '#00aa00', accent: '#66aaff' } } }))
      await mp.waitForFunction(() => getComputedStyle(document.body).color === 'rgb(0, 170, 0)')
      assert.deepEqual(await contrastFailures(mp, [['custom', 'dark']], [], [['.ml-mermaid-error strong', '.ml-mermaid-error'], ['.ml-files-count', '.ml-panel']]), [])
      await sw.evaluate(() => Markloupe.saveSettings({ theme: 'light', customColors: { light: { bg: '#ffffff', fg: '#767676', accent: '#0550ae' } } }))
      await mp.waitForFunction(() => getComputedStyle(document.body).color === 'rgb(118, 118, 118)')
      // 行內程式碼的底色是半透明的，疊在白底上算對比
      const inline = await mp.evaluate(() => {
        const code = document.querySelector('.markdown-body').appendChild(document.createElement('code'))
        const bg = getComputedStyle(code).backgroundColor
        code.remove()
        return bg.match(/[\d.]+/g).map(Number)
      })
      const [r, g, b, a = 1] = inline
      const over = [r, g, b].map(v => 255 + (v - 255) * a)
      const lum = c => c.map(v => v / 255).map(x => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((s, x, i) => s + x * [0.2126, 0.7152, 0.0722][i], 0)
      assert.ok((lum(over) + 0.05) / (lum([118, 118, 118]) + 0.05) >= 4.5, `行內程式碼底色 ${inline}`)
      // 推算以使用者 CSS 為基準：改了 CSS 的同一次更新就套用新值
      const keywordRule = c => `html.markloupe[data-ml-theme="light"] { --hl-keyword: ${c}; }`
      await sw.evaluate(css => Markloupe.saveSettings({ customColors: Markloupe.DEFAULTS.customColors, customCss: css }), keywordRule('#0000aa'))
      await mp.waitForFunction(() => getComputedStyle(document.body).backgroundColor === 'rgb(255, 255, 255)')
      assert.deepEqual(await vars(['--hl-keyword']), ['#0000aa'])
      await sw.evaluate(css => Markloupe.saveSettings({ customCss: css }), keywordRule('#aa0000'))
      await mp.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--hl-keyword').trim() !== '#0000aa')
      assert.deepEqual(await vars(['--hl-keyword']), ['#aa0000'])
      await sw.evaluate(() => Markloupe.saveSettings({ customCss: '' }))
      // 不合法的值不寫進樣式表
      await sw.evaluate(() =>
        Markloupe.saveSettings({ theme: 'light', customColors: { light: { bg: 'red; } html { display: none', fg: '#222', accent: 42 } } })
      )
      await mp.waitForFunction(() => getComputedStyle(document.body).backgroundColor === 'rgb(255, 255, 255)')
      assert.deepEqual(await vars(['--fg', '--link']), ['#1f2328', '#0969da'])
      assert.equal(await mp.evaluate(() => getComputedStyle(document.documentElement).display), 'block')
    } finally {
      await sw.evaluate(() => Markloupe.saveSettings({ theme: 'auto', palette: 'github', customColors: Markloupe.DEFAULTS.customColors, customCss: '' }))
    }
  })
  await check('popup 調色區塊：拖動時閱讀頁即時預覽、不存檔；放開才存檔；拖到一半關閉 popup 就還原', async () => {
    const pp = await ctx.newPage()
    await pp.setViewportSize({ width: 380, height: 600 })
    const stored = async () => (await sw.evaluate(() => Markloupe.loadSettings())).customColors
    const pageBg = rgb => mp.waitForFunction(c => getComputedStyle(document.body).backgroundColor === c, rgb)
    // 從方塊內拖到左下角外面：飽和度與亮度都是 0（黑色）
    const dragToBlack = async () => {
      const box = await pp.locator('.cc-sv').boundingBox()
      await pp.mouse.move(box.x + 10, box.y + 10)
      await pp.mouse.down()
      await pp.mouse.move(box.x - 5, box.y + box.height + 20)
    }
    try {
      await sw.evaluate(() => Markloupe.saveSettings({ theme: 'light', palette: 'custom', customColors: Markloupe.DEFAULTS.customColors }))
      await pageBg('rgb(255, 255, 255)')
      await gotoPopup(pp)
      await pp.click('.pal[data-palette=custom]') // 已經是自訂時再按一次也會進去
      assert.equal(await pp.getAttribute('[data-swatch="light.bg"]', 'aria-pressed'), 'true')
      await dragToBlack()
      assert.equal(await pp.inputValue('input[data-cc="light.bg"]'), '#000000')
      await pageBg('rgb(0, 0, 0)')
      assert.equal((await stored()).light.bg, '#ffffff', '預覽不存檔')
      await pp.mouse.up()
      await until(async () => (await stored()).light.bg === '#000000')

      // 換一個顏色；方向鍵：Shift 每次 10%，亮度從 100% 降到 50%
      await pp.click('#cc-reset')
      await until(async () => (await stored()).light.bg === '#ffffff')
      await pp.click('[data-swatch="light.bg"]')
      for (let i = 0; i < 5; i++) await pp.keyboard.press('Shift+ArrowDown')
      await until(async () => (await stored()).light.bg === '#808080')
      await pageBg('rgb(128, 128, 128)')

      await dragToBlack()
      await pageBg('rgb(0, 0, 0)')
      await pp.close()
      await pageBg('rgb(128, 128, 128)')
      assert.equal((await stored()).light.bg, '#808080')
    } finally {
      if (!pp.isClosed()) await pp.close()
      await sw.evaluate(() => Markloupe.saveSettings({ theme: 'auto', palette: 'github', uiLang: 'auto', customColors: Markloupe.DEFAULTS.customColors }))
    }
  })
  await check('Mermaid：切換主題後重繪', async () => {
    const before = (await sw.evaluate(() => Markloupe.loadSettings())).theme
    await sw.evaluate(() => Markloupe.saveSettings({ theme: 'dark' }))
    await mp.waitForFunction(() => [...document.querySelectorAll('.ml-mermaid[data-ml-mermaid-theme]')].every(el => el.dataset.mlMermaidTheme === 'dark'))
    assert.deepEqual(await mermaidThemes(), ['dark', 'dark', 'none'])
    await sw.evaluate(t => Markloupe.saveSettings({ theme: t }), before)
    await mp.waitForFunction(() => document.querySelector('.ml-mermaid').dataset.mlMermaidTheme !== 'dark')
  })
  await check('列印：深色主題改用淺色（Ctrl+P 與列印按鈕），圖表以淺色重繪，結束後還原', async () => {
    const before = (await sw.evaluate(() => Markloupe.loadSettings())).theme
    const themeIs = t => mp.waitForFunction(t => document.documentElement.dataset.mlTheme === t, t)
    // Mermaid 的淺色主題叫 default
    const mermaidIs = t => mp.waitForFunction(t => [...document.querySelectorAll('.ml-mermaid[data-ml-mermaid-theme]')].every(el => el.dataset.mlMermaidTheme === t), t)
    try {
      await sw.evaluate(() => Markloupe.saveSettings({ theme: 'dark' }))
      await mermaidIs('dark')
      // Ctrl+P：瀏覽器在開啟對話框前送出 beforeprint，關閉後送出 afterprint
      await mp.evaluate(() => dispatchEvent(new Event('beforeprint')))
      await themeIs('light')
      await mermaidIs('default')
      await mp.evaluate(() => dispatchEvent(new Event('afterprint')))
      await themeIs('dark')
      await mermaidIs('dark')
      // 列印按鈕：對話框關閉後還原深色，按鈕可再按
      await act(mp, 'printAll')
      await themeIs('dark')
      await mp.waitForFunction(() => document.querySelector('.ml-tool-output').ariaBusy !== 'true')
      assert.equal(await mp.evaluate(() => localStorage.getItem('markloupe:theme')), 'dark', '等待畫面記住的仍是深色')
    } finally {
      await sw.evaluate(t => Markloupe.saveSettings({ theme: t }), before)
    }
  })
  await check('Mermaid：程式庫載入期間切換主題，不會把深色的圖存成淺色；重繪途中列印，等畫成淺色才開啟對話框', async () => {
    // 網頁上的文件才能從背景程式操作 content script；開檔時沒有圖表，程式庫還沒載入
    const url = `http://127.0.0.1:${port}/docs/theme-race.md`
    const hp = await openDoc(url)
    try {
      assert.equal(await hp.evaluate(() => document.documentElement.dataset.mlMermaid), undefined, '測試的前提：程式庫還沒載入')
      const r = await sw.evaluate(async u => {
        const [tab] = await chrome.tabs.query({ url: u })
        const [{ result }] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: async () => {
            const { app } = Markloupe
            const setTheme = theme => ((app.settings.theme = theme), app.applyLive())
            const fill = () => {
              const node = document.querySelector('.ml-mermaid .node rect')
              return node && getComputedStyle(node).fill
            }
            const drawnAs = async theme => {
              for (let i = 0; i < 600; i++) {
                if (document.querySelector('.ml-mermaid')?.dataset.mlMermaidTheme === theme) return fill()
                await new Promise(done => setTimeout(done, 20))
              }
              throw new Error(`沒有畫成 ${theme}`)
            }
            const chart = name => `# 主題\n\n\`\`\`mermaid\nflowchart LR\n  A[${name}] --> B[結束]\n\`\`\`\n`
            app.settings.autoRefresh = 'off'
            setTheme('light')
            app.update(chart('一'))
            for (let i = 0; i < 20; i++) await null
            const loaded = document.documentElement.dataset.mlMermaid
            setTheme('dark')
            const dark = await drawnAs('dark')
            await setTheme('light')
            const light = await drawnAs('default')

            app.update(chart('二'))
            await drawnAs('default')
            setTheme('dark') // 不等重繪完成
            await null
            let printed = null
            window.print = () => (printed = { fill: fill(), temp: document.querySelectorAll('body > [id^="dml-mermaid"]').length })
            await app.print()
            return { loaded, dark, light, printed }
          },
        })
        return result
      }, url)
      assert.equal(r.loaded, undefined, '測試的前提：切換主題時程式庫還在載入')
      assert.equal(r.dark, 'rgb(13, 17, 23)')
      assert.equal(r.light, 'rgb(255, 255, 255)', '切回淺色後的圖')
      assert.deepEqual(r.printed, { fill: 'rgb(255, 255, 255)', temp: 0 }, '開啟列印對話框時的圖，沒有繪製中的暫存內容')
    } finally {
      await hp.close()
    }
  })
  await check('工具列主題按鈕與 d 鍵：自動 → 淺色 → 深色，圖表跟著重繪', async () => {
    const theme = () => sw.evaluate(async () => (await Markloupe.loadSettings()).theme)
    const before = await theme()
    await sw.evaluate(() => Markloupe.saveSettings({ theme: 'auto' }))
    await mp.waitForFunction(() => document.querySelector('.ml-tool-theme').textContent.includes('自動'))
    await mp.click('.ml-tool-theme')
    assert.deepEqual(
      await mp.$$eval('.ml-menu [role="menuitemradio"]', els => els.map(e => [e.textContent, e.getAttribute('aria-checked')])),
      [['自動', 'true'], ['淺色', 'false'], ['深色', 'false']],
    )
    await mp.click('.ml-menu-item:has-text("淺色")')
    await mp.waitForFunction(() => document.querySelector('.ml-tool-theme').textContent.includes('淺色'))
    // 畫面立即套用，設定由 background 接著寫入
    await until(async () => (await theme()) === 'light')
    assert.equal(await mp.evaluate(() => document.documentElement.dataset.mlTheme), 'light')
    await mp.keyboard.press('d')
    await mp.waitForFunction(() => document.querySelector('.ml-tool-theme').textContent.includes('深色'))
    await until(async () => (await theme()) === 'dark')
    await mp.waitForFunction(() => document.querySelector('.ml-mermaid').dataset.mlMermaidTheme === 'dark')
    await sw.evaluate(t => Markloupe.saveSettings({ theme: t }), before)
  })
  await check('連按 d 與 =：每一次都切換一級，畫面不會被前一次寫入的通知蓋回去', async () => {
    const before = await sw.evaluate(() => Markloupe.loadSettings())
    try {
      await sw.evaluate(() => Markloupe.saveSettings({ theme: 'auto', fontSize: 16 }))
      await mp.waitForFunction(
        () => document.querySelector('.ml-tool-theme').textContent.includes('自動') && document.documentElement.style.getPropertyValue('--ml-font-size') === '16px',
      )
      // 同一個工作內連按：每次寫入的通知一定晚於下一次按鍵
      await mp.evaluate(() => {
        window.mlSeen = []
        const root = document.documentElement
        const record = () => window.mlSeen.push(`${root.dataset.mlTheme}｜${root.style.getPropertyValue('--ml-font-size')}`)
        new MutationObserver(record).observe(root, { attributes: true, attributeFilter: ['style', 'data-ml-theme'] })
        for (const key of ['d', 'd', '=', '=']) document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
      })
      const font = await sw.evaluate(() => Markloupe.stepFontSize(Markloupe.stepFontSize(16, 1), 1))
      await until(async () => {
        const s = await sw.evaluate(() => Markloupe.loadSettings())
        return s.theme === 'dark' && s.fontSize === font
      })
      // 通知依寫入順序送達：背景程式再寫一個哨兵值，頁面套用它時，前面的通知都已處理
      await sw.evaluate(() => Markloupe.saveSettings({ lineHeight: 1.71 }))
      await pageUntil(mp, () => document.documentElement.style.getPropertyValue('--ml-line-height') === '1.71', 3000)
      // 四次按鍵在同一個工作內，觀察者只看到最後的畫面；之後的通知不能讓它變動
      const seen = (await mp.evaluate(() => window.mlSeen)).filter((v, i, all) => v !== all[i - 1])
      assert.deepEqual(seen, [`dark｜${font}px`])
    } finally {
      await sw.evaluate(s => Markloupe.saveSettings({ theme: s.theme, fontSize: s.fontSize, lineHeight: s.lineHeight }), before)
    }
  })
  await check('Mermaid：自動更新時沿用已繪製的圖，不閃爍', async () => {
    writeFileSync(localMermaid, readFileSync(mermaidFixture, 'utf8') + '\n自動更新後的段落\n')
    const pending = await mp.waitForFunction(
      () => document.body.innerText.includes('自動更新後的段落') && document.querySelectorAll('.ml-mermaid-pending').length + 1,
      null,
      { timeout: 4000, polling: 'raf' },
    )
    assert.equal(await pending.jsonValue(), 1)
  })
  await check('Mermaid：自動更新時保留全螢幕，Esc 可離開', async () => {
    await mp.bringToFront()
    const second = mp.locator('.ml-mermaid').nth(1)
    await second.hover()
    await second.locator('.ml-mermaid-full-btn').click()
    writeFileSync(localMermaid, `${readFileSync(mermaidFixture, 'utf8')}\n全螢幕時寫入的段落\n`)
    await pageUntil(mp, () => document.body.innerText.includes('全螢幕時寫入的段落'), 4000)
    const st = await mp.evaluate(() => {
      const full = document.querySelector('.ml-mermaid-full')
      return {
        index: [...document.querySelectorAll('.ml-mermaid')].indexOf(full),
        focused: !!full?.contains(document.activeElement),
        noscroll: document.documentElement.classList.contains('ml-noscroll'),
      }
    })
    assert.deepEqual(st, { index: 1, focused: true, noscroll: true })
    await mp.keyboard.press('Escape')
    assert.equal(await mp.locator('.ml-mermaid-full').count(), 0)
  })
  await mp.close()
  await check('Mermaid：http(s) 頁面也繪製（含嚴格 CSP 的網站）', async () => {
    for (const path of ['docs/mermaid.md', 'strict/docs/mermaid.md']) {
      // 不用 openDoc：它的 addStyleTag 在 sandbox CSP 的頁面上等不到載入事件，會一直卡住
      const hp = await ctx.newPage()
      hp.on('pageerror', e => errors.push(e.message))
      try {
        await hp.goto(`http://127.0.0.1:${port}/${path}`)
        // waitForFunction 的輪詢在 sandbox CSP 的頁面上不會執行，第一次檢查不成立就只能等到逾時；改用 evaluate 自己輪詢
        await (async () => {
          const done = () => hp.evaluate(() => document.querySelectorAll('.ml-mermaid-view svg').length === 2 && document.querySelectorAll('.ml-mermaid-error').length === 1)
          for (const end = Date.now() + 15000; !(await done()); await hp.waitForTimeout(200)) {
            if (Date.now() > end) throw new Error('Timeout 15000ms exceeded.')
          }
        })().catch(async e => {
          const state = await hp.evaluate(() => ({
            svg: document.querySelectorAll('.ml-mermaid-view svg').length,
            errors: [...document.querySelectorAll('.ml-mermaid-error')].map(el => el.textContent.slice(0, 120)),
            mermaid: document.documentElement.dataset.mlMermaid,
          }))
          throw new Error(`${path}：${e.message.split('\n')[0]} ${JSON.stringify(state)}`)
        })
        // 圖表內的 <style> 生效：節點填色取自主題變數，不是瀏覽器預設的黑色
        const fill = await hp.evaluate(() => getComputedStyle(document.querySelector('.ml-mermaid-view svg .node rect, .ml-mermaid-view svg .node polygon')).fill)
        assert.notEqual(fill, 'rgb(0, 0, 0)', `${path}：圖表樣式沒有套用`)
      } finally {
        await hp.close()
      }
    }
  })
  await check('Mermaid：關閉設定後不繪製', async () => {
    await sw.evaluate(() => Markloupe.saveSettings({ mermaid: false }))
    try {
      const op = await openDoc(pathToFileURL(localMermaid).href)
      await op.waitForTimeout(500)
      assert.equal(await op.locator('.ml-mermaid').count(), 0)
      assert.equal(await op.locator('code.language-mermaid').count(), 3, '保留程式碼')
      await op.close()
    } finally {
      await sw.evaluate(() => Markloupe.saveSettings({ mermaid: true }))
    }
  })

  /* ---------- 數學公式 ---------- */
  await check('數學公式：沒有公式的文件不載入 KaTeX', async () => {
    assert.equal(await page.evaluate(() => document.documentElement.dataset.mlMath), undefined)
  })
  const mathFile = join(work, 'math.md')
  copyFileSync(join(root, 'test/fixtures/math.md'), mathFile)
  const mt = await openDoc(pathToFileURL(mathFile).href)
  await mt.bringToFront()
  await check('數學公式：行內、獨立、```math、表格內都繪製；金額、跳脫、程式碼不轉換', async () => {
    await mt.waitForFunction(() => document.querySelectorAll('.markdown-body :is(.katex, .katex-error)').length === 7, null, { timeout: 15000 })
    const r = await mt.evaluate(() => ({
      inline: document.querySelectorAll('.math-inline > :is(.katex, .katex-error)').length,
      display: document.querySelectorAll('.math-display .katex-display').length,
      error: document.querySelectorAll('.katex-error').length,
      table: document.querySelectorAll('td .katex').length,
      text: document.querySelector('.markdown-body').innerText,
      code: document.querySelector('.markdown-body p code').textContent,
      font: document.fonts.check('16px KaTeX_Main'),
    }))
    assert.equal(r.display, 2)
    assert.equal(r.inline, 5) // E=mc²、√2、表格、錯誤的那一個、x₁
    assert.equal(r.error, 1)
    assert.equal(r.table, 1)
    assert.ok(r.text.includes('價格 $5 與 $10 不是公式，跳脫的 $HOME 也不是'), r.text)
    assert.equal(r.code, '$x$')
    await mt.waitForFunction(() => document.fonts.check('16px KaTeX_Main') && [...document.fonts].some(f => f.family === 'KaTeX_Main' && f.status === 'loaded'), null, { timeout: 5000 })
  })
  await check('數學公式：按一下複製 LaTeX 原文，選取文字時不複製', async () => {
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'])
    const copied = async sel => {
      await mt.evaluate(() => document.querySelector('.ml-toast')?.classList.remove('show'))
      // 頁首的工具列會蓋住捲到頂端的公式
      await mt.locator(sel).evaluate(el => el.scrollIntoView({ block: 'center' }))
      await mt.click(sel)
      await mt.waitForSelector('.ml-toast.show')
      return mt.evaluate(() => navigator.clipboard.readText())
    }
    // 點公式看得到的部分；外框的中心點可能落在隱藏的 MathML 上
    assert.equal(await copied('.math-inline >> nth=0 >> .katex-html'), 'E = mc^2')
    assert.equal(await copied('.math-display >> nth=0 >> .katex-html'), '\\int_0^1 x^2\\,dx = \\frac{1}{3}')
    assert.equal(await mt.getAttribute('.math-inline >> nth=0', 'title'), '按一下複製 LaTeX')
    // 有選取文字時是在選字，不是要複製公式
    await mt.evaluate(() => navigator.clipboard.writeText('原本的內容'))
    await mt.evaluate(() => getSelection().selectAllChildren(document.querySelector('.math-inline')))
    await mt.locator('.math-inline >> nth=0').evaluate(el => el.scrollIntoView({ block: 'center' }))
    await mt.click('.math-inline >> nth=0 >> .katex-html', { modifiers: ['Shift'] })
    assert.equal(await mt.evaluate(() => navigator.clipboard.readText()), '原本的內容')
    await mt.evaluate(() => getSelection().removeAllRanges())
  })
  await check('數學公式：自動更新時同步重繪，不閃爍', async () => {
    writeFileSync(mathFile, readFileSync(join(root, 'test/fixtures/math.md'), 'utf8') + '\n新增 $y^2$\n')
    const res = await mt.waitForFunction(
      () => document.body.innerText.includes('新增') && document.querySelectorAll('.math-inline:not(:has(.katex, .katex-error))').length + 1,
      null,
      { timeout: 4000, polling: 'raf' },
    )
    assert.equal(await res.jsonValue(), 1)
  })
  await mt.screenshot({ path: join(shotDir, 'ml-math.png'), fullPage: true })
  await check('匯出 HTML：數學公式的字型內嵌，離線開啟也能顯示', async () => {
    await mt.bringToFront()
    const { file, html } = await exportFrom(mt)
    assert.ok(html.includes('data:font/woff2;base64,'))
    assert.ok(!/url\(fonts\//.test(html), '不應留下相對路徑的字型')
    assert.ok(!/class="[^"]*ml-math-copy|title="點一下複製/.test(html), '匯出檔沒有點公式複製的功能，不留提示')
    const xp = await ctx.newPage()
    await xp.goto(pathToFileURL(file).href)
    await xp.waitForFunction(() => [...document.fonts].some(f => f.family === 'KaTeX_Main' && f.status === 'loaded'), null, { timeout: 5000 })
    assert.equal(await xp.locator('.katex-display').count(), 2)
    await xp.close()
  })
  await mt.close()
  await check('數學公式：關閉設定後不載入 KaTeX，保留 $ 原文', async () => {
    await sw.evaluate(() => Markloupe.saveSettings({ math: false }))
    try {
      const op = await openDoc(pathToFileURL(mathFile).href)
      await op.waitForTimeout(500)
      assert.equal(await op.locator('.katex').count(), 0)
      assert.equal(await op.evaluate(() => document.documentElement.dataset.mlMath), undefined)
      assert.ok((await op.textContent('.markdown-body')).includes('行內公式 $E = mc^2$'))
      await op.close()
    } finally {
      await sw.evaluate(() => Markloupe.saveSettings({ math: true }))
    }
  })
  await check('數學公式：http(s) 頁面也繪製，字型載入成功（含嚴格 CSP 的網站）', async () => {
    for (const path of ['docs/math.md', 'strict/docs/math.md']) {
      // 不用 openDoc：它的 addStyleTag 在 sandbox CSP 的頁面上等不到載入事件，會一直卡住
      const hp = await ctx.newPage()
      hp.on('pageerror', e => errors.push(e.message))
      await hp.goto(`http://127.0.0.1:${port}/${path}`)
      await hp.waitForSelector('#ml-root .markdown-body h1', { timeout: 5000 })
      try {
        const state = () =>
          hp.evaluate(() => ({
            display: document.querySelectorAll('.katex-display').length,
            math: document.documentElement.dataset.mlMath,
            fonts: [...document.fonts].filter(f => f.family.startsWith('KaTeX_Main')).map(f => f.status),
          }))
        try {
          await pageUntil(hp, () => document.querySelectorAll('.katex-display').length === 2, 10000)
          // 主動載入字型並等完成；載入失敗（被擋）時回傳空陣列
          const loaded = await hp.evaluate(() => document.fonts.load('16px KaTeX_Main').then(f => f.length))
          assert.ok(loaded > 0, 'KaTeX_Main 字型載入失敗')
        } catch (e) {
          throw new Error(`${path}：${e.message.split('\n')[0]} ${JSON.stringify(await state())}`)
        }
      } finally {
        await hp.close()
      }
    }
  })
})
