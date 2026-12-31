// 不是 UTF-8 的本機文件：選擇編碼
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { check, ctx, extId, inContentScript, notUtf8Notice, openDoc, root, run, sw, until, work } from './harness.mjs'

await run(async () => {
  const sample = readFileSync(join(root, 'test/manual/02-編碼-Big5.md')) // 真實的 Big5 文件，標題是「編碼：Big5」
  const TITLE = '編碼：Big5'
  const line = Buffer.concat([Buffer.from('\n\n'), Buffer.from([0xa4, 0xa4, 0xa4, 0x40]), Buffer.from('\n')]) // Big5 的「中一」
  const place = (name, data = sample) => {
    const file = join(work, name)
    writeFileSync(file, data)
    return { file, url: pathToFileURL(file).href }
  }
  const title = pg => pg.evaluate(() => document.querySelector('#ml-root .markdown-body h1')?.dataset.mlText)
  const offer = pg => pg.locator('.ml-notice', { hasText: '這份文件不是 UTF-8' })
  const tiles = pg => pg.locator('[data-act^="encoding-"]:visible')
  const pickMenu = (pg, name) => pg.locator('.ml-menu-item', { hasText: new RegExp(`^${name}$`) }).click()
  const layout = async pg => {
    if ((await pg.getAttribute('.ml-tool-layout', 'aria-expanded')) !== 'true') await pg.click('.ml-tool-layout')
    await pg.locator('.ml-pop [data-act=foldAll]').waitFor()
  }
  const saved = () => sw.evaluate(async () => (await chrome.storage.local.get(Markloupe.ENCODINGS_KEY))[Markloupe.ENCODINGS_KEY] ?? {})

  const doc = place('encoding.md')
  let pg = await openDoc(doc.url)

  await check('編碼：開啟不是 UTF-8 的文件時提示目前的編碼，從提示選擇後立即以那個編碼顯示', async () => {
    await offer(pg).waitFor()
    const shown = await pg.evaluate(() => document.characterSet)
    assert.ok((await offer(pg).textContent()).includes(`目前以 ${shown} 顯示`))
    await offer(pg).getByRole('button', { name: '選擇編碼' }).click()
    const items = pg.locator('.ml-menu-item')
    assert.deepEqual(await items.allTextContents(), ['自動', 'Big5', 'GB18030', 'Shift_JIS', 'EUC-JP', 'EUC-KR', 'windows-1252'])
    assert.deepEqual(await items.evaluateAll(els => els.map(e => e.getAttribute('aria-checked'))), ['true', ...Array(6).fill('false')])
    await pickMenu(pg, 'EUC-KR')
    await until(async () => (await title(pg)) !== TITLE, 5000)
    assert.equal(await offer(pg).count(), 0, '選了之後收起提示')
    await until(async () => Object.values(await saved()).join() === 'EUC-KR', 5000)
  })
  await check('編碼：在「版面」換成正確的編碼，內容正確、不標成改動、停在同一段', async () => {
    await layout(pg)
    assert.equal(await tiles(pg).count(), 7)
    assert.equal(await pg.locator('[data-act="encoding-EUC-KR"]').getAttribute('aria-pressed'), 'true')
    await pg.click('[data-act="encoding-Big5"]')
    await until(async () => (await title(pg)) === TITLE, 5000)
    assert.ok((await pg.textContent('.markdown-body')).includes('今天天氣很好，適合讀文件'))
    assert.equal(await inContentScript(pg, 'Markloupe.app.changeMarks.size'), 0)
    assert.equal(await inContentScript(pg, 'Markloupe.app.raw.includes("\\ufffd")'), false)
  })
  await check('編碼：選回「自動」恢復成瀏覽器判斷的結果', async () => {
    const p = await openDoc(place('encoding-back.md').url)
    const browser = await title(p)
    const charset = await p.evaluate(() => document.characterSet)
    for (const [choice, want] of [['Shift_JIS', null], ['auto', browser]]) {
      await layout(p)
      await p.click(`[data-act="encoding-${choice}"]`)
      await until(async () => (want === null ? (await title(p)) !== browser : (await title(p)) === want), 5000)
    }
    assert.equal(await inContentScript(p, 'Markloupe.readAs'), charset)
    assert.equal(await p.locator('.ml-toast.show', { hasText: '讀' }).count(), 0, '沒有讀取失敗的提示')
    await p.close()
  })
  await check('編碼：重新開啟時沿用選過的編碼，不再提示；勾選框維持唯讀，檔案不變', async () => {
    await pg.close()
    pg = await openDoc(doc.url)
    assert.equal(await title(pg), TITLE)
    await pg.waitForTimeout(500)
    assert.equal(await offer(pg).count(), 0)
    const box = pg.locator('input.ml-task-box').first()
    assert.equal(await box.getAttribute('aria-disabled'), 'true')
    await box.click({ force: true })
    await pg.waitForFunction(() => document.querySelector('.ml-toast.show')?.textContent.includes('不是 UTF-8'))
    assert.equal(await box.isChecked(), false)
    assert.deepEqual(readFileSync(doc.file), sample)
  })
  await check('編碼：選過之後自動更新照常顯示新內容並標出改動，內容沒變時不重新解碼', async () => {
    const stale = await notUtf8Notice(pg)
    writeFileSync(doc.file, Buffer.concat([sample, line]))
    await until(async () => (await pg.textContent('.markdown-body')).includes('中一'), 8000)
    assert.ok((await inContentScript(pg, 'Markloupe.app.changeMarks.size')) > 0)
    await sw.evaluate(() => {
      const real = self.realDecode ??= TextDecoder.prototype.decode
      self.decoded = 0
      TextDecoder.prototype.decode = function (...a) {
        self.decoded++
        return real.apply(this, a)
      }
    })
    await pg.waitForTimeout(3500)
    const decoded = await sw.evaluate(() => {
      TextDecoder.prototype.decode = self.realDecode
      return self.decoded
    })
    assert.equal(decoded, 0)
    assert.equal(await stale.appeared(), 0)
  })
  await check('編碼：檔案改存成 UTF-8 後照 UTF-8 顯示，可以勾選，不再列出編碼', async () => {
    writeFileSync(doc.file, '# 改成 UTF-8\n\n- [ ] 任務\n')
    await until(async () => (await title(pg)) === '改成 UTF-8', 8000)
    assert.equal(await pg.locator('input.ml-task-box').first().getAttribute('aria-disabled'), null)
    await layout(pg)
    assert.equal(await tiles(pg).count(), 0)
  })
  await check('編碼：畫面是 UTF-8、檔案之後存成 Big5 時，可以從提示選擇編碼', async () => {
    await sw.evaluate(() => chrome.storage.local.remove(Markloupe.ENCODINGS_KEY))
    const later = place('encoding-later.md', '# T\n\n- [ ] same\n\nfirst\n\nsecond\n')
    const p = await openDoc(later.url)
    const stale = await notUtf8Notice(p)
    writeFileSync(later.file, Buffer.concat([Buffer.from('# T\n\n- [ ] same\n\nfirst\n'), line]))
    await until(async () => (await stale.shown()) === 1, 10000)
    assert.ok((await p.textContent('.markdown-body')).includes('second'), '畫面保留先前的內容')
    await stale.notice.getByRole('button', { name: '選擇編碼' }).click()
    await pickMenu(p, 'Big5')
    await until(async () => (await p.textContent('.markdown-body')).includes('中一'), 5000)
    assert.equal(await stale.shown(), 0)
    assert.ok((await inContentScript(p, 'Markloupe.app.changeMarks.size')) > 0, '檔案的內容也變了，要標出改動')
    assert.equal(await p.locator('input.ml-task-box').first().getAttribute('aria-disabled'), 'true', '不能勾選寫回')
    await p.close()
  })
  await check('編碼：還沒選編碼時，檔案又變了只留一則提示；改存成 UTF-8 後提示都收起；換編碼時檔案是空的就保留畫面，也不記住這次的選擇', async () => {
    const some = place('encoding-notices.md')
    const p = await openDoc(some.url)
    await offer(p).waitFor()
    const stale = await notUtf8Notice(p)
    writeFileSync(some.file, Buffer.concat([sample, line]))
    await until(async () => (await stale.shown()) === 1, 10000)
    assert.equal(await p.locator('.ml-notice').count(), 1)
    writeFileSync(some.file, '# 好了\n')
    await until(async () => (await title(p)) === '好了', 8000)
    assert.equal(await p.locator('.ml-notice').count(), 0)
    await p.close()

    const second = place('encoding-saved.md')
    const q = await openDoc(second.url)
    await offer(q).waitFor()
    writeFileSync(second.file, '# 存成 UTF-8\n')
    await until(async () => (await title(q)) === '存成 UTF-8', 8000)
    assert.equal(await offer(q).count(), 0)
    await q.close()

    await sw.evaluate(() => Markloupe.saveSettings({ autoRefresh: 'off' }))
    const third = place('encoding-empty.md')
    const r = await openDoc(third.url)
    const before = await title(r)
    writeFileSync(third.file, '')
    await layout(r)
    await r.click('[data-act="encoding-EUC-JP"]')
    await r.waitForSelector('.ml-toast.show')
    assert.equal(await title(r), before)
    assert.equal((await saved())[third.url], undefined, '沒有換成的編碼不記住')
    await layout(r)
    assert.equal(await r.locator('[data-act="encoding-auto"]').getAttribute('aria-pressed'), 'true', '仍是原本的編碼')
    assert.equal(await inContentScript(r, 'Markloupe.encoding'), null)
    writeFileSync(third.file, sample)
    await r.click('[data-act="encoding-Big5"]')
    await until(async () => (await title(r)) === TITLE, 5000)
    await until(async () => (await saved())[third.url] === 'Big5', 5000)
    await r.close()
    await sw.evaluate(() => Markloupe.saveSettings({ autoRefresh: 'local' }))
  })
  await check('編碼：關閉提示等於選「自動」，以瀏覽器判斷的編碼繼續自動更新，再開啟時不提示', async () => {
    const auto = place('encoding-auto.md')
    let p = await openDoc(auto.url)
    const before = await title(p)
    await offer(p).getByRole('button', { name: '關閉' }).click()
    await until(async () => Object.values(await saved()).includes('auto'), 5000)
    assert.equal(await title(p), before)
    writeFileSync(auto.file, Buffer.concat([Buffer.from('# New title\n\n'), sample]))
    await until(async () => (await title(p)) === 'New title', 8000)
    await p.close()
    p = await openDoc(auto.url)
    await p.waitForTimeout(500)
    assert.equal(await offer(p).count(), 0)
    await p.close()
  })
  await check('編碼：三種介面都找得到，搜尋「編碼」列出選項', async () => {
    const file = join(work, 'encoding-shells.md')
    writeFileSync(file, sample)
    for (const shell of ['entry', 'tabs', 'toolbar']) {
      await sw.evaluate(shell => Markloupe.saveSettings({ shell }), shell)
      const p = await openDoc(pathToFileURL(file).href)
      try {
        await p.keyboard.press('/')
        await p.keyboard.insertText('big5')
        const hit = p.locator('.ml-hits .ml-row', { hasText: '編碼：Big5' })
        await hit.first().waitFor({ timeout: 5000 })
        await hit.first().click()
        await until(async () => (await title(p)) === TITLE, 5000)
      } finally {
        await p.close()
      }
      await sw.evaluate(() => chrome.storage.local.remove(Markloupe.ENCODINGS_KEY))
    }
  })
  await check('編碼：清除閱讀位置時一併清除選過的編碼，復原後放回', async () => {
    const url = 'file:///x/big5.md'
    await sw.evaluate(url => chrome.storage.local.set({ [Markloupe.ENCODINGS_KEY]: { [url]: 'Big5' } }), url)
    const p = await ctx.newPage()
    await p.goto(`chrome-extension://${extId}/src/popup/popup.html`)
    const send = msg => p.evaluate(msg => chrome.runtime.sendMessage(msg), msg)
    const res = await send({ type: 'clear', what: 'positions' })
    assert.deepEqual([res.had, await saved()], [true, {}])
    assert.equal((await send({ type: 'restore', what: 'positions', undo: res.undo })).status, 'ok')
    assert.deepEqual(await saved(), { [url]: 'Big5' })
    assert.equal((await send({ type: 'save-encoding', choice: 'Big5' })).status, 'error', '只有本機文件能記錄')
    await p.close()
  })
  await pg.close()
})
