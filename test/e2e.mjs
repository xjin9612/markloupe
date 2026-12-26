// 端對端測試：以 Chromium 載入未封裝擴充功能，開啟 file:// 與 http:// 的 Markdown 檢查行為
// 用法：node test/e2e.mjs（需要 playwright；截圖輸出到 SHOT_DIR，預設為系統暫存目錄）
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { readFileSync, mkdtempSync, writeFileSync, copyFileSync, mkdirSync, readdirSync, cpSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { deflateRawSync, inflateRawSync, inflateSync } from 'node:zlib'
import assert from 'node:assert/strict'
import { localRoot } from '../scripts/local-root.mjs'

// 以 require 解析，方便使用全域安裝的 playwright
const { chromium } = createRequire(import.meta.url)('playwright')

const root = localRoot(join(dirname(fileURLToPath(import.meta.url)), '..'))
const fixture = join(root, 'test/fixtures/sample.md')
const shotDir = process.env.SHOT_DIR || tmpdir()

// 本機檔案複製到暫存目錄，測試自動更新時才不會改到 fixture
const work = mkdtempSync(join(tmpdir(), 'ml-e2e-'))
const localMd = join(work, 'sample.md')
copyFileSync(fixture, localMd)
const localUrl = pathToFileURL(localMd).href

const mermaidFixture = join(root, 'test/fixtures/mermaid.md')
const localMermaid = join(work, 'mermaid.md')
copyFileSync(mermaidFixture, localMermaid)

// 匯出內嵌圖片用：1×1 的 PNG，與放在本機的圖片資料夾
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const imgDir = join(work, 'export', 'img')
mkdirSync(imgDir, { recursive: true })
writeFileSync(join(imgDir, 'pic.png'), PNG)
writeFileSync(join(imgDir, 'fake.png'), '這不是圖片')

// Chrome 拒絕連到部分 port（ERR_UNSAFE_PORT，最大的是 10080），系統隨機配的可能落在其中：自行挑選較大的
async function listen(server) {
  let failed
  for (let i = 0; i < 20; i++) {
    server.listen(20000 + Math.floor(Math.random() * 40000))
    failed = await new Promise(done => server.once('listening', () => done(null)).once('error', done))
    server.removeAllListeners('listening').removeAllListeners('error')
    if (!failed) return server.address().port
  }
  throw failed
}

const server = createServer((req, res) => {
  // /img/big.png 不送 Content-Length，本文超過單張上限
  if (req.url === '/img/big.png') {
    res.writeHead(200, { 'content-type': 'image/png' })
    res.write(PNG)
    for (let i = 0; i < 11; i++) res.write(Buffer.alloc(1024 * 1024))
    return res.end()
  }
  // 導向另一個來源（另一個 port）的本機服務
  if (req.url === '/img/to-other-origin.png') {
    res.writeHead(302, { location: `http://127.0.0.1:${otherPort}/x.png` })
    return res.end()
  }
  if (req.url === '/img/pic.svg') {
    res.writeHead(200, { 'content-type': 'image/svg+xml' })
    return res.end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 30"><circle cx="15" cy="15" r="15"/></svg>')
  }
  // /img/cors.png 允許任何網站跨站讀取，/img/nocors.png 不允許
  if (req.url.startsWith('/img/')) {
    res.writeHead(200, { 'content-type': 'image/png', ...(req.url === '/img/cors.png' && { 'access-control-allow-origin': '*' }) })
    return res.end(PNG)
  }
  // 3 秒後才送出的圖片
  // 一直不送完的圖片
  if (req.url === '/never.png') return void res.writeHead(200, { 'content-type': 'image/png' })
  if (req.url === '/slow.png') {
    res.writeHead(200, { 'content-type': 'image/png' })
    return void setTimeout(() => res.end(PNG), 3000)
  }
  // 網址以 .md 結尾的一般網頁：不接管
  if (req.url === '/docs/webpage.md') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    return res.end('<!doctype html><title>一般網頁</title><body></body>')
  }
  // 網路上的文件引用本機圖片：匯出時不能內嵌
  if (req.url === '/docs/local-image.md') {
    res.writeHead(200, { 'content-type': 'text/markdown; charset=utf-8' })
    return res.end(`# 網路文件\n\n![本機](${pathToFileURL(join(imgDir, 'pic.png')).href})\n\n![網路](/img/cors.png)\n`)
  }
  const headers = { 'content-type': 'text/markdown; charset=utf-8' }
  // /strict/…：仿 raw.githubusercontent.com 的 CSP（不允許任何外部資源，且頁面在沙箱中）
  if (req.url.startsWith('/strict/')) headers['content-security-policy'] = "default-src 'none'; style-src 'unsafe-inline'; sandbox"
  res.writeHead(200, headers)
  const name = ['mermaid', 'math'].find(n => req.url.includes(n))
  res.end(readFileSync(name ? join(root, `test/fixtures/${name}.md`) : fixture))
})
const port = await listen(server)
const otherServer = createServer((_req, res) => {
  res.writeHead(200, { 'content-type': 'image/png' })
  res.end(PNG)
})
const otherPort = await listen(otherServer)

// 網站權限是選用權限，測試無法按下 Chrome 的權限對話框：載入一份改成安裝時就授予的副本，其餘檔案與 repo 相同
const extDir = mkdtempSync(join(tmpdir(), 'ml-ext-'))
for (const d of ['src', 'vendor', '_locales', 'icons']) cpSync(join(root, d), join(extDir, d), { recursive: true })
const realManifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'))
writeFileSync(
  join(extDir, 'manifest.json'),
  JSON.stringify({ ...realManifest, host_permissions: realManifest.optional_host_permissions, optional_host_permissions: undefined }),
)

/**
 * macOS 的 Chromium 不理會 --lang，介面語言取自 AppleLanguages 偏好設定。
 * 只寫測試用 Chromium 的偏好設定網域，不動系統設定；設定在下一次啟動瀏覽器時生效。lang 為 null 時刪除
 */
function setMacLanguage(lang) {
  if (process.platform !== 'darwin') return
  const info = join(dirname(dirname(chromium.executablePath())), 'Info')
  const id = execFileSync('defaults', ['read', info, 'CFBundleIdentifier'], { encoding: 'utf8' }).trim()
  if (lang) execFileSync('defaults', ['write', id, 'AppleLanguages', '-array', lang])
  else {
    try {
      execFileSync('defaults', ['delete', id, 'AppleLanguages'], { stdio: 'ignore' })
    } catch {
      // 沒有這個設定時 defaults delete 的結束碼不是 0
    }
  }
}
setMacLanguage('zh-TW')

const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'ml-prof-')), {
  headless: true,
  channel: 'chromium', // 新版 headless 才支援擴充功能
  args: [
    `--disable-extensions-except=${extDir}`,
    `--load-extension=${extDir}`,
    '--disable-extensions-file-access-check', // 等同使用者開啟「允許存取檔案網址」
    '--lang=zh-TW', // 介面語言；以下檢查以繁體中文文字為準，英文另有一組檢查
    // 127.0.0.1 算安全環境；以這個名稱連到測試伺服器，才是一般網站那種不安全的 http 頁面
    '--host-resolver-rules=MAP insecure.test 127.0.0.1',
  ],
  viewport: { width: 1700, height: 950 },
})

const results = []
/** 這個環境做不到的檢查：列出原因，不算通過也不算失敗 */
function skip(name, reason) {
  results.push(`－ ${name}（略過：${reason}）`)
}

async function check(name, fn) {
  try {
    await fn()
    results.push(`✔ ${name}`)
  } catch (e) {
    results.push(`✘ ${name}\n    ${e.message.split('\n').slice(0, 8).join('\n    ')}`)
  }
}

const errors = []
async function openDoc(url = localUrl, timeout = 5000) {
  const page = await ctx.newPage()
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => m.type() === 'error' && errors.push(m.text()))
  await page.goto(url)
  try {
    await page.waitForSelector('#ml-root .markdown-body h1', { timeout })
  } catch (e) {
    // 沒有接管時附上頁面類型與開頭，才分得出是擴充功能沒執行還是瀏覽器給了不同的頁面
    const state = await page.evaluate(() => `${document.contentType} ${document.documentElement.outerHTML.slice(0, 200)}`).catch(() => '')
    throw new Error(`${e.message}\n${url}\n${state}`)
  }
  // 關閉轉場動畫：檢查結果不必等動畫跑完，也不受背景分頁不跑動畫影響
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; }' })
  return page
}
/**
 * 等到條件成立（從 Node 端輪詢）：用在背景程式的設定值、背景分頁與 sandbox CSP 的頁面。
 * 後兩者不用 waitForFunction／waitForSelector：sandbox CSP 的頁面不執行輪詢；背景分頁在 macOS 的 CI 上曾等到逾時
 */
async function until(fn, ms = 3000) {
  const end = Date.now() + ms
  for (;;) {
    if (await fn()) return
    if (Date.now() > end) throw new Error(`逾時：${fn}`)
    await new Promise(r => setTimeout(r, 50))
  }
}
/** 等頁面上的條件成立；用於長駐、可能在背景的分頁。頁面重新整理途中 evaluate 失敗，視為尚未成立 */
async function pageUntil(p, fn, ms = 30000) {
  await until(() => p.evaluate(fn).catch(() => false), ms).catch(() => {
    throw new Error(`逾時 ${ms}ms：${fn}`)
  })
}
/** 在這一頁的 content script 環境執行運算式：content script 讀到的 document.hidden 只有在那裡改得到 */
async function inContentScript(pg, expression) {
  const cdp = await ctx.newCDPSession(pg)
  try {
    const worlds = []
    cdp.on('Runtime.executionContextCreated', e => worlds.push(e.context))
    await cdp.send('Runtime.enable')
    const world = worlds.find(w => w.origin.startsWith('chrome-extension://'))
    assert.ok(world, '找不到 content script 的執行環境')
    const res = await cdp.send('Runtime.evaluate', { contextId: world.id, expression, returnByValue: true })
    assert.ok(!res.exceptionDetails, res.exceptionDetails?.exception?.description)
    return res.result.value
  } finally {
    await cdp.detach()
  }
}
const visible = (page, sel) => page.locator(sel).first().isVisible()

try {
  const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker'))
  // macOS 的 CI 上，第一份文件常超過 5 秒才渲染完成
  const page = await openDoc(localUrl, 30000)

  /* ---------- 首次安裝引導頁 ---------- */
  await check('首次安裝自動開啟引導頁，並顯示檔案存取狀態', async () => {
    const isWelcome = p => p.url().endsWith('/src/welcome/welcome.html')
    const wp = ctx.pages().find(isWelcome) || (await ctx.waitForEvent('page', { predicate: isWelcome, timeout: 5000 }))
    await wp.waitForSelector('#file-status[data-state="ok"]')
    assert.ok((await wp.textContent('#version')).startsWith('Markloupe '))
    assert.equal(await wp.locator('#open-details').isVisible(), false, '已開啟時隱藏設定按鈕')
    assert.equal(await wp.locator('#step-file ol').isVisible(), false, '已開啟時隱藏操作步驟')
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
    await pp.goto(`chrome-extension://${sw.url().split('/')[2]}/src/popup/popup.html`)
    await pp.waitForFunction(() => document.querySelector('#web-access').checked)
    await pp.close()
    // 網站存取限制為特定網站時，只註冊到那些網站
    const sites = await sw.evaluate(() => webMatches(['file:///*.md', 'file:///*.markdown'], ['https://example.com/*', 'file:///*', '*://*.test.org/*']))
    assert.deepEqual(sites, ['https://example.com/*.md', 'https://example.com/*.markdown', '*://*.test.org/*.md', '*://*.test.org/*.markdown'])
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
    // 文件內容不保留 style；表格工具列的寬度上限由 table.js 寫入，不算
    assert.equal(await page.locator('.markdown-body [style]:not(td):not(th):not(table):not(.ml-table-bar)').count(), 0)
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
      await pick('複製為 TSV')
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

  const big5Doc = Buffer.concat([Buffer.from('# T\n\n'), Buffer.from([0xa4, 0xa4, 0x0a])]) // A4 A4 是 Big5 的「中」，不是合法的 UTF-8
  const big5Other = Buffer.concat([Buffer.from('# U\n\n'), Buffer.from([0xa4, 0x40, 0x0a])]) // 另一份 Big5 內容（A4 40 是「一」）
  const notUtf8Text = '這個檔案目前不是 UTF-8 編碼，畫面保留先前的內容'
  const emptyText = '這個檔案目前是空的，畫面保留先前的內容'
  /**
   * 這一頁內容是 text 的通知。shown：目前有幾則；appeared：出現過幾次，很快又收起的也算；
   * after(since, what)：等到通知出現，since 是檔案變成那種狀態之前的時間，通知要從那之後滿 2 秒才出現
   */
  const watchNotice = async (pg, text) => {
    const seen = await pg.evaluateHandle(text => {
      const seen = { count: 0 }
      new MutationObserver(list => {
        for (const m of list) for (const n of m.addedNodes) if (n.classList?.contains('ml-notice') && n.textContent.includes(text)) seen.count++
      }).observe(document.documentElement, { childList: true, subtree: true })
      return seen
    }, text)
    const notice = pg.locator('.ml-notice', { hasText: text })
    return {
      notice,
      shown: () => notice.count(),
      appeared: () => seen.evaluate(seen => seen.count),
      async after(since, what) {
        await until(async () => (await notice.count()) === 1, 10000)
        assert.ok(Date.now() - since >= 2000, `${what}：持續 2 秒才提示，實際 ${Date.now() - since}ms`)
      },
    }
  }
  const notUtf8Notice = pg => watchNotice(pg, notUtf8Text)
  /**
   * 以 300ms 的自動更新開啟暫存文件 name，內容是 first（預設 version(1)）。
   * bootFails：開頁時那一次讀取失敗；afterBoot：開頁時讀到 first，之後的讀取都在檔案換成 afterBoot 之後。
   * 記下背景程式每次回覆這一頁的結果：依讀取的順序推進，不靠固定的等待時間
   */
  const watchReads = async (name, fn, { first, bootFails = false, afterBoot } = {}) => {
    const file = join(work, name)
    const url = pathToFileURL(file).href
    const version = n => `# 空檔\n\n第 ${n} 版\n`
    writeFileSync(file, first ?? version(1))
    const interval = await sw.evaluate(async () => (await Markloupe.loadSettings()).refreshInterval)
    await sw.evaluate(() => Markloupe.saveSettings({ refreshInterval: 300 }))
    let pg
    try {
      if (bootFails || afterBoot) {
        await sw.evaluate(
          ([url, fails]) => {
            const real = self.fetch
            let proceed
            const changed = new Promise(done => (proceed = done))
            self.mlBootRead = false
            self.mlBootDone = () => {
              self.fetch = real
              self.mlBootDone = null
              proceed()
            }
            self.fetch = async (input, init) => {
              if (String(input) !== url) return real(input, init)
              if (self.mlBootRead) {
                await changed
              } else {
                self.mlBootRead = true
                if (fails) throw new TypeError('Failed to fetch')
              }
              return real(input, init)
            }
          },
          [url, bootFails],
        )
      }
      pg = await openDoc(url)
      if (bootFails || afterBoot) {
        assert.ok(await sw.evaluate(() => self.mlBootRead), '開頁時的讀取')
        if (afterBoot) writeFileSync(file, afterBoot)
        await sw.evaluate(() => self.mlBootDone())
      }
      await sw.evaluate(name => {
        self.mlReads = []
        self.mlHold = self.mlRelease = null
        self.mlReadSelf = HANDLERS['read-self']
        self.mlDecode = TextDecoder.prototype.decode
        self.mlDecodes = 0
        TextDecoder.prototype.decode = function (...args) {
          if (this.fatal) self.mlDecodes++
          return self.mlDecode.apply(this, args)
        }
        HANDLERS['read-self'] = async (msg, sender) => {
          const decodes = self.mlDecodes
          const res = await self.mlReadSelf(msg, sender)
          if (!sender.url.endsWith(name)) return res
          // not-utf8：解碼後才知道不是 UTF-8；not-utf8-same：與上次相同，沒有重新解碼
          const notUtf8 = self.mlDecodes > decodes ? 'not-utf8' : 'not-utf8-same'
          const kind = res.unchanged ? 'same' : res.notUtf8 ? notUtf8 : res.text == null ? 'failed' : res.text === '' ? 'empty' : 'text'
          self.mlReads.push(kind)
          if (self.mlHold === kind && !self.mlHoldSkip--) {
            self.mlHold = null
            await new Promise(done => (self.mlRelease = done))
          }
          return res
        }
      }, name)
      const reads = from => sw.evaluate(from => self.mlReads.slice(from), from)
      /**
       * 存檔後等到頁面依序讀到 kinds；kinds 為數字時是再讀幾次。data 為 null 時刪除檔案
       * @returns {Promise<number>} 存檔前已經讀了幾次
       */
      const save = async (data, kinds) => {
        const from = (await reads(0)).length
        if (data === null) rmSync(file, { maxRetries: 5, retryDelay: 50 })
        else writeFileSync(file, data)
        await until(async () => {
          const got = await reads(from)
          if (typeof kinds === 'number') return got.length >= kinds
          let i = 0
          for (const r of got) if (r === kinds[i]) i++
          return i === kinds.length
        }, 10000)
        return from
      }
      /** 存檔後，背景程式第二次讀到 kind（約 100ms 後的確認）時先不回覆頁面；回傳放行的函式 */
      const saveAndHold = async (data, kind) => {
        await sw.evaluate(kind => void ((self.mlRelease = null), (self.mlHoldSkip = 1), (self.mlHold = kind)), kind)
        writeFileSync(file, data)
        await until(() => sw.evaluate(() => !!self.mlRelease), 10000)
        return () => sw.evaluate(() => self.mlRelease())
      }
      const body = () => pg.evaluate(() => document.querySelector('.markdown-body').textContent.trim())
      const shows = n => until(async () => (await body()).includes(`第 ${n} 版`), 10000)
      await fn({ pg, file, version, reads, save, saveAndHold, body, shows })
    } finally {
      await sw.evaluate(interval => {
        self.mlRelease?.()
        self.mlBootDone?.()
        if (self.mlReadSelf) {
          HANDLERS['read-self'] = self.mlReadSelf
          TextDecoder.prototype.decode = self.mlDecode
        }
        self.mlReadSelf = null
        return Markloupe.saveSettings({ refreshInterval: interval })
      }, interval)
      await pg?.close()
    }
  }

  await check('自動更新：檔案變成空的時保留畫面，持續 2 秒才提示；讀到新的內容就更新並收起', () =>
    watchReads('empty.md', async ({ pg, file, version, reads, save, body, shows }) => {
      const empty = await watchNotice(pg, emptyText)
      await pg.evaluate(() => {
        window.mlBlank = false
        new MutationObserver(() => {
          if (!document.querySelector('.markdown-body').textContent.trim()) window.mlBlank = true
        }).observe(document.querySelector('.markdown-body'), { childList: true, subtree: true, characterData: true })
      })

      // 編輯器先清空再寫入：不提示
      await save('', ['empty', 'empty'])
      await save(version(2), ['text'])
      await shows(2)
      await pg.waitForTimeout(2300)
      assert.equal(await empty.appeared(), 0, '很快就寫入內容')

      // 持續 2 秒：提示一次
      let since = Date.now()
      await save('', ['empty'])
      await empty.after(since, '清空')
      assert.equal(await empty.notice.textContent(), `${emptyText}重新載入關閉`)
      await save('', 9)
      assert.ok((await body()).includes('第 2 版'), '空了很久仍保留畫面')
      assert.equal(await empty.appeared(), 1)

      // 換成另一種不能顯示的內容：通知跟著換，畫面不變，檔案沒有被改動
      const notUtf8 = await notUtf8Notice(pg)
      since = Date.now()
      const from = await save(big5Doc, ['not-utf8', 'not-utf8-same', 'not-utf8-same'])
      await notUtf8.after(since, '清空後存成 Big5')
      assert.equal((await reads(from)).filter(r => r === 'not-utf8').length, 1, '內容沒變的 Big5 只解碼一次')
      assert.equal(await empty.shown(), 0, '不留著上一種通知')
      assert.ok((await body()).includes('第 2 版'), '存成 Big5 後保留畫面')
      assert.deepEqual(readFileSync(file), big5Doc, '檔案沒有被改動')

      await save(version(3), ['text'])
      await shows(3)
      assert.equal((await empty.shown()) + (await notUtf8.shown()), 0, '讀到文字後收起')
      await save('A', ['text', 'same']) // 只有 1 個位元組的內容，沒變時也回覆與上次相同
      await until(async () => (await body()) === 'A', 5000)

      // 只有 BOM 的檔案解碼後是空字串：與空檔相同
      since = Date.now()
      await save(Buffer.from([0xef, 0xbb, 0xbf]), ['empty'])
      await empty.after(since, '只有 BOM')
      assert.equal(await body(), 'A')
      assert.equal(await pg.evaluate(() => window.mlBlank), false, '畫面從來沒有變成空白')
    }),
  )

  await check('自動更新：讀取還沒回來時處理過勾選，那一次讀到的內容不採用', () =>
    watchReads(
      'late-read.md',
      async ({ pg, file, version, save, saveAndHold, body }) => {
        const first = readFileSync(file)
        const release = await saveAndHold(version(2), 'text')
        await pg.locator('input.ml-task-box').click()
        await pg.locator('.ml-toast.show', { hasText: '尚未授權' }).waitFor()
        writeFileSync(file, first)
        await pg.evaluate(() => {
          window.mlLate = false
          new MutationObserver(() => (window.mlLate ||= document.querySelector('.markdown-body').textContent.includes('第 2 版'))).observe(document.querySelector('.markdown-body'), { childList: true, subtree: true })
        })
        await release()
        await save(first, 3)
        assert.equal(await pg.evaluate(() => window.mlLate), false, '沒有顯示晚到的內容')
        assert.ok((await body()).includes('第 1 版'))
      },
      { first: '# 空檔\n\n第 1 版\n\n- [ ] 任務\n' },
    ),
  )

  await check('自動更新：某一輪出錯之後照常檢查', () =>
    watchReads('refresh-error.md', async ({ pg, version, save, shows }) => {
      const before = errors.length
      // 下一次更新畫面時出錯一次
      await inContentScript(
        pg,
        `(() => {
          const app = Markloupe.app
          const real = app.update
          app.update = function (src) {
            app.update = real
            throw new Error('測試用：這一輪出錯')
          }
        })()`,
      )
      await save(version(2), ['text'])
      await until(() => errors.slice(before).some(e => e.includes('測試用：這一輪出錯')), 10000)
      errors.splice(before, Infinity, ...errors.slice(before).filter(e => !e.includes('測試用：這一輪出錯')))
      await save(version(3), ['text'])
      await shows(3)
    }),
  )

  await check('自動更新：檔案持續 2 秒不是 UTF-8 時提示畫面是先前的內容；畫面換成檔案的內容或按關閉後收起，按重新載入顯示檔案的內容', () =>
    watchReads('not-utf8-notice.md', async ({ pg, version, save, body, shows }) => {
      const n = await notUtf8Notice(pg)

      // 存檔途中短暫不是 UTF-8：不提示
      await save(big5Doc, ['not-utf8'])
      await pg.waitForTimeout(500)
      await save(version(2), ['text'])
      await shows(2)
      await pg.waitForTimeout(2300)
      assert.equal(await n.appeared(), 0, '不到 2 秒就讀到文字')

      // 持續 2 秒：提示一次，畫面維持原狀；換成另一份非 UTF-8 的內容仍是同一則
      let since = Date.now()
      await save(big5Doc, ['not-utf8'])
      await n.after(since, '存成 Big5')
      assert.equal(await n.notice.textContent(), `${notUtf8Text}重新載入關閉`)
      await save(big5Other, ['not-utf8'])
      await save(big5Other, 9)
      assert.equal(await n.shown(), 1)
      // 編輯器先清空再寫入：讀到空檔（第二次是約 100ms 後的確認）不算畫面換了內容，提示留著
      await save('', ['empty', 'empty'])
      await save(big5Doc, ['not-utf8'])
      await save(big5Doc, 9)
      assert.equal(await n.shown(), 1)
      assert.equal(await n.appeared(), 1, '同一段期間只提示一次')
      assert.ok((await body()).includes('第 2 版'), '畫面維持原狀')

      // 檔案存回畫面上的內容就收起；之後再變成非 UTF-8，重新持續 2 秒才提示
      await save(version(2), ['text'])
      await until(async () => (await n.shown()) === 0, 5000)
      since = Date.now()
      await save(big5Doc, ['not-utf8'])
      await n.after(since, '存回畫面上的內容之後')
      // 讀到新的文字：顯示新內容並收起
      await save(version(3), ['text'])
      await shows(3)
      assert.equal(await n.shown(), 0, '讀到文字後收起')

      // 按關閉：同一段期間不再提示；讀到文字之後再變成非 UTF-8 才提示
      since = Date.now()
      await save(big5Doc, ['not-utf8'])
      await n.after(since, '再次存成 Big5')
      await n.notice.getByRole('button', { name: '關閉' }).click()
      assert.equal(await n.shown(), 0)
      await save(big5Other, ['not-utf8'])
      await save(big5Other, 9)
      await save('', ['empty', 'empty'])
      await save(big5Doc, ['not-utf8'])
      await save(big5Doc, 9)
      assert.equal(await n.appeared(), 3, '按關閉之後，同一段期間不再提示')
      await save(version(4), ['text'])
      await shows(4)
      since = Date.now()
      await save(big5Doc, ['not-utf8'])
      await n.after(since, '關閉後的下一段期間')

      // 重新載入：由瀏覽器顯示檔案的內容，畫面就是檔案的內容，不再提示
      await n.notice.getByRole('button', { name: '重新載入' }).click()
      await until(() => pg.evaluate(() => document.querySelector('#ml-root .markdown-body h1')?.dataset.mlText === 'T').catch(() => false), 10000)
      const reloaded = await notUtf8Notice(pg)
      await save(big5Doc, 9)
      assert.equal(await reloaded.appeared(), 0, '重新載入之後')
    }),
  )

  await check('自動更新：開頁時就不是 UTF-8 的文件，內容變了才提示，改回原本的內容就收起；背景程式忘記上次的內容、開頁時讀不到都不誤報', async () => {
    await watchReads(
      'not-utf8-open.md',
      async ({ pg, version, save, shows }) => {
        const h1 = () => pg.evaluate(() => document.querySelector('#ml-root .markdown-body h1')?.dataset.mlText).catch(() => null)
        const n = await notUtf8Notice(pg)
        // 內容沒變。背景程式被瀏覽器終止後，不記得上次讀到的內容
        await save(big5Doc, 9)
        await sw.evaluate(() => lastRead.clear())
        await save(big5Doc, 9)
        assert.equal(await n.appeared(), 0, '內容沒變')

        let since = Date.now()
        await save(big5Other, ['not-utf8'])
        await n.after(since, '內容變了')
        assert.equal(await h1(), 'T', '畫面維持原狀')
        // 改回開頁時的內容：畫面就是檔案的內容
        await save(big5Doc, ['not-utf8'])
        await until(async () => (await n.shown()) === 0, 5000)
        await save(big5Doc, 9)
        assert.equal(await n.appeared(), 1, '改回原本的內容之後')

        // 重新載入後，以當時的內容為準
        since = Date.now()
        await save(big5Other, ['not-utf8'])
        await n.after(since, '內容再次變動')
        await n.notice.getByRole('button', { name: '重新載入' }).click()
        await until(async () => (await h1()) === 'U', 10000)
        const reloaded = await notUtf8Notice(pg)
        await save(big5Other, 9)
        assert.equal(await reloaded.appeared(), 0, '重新載入之後')

        // 存成 UTF-8 就照常更新；之後存回載入時的那份內容，畫面是 UTF-8 的那一版，一樣提示
        await save(version(2), ['text'])
        await shows(2)
        since = Date.now()
        await save(big5Other, ['not-utf8'])
        await reloaded.after(since, '存成 UTF-8 之後')
      },
      { first: big5Doc },
    )
    // 開頁之後、第一次檢查之前檔案就變了（例如開在背景分頁）：畫面是開頁時的內容
    await watchReads(
      'not-utf8-early.md',
      async ({ pg }) => {
        const n = await notUtf8Notice(pg)
        await until(async () => (await n.shown()) === 1, 10000)
        assert.equal(await pg.evaluate(() => document.querySelector('#ml-root .markdown-body h1').dataset.mlText), 'T')
      },
      { first: big5Doc, afterBoot: big5Other },
    )
    // 開頁時讀不到：第一次讀到的內容當作畫面上的內容
    const big5Task = Buffer.concat([Buffer.from('# T\n\n- [ ] '), Buffer.from([0xa4, 0xa4, 0x0a])])
    await watchReads(
      'not-utf8-unread.md',
      async ({ pg, save }) => {
        const n = await notUtf8Notice(pg)
        await save(big5Task, 9)
        assert.equal(await pg.locator('input.ml-task-box').getAttribute('data-ml-readonly'), 'taskNotUtf8')
        assert.equal(await n.appeared(), 0, '開頁時讀不到，之後內容沒變')
        const since = Date.now()
        await save(big5Other, ['not-utf8'])
        await n.after(since, '開頁時讀不到，之後內容變了')
      },
      { first: big5Task, bootFails: true },
    )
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
  await check('無障礙：按鈕都有可念的名稱，不宣告未實作方向鍵的 tree／tablist', async () => {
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
    assert.equal(await page.locator('[role="tree"], [role="treeitem"], [role="tablist"]').count(), 0)
  })
  await check('無障礙：鍵盤焦點有外框；可點擊元素至少 24×24', async () => {
    await page.locator('.ml-body').click({ position: { x: 5, y: 5 } })
    await page.keyboard.press('Tab')
    const outline = await page.evaluate(() => {
      const s = getComputedStyle(document.activeElement)
      return `${s.outlineStyle} ${s.outlineWidth}`
    })
    assert.equal(outline, 'solid 2px')
    const small = await page.$$eval('#ml-root :is(.ml-btn, .ml-tool, .ml-side-tab, .ml-files-up, .ml-fold, .ml-table-filter)', els =>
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
  await check('原始文字：快捷鍵 r 來回切換', async () => {
    await page.keyboard.press('r')
    assert.equal(await visible(page, '.ml-source-view'), true)
    await page.keyboard.press('r')
    assert.equal(await visible(page, '.ml-body'), true)
  })
  await check('按 / 開啟搜尋；輸入框內按 r 不觸發；Esc 關閉', async () => {
    await page.locator('.ml-body').click({ position: { x: 5, y: 5 } })
    await page.keyboard.press('/')
    assert.equal(await page.evaluate(() => document.activeElement.classList.contains('ml-toc-search')), true)
    // 焦點框只畫在外層容器，輸入框本身不再疊一層
    assert.equal(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle), 'none')
    assert.equal(await visible(page, '.ml-side-tabs'), false, '搜尋時分頁標籤換成搜尋框')
    try {
      await page.keyboard.type('r')
      assert.equal(await visible(page, '.ml-body'), true, '輸入框裡的 r 不應切換原始文字')
      await page.fill('.ml-toc-search', '表格')
      const shown = await page.locator('.ml-toc-list li:not([hidden])').allTextContents()
      assert.ok(shown.length > 0 && shown.every(s => s.includes('表格')), shown.join('|'))
    } finally {
      await page.keyboard.press('Escape')
    }
    assert.equal(await visible(page, '.ml-side-search'), false)
    assert.equal(await page.inputValue('.ml-toc-search'), '')
    await page.locator('.ml-body').click({ position: { x: 5, y: 5 } })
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
      const inert = () => np.$eval('.ml-toc', el => el.inert)
      assert.equal(await inert(), false)
      await np.setViewportSize({ width: 420, height: 800 })
      await np.waitForFunction(() => document.querySelector('.ml-toc').inert)
      await np.keyboard.press('Tab')
      assert.equal(await np.evaluate(() => !!document.activeElement.closest('.ml-toc')), false)
      await np.click('.ml-tool-toc')
      assert.equal(await inert(), false)
      assert.equal(await np.evaluate(() => !!document.activeElement.closest('.ml-toc')), true, '打開後焦點在側邊欄')
      for (const key of ['Tab', 'Shift+Tab']) {
        const seen = new Set()
        for (let i = 0; i < 40; i++) {
          await np.keyboard.press(key)
          seen.add(await np.evaluate(() => (document.activeElement.closest('.ml-toc') ? 'in' : document.activeElement.className)))
        }
        assert.deepEqual([...seen], ['in'], `${key} 留在側邊欄`)
      }
      await np.keyboard.press('Escape')
      assert.equal(await inert(), true)
      assert.equal(await np.evaluate(() => document.activeElement.classList.contains('ml-tool-toc')), true, '關閉後焦點回到按鈕')
      for (const mode of ['r', 'f']) {
        await np.keyboard.press('t')
        await np.keyboard.press(mode)
        assert.equal(await inert(), true, `按 ${mode} 後側邊欄收起`)
        for (const key of ['Tab', 'Shift+Tab', 'Tab']) await np.keyboard.press(key)
        assert.equal(await np.evaluate(() => document.activeElement !== document.body && !document.activeElement.closest('.ml-toc')), true, `按 ${mode} 後 Tab 移到看得見的按鈕`)
        await np.evaluate(() => document.activeElement.blur())
        await np.keyboard.press(mode)
      }
      await np.setViewportSize({ width: 1400, height: 800 })
      await np.waitForFunction(() => !document.querySelector('.ml-toc').inert)
    } finally {
      await np.close()
    }
  })

  /* ---------- 摺疊 ---------- */
  const hiddenCount = () => page.locator('.markdown-body > [hidden]').count()
  await check('全部摺疊：單一 H1 時改摺 H2，H1 不摺', async () => {
    await page.click('text=全部摺疊')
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
  await check('專注模式：f 或寬度選單（窄螢幕為字級選單）進入，隱藏工具列與側邊欄；重新整理後保留，按 f 或右上角按鈕離開', async () => {
    const fp = await openDoc()
    const visible = sel => fp.locator(sel).first().isVisible()
    try {
      await fp.bringToFront()
      await fp.keyboard.press('f')
      await fp.waitForFunction(() => document.documentElement.classList.contains('ml-focus'))
      assert.equal(await visible('.ml-toolbar'), false)
      assert.equal(await visible('.ml-toc'), false)
      assert.ok((await fp.textContent('.ml-toast')).includes('按 f 或右上角的按鈕離開'))
      // 只影響目前分頁，重新整理後保留
      await fp.reload()
      await fp.waitForFunction(() => document.documentElement.classList.contains('ml-focus'))
      await fp.keyboard.press('f')
      await fp.waitForFunction(() => !document.documentElement.classList.contains('ml-focus'))
      assert.equal(await visible('.ml-toolbar'), true)
      // 寬度選單也能進入
      await fp.click('.ml-tool-width')
      await fp.click('.ml-menu-item:has-text("專注模式")')
      await fp.waitForFunction(() => document.documentElement.classList.contains('ml-focus'))
      // 只用滑鼠：右上角的按鈕離開
      await fp.click('.ml-focus-exit')
      await fp.waitForFunction(() => !document.documentElement.classList.contains('ml-focus'))
      assert.equal(await visible('.ml-focus-exit'), false)
      // 窄螢幕藏起寬度按鈕，改從字級選單進入
      await fp.setViewportSize({ width: 700, height: 800 })
      await fp.click('.ml-tool-font')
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
      assert.equal(await badge('乙').getAttribute('title'), '已完成 1／2 項任務')
      assert.equal(await badge('丁').count(), 0)
    } finally {
      await tp.close()
    }
  })
  await check('目錄高亮：頁尾的短章節捲不到頂端，跳轉的目標與捲到底時仍標示正確', async () => {
    const demoUrl = pathToFileURL(join(root, 'docs/demo.md')).href
    const tp = await openDoc(`${demoUrl}#glossary`)
    const active = () => tp.locator('.ml-toc-list li.active > a').textContent()
    const activeIs = text => tp.waitForFunction(t => document.querySelector('.ml-toc-list li.active > a')?.textContent === t, text)
    try {
      // 網址 #glossary 開啟：捲到底，Glossary 到不了頂端
      await activeIs('Glossary')
      // 從目錄點 Contacts：同樣在頁尾，要標示 Contacts 而不是最後一個標題
      await tp.click('.ml-toc-list a:text-is("Contacts")')
      await activeIs('Contacts')
      // 網址改成 #rollback：一般的章節照樣標示
      await tp.evaluate(() => (location.hash = '#rollback'))
      await activeIs('Rollback')
      // 自己捲到底（沒有跳轉目標）：標示畫面內最後一個標題；滾輪要送到最前面的分頁
      await tp.bringToFront()
      await tp.mouse.move(800, 500)
      await tp.mouse.wheel(0, 5000)
      await activeIs('Glossary')
      // 往上捲回開頭：恢復一般規則
      await tp.mouse.wheel(0, -50000)
      await activeIs('Release Plan — v2.4')
    } catch (e) {
      throw new Error(`${e.message.split('\n')[0]}；目前標示：${await active().catch(() => '無')}`)
    } finally {
      await tp.close()
    }
  })
  await check('回到頂部按鈕：捲動後才出現，出現前保留位置，其他按鈕不位移', async () => {
    const tp = await openDoc(pathToFileURL(join(root, 'docs/demo.md')).href)
    try {
      const xs = () => tp.$$eval('.ml-toolbar .ml-tool', els => els.filter(el => !el.classList.contains('ml-tool-top')).map(el => Math.round(el.getBoundingClientRect().left)))
      // 同一份文件會還原上次的捲動位置（其他檢查可能捲過），先回到頂端
      await tp.evaluate(() => scrollTo(0, 0))
      await tp.waitForFunction(() => getComputedStyle(document.querySelector('.ml-tool-top')).visibility === 'hidden')
      const before = await xs()
      await tp.evaluate(() => scrollTo(0, 1200))
      await tp.waitForFunction(() => getComputedStyle(document.querySelector('.ml-tool-top')).visibility === 'visible')
      assert.deepEqual(await xs(), before, '其他按鈕的位置不變')
      await tp.click('.ml-tool-top')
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
    await page.click('text=全部摺疊')
    assert.ok((await hiddenCount()) > 0, '再按一次仍是摺疊狀態')
    await page.click('text=全部展開')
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

  /* ---------- 目錄與分頁獨立 ---------- */
  const page2 = await openDoc()
  await check('側邊欄的選單鈕收合；收合後工具列的選單鈕出現在同一位置', async () => {
    const side = await page.locator('.ml-side-menu').boundingBox()
    assert.equal(await visible(page, '.ml-toolbar .ml-tool-toc'), false, '側邊欄開著時工具列不顯示選單鈕')
    await page.click('.ml-side-menu')
    assert.equal(await visible(page, '.ml-toc'), false)
    const bar = await page.locator('.ml-toolbar .ml-tool-toc').boundingBox()
    assert.ok(Math.abs(bar.x - side.x) <= 2 && Math.abs(bar.y - side.y) <= 2, `${JSON.stringify(side)} vs ${JSON.stringify(bar)}`)
    const box = await page.locator('.ml-tool-toc').boundingBox()
    assert.ok(box.x < 30 && box.y < 10, JSON.stringify(box))
    await page.screenshot({ path: join(shotDir, 'ml-toc-hidden.png') })
  })
  await check('收合目錄只影響目前分頁（不寫入全域設定）', async () => {
    assert.equal(await visible(page2, '.ml-toc'), true)
    assert.equal((await sw.evaluate(() => Markloupe.loadSettings())).tocHidden, false, '全域預設值不應改變')
  })
  await check('分頁狀態重新整理後保留', async () => {
    await page.reload()
    await pageUntil(page, () => !!document.querySelector('#ml-root .markdown-body h1')?.checkVisibility())
    assert.equal(await visible(page, '.ml-toc'), false)
    await page.keyboard.press('t')
    assert.equal(await visible(page, '.ml-toc'), true)
  })
  await check('寬度切換只影響目前分頁', async () => {
    await page.click('.ml-tool-width')
    await page.click('.ml-menu-item:has-text("960 px")')
    assert.equal(await page.textContent('.ml-tool-width'), '寬度：960')
    assert.equal(await page2.textContent('.ml-tool-width'), '寬度：1200')
    assert.equal((await sw.evaluate(() => Markloupe.loadSettings())).textWidth, 1200, '全域預設值不應改變')
    await page.keyboard.press('w')
    assert.equal(await page.textContent('.ml-tool-width'), '寬度：滿版')
    await pageUntil(page, () => document.querySelector('.ml-toast.show')?.textContent === '寬度：滿版')
  })
  await check('寬度選單：列出全部選項、目前值打勾，鍵盤可操作，Esc 與點外面都會關閉', async () => {
    const btn = page.locator('.ml-tool-width')
    await btn.click()
    assert.equal(await btn.getAttribute('aria-expanded'), 'true')
    const items = await page.$$eval('.ml-menu [role="menuitemradio"]', els => els.map(e => [e.textContent, e.getAttribute('aria-checked')]))
    assert.deepEqual(items, [['滿版', 'true'], ['1600 px', 'false'], ['1200 px', 'false'], ['960 px', 'false']])
    assert.equal(await page.evaluate(() => document.activeElement.textContent), '滿版', '焦點在目前的選項')
    // 選單開著時按 w 不會觸發快捷鍵
    await page.keyboard.press('w')
    assert.equal(await page.textContent('.ml-tool-width'), '寬度：滿版')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    assert.equal(await page.textContent('.ml-tool-width'), '寬度：1200')
    assert.equal(await page.locator('.ml-menu').count(), 0)
    assert.equal(await page.evaluate(() => document.activeElement.classList.contains('ml-tool-width')), true, '焦點回到按鈕')
    assert.equal(await btn.getAttribute('aria-expanded'), 'false')
    // 鍵盤開啟、Esc 關閉
    await page.keyboard.press('Enter')
    assert.equal(await page.locator('.ml-menu').count(), 1)
    await page.keyboard.press('Escape')
    assert.equal(await page.locator('.ml-menu').count(), 0)
    // 再按一次按鈕、點外面都會關閉
    await btn.click()
    await btn.click()
    assert.equal(await page.locator('.ml-menu').count(), 0)
    await btn.click()
    await page.mouse.click(600, 500)
    assert.equal(await page.locator('.ml-menu').count(), 0)
    // popup 設定的自訂寬度（不在預設選項中）列在最後並打勾
    await sw.evaluate(() => Markloupe.saveSettings({ textWidth: 1400 }))
    const cp = await openDoc()
    try {
      await cp.click('.ml-tool-width')
      const last = await cp.$$eval('.ml-menu [role="menuitemradio"]', els => els.map(e => [e.textContent, e.getAttribute('aria-checked')]).at(-1))
      assert.deepEqual(last, ['自訂：1400 px', 'true'])
    } finally {
      await cp.close()
      await sw.evaluate(() => Markloupe.saveSettings({ textWidth: 1200 }))
    }
  })
  await check('主題即時同步所有分頁；版面設定不推送', async () => {
    await sw.evaluate(() => Markloupe.saveSettings({ theme: 'dark', textWidth: 960, tocHidden: true }))
    await pageUntil(page2, () => document.documentElement.dataset.mlTheme === 'dark', 3000)
    await pageUntil(page, () => document.documentElement.dataset.mlTheme === 'dark')
    assert.equal(await page2.textContent('.ml-tool-width'), '寬度：1200')
    assert.equal(await visible(page2, '.ml-toc'), true)
  })
  await check('新分頁套用新的預設值', async () => {
    const p3 = await openDoc()
    assert.equal(await p3.textContent('.ml-tool-width'), '寬度：960')
    assert.equal(await visible(p3, '.ml-toc'), false)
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
      await pageUntil(page, () => document.querySelector('.ml-tool-font').textContent === '字級：175%')
      await page.keyboard.press('+')
      await wait(32)
      await page.keyboard.press('+')
      assert.equal(await page.textContent('.ml-tool-font'), '字級：200%')
      await page.keyboard.press('r')
      assert.equal(await page.$eval('.ml-source-view', el => getComputedStyle(el).fontSize), '28px', '原始文字是內文的 .875 倍')
      await page.keyboard.press('r')
      await sw.evaluate(() => Markloupe.saveSettings({ fontSize: 12 }))
      await pageUntil(page, () => document.querySelector('.ml-tool-font').textContent === '字級：75%')
      await page.keyboard.press('-')
      await wait(10)
    } finally {
      if (await page.evaluate(() => document.documentElement.classList.contains('ml-raw'))) await page.keyboard.press('r')
      await sw.evaluate(() => Markloupe.saveSettings({ fontSize: 16 }))
      await pageUntil(page, () => document.querySelector('.ml-tool-font').textContent === '字級：100%')
    }
  })
  await check('自動更新還原很多摺疊的章節時，只通知一次', async () => {
    const file = join(work, 'many-folds.md')
    const src = `# 摺疊\n\n${Array.from({ length: 60 }, (_, i) => `## 節 ${i}\n\n內文 ${i}\n`).join('\n')}`
    writeFileSync(file, src)
    const fp = await openDoc(pathToFileURL(file).href)
    try {
      await fp.keyboard.press('[')
      assert.equal(await fp.locator('.ml-folded').count(), 60)
      await fp.evaluate(() => {
        window.mlFolds = 0
        document.querySelector('.markdown-body').addEventListener('markloupe:fold', () => window.mlFolds++)
      })
      writeFileSync(file, src.replace('# 摺疊', '# 摺疊後更新'))
      await pageUntil(fp, () => document.title === '摺疊後更新', 5000)
      assert.equal(await fp.locator('.ml-folded').count(), 60, '維持摺疊')
      assert.equal(await fp.evaluate(() => window.mlFolds), 1)
    } finally {
      await fp.close()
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
      assert.equal(await page.textContent('.ml-tool-font'), '字級：100%')
      const btn = page.locator('.ml-tool-font')
      await btn.click()
      assert.equal(await btn.getAttribute('aria-expanded'), 'true')
      assert.deepEqual(await page.$$eval('.ml-menu [role="menuitem"]', els => els.map(e => e.textContent)), ['放大', '縮小', '重設（16 px）'])
      const radios = await page.$$eval('.ml-menu [role="menuitemradio"]', els => els.map(e => [e.textContent, e.getAttribute('aria-checked')]))
      assert.deepEqual(radios.find(([, c]) => c === 'true'), ['16 px（100%）', 'true'])
      await page.click('.ml-menu-item:has-text("20 px")')
      // 內文、標題、程式碼、表格以同一比例放大（1.25 倍）
      assert.deepEqual(await sizes(page), { p: '20px', h1: '40px', pre: '17px', fm: '16.25px', td: '20px' })
      assert.equal(await page.textContent('.ml-tool-font'), '字級：125%')
      for (let i = 0; i < 20 && (await fontSize()) !== 20; i++) await page.waitForTimeout(50)
      assert.equal(await fontSize(), 20)
      await pageUntil(page2, () => document.querySelector('.ml-tool-font').textContent === '字級：125%', 3000)
      assert.equal((await sizes(page2)).pre, '17px', '其他分頁同步縮放')
      // 快捷鍵：+ 與 = 放大一級，- 縮小一級，0 重設
      await page.keyboard.press('=')
      assert.equal(await page.textContent('.ml-tool-font'), '字級：150%')
      await pageUntil(page, () => document.querySelector('.ml-toast.show')?.textContent === '字級：150%')
      await page.keyboard.press('-')
      await page.keyboard.press('-')
      assert.equal(await page.textContent('.ml-tool-font'), '字級：113%')
      await page.keyboard.press('0')
      assert.deepEqual(await sizes(page), { p: '16px', h1: '32px', pre: '13.6px', fm: '13px', td: '16px' })
      // 寫入設定是非同步的：等全域設定回到 16
      for (let i = 0; i < 20 && (await fontSize()) !== 16; i++) await page.waitForTimeout(50)
      assert.equal(await fontSize(), 16)
      // popup 設定的自訂大小（不在預設選項中）列在最後並打勾
      await sw.evaluate(() => Markloupe.saveSettings({ fontSize: 17 }))
      await pageUntil(page, () => document.querySelector('.ml-tool-font').textContent === '字級：106%')
      await btn.click()
      const last = await page.$$eval('.ml-menu [role="menuitemradio"]', els => els.map(e => [e.textContent, e.getAttribute('aria-checked')]).at(-1))
      assert.deepEqual(last, ['自訂：17 px', 'true'])
      await page.keyboard.press('Escape')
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
    await page2.waitForTimeout(300)
    const r0 = await page2.locator('.ml-toc').evaluate(el => [el.getBoundingClientRect().right, document.documentElement.className, innerWidth])
    assert.ok(r0[0] <= 0, JSON.stringify(r0))
    await page2.click('.ml-tool-toc')
    await page2.waitForTimeout(250)
    const r1 = await page2.locator('.ml-toc').evaluate(el => [el.getBoundingClientRect().left, document.documentElement.className, scrollY])
    assert.ok(r1[0] >= 0, JSON.stringify(r1))
    await page2.screenshot({ path: join(shotDir, 'ml-narrow.png') })
  })
  await check('窄螢幕：開抽屜時焦點移進目錄，Esc 關閉並把焦點還給目錄按鈕', async () => {
    // 接續上一項：抽屜開著
    assert.ok(await page2.evaluate(() => document.querySelector('.ml-toc').contains(document.activeElement)))
    await page2.keyboard.press('Escape')
    assert.equal(await page2.evaluate(() => document.documentElement.classList.contains('ml-toc-open')), false)
    assert.ok(await page2.evaluate(() => document.activeElement.classList.contains('ml-tool-toc')))
  })
  await check('矮視窗：選單不超出視窗，在選單內捲動', async () => {
    await page2.setViewportSize({ width: 420, height: 240 })
    try {
      await page2.click('.ml-tool-font')
      const m = await page2.locator('.ml-menu').evaluate(el => {
        const r = el.getBoundingClientRect()
        return { top: r.top, bottom: r.bottom, scrolls: el.scrollHeight > el.clientHeight }
      })
      assert.ok(m.top >= 8 && m.bottom <= 240 - 8 && m.scrolls, JSON.stringify(m))
      await page2.keyboard.press('End')
      assert.ok(await page2.locator('.ml-menu-item').last().evaluate(el => {
        const r = el.getBoundingClientRect()
        const box = el.parentElement.getBoundingClientRect()
        return r.bottom <= box.bottom + 1
      }), '按 End 移到的最後一項捲進選單可見範圍')
      await page2.keyboard.press('Escape')
    } finally {
      await page2.setViewportSize({ width: 420, height: 800 })
    }
  })
  await check('觸控裝置（hover: none）：標題、程式碼與表格的按鈕淡色常駐，表格工具列不蓋住上方內容', async () => {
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
          ops: [op('.ml-anchor'), op('.ml-heading-copy'), op('.ml-code-bar'), op('.ml-table-bar')],
          clickable: getComputedStyle(bar).pointerEvents,
          barAboveTable: bar.getBoundingClientRect().bottom <= view.top + 1 && bar.getBoundingClientRect().top >= bar.parentElement.getBoundingClientRect().top - 1,
        }
      })
      assert.deepEqual(r, { ops: ['0.6', '0.6', '0.6', '0.6'], clickable: 'auto', barAboveTable: true })
    } finally {
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false })
      await cdp.detach()
    }
  })

  /* ---------- http ---------- */
  const p4 = await openDoc(`http://127.0.0.1:${port}/docs/readme.md`)
  await check('檔案分頁：同層 Markdown 自然排序、資料夾在前、預設略過隱藏與套件資料夾', async () => {
    const nav = join(work, 'nav')
    for (const d of ['sub/deeper', 'empty', 'node_modules/pkg', '.git', 'z.md']) mkdirSync(join(nav, d), { recursive: true })
    for (const [f, h] of [['1-a.md', 'A'], ['2-b.md', 'B'], ['10-c.md', 'C'], ['中文 檔名.md', '中文'], ['sub/inner.md', 'Inner'], ['sub/deeper/deep.md', 'Deep'], ['node_modules/pkg/readme.md', 'X']]) {
      writeFileSync(join(nav, f), `# ${h}\n`)
    }
    writeFileSync(join(nav, 'readme.txt'), 'x')
    const np = await openDoc(pathToFileURL(join(nav, '2-b.md')).href)
    await np.click('.ml-side-tab:text("檔案")')
    await np.waitForSelector('.ml-files-file')
    const rows = await np.locator('.ml-files-list > li').evaluateAll(lis => lis.map(li => li.textContent.trim()))
    assert.deepEqual(rows, ['empty', 'sub', 'z.md', '1-a.md', '2-b.md', '10-c.md', '中文 檔名.md'])
    assert.equal(await np.textContent('.ml-files-file.active'), '2-b.md')
    assert.equal(await np.textContent('.ml-files-summary'), 'nav · 4 份')
    // 展開子資料夾：點開才讀取，再往下一層
    await np.click('.ml-files-dir[data-dir="sub"]')
    await np.waitForSelector('.ml-files-file a[href$="inner.md"]')
    await np.click('.ml-files-dir[data-dir="sub/deeper"]')
    await np.waitForSelector('.ml-files-file a[href$="deep.md"]')
    await np.click('.ml-files-dir[data-dir="empty"]')
    await np.waitForSelector('.ml-files-note:text("（沒有 Markdown）")')
    // 重新整理後保留分頁與展開狀態
    await np.reload()
    await np.waitForSelector('.ml-files-file a[href$="deep.md"]')
    assert.equal(await np.locator('.ml-side-tab.active').textContent(), '檔案')
    // 起點、展開狀態與清單不放頁面的 sessionStorage：同一分頁之後開啟的本機 HTML 讀得到
    const stored = await np.evaluate(() => JSON.stringify({ ...sessionStorage }))
    assert.ok(!stored.includes('inner.md') && !stored.includes('deeper') && !stored.includes('/nav/'), stored)
    // 搜尋：只找已展開的資料夾
    await np.keyboard.press('/')
    await np.keyboard.type('e')
    await np.waitForFunction(() => document.querySelector('.ml-files-summary').textContent.startsWith('已展開的資料夾中找到'))
    const found = await np.locator('.ml-files-file').allTextContents()
    assert.deepEqual(found.sort(), ['sub / inner.md', 'sub/deeper / deep.md'])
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
    await ip.click('.ml-side-tab:text("檔案")')
    await ip.waitForSelector('.ml-files-dir')
    const rows = await ip.locator('.ml-files-list > li').evaluateAll(lis => lis.map(li => li.textContent.trim()))
    assert.deepEqual(rows, ['.git', 'empty', 'node_modules'])
    await ip.close()
    await sw.evaluate(d => Markloupe.saveSettings({ fileIgnore: d }), '.*, node_modules, target, dist, build')
  })
  await check('檔案分頁：點進子資料夾的檔案後起點不變，可再點回上層；「上一層」可往上一層', async () => {
    const np = await openDoc(pathToFileURL(join(work, 'nav', '1-a.md')).href)
    await np.click('.ml-side-tab:text("檔案")')
    await np.click('.ml-files-dir[data-dir="sub"]')
    await np.click('.ml-files-dir[data-dir="sub/deeper"]')
    await np.click('.ml-files-file a[href$="deep.md"]')
    await np.waitForURL(/deep\.md$/)
    // 起點仍是 nav，樹自動展開到目前檔案並標亮
    await np.waitForSelector('.ml-files-file.active')
    assert.equal(await np.textContent('.ml-files-summary'), 'nav · 4 份')
    assert.equal(await np.textContent('.ml-files-file.active'), 'deep.md')
    await np.click('.ml-files-file a[href$="1-a.md"]')
    await np.waitForURL(/1-a\.md$/)
    // 另開新分頁直接開子資料夾的檔案：起點是該資料夾，按 ↑ 回到上一層
    const dp = await openDoc(pathToFileURL(join(work, 'nav', 'sub', 'inner.md')).href)
    await dp.click('.ml-side-tab:text("檔案")')
    await dp.waitForSelector('.ml-files-file.active')
    assert.equal(await dp.textContent('.ml-files-summary'), 'sub · 1 份')
    assert.equal(await dp.getAttribute('.ml-files-up', 'title'), '上一層：nav')
    await dp.click('.ml-files-up')
    await dp.waitForFunction(() => document.querySelector('.ml-files-summary').textContent === 'nav · 4 份')
    assert.equal(await dp.getAttribute('.ml-files-dir[data-dir="sub"] > button', 'aria-expanded'), 'true', '原本的資料夾維持展開')
    assert.equal(await dp.textContent('.ml-files-file.active'), 'inner.md')
    // 右鍵「以此資料夾為起點」：多按了 ↑ 也能切回來
    await dp.click('.ml-files-up')
    await dp.waitForSelector('.ml-files-dir[data-dir="nav"]')
    await dp.click('.ml-files-dir[data-dir="nav"]', { button: 'right' })
    await dp.click('.ml-menu-item:has-text("以此資料夾為起點")')
    await dp.waitForFunction(() => document.querySelector('.ml-files-summary').textContent === 'nav · 4 份')
    assert.equal(await dp.getAttribute('.ml-files-dir[data-dir="sub"] > button', 'aria-expanded'), 'true', '目前檔案所在的資料夾維持展開')
    assert.equal(await dp.locator('.ml-menu').count(), 0, '選單已關閉')
    await np.close()
    await dp.close()
  })
  await check('用編輯器開啟：預設不顯示；選 VS Code 後跳到目前章節的行號；自訂網址不能用網頁協定', async () => {
    assert.equal(await page.locator('.ml-tool-edit').isVisible(), false)
    try {
    await sw.evaluate(() => Markloupe.saveSettings({ editor: 'vscode' }))
    const ep = await openDoc()
    await ep.click('.ml-toc-list a:text("程式碼")')
    await ep.waitForFunction(() => document.querySelector('.ml-toc-list li.active > a')?.textContent === '程式碼')
    const before = errors.length
    await ep.click('.ml-tool-edit')
    const href = await ep.getAttribute('.ml-tool-edit', 'data-ml-href')
    const line = readFileSync(localMd, 'utf8').split('\n').findIndex(l => l === '## 程式碼') + 1
    const path = encodeURI(decodeURIComponent(new URL(localUrl).pathname).replace(/^\/+/, ''))
    assert.equal(href, `vscode://file/${path}:${line}`)
    await ep.close()
    // 沒有安裝 VS Code 的 Windows 會記一筆 scheme 沒有註冊處理程式的錯誤；Linux 不會
    errors.splice(before, Infinity, ...errors.slice(before).filter(e => !e.includes('does not have a registered handler')))
    // 檔名中的 # ? 要編碼，磁碟代號的冒號保留
    const special = await sw.evaluate(() => Markloupe.editorUrl({ editor: 'vscode' }, 'file:///D:/a%20b/c%23d%3F.md', 3))
    assert.equal(special, 'vscode://file/D:/a%20b/c%23d%3F.md:3')
    await sw.evaluate(() => Markloupe.saveSettings({ editor: 'custom', editorUrl: 'javascript:alert("{path}")' }))
    const bp = await openDoc()
    assert.equal(await bp.locator('.ml-tool-edit').isVisible(), false, '不合法的網址不顯示按鈕')
    await bp.close()
    } finally {
      await sw.evaluate(() => Markloupe.saveSettings({ editor: 'none', editorUrl: '' }))
    }
  })
  await check('剛好放得下的小表格不出現水平捲軸（各種文字欄寬度）', async () => {
    await page.bringToFront()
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
  await check('http:// 渲染', async () => {
    assert.equal(await p4.locator('.markdown-body h1').count(), 1)
    assert.equal(await p4.locator('.ml-side-tab:text("檔案")').isVisible(), false, '網路上的頁面沒有檔案分頁')
    // 網頁上沒有最近分頁：同源的網站讀得到頁面 DOM
    assert.equal(await p4.locator('.ml-recent').count(), 0)
    assert.equal(await p4.locator('.ml-side-tab:text("最近")').isVisible(), false)
    assert.equal(await p4.locator('input.ml-task-box').first().getAttribute('data-ml-readonly'), 'taskReadonlyRemote')
  })
  await check('網頁上的分頁狀態不寫進網站的儲存空間（網站無法藉此偵測 Markloupe）', async () => {
    await p4.bringToFront()
    await p4.locator('.ml-body').click({ position: { x: 5, y: 5 } })
    const before = await p4.textContent('.ml-tool-width')
    await p4.keyboard.press('w')
    assert.notEqual(await p4.textContent('.ml-tool-width'), before, '寬度仍可在本頁切換')
    const keys = await p4.evaluate(() => [...Object.keys(sessionStorage), ...Object.keys(localStorage)])
    assert.deepEqual(keys.filter(k => k.startsWith('markloupe')), [])
    await p4.reload()
    await p4.waitForSelector('#ml-root .markdown-body h1')
    assert.equal(await p4.textContent('.ml-tool-width'), before, '重新整理後回到預設值')
  })
  await check('外部連結開新分頁；錨點、腳註、同站連結不受影響', async () => {
    const attrs = (pg, sel) => pg.locator(sel).first().evaluate(a => `${a.target}|${a.rel}`)
    assert.equal(await attrs(page, '.markdown-body a[href="https://example.com"]'), '_blank|noopener noreferrer')
    assert.equal(await attrs(p4, '.markdown-body a[href="https://example.com"]'), '_blank|noopener noreferrer')
    assert.equal(await attrs(p4, '.markdown-body a[href="./other.md"]'), '|')
    assert.equal(await page.locator('.markdown-body a[target]:is(.ml-anchor, [href^="#"])').count(), 0)
  })
  await check('非 .md 網址不接管', async () => {
    await p4.goto(`http://127.0.0.1:${port}/notes.txt`)
    await p4.waitForTimeout(500)
    assert.equal(await p4.locator('#ml-root').count(), 0)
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
      // popup：釘選的排在最前，最近的平常只列 5 份
      const pop = await ctx.newPage()
      try {
        await pop.goto(`chrome-extension://${sw.url().split('/')[2]}/src/popup/popup.html`)
        await pop.waitForSelector('.recent-item')
        assert.equal(await pop.locator('.recent-item').count(), 5)
        assert.equal(await pop.textContent('#recent-more'), '還有 15 份')
        await pop.locator('.recent-item').nth(1).hover()
        await pop.locator('.recent-item').nth(1).locator('button[aria-pressed=false]').click()
        await pop.waitForFunction(() => document.querySelector('.recent-item button[aria-pressed=true]'))
        assert.equal(await pop.locator('.recent-item').first().locator('.recent-title').textContent(), 'w1')
        assert.deepEqual((await lists())['markloupe:pinned'], [{ url: 'https://example.com/w1.md', title: 'w1' }])
        await pop.click('#recent-more')
        assert.equal(await pop.locator('.recent-item').count(), 20)
        // 移除一份最近的
        const before = (await lists())['markloupe:recent'].length
        await pop.locator('.recent-item').nth(1).hover()
        await pop.locator('.recent-item').nth(1).locator('button[aria-label="從清單移除"]').click()
        await until(async () => (await lists())['markloupe:recent'].length === before - 1)
        // 關閉設定：清除最近的紀錄，釘選的保留，之後不再記錄
        await pop.uncheck('[name=recentFiles]')
        await until(async () => (await lists())['markloupe:recent'].length === 0)
        assert.equal((await lists())['markloupe:pinned'].length, 1)
        await pop.waitForFunction(() => document.querySelectorAll('.recent-item').length === 1)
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
        await rp.click('.ml-side-tab:text("最近")')
        await rp.waitForFunction(() => document.querySelectorAll('.ml-recent-item').length === 3)
        const rows = await rp.$$eval('.ml-recent-list > li', els => els.map(li => `${li.className.includes('active') ? '*' : ''}${li.querySelector('.ml-files-name')?.textContent ?? li.textContent}`))
        const title = await rp.title()
        assert.deepEqual(rows, ['釘選', '網頁文件', '最近開過', `*${title}`, '另一份'])
        assert.equal(await rp.locator('.ml-toc-stats').isVisible(), false, '字數只在目錄分頁顯示')
        // 搜尋
        await rp.keyboard.press('/')
        await rp.keyboard.type('另一')
        await rp.waitForFunction(() => document.querySelectorAll('.ml-recent-item').length === 1)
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
        await rp.waitForSelector('.ml-side-tab.active:text("最近")')
      } finally {
        await rp.close()
      }
    } finally {
      await sw.evaluate(s => chrome.storage.local.set(s), { 'markloupe:recent': saved['markloupe:recent'] || [], 'markloupe:pinned': saved['markloupe:pinned'] || [] })
    }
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

  await check('沒有 JS 錯誤', async () => {
    // fixture 中的 <img src="x"> 本來就會 404，排除
    assert.deepEqual(errors.filter(e => !e.includes('ERR_FILE_NOT_FOUND') && !e.includes('404')), [])
  })

  /* ---------- popup ---------- */
  const extId = sw.url().split('/')[2]
  const pop = await ctx.newPage()
  await pop.goto(`chrome-extension://${extId}/src/popup/popup.html`)
  await check('popup 載入並寫入設定', async () => {
    await pop.selectOption('[name=textWidth]', '1600')
    await until(async () => (await sw.evaluate(() => Markloupe.loadSettings())).textWidth === 1600)
    assert.equal(await pop.locator('#custom-width-row').isVisible(), false)
    await sw.evaluate(() => Markloupe.saveSettings({ textWidth: 1200 }))
  })
  await check('popup：需要重新整理的設定，目前分頁是閱讀頁時附「重新整理分頁」按鈕', async () => {
    // 設定頁開在分頁裡：沒有要重新整理的閱讀頁
    await pop.selectOption('[name=textWidth]', '960')
    await pop.waitForFunction(() => document.querySelector('#status').textContent === '已儲存，重新整理分頁後套用')
    assert.equal(await pop.locator('#status button').count(), 0)
    const readers = () =>
      sw.evaluate(async () => {
        const ids = []
        for (const tab of await chrome.tabs.query({})) {
          if ((await chrome.tabs.sendMessage(tab.id, { type: 'ping' }).catch(() => null))?.ok) ids.push(tab.id)
        }
        return ids
      })
    const before = await readers()
    const rp = await openDoc()
    const pp = await ctx.newPage()
    try {
      const [id] = (await readers()).filter(i => !before.includes(i))
      // 模擬從工具列開啟 popup：不在分頁裡，目前分頁是 rp
      await pp.addInitScript(tabId => {
        chrome.tabs.getCurrent = async () => undefined
        chrome.tabs.query = async () => [{ id: tabId }]
      }, id)
      await pp.goto(`chrome-extension://${extId}/src/popup/popup.html`)
      await pp.selectOption('[name=textWidth]', '1200')
      await pp.locator('#status button', { hasText: '重新整理分頁' }).waitFor()
      await rp.evaluate(() => (window.mlBeforeReload = true))
      await Promise.all([rp.waitForEvent('load'), pp.click('#status button')])
      await rp.waitForSelector('#ml-root .markdown-body h1')
      assert.equal(await rp.evaluate(() => window.mlBeforeReload), undefined)
    } finally {
      await pp.close().catch(() => {})
      await rp.close()
      await sw.evaluate(() => Markloupe.saveSettings({ textWidth: 1200 }))
    }
  })
  await check('popup：自訂寬度超出範圍時，欄位改為實際儲存的值', async () => {
    try {
      await pop.selectOption('[name=textWidth]', 'custom')
      await pop.fill('[name=customWidth]', '200')
      await pop.locator('[name=customWidth]').blur()
      await until(async () => (await sw.evaluate(() => Markloupe.loadSettings())).textWidth === 480)
      assert.equal(await pop.inputValue('[name=customWidth]'), '480')
    } finally {
      await sw.evaluate(() => Markloupe.saveSettings({ textWidth: 1200 }))
      await pop.reload()
    }
  })
  await check('popup：Word 字級、紙張與記錄最近文件立即生效，不提示重新整理', async () => {
    const status = () => pop.textContent('#status')
    try {
      for (const change of [
        () => pop.$eval('[name=docxPaper]', el => ((el.value = 'Letter'), el.dispatchEvent(new Event('change', { bubbles: true })))),
        () => pop.$eval('[name=docxFontSize]', el => ((el.value = '12'), el.dispatchEvent(new Event('change', { bubbles: true })))),
        () => pop.$eval('[name=recentFiles]', el => el.click()),
      ]) {
        await pop.evaluate(() => document.querySelector('#status').replaceChildren())
        await change()
        await pop.waitForFunction(() => document.querySelector('#status').textContent)
        assert.equal(await status(), '已儲存')
      }
    } finally {
      await sw.evaluate(() => Markloupe.saveSettings({ docxPaper: 'A4', docxFontSize: Markloupe.DEFAULTS.docxFontSize, recentFiles: true }))
      await pop.reload()
    }
  })
  await check('popup：匯入設定或開啟同步後介面語言改變，文字立即更新', async () => {
    const heading = () => pop.textContent('[data-i18n=optTaskWrite]')
    const zh = await heading()
    const before = await sw.evaluate(() => Markloupe.loadSettings())
    try {
      await pop.setInputFiles('#settings-file', { name: 's.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ markloupe: 1, settings: { uiLang: 'en' } })) })
      await pop.waitForFunction(() => document.documentElement.lang === 'en', null, { timeout: 3000 })
      const en = await heading()
      assert.notEqual(en, zh)
      assert.match(await pop.textContent('#status'), /[A-Za-z]/)
      // 關閉同步、本機改回中文，再開啟同步：套用雲端的英文
      await pop.$eval('[name=syncEnabled]', el => el.checked && el.click())
      await until(() => sw.evaluate(async () => !(await Markloupe.isSyncEnabled())))
      await sw.evaluate(() => Markloupe.saveSettings({ uiLang: 'zh_TW' }))
      await pop.reload()
      await pop.waitForFunction(() => document.documentElement.lang === 'zh-TW')
      await sw.evaluate(async () => {
        const k = Markloupe.SETTINGS_KEY
        const data = (await chrome.storage.sync.get(k))[k]
        await chrome.storage.sync.set({ [k]: { ...data, uiLang: 'en', _from: 'other-device' } })
      })
      await pop.$eval('[name=syncEnabled]', el => el.click())
      await pop.waitForFunction(() => document.documentElement.lang === 'en', null, { timeout: 3000 })
      assert.equal(await heading(), en)
    } finally {
      // 開啟同步時會套用雲端的所有設定，不只介面語言
      await sw.evaluate(async s => {
        await Markloupe.setSyncEnabled(true)
        await Markloupe.saveSettings(s)
      }, before)
      await pop.reload()
    }
  })
  await check('popup 下拉選單在三種介面語言都放得下最長的選項', async () => {
    const too = []
    try {
      for (const lang of ['zh_TW', 'zh_CN', 'en']) {
        await sw.evaluate(l => Markloupe.saveSettings({ uiLang: l }), lang)
        await pop.reload()
        await pop.waitForFunction(l => document.documentElement.lang === l.replace('_', '-'), lang)
        too.push(
          ...(await pop.evaluate(() =>
            [...document.querySelectorAll('select')].flatMap(s => {
              const cs = getComputedStyle(s)
              const c = document.createElement('canvas').getContext('2d')
              c.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
              // 扣掉內距與右側的下拉箭頭（約 20px）
              const room = s.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 20
              return [...s.options].filter(o => c.measureText(o.text).width > room).map(o => `${s.name || s.dataset.font}：${o.text}`)
            }),
          )).map(x => `${lang} ${x}`),
        )
      }
    } finally {
      await sw.evaluate(() => Markloupe.saveSettings({ uiLang: 'auto' }))
      await pop.reload()
    }
    assert.deepEqual(too, [])
  })
  await check('popup 自訂配色：選「自訂」才顯示；色碼可省略 #、可用簡寫；不合法時不寫入；對比不足時提醒；可重設', async () => {
    const colors = async () => (await sw.evaluate(() => Markloupe.loadSettings())).customColors
    const setText = async (cc, value) => {
      await pop.fill(`input[type=text][data-cc="${cc}"]`, value)
      await pop.press(`input[type=text][data-cc="${cc}"]`, 'Enter')
      await pop.locator('#status').filter({ hasText: /./ }).waitFor()
    }
    try {
      assert.equal(await pop.locator('#custom-colors').isVisible(), false)
      await pop.selectOption('[name=palette]', 'custom')
      await until(async () => (await sw.evaluate(() => Markloupe.loadSettings())).palette === 'custom')
      assert.equal(await pop.locator('#custom-colors').isVisible(), true)
      assert.equal(await pop.inputValue('input[type=text][data-cc="dark.bg"]'), '#0d1117', '預設值')

      await setText('light.bg', '123')
      await until(async () => (await colors()).light?.bg === '#112233')
      assert.equal(await pop.$eval('[data-swatch="light.bg"]', el => getComputedStyle(el).backgroundColor), 'rgb(17, 34, 51)') // 色塊同步
      // 深色文字在深底上：對比不足
      assert.equal(await pop.locator('#cc-warning').isVisible(), true)
      assert.match(await pop.textContent('#cc-warning'), /淺色・文字 1\.\d:1/)

      // 連續修改兩個顏色，前一次還沒存完：兩個修改都要留下
      await pop.evaluate(() => {
        for (const [cc, value] of [['dark.bg', '#101010'], ['dark.fg', '#f0f0f0']]) {
          const el = document.querySelector(`input[type=text][data-cc="${cc}"]`)
          el.value = value
          el.dispatchEvent(new Event('change', { bubbles: true }))
        }
      })
      await until(async () => (await colors()).dark?.fg === '#f0f0f0')
      assert.equal((await colors()).dark.bg, '#101010')

      // popup 開著時，其他分頁或同步改了另一個顏色：popup 存檔不能用舊值蓋掉
      await sw.evaluate(() =>
        Markloupe.loadSettings().then(s => Markloupe.saveSettings({ customColors: { ...s.customColors, dark: { ...s.customColors.dark, accent: '#ff8800' } } }))
      )
      await setText('dark.bg', '#121212')
      await until(async () => (await colors()).dark?.bg === '#121212')
      assert.equal((await colors()).dark.accent, '#ff8800')

      await setText('light.bg', 'zzz')
      assert.equal(await pop.getAttribute('input[type=text][data-cc="light.bg"]', 'aria-invalid'), 'true')
      assert.equal((await colors()).light.bg, '#112233', '不合法時不寫入')

      await pop.click('#cc-reset')
      await until(async () => (await colors()).light.bg === '#ffffff')
      await until(async () => (await pop.inputValue('input[type=text][data-cc="light.bg"]')) === '#ffffff')
      assert.equal(await pop.locator('#cc-warning').isVisible(), false)

      await pop.selectOption('[name=palette]', 'github')
      assert.equal(await pop.locator('#custom-colors').isVisible(), false)
    } finally {
      await sw.evaluate(() => Markloupe.saveSettings({ palette: 'github', customColors: Markloupe.DEFAULTS.customColors }))
    }
  })
  await pop.setViewportSize({ width: 330, height: 700 })
  await pop.screenshot({ path: join(shotDir, 'ml-popup.png') })
  await pop.close()

  /* ---------- Mermaid ---------- */
  await check('Mermaid：沒有 mermaid 區塊的文件不載入程式庫', async () => {
    assert.equal(await page.evaluate(() => document.documentElement.dataset.mlMermaid), undefined)
  })
  const mp = await openDoc(pathToFileURL(localMermaid).href)
  await mp.bringToFront()
  const mermaidThemes = () => mp.$$eval('.ml-mermaid', els => els.map(el => el.dataset.mlMermaidTheme ?? 'none'))
  await check('Mermaid：本機檔案繪製成圖表', async () => {
    await mp.waitForFunction(() => document.querySelectorAll('.ml-mermaid-view svg').length === 2, null, { timeout: 15000 })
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
    assert.equal(await first.locator('svg').isVisible(), false)
    await first.locator('.ml-mermaid-toggle').click()
    assert.equal(await first.locator('svg').isVisible(), true)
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
      assert.equal(parseFloat(xAfter) - parseFloat(xBefore), 120, `拖曳平移：${xBefore} → ${xAfter}`)
      await mp.mouse.dblclick(view.x + view.width / 2, view.y + view.height / 2)
      assert.deepEqual(await vars(), ['1', '0px', '0px'], '雙擊重設')
      await wrap.locator('.ml-mermaid-zoom', { hasText: '+' }).click()
      assert.ok(parseFloat((await vars())[0]) > 1, '放大按鈕')
      await mp.keyboard.press('Escape')
      assert.equal(await wrap.evaluate(el => el.classList.contains('ml-mermaid-full')), false)
      assert.equal(await mp.evaluate(() => document.documentElement.classList.contains('ml-noscroll')), false)
      assert.equal(await mp.evaluate(() => document.activeElement?.className), 'ml-btn ml-mermaid-full-btn', '焦點回到全螢幕按鈕')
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
      assert.equal(await rp.locator('.ml-mermaid-error strong').textContent(), '圖表程式庫載入失敗')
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
      await until(async () => (await themes()).filter(x => x.startsWith('dark')).length === 2, 15000).catch(async e => {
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
      await hp.waitForFunction(() => document.querySelector('.ml-toast.show')?.textContent.includes('https'))
    } finally {
      await hp.close()
    }
  })
  await check('配色：米色、高對比、護眼綠、石墨套用到閱讀頁，Mermaid 依配色重繪，GitHub 不設屬性', async () => {
    const bg = () => mp.evaluate(() => getComputedStyle(document.body).backgroundColor)
    const apply = async (theme, palette) => {
      await sw.evaluate(s => Markloupe.saveSettings(s), { theme, palette })
      await mp.waitForFunction(([t, p]) => document.documentElement.dataset.mlPalette === p && document.documentElement.dataset.mlTheme === t, [theme, palette])
    }
    const mermaidTheme = name =>
      mp.waitForFunction(n => [...document.querySelectorAll('.ml-mermaid[data-ml-mermaid-theme]')].every(el => el.dataset.mlMermaidTheme === n), name)
    try {
      await apply('light', 'sepia')
      assert.equal(await bg(), 'rgb(246, 239, 227)')
      await mermaidTheme('default-sepia')
      await apply('dark', 'contrast')
      assert.equal(await bg(), 'rgb(0, 0, 0)')
      await apply('light', 'green')
      assert.equal(await bg(), 'rgb(199, 237, 204)')
      await mermaidTheme('default-green')
      await apply('dark', 'graphite')
      assert.equal(await bg(), 'rgb(25, 26, 28)')
      await mermaidTheme('dark-graphite')
      // 石墨連語法標示一起替換
      const keyword = await mp.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--hl-keyword').trim())
      assert.equal(keyword, '#cf8e6d')
      await sw.evaluate(() => Markloupe.saveSettings({ palette: 'github' }))
      await mp.waitForFunction(() => !('mlPalette' in document.documentElement.dataset))
    } finally {
      await sw.evaluate(() => Markloupe.saveSettings({ theme: 'auto', palette: 'github' }))
    }
  })
  /** 逐一套用 [配色, 主題]，回傳對比不足 4.5:1 的項目；自訂配色只有設定中的主題有推算結果 */
  const contrastFailures = (pg, combos, extraPairs = []) =>
    pg.evaluate(([combos, extraPairs]) => {
      const root = document.documentElement
      const saved = { theme: root.dataset.mlTheme, palette: root.dataset.mlPalette }
      const rgb = hex => {
        const m = /^#([0-9a-f]{6})$/i.exec(hex)
        return m && [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16) / 255)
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
            if (!fc || !bc) out.push(`${palette}/${theme} ${f} 或 ${b} 不是 #rrggbb`)
            else if (ratio(fc, bc) < 4.5) out.push(`${palette}/${theme} ${f} on ${b} = ${ratio(fc, bc).toFixed(2)}`)
          }
        }
      } finally {
        root.dataset.mlTheme = saved.theme
        if (saved.palette) root.dataset.mlPalette = saved.palette
        else delete root.dataset.mlPalette
      }
      return out
    }, [combos, extraPairs])
  await check('配色對比：每組配色的文字、連結、語法標示與提示框標題都至少 4.5:1', async () => {
    const palettes = (await sw.evaluate(() => Markloupe.PALETTES)).filter(p => p !== 'custom')
    const failures = await contrastFailures(mp, palettes.flatMap(p => [[p, 'light'], [p, 'dark']]))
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
      assert.deepEqual(await contrastFailures(mp, [['custom', 'light']], [['--fg', '--mark']]), [])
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
  await check('popup 調色區塊：調整時閱讀頁即時預覽、不存檔；完成才存檔；取消或關閉 popup 都還原', async () => {
    const pp = await ctx.newPage()
    const stored = async () => (await sw.evaluate(() => Markloupe.loadSettings())).customColors
    const pageBg = rgb => mp.waitForFunction(c => getComputedStyle(document.body).backgroundColor === c, rgb)
    // 從方塊內拖到左下角外面：飽和度與亮度都是 0（黑色）
    const dragToBlack = async () => {
      const box = await pp.locator('.cc-sv').boundingBox()
      await pp.mouse.move(box.x + 10, box.y + 10)
      await pp.mouse.down()
      await pp.mouse.move(box.x - 20, box.y + box.height + 20)
      await pp.mouse.up()
    }
    try {
      await sw.evaluate(() => Markloupe.saveSettings({ theme: 'light', palette: 'custom', customColors: Markloupe.DEFAULTS.customColors }))
      await pageBg('rgb(255, 255, 255)')
      await pp.goto(`chrome-extension://${extId}/src/popup/popup.html`)
      await pp.click('[data-swatch="light.bg"]')
      assert.equal(await pp.locator('#cc-picker').isVisible(), true)
      assert.equal(await pp.textContent('#cc-picker-name'), '淺色・背景')
      // 切換介面語言：調色區塊的標題跟著換
      await pp.selectOption('[name=uiLang]', 'en')
      await until(async () => (await pp.textContent('#cc-picker-name')) === 'Light · Background')
      assert.equal(await pp.getAttribute('input[data-cc="light.bg"]', 'aria-label'), 'Light · Background')
      await pp.selectOption('[name=uiLang]', 'auto')
      await until(async () => (await pp.textContent('#cc-picker-name')) === '淺色・背景')
      await dragToBlack()
      assert.equal(await pp.inputValue('input[data-cc="light.bg"]'), '#000000')
      await pageBg('rgb(0, 0, 0)')
      assert.equal((await stored()).light.bg, '#ffffff', '預覽不存檔')

      await pp.click('#cc-cancel')
      assert.equal(await pp.locator('#cc-picker').isVisible(), false)
      assert.equal(await pp.inputValue('input[data-cc="light.bg"]'), '#ffffff')
      await pageBg('rgb(255, 255, 255)')

      // 方向鍵：Shift 每次 10%，亮度從 100% 降到 50%
      await pp.click('[data-swatch="light.bg"]')
      for (let i = 0; i < 5; i++) await pp.keyboard.press('Shift+ArrowDown')
      await pp.click('#cc-done')
      await until(async () => (await stored()).light.bg === '#808080')
      await pageBg('rgb(128, 128, 128)')

      // 沒按完成就關閉 popup：閱讀頁回到已存的顏色
      await pp.click('[data-swatch="light.bg"]')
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
      await mp.click('.ml-tool-print')
      await mp.click('.ml-menu-item:has-text("列印全部")')
      await themeIs('dark')
      await mp.waitForFunction(() => !document.querySelector('.ml-tool-print').disabled)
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
        () => document.querySelector('.ml-tool-theme').textContent.includes('自動') && document.querySelector('.ml-tool-font').textContent === '字級：100%',
      )
      // 同一個工作內連按：每次寫入的通知一定晚於下一次按鍵
      await mp.evaluate(() => {
        window.mlSeen = []
        const record = () => window.mlSeen.push(`${document.querySelector('.ml-tool-theme').textContent}｜${document.querySelector('.ml-tool-font').textContent}`)
        new MutationObserver(record).observe(document.querySelector('.ml-toolbar'), { subtree: true, childList: true, characterData: true })
        for (const key of ['d', 'd', '=', '=']) document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
      })
      const font = await sw.evaluate(() => Markloupe.stepFontSize(Markloupe.stepFontSize(16, 1), 1))
      const label = `字級：${await sw.evaluate(px => Markloupe.fontPercent(px), font)}`
      await until(async () => {
        const s = await sw.evaluate(() => Markloupe.loadSettings())
        return s.theme === 'dark' && s.fontSize === font
      })
      // 通知依寫入順序送達：背景程式再寫一個哨兵值，頁面套用它時，前面的通知都已處理
      await sw.evaluate(() => Markloupe.saveSettings({ lineHeight: 1.71 }))
      await pageUntil(mp, () => document.documentElement.style.getPropertyValue('--ml-line-height') === '1.71', 3000)
      // 四次按鍵在同一個工作內，觀察者只看到最後的畫面；之後的通知不能讓它變動
      const seen = (await mp.evaluate(() => window.mlSeen)).filter((v, i, all) => v !== all[i - 1])
      assert.deepEqual(seen, [`主題：深色｜${label}`])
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
  await check('數學公式：點一下複製 LaTeX 原文，選取文字時不複製', async () => {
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
    assert.equal(await mt.getAttribute('.math-inline >> nth=0', 'title'), '點一下複製 LaTeX')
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

  /* ---------- 自動更新標出改動 ---------- */
  {
    const filler = Array.from({ length: 60 }, (_, i) => `填充段落 ${i + 1}。\n`).join('\n')
    const base = [
      '# 改動標示', '', '第一段。', '', '第二段', '有兩行。', '',
      '- 項目 A', '  - 子項目 A1', '  - 子項目 A2', '- 項目 B', '',
      '| 名稱 | 數量 |', '|---|---|', '| 甲 | 1 |', '| 乙 | 2 |', '| 丙 | 3 |', '',
      '```js', 'const a = 1', 'const b = 2', '```', '',
      '$$', 'x^2', '$$', '',
      '[ref]: https://example.com/', '',
      '最後一段。', '', filler, '尾段。', '',
    ].join('\n')
    const file = join(work, 'changes.md')
    writeFileSync(file, base)
    const cp = await openDoc(pathToFileURL(file).href)
    /** 寫入新內容並等畫面出現 sentinel；回傳標出的區塊 */
    const edit = async (text, sentinel) => {
      writeFileSync(file, text)
      await cp.waitForFunction(s => document.querySelector('.markdown-body').textContent.includes(s), sentinel, { timeout: 8000 })
      return cp.evaluate(() =>
        Array.from(document.querySelectorAll('.ml-changed, .ml-changed-del, .ml-changed-del-end'), el => ({
          tag: el.tagName,
          cls: [...el.classList].filter(c => c.startsWith('ml-changed')).join(' '),
          text: el.textContent.trim().split('\n')[0],
        })),
      )
    }
    const reset = async () => {
      writeFileSync(file, base)
      await cp.reload()
      await cp.waitForSelector('#ml-root .markdown-body h1')
      await cp.bringToFront()
    }
    const count = () => cp.evaluate(() => {
      const b = document.querySelector('.ml-tool-changes')
      return b.hidden ? 0 : Number(b.textContent.match(/\d+/)[0])
    })

    await check('自動更新標出改動：段落、巢狀清單只標子項、表格標到列', async () => {
      await cp.bringToFront()
      const marks = await edit(base.replace('第一段。', '第一段改了。').replace('子項目 A2', '子項目 A2 改').replace('| 乙 | 2 |', '| 乙 | 20 |'), '第一段改了')
      assert.deepEqual(marks, [
        { tag: 'P', cls: 'ml-changed', text: '第一段改了。' },
        { tag: 'LI', cls: 'ml-changed', text: '子項目 A2 改' },
        { tag: 'TR', cls: 'ml-changed', text: '乙' },
      ])
      assert.equal(await count(), 3)
      await cp.screenshot({ path: join(shotDir, 'ml-changes.png') })
    })

    await check('自動更新標出改動：程式碼區塊與數學公式標整個區塊；連結定義不標', async () => {
      await reset()
      await edit(base.replace('const b = 2', 'const b = 3').replace('x^2', 'x^3').replace('example.com/', 'example.org/'), 'const b = 3')
      const marks = await cp.evaluate(() =>
        Array.from(document.querySelectorAll('.markdown-body .ml-changed'), el => ({ code: !!el.querySelector('code') && el.textContent.includes('const a = 1'), math: !!el.querySelector('.katex') })),
      )
      assert.deepEqual(marks, [{ code: true, math: false }, { code: false, math: true }])
    })

    await check('自動更新標出改動：只刪除時標在下一個區塊上緣，刪除緊鄰修改時只標修改', async () => {
      await reset()
      let marks = await edit(base.replace('最後一段。\n\n', '').replace('尾段。', '尾段 A。'), '尾段 A')
      assert.deepEqual(marks, [
        { tag: 'P', cls: 'ml-changed-del', text: '填充段落 1。' },
        { tag: 'P', cls: 'ml-changed', text: '尾段 A。' },
      ])
      await reset()
      marks = await edit(base.replace('第二段\n有兩行。\n\n', '').replace('第一段。', '第一段 B。'), '第一段 B')
      assert.deepEqual(marks, [{ tag: 'P', cls: 'ml-changed', text: '第一段 B。' }])
      await reset()
      marks = await edit(base.replace('填充段落 60。\n\n', '').replace('尾段。', '尾段 C。'), '尾段 C')
      assert.deepEqual(marks, [{ tag: 'P', cls: 'ml-changed', text: '尾段 C。' }])
    })

    await check('自動更新標出改動：沒看過的改動跨次更新保留，改回原樣就消失；換行改成 CRLF 不算改動', async () => {
      await reset()
      await cp.evaluate(() => scrollTo(0, 0))
      const v1 = base.replace('填充段落 40。', '填充段落 40 改。')
      let marks = await edit(v1, '填充段落 40 改')
      assert.equal(marks.length, 1)
      marks = await edit(v1.replace('填充段落 50。', '填充段落 50 改。'), '填充段落 50 改')
      assert.deepEqual(marks.map(m => m.text), ['填充段落 40 改。', '填充段落 50 改。'])
      marks = await edit(v1.replace('填充段落 50。', '填充段落 50 改。').replace(/\n/g, '\r\n').replace('填充段落 30。', '填充段落 30 改。'), '填充段落 30 改')
      assert.deepEqual(marks.map(m => m.text), ['填充段落 30 改。', '填充段落 40 改。', '填充段落 50 改。'])
      marks = await edit(base.replace('填充段落 30。', '填充段落 30 改。'), '填充段落 50。')
      assert.deepEqual(marks.map(m => m.text), ['填充段落 30 改。'])
      assert.equal(await count(), 1)
    })

    await check('自動更新標出改動：工具列按鈕跳到下一處、展開摺疊；看過幾秒後移除標記', async () => {
      await reset()
      await cp.evaluate(() => scrollTo(0, 0))
      await edit(base.replace('填充段落 45。', '填充段落 45 改。').replace('尾段。', '尾段 D。'), '尾段 D')
      assert.equal(await count(), 2)
      assert.equal(await cp.textContent('.ml-tool-changes'), '2 處改動')
      const inView = text => cp.evaluate(t => {
        const el = [...document.querySelectorAll('.ml-changed')].find(e => e.textContent.includes(t))
        const r = el.getBoundingClientRect()
        return r.top >= 0 && r.bottom <= innerHeight
      }, text)
      await cp.click('.ml-tool-changes')
      assert.ok(await inView('填充段落 45 改'))
      await cp.click('.ml-tool-changes')
      assert.ok(await inView('尾段 D'))
      assert.equal(await cp.textContent('.ml-changed-current'), '尾段 D。')
      // 尾段在文件結尾捲不到中間，再按要回到第一處，而不是停在原地
      await cp.click('.ml-tool-changes')
      assert.equal(await cp.textContent('.ml-changed-current'), '填充段落 45 改。')
      assert.ok(await inView('填充段落 45 改'))
      await pageUntil(cp, () => document.querySelector('.ml-tool-changes').hidden, 10000)
      assert.equal(await cp.locator('.ml-changed').count(), 0)
    })

    await check('自動更新標出改動：摺疊章節內的改動，按鈕會展開', async () => {
      const doc = '# 標題\n\n開頭。\n\n## 章節\n\n章節內容。\n\n' + filler
      writeFileSync(file, doc)
      await cp.reload()
      await cp.waitForSelector('#ml-root .markdown-body h1')
      await cp.bringToFront()
      await cp.click('.markdown-body h2 .ml-fold')
      await edit(doc.replace('填充段落 20。', '填充段落 20 改。'), '填充段落 20 改')
      assert.equal(await count(), 1)
      await cp.click('.ml-tool-changes')
      assert.ok(await cp.evaluate(() => {
        const el = document.querySelector('.ml-changed')
        const r = el.getBoundingClientRect()
        return !el.closest('[hidden]') && r.height > 0 && r.top >= 0 && r.bottom <= innerHeight
      }))
    })

    await check('自動更新標出改動：匯出不帶標記；設定關閉時不標', async () => {
      await reset()
      await edit(base.replace('第一段。', '第一段 E。'), '第一段 E')
      const { html } = await exportFrom(cp)
      assert.ok(html.includes('第一段 E'))
      assert.ok(!/class="[^"]*ml-changed/.test(html))
      await sw.evaluate(() => Markloupe.saveSettings({ refreshHighlight: false }))
      try {
        await reset()
        const marks = await edit(base.replace('第一段。', '第一段 F。'), '第一段 F')
        assert.deepEqual(marks, [])
        assert.equal(await count(), 0)
      } finally {
        await sw.evaluate(() => Markloupe.saveSettings({ refreshHighlight: true }))
      }
    })
    await cp.close()
  }

  /* ---------- 匯出 HTML ---------- */
  /** 按工具列的匯出並選擇模式，回傳下載的 HTML 內容與存檔路徑 */
  async function exportFrom(pg, mode = '圖片保留連結') {
    await pg.click('.ml-tool-export')
    const [dl] = await Promise.all([pg.waitForEvent('download'), pg.click(`.ml-menu-item:has-text("${mode}")`)])
    const file = join(work, `export-${Date.now()}-${dl.suggestedFilename()}`)
    await dl.saveAs(file)
    return { name: dl.suggestedFilename(), file, html: readFileSync(file, 'utf8') }
  }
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
      const { html, file } = await exportFrom(ip, '單一檔（內嵌圖片）')
      // 測試環境已授予網站權限：不允許跨站讀取的網路圖片也能由背景程式讀到
      for (const alt of ['本機', '本機重複', '允許跨站', '不允許跨站']) assert.ok(imgSrc(html, alt)?.startsWith('data:image/png;base64,'), `${alt} 應內嵌`)
      // 單一檔不帶出本機路徑：沒有內嵌的本機圖片維持原文的相對路徑
      assert.equal(imgSrc(html, '不存在'), 'img/missing.png')
      assert.equal(imgSrc(html, '不是圖片'), 'img/fake.png')
      assert.ok(html.includes('<html class='), '沒有 front matter 的 lang 時不輸出 lang')
      assert.equal(await ip.locator('.ml-toast.show').textContent(), '已匯出 images.html；2 張圖片無法內嵌，保留原網址')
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
      const { html } = await exportFrom(lp, '單一檔（內嵌圖片）')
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
  await check('匯出 HTML：網路上的文件不能把本機圖片內嵌進匯出檔', async () => {
    const wp = await openDoc(`http://127.0.0.1:${port}/docs/local-image.md`)
    try {
      const { html } = await exportFrom(wp, '單一檔（內嵌圖片）')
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
    const withToc = await menu('開頭加上目錄')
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
      assert.equal(await op.getAttribute('.ml-menu-item:has-text("開頭加上目錄")', 'aria-disabled'), 'true')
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
      const [download] = await Promise.all([wp.waitForEvent('download'), wp.click('.ml-menu-item:has-text("單一檔")')])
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
      await mp.click('.ml-menu-item:has-text("複製位置")')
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
      const notice = p.locator('.ml-notice', { hasText: '正在準備列印，完成前暫停自動更新與任務勾選' })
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
      await Promise.all([sp.waitForEvent('download'), sp.click('.ml-menu-item:has-text("單一檔")')])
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
  await check('內文字型：襯線與自訂字型即時套用到內文，介面不受影響；自訂名稱不能注入樣式', async () => {
    const pp = await ctx.newPage()
    const font = sel => page.evaluate(s => getComputedStyle(document.querySelector(s)).fontFamily, sel)
    const ui = await font('.ml-toolbar')
    try {
      await pp.goto(`chrome-extension://${extId}/src/popup/popup.html`)
      await pp.selectOption('select[data-font="bodyFont"]', 'serif')
      await pageUntil(page, () => getComputedStyle(document.querySelector('.ml-body')).fontFamily.startsWith('Georgia'))
      assert.equal(await font('.ml-toolbar'), ui, '介面元件維持原字型')
      await pp.selectOption('select[data-font="bodyFont"]', '')
      await pp.fill('[data-font-custom="bodyFont"]', 'LXGW WenKai, "Bad"; } .ml-body { color: red')
      await pp.press('[data-font-custom="bodyFont"]', 'Enter')
      await pageUntil(page, () => getComputedStyle(document.querySelector('.ml-body')).fontFamily.startsWith('"LXGW WenKai"'))
      // 引號、分號與大括號都被去掉，整段變成一個無害的字型名稱
      assert.match(await font('.ml-body'), /^"LXGW WenKai", "Bad  \.ml-body  color: red", /)
      assert.notEqual(await page.evaluate(() => getComputedStyle(document.querySelector('.ml-body')).color), 'rgb(255, 0, 0)')
      await pp.selectOption('select[data-font="bodyFont"]', 'sans')
      await pageUntil(page, () => getComputedStyle(document.querySelector('.ml-body')).fontFamily === getComputedStyle(document.querySelector('.ml-toolbar')).fontFamily)
    } finally {
      await pp.close()
      await sw.evaluate(() => Markloupe.saveSettings({ bodyFont: 'sans' }))
    }
  })
  await check('自訂 CSS：即時套用到閱讀頁，匯出檔也帶上，且不能提前結束 <style>', async () => {
    await page.bringToFront()
    const color = () => page.$eval('.markdown-body h1', el => getComputedStyle(el).color)
    try {
      await sw.evaluate(() => Markloupe.saveSettings({ customCss: '.markdown-body h1 { color: rgb(1, 2, 3) }' }))
      await pageUntil(page, () => getComputedStyle(document.querySelector('.markdown-body h1')).color === 'rgb(1, 2, 3)')
      await sw.evaluate(() => Markloupe.saveSettings({ customCss: '.markdown-body h1 { color: rgb(4, 5, 6) } </style><b id="ml-injected">x</b>' }))
      await pageUntil(page, () => getComputedStyle(document.querySelector('.markdown-body h1')).color === 'rgb(4, 5, 6)')
      const { html, file } = await exportFrom(page)
      assert.ok(html.includes('color: rgb(4, 5, 6)'), '匯出檔含自訂 CSS')
      const xp = await ctx.newPage()
      await xp.goto(pathToFileURL(file).href)
      assert.equal(await xp.locator('#ml-injected').count(), 0, '自訂 CSS 不能跳出 <style> 產生元素')
      assert.equal(await xp.$eval('.markdown-body h1', el => getComputedStyle(el).color), 'rgb(4, 5, 6)', '匯出檔套用自訂 CSS')
      await xp.close()
      await sw.evaluate(() => Markloupe.saveSettings({ customCss: '' }))
      await pageUntil(page, () => getComputedStyle(document.querySelector('.markdown-body h1')).color !== 'rgb(4, 5, 6)')
      assert.notEqual(await color(), 'rgb(4, 5, 6)')
    } finally {
      await sw.evaluate(() => Markloupe.saveSettings({ customCss: '' }))
    }
  })
  await check('自訂 CSS：README 的調色範例覆寫 GitHub 配色的變數', async () => {
    const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor)
    try {
      await sw.evaluate(() =>
        Markloupe.saveSettings({ theme: 'dark', palette: 'github', customCss: 'html.markloupe[data-ml-theme="dark"] { --bg: #1e1e2e; --fg: #cdd6f4; --link: #89b4fa; }' })
      )
      await pageUntil(page, () => getComputedStyle(document.body).backgroundColor === 'rgb(30, 30, 46)')
      assert.equal(await page.$eval('.markdown-body', el => getComputedStyle(el).color), 'rgb(205, 214, 244)')
      await sw.evaluate(() => Markloupe.saveSettings({ theme: 'light' }))
      await pageUntil(page, () => document.documentElement.dataset.mlTheme === 'light')
      assert.equal(await bg(), 'rgb(255, 255, 255)', '只覆寫深色主題')
    } finally {
      await sw.evaluate(() => Markloupe.saveSettings({ theme: 'auto', customCss: '' }))
    }
  })
  /* ---------- 匯出 Word ---------- */
  /** 解開 .docx（ZIP）：檔名 → 內容（Buffer） */
  function unzip(buf) {
    const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
    const count = buf.readUInt16LE(eocd + 10)
    const out = {}
    let p = buf.readUInt32LE(eocd + 16)
    for (let i = 0; i < count; i++) {
      const method = buf.readUInt16LE(p + 10)
      const size = buf.readUInt32LE(p + 20)
      const [nameLen, extraLen, commentLen] = [28, 30, 32].map(o => buf.readUInt16LE(p + o))
      const local = buf.readUInt32LE(p + 42)
      const name = buf.toString('utf8', p + 46, p + 46 + nameLen)
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
      const data = buf.subarray(start, start + size)
      out[name] = method === 8 ? inflateRawSync(data) : data
      p += 46 + nameLen + extraLen + commentLen
    }
    return out
  }
  async function exportDocx(pg) {
    await pg.click('.ml-tool-export')
    const [dl] = await Promise.all([pg.waitForEvent('download'), pg.click('.ml-menu-item:has-text("Word")')])
    const file = join(work, `docx-${Date.now()}-${dl.suggestedFilename()}`)
    await dl.saveAs(file)
    await pg.waitForFunction(() => !document.querySelector('.ml-tool-export').disabled)
    const toast = await pg.locator('.ml-toast.show').textContent()
    const parts = unzip(readFileSync(file))
    // 每個 XML 都要能解析
    const bad = await pg.evaluate(
      xmls => Object.entries(xmls).filter(([, x]) => new DOMParser().parseFromString(x, 'application/xml').querySelector('parsererror')).map(([n]) => n),
      Object.fromEntries(Object.entries(parts).filter(([n]) => /\.(xml|rels)$/.test(n)).map(([n, d]) => [n, d.toString('utf8')])),
    )
    assert.deepEqual(bad, [], `XML 格式錯誤：${bad.join(', ')}`)
    const text = n => parts[n]?.toString('utf8')
    // 中日韓文字的東亞字型標記另外檢查；比對結構時去掉，寫法才不必每處都帶上
    const plain = n => text(n)?.replaceAll('<w:rFonts w:hint="eastAsia"/>', '').replaceAll('<w:rPr></w:rPr>', '')
    return { name: dl.suggestedFilename(), file, parts, xml: plain, raw: text, toast }
  }
  await check('匯出 Word：特殊內容不產生壞掉的檔案，本機連結不帶出絕對路徑', async () => {
    const deep = Array.from({ length: 11 }, (_, i) => `${'  '.repeat(i)}- 第 ${i + 1} 層`).join('\n')
    const md = [
      '# 邊界',
      '',
      '公式 $\\sum \\text{\\$\\&}$ 與 $\\char"1$ 與 $\\textbf{\\text{粗}}$。',
      '',
      '[相對連結](other.md) [空白主機](<http://a b/>) [資料夾外](../up.md)',
      '',
      '腳註<sup class="footnote-ref"><a href="#%">1</a></sup>',
      '',
      '<img src="img/pic.png" width="1e400" alt="一"> <img src="img/pic.png" alt="二">',
      '',
      '0. 零',
      '1. 一',
      '',
      deep,
      '',
      '<table></table>',
      '',
      '<table><tr></tr><tr><td colspan="1000">寬</td><td>後面的儲存格</td></tr></table>',
      '',
    ].join('\n')
    const file = join(work, 'export', 'docx-edge.md')
    writeFileSync(file, md)
    const dp = await openDoc(pathToFileURL(file).href)
    try {
      await dp.bringToFront()
      await dp.waitForFunction(() => document.documentElement.dataset.mlMath === 'loaded')
      const { xml, parts } = await exportDocx(dp)
      const doc = xml('word/document.xml')
      const rels = xml('word/_rels/document.xml.rels')
      assert.ok(!rels.includes('file:'), rels)
      assert.match(rels, /Target="other\.md" TargetMode="External"/)
      assert.match(rels, /Target="\.\.\/up\.md" TargetMode="External"/)
      assert.ok(!/Target="[^"]*\s[^"]*"/.test(rels), '關聯網址不含空白')
      assert.ok(doc.includes('空白主機'))
      assert.ok(doc.includes('$&amp;</m:t>'), '公式中的 $& 照原文')
      assert.ok(!/<m:nor\/><m:(sty|scr)/.test(doc), 'm:nor 不與 m:sty、m:scr 同時出現')
      assert.match(doc, /<m:nor\/><\/m:rPr><w:rPr><w:b\/><\/w:rPr><m:t xml:space="preserve">粗/)
      assert.ok(!doc.includes('NaN'), '圖片尺寸')
      assert.equal(Object.keys(parts).filter(n => n.startsWith('word/media/')).length, 1, '同一張圖只存一份')
      assert.equal((doc.match(/<w:drawing>/g) || []).length, 2)
      assert.match(xml('word/numbering.xml'), /<w:startOverride w:val="0"\/>/)
      assert.ok(!/w:ilvl w:val="(9|1\d)"/.test(doc), '清單層級最多到 8')
      assert.ok(!/<w:tr>(<w:trPr>(?:(?!<\/w:trPr>).)*<\/w:trPr>)?<\/w:tr>/.test(doc), '沒有空的表格列')
      assert.ok(!/<w:tbl>(?:(?!<w:tr>).)*<\/w:tbl>/.test(doc), '沒有空的表格')
      const spans = [...doc.matchAll(/<w:gridSpan w:val="(\d+)"\/>/g)].map(m => +m[1])
      assert.ok(spans.length && Math.max(...spans) <= 63, `合併欄數 ${spans}`)
      assert.ok(doc.includes('後面的儲存格'), '超出 63 欄的內容併入最後一格')
    } finally {
      await dp.close()
    }
  })
  await check('匯出 Word：標題、文字格式、清單、程式碼、引用、表格與連結轉成 Word 的結構與樣式', async () => {
    const md = [
      '---',
      'lang: zh-TW',
      '---',
      '',
      '# 主標題',
      '',
      '**粗體** *斜體* ~~刪除~~ `行內` ==標記== [外部](https://example.com/a?b=1&c=2) [頁內](#第二節)',
      '',
      '- 項目一',
      '  - 巢狀',
      '- [x] 已完成的任務',
      '',
      '3. 第三',
      '4. 第四',
      '',
      '<!-- -->',
      '',
      '- 鬆散一',
      '',
      '- 鬆散二',
      '',
      '  說明段落',
      '',
      '> 引用的段落',
      '',
      '> [!WARNING]',
      '> 小心',
      '',
      '> [!bug]- 收合的提示',
      '> 收合的內容',
      '',
      '```js',
      'const a = 1',
      '\tif (a) {}',
      '```',
      '',
      '## 第二節',
      '',
      '| 名稱 | 數量 |',
      '|---|---:|',
      '| 蘋果 | 3 |',
      '',
      '---',
      '',
    ].join('\n')
    const file = join(work, 'docx-basic.md')
    writeFileSync(file, md)
    const dp = await openDoc(pathToFileURL(file).href)
    try {
      await dp.bringToFront()
      const { name, xml, raw } = await exportDocx(dp)
      assert.equal(name, 'docx-basic.docx')
      const doc = xml('word/document.xml')
      // 中文文字段標記東亞字型，英文文件裡的中文才不會改用西文字型的替代字
      assert.match(raw('word/document.xml'), /<w:rPr><w:rFonts w:hint="eastAsia"\/><\/w:rPr><w:t xml:space="preserve">主標題/)
      assert.match(raw('word/document.xml'), /<w:r><w:t xml:space="preserve">const a = 1/, '沒有中日韓文字的不標記')
      const rels = xml('word/_rels/document.xml.rels')
      assert.match(doc, /<w:pStyle w:val="Heading1"\/><\/w:pPr><w:bookmarkStart w:id="\d+" w:name="_ml\d+"\/><w:r><w:t xml:space="preserve">主標題/)
      for (const re of [/<w:b\/><w:bCs\/><\/w:rPr><w:t xml:space="preserve">粗體/, /<w:i\/>/, /<w:strike\/>/, /<w:rStyle w:val="MLCodeChar"\/><\/w:rPr><w:t xml:space="preserve">行內/, /<w:highlight w:val="yellow"\/>/]) {
        assert.match(doc, re)
      }
      // 外部連結是關聯，頁內連結指向標題的書籤
      assert.match(rels, /Target="https:\/\/example\.com\/a\?b=1&amp;c=2" TargetMode="External"/)
      const anchor = /<w:hyperlink w:anchor="(_ml\d+)">/.exec(doc)?.[1]
      assert.ok(anchor && doc.includes(`w:name="${anchor}"/><w:r><w:t xml:space="preserve">第二節`), '頁內連結指向「第二節」的書籤')
      // 清單：項目符號與巢狀層級；有序清單從 3 開始；任務以 ☒ 表示
      assert.match(doc, /<w:numPr><w:ilvl w:val="1"\/><w:numId w:val="1"\/><\/w:numPr><\/w:pPr><w:r><w:t xml:space="preserve">巢狀/)
      assert.ok(doc.includes('☒ '), '勾選的任務')
      // 鬆散清單：項目文字就在編號那一段，沒有空的項目或空段落
      assert.match(doc, /<w:numId w:val="1"\/><\/w:numPr><\/w:pPr><w:r><w:t xml:space="preserve">鬆散一/)
      assert.match(doc, /<w:ind w:left="720"\/><\/w:pPr><w:r><w:t xml:space="preserve">說明段落/)
      assert.ok(!/<w:p>(<w:pPr>(?:(?!<\/w:pPr>).)*<\/w:pPr>)?<w:r><w:t xml:space="preserve"> <\/w:t><\/w:r><\/w:p>/.test(doc), '沒有只含空白的段落')
      assert.match(xml('word/numbering.xml'), /<w:lvlOverride w:ilvl="0"><w:startOverride w:val="3"\/>/)
      // 程式碼保留換行與 Tab
      assert.match(doc, /<w:pStyle w:val="MLCode"\/><\/w:pPr><w:r><w:t xml:space="preserve">const a = 1<\/w:t><w:br\/><w:tab\/>/)
      // 引用與提示框：左側框線，提示框的標題用對應的顏色
      assert.match(doc, /<w:left w:val="single" w:sz="18" w:space="8" w:color="D0D7DE"\/>/)
      assert.match(doc, /<w:color w:val="9A6700"\/><\/w:rPr><w:t xml:space="preserve">Warning/)
      assert.match(doc, /<w:color w:val="CF222E"\/><\/w:rPr><w:t xml:space="preserve">收合的提示/, '可摺疊的提示框照提示框匯出')
      assert.match(doc, /收合的內容/)
      // 表格：表頭列、靠右對齊、每一欄各宣告一次欄寬
      assert.match(doc, /<w:tblHeader\/>/)
      assert.match(doc, /<w:tblGrid>(<w:gridCol w:w="\d+"\/>){2}<\/w:tblGrid>/)
      assert.match(doc, /<w:jc w:val="right"\/><\/w:pPr><w:r><w:t xml:space="preserve">3/)
      // 樣式：文件語言是繁中，中文字型自動用微軟正黑體；紙張 A4
      const styles = xml('word/styles.xml')
      assert.match(styles, /w:eastAsia="Microsoft JhengHei"\/><w:sz w:val="24"\/>/)
      // 英數字的語言是中文時，Word 會改用中文字型，設定的英數與程式碼字型沒有作用
      assert.match(styles, /<w:lang w:val="en-US" w:eastAsia="zh-TW"\/>/)
      assert.match(doc, /<w:pgSz w:w="11906" w:h="16838"\/>/)
    } finally {
      await dp.close()
    }
  })
  await check('匯出 Word：圖片與 Mermaid 圖表嵌入成圖片，寬度不超過版面', async () => {
    const file = join(work, 'export', 'docx-images.md')
    writeFileSync(file, ['# 圖片', '', '![本機](img/pic.png)', '', '```mermaid', 'graph LR', '  A --> B', '```', ''].join('\n'))
    const dp = await openDoc(pathToFileURL(file).href)
    try {
      await dp.bringToFront()
      await dp.waitForSelector('.ml-mermaid-view svg')
      const { parts, xml } = await exportDocx(dp)
      const doc = xml('word/document.xml')
      assert.equal((doc.match(/<w:drawing>/g) || []).length, 2, '圖片與圖表各一張')
      assert.match(doc, /descr="本機"/)
      const media = Object.keys(parts).filter(n => n.startsWith('word/media/')).sort()
      assert.deepEqual(media, ['word/media/image1.png', 'word/media/image2.png'])
      for (const m of media) assert.equal(parts[m].subarray(1, 4).toString(), 'PNG')
      // 圖表以兩倍解析度繪製；顯示寬度（EMU）不超過 A4 扣掉左右邊界
      const pngWidth = parts['word/media/image2.png'].readUInt32BE(16)
      const [, cx] = /<wp:extent cx="(\d+)" cy="\d+"\/><wp:docPr id="2"/.exec(doc)
      assert.equal(Math.round((Number(cx) / 9525) * 2), pngWidth)
      assert.ok(Number(cx) <= (11906 - 1440 * 2) * 635)
      assert.equal((xml('word/_rels/document.xml.rels').match(/relationships\/image" Target="media\/image\d\.png"/g) || []).length, 2)
      // 匯出後回到原本的主題
      assert.equal(await dp.evaluate(() => document.documentElement.dataset.mlTheme), 'light')
    } finally {
      await dp.close()
    }
  })
  await check('匯出 Word：SVG 圖片轉成 PNG 嵌入；讀不到的圖片回報張數', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40" fill="red"/></svg>'
    writeFileSync(join(imgDir, 'pic.svg'), svg)
    const file = join(work, 'export', 'docx-svg.md')
    writeFileSync(file, `# SVG\n\n![檔案](img/pic.svg)\n\n![網路](http://127.0.0.1:${port}/img/pic.svg)\n`)
    const dp = await openDoc(pathToFileURL(file).href)
    try {
      const { parts, xml, toast } = await exportDocx(dp)
      const media = Object.keys(parts).filter(n => n.startsWith('word/media/'))
      assert.equal(media.length, 2, media.join())
      for (const m of media) assert.equal(parts[m].subarray(1, 4).toString(), 'PNG')
      // 顯示尺寸維持 SVG 的 80×40
      assert.ok(xml('word/document.xml').includes(`<wp:extent cx="${80 * 9525}" cy="${40 * 9525}"/>`))
      assert.equal(toast, '已匯出 docx-svg.docx')
      writeFileSync(file, '# 缺圖\n\n![甲](img/none.png) ![甲](img/none.png) ![乙](img/fake.png) ![丙](img/pic.png)\n')
      await dp.reload()
      await dp.waitForSelector('#ml-root .markdown-body h1')
      assert.equal((await exportDocx(dp)).toast, '已匯出 docx-svg.docx；2 張圖片無法嵌入，改以替代文字表示')
    } finally {
      await dp.close()
    }
  })
  await check('匯出 Word：公式轉成 Word 原生公式，語法錯誤的保留 LaTeX 原文', async () => {
    const file = join(work, 'docx-math.md')
    writeFileSync(
      file,
      [
        '# 公式',
        '',
        '行內 $E = mc^2$ 與 $\\sqrt[3]{x}$。',
        '',
        '$$',
        '\\sum_{i=1}^{n} \\frac{1}{i^2} + \\int_0^1 x\\,dx + \\left(\\binom{n}{k}\\right) + \\hat{x} + \\overline{AB} + \\lim_{x\\to 0} \\mathrm{d}x',
        '$$',
        '',
        '$$',
        '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix} \\quad \\begin{aligned} f(x) &= x^2 \\\\ g(x) &= \\sin x \\end{aligned}',
        '$$',
        '',
        '錯誤 $\\frac{1}{$ 結束',
        '',
      ].join('\n'),
    )
    const dp = await openDoc(pathToFileURL(file).href)
    try {
      await dp.bringToFront()
      await dp.waitForFunction(() => document.querySelectorAll('.markdown-body :is(.katex, .katex-error)').length === 5)
      const { xml } = await exportDocx(dp)
      const doc = xml('word/document.xml')
      assert.match(doc, /<m:oMath><m:r><m:t xml:space="preserve">E<\/m:t><\/m:r>.*<m:sSup><m:e><m:r><m:t xml:space="preserve">c<\/m:t><\/m:r><\/m:e><m:sup><m:r><m:t xml:space="preserve">2</)
      assert.match(doc, /<m:rad><m:deg><m:r><m:t xml:space="preserve">3</)
      assert.equal((doc.match(/<m:oMathPara>/g) || []).length, 2, '兩個獨立公式')
      for (const re of [
        /<m:nary><m:naryPr><m:chr m:val="∑"\/><m:limLoc m:val="undOvr"\/><\/m:naryPr><m:sub>/,
        /<m:chr m:val="∫"\/><m:limLoc m:val="subSup"\/>/,
        /<m:f><m:num>/,
        /<m:d><m:dPr><m:begChr m:val="\("\/><m:endChr m:val="\)"\/><\/m:dPr><m:e><m:f><m:fPr><m:type m:val="noBar"\/>/,
        /<m:acc><m:accPr><m:chr m:val="̂"\/>/,
        /<m:bar><m:barPr><m:pos m:val="top"\/>/,
        /<m:limLow><m:e><m:r><m:rPr><m:sty m:val="p"\/><\/m:rPr><m:t xml:space="preserve">lim/,
        /<m:m><m:mPr><m:mcs><m:mc><m:mcPr><m:count m:val="1"\/><m:mcJc m:val="center"\/>.*<m:mr><m:e>/,
        // 運算子把後面一項當成運算對象；函數名稱與參數合成 m:func；aligned 以 m:aln 對齊等號
        /<\/m:sup><m:e><m:f><m:num><m:r><m:t xml:space="preserve">1</,
        /<m:func><m:fName><m:r><m:rPr><m:sty m:val="p"\/><\/m:rPr><m:t xml:space="preserve">sin<\/m:t><\/m:r><\/m:fName><m:e><m:r><m:t xml:space="preserve">x</,
        /<m:func><m:fName><m:limLow>/,
        /<m:eqArr><m:e>.*<m:r><m:rPr><m:aln\/><\/m:rPr><m:t xml:space="preserve">=</,
      ]) {
        assert.match(doc, re)
      }
      // KaTeX 繪製失敗的公式沒有 MathML：保留原文
      assert.ok(doc.includes('$\\frac{1}{$'), '語法錯誤的公式輸出 LaTeX 原文')
    } finally {
      await dp.close()
    }
  })
  await check('匯出 Word：腳註轉成 Word 腳註；front matter 的標題、作者與日期印在開頭並寫進文件屬性', async () => {
    const file = join(work, 'docx-notes.md')
    writeFileSync(
      file,
      ['---', 'title: 季度報告', 'author: 王小明', 'date: 2026-11-13', '---', '', '## 摘要', '', '正文[^a]，再引用一次[^a]，另一個[^b]。', '', '[^a]: 第一個腳註，含[連結](https://example.com/n)。', '[^b]: 第二個腳註。', ''].join('\n'),
    )
    const dp = await ctx.newPage()
    await dp.goto(pathToFileURL(file).href)
    try {
      await dp.bringToFront()
      await dp.waitForSelector('.markdown-body h2')
      const { xml } = await exportDocx(dp)
      const doc = xml('word/document.xml')
      const notes = xml('word/footnotes.xml')
      // 三次引用、三個腳註；文末的腳註清單不再出現
      assert.equal((doc.match(/<w:footnoteReference w:id="\d"\/>/g) || []).length, 3)
      assert.equal((notes.match(/<w:footnote w:id="[123]">/g) || []).length, 3)
      assert.ok(!doc.includes('第一個腳註') && !doc.includes('↩'), '腳註內容只在 footnotes.xml')
      assert.match(notes, /<w:footnoteRef\/><\/w:r><w:r><w:t xml:space="preserve"> <\/w:t><\/w:r><w:r><w:t xml:space="preserve">第一個腳註/)
      assert.ok(!notes.includes('↩'), '不含返回連結')
      // 腳註裡的連結寫在腳註自己的關聯檔
      assert.match(xml('word/_rels/footnotes.xml.rels'), /Target="https:\/\/example\.com\/n" TargetMode="External"/)
      assert.match(xml('word/settings.xml'), /<w:footnotePr><w:footnote w:id="-1"\/><w:footnote w:id="0"\/><\/w:footnotePr>/)
      // 標題區：title 與第一個標題不同時印出；author 與 date 是副標題
      assert.match(doc, /<w:body><w:p><w:pPr><w:pStyle w:val="Title"\/><\/w:pPr><w:r><w:t xml:space="preserve">季度報告<\/w:t><\/w:r><\/w:p><w:p><w:pPr><w:pStyle w:val="Subtitle"\/><\/w:pPr><w:r><w:t xml:space="preserve">王小明 · 2026-11-13</)
      const core = xml('docProps/core.xml')
      assert.match(core, /<dc:title>季度報告<\/dc:title><dc:creator>王小明<\/dc:creator>/)
      // title 與第一個標題相同：不重複印標題，副標題接在第一個標題後面
      writeFileSync(file, ['---', 'title: 摘要', 'author: 王小明', '---', '', '## 摘要', '', '正文。', ''].join('\n'))
      await dp.reload()
      await dp.waitForSelector('.markdown-body h2')
      const same = (await exportDocx(dp)).xml('word/document.xml')
      assert.ok(!same.includes('w:val="Title"'))
      assert.match(same, /摘要<\/w:t><\/w:r><w:bookmarkEnd w:id="\d+"\/><\/w:p><w:p><w:pPr><w:pStyle w:val="Subtitle"\/><\/w:pPr><w:r><w:t xml:space="preserve">王小明</)
    } finally {
      await dp.close()
    }
  })
  await check('匯出 Word：腳註中的圖片、HTML 表格的跨列儲存格、運算子後接負號', async () => {
    const file = join(work, 'export', 'docx-edge.md')
    writeFileSync(
      file,
      [
        '# 邊界',
        '',
        '正文[^a]。',
        '',
        '<table><tr><td rowspan="2">A</td><td>B</td></tr><tr><td>C</td></tr></table>',
        '',
        '$$',
        '\\sum_{i=1}^{n} -x_i',
        '$$',
        '',
        '[^a]: 腳註圖 ![腳註圖](img/pic.png)',
        '',
      ].join('\n'),
    )
    const dp = await openDoc(pathToFileURL(file).href)
    try {
      await dp.bringToFront()
      await dp.waitForFunction(() => document.querySelector('.katex'))
      const { xml } = await exportDocx(dp)
      // 腳註裡的圖片：嵌入，關聯寫在腳註自己的 .rels
      assert.match(xml('word/footnotes.xml'), /<w:drawing>.*descr="腳註圖"/)
      assert.match(xml('word/_rels/footnotes.xml.rels'), /relationships\/image" Target="media\/image1\.png"/)
      // 跨列：第一欄垂直合併，C 在第二欄
      const doc = xml('word/document.xml')
      assert.match(doc, /<w:tc><w:tcPr><w:vMerge w:val="restart"\/><\/w:tcPr><w:p>.*?A<\/w:t>.*?<\/w:tc><w:tc>.*?B<\/w:t>/)
      assert.match(doc, /<w:tr><w:tc><w:tcPr><w:vMerge\/><\/w:tcPr><w:p[^>]*\/?>(<\/w:p>)?<\/w:tc><w:tc>.*?C<\/w:t>/)
      // 運算子後面是負號：不吃進運算對象，負號與 x_i 都留在外面
      assert.match(doc, /<m:nary>.*?(<m:e\/>|<m:e><\/m:e>)<\/m:nary><m:r><m:t xml:space="preserve">−<\/m:t><\/m:r><m:sSub>/)
      // 表格的欄寬：兩欄各宣告一次
      assert.match(doc, /<w:tblGrid>(<w:gridCol w:w="\d+"\/>){2}<\/w:tblGrid>/)
    } finally {
      await dp.close()
    }
  })
  await check('匯出 Word：字型、字級與紙張取自設定', async () => {
    const before = await sw.evaluate(() => Markloupe.loadSettings())
    const dp = await openDoc()
    try {
      await sw.evaluate(() => Markloupe.saveSettings({ docxCjkFont: '標楷體', docxLatinFont: 'Times New Roman', docxCodeFont: 'Courier New', docxFontSize: 14, docxPaper: 'Letter' }))
      await dp.bringToFront()
      const { xml } = await exportDocx(dp)
      const styles = xml('word/styles.xml')
      assert.match(styles, /<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman" w:eastAsia="標楷體"\/><w:sz w:val="28"\/>/)
      assert.match(styles, /<w:rFonts w:ascii="Courier New"/)
      assert.match(xml('word/document.xml'), /<w:pgSz w:w="12240" w:h="15840"\/>/)
    } finally {
      await dp.close()
      await sw.evaluate(b => Markloupe.saveSettings(b), before)
    }
  })
  await check('匯出 Word：套用 Word 範本的樣式與佈景主題（依樣式名稱對應本地化的 styleId）；不是範本的檔案不接受', async () => {
    // 模擬中文版 Word 的範本：內文的 styleId 是 a、標題 1 是 1；清單樣式帶有範本自己的編號
    const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
    const stylesXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="${W}">` +
      '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:asciiTheme="minorHAnsi" w:hAnsiTheme="minorHAnsi"/></w:rPr></w:rPrDefault></w:docDefaults>' +
      '<w:style w:type="paragraph" w:default="1" w:styleId="a"><w:name w:val="Normal"/><w:rPr><w:sz w:val="22"/></w:rPr></w:style>' +
      '<w:style w:type="paragraph" w:styleId="1"><w:name w:val="heading 1"/><w:basedOn w:val="a"/><w:rPr><w:color w:val="C00000"/><w:sz w:val="40"/></w:rPr></w:style>' +
      '<w:style w:type="paragraph" w:styleId="ListBullet"><w:name w:val="List Bullet"/><w:basedOn w:val="a"/><w:pPr><w:numPr><w:numId w:val="7"/></w:numPr></w:pPr></w:style>' +
      '</w:styles>'
    const themeXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="T"><a:themeElements/></a:theme>'
    const crcTable = Array.from({ length: 256 }, (_, n) => {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      return c >>> 0
    })
    const crc32 = buf => (buf.reduce((c, b) => crcTable[(c ^ b) & 0xff] ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0
    const makeZip = files => {
      const locals = []
      const central = []
      let offset = 0
      for (const [name, text] of Object.entries(files)) {
        const raw = Buffer.from(text)
        const data = deflateRawSync(raw)
        const n = Buffer.from(name)
        const head = Buffer.alloc(30)
        head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(8, 8)
        head.writeUInt32LE(crc32(raw), 14); head.writeUInt32LE(data.length, 18); head.writeUInt32LE(raw.length, 22); head.writeUInt16LE(n.length, 26)
        const dir = Buffer.alloc(46)
        dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(20, 4); dir.writeUInt16LE(20, 6); dir.writeUInt16LE(8, 10)
        dir.writeUInt32LE(crc32(raw), 16); dir.writeUInt32LE(data.length, 20); dir.writeUInt32LE(raw.length, 24); dir.writeUInt16LE(n.length, 28); dir.writeUInt32LE(offset, 42)
        locals.push(head, n, data)
        central.push(dir, n)
        offset += 30 + n.length + data.length
      }
      const cd = Buffer.concat(central)
      const end = Buffer.alloc(22)
      end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16)
      return Buffer.concat([...locals, cd, end])
    }
    const dir = join(work, 'docx-template')
    mkdirSync(dir, { recursive: true })
    const tplFile = join(dir, '公司範本.dotx')
    writeFileSync(tplFile, makeZip({ '[Content_Types].xml': '<Types/>', 'word/styles.xml': stylesXml, 'word/theme/theme1.xml': themeXml }))
    writeFileSync(join(dir, 'not-docx.docx'), 'plain text')
    writeFileSync(join(dir, 'no-styles.docx'), makeZip({ 'word/document.xml': '<x/>' }))
    const embedTheme = themeXml.replace('<a:themeElements/>', '<a:themeElements><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rId1"/></a:themeElements>')
    writeFileSync(join(dir, 'embed-theme.docx'), makeZip({ 'word/styles.xml': stylesXml, 'word/theme/theme1.xml': embedTheme }))
    const stored = () => sw.evaluate(async () => (await chrome.storage.local.get(Markloupe.DOCX_TEMPLATE_KEY))[Markloupe.DOCX_TEMPLATE_KEY])
    const pop = await ctx.newPage()
    try {
      await pop.goto(`chrome-extension://${sw.url().split('/')[2]}/src/popup/popup.html`)
      await pop.waitForFunction(() => document.querySelector('#docx-template-name').textContent === '未使用')
      for (const [f, msg] of [['not-docx.docx', '無法讀取'], ['no-styles.docx', '這個檔案沒有 Word 樣式']]) {
        await pop.setInputFiles('#docx-template-file', join(dir, f))
        await pop.waitForFunction(m => document.querySelector('#status').textContent.startsWith(m), msg)
      }
      assert.equal(await stored(), undefined, '不合格的檔案不儲存')
      // 佈景主題引用了關聯檔：只帶樣式
      await pop.setInputFiles('#docx-template-file', join(dir, 'embed-theme.docx'))
      await until(async () => (await stored())?.name === 'embed-theme.docx')
      assert.equal((await stored()).theme, null)
      await pop.setInputFiles('#docx-template-file', tplFile)
      await pop.waitForFunction(() => document.querySelector('#docx-template-name').textContent === '公司範本.dotx')
      const tpl = await stored()
      assert.equal(tpl.styles, stylesXml)
      assert.equal(tpl.theme, themeXml)
      assert.equal(await pop.$eval('#docx-template-remove', b => b.hidden), false, '可以停用範本')

      const md = join(dir, 'with-template.md')
      writeFileSync(md, '# 標題\n\n內文 `code`\n\n```\nx\n```\n')
      const dp = await openDoc(pathToFileURL(md).href)
      try {
        await dp.bringToFront()
        const { xml, raw, parts } = await exportDocx(dp)
        const styles = raw('word/styles.xml')
        const doc = xml('word/document.xml')
        assert.match(doc, /<w:pStyle w:val="1"\/>/, '標題改用範本的 styleId')
        assert.ok(!doc.includes('w:val="Heading1"'))
        assert.match(styles, /w:styleId="1"><w:name w:val="heading 1"\/>.*?<w:color w:val="C00000"\/>/, '範本的標題樣式')
        assert.equal((styles.match(/<w:name w:val="heading 1"\/>/g) || []).length, 1, '同名樣式只留範本的')
        assert.match(styles, /w:styleId="MLCode"><w:name w:val="Code"\/><w:basedOn w:val="a"\/>/, '範本沒有的樣式加進來，basedOn 指向範本的內文')
        assert.ok(!styles.includes('<w:numPr>'), '拿掉範本樣式的清單編號')
        assert.equal(raw('word/theme/theme1.xml'), themeXml)
        assert.match(raw('[Content_Types].xml'), /PartName="\/word\/theme\/theme1\.xml"/)
        assert.match(raw('word/_rels/document.xml.rels'), /relationships\/theme" Target="theme\/theme1\.xml"/)
        assert.ok(parts['word/numbering.xml'])
      } finally {
        await dp.close()
      }
      await pop.$eval('#docx-template-remove', b => b.click()) // 在收合的「匯出 Word」區塊裡
      await pop.waitForFunction(() => document.querySelector('#docx-template-name').textContent === '未使用')
      assert.equal(await stored(), undefined)
    } finally {
      await pop.close()
      await sw.evaluate(() => chrome.storage.local.remove(Markloupe.DOCX_TEMPLATE_KEY))
    }
  })
  await check('popup 匯出 Word：清單外的字型名稱顯示為自訂並可修改', async () => {
    const before = await sw.evaluate(() => Markloupe.loadSettings())
    const pp = await ctx.newPage()
    try {
      await sw.evaluate(() => Markloupe.saveSettings({ docxCjkFont: '思源黑體' }))
      await pp.goto(`chrome-extension://${extId}/src/popup/popup.html`)
      await pp.click('details[data-sec="docx"] > summary')
      const custom = pp.locator('[data-font-custom="docxCjkFont"]')
      await custom.waitFor()
      assert.equal(await pp.inputValue('select[data-font="docxCjkFont"]'), '')
      assert.equal(await custom.inputValue(), '思源黑體')
      await pp.selectOption('select[data-font="docxCjkFont"]', 'PMingLiU')
      await until(async () => (await sw.evaluate(() => Markloupe.loadSettings())).docxCjkFont === 'PMingLiU')
      assert.equal(await custom.isVisible(), false)
      await pp.selectOption('select[data-font="docxLatinFont"]', '')
      await pp.fill('[data-font-custom="docxLatinFont"]', 'Georgia')
      await pp.press('[data-font-custom="docxLatinFont"]', 'Enter')
      await until(async () => (await sw.evaluate(() => Markloupe.loadSettings())).docxLatinFont === 'Georgia')
    } finally {
      await pp.close()
      await sw.evaluate(b => Markloupe.saveSettings(b), before)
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
  await check('設定匯出與匯入：匯出同步範圍的設定；匯入直接選檔，不合法的值略過並告知', async () => {
    const before = await sw.evaluate(() => Markloupe.loadSettings())
    const pp = await ctx.newPage()
    try {
      await sw.evaluate(() => Markloupe.saveSettings({ theme: 'dark', customCss: 'h1 { color: red }', editorUrl: 'vscode-insiders://file/{path}' }))
      await pp.goto(`chrome-extension://${extId}/src/popup/popup.html`)
      const [dl] = await Promise.all([pp.waitForEvent('download'), pp.click('#settings-export')])
      assert.equal(dl.suggestedFilename(), 'markloupe-settings.json')
      const file = join(work, `settings-${Date.now()}.json`)
      await dl.saveAs(file)
      const data = JSON.parse(readFileSync(file, 'utf8'))
      assert.equal(data.markloupe, 1)
      assert.equal(data.settings.theme, 'dark')
      assert.equal(data.settings.customCss, 'h1 { color: red }')
      assert.equal(data.settings.editorUrl, 'vscode-insiders://file/{path}')
      for (const k of ['enabled', 'tocWidth']) assert.ok(!(k in data.settings), `${k} 屬於這台電腦，不匯出`)

      // 按匯入直接開啟檔案選擇視窗，不另開分頁
      const pages = ctx.pages().length
      const [chooser] = await Promise.all([pp.waitForEvent('filechooser'), pp.click('#settings-import')])
      assert.equal(ctx.pages().length, pages)
      // 合法的值匯入，型別、選項或範圍不對的略過
      const bad = join(work, 'settings-import.json')
      writeFileSync(bad, JSON.stringify({ markloupe: 1, settings: { theme: 'light', fontSize: 18, palette: 'nope', lineHeight: 9, mermaid: 'yes', tocWidth: 400 } }))
      await chooser.setFiles(bad)
      await pp.waitForFunction(() => document.querySelector('#status').textContent.startsWith('已匯入'))
      assert.equal(await pp.textContent('#status'), '已匯入 2 項設定，略過 3 個不合法的值')
      const s = await sw.evaluate(() => Markloupe.loadSettings())
      assert.deepEqual([s.theme, s.fontSize, s.palette, s.lineHeight, s.mermaid, s.tocWidth], ['light', 18, before.palette, before.lineHeight, before.mermaid, before.tocWidth])
      assert.equal(await pp.inputValue('[name=fontSize]'), '18', '匯入後表單跟著更新')
      // 不是 Markloupe 的設定檔
      writeFileSync(bad, '{"theme": "dark"}')
      await pp.setInputFiles('#settings-file', bad)
      await pp.waitForFunction(() => document.querySelector('#status').textContent === '這不是 Markloupe 的設定檔')
      assert.equal((await sw.evaluate(() => Markloupe.loadSettings())).theme, 'light')
      // macOS 全螢幕時改用的分頁：顯示選檔說明
      const tp = await ctx.newPage()
      await tp.goto(`chrome-extension://${extId}/src/popup/popup.html?import`)
      await tp.locator('#settings-import-hint').waitFor()
      await tp.close()
    } finally {
      await pp.close()
      await sw.evaluate(b => Markloupe.saveSettings(b), before)
    }
  })
  await check('設定同步：寫入 storage.sync、套用其他電腦的變更；關閉後兩者都停止；裝置專屬設定不同步', async () => {
    const local = () => sw.evaluate(() => Markloupe.loadSettings())
    const remote = () => sw.evaluate(async () => (await chrome.storage.sync.get('markloupe:settings'))['markloupe:settings'] || {})
    try {
      assert.equal(await sw.evaluate(() => Markloupe.isSyncEnabled()), true, '預設開啟')
      await sw.evaluate(() => Markloupe.saveSettings({ lineHeight: 1.9, tocWidth: 300, editorUrl: 'vscode://file/{path}' }))
      await until(async () => (await remote()).lineHeight === 1.9)
      const r = await remote()
      assert.ok(r._from, '標示寫入的電腦')
      // 自己寫入的變更通知不會被當成其他電腦的變更：連續快速修改後本機仍是最後的值
      // 一秒內的連續修改合併成一次上傳，雲端是最後的值
      for (const v of [1.8, 1.85, 1.95]) await sw.evaluate(v => Markloupe.saveSettings({ lineHeight: v }), v)
      await until(async () => (await remote()).lineHeight === 1.95)
      assert.equal((await local()).lineHeight, 1.95, '自己的舊通知不會蓋回較新的設定')
      assert.ok(!('tocWidth' in r) && !('editorUrl' in r) && !('enabled' in r), `不同步的鍵：${Object.keys(r)}`)
      // 模擬其他電腦改了設定
      await sw.evaluate(async () => {
        const k = 'markloupe:settings'
        const cur = (await chrome.storage.sync.get(k))[k]
        await chrome.storage.sync.set({ [k]: { ...cur, lineHeight: 2.1, _from: 'other-computer' } })
      })
      await until(async () => (await local()).lineHeight === 2.1)
      assert.equal((await local()).tocWidth, 300, '裝置專屬設定不被覆蓋')
      // 關閉同步：本機變更不再上傳，其他電腦的變更也不再套用
      await sw.evaluate(() => Markloupe.setSyncEnabled(false))
      await sw.evaluate(() => Markloupe.saveSettings({ lineHeight: 1.5 }))
      assert.equal((await remote()).lineHeight, 2.1, '關閉後不上傳')
      await sw.evaluate(async () => {
        const k = 'markloupe:settings'
        const cur = (await chrome.storage.sync.get(k))[k]
        await chrome.storage.sync.set({ [k]: { ...cur, lineHeight: 2.3, _from: 'other-computer' } })
      })
      await new Promise(r => setTimeout(r, 500))
      assert.equal((await local()).lineHeight, 1.5, '關閉後不套用')
      // 重新開啟：雲端已有設定，套用到這台
      await sw.evaluate(() => Markloupe.setSyncEnabled(true))
      assert.equal((await local()).lineHeight, 2.3)
      // 本機的自訂 CSS 超過上限、不上傳：其他電腦改了別的設定時，雲端的舊 CSS 不蓋掉本機
      await sw.evaluate(() => Markloupe.saveSettings({ customCss: 'body{color:red}' }))
      await until(async () => (await sw.evaluate(() => chrome.storage.sync.get('markloupe:customCss')))['markloupe:customCss'] === 'body{color:red}')
      const big = `/* ${'x'.repeat(9000)} */`
      await sw.evaluate(css => Markloupe.saveSettings({ customCss: css }), big)
      await new Promise(r => setTimeout(r, 1200)) // 合併的上傳在一秒內完成
      await sw.evaluate(async () => {
        const k = 'markloupe:settings'
        const cur = (await chrome.storage.sync.get(k))[k]
        await chrome.storage.sync.set({ [k]: { ...cur, lineHeight: 2.0, _from: 'other-computer' } })
      })
      await until(async () => (await local()).lineHeight === 2.0)
      assert.equal((await local()).customCss, big, '本機的大 CSS 保留')
      // popup 與 background 同時寫入不同的鍵：兩個變更都留下（用不同步的鍵，不佔 storage.sync 的寫入次數）
      const pop = await ctx.newPage()
      try {
        await pop.goto(`chrome-extension://${sw.url().split('/')[2]}/src/popup/popup.html`)
        await Promise.all([
          ...[270, 280, 290].map(v => pop.evaluate(v => Markloupe.saveSettings({ tocWidth: v }), v)),
          ...['a://{path}', 'b://{path}'].map(v => sw.evaluate(v => Markloupe.saveSettings({ editorUrl: v }), v)),
        ])
        const s = await local()
        assert.ok([270, 280, 290].includes(s.tocWidth) && ['a://{path}', 'b://{path}'].includes(s.editorUrl), JSON.stringify([s.tocWidth, s.editorUrl]))
        assert.equal(await pop.evaluate(() => Markloupe.saveSettings({ tocWidth: 300 }).then(n => n.tocWidth)), 300, '回傳寫入後的設定')
      } finally {
        await pop.close()
      }
    } finally {
      await sw.evaluate(async () => {
        await Markloupe.setSyncEnabled(true)
        await chrome.storage.sync.clear()
        await Markloupe.saveSettings({ lineHeight: 1.7, tocWidth: 260, editorUrl: '', customCss: '' })
      })
    }
  })
  await check('改名搬移：舊名稱的設定、同步資料與授權資料夾搬到新名稱並移除舊資料；新鍵已有值時保留', async () => {
    const saved = await sw.evaluate(() => chrome.storage.local.get(null))
    try {
      const r = await sw.evaluate(async () => {
        await chrome.storage.local.remove(['markloupe:settings'])
        await chrome.storage.local.set({
          'marklens:settings': { lineHeight: 1.6 },
          // 已開的分頁隨時會寫入自己的閱讀位置（markloupe:scroll），搬移時新鍵已有值就不搬；用分頁不會寫的鍵檢查一般的搬移
          'marklens:sample': { 'file:///a.md': 120 },
          'marklens:device': 'old-id',
          'markloupe:device': 'new-id',
          'markloupe:sync': false, // 不讓 background 把搬進 storage.sync 的資料套用回本機，影響之後的測試
        })
        await chrome.storage.sync.clear()
        await chrome.storage.sync.set({ 'marklens:customCss': 'p{}' })
        // 舊資料庫：與 roots.js 相同的結構
        for (const x of await Markloupe.Roots.list()) await Markloupe.Roots.remove(x.id)
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('legacy', { create: true })
        await new Promise((resolve, reject) => {
          const req = indexedDB.open('marklens', 1)
          req.onupgradeneeded = () => req.result.createObjectStore('roots', { keyPath: 'id', autoIncrement: true })
          req.onerror = () => reject(req.error)
          req.onsuccess = () => {
            const db = req.result
            const tx = db.transaction('roots', 'readwrite')
            tx.objectStore('roots').add({ handle: dir, addedAt: 1 })
            tx.oncomplete = () => (db.close(), resolve())
            tx.onerror = () => reject(tx.error)
          }
        })
        await migrateLegacy()
        await migrateLegacy() // 沒有舊資料時不出錯
        return {
          local: await chrome.storage.local.get(null),
          sync: await chrome.storage.sync.get(null),
          roots: (await Markloupe.Roots.list()).map(x => x.handle.name),
          dbs: (await indexedDB.databases()).map(d => d.name),
        }
      })
      assert.equal(r.local['markloupe:settings'].lineHeight, 1.6)
      assert.deepEqual(r.local['markloupe:sample'], { 'file:///a.md': 120 })
      assert.equal(r.local['markloupe:device'], 'new-id', '新鍵已有值時保留')
      assert.equal(r.sync['markloupe:customCss'], 'p{}')
      const left = [...Object.keys(r.local), ...Object.keys(r.sync)].filter(k => k.startsWith('marklens:'))
      assert.deepEqual(left, [], '舊鍵應移除')
      assert.deepEqual(r.roots, ['legacy'])
      assert.ok(!r.dbs.includes('marklens'), `舊資料庫應刪除：${r.dbs}`)
    } finally {
      await sw.evaluate(async s => {
        await chrome.storage.local.clear()
        await chrome.storage.local.set(s)
        await chrome.storage.sync.clear()
        for (const x of await Markloupe.Roots.list()) await Markloupe.Roots.remove(x.id)
      }, saved)
    }
  })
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
  await check('網站無法以固定的擴充功能網址探測 Markloupe 的資源', async () => {
    const pp = await ctx.newPage()
    try {
      await pp.goto(`http://127.0.0.1:${port}/probe`)
      const extId = sw.url().split('/')[2]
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
      const links = await op.$$eval('.markdown-body :is(p, td) > a:not(.ml-anchor)', els => els.map(a => [a.getAttribute('href'), a.textContent]))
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
      await lp.click('.ml-code >> nth=0 >> .ml-btn:has-text("複製")')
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

  // Windows 的剪貼簿會把 \n 存成 \r\n，讀回時統一換行再比對
  const clip = pg => pg.evaluate(() => navigator.clipboard.readText()).then(t => t.replace(/\r\n/g, '\n'))
  async function copyVia(pg, button, item) {
    await pg.evaluate(() => document.querySelector('.ml-toast')?.classList.remove('show'))
    await button.click()
    await pg.click(`.ml-menu-item:has-text("${item}")`)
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
      await copyVia(cp, cp.locator('.ml-tool-copy'), '複製內容')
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
      await copyVia(cp, cp.locator('.ml-tool-copy'), '複製內容')
      assert.equal(await clip(cp), src)
      const html = await cp.evaluate(async () => {
        const [item] = await navigator.clipboard.read()
        return (await item.getType('text/html')).text()
      })
      assert.ok(html.includes('<h1') && html.includes('任務清單'), 'HTML 含渲染後的內容')
      assert.ok(!/ml-(fold|anchor|heading-copy|code-bar)|data-ml-line/.test(html), 'HTML 不含閱讀介面元件與行號屬性')

      await copyVia(cp, cp.locator('.ml-tool-copy'), '複製位置')
      assert.equal(await clip(cp), localMd, '整份文件的位置是檔案路徑')

      const heading = cp.locator('.markdown-body h2', { hasText: /^任務清單/ }).first()
      await heading.hover()
      await copyVia(cp, heading.locator('.ml-heading-copy'), '複製內容')
      const section = await clip(cp)
      assert.ok(section.startsWith('## 任務清單\n'), JSON.stringify(section.slice(0, 40)))
      assert.ok(!section.includes('## 寬表格'), '不應包含下一節')
      assert.ok(section.includes('- [ ]'), '應包含任務清單內容')

      const lines = src.split('\n')
      const from = lines.indexOf('## 任務清單')
      let to = lines.indexOf('## 寬表格')
      while (!lines[to - 1].trim()) to--
      await heading.hover()
      await copyVia(cp, heading.locator('.ml-heading-copy'), '複製位置')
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
      await copyVia(np, a.locator('.ml-heading-copy'), '複製內容')
      assert.equal(await clip(np), '## A\n\n> ## 引用中的標題\n> 引用內容\n\nA 的後續段落\n\n[ref]: https://example.com\n')
      const q = np.locator('blockquote h2')
      await q.hover()
      await copyVia(np, q.locator('.ml-heading-copy'), '複製內容')
      assert.equal(await clip(np), '> ## 引用中的標題\n> 引用內容\n')
      await q.hover()
      await copyVia(np, q.locator('.ml-heading-copy'), '複製位置')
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
      await np.click('.ml-select-btn:has-text("複製位置")')
      await np.waitForSelector('.ml-toast.show')
      assert.equal(await clip(np), `${nestedMd}:6-8`)
      await select('.markdown-body > p', '.markdown-body > p', 0, 3)
      await np.waitForSelector('.ml-select-bar:not([hidden])')
      await np.click('.ml-select-btn:has-text("複製原文")')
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
      await tp.click('.ml-select-btn:has-text("複製位置")')
      await tp.waitForSelector('.ml-toast.show')
      assert.equal(await clip(tp), `${file}:3`)
    } finally {
      await tp.close()
    }
  })
  await check('原始文字：顯示行號，點行號複製該行位置，選取時只能複製位置', async () => {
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
      assert.equal(await np.locator('.ml-select-btn:has-text("複製原文")').isVisible(), false)
      await np.evaluate(() => document.querySelector('.ml-toast')?.classList.remove('show'))
      await np.click('.ml-select-btn:has-text("複製位置")')
      await np.waitForSelector('.ml-toast.show')
      assert.equal(await clip(np), `${nestedMd}:5-8`)
    } finally {
      await np.close()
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
        // 介面的「複製這一節」按鈕圖示（文件中的 HTML 不能使用 ml- 開頭的 class，無法冒用）
        const inUi = !!el.closest('.ml-heading-copy')
        if (!inDiagram && !inUi && !(inMath && tag === 'MATH') && /^(SCRIPT|IFRAME|OBJECT|EMBED|FORM|INPUT|TEXTAREA|META|BASE|LINK|STYLE|SVG|MATH|TEMPLATE|NOSCRIPT|FRAME|FRAMESET)$/.test(tag)) out.push(tag)
        if (!inDiagram && tag === 'BUTTON' && !/\bml-/.test(el.className)) out.push('BUTTON')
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
    await sp.click('.ml-toolbar button:has-text("全部摺疊")', { timeout: 2000 })
    assert.ok((await inSec(() => Document.prototype.querySelectorAll.call(document, '.ml-folded').length)) > 0)
    await sp.click('.ml-toolbar button:has-text("全部展開")', { timeout: 2000 })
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
    const vp = await openDoc(pathToFileURL(join(nav, '1-a.md')).href)
    try {
      await vp.click('.ml-side-tab:text("檔案")')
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
      // 排版完成就結束轉場（不是等 1.5 秒的保底）
      assert.ok(r.vtEnd - r.root < 300, JSON.stringify(r))
      assert.equal(r.loading, false, '不應出現「讀取中」')
      assert.equal(await vp.textContent('.ml-files-file.active'), '2-b.md')
    } finally {
      await vp.close()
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

  /* ---------- 任務勾選寫回 ---------- */
  // 資料夾選擇視窗無法自動化：改用 OPFS（瀏覽器私有檔案系統）裡同名的「work」資料夾當作已授權資料夾，
  // 網址路徑中的 work/ 會對應到它，寫回的結果從 OPFS 讀出驗證。授權視窗本身需手動測試。
  // 背景程式寫入前後都會讀頁面所在的檔案確認是同一個檔案：背景程式讀 taskDir 下的檔案時改讀 OPFS 的 pageDir（self.mockPageDir），
  // 頁面本身仍由實體檔載入，所以每次寫回後以 opfs.mirror() 把 OPFS 的內容同步到實體檔
  await sw.evaluate(() => Markloupe.saveSettings({ autoRefresh: 'off' })) // 避免自動更新以實體檔覆蓋 OPFS 的寫回結果
  const tasksSrc = readFileSync(join(root, 'test/fixtures/tasks.md'), 'utf8')
  const crlfSrc = tasksSrc.replace(/\n/g, '\r\n')
  // 單獨的 \r 也是換行（markdown-it 與舊版 Mac 的換行）：「一」在第 2 行
  const crSrc = '# CR\r\r- [ ] 一\n- [ ] 二\n'
  const taskDir = join(work, 'work')
  mkdirSync(taskDir)
  writeFileSync(join(taskDir, 'tasks.md'), tasksSrc)
  writeFileSync(join(taskDir, 'tasks-crlf.md'), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(crlfSrc)]))
  writeFileSync(join(taskDir, 'cr.md'), crSrc)
  await sw.evaluate(prefix => {
    const real = self.fetch
    self.fetch = async (input, init) => {
      const u = String(input)
      if (self.mockPageDir && u.startsWith(prefix)) {
        try {
          let dir = await navigator.storage.getDirectory()
          for (const n of self.mockPageDir) dir = await dir.getDirectoryHandle(n)
          const file = await (await dir.getFileHandle(decodeURIComponent(u.slice(prefix.length)))).getFile()
          return new Response(file, { headers: { 'last-modified': new Date(file.lastModified).toUTCString() } })
        } catch {
          // OPFS 沒有這個檔案：讀實體檔
        }
      }
      return real(input, init)
    }
    self.mockPageDir = ['work']
  }, pathToFileURL(taskDir).href + '/')
  const opfs = {
    async setup() {
      await sw.evaluate(async ([a, b, c]) => {
        const rootDir = await navigator.storage.getDirectory()
        await rootDir.removeEntry('work', { recursive: true }).catch(() => {})
        const dir = await rootDir.getDirectoryHandle('work', { create: true })
        const put = async (name, data) => {
          const w = await (await dir.getFileHandle(name, { create: true })).createWritable()
          await w.write(data)
          await w.close()
        }
        await put('tasks.md', a)
        await put('tasks-crlf.md', new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(b)]))
        await put('cr.md', c)
        for (const r of await Markloupe.Roots.list()) await Markloupe.Roots.remove(r.id)
        await Markloupe.Roots.add(dir)
      }, [tasksSrc, crlfSrc, crSrc])
    },
    /** 把 OPFS 的檔案內容寫回實體檔（模擬寫回的是頁面所在的那個檔案） */
    async mirror(name = 'tasks.md') {
      const bytes = await sw.evaluate(async n => {
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('work')
        return Array.from(new Uint8Array(await (await (await dir.getFileHandle(n)).getFile()).arrayBuffer()))
      }, name)
      writeFileSync(join(taskDir, name), Buffer.from(bytes))
    },
    read(name) {
      return sw.evaluate(async n => {
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('work')
        const bytes = new Uint8Array(await (await (await dir.getFileHandle(n)).getFile()).arrayBuffer())
        return { text: new TextDecoder().decode(bytes), bom: bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf }
      }, name)
    },
    append(name, extra) {
      return sw.evaluate(async ([n, x]) => {
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('work')
        const fh = await dir.getFileHandle(n)
        const text = await (await fh.getFile()).text()
        const w = await fh.createWritable()
        await w.write(text + x)
        await w.close()
      }, [name, extra])
    },
    /** 同時寫入 OPFS 與實體檔 */
    async write(name, text) {
      await sw.evaluate(async ([n, x]) => {
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('work')
        const w = await (await dir.getFileHandle(n, { create: true })).createWritable()
        await w.write(x)
        await w.close()
      }, [name, text])
      writeFileSync(join(taskDir, name), text)
    },
  }
  await opfs.setup()
  const tp = await openDoc(pathToFileURL(join(taskDir, 'tasks.md')).href)
  const box = text => tp.locator('.task-list-item', { hasText: text }).last().locator(':scope > input.ml-task-box, :scope > p > input.ml-task-box')
  const toast = () => tp.locator('.ml-toast.show').textContent()

  await check('勾選寫回：可勾選範圍（程式碼區塊與 HTML 清單不可勾）', async () => {
    assert.equal(await tp.locator('input.ml-task-box:not([disabled])').count(), 5)
    assert.equal(await box('HTML 寫的').isDisabled(), true)
    assert.equal(await tp.locator('pre input').count(), 0)
    assert.equal(await tp.locator('.ml-toc-tasks').first().textContent(), '1/6', '目錄的任務完成數')
  })
  await check('勾選寫回：寫入正確的行（含 front matter 偏移）', async () => {
    await box('第一項').click()
    await tp.waitForSelector('.ml-toast.show')
    await opfs.mirror()
    assert.equal(await toast(), '已勾選並存檔復原')
    assert.equal(await box('第一項').isChecked(), true)
    assert.equal((await opfs.read('tasks.md')).text, tasksSrc.replace('- [ ] 第一項', '- [x] 第一項'))
    assert.equal(await tp.locator('.ml-toc-tasks').first().textContent(), '2/6', '勾選後目錄的任務完成數跟著更新')
  })
  await check('勾選寫回：引用區塊、有序清單、巢狀清單', async () => {
    await box('引用中的任務').click()
    await tp.waitForFunction(() => document.querySelectorAll('input.ml-task-box:checked').length === 3)
    await opfs.mirror()
    await box('有序清單任務').click()
    await tp.waitForFunction(() => document.querySelectorAll('input.ml-task-box:checked').length === 4)
    await opfs.mirror()
    await tp.locator('li li', { hasText: '巢狀任務' }).locator('input').click()
    await tp.waitForFunction(() => document.querySelectorAll('input.ml-task-box:checked').length === 5)
    await opfs.mirror()
    const t = (await opfs.read('tasks.md')).text
    assert.ok(t.includes('> - [x] 引用中的任務') && t.includes('1. [x] 有序清單任務') && t.includes('  - [x] 巢狀任務'), t)
    assert.ok(t.includes('- [x] 第二項\n'), '巢狀項目不應改到父項目')
    assert.ok(t.includes('- [ ] 程式碼區塊內，不可勾'))
  })
  await check('勾選寫回：取消勾選與復原', async () => {
    await box('第二項').click()
    await tp.waitForFunction(() => document.querySelector('.ml-toast.show')?.textContent.startsWith('已取消勾選'))
    await opfs.mirror()
    assert.ok((await opfs.read('tasks.md')).text.includes('- [ ] 第二項'))
    await tp.click('.ml-toast-btn:text("復原")')
    await tp.waitForFunction(() => document.querySelector('.ml-toast.show')?.textContent.startsWith('已勾選'))
    await opfs.mirror()
    assert.ok((await opfs.read('tasks.md')).text.includes('- [x] 第二項'))
  })
  await check('勾選寫回：檔案被其他地方修改時不寫入並重新載入', async () => {
    await opfs.append('tasks.md', '\n- [ ] 編輯器新增的項目\n')
    await opfs.mirror()
    const before = (await opfs.read('tasks.md')).text
    await box('第一項').click()
    await tp.waitForFunction(() => document.querySelector('.ml-toast.show')?.textContent.includes('其他地方修改'))
    assert.equal((await opfs.read('tasks.md')).text, before)
    assert.equal(await box('編輯器新增的項目').count(), 1)
    await box('編輯器新增的項目').click()
    await tp.waitForFunction(() => document.querySelector('.ml-toast.show')?.textContent.startsWith('已勾選'))
    await opfs.mirror()
    assert.ok((await opfs.read('tasks.md')).text.includes('- [x] 編輯器新增的項目'))
  })
  await check('勾選寫回：讀檔之後、寫入之前檔案又被修改時不寫入', async () => {
    const url = pathToFileURL(join(taskDir, 'tasks.md')).href
    const r = await sw.evaluate(async u => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('work')
      const fh = await dir.getFileHandle('tasks.md')
      const text = await (await fh.getFile()).text()
      const line = Markloupe.splitLines(text).findIndex(l => l.startsWith('- [x] 第一項'))
      const hash = await Markloupe.sha256(text)
      // 背景程式讀檔後會計算雜湊：在這一步模擬編輯器存檔
      const orig = Markloupe.sha256
      Markloupe.sha256 = async s => {
        Markloupe.sha256 = orig
        const w = await fh.createWritable()
        await w.write(text + '- [ ] 剛存檔的項目\n')
        await w.close()
        return orig(s)
      }
      const res = await toggleTask({ line, from: 'x', to: ' ', hash }, { url: u })
      return { status: res.status, file: await (await fh.getFile()).text(), text }
    }, url)
    assert.equal(r.status, 'conflict')
    assert.equal(r.file, r.text + '- [ ] 剛存檔的項目\n', '保留編輯器存的內容')
    await opfs.mirror()
    await tp.reload()
    await tp.waitForSelector('.ml-task-box')
  })
  await check('勾選寫回：寫入途中檔案被其他程式存檔時放棄寫入，保留那次存檔', async () => {
    const url = pathToFileURL(join(taskDir, 'tasks.md')).href
    const r = await sw.evaluate(async u => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('work')
      const fh = await dir.getFileHandle('tasks.md')
      const text = await (await fh.getFile()).text()
      const line = Markloupe.splitLines(text).findIndex(l => l.startsWith('- [x] 第一項'))
      // 內容已交給瀏覽器、還沒換掉原檔時，模擬編輯器存檔
      const proto = FileSystemWritableFileStream.prototype
      const { write } = proto
      proto.write = async function (data) {
        proto.write = write
        await write.call(this, data)
        const w = await fh.createWritable()
        await w.write(text + '- [ ] 寫入途中存檔的項目\n')
        await w.close()
      }
      const res = await toggleTask({ line, from: 'x', to: ' ', hash: await Markloupe.sha256(text) }, { url: u })
      return { status: res.status, file: await (await fh.getFile()).text(), text }
    }, url)
    assert.deepEqual([r.status, r.file], ['conflict', r.text + '- [ ] 寫入途中存檔的項目\n'])
    await opfs.mirror()
    await tp.reload()
    await tp.waitForSelector('.ml-task-box')
  })
  const raceSrc = '# 競爭\n\n- [ ] 甲\n- [ ] 乙\n'
  const raceUrl = pathToFileURL(join(taskDir, 'race.md')).href
  const pagePath = url => decodeURIComponent(new URL(url).pathname).replace(/^\/(?=[A-Za-z]:)/, '')
  await check('勾選寫回：兩個分頁同時勾選同一檔案，後到的回報衝突，不蓋掉先寫入的', async () => {
    await opfs.write('race.md', raceSrc)
    const a = await openDoc(raceUrl)
    const b = await openDoc(raceUrl)
    const item = (pg, text) => pg.locator('.task-list-item', { hasText: text }).locator('input')
    // 寫入前的檢查都通過後才停留，讓兩個請求在檢查與寫入之間重疊
    await sw.evaluate(() => {
      self.realWriteFile = writeFile
      self.writeFile = async (...args) => {
        await new Promise(r => setTimeout(r, 1000))
        return self.realWriteFile(...args)
      }
    })
    try {
      await Promise.all([item(a, '甲').click(), item(b, '乙').click()])
      const toasts = await Promise.all([a, b].map(async pg => (await pg.waitForSelector('.ml-toast.show')).textContent()))
      const text = (await opfs.read('race.md')).text
      const won = toasts.findIndex(x => x.startsWith('已勾選並存檔'))
      assert.equal(toasts.filter(x => x.startsWith('已勾選並存檔')).length, 1, toasts.join(' | '))
      assert.ok(toasts[1 - won].includes('其他地方修改'), toasts.join(' | '))
      assert.equal(text, raceSrc.replace(won ? '- [ ] 乙' : '- [ ] 甲', won ? '- [x] 乙' : '- [x] 甲'))
      // 後到的分頁已換成新內容，再點一次就寫入，兩項都保留
      const [late, first, second] = won ? [a, '乙', '甲'] : [b, '甲', '乙']
      assert.equal(await item(late, first).isChecked(), true)
      await item(late, second).click()
      await late.waitForFunction(() => document.querySelector('.ml-toast.show')?.textContent.startsWith('已勾選'))
      assert.equal((await opfs.read('race.md')).text, raceSrc.replaceAll('[ ]', '[x]'))
    } finally {
      await sw.evaluate(() => void (self.writeFile = self.realWriteFile))
      await a.close()
      await b.close()
    }
  })
  await check('勾選寫回：寫入後無法確認是否寫對檔案時，不蓋掉編輯器剛存的內容，並提示檢查檔案', async () => {
    // 寫入前後各讀一次頁面所在的檔案：第二次讀取時先模擬編輯器存檔（saved），再讀到 page，沒有 page 時讀取失敗
    const run = opts =>
      sw.evaluate(
        async ([url, src, { saved, page }]) => {
          const fh = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('work')).getFileHandle('race.md')
          const orig = self.fetch
          let reads = 0
          self.fetch = async (input, init) => {
            if (String(input) !== url || ++reads < 2) return orig(input, init)
            if (saved) {
              const w = await fh.createWritable()
              await w.write(saved)
              await w.close()
            }
            if (page != null) return new Response(page)
            throw new TypeError('Failed to fetch')
          }
          try {
            const res = await toggleTask({ line: 2, from: ' ', to: 'x', hash: await Markloupe.sha256(src) }, { url })
            return { status: res.status, path: res.path, text: res.text, file: await (await fh.getFile()).text() }
          } finally {
            self.fetch = orig
          }
        },
        [raceUrl, raceSrc, opts],
      )
    const saved = raceSrc + '\n編輯器剛存的內容\n'
    const other = raceSrc + '\n另一份檔案的內容\n'
    const raceWritten = raceSrc.replace('[ ]', '[x]')
    const unverified = { status: 'unverified', path: 'work/race.md', text: undefined, file: saved }
    for (const [name, opts, want] of [
      ['讀取失敗', { saved }, unverified],
      ['讀到舊內容', { saved, page: raceSrc }, unverified],
      ['兩邊的內容都不是寫入的，也不相同', { saved, page: other }, unverified],
      ['同一個檔案在寫入後被編輯器存檔', { saved, page: saved }, { status: 'conflict', path: undefined, text: undefined, file: saved }],
      // 寫入後一律不還原：再寫一次可能蓋掉別的程式剛存的內容
      ['讀到編輯器存檔途中的空檔', { page: '' }, { ...unverified, file: raceWritten }],
      ['寫到同名副本，頁面所在的檔案同時被編輯器存檔', { page: other }, { ...unverified, file: raceWritten }],
      ['寫到同名副本', { page: raceSrc }, { ...unverified, file: raceWritten }],
    ]) {
      await opfs.write('race.md', raceSrc)
      assert.deepEqual(await run(opts), want, name)
    }

    await opfs.write('race.md', raceSrc)
    const pg = await openDoc(raceUrl)
    await sw.evaluate(url => {
      self.realFetch = self.fetch
      let reads = 0
      self.fetch = async (input, init) => {
        if (String(input) === url && ++reads === 2) throw new TypeError('Failed to fetch')
        return self.realFetch(input, init)
      }
    }, raceUrl)
    try {
      const first = pg.locator('input.ml-task-box').first()
      await first.click()
      assert.equal(await (await pg.waitForSelector('.ml-notice')).textContent(), `已寫入授權資料夾中的「work/race.md」，但無法確認它就是目前開啟的「${pagePath(raceUrl)}」。請檢查兩個檔案；如果授權的是別處的同名資料夾，請移除後重新授權管理授權資料夾關閉`)
      assert.equal(await first.isChecked(), false, '勾選框維持原狀')
    } finally {
      await sw.evaluate(() => void (self.fetch = self.realFetch))
      await pg.close()
    }
  })
  await check('勾選寫回：寫入前確認修改時間與頁面所在的檔案相同，不同、沒有或格式錯誤時不寫入', async () => {
    const run = header =>
      sw.evaluate(
        async ([url, src, header]) => {
          const fh = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('work')).getFileHandle('race.md')
          const { lastModified } = await fh.getFile()
          const orig = self.fetch
          let reads = 0
          self.fetch = async (input, init) => {
            if (String(input) !== url || ++reads > 1) return orig(input, init)
            const value = typeof header === 'number' ? new Date(lastModified + header).toUTCString() : header
            return new Response(src, { headers: value == null ? {} : { 'last-modified': value } })
          }
          try {
            const res = await toggleTask({ line: 2, from: ' ', to: 'x', hash: await Markloupe.sha256(src) }, { url })
            return { status: res.status, file: await (await fh.getFile()).text() }
          } finally {
            self.fetch = orig
          }
        },
        [raceUrl, raceSrc, header],
      )
    for (const [name, header, status] of [
      ['較舊', -5000, 'no-root'],
      ['較新', 5000, 'no-root'],
      ['沒有', null, 'no-mtime'],
      ['格式錯誤', 'yesterday', 'no-mtime'],
      ['相同（只精確到秒）', 0, 'ok'],
    ]) {
      await opfs.write('race.md', raceSrc)
      assert.deepEqual(await run(header), { status, file: status === 'ok' ? raceSrc.replace('[ ]', '[x]') : raceSrc }, name)
    }
  })
  await check('勾選寫回：放棄寫入別處的副本時，頁面重新讀取自己的檔案，不顯示副本的內容', async () => {
    // 頁面所在的檔案固定是 raceSrc；授權的 OPFS 檔案是內容與修改時間相同的副本，寫入途中被存檔
    await opfs.write('race.md', raceSrc)
    const pg = await openDoc(raceUrl)
    await sw.evaluate(
      async ([url, src]) => {
        const fh = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('work')).getFileHandle('race.md')
        const { lastModified } = await fh.getFile()
        self.copyFetch = self.fetch
        self.fetch = async (input, init) => (String(input) === url ? new Response(src, { headers: { 'last-modified': new Date(lastModified).toUTCString() } }) : self.copyFetch(input, init))
        const { sha256 } = Markloupe
        Markloupe.sha256 = async text => {
          Markloupe.sha256 = sha256
          const w = await fh.createWritable()
          await w.write(src + '\n只在副本的內容\n')
          await w.close()
          return sha256(text)
        }
      },
      [raceUrl, raceSrc],
    )
    try {
      await pg.locator('input.ml-task-box').first().click()
      await pg.waitForFunction(() => document.querySelector('.ml-toast.show')?.textContent.includes('其他地方修改'))
      assert.ok(!(await pg.locator('.markdown-body').textContent()).includes('只在副本的內容'))
      assert.equal((await opfs.read('race.md')).text, raceSrc + '\n只在副本的內容\n', '副本的存檔保留')
      // 再點一次：副本的內容已不同，不寫入
      await pg.locator('input.ml-task-box').first().click()
      await pg.waitForFunction(() => document.querySelector('.ml-toast.show')?.textContent.includes('尚未授權'))
    } finally {
      await sw.evaluate(() => void (self.fetch = self.copyFetch))
      await pg.close()
    }
  })
  await check('勾選寫回：連續勾選，每次都以最新的修改時間確認', async () => {
    await opfs.write('race.md', raceSrc)
    const pg = await openDoc(raceUrl)
    try {
      for (const [i, prefix] of ['已勾選', '已取消勾選', '已勾選'].entries()) {
        if (i) await pg.waitForTimeout(1100) // 修改時間換到下一秒
        await pg.evaluate(() => document.querySelector('.ml-toast')?.classList.remove('show'))
        await pg.locator('input.ml-task-box').first().click()
        await pg.waitForFunction(t => document.querySelector('.ml-toast.show')?.textContent.startsWith(t), prefix, { timeout: 5000 })
      }
      assert.equal((await opfs.read('race.md')).text, raceSrc.replace('[ ]', '[x]'))
    } finally {
      await pg.close()
    }
  })
  await check('勾選寫回：寫入還沒完成就按列印，衝突的重新載入延到列印之後，讀最後存檔的內容（自動更新關閉時也是）', async () => {
    const doc = extra => `# 列印與勾選\n\n- [ ] 任務\n\n${'填充\n\n'.repeat(150)}![慢](http://127.0.0.1:${port}/slow.png)\n${extra}`
    for (const [name, conflict] of [['衝突', true], ['成功', false]]) {
      await opfs.write('race.md', doc(''))
      const pg = await openDoc(raceUrl)
      // 寫回的請求停 1 秒，期間按下列印
      await sw.evaluate(() => {
        const { sha256 } = Markloupe
        Markloupe.sha256 = async text => {
          Markloupe.sha256 = sha256
          await new Promise(r => setTimeout(r, 1000))
          return sha256(text)
        }
      })
      try {
        await pg.evaluate(() => addEventListener('beforeprint', () => (window.mlSnap = [document.querySelector('.markdown-body').textContent, document.querySelector('.ml-task-box').checked])))
        if (conflict) await opfs.write('race.md', doc('\n第一次存檔\n'))
        await pg.locator('input.ml-task-box').click()
        await pg.click('.ml-tool-print')
        await pg.click('.ml-menu-item:has-text("列印全部")')
        await pg.waitForTimeout(1500)
        if (conflict) await opfs.write('race.md', doc('\n第二次存檔\n'))
        await pg.waitForFunction(() => !document.querySelector('.ml-tool-print').disabled, null, { timeout: 12000 })
        const [text, checked] = await pg.evaluate(() => window.mlSnap)
        assert.ok(!text.includes('存檔'), `${name}：等待期間沒有重繪`)
        assert.equal(checked, !conflict, name)
        if (conflict) await pg.waitForFunction(() => document.querySelector('.markdown-body').textContent.includes('第二次存檔'), null, { timeout: 5000 })
        assert.equal((await opfs.read('race.md')).text, conflict ? doc('\n第二次存檔\n') : doc('').replace('[ ]', '[x]'), name)
      } finally {
        await pg.close()
      }
    }
  })
  await check('勾選寫回：無法確認寫入位置的通知，與列印等待的通知並存，直到各自關閉；窄視窗與長檔名時按鈕仍在畫面內', async () => {
    const name = `同名副本${'a'.repeat(86)}.md`
    const src = `# 通知\n\n- [ ] 任務\n\n${'填充\n\n'.repeat(150)}![慢](http://127.0.0.1:${port}/slow.png)\n`
    await opfs.write(name, src)
    const url = pathToFileURL(join(taskDir, name)).href
    const pg = await openDoc(url)
    // 頁面所在的檔案一直是原內容；寫回的結果延後 1.2 秒，在列印等待期間才回來
    await sw.evaluate(
      async ([url, src, name]) => {
        const { lastModified } = await (await (await (await navigator.storage.getDirectory()).getDirectoryHandle('work')).getFileHandle(name)).getFile()
        self.copyFetch = self.fetch
        self.fetch = async (input, init) => (String(input) === url ? new Response(src, { headers: { 'last-modified': new Date(lastModified).toUTCString() } }) : self.copyFetch(input, init))
        const { sha256 } = Markloupe
        Markloupe.sha256 = async text => {
          Markloupe.sha256 = sha256
          await new Promise(r => setTimeout(r, 1200))
          return sha256(text)
        }
      },
      [url, src, name],
    )
    try {
      await pg.evaluate(() => addEventListener('beforeprint', () => (window.mlPrinted = true)))
      await pg.setViewportSize({ width: 420, height: 800 })
      await pg.locator('input.ml-task-box').click()
      await pg.click('.ml-tool-print')
      await pg.click('.ml-menu-item:has-text("列印全部")')
      const warn = pg.locator('.ml-notice', { hasText: '無法確認' })
      const wait = pg.locator('.ml-notice', { hasText: '正在準備列印' })
      await warn.waitFor({ timeout: 5000 })
      assert.equal(await wait.isVisible(), true, '寫回的通知不蓋掉列印的')
      const out = await pg.evaluate(() => [...document.querySelectorAll('.ml-notice, .ml-notice > *')].filter(el => {
        const r = el.getBoundingClientRect()
        return r.left < 0 || r.right > innerWidth || el.scrollWidth > el.clientWidth + 1
      }).map(el => el.textContent.slice(0, 20)))
      assert.deepEqual(out, [], '文字與按鈕都在視窗內')
      await wait.locator('button:text("取消")').click()
      await pg.waitForFunction(() => !document.querySelector('.ml-tool-print').disabled)
      assert.equal(await pg.evaluate(() => window.mlPrinted), undefined, '取消後不列印')
      assert.equal(await warn.isVisible(), true, '取消列印後仍看得到寫回的通知')
      await warn.locator('button:text("關閉")').click()
      assert.equal(await pg.locator('.ml-notice').count(), 0)
      // 短暫提示也要容得下長路徑
      await pg.evaluate(() => scrollTo(0, 0))
      await pg.click('.ml-tool-copy')
      await pg.click('.ml-menu-item:has-text("複製位置")')
      const fits = await pg.waitForFunction(() => {
        const el = document.querySelector('.ml-toast.show')
        return el && { fits: el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth }
      })
      assert.deepEqual(await fits.jsonValue(), { fits: true })
    } finally {
      await sw.evaluate(() => void (self.fetch = self.copyFetch))
      await pg.close()
    }
  })
  await check('通知：短視窗裡取消列印的按鈕一直看得到，其他按鈕捲動後按得到（中英文、兩種出現順序）', async () => {
    try {
      for (const [lang, letters, height, warnFirst, keyboard] of [
        ['en', 86, 320, true, false],
        ['en', 170, 300, true, true],
        ['zh_TW', 170, 300, false, false],
        ['en', 170, 200, false, true],
      ]) {
        const label = `${lang} ${letters} 個字母，高 ${height}，${warnFirst ? '先警告' : '先列印'}`
        await sw.evaluate(uiLang => Markloupe.saveSettings({ uiLang }), lang)
        const name = `samecopy-${'a'.repeat(letters)}.md`
        const src = `# 通知\n\n- [ ] 任務\n\n${'填充\n\n'.repeat(150)}![慢](http://127.0.0.1:${port}/slow.png)\n`
        await opfs.write(name, src)
        const pg = await openDoc(pathToFileURL(join(taskDir, name)).href)
        // 回報無法確認寫入的檔案；先列印時延後回報，在等待列印的期間才顯示
        await sw.evaluate(
          ([path, wait]) => {
            self.realToggle = HANDLERS['toggle-task']
            HANDLERS['toggle-task'] = async () => {
              await new Promise(r => setTimeout(r, wait))
              return { status: 'unverified', path }
            }
          },
          [`work/${name}`, warnFirst ? 0 : 1000],
        )
        try {
          await pg.evaluate(() => addEventListener('beforeprint', () => (window.mlPrinted = true)))
          await pg.setViewportSize({ width: 420, height })
          const warn = pg.locator('.ml-notice').filter({ hasNot: pg.locator('button:nth-of-type(1):last-child') })
          const wait = pg.locator('.ml-notice').filter({ has: pg.locator('button:nth-of-type(1):last-child') })
          await pg.locator('input.ml-task-box').click()
          if (warnFirst) await warn.waitFor()
          // 先把警告捲到最下面，之後出現的列印通知仍要看得到
          if (warnFirst) await pg.locator('.ml-notices').evaluate(el => (el.scrollTop = el.scrollHeight))
          await pg.click('.ml-tool-print')
          await pg.locator('.ml-menu-item').first().click()
          await wait.waitFor()
          await warn.waitFor()
          // 依畫面座標操作：Playwright 的 click 會自己捲動，測不出使用者按不按得到
          const center = loc =>
            loc.evaluate(el => {
              const r = el.getBoundingClientRect()
              const [x, y] = [r.x + r.width / 2, r.y + r.height / 2]
              return document.elementFromPoint(x, y) === el && r.top >= 0 && r.bottom <= innerHeight ? [x, y] : null
            })
          const cancelAt = await center(wait.locator('button'))
          assert.ok(cancelAt, `${label}：取消列印不必捲動就看得到`)
          const close = warn.locator('button').last()
          if (keyboard) {
            await wait.locator('button').focus()
            await pg.keyboard.press('Tab')
            await pg.keyboard.press('Tab')
            assert.equal(await close.evaluate(el => el === document.activeElement), true, label)
          } else {
            await pg.mouse.move(210, 150)
            await pg.mouse.wheel(0, 2000)
            await pg.waitForTimeout(300)
          }
          const closeAt = await center(close)
          assert.ok(closeAt, `${label}：警告的按鈕捲動後看得到`)
          if (keyboard) {
            await pg.keyboard.press('Shift+Tab')
            await pg.keyboard.press('Shift+Tab')
            await pg.keyboard.press('Enter')
          } else {
            await pg.mouse.move(210, 150)
            await pg.mouse.wheel(0, -2000)
            await pg.waitForTimeout(300)
            await pg.mouse.click(...cancelAt)
          }
          await pg.waitForFunction(() => !document.querySelector('.ml-tool-print').disabled, null, { timeout: 1000 })
          assert.equal(await pg.evaluate(() => window.mlPrinted), undefined, `${label}：取消後不列印`)
          assert.equal(await pg.locator('.ml-notice').count(), 1, `${label}：警告保留`)
          await pg.mouse.move(210, 100)
          await pg.mouse.wheel(0, 2000)
          await pg.waitForTimeout(300)
          await pg.mouse.click(...(await center(close)))
          assert.equal(await pg.locator('.ml-notice').count(), 0, label)
          // 沒有通知時不擋住文件
          assert.equal(await pg.evaluate(() => !!document.elementFromPoint(210, 60).closest('.ml-notices')), false)
        } finally {
          await sw.evaluate(() => void (HANDLERS['toggle-task'] = self.realToggle))
          await pg.close()
        }
      }
    } finally {
      await sw.evaluate(() => Markloupe.saveSettings({ uiLang: 'zh_TW' }))
    }
  })
  await check('通知：短視窗裡與底部的短暫提示不重疊，兩邊的按鈕都按得到（兩種出現順序）', async () => {
    for (const [height, noticeFirst] of [
      [200, true],
      [200, false],
      [300, true],
    ]) {
      const label = `高 ${height}，${noticeFirst ? '先通知' : '先短暫提示'}`
      const pg = await openDoc()
      try {
        await pg.setViewportSize({ width: 420, height })
        const steps = [
          `Markloupe.notice('這個檔案目前不是 UTF-8 編碼，畫面保留先前的內容', [{ label: '重新載入', fn() {} }, { label: '關閉', fn: close => close() }])`,
          `Markloupe.toast('此檔案所在的資料夾尚未授權寫回'.repeat(4), [{ label: '授權資料夾', fn() {} }], 60000)`,
        ]
        for (const step of noticeFirst ? steps : steps.reverse()) await inContentScript(pg, step)
        await pg.waitForTimeout(300)
        const rect = sel => pg.locator(sel).evaluate(el => el.getBoundingClientRect().toJSON())
        const [notices, toast] = [await rect('.ml-notices'), await rect('.ml-toast')]
        assert.ok(notices.bottom <= toast.top && notices.top >= 0 && toast.bottom <= height, `${label}：${JSON.stringify([notices, toast])}`)
        // 以滾輪捲到底後，依畫面座標確認按得到：Playwright 的 click 會自己捲動
        const press = async (area, button) => {
          const r = await rect(area)
          await pg.mouse.move(r.x + r.width / 2, r.y + r.height / 2)
          await pg.mouse.wheel(0, 2000)
          await pg.waitForTimeout(300)
          const at = await button.evaluate(el => {
            const r = el.getBoundingClientRect()
            const [x, y] = [r.x + r.width / 2, r.y + r.height / 2]
            return document.elementFromPoint(x, y) === el ? [x, y] : null
          })
          assert.ok(at, `${label}：${await button.textContent()}`)
          await pg.mouse.click(...at)
        }
        const full = await pg.locator('.ml-notice').evaluate(el => el.getBoundingClientRect().height)
        await press('.ml-toast', pg.locator('.ml-toast button'))
        // 短暫提示收起後，空間還給通知
        await until(async () => (await rect('.ml-notices')).height >= full, 2000)
        await press('.ml-notices', pg.locator('.ml-notice button').last())
        assert.equal(await pg.locator('.ml-notice').count(), 0, label)
      } finally {
        await pg.close()
      }
    }
  })
  await check('勾選寫回：衝突時依實際讀到的內容更新與提示；讀到 Big5 或空檔時保留畫面，不說已重新載入', async () => {
    const src = '# 衝突\n\n- [ ] 任務\n\n原本的內文\n'
    const big5 = [...Buffer.from('# T\n\n- [ ] '), 0xa4, 0xa4, 0x0a]
    const utf8 = [...Buffer.from(src + '\n新的段落\n')]
    const kept = '檔案已在其他地方修改，這次勾選未能保留。畫面仍是修改前的內容'
    const reloaded = '檔案已在其他地方修改，已重新載入'
    for (const [name, step, bytes, autoRefresh, message] of [
      ['換掉原檔之前存成 Big5', 'write', big5, 'off', kept],
      ['寫入之後存成 Big5', 'close', big5, 'off', kept],
      ['換掉原檔之前清空', 'write', [], 'off', kept],
      ['寫入之後清空，自動更新開啟', 'close', [], 'local', kept],
      ['換掉原檔之前清空，自動更新開啟', 'write', [], 'local', kept],
      ['換掉原檔之前存成 Big5，自動更新開啟', 'write', big5, 'local', kept],
      ['換掉原檔之前存檔', 'write', utf8, 'off', reloaded],
      ['寫入之後存檔', 'close', utf8, 'off', reloaded],
    ]) {
      await opfs.write('race.md', src)
      await sw.evaluate(autoRefresh => Markloupe.saveSettings({ autoRefresh }), autoRefresh)
      const pg = await openDoc(raceUrl)
      // 在寫入的這一步之後，模擬編輯器另存
      await sw.evaluate(
        ([step, bytes]) => {
          const proto = FileSystemWritableFileStream.prototype
          const real = proto[step]
          proto[step] = async function (...args) {
            proto[step] = real
            await real.apply(this, args)
            const fh = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('work')).getFileHandle('race.md')
            const w = await fh.createWritable()
            await w.write(new Uint8Array(bytes))
            await w.close()
          }
        },
        [step, bytes],
      )
      try {
        const text = () => pg.locator('.markdown-body').textContent()
        await pg.locator('input.ml-task-box').click()
        const toast = await (await pg.waitForSelector('.ml-toast.show')).textContent()
        assert.ok(toast.startsWith(message), `${name}：${toast}`)
        const onDisk = () => sw.evaluate(async () => {
          const fh = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('work')).getFileHandle('race.md')
          return Array.from(new Uint8Array(await (await fh.getFile()).arrayBuffer()))
        })
        assert.deepEqual(await onDisk(), bytes, `${name}：保留編輯器存的內容`)
        assert.equal((await text()).includes('新的段落'), bytes === utf8, name)
        assert.ok(!(await text()).includes('\ufffd'), `${name}：沒有亂碼`)
        if (bytes !== utf8) assert.ok((await text()).includes('原本的內文'), name)
        if (!bytes.length && autoRefresh === 'local') {
          // 自動更新的通知出現後，「重新載入」只留通知上的那一個；通知開著時再點一次也不重複
          await pg.mouse.move(0, 0)
          await pg.locator('.ml-notice', { hasText: '目前是空的' }).waitFor()
          const state = () => pg.evaluate(() => [document.querySelector('.ml-toast.show span')?.textContent, document.querySelectorAll('.ml-toast button').length])
          assert.deepEqual(await state(), [kept, 0], name)
          await pg.evaluate(() => (document.querySelector('.ml-toast span').textContent = ''))
          await pg.locator('input.ml-task-box').click()
          await until(async () => (await state())[0] === kept, 5000)
          assert.deepEqual(await state(), [kept, 0], `${name}：再點一次`)
          // 關閉通知之後，提示要有「重新載入」
          await pg.locator('.ml-notice button').last().click()
          await pg.locator('input.ml-task-box').click()
          await until(async () => (await state())[1] === 1, 5000)
        }
        if (bytes === big5) {
          await pg.locator('input.ml-task-box').click()
          await pg.waitForFunction(() => document.querySelector('.ml-toast.show')?.textContent.includes('不是 UTF-8'))
          assert.deepEqual(await onDisk(), bytes, `${name}：再點一次也不寫入`)
        }
        if (name === '換掉原檔之前存成 Big5') {
          // 提示的按鈕：由瀏覽器重新載入整頁
          writeFileSync(join(taskDir, 'race.md'), Buffer.from(bytes))
          await pg.reload()
          await pg.waitForSelector('input.ml-task-box')
          assert.equal(await pg.locator('input.ml-task-box').getAttribute('data-ml-readonly'), 'taskNotUtf8')
        }
        if (name === '換掉原檔之前清空') {
          await opfs.write('race.md', '# 重新載入後\n')
          await pg.locator('.ml-toast-btn').click()
          await pg.waitForFunction(() => document.querySelector('.markdown-body')?.textContent.includes('重新載入後'))
        }
      } finally {
        await pg.close()
        await sw.evaluate(() => Markloupe.saveSettings({ autoRefresh: 'off' }))
      }
    }
  })
  await check('勾選寫回：衝突後還在重新讀取時又點了別的任務，畫面、磁碟與列印的勾選狀態一致', async () => {
    const src = '# 連點\n\n- [ ] 甲\n- [ ] 乙\n'
    for (const autoRefresh of ['off', 'local']) {
      for (const second of [0, 1]) {
        const label = `自動更新 ${autoRefresh}，第二次點第 ${second + 1} 項`
        await opfs.write('race.md', src)
        await sw.evaluate(autoRefresh => Markloupe.saveSettings({ autoRefresh }), autoRefresh)
        const pg = await openDoc(raceUrl)
        const state = () => pg.evaluate(() => [...document.querySelectorAll('.ml-task-box')].map(b => b.checked))
        const disk = async () => [...(await opfs.read('race.md')).text.matchAll(/- \[(.)\]/g)].map(m => m[1] === 'x')
        // 第一次寫入途中，同一份原文被重新存檔，造成衝突；衝突後第一次讀取一回來就停住後面的讀取
        await sw.evaluate(src => {
          const proto = FileSystemWritableFileStream.prototype
          const { write } = proto
          proto.write = async function (data) {
            proto.write = write
            await write.call(this, data)
            const fh = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('work')).getFileHandle('race.md')
            await new Promise(r => setTimeout(r, 20))
            const w = await fh.createWritable()
            await w.write(src)
            await w.close()
          }
          self.realToggle = HANDLERS['toggle-task']
          self.realReadSelf = HANDLERS['read-self']
          self.rereads = 0
          let release
          const released = new Promise(r => (release = r))
          self.releaseReads = release
          let conflicted = false
          HANDLERS['toggle-task'] = async (...args) => {
            const res = await self.realToggle(...args)
            if (res.status === 'conflict') conflicted = true
            return res
          }
          HANDLERS['read-self'] = async (...args) => {
            if (conflicted && ++self.rereads > 1) await released
            return self.realReadSelf(...args)
          }
        }, src)
        try {
          await pg.evaluate(() => addEventListener('beforeprint', () => (window.mlSnap = [...document.querySelectorAll('.ml-task-box')].map(b => b.checked))))
          await pg.locator('.ml-task-box').first().click()
          for (let i = 0; i < 100 && (await sw.evaluate(() => self.rereads)) < 1; i++) await pg.waitForTimeout(20)
          await pg.locator('.ml-task-box').nth(second).click()
          await pg.waitForTimeout(300)
          await sw.evaluate(() => self.releaseReads())
          await pg.waitForTimeout(500)
          assert.deepEqual(await state(), await disk(), `${label}：畫面與磁碟相同`)
          // 顯示的提示要對得上狀態：說已存檔就真的有勾選，說要再點就能再點
          const toast = await pg.locator('.ml-toast.show').textContent()
          assert.equal(toast.startsWith('已勾選並存檔'), (await disk()).includes(true), `${label}：${toast}`)
          await pg.waitForTimeout(1100)
          assert.deepEqual(await state(), await disk(), `${label}：之後也相同`)
          if (!(await disk())[second]) {
            await pg.locator('.ml-task-box').nth(second).click()
            await pg.waitForFunction(() => document.querySelector('.ml-toast.show')?.textContent.startsWith('已勾選'))
          }
          assert.deepEqual(await disk(), second ? [false, true] : [true, false], label)
          await pg.click('.ml-tool-print')
          await pg.click('.ml-menu-item:has-text("列印全部")')
          await pg.waitForFunction(() => window.mlSnap)
          assert.deepEqual(await pg.evaluate(() => window.mlSnap), await disk(), `${label}：列印`)
        } finally {
          await sw.evaluate(() => {
            self.releaseReads()
            HANDLERS['toggle-task'] = self.realToggle
            HANDLERS['read-self'] = self.realReadSelf
            return Markloupe.saveSettings({ autoRefresh: 'off' })
          })
          await pg.close()
        }
      }
    }
  })
  await check('勾選寫回：衝突後重新讀取時檔案才存到一半，之後是 Big5、空檔或讀取失敗的不採用那一半', async () => {
    const src = '# 分段\n\n- [ ] 任務\n\n原本的內文\n'
    const half = [...Buffer.from('# Half\n\n- [ ] ')]
    for (const [name, next, message] of [
      ['Big5', [...half, 0xa4, 0xa4, 0x0a], '檔案已在其他地方修改，這次勾選未能保留'],
      ['空檔', [], '檔案已在其他地方修改，這次勾選未能保留'],
      ['讀取失敗', null, '檔案已在其他地方修改，這次勾選未能保留'],
      ['完整的內容', [...Buffer.from('# Half\n\n- [ ] 新的任務\n')], '檔案已在其他地方修改，已重新載入'],
    ]) {
      await opfs.write('race.md', src)
      const pg = await openDoc(raceUrl)
      await opfs.write('race.md', src + '\n別處的修改\n')
      // 點擊時背景程式先讀一次比對；之後頁面重新讀取，第一次讀到一半的內容
      await sw.evaluate(
        ([url, half, next]) => {
          self.realFetch = self.fetch
          let reads = 0
          self.fetch = async (input, init) => {
            if (String(input) !== url || ++reads < 2) return self.realFetch(input, init)
            const bytes = reads === 2 ? half : next
            if (!bytes) throw new TypeError('Failed to fetch')
            return new Response(new Uint8Array(bytes))
          }
        },
        [raceUrl, half, next],
      )
      try {
        await pg.locator('input.ml-task-box').click()
        const toast = await (await pg.waitForSelector('.ml-toast.show')).textContent()
        assert.ok(toast.startsWith(message), `${name}：${toast}`)
        const text = await pg.locator('.markdown-body').textContent()
        assert.equal(text.includes('原本的內文'), name !== '完整的內容', `${name}：保留完整的畫面`)
        assert.equal(text.includes('新的任務'), name === '完整的內容', name)
      } finally {
        await sw.evaluate(() => void (self.fetch = self.realFetch))
        await pg.close()
      }
    }
  })
  await check('勾選寫回：衝突後保留畫面的提示，檔案存回畫面上的內容時收起', async () => {
    const src = '# 提示\n\n- [ ] 任務\n\n原本的內文\n'
    const same = [...Buffer.from(src)]
    const big5 = [...Buffer.from('# T\n\n- [ ] '), 0xa4, 0xa4, 0x0a]
    const interval = await sw.evaluate(async () => (await Markloupe.loadSettings()).refreshInterval)
    await opfs.write('race.md', src)
    await sw.evaluate(() => Markloupe.saveSettings({ autoRefresh: 'local', refreshInterval: 300 }))
    const pg = await openDoc(raceUrl)
    // 頁面讀到 self.mlBytes：點擊前是畫面上的內容，背景程式處理完勾選後是 Big5。背景程式處理勾選時讀到檔案實際的內容
    await sw.evaluate(
      ([url, same, big5]) => {
        self.realFetch = self.fetch
        self.realToggle = HANDLERS['toggle-task']
        self.mlBytes = same
        let toggling = false
        HANDLERS['toggle-task'] = async (...args) => {
          toggling = true
          try {
            return await self.realToggle(...args)
          } finally {
            toggling = false
            self.mlBytes = big5
          }
        }
        self.fetch = async (input, init) => (String(input) !== url || toggling ? self.realFetch(input, init) : new Response(new Uint8Array(self.mlBytes)))
      },
      [raceUrl, same, big5],
    )
    try {
      await opfs.write('race.md', src + '\n別處的修改\n')
      await pg.locator('input.ml-task-box').click()
      const toast = await (await pg.waitForSelector('.ml-toast.show')).textContent()
      assert.ok(toast.startsWith('檔案已在其他地方修改，這次勾選未能保留'), toast)
      await sw.evaluate(same => void (self.mlBytes = same), same)
      // 不收起的話，提示會顯示 8 秒
      await pg.waitForFunction(() => !document.querySelector('.ml-toast.show'), null, { timeout: 2500 })
      assert.ok((await pg.locator('.markdown-body').textContent()).includes('原本的內文'))
    } finally {
      await sw.evaluate(interval => {
        self.fetch = self.realFetch
        HANDLERS['toggle-task'] = self.realToggle
        return Markloupe.saveSettings({ autoRefresh: 'off', refreshInterval: interval })
      }, interval)
      await pg.close()
    }
  })
  await check('勾選寫回：勾選換掉畫面的內容時，收起檔案不是 UTF-8 的提示', async () => {
    const src = '# 提示\n\n- [ ] 任務\n\n原本的內文\n'
    const big5 = [...Buffer.from('# T\n\n- [ ] '), 0xa4, 0xa4, 0x0a]
    const interval = await sw.evaluate(async () => (await Markloupe.loadSettings()).refreshInterval)
    for (const [name, disk, message] of [
      ['寫入成功', src, '已勾選'],
      ['衝突後重新讀取到新的內容', src + '\n別處的修改\n', '檔案已在其他地方修改，已重新載入'],
    ]) {
      await opfs.write('race.md', src)
      await sw.evaluate(() => Markloupe.saveSettings({ autoRefresh: 'local', refreshInterval: 300 }))
      const pg = await openDoc(raceUrl)
      try {
        const n = await notUtf8Notice(pg)
        const since = Date.now()
        await sw.evaluate(async bytes => {
          const fh = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('work')).getFileHandle('race.md')
          const w = await fh.createWritable()
          await w.write(new Uint8Array(bytes))
          await w.close()
        }, big5)
        await n.after(since, name)
        // 以分頁在背景讓自動更新停下來：之後只有勾選會換掉畫面的內容
        await inContentScript(pg, `Object.defineProperty(document, 'hidden', { get: () => true, configurable: true })`)
        await pg.waitForTimeout(500)
        await opfs.write('race.md', disk)
        await pg.locator('input.ml-task-box').click()
        const toast = await (await pg.waitForSelector('.ml-toast.show')).textContent()
        assert.ok(toast.startsWith(message), `${name}：${toast}`)
        assert.equal(await n.shown(), 0, name)
      } finally {
        await sw.evaluate(interval => Markloupe.saveSettings({ autoRefresh: 'off', refreshInterval: interval }), interval)
        await pg.close()
      }
    }
  })
  await check('勾選寫回：開頁時讀取失敗或讀到一半，不說成不是 UTF-8，讀得到之後就能勾選；真正的 Big5 維持唯讀', async () => {
    const src = '# 讀取\n\n- [ ] 任務\n'
    const cut = [...Buffer.from(src).subarray(0, -2)] // 停在「務」的中間
    const big5 = [...Buffer.from('# T\n\n- [ ] '), 0xa4, 0xa4, 0x0a]
    const written = src.replace('[ ]', '[x]')
    // reads：頁面依序讀到的結果，用完後讀實際的檔案。fail：讀取失敗；lost：背景程式讀到了，但頁面沒收到
    for (const [name, reads, autoRefresh, first, result] of [
      ['讀取失敗，自動更新開啟', ['fail'], 'local', 'taskUnreadable', '已勾選'],
      ['背景程式的回應沒收到，自動更新開啟', ['lost'], 'local', 'taskUnreadable', '已勾選'],
      ['讀到一半，自動更新開啟', [cut], 'local', 'taskNotUtf8', '已勾選'],
      ['讀取失敗，自動更新關閉', ['fail'], 'off', 'taskUnreadable', '已勾選'],
      ['讀到一半，自動更新關閉', [cut], 'off', 'taskNotUtf8', '已勾選'],
      ['一直讀取失敗', Array(50).fill('fail'), 'local', 'taskUnreadable', '暫時讀不到這個檔案'],
      ['一直是 Big5', Array(50).fill(big5), 'local', 'taskNotUtf8', '此檔案不是 UTF-8'],
      ['先讀取失敗，之後是 Big5', ['fail', ...Array(50).fill(big5)], 'local', 'taskUnreadable', '此檔案不是 UTF-8'],
    ]) {
      await opfs.write('race.md', src)
      await sw.evaluate(autoRefresh => Markloupe.saveSettings({ autoRefresh }), autoRefresh)
      await sw.evaluate(
        ([url, reads]) => {
          self.realFetch = self.fetch
          self.realReadSelf = HANDLERS['read-self']
          let lost = false
          self.fetch = async (input, init) => {
            const next = String(input) === url ? reads.shift() : undefined
            if (next === 'fail') throw new TypeError('Failed to fetch')
            lost = next === 'lost'
            return Array.isArray(next) ? new Response(new Uint8Array(next)) : self.realFetch(input, init)
          }
          HANDLERS['read-self'] = async (...args) => {
            const res = await self.realReadSelf(...args)
            if (!lost) return res
            throw new Error('lost')
          }
        },
        [raceUrl, reads],
      )
      const pg = await openDoc(raceUrl)
      try {
        const box = pg.locator('input.ml-task-box')
        if (autoRefresh === 'off') assert.equal(await box.getAttribute('data-ml-readonly'), first, name)
        else await pg.waitForTimeout(2500)
        const now = await box.getAttribute('data-ml-readonly')
        if (result === '已勾選' && autoRefresh === 'local') assert.equal(now, null, `${name}：自動更新讀到後可勾選`)
        if (result === '暫時讀不到這個檔案') assert.equal(now, 'taskUnreadable', name)
        if (result === '此檔案不是 UTF-8') assert.equal(now, 'taskNotUtf8', name)
        await box.click()
        const toast = await (await pg.waitForSelector('.ml-toast.show')).textContent()
        assert.ok(toast.startsWith(result), `${name}：${toast}`)
        assert.equal((await opfs.read('race.md')).text, result === '已勾選' ? written : src, name)
        assert.equal(await box.isChecked(), result === '已勾選', name)
      } finally {
        await sw.evaluate(() => {
          self.fetch = self.realFetch
          HANDLERS['read-self'] = self.realReadSelf
          return Markloupe.saveSettings({ autoRefresh: 'off' })
        })
        await pg.close()
      }
    }
    // 瀏覽器會把 \r\n 與單獨的 \r 換成 \n：檔案沒有變動時不說成已修改，也不標示改動
    for (const eol of ['\r\n', '\r']) {
      for (const autoRefresh of ['off', 'local']) {
        const name = `${JSON.stringify(eol)}，自動更新 ${autoRefresh}`
        const text = `# 換行\n\n- [ ] 任務\n\n內文\n`.replaceAll('\n', eol)
        await opfs.write('race.md', text)
        await sw.evaluate(
          ([url, autoRefresh]) => {
            self.realFetch = self.fetch
            let failed = false
            self.fetch = async (input, init) => {
              if (String(input) !== url || failed) return self.realFetch(input, init)
              failed = true
              throw new TypeError('Failed to fetch')
            }
            return Markloupe.saveSettings({ autoRefresh })
          },
          [raceUrl, autoRefresh],
        )
        const pg = await openDoc(raceUrl)
        try {
          if (autoRefresh === 'local') await pg.waitForFunction(() => !document.querySelector('.ml-task-box').dataset.mlReadonly, null, { timeout: 4000 })
          await pg.locator('input.ml-task-box').click()
          const toast = await (await pg.waitForSelector('.ml-toast.show')).textContent()
          assert.ok(toast.startsWith('已勾選'), `${name}：${toast}`)
          assert.equal((await opfs.read('race.md')).text, text.replace('[ ]', '[x]'), name)
          assert.equal(await pg.locator('.markdown-body [class*="ml-change"]').count(), 0, `${name}：沒有改動標記`)
        } finally {
          await sw.evaluate(() => {
            self.fetch = self.realFetch
            return Markloupe.saveSettings({ autoRefresh: 'off' })
          })
          await pg.close()
        }
      }
    }
    // 開著的 Big5 文件改存成 UTF-8，自動更新關閉：點擊時重新讀取，內容不同就先重新載入
    const file = join(taskDir, 'race.md')
    writeFileSync(file, Buffer.from(big5))
    await sw.evaluate(async b => {
      const w = await (await (await (await navigator.storage.getDirectory()).getDirectoryHandle('work')).getFileHandle('race.md')).createWritable()
      await w.write(new Uint8Array(b))
      await w.close()
    }, big5)
    const pg = await openDoc(raceUrl)
    try {
      await opfs.write('race.md', src)
      await pg.locator('input.ml-task-box').click()
      await pg.waitForFunction(() => document.querySelector('.ml-toast.show')?.textContent === '已重新讀取檔案，請確認後再點一次')
      assert.equal((await opfs.read('race.md')).text, src)
      await pg.locator('input.ml-task-box').click()
      await pg.waitForFunction(() => document.querySelector('.ml-toast.show')?.textContent.startsWith('已勾選'))
      assert.equal((await opfs.read('race.md')).text, written)
    } finally {
      await pg.close()
    }
  })
  await check('勾選寫回：頁面採用寫入後或衝突時的內容後，檔案立即被改回原狀，自動更新仍讀到變更', async () => {
    for (const status of ['ok', 'conflict']) {
      await opfs.write('race.md', raceSrc)
      const r = await sw.evaluate(
        async ([url, src, want]) => {
          const fh = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('work')).getFileHandle('race.md')
          const save = async text => {
            const w = await fh.createWritable()
            await w.write(text)
            await w.close()
          }
          const sender = { url, tab: { id: -1 }, frameId: 0 }
          const poll = () => HANDLERS['read-self']({ ifChanged: true }, sender)
          await poll()
          if (want === 'conflict') await save(src + '\n別處的修改\n')
          const res = await toggleTask({ line: 2, from: ' ', to: 'x', hash: await Markloupe.sha256(src) }, sender)
          if (want === 'conflict') await HANDLERS['read-self']({}, sender) // 頁面在衝突後重新讀取
          await save(src)
          return { status: res.status, next: await poll() }
        },
        [raceUrl, raceSrc, status],
      )
      assert.deepEqual(r, { status, next: { text: raceSrc } })
    }
  })
  await check('勾選寫回：保留 CRLF 與 BOM', async () => {
    const cp = await openDoc(pathToFileURL(join(taskDir, 'tasks-crlf.md')).href)
    await cp.locator('.task-list-item', { hasText: '有序清單任務' }).locator('input').click()
    await cp.waitForSelector('.ml-toast.show')
    const r = await opfs.read('tasks-crlf.md')
    assert.equal(r.bom, true)
    assert.equal(r.text.replace(/^\ufeff/, ''), crlfSrc.replace('1. [ ] 有序清單任務', '1. [x] 有序清單任務'))
    await cp.close()
  })
  await check('勾選寫回：單獨的 \\r 換行，寫入點的那一行', async () => {
    const cp = await openDoc(pathToFileURL(join(taskDir, 'cr.md')).href)
    await cp.locator('.task-list-item', { hasText: '一' }).locator('input').click()
    await cp.waitForFunction(() => document.querySelector('.ml-toast.show')?.textContent.startsWith('已勾選'))
    assert.equal((await opfs.read('cr.md')).text, crSrc.replace('- [ ] 一', '- [x] 一'))
    await cp.close()
  })
  await check('勾選寫回：未授權時提示授權', async () => {
    await sw.evaluate(async () => {
      for (const r of await Markloupe.Roots.list()) await Markloupe.Roots.remove(r.id)
    })
    const before = (await opfs.read('tasks.md')).text
    await box('第一項').click()
    await tp.waitForFunction(() => document.querySelector('.ml-toast.show')?.textContent.includes('尚未授權'))
    assert.equal(await tp.locator('.ml-toast-btn:text("授權資料夾")').count(), 1)
    assert.equal((await opfs.read('tasks.md')).text, before)
  })
  await check('勾選寫回：授權的資料夾要重新確認權限（重開 Chrome 之後）時提示前往確認，確認後可寫入', async () => {
    await opfs.setup()
    writeFileSync(join(taskDir, 'tasks.md'), tasksSrc)
    // OPFS 的資料夾一律有權限：模擬 Chrome 重開後的狀態，確認權限前連裡面有哪些檔案都讀不到
    await sw.evaluate(() => {
      const proto = FileSystemDirectoryHandle.prototype
      const real = { getDirectoryHandle: proto.getDirectoryHandle, getFileHandle: proto.getFileHandle }
      const query = FileSystemHandle.prototype.queryPermission
      FileSystemHandle.prototype.queryPermission = async () => 'prompt'
      for (const k of Object.keys(real)) proto[k] = async () => { throw new DOMException('not allowed', 'NotAllowedError') }
      self.confirmRoots = () => {
        FileSystemHandle.prototype.queryPermission = query
        Object.assign(proto, real)
      }
    })
    const pg = await openDoc(pathToFileURL(join(taskDir, 'tasks.md')).href)
    try {
      const click = async expect => {
        await pg.locator('.task-list-item', { hasText: '第一項' }).first().locator('input').click()
        await pg.waitForFunction(() => document.querySelector('.ml-toast.show'))
        assert.equal(await pg.locator('.ml-toast.show').textContent(), expect)
      }
      await click('需要重新確認「work」的存取權限前往確認')
      await sw.evaluate(() => self.confirmRoots())
      assert.equal((await opfs.read('tasks.md')).text, tasksSrc, '確認前不寫入')
      await pg.evaluate(() => document.querySelector('.ml-toast').classList.remove('show'))
      await click('已勾選並存檔復原')
      assert.equal((await opfs.read('tasks.md')).text, tasksSrc.replace('- [ ] 第一項', '- [x] 第一項'))
    } finally {
      await pg.close()
      await sw.evaluate(async () => {
        self.confirmRoots()
        for (const r of await Markloupe.Roots.list()) await Markloupe.Roots.remove(r.id)
      })
    }
  })
  await check('勾選寫回：關閉設定後勾選框唯讀，點擊時說明原因', async () => {
    await sw.evaluate(() => Markloupe.saveSettings({ taskWrite: false }))
    try {
    const p2 = await openDoc(pathToFileURL(join(taskDir, 'tasks.md')).href)
    const before = (await opfs.read('tasks.md')).text
    const b = p2.locator('.task-list-item', { hasText: '第一項' }).locator('input')
    assert.equal(await b.getAttribute('data-ml-readonly'), 'taskReadonlyOff')
    const was = await b.isChecked()
    await b.click()
    await p2.waitForFunction(() => document.querySelector('.ml-toast.show')?.textContent === '勾選寫回已關閉，可在 Markloupe 圖示的設定中開啟')
    assert.equal(await b.isChecked(), was, '勾選狀態不變')
    assert.equal((await opfs.read('tasks.md')).text, before, '檔案不變')
    await p2.close()
    } finally {
      await sw.evaluate(() => Markloupe.saveSettings({ taskWrite: true, autoRefresh: 'local' }))
    }
  })
  await check('勾選寫回：非 UTF-8 檔案唯讀，點擊時說明原因', async () => {
    // A4 A4 是 Big5 的「中」，不是合法的 UTF-8
    const big5 = join(taskDir, 'big5.md')
    writeFileSync(big5, Buffer.concat([Buffer.from('# Big5\n\n- [ ] '), Buffer.from([0xa4, 0xa4]), Buffer.from('\n')]))
    const p3 = await openDoc(pathToFileURL(big5).href)
    const b = p3.locator('input.ml-task-box')
    assert.equal(await b.getAttribute('data-ml-readonly'), 'taskNotUtf8')
    await b.click()
    await p3.waitForFunction(() => document.querySelector('.ml-toast.show')?.textContent === '此檔案不是 UTF-8 編碼，無法寫回')
    assert.equal(await b.isChecked(), false)
    await p3.close()
  })
  await check('Big5 檔案：照常渲染，中文不出現替代字元，勾選框唯讀並以滑過提示說明原因', async () => {
    // 使用手動測試的 Big5 檔（真實內容：標題、提示框、清單、表格、任務清單），複製一份避免改到原檔
    const big5 = join(taskDir, 'big5-manual.md')
    copyFileSync(join(root, 'test/manual/02-編碼-Big5.md'), big5)
    const p4 = await openDoc(pathToFileURL(big5).href)
    try {
      const r = await p4.evaluate(() => ({
        h1: document.querySelector('.markdown-body h1')?.dataset.mlText,
        alerts: document.querySelectorAll('.markdown-alert').length,
        items: document.querySelectorAll('.markdown-body li').length,
        tables: document.querySelectorAll('.markdown-body table').length,
        text: document.querySelector('.markdown-body').textContent,
        boxes: Array.from(document.querySelectorAll('input.ml-task-box'), b => [b.dataset.mlReadonly, b.title]),
      }))
      assert.ok(r.h1?.includes('Big5'), `標題：${r.h1}`)
      assert.equal(r.alerts, 2)
      assert.equal(r.tables, 1)
      assert.ok(r.items >= 6, `清單項目 ${r.items}`)
      // UTF-8 解碼失敗時要退回瀏覽器的解碼結果，不能留下 U+FFFD
      assert.equal(r.text.includes('\ufffd'), false, '出現替代字元')
      assert.ok(r.text.includes('繁體中文'), '中文內容')
      assert.equal(r.boxes.length, 4)
      for (const [reason, title] of r.boxes) {
        assert.equal(reason, 'taskNotUtf8')
        assert.equal(title, '此檔案不是 UTF-8 編碼，無法寫回')
      }
    } finally {
      await p4.close()
    }
  })
  await check('勾選寫回：多個授權資料夾都有這個路徑時，寫入內容與頁面相同的那一份；分不出來或只有別處的同名檔案就不寫', async () => {
    // OPFS：<暫存目錄名>/work/tasks.md（與頁面相同）、copy/work/tasks.md（另一份同名檔案）
    // 授權 <暫存目錄名>、<暫存目錄名>/work（巢狀，指向同一個檔案）與 copy/work
    const base = work.split(/[\\/]/).pop()
    writeFileSync(join(taskDir, 'tasks.md'), tasksSrc) // 前面的檢查已把勾選結果同步到實體檔
    // gap：兩份檔案的修改時間是否要在不同的秒
    const setup = (copySrc, onlyCopy = false, gap = false) =>
      sw.evaluate(
        async ([b, a, c, only, gap]) => {
          const top = await navigator.storage.getDirectory()
          for (const n of [b, 'copy']) await top.removeEntry(n, { recursive: true }).catch(() => {})
          const put = async (dir, text) => {
            const w = await (await dir.getFileHandle('tasks.md', { create: true })).createWritable()
            await w.write(text)
            await w.close()
          }
          const baseDir = await top.getDirectoryHandle(b, { create: true })
          const mine = await baseDir.getDirectoryHandle('work', { create: true })
          const other = await (await top.getDirectoryHandle('copy', { create: true })).getDirectoryHandle('work', { create: true })
          const second = async dir => Math.floor((await (await dir.getFileHandle('tasks.md')).getFile()).lastModified / 1000)
          do {
            await put(mine, a)
            if (gap) await new Promise(r => setTimeout(r, 1100))
            await put(other, c)
          } while (!gap && (await second(mine)) !== (await second(other)))
          for (const r of await Markloupe.Roots.list()) await Markloupe.Roots.remove(r.id)
          for (const d of only ? [other] : [baseDir, mine, other]) await Markloupe.Roots.add(d)
        },
        [base, tasksSrc, copySrc, onlyCopy, gap],
      )
    const readOpfs = path =>
      sw.evaluate(async p => {
        let dir = await navigator.storage.getDirectory()
        for (const n of p.slice(0, -1)) dir = await dir.getDirectoryHandle(n)
        return (await (await dir.getFileHandle(p.at(-1))).getFile()).text()
      }, path)
    const click = async (pg, expect) => {
      await pg.locator('.task-list-item', { hasText: '第一項' }).first().locator('input').click()
      await pg.waitForFunction(t => document.querySelector('.ml-toast.show')?.textContent.startsWith(t), expect)
    }
    try {
      await sw.evaluate(b => (self.mockPageDir = [b, 'work']), base)
      const other = tasksSrc.replace('第二項', '另一份檔案')
      await setup(other)
      const p5 = await openDoc(pathToFileURL(join(taskDir, 'tasks.md')).href)
      await click(p5, '已勾選並存檔')
      await p5.close()
      assert.equal(await readOpfs([base, 'work', 'tasks.md']), tasksSrc.replace('- [ ] 第一項', '- [x] 第一項'), '寫入與頁面相同的那一份')
      assert.equal(await readOpfs(['copy', 'work', 'tasks.md']), other, '另一份不動')
      // 兩份內容完全相同：分不出是哪一個檔案，不寫入
      await setup(tasksSrc)
      const p6 = await openDoc(pathToFileURL(join(taskDir, 'tasks.md')).href)
      await click(p6, '多個授權資料夾都有這個檔案')
      await p6.close()
      assert.equal(await readOpfs([base, 'work', 'tasks.md']), tasksSrc)
      assert.equal(await readOpfs(['copy', 'work', 'tasks.md']), tasksSrc)
      // 只授權了別處的同名檔案（copy/work），內容與頁面不同：不寫入，頁面也不換成那份的內容
      await setup(other, true)
      const p7 = await openDoc(pathToFileURL(join(taskDir, 'tasks.md')).href)
      await click(p7, '此檔案所在的資料夾尚未授權')
      assert.equal(await p7.locator('.task-list-item', { hasText: '另一份檔案' }).count(), 0, '頁面維持原內容')
      await p7.close()
      assert.equal(await readOpfs(['copy', 'work', 'tasks.md']), other, '別處的同名檔案不動')
      // 內容相同、修改時間不同：寫入頁面所在的那一份；只授權了別處的那一份時不寫入
      const ticked = tasksSrc.replace('- [ ] 第一項', '- [x] 第一項')
      for (const only of [false, true]) {
        await setup(tasksSrc, only, true)
        const p8 = await openDoc(pathToFileURL(join(taskDir, 'tasks.md')).href)
        await click(p8, only ? '此檔案所在的資料夾尚未授權' : '已勾選並存檔')
        await p8.close()
        assert.equal(await readOpfs([base, 'work', 'tasks.md']), only ? tasksSrc : ticked)
        assert.equal(await readOpfs(['copy', 'work', 'tasks.md']), tasksSrc, '別處的同名檔案不動')
      }
      // 只授權了別處的檔案，內容與修改時間（秒）都相同：寫入前分不出來，寫入後提示檢查，不再寫第二次
      await setup(tasksSrc, true)
      const p9 = await openDoc(pathToFileURL(join(taskDir, 'tasks.md')).href)
      await p9.locator('.task-list-item', { hasText: '第一項' }).first().locator('input').click()
      await p9.locator('.ml-notice', { hasText: '已寫入授權資料夾中的「work/tasks.md」，但無法確認' }).waitFor()
      assert.equal(await p9.locator('.task-list-item', { hasText: '第一項' }).first().locator('input').isChecked(), false, '勾選框維持原狀')
      await p9.close()
      assert.equal(await readOpfs(['copy', 'work', 'tasks.md']), ticked)
      assert.equal(await readOpfs([base, 'work', 'tasks.md']), tasksSrc)
    } finally {
      // 回到前一項檢查之後的狀態：沒有授權資料夾
      await sw.evaluate(async () => {
        self.mockPageDir = ['work']
        for (const r of await Markloupe.Roots.list()) await Markloupe.Roots.remove(r.id)
      })
    }
  })
  await check('授權頁載入（沒有授權資料夾時顯示空白說明）', async () => {
    await sw.evaluate(async () => {
      for (const r of await Markloupe.Roots.list()) await Markloupe.Roots.remove(r.id)
    })
    const g = await ctx.newPage()
    g.on('pageerror', e => errors.push(e.message))
    await g.goto(`chrome-extension://${sw.url().split('/')[2]}/src/grant/grant.html?back=1`)
    await g.waitForSelector('#empty:not([hidden])')
    assert.equal(await g.locator('#back-row').isVisible(), true)
    await g.screenshot({ path: join(shotDir, 'ml-grant.png') })
    await g.close()
  })
  await tp.close()
  await check('勾選寫回：背景程式拒絕不合法的行號與勾選狀態，不會寫入檔案', async () => {
    const base = { line: 0, from: ' ', to: 'x', hash: '' }
    const bad = [{ to: '<script>' }, { from: 'y' }, { line: -1 }, { line: 1.5 }, { line: '0' }, { hash: 1 }]
    const results = await sw.evaluate(
      ([base, bad, url]) => Promise.all(bad.map(b => toggleTask({ ...base, ...b }, { url }))),
      [base, bad, pathToFileURL(localMd).href],
    )
    for (const r of results) assert.deepEqual(r, { status: 'error', error: 'invalid message' })
  })
  await check('勾選寫回：任務行的比對不會因大量引用符號而回溯過久（ReDoS）', async () => {
    const ms = await sw.evaluate(() => {
      const line = '> '.repeat(30) + '!'
      const start = performance.now()
      TASK_LINE_RE.exec(line)
      return performance.now() - start
    })
    assert.ok(ms < 100, `比對花了 ${Math.round(ms)}ms`)
  })
  await check('勾選寫回過程沒有 JS 錯誤', async () => {
    const left = errors.filter(e => !e.includes('ERR_FILE_NOT_FOUND') && !e.includes('404'))
    assert.deepEqual(left, [], left.join(' | '))
  })

  /* ---------- 介面多語系 ---------- */
  await check('語系檔：各語系的鍵與 $1 參數都與 en 一致，程式與頁面用到的鍵都存在', async () => {
    const load = loc => JSON.parse(readFileSync(join(root, `_locales/${loc}/messages.json`), 'utf8'))
    const en = load('en')
    const locales = readdirSync(join(root, '_locales')).filter(l => l !== 'en')
    assert.deepEqual(locales.sort(), ['zh_CN', 'zh_TW'])
    const params = m => (m.message.match(/\$\d/g) || []).sort().join()
    for (const loc of locales) {
      const other = load(loc)
      assert.deepEqual(Object.keys(other).sort(), Object.keys(en).sort(), loc)
      for (const k of Object.keys(en)) assert.equal(params(other[k]), params(en[k]), `${loc} ${k}`)
    }
    // 掃描原始碼中的 t('key')、data-i18n="key"、__MSG_key__
    const used = new Set()
    const scan = (file, re) => {
      for (const m of readFileSync(join(root, file), 'utf8').matchAll(re)) used.add(m[1])
    }
    const files = ['manifest.json', ...readdirSync(join(root, 'src'), { recursive: true }).map(f => join('src', f))]
    for (const f of files.filter(f => /\.(js|html|json)$/.test(f))) {
      scan(f, /\bt\(\s*'([A-Za-z0-9_]+)'/g)
      scan(f, /data-i18n(?:-html|-title|-placeholder)?="([A-Za-z0-9_]+)"/g)
      scan(f, /__MSG_([A-Za-z0-9_]+)__/g)
    }
    const missing = [...used].filter(k => !(k in en))
    assert.deepEqual(missing, [])
  })
  await check('介面語言設定：指定简体中文，閱讀頁與 popup 改為簡體中文', async () => {
    await sw.evaluate(() => Markloupe.saveSettings({ uiLang: 'zh_CN' }))
    try {
      const lp = await openDoc()
      const tools = (await lp.locator('.ml-toolbar').innerText()).replace(/\s+/g, ' ')
      assert.ok(tools.includes('全部折叠') && tools.includes('导出'), tools)
      assert.equal(await lp.locator('.ml-toc-search').getAttribute('placeholder'), '搜索标题')
      await lp.close()
      const pp = await ctx.newPage()
      await pp.goto(`chrome-extension://${extId}/src/popup/popup.html`)
      await pp.waitForFunction(() => document.querySelector('[data-i18n="uiLang"]')?.textContent === '界面语言')
      assert.equal(await pp.locator('select[name="uiLang"]').inputValue(), 'zh_CN')
      await pp.close()
    } finally {
      await sw.evaluate(() => Markloupe.saveSettings({ uiLang: 'auto' }))
    }
  })
  await check('介面語言設定：中文瀏覽器下指定 English，閱讀頁、popup、引導頁改為英文', async () => {
    await sw.evaluate(() => Markloupe.saveSettings({ uiLang: 'en' }))
    try {
      const lp = await openDoc()
      const tools = (await lp.locator('.ml-toolbar').innerText()).replace(/\s+/g, ' ')
      assert.ok(tools.includes('Fold all') && tools.includes('Export'), tools)
      assert.equal(await lp.locator('.ml-toc-search').getAttribute('placeholder'), 'Search headings', 'placeholder')
      await lp.close()
      const wp = await ctx.newPage()
      await wp.goto(`chrome-extension://${extId}/src/welcome/welcome.html`)
      await wp.waitForSelector('#file-status[data-state="ok"]')
      await wp.waitForFunction(() => document.querySelector('h1').textContent === 'Welcome to Markloupe', null, { timeout: 3000 })
      assert.equal(await wp.evaluate(() => document.documentElement.lang), 'en', 'lang')
      await wp.close()
      // popup 切回自動時立即換回中文
      const pp = await ctx.newPage()
      await pp.goto(`chrome-extension://${extId}/src/popup/popup.html`)
      // popup 的文字是非同步填入的，等填好再檢查
      await pp.waitForFunction(() => document.querySelector('[data-i18n="secLayout"]').textContent === 'Layout defaults', null, { timeout: 3000 })
      await pp.selectOption('[name=uiLang]', 'auto')
      await pp.waitForFunction(() => document.querySelector('[data-i18n="secLayout"]').textContent === '版面預設值')
      assert.equal((await sw.evaluate(() => Markloupe.loadSettings())).uiLang, 'auto')
      await pp.close()
    } finally {
      await sw.evaluate(() => Markloupe.saveSettings({ uiLang: 'auto' }))
    }
  })
  await check('英文介面：工具列、popup 與引導頁顯示英文', async () => {
    setMacLanguage('en-US')
    const enCtx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'ml-prof-en-')), {
      headless: true,
      channel: 'chromium',
      args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`, '--disable-extensions-file-access-check', '--lang=en-US'],
    })
    setMacLanguage('zh-TW')
    try {
      const enSw = enCtx.serviceWorkers()[0] || (await enCtx.waitForEvent('serviceworker'))
      const ep = await enCtx.newPage()
      await ep.goto(localUrl)
      await ep.waitForSelector('#ml-root .markdown-body h1')
      const tools = (await ep.locator('.ml-toolbar').innerText()).replace(/\s+/g, ' ')
      assert.ok(tools.includes('Fold all') && tools.includes('Unfold all') && tools.includes('Theme: Auto'), tools)
      assert.match(await ep.textContent('.ml-toc-stats'), /^About [\d,]+ words · \d+ min$/)
      assert.equal(await ep.getAttribute('img[alt="示意圖"]', 'aria-label'), 'Enlarge image: 示意圖')
      const pp = await enCtx.newPage()
      await pp.goto(`chrome-extension://${enSw.url().split('/')[2]}/src/popup/popup.html`)
      await pp.waitForFunction(() => document.body.textContent.includes('Layout defaults'), null, { timeout: 3000 })
      assert.equal(await pp.locator('[name=theme] option[value=auto]').textContent(), 'System')
      assert.equal(await pp.evaluate(() => document.documentElement.lang), 'en-US')
    } finally {
      await enCtx.close()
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
    await pageUntil(page, () => !!document.querySelector('.ml-orphan')?.checkVisibility(), 8000)
    await page.waitForTimeout(800)
    assert.deepEqual(errors.slice(before), [])
    const wrap = page.locator('.ml-table').first()
    await wrap.hover()
    await wrap.locator('.ml-table-bar button').last().click()
    assert.equal(await wrap.locator('.ml-table-bar button').last().textContent(), '離開全螢幕', '失聯後才用到的文字應是翻譯而不是 key')
    assert.match(await wrap.locator('.ml-table-title').textContent(), / · \d+ 列$/, '失聯後才用到的文字應是翻譯而不是 key')
  })
} finally {
  console.log(results.join('\n'))
  await ctx.close()
  server.close()
  otherServer.close()
  setMacLanguage(null)
}
const failed = results.filter(r => r.startsWith('✘')).length
const skipped = results.filter(r => r.startsWith('－')).length
console.log(`\n${results.length - failed - skipped} 通過，${failed} 失敗${skipped ? `，${skipped} 略過` : ''}`)
process.exit(failed ? 1 : 0)
