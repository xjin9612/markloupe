// 端對端測試的共用環境：以全新的設定檔啟動 Chromium 並載入未封裝擴充功能，提供測試文件、測試伺服器與輔助函式。
// 每個測試檔各自是一個行程，匯入時就建立自己的一份，彼此不影響。需要 playwright；截圖輸出到 SHOT_DIR，預設為系統暫存目錄
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { readFileSync, writeFileSync, copyFileSync, mkdirSync, cpSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { localRoot } from '../../scripts/local-root.mjs'
import { e2eDir } from '../../scripts/temp-dir.mjs'

// 以 require 解析，方便使用全域安裝的 playwright
export const { chromium } = createRequire(import.meta.url)('playwright')

// e2e.mjs 執行全部檔案時只複製一次 repo，以 E2E_ROOT 傳入
export const root = process.env.E2E_ROOT || localRoot(join(dirname(fileURLToPath(import.meta.url)), '../..'))
export const fixture = join(root, 'test/fixtures/sample.md')
export const shotDir = process.env.SHOT_DIR || tmpdir()

// 這個測試檔的檔案都放在這裡。e2e.mjs 建立後以 E2E_TEMP 傳入，由它刪除：逾時被強制結束時，這裡的 exit 事件不會發生
export const temp = process.env.E2E_TEMP || e2eDir()
// 本機檔案複製到暫存目錄，測試自動更新時才不會改到 fixture
export const work = join(temp, 'files')
mkdirSync(work)
export const localMd = join(work, 'sample.md')
copyFileSync(fixture, localMd)
export const localUrl = pathToFileURL(localMd).href

export const mermaidFixture = join(root, 'test/fixtures/mermaid.md')
export const localMermaid = join(work, 'mermaid.md')
copyFileSync(mermaidFixture, localMermaid)

// 匯出內嵌圖片用：1×1 的 PNG，與放在本機的圖片資料夾
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
export const imgDir = join(work, 'export', 'img')
mkdirSync(imgDir, { recursive: true })
writeFileSync(join(imgDir, 'pic.png'), PNG)
writeFileSync(join(imgDir, 'fake.png'), '這不是圖片')

// Chrome 拒絕連到部分 port（ERR_UNSAFE_PORT，最大的是 10080），系統隨機配的可能落在其中：自行挑選較大的
export async function listen(server) {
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
export const port = await listen(server)
const otherServer = createServer((_req, res) => {
  res.writeHead(200, { 'content-type': 'image/png' })
  res.end(PNG)
})
export const otherPort = await listen(otherServer)

// 網站權限是選用權限，測試無法按下 Chrome 的權限對話框：載入一份改成安裝時就授予的副本，其餘檔案與 repo 相同
export const extDir = join(temp, 'ext')
for (const d of ['src', 'vendor', '_locales', 'icons']) cpSync(join(root, d), join(extDir, d), { recursive: true })
export const realManifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'))
writeFileSync(
  join(extDir, 'manifest.json'),
  JSON.stringify({ ...realManifest, host_permissions: realManifest.optional_host_permissions, optional_host_permissions: undefined }),
)

/**
 * macOS 的 Chromium 不理會 --lang，介面語言取自 AppleLanguages 偏好設定。
 * 只寫測試用 Chromium 的偏好設定網域，不動系統設定；設定在下一次啟動瀏覽器時生效。lang 為 null 時刪除
 */
export function setMacLanguage(lang) {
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

// 授權資料夾的寫入權限要在 Chrome 的對話框確認，測試按不到：以設定檔預先允許，見 grantFolder
const profile = join(temp, 'profile')
mkdirSync(join(profile, 'Default'), { recursive: true })
writeFileSync(
  join(profile, 'Default/Preferences'),
  JSON.stringify({ profile: { default_content_setting_values: { file_system_write_guard: 1, file_system_read_guard: 1 } } }),
)
export const ctx = await chromium.launchPersistentContext(profile, {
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
/** 每項做完就印出：中途卡住時才看得出停在哪裡 */
function report(line) {
  results.push(line)
  console.log(line)
}
/** 這個環境做不到的檢查：列出原因，不算通過也不算失敗 */
export function skip(name, reason) {
  report(`－ ${name}（略過：${reason}）`)
}

export async function check(name, fn) {
  try {
    await fn()
    report(`✔ ${name}`)
  } catch (e) {
    report(`✘ ${name}\n    ${e.message.split('\n').slice(0, 8).join('\n    ')}`)
  }
}

/**
 * 縮小畫面，並讓實際視窗維持足夠的高度。要在矮畫面裡用滾輪時使用：
 * 實際視窗扣掉瀏覽器工具列後比畫面矮時，滾輪落在超出的部分會捲到後面的頁面（macOS 上 setViewportSize 之後就是這樣）
 */
export async function resizeView(page, width, height) {
  await page.setViewportSize({ width, height })
  const cdp = await ctx.newCDPSession(page)
  const { windowId } = await cdp.send('Browser.getWindowForTarget')
  await cdp.send('Browser.setWindowBounds', { windowId, bounds: { height: height + 200 } })
  await cdp.detach()
}

export const errors = []
export async function openDoc(url = localUrl, timeout = 5000) {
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
export async function until(fn, ms = 3000) {
  const end = Date.now() + ms
  for (;;) {
    if (await fn()) return
    if (Date.now() > end) throw new Error(`逾時：${fn}`)
    await new Promise(r => setTimeout(r, 50))
  }
}
/** 等頁面上的條件成立；用於長駐、可能在背景的分頁。頁面重新整理途中 evaluate 失敗，視為尚未成立 */
export async function pageUntil(p, fn, ms = 30000) {
  await until(() => p.evaluate(fn).catch(() => false), ms).catch(() => {
    throw new Error(`逾時 ${ms}ms：${fn}`)
  })
}
/** 在這一頁的 content script 環境執行運算式：content script 讀到的 document.hidden 只有在那裡改得到 */
export async function inContentScript(pg, expression) {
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
/** 等 sel 的展開動畫結束，才量得到最後的位置 */
export const opened = (pg, sel) => pg.locator(sel).first().evaluate(async el => void (await Promise.allSettled(el.getAnimations().map(a => a.finished))))
export const visible = (page, sel) => page.locator(sel).first().isVisible()

export const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker'))
export const extId = sw.url().split('/')[2]
// 各檔的操作以工具列介面為準；三種介面各自的操作在 shells.mjs
await sw.evaluate(() => Markloupe.saveSettings({ shell: 'toolbar' }))
// macOS 的 CI 上，第一份文件常超過 5 秒才渲染完成
export const page = await openDoc(localUrl, 30000)
export const notUtf8Text = '檔案不是 UTF-8 編碼，畫面保留舊內容'
export const emptyText = '檔案目前是空的，畫面保留舊內容'
/**
 * 這一頁內容是 text 的通知。shown：目前有幾則；appeared：出現過幾次，很快又收起的也算；
 * after(since, what)：等到通知出現，since 是檔案變成那種狀態之前的時間，通知要從那之後滿 2 秒才出現
 */
export const watchNotice = async (pg, text) => {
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
export const notUtf8Notice = pg => watchNotice(pg, notUtf8Text)
/** 在分頁 pg 開啟 popup 並等到設定填好：之前的操作會被載入的設定蓋掉 */
export async function gotoPopup(pg, query = '') {
  await pg.goto(`chrome-extension://${extId}/src/popup/popup.html${query}`)
  await pg.waitForFunction(() => document.querySelector('[name=refreshInterval]').value)
}
/** 換到 popup 的分類：layout、reading、files、word、more */
export const popupPage = (pg, name) => pg.$eval(`[data-go=${name}]`, el => el.click())
/** 授權資料夾 dir，等同使用者在授權頁選擇它：資料夾選擇視窗無法自動化，改成拖放到授權頁取得同一種 handle */
export async function grantFolder(dir) {
  const pg = await ctx.newPage()
  try {
    await pg.goto(`chrome-extension://${extId}/src/grant/grant.html`)
    await pg.evaluate(() => {
      window.mlDropped = new Promise(done => {
        addEventListener('dragover', e => e.preventDefault())
        addEventListener('drop', e => (e.preventDefault(), done(e.dataTransfer.items[0].getAsFileSystemHandle())))
      })
    })
    const cdp = await ctx.newCDPSession(pg)
    const data = { items: [], files: [dir], dragOperationsMask: 1 }
    for (const type of ['dragEnter', 'dragOver', 'drop']) await cdp.send('Input.dispatchDragEvent', { type, x: 100, y: 100, data })
    const state = await pg.evaluate(async () => {
      const handle = await Promise.race([window.mlDropped, new Promise(done => setTimeout(done, 10000))])
      if (!handle) return '沒有取得資料夾，可能是瀏覽器不允許存取的位置'
      await Markloupe.Roots.add(handle)
      return handle.requestPermission({ mode: 'readwrite' })
    })
    assert.equal(state, 'granted', `授權資料夾 ${dir}`)
  } finally {
    await pg.close()
  }
}
/** 移除全部授權資料夾 */
export const revokeFolders = () =>
  sw.evaluate(async () => {
    for (const r of await Markloupe.Roots.list()) await Markloupe.Roots.remove(r.id)
  })
/** 從工具列的「版面」或「輸出」執行動作；id 是按鈕的 data-act */
export async function act(pg, id) {
  await pg.click(id === 'foldAll' || id === 'unfoldAll' ? '.ml-tool-layout' : '.ml-tool-output')
  await pg.click(`.ml-pop [data-act="${id}"]`)
}
/** 文字欄寬度（px 或 none）與字體大小（px） */
export const widthOf = pg => pg.evaluate(() => document.documentElement.style.getPropertyValue('--ml-text-max'))
export const fontOf = pg => pg.evaluate(() => parseFloat(document.documentElement.style.getPropertyValue('--ml-font-size')))
/** 按「輸出」匯出 HTML（exportLinked 圖片連結、exportEmbed 含圖片），回傳下載的 HTML 內容與存檔路徑 */
export async function exportFrom(pg, id = 'exportLinked') {
  const [dl] = await Promise.all([pg.waitForEvent('download'), act(pg, id)])
  const file = join(work, `export-${Date.now()}-${dl.suggestedFilename()}`)
  await dl.saveAs(file)
  return { name: dl.suggestedFilename(), file, html: readFileSync(file, 'utf8') }
}

/** 執行一個測試檔的全部檢查，印出結果後結束行程；e2e.mjs 依最後一行加總 */
export async function run(tests) {
  try {
    await tests()
    await check('沒有 JS 錯誤', async () => {
      // fixture 中的 <img src="x"> 本來就會 404，排除
      const left = errors.filter(e => !e.includes('ERR_FILE_NOT_FOUND') && !e.includes('404'))
      assert.deepEqual(left, [], left.join(' | '))
    })
  } finally {
    await ctx.close()
    server.close()
    otherServer.close()
    setMacLanguage(null)
  }
  const failed = results.filter(r => r.startsWith('✘')).length
  const skipped = results.filter(r => r.startsWith('－')).length
  console.log(`\n${results.length - failed - skipped} 通過，${failed} 失敗${skipped ? `，${skipped} 略過` : ''}`)
  process.exit(failed ? 1 : 0)
}
