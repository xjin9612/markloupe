// 安全性：攻擊樣本（test/fixtures/security.md）、網站無法探測
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { act, check, ctx, exportFrom, extId, openDoc, port, root, run, skip, work } from './harness.mjs'

await run(async () => {
  await check('網站無法以固定的擴充功能網址探測 Markloupe 的資源', async () => {
    const pp = await ctx.newPage()
    try {
      await pp.goto(`http://127.0.0.1:${port}/probe`)
      const results = await pp.evaluate(async id => {
        // 不開放的資源有時不回應而非拒絕：逾時也算讀不到
        const probe = async path =>
          fetch(`chrome-extension://${id}/${path}`, { signal: AbortSignal.timeout(3000) }).then(r => `可讀取 ${r.status}`, () => '無法讀取')
        return [await probe('vendor/katex/katex.min.css'), await probe('vendor/mermaid/mermaid.mjs')]
      }, extId)
      assert.deepEqual(results, ['無法讀取', '無法讀取'])
    } finally {
      await pp.close()
    }
  })

  /* ---------- 安全性：攻擊樣本（test/fixtures/security.md） ---------- */
  // 攻擊成功會在 body 留下 data-xss 或跳出對話框。頁面上的 document 方法可能被樣本覆蓋（DOM clobbering），
  // 所以檢查一律透過 Document.prototype 呼叫
  const sp = await openDoc(pathToFileURL(join(root, 'test/fixtures/security.md')).href)
  const dialogs = []
  sp.on('dialog', d => {
    dialogs.push(d.message())
    d.dismiss().catch(() => {})
  })
  await sp.bringToFront()
  const inSec = fn => sp.evaluate(fn)
  // 等圖表與公式都畫完再檢查；放在 check 裡，逾時會記為失敗而不是中斷整個測試
  await check('安全性：攻擊樣本載入完成（9 張圖表、公式都已繪製）', async () => {
    await sp.waitForFunction(
      () => Document.prototype.querySelectorAll.call(document, '.ml-mermaid-view svg, .ml-mermaid-error').length === 9,
      null,
      { timeout: 20000 },
    )
    await sp.waitForFunction(() => document.documentElement.dataset.mlMath === 'loaded')
    await sp.waitForTimeout(200)
  })
  await check('安全性：Mermaid 圖表不含 foreignObject 與任何 HTML 元素', async () => {
    const html = await inSec(() =>
      Array.from(Document.prototype.querySelectorAll.call(document, '.ml-mermaid-view svg *'))
        .filter(el => el.namespaceURI !== 'http://www.w3.org/2000/svg' || el.localName === 'foreignObject')
        .map(el => el.localName),
    )
    assert.deepEqual(html, [])
  })
  await check('安全性：攻擊碼在載入與點擊後都沒有執行', async () => {
    const targets = sp.locator('.markdown-body a, .markdown-body summary, .markdown-body p, .ml-mermaid-view .node, .ml-mermaid-view .edgeLabel')
    // 正常的 http／mailto 連結與同主機的 file:// 樣本會離開頁面，攔下它的預設跳轉；其他網址（若有漏網的危險連結）照常放行，才測得出來
    await sp.evaluate(() =>
      document.addEventListener(
        'click',
        e => {
          const a = e.target.closest?.('a[href]')
          if (a && /^(https?:|mailto:|file:\/\/\/markloupe-not-exist\/)/i.test(a.getAttribute('href'))) e.preventDefault()
        },
        true,
      ),
    )
    const n = await targets.count()
    const viewer = sp.locator('.ml-viewer.open')
    for (let i = 0; i < n; i++) {
      await targets.nth(i).click({ force: true, timeout: 300 }).catch(() => {})
      if (!sp.url().split('#')[0].endsWith('security.md')) throw new Error(`點擊第 ${i} 個元素後離開了頁面：${sp.url()}`)
      // 點到圖片會打開檢視器，蓋住後面要點的元素
      if (await viewer.count()) await sp.keyboard.press('Escape')
    }
    await sp.waitForTimeout(500)
    assert.equal(await inSec(() => document.body.dataset.xss), undefined)
    assert.deepEqual(dialogs, [])
  })
  await check('安全性：危險標籤、事件屬性與危險網址全部移除（含 Mermaid 輸出）', async () => {
    const bad = await inSec(() => {
      const out = []
      const all = Document.prototype.querySelectorAll.call(document, '.markdown-body *')
      for (const el of all) {
        const inDiagram = !!el.closest('.ml-mermaid-view')
        // KaTeX 輸出（含 MathML 與錯誤提示的紅字樣式）另外檢查
        const inMath = !!el.closest('.katex, .katex-error')
        const tag = el.tagName.toUpperCase()
        // 標題旁與區塊上方的按鈕（文件中的 HTML 不能使用 ml- 開頭的 class，無法冒用）
        const inUi = !!el.closest('.ml-heading-tools, .ml-tray')
        if (!inDiagram && !inUi && !(inMath && tag === 'MATH') && /^(SCRIPT|IFRAME|OBJECT|EMBED|FORM|INPUT|TEXTAREA|META|BASE|LINK|STYLE|SVG|MATH|TEMPLATE|NOSCRIPT|FRAME|FRAMESET)$/.test(tag)) out.push(tag)
        if (!inDiagram && !inUi && tag === 'BUTTON' && !/\bml-/.test(el.className)) out.push('BUTTON')
        if (inDiagram && /^(SCRIPT|IFRAME|OBJECT|EMBED)$/.test(tag)) out.push(`mermaid ${tag}`)
        if (inMath && /^(A|IMG|SCRIPT)$/.test(tag)) out.push(`katex ${tag}`)
        if (inMath && /\bml-/.test(el.getAttribute('class') || '')) out.push(`katex class ${el.getAttribute('class')}`)
        if (inMath && /position\s*:\s*fixed/i.test(el.getAttribute('style') || '')) out.push('katex fixed')
        for (const at of el.attributes) {
          const v = at.value.replace(/[\s\u0000-\u001f]/g, '').toLowerCase()
          if (at.name.toLowerCase().startsWith('on')) out.push(`${tag} ${at.name}`)
          if (/(^|:)href$|^(src|poster|action|data|srcdoc|formaction)$/i.test(at.name) && /^(javascript|vbscript|data:(?!image\/(png|gif|jpe?g|webp)))/.test(v)) out.push(`${tag} ${at.name}=${v.slice(0, 30)}`)
          if (!inDiagram && !inMath && at.name === 'style' && !/^text-align:/.test(at.value)) out.push(`${tag} style`)
        }
      }
      return out
    })
    assert.deepEqual(bad, [], bad.join(' | '))
  })
  await check('安全性：文件不能借用 Markloupe 介面的 class／id 偽造畫面', async () => {
    const r = await inSec(() => {
      const qa = s => Document.prototype.querySelectorAll.call(document, s)
      return {
        fakes: qa('.markdown-body :is(.ml-viewer, .ml-toast, .ml-toolbar)').length,
        roots: qa('[id="ml-root"]').length,
        forgedTask: qa('.markdown-body [class*="ml-task-0000000000000000"]').length,
      }
    })
    assert.deepEqual(r, { fakes: 0, roots: 1, forgedTask: 0 })
    // 工具列沒有被遮住，可以正常點擊
    await act(sp, 'foldAll')
    assert.ok((await inSec(() => Document.prototype.querySelectorAll.call(document, '.ml-folded').length)) > 0)
    await act(sp, 'unfoldAll')
  })
  await check('安全性：指向其他主機的 file:// 網址移除，同主機的保留', async () => {
    const src = id => sp.evaluate(i => Document.prototype.getElementById.call(document, i)?.getAttribute('src'), id)
    assert.equal(await src('unc-host'), null)
    assert.equal(await src('unc-slashes'), null)
    assert.equal(await src('same-host-file'), 'file:///markloupe-not-exist/x.png')
    // Markdown 語法的連結與圖片同樣只保留同主機的
    const md = await inSec(() => {
      const qa = s => Array.from(Document.prototype.querySelectorAll.call(document, s))
      const href = text => qa('.markdown-body a').find(a => a.textContent === text)?.getAttribute('href') ?? null
      const img = alt => qa('.markdown-body img').find(i => i.alt === alt)?.getAttribute('src') ?? null
      return [href('md-same-host'), href('md-unc-host'), href('md-unc-slashes'), img('md-same-host-img'), img('md-unc-img')]
    })
    assert.deepEqual(md, ['file:///markloupe-not-exist/a.md', null, null, 'file:///markloupe-not-exist/x.png', null])
  })
  await check('匯出 HTML：原文有不合法的網址時仍能匯出，該網址維持原樣', async () => {
    const { html } = await exportFrom(sp)
    assert.ok(html.includes('src="http://a\u0001b/x.png"'), '不合法的網址維持原樣')
    assert.ok(html.includes('本段應正常顯示'), '匯出完整內容')
  })
  await check('安全性：name 屬性無法覆蓋 document 的方法（DOM clobbering）', async () => {
    const r = await inSec(() => [typeof document.getElementById, typeof document.querySelector, typeof document.createElement, String(document.documentElement)])
    assert.deepEqual(r, ['function', 'function', 'function', '[object HTMLHtmlElement]'])
    assert.equal(await sp.locator('.markdown-body a[name="old-style-anchor"]').count(), 1, '<a name> 舊式錨點應保留')
  })
  await check('安全性：安全的內容照常顯示', async () => {
    assert.equal(await sp.locator('#safe-png[src^="data:image/png"]').count(), 1)
    assert.equal(await sp.locator('.ml-mermaid-view svg').count(), 9)
    assert.ok((await sp.textContent('.markdown-body')).includes('本段應正常顯示'))
    const toc = await sp.locator('.ml-toc-list a').allTextContents()
    assert.ok(toc.includes('第三層') && toc.includes('第四層'), toc.join('|'))
    assert.equal(await sp.locator('.ml-toc :is(img, script, a[href^="javascript"])').count(), 0)
  })
  await check('自動連結比照 GitHub：README.md、裸網域不連結', async () => {
    const p = sp.locator('.markdown-body p', { hasText: '自動連結：' })
    const hrefs = await p.locator('a').evaluateAll(as => as.map(a => a.getAttribute('href')))
    assert.deepEqual(hrefs, ['http://www.example.com', 'https://example.com/a', 'mailto:a@example.com'])
  })
  await check('自動連結的結尾：中文標點不算在內，帶帳號密碼的網址不截斷', async () => {
    const p = sp.locator('.markdown-body p', { hasText: '網址的結尾：' })
    const hrefs = await p.locator('a').evaluateAll(as => as.map(a => a.getAttribute('href')))
    assert.deepEqual(hrefs, ['https://example.com/b', 'https://user:pw@example.com/c'])
  })
  await sp.close()
  if (process.platform === 'win32') skip('安全性：檔名中的 HTML 不會被執行', 'Windows 檔名不能含 < >，CI 在 Linux 上檢查')
  else await check('安全性：檔名中的 HTML 不會被執行', async () => {
    const evilName = '<img src=x onerror=document.body.dataset.xss=1>.md'
    writeFileSync(join(work, evilName), '沒有標題的文件，頁面標題取自檔名。\n')
    const fp = await ctx.newPage()
    await fp.goto(pathToFileURL(join(work, evilName)).href)
    await fp.waitForSelector('#ml-root .markdown-body p')
    await fp.waitForTimeout(300)
    assert.equal(await fp.title(), evilName)
    assert.equal(await fp.evaluate(() => document.body.dataset.xss), undefined)
    await fp.close()
  })
})
