// popup、設定的匯入匯出與同步、外觀設定、介面語言
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { check, chromium, ctx, errors, exportFrom, extDir, extId, fontOf, gotoPopup, localMd, localUrl, openDoc, page, pageUntil, popupPage, port, root, run, setMacLanguage, shotDir, sw, temp, until, work } from './harness.mjs'

await run(async () => {
  await check('用編輯器開啟：預設不顯示；選 VS Code 後跳到目前章節的行號；自訂網址不能用網頁協定', async () => {
    assert.equal(await page.locator('.ml-tool-edit').isVisible(), false)
    try {
    await sw.evaluate(() => Markloupe.saveSettings({ editor: 'vscode' }))
    const ep = await openDoc()
    await ep.click('.ml-toc-list a:text("程式碼")')
    await ep.waitForFunction(() => document.querySelector('.ml-toc-list li.active > a')?.textContent === '程式碼')
    const before = errors.length
    await ep.click('.ml-tool-edit')
    const href = await ep.getAttribute('#ml-root', 'data-ml-href')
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

  /* ---------- popup ---------- */
  const pop = await ctx.newPage()
  await pop.setViewportSize({ width: 380, height: 600 })
  await gotoPopup(pop)
  await check('popup 載入並寫入設定', async () => {
    await popupPage(pop, 'layout')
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
      await pp.clock.install()
      await gotoPopup(pp)
      await popupPage(pp, 'layout')
      const ask = async width => {
        await pp.selectOption('[name=textWidth]', width)
        await pp.locator('#status button', { hasText: '重新整理分頁' }).waitFor()
      }
      // 提示顯示 8 秒；焦點在按鈕上時不收起，離開後重新計時
      await ask('960')
      await pp.focus('#status button')
      await pp.clock.runFor(20000)
      assert.equal(await pp.locator('#status button').count(), 1, '焦點在按鈕上時保留')
      await pp.focus('[name=textWidth]')
      await pp.clock.runFor(7000)
      assert.equal(await pp.locator('#status button').count(), 1, '離開後重新計時')
      await pp.clock.runFor(1500)
      assert.equal(await pp.locator('#status button').count(), 0, '到時間收起')
      await ask('1200')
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
  await check('popup：可以只授權目前的網站，列出並移除已授權的網站；授權所有網站時都不顯示', async () => {
    // Chrome 的權限對話框無法自動化：以假的權限狀態檢查 popup 的行為
    const open = async (url, contentType, origins) => {
      const pp = await ctx.newPage()
      await pp.addInitScript(
        ({ url, contentType, origins }) => {
          const state = (window.mlOrigins = new Set(origins))
          const covers = o => state.has('*://*/*') || state.has(o)
          const listeners = []
          const event = { addListener: fn => listeners.push(fn) }
          Object.defineProperties(chrome.permissions, { onAdded: { value: event }, onRemoved: { value: event } })
          Object.assign(chrome.permissions, {
            getAll: async () => ({ permissions: [], origins: ['file:///*', ...state] }),
            contains: async p => p.origins.every(covers),
            request: async p => (p.origins.forEach(o => state.add(o)), listeners.forEach(fn => fn(p)), true),
            remove: async p => (p.origins.forEach(o => state.delete(o)), listeners.forEach(fn => fn(p)), true),
          })
          chrome.tabs.getCurrent = async () => undefined
          chrome.tabs.query = async () => [{ id: 1, url }]
          chrome.scripting.executeScript = async () => [{ result: contentType }]
        },
        { url, contentType, origins },
      )
      await gotoPopup(pp)
      await pp.waitForFunction(() => document.querySelector('#web-access').checked === window.mlOrigins.has('*://*/*'))
      await pp.waitForTimeout(200)
      return pp
    }
    const view = pp =>
      pp.evaluate(() => ({
        row: document.querySelector('#site-access-row').hidden ? null : [document.querySelector('#site-host').textContent, document.querySelector('#site-access').checked],
        sites: [...document.querySelectorAll('#sites:not([hidden]) li span')].map(el => el.textContent),
        origins: [...window.mlOrigins],
      }))
    const site = 'https://docs.example.com/*'
    let pp = await open('https://docs.example.com:8443/a/b.md?x=1', 'text/plain', ['https://other.test/*'])
    try {
      assert.deepEqual(await view(pp), { row: ['docs.example.com', false], sites: ['other.test'], origins: ['https://other.test/*'] })
      await pp.check('#site-access')
      await pp.waitForFunction(() => document.querySelector('#site-access').checked && window.mlOrigins.size === 2)
      assert.deepEqual((await sw.evaluate(async () => (await chrome.storage.session.get(Markloupe.GRANT_RELOAD_KEY))[Markloupe.GRANT_RELOAD_KEY])), { tabId: 1, origins: [site] })
      await popupPage(pp, 'files')
      await pp.click('#sites button[aria-label="移除 other.test 的權限"]')
      await pp.waitForFunction(() => document.querySelector('#sites').hidden)
      assert.deepEqual((await view(pp)).origins, [site])
      await pp.check('#web-access')
      await pp.waitForFunction(() => document.querySelector('#site-access-row').hidden)
      await pp.uncheck('#web-access')
      await pp.waitForFunction(() => !document.querySelector('#site-access-row').hidden)
      await pp.keyboard.press('Escape')
      await pp.uncheck('#site-access')
      await pp.waitForFunction(() => !window.mlOrigins.size)
    } finally {
      await pp.close()
    }
    // 授權了也不會套用的分頁：不提供
    for (const [url, type] of [['https://example.com/README.md', 'text/html'], ['https://example.com/index.html', 'text/html'], ['file:///d/a.md', 'text/plain'], ['chrome://extensions/', 'text/html']]) {
      pp = await open(url, type, ['https://other.test/*'])
      assert.deepEqual(await view(pp), { row: null, sites: ['other.test'], origins: ['https://other.test/*'] }, url)
      await pp.close()
    }
  })
  await check('授權目前的網站後重新整理那個分頁；別的網站的授權不影響', async () => {
    const rp = await openDoc(`http://127.0.0.1:${port}/docs/granted.md`) // 測試的擴充功能查得到網頁分頁的網址
    try {
      await rp.evaluate(() => (window.mlBeforeReload = true))
      const kept = await sw.evaluate(async url => {
        const [{ id }] = await chrome.tabs.query({ url })
        const key = Markloupe.GRANT_RELOAD_KEY
        await chrome.storage.session.set({ [key]: { tabId: id, origins: ['https://a.test/*'] } })
        await reloadGranted(['https://b.test/*'])
        return !!(await chrome.storage.session.get(key))[key]
      }, rp.url())
      assert.ok(kept)
      assert.equal(await rp.evaluate(() => window.mlBeforeReload), true)
      await Promise.all([rp.waitForEvent('load'), sw.evaluate(() => reloadGranted(['https://a.test/*']))])
      assert.equal(await rp.evaluate(() => window.mlBeforeReload), undefined)
      assert.deepEqual(await sw.evaluate(() => chrome.storage.session.get(Markloupe.GRANT_RELOAD_KEY)), {})
    } finally {
      await rp.close()
    }
  })
  await check('popup：自訂寬度超出範圍時，欄位改為實際儲存的值', async () => {
    try {
      await popupPage(pop, 'layout')
      await pop.selectOption('[name=textWidth]', 'custom')
      await pop.fill('[name=customWidth]', '200')
      await pop.locator('[name=customWidth]').blur()
      await until(async () => (await sw.evaluate(() => Markloupe.loadSettings())).textWidth === 480)
      await pop.waitForFunction(() => document.querySelector('[name=customWidth]').value === '480') // 存檔後才更新欄位
    } finally {
      await sw.evaluate(() => Markloupe.saveSettings({ textWidth: 1200 }))
      await pop.reload()
    }
  })
  await check('popup：數值超出範圍時改成最接近的值並說明；清空時維持原本的值', async () => {
    const settings = () => sw.evaluate(() => Markloupe.loadSettings())
    const type = async (name, value, want) => {
      await pop.evaluate(() => document.querySelector('#status').replaceChildren()) // 前一次的提示不算
      await pop.fill(`[name=${name}]`, value)
      await pop.locator(`[name=${name}]`).blur()
      await pop.waitForFunction(([name, want]) => document.querySelector(`[name=${name}]`).value === want, [name, want])
      await until(async () => String((await settings())[name]) === want)
      await pop.waitForFunction(text => document.querySelector('#status').textContent === text, `超出範圍，已改為 ${want}`)
      assert.equal(await pop.locator('#status.bad').count(), 1)
    }
    try {
      await popupPage(pop, 'reading')
      await type('refreshInterval', '50', '300')
      await type('refreshInterval', '99999', '10000')
      await type('refreshInterval', '1234', '1200')
      // 清空：換回原本的值，不算改動
      await pop.evaluate(() => document.querySelector('#status').replaceChildren())
      await pop.fill('[name=refreshInterval]', '')
      await pop.locator('[name=refreshInterval]').blur()
      await pop.waitForFunction(() => document.querySelector('[name=refreshInterval]').value === '1200')
      assert.equal(await pop.textContent('#status'), '')
      await popupPage(pop, 'layout')
      await type('lineHeight', '9', '2.4')
      await pop.fill('[name=lineHeight]', '1.70')
      await pop.locator('[name=lineHeight]').blur()
      await until(async () => (await settings()).lineHeight === 1.7)
      await pop.waitForFunction(() => /^已儲存/.test(document.querySelector('#status').textContent)) // 寫法不同，值沒有被改
    } finally {
      await sw.evaluate(() => Markloupe.saveSettings({ refreshInterval: Markloupe.DEFAULTS.refreshInterval, lineHeight: Markloupe.DEFAULTS.lineHeight }))
      await pop.reload()
    }
  })
  await check('popup：編輯器網址不能用時在欄位下面說明，改好才收起，也不蓋掉原本的網址', async () => {
    const url = async () => (await sw.evaluate(() => Markloupe.loadSettings())).editorUrl
    const good = 'cursor://file/{path}:{line}'
    const type = async value => {
      await pop.fill('[name=editorUrl]', value)
      await pop.locator('[name=editorUrl]').blur()
    }
    const fault = pop.locator('#editor-url-fault')
    try {
      await sw.evaluate(editorUrl => Markloupe.saveSettings({ editor: 'custom', editorUrl }), good)
      await gotoPopup(pop)
      await popupPage(pop, 'files')
      assert.equal(await fault.isVisible(), false)
      await type('https://example.com/{path}')
      await fault.waitFor()
      assert.equal(await pop.getAttribute('[name=editorUrl]', 'aria-invalid'), 'true')
      assert.equal(await pop.textContent('#status'), '')
      assert.equal(await url(), good)
      assert.equal(await pop.getAttribute('[name=editorUrl]', 'aria-describedby'), 'editor-url-fault')
      await pop.selectOption('[name=editor]', 'vscode')
      assert.equal(await fault.isVisible(), false, '沒有用到網址時不說明')
      await pop.selectOption('[name=editor]', 'custom')
      assert.equal(await fault.isVisible(), true, '沒改好的網址還在，說明也要在')
      await type('zed://file/{path}')
      await fault.waitFor({ state: 'hidden' })
      await until(async () => (await url()) === 'zed://file/{path}')
      assert.equal(await pop.getAttribute('[name=editorUrl]', 'aria-describedby'), null)
      const file = join(temp, 'bad-url.json')
      writeFileSync(file, JSON.stringify({ markloupe: 1, settings: { editorUrl: 'https://example.com/{path}', editor: 'custom' } }))
      await pop.setInputFiles('#settings-file', file)
      await pop.waitForFunction(() => document.querySelector('#status').textContent.startsWith('已匯入 1 項設定，有 1 項'))
      assert.equal(await url(), 'zed://file/{path}', '匯入也一樣')
      await sw.evaluate(() => Markloupe.saveSettings({ editor: 'custom', editorUrl: 'https://example.com/{path}' }))
      await gotoPopup(pop)
      await popupPage(pop, 'files')
      assert.equal(await fault.isVisible(), true, '存著的網址本來就不能用')
      await type('')
      await until(async () => (await url()) === '')
      assert.equal(await fault.isVisible(), false)
    } finally {
      await sw.evaluate(() => Markloupe.saveSettings({ editor: 'none', editorUrl: '' }))
      await gotoPopup(pop)
    }
  })
  await check('popup：停用後寫明已停用，設定仍清楚可讀', async () => {
    const look = () => pop.evaluate(() => ({ text: document.querySelector('.enable').textContent, opacity: getComputedStyle(document.querySelector('.page:not([hidden])')).opacity, width: document.querySelector('.enable').offsetWidth }))
    const on = await look()
    assert.equal(on.text, '啟用')
    try {
      await pop.click('[name=enabled]')
      assert.deepEqual(await look(), { ...on, text: '已停用' })
    } finally {
      await pop.click('[name=enabled]')
      await until(async () => (await sw.evaluate(() => Markloupe.loadSettings())).enabled)
    }
  })
  await check('popup：清除全部閱讀位置；只接受擴充功能自己的頁面提出', async () => {
    const key = await sw.evaluate(() => Markloupe.POS_KEY)
    const read = () => sw.evaluate(async key => (await chrome.storage.local.get(key))[key], key)
    await sw.evaluate(key => chrome.storage.local.set({ [key]: { 'file:///a.md': { line: 3, gap: 0 } } }), key)
    const refused = await sw.evaluate(() => HANDLERS['clear-positions']({}, { url: 'file:///a.md' }))
    assert.equal(refused.status, 'error')
    assert.ok(await read())
    await popupPage(pop, 'reading')
    const kept = await pop.isChecked('[name=rememberScroll]')
    await pop.click('#positions-clear')
    await pop.waitForFunction(() => document.querySelector('#status').textContent === '已清除閱讀位置')
    assert.equal(await read(), undefined)
    // 按鈕與開關在同一列：點文字是切換開關，不是按按鈕
    assert.equal(await pop.isChecked('[name=rememberScroll]'), kept)
    await pop.click('[data-i18n=optRememberScroll]')
    assert.equal(await pop.isChecked('[name=rememberScroll]'), !kept)
    await pop.click('[data-i18n=optRememberScroll]')
  })
  await check('popup：校正數值時不蓋掉正在輸入的；自訂寬度清空時維持原本的值', async () => {
    const settings = () => sw.evaluate(() => Markloupe.loadSettings())
    try {
      const width = pop.locator('[name=customWidth]')
      // 853 不是 20 的倍數（匯入的設定可以是這種值），清空時也不校正
      for (const [stored, shown] of [[853, '853'], [0, '']]) {
        await sw.evaluate(textWidth => Markloupe.saveSettings({ textWidth }), stored)
        await gotoPopup(pop)
        await popupPage(pop, 'layout')
        await pop.selectOption('[name=textWidth]', 'custom')
        await width.fill('1')
        await width.fill('')
        await width.dispatchEvent('change')
        await until(async () => (await width.inputValue()) === shown)
        await pop.waitForTimeout(200)
        assert.equal((await settings()).textWidth, stored)
      }
      assert.equal(await pop.inputValue('[name=textWidth]'), '0', '原本是滿版就換回滿版')
      await popupPage(pop, 'reading')
      await pop.evaluate(() => {
        const real = Markloupe.loadSettings
        Markloupe.loadSettings = async () => (await new Promise(done => setTimeout(done, 300)), real())
      })
      const interval = pop.locator('[name=refreshInterval]')
      const before = (await settings()).refreshInterval
      await interval.fill('')
      await interval.blur()
      await interval.fill('4')
      await pop.waitForTimeout(700)
      assert.deepEqual([await interval.inputValue(), (await settings()).refreshInterval], ['4', before])
    } finally {
      await sw.evaluate(() => Markloupe.saveSettings({ textWidth: 1200, refreshInterval: Markloupe.DEFAULTS.refreshInterval }))
      await gotoPopup(pop)
    }
  })
  await check('連續切換介面語言：以最後選的為準，不混用兩種文字', async () => {
    const got = await pop.evaluate(async () => {
      const real = window.fetch
      window.fetch = async (...args) => {
        const res = await real(...args)
        if (String(args[0]).includes('/en/')) await new Promise(done => setTimeout(done, 300))
        return res
      }
      const first = Markloupe.initI18n('en')
      await Markloupe.initI18n('zh_CN')
      const before = Markloupe.t('popupOff')
      await first
      window.fetch = real
      return [Markloupe.uiLanguage(), before, Markloupe.t('statusSaved')]
    })
    assert.deepEqual(got, ['zh-CN', '已停用', '已保存'])
    await gotoPopup(pop)
  })
  await check('存不起來時說明原因：選項換回存著的值，輸入的文字留著；清除、釘選與閱讀頁的外觀設定也一樣', async () => {
    const block = on => sw.evaluate(on => {
      const { local } = chrome.storage
      self.realSet ??= local.set
      local.set = on ? () => Promise.reject(new Error('QUOTA_BYTES')) : self.realSet
    }, on)
    const list = [1, 2].map(i => ({ url: `file:///d/s${i}.md`, title: `s${i}`, at: i }))
    const failed = async pg => {
      await pg.waitForFunction(() => document.querySelector('#status.bad span')?.textContent === '無法儲存，請再試一次')
      await pg.evaluate(() => document.querySelector('#status').replaceChildren())
    }
    const pg = await openDoc()
    try {
      await sw.evaluate(list => chrome.storage.local.set({ [Markloupe.RECENT_KEY]: list, [Markloupe.PINNED_KEY]: [] }), list)
      await gotoPopup(pop)
      await pop.waitForSelector('.doc')
      await block(true)
      await pop.locator('.doc').first().hover()
      await pop.locator('.doc').first().locator('button[aria-pressed=false]').click()
      await failed(pop)
      const theme = pop.locator('#theme button[aria-checked=true]')
      const was = await theme.textContent()
      await pop.click('#theme button:text("深色")')
      await failed(pop)
      await until(async () => (await theme.textContent()) === was)
      await popupPage(pop, 'reading')
      await pop.click('[name=mermaid]')
      await failed(pop)
      await until(() => pop.isChecked('[name=mermaid]'))
      await popupPage(pop, 'more')
      await pop.click('#recent-clear')
      await failed(pop)
      assert.equal(await pop.locator('.doc').count(), 2)
      await pop.fill('[name=customCss]', 'h1 { color: teal; }')
      await pop.locator('[name=customCss]').blur()
      await failed(pop)
      assert.equal(await pop.inputValue('[name=customCss]'), 'h1 { color: teal; }')
      await popupPage(pop, 'reading')
      await pop.click('[name=math]')
      await failed(pop)
      await until(() => pop.isChecked('[name=math]'))
      assert.equal(await pop.inputValue('[name=customCss]'), 'h1 { color: teal; }', '別的選項存不起來時也留著')

      const before = await fontOf(pg)
      await pg.keyboard.press('+')
      await pg.waitForFunction(() => document.querySelector('.ml-toast.show span')?.textContent === '無法儲存，請再試一次')
      await until(async () => (await fontOf(pg)) === before)
    } finally {
      await block(false)
      await sw.evaluate(() => chrome.storage.local.remove([Markloupe.RECENT_KEY, Markloupe.PINNED_KEY]))
      await pg.close()
      await gotoPopup(pop)
    }
  })
  await check('popup：首頁列出釘選與最近的文件，在自己的範圍裡捲動；主題、配色與分類不必捲動就看得到', async () => {
    const saved = await sw.evaluate(async () => {
      const keys = [Markloupe.RECENT_KEY, Markloupe.PINNED_KEY]
      const old = await chrome.storage.local.get(keys)
      const list = (name, n) => Array.from({ length: n }, (_, i) => ({ url: `file:///d/${name}${i}.md`, title: `${name}${i}` }))
      await chrome.storage.local.set({ [Markloupe.RECENT_KEY]: list('r', 8), [Markloupe.PINNED_KEY]: list('p', 12) })
      return old
    })
    const pp = await ctx.newPage()
    try {
      for (const width of [380, 328]) {
        await pp.setViewportSize({ width, height: 600 }) // popup 最高 600px
        await gotoPopup(pp)
        await pp.waitForSelector('.doc')
        assert.equal(await pp.$$eval('.doc b', els => els.map(el => el.textContent[0]).join('')), 'p'.repeat(12) + 'r'.repeat(8))
        const r = await pp.evaluate(() => ({
          bottom: document.querySelector('.links').getBoundingClientRect().bottom,
          page: [document.documentElement.scrollWidth - innerWidth, document.querySelector('#pages').scrollHeight - document.querySelector('#pages').clientHeight],
          list: document.querySelector('.docs').scrollHeight > document.querySelector('.docs').clientHeight,
        }))
        assert.ok(r.bottom <= 600 && r.page.every(x => x <= 0) && r.list, `${width}px：${JSON.stringify(r)}`)
      }
    } finally {
      await pp.close()
      await sw.evaluate(old => chrome.storage.local.set(old), saved)
    }
  })
  await check('popup：搜尋直接列出符合的設定並可以修改，英文名稱也找得到；Esc 先清除、再回首頁', async () => {
    const pp = await ctx.newPage()
    const shown = () => pp.$$eval('.item, .look, .doc', els => els.filter(e => e.checkVisibility()).map(e => e.querySelector('[data-i18n], b')?.textContent))
    try {
      await pp.setViewportSize({ width: 380, height: 600 })
      await gotoPopup(pp)
      await pp.keyboard.press('/')
      await pp.keyboard.type('行號')
      assert.deepEqual(await shown(), ['程式碼顯示行號', '使用的編輯器'])
      await pp.click('[data-i18n=optCodeLineNumbers]')
      await until(async () => (await sw.evaluate(() => Markloupe.loadSettings())).codeLineNumbers === true)
      await pp.fill('#ask', 'line numbers')
      assert.deepEqual(await shown(), ['程式碼顯示行號'])
      for (const q of ['配色', '背景', 'accent']) {
        await pp.fill('#ask', q)
        assert.equal(await pp.locator('.pals').isVisible(), true, q)
      }
      await pp.fill('#ask', 'reading')
      assert.equal(await pp.isVisible('[name=mermaid]'), true, '頁面名稱也找得到')
      await pp.fill('#ask', '沒有這種設定')
      assert.equal(await pp.locator('#no-hits').isVisible(), true)
      await popupPage(pp, 'reading')
      await pp.fill('#ask', '行高')
      await pp.focus('#ask')
      await pp.keyboard.press('Escape')
      assert.equal(await pp.inputValue('#ask'), '')
      assert.equal(await pp.locator('[data-page=reading]').isVisible(), true)
      await pp.keyboard.press('Escape')
      assert.equal(await pp.locator('[data-page=home]').isVisible(), true)
    } finally {
      await sw.evaluate(() => Markloupe.saveSettings({ codeLineNumbers: false }))
      await pp.close()
    }
  })
  await check('popup：主題、介面與字體大小的按鈕立即存檔並套用到閱讀頁', async () => {
    const pp = await ctx.newPage()
    const saved = async () => {
      const { theme, shell, fontSize, palette } = await sw.evaluate(() => Markloupe.loadSettings())
      return { theme, shell, fontSize, palette }
    }
    const before = await saved()
    try {
      await gotoPopup(pp)
      await pp.click('#theme [data-v=dark]')
      await pp.click('.num:has([name=fontSize]) button >> nth=1')
      await pp.click('.pal[data-palette=green]')
      await popupPage(pp, 'layout')
      await pp.click('.ml-pick[data-shell=tabs]')
      await until(async () => JSON.stringify(await saved()) === JSON.stringify({ theme: 'dark', shell: 'tabs', fontSize: 17, palette: 'green' }))
      await pageUntil(page, () => document.documentElement.dataset.mlShell === 'tabs' && document.documentElement.dataset.mlPalette === 'green')
      await pp.click('.back:visible')
      assert.equal(await pp.textContent('[data-go=layout] small'), '側邊標籤・1200')
    } finally {
      await sw.evaluate(s => Markloupe.saveSettings(s), before)
      await pageUntil(page, () => document.documentElement.dataset.mlShell === 'toolbar')
      await pp.close()
    }
  })
  await check('popup：Word 字級、紙張與記錄最近文件立即生效，不提示重新整理', async () => {
    const status = () => pop.textContent('#status')
    await sw.evaluate(() => chrome.storage.local.set({ [Markloupe.RECENT_KEY]: [] })) // 有紀錄時關閉記錄，提示改為已清除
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
        await pop.evaluate(() => document.querySelectorAll('.page').forEach(el => (el.hidden = false))) // 看不見的頁面量不到寬度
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
    }
    try {
      assert.equal(await pop.locator('.cc').isVisible(), false)
      await pop.click('.pal[data-palette=custom]')
      await until(async () => (await sw.evaluate(() => Markloupe.loadSettings())).palette === 'custom')
      assert.equal(await pop.locator('.cc').isVisible(), true)
      assert.equal(await pop.inputValue('input[type=text][data-cc="dark.bg"]'), '#0d1117', '預設值')

      await setText('light.bg', '123')
      await until(async () => (await colors()).light?.bg === '#112233')
      assert.equal(await pop.$eval('[data-swatch="light.bg"]', el => getComputedStyle(el).backgroundColor), 'rgb(17, 34, 51)') // 色塊同步
      // 深色文字在深底上：對比不足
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
      await pop.locator('#cc-warning', { hasText: '請輸入色碼' }).waitFor()
      assert.equal(await pop.getAttribute('input[type=text][data-cc="light.bg"]', 'aria-invalid'), 'true')
      assert.equal((await colors()).light.bg, '#112233', '不合法時不寫入')

      await pop.click('#cc-reset')
      await until(async () => (await colors()).light.bg === '#ffffff')
      await until(async () => (await pop.inputValue('input[type=text][data-cc="light.bg"]')) === '#ffffff')
      assert.equal(await pop.textContent('#cc-warning'), '')

      await pop.click('.back:visible')
      await pop.click('.pal[data-palette=github]')
      await until(async () => (await sw.evaluate(() => Markloupe.loadSettings())).palette === 'github')
    } finally {
      await sw.evaluate(() => Markloupe.saveSettings({ palette: 'github', customColors: Markloupe.DEFAULTS.customColors }))
    }
  })
  await pop.screenshot({ path: join(shotDir, 'ml-popup.png') })
  await pop.close()
  await check('內文字型：襯線與自訂字型即時套用到內文，介面不受影響；自訂名稱不能注入樣式', async () => {
    const pp = await ctx.newPage()
    const font = sel => page.evaluate(s => getComputedStyle(document.querySelector(s)).fontFamily, sel)
    const ui = await font('.ml-toolbar')
    try {
      await gotoPopup(pp)
      await popupPage(pp, 'layout')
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
  await check('設定匯出與匯入：匯出同步範圍的設定；匯入直接選檔，不合法的值略過並告知', async () => {
    const before = await sw.evaluate(() => Markloupe.loadSettings())
    const pp = await ctx.newPage()
    try {
      await sw.evaluate(() => Markloupe.saveSettings({ theme: 'dark', customCss: 'h1 { color: red }', editorUrl: 'vscode-insiders://file/{path}' }))
      await gotoPopup(pp)
      await popupPage(pp, 'more')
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
      assert.equal(await pp.textContent('#status'), '已匯入 2 項設定，有 3 項格式不對，沒有匯入')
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
      await gotoPopup(tp, '?import')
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
      // 其他電腦的變更已經排隊等著套用時才關閉
      await sw.evaluate(async () => {
        await chrome.storage.local.set({ 'markloupe:sync': true })
        await Promise.all([Markloupe.setSyncEnabled(false), Markloupe.pullSync()])
      })
      assert.equal((await local()).lineHeight, 1.5, '排隊期間關閉，不套用')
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
  await pop.setViewportSize({ width: 380, height: 600 })
      try {
        await gotoPopup(pop)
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
        await Markloupe.setSyncEnabled(false) // 等前一項測試留下的同步做完，之後的也不再套用
        await chrome.storage.local.remove(['markloupe:settings'])
        await chrome.storage.local.set({
          'marklens:settings': { lineHeight: 1.6 },
          // 已開的分頁隨時會寫入自己的閱讀位置（markloupe:scroll），搬移時新鍵已有值就不搬；用分頁不會寫的鍵檢查一般的搬移
          'marklens:sample': { 'file:///a.md': 120 },
          'marklens:device': 'old-id',
          'markloupe:device': 'new-id',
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

  /* ---------- 介面多語系 ---------- */
  await check('語系檔：各語系的鍵與 $1 參數都與 en 一致，程式與頁面用到的鍵都存在，沒有用不到的鍵', async () => {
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
    // 鍵也會放在物件或陣列裡再交給 t()：整個字串等於鍵名就算用到
    const strings = new Set(files.filter(f => /\.(js|html|json)$/.test(f)).flatMap(f => readFileSync(join(root, f), 'utf8').match(/(?<=["'`])\w+(?=["'`])/g) || []))
    assert.deepEqual(Object.keys(en).filter(k => !strings.has(k) && !used.has(k)), [], '沒有用到的鍵')
  })
  await check('介面語言設定：指定简体中文，閱讀頁與 popup 改為簡體中文', async () => {
    await sw.evaluate(() => Markloupe.saveSettings({ uiLang: 'zh_CN' }))
    try {
      const lp = await openDoc()
      const tools = (await lp.locator('.ml-toolbar').innerText()).replace(/\s+/g, ' ')
      assert.ok(tools.includes('布局') && tools.includes('输出'), tools)
      assert.equal(await lp.locator('.ml-ask-input').getAttribute('placeholder'), '搜索章节、文件或功能')
      await lp.close()
      const pp = await ctx.newPage()
      await gotoPopup(pp)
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
      assert.ok(tools.includes('Layout') && tools.includes('Output'), tools)
      assert.equal(await lp.locator('.ml-ask-input').getAttribute('placeholder'), 'Sections, files, tools', 'placeholder')
      await lp.close()
      const wp = await ctx.newPage()
      await wp.goto(`chrome-extension://${extId}/src/welcome/welcome.html`)
      await wp.waitForSelector('#file-status[data-state="ok"]')
      await wp.waitForFunction(() => document.querySelector('h1').textContent === 'Welcome to Markloupe', null, { timeout: 3000 })
      assert.equal(await wp.evaluate(() => document.documentElement.lang), 'en', 'lang')
      await wp.close()
      // popup 切回自動時立即換回中文
      const pp = await ctx.newPage()
      await gotoPopup(pp)
      // popup 的文字是非同步填入的，等填好再檢查
      await pp.waitForFunction(() => document.querySelector('[data-go=layout] b').textContent === 'Layout', null, { timeout: 3000 })
      await popupPage(pp, 'more')
      await pp.selectOption('[name=uiLang]', 'auto')
      await pp.waitForFunction(() => document.querySelector('[data-go=layout] b').textContent === '版面')
      assert.equal((await sw.evaluate(() => Markloupe.loadSettings())).uiLang, 'auto')
      await pp.close()
    } finally {
      await sw.evaluate(() => Markloupe.saveSettings({ uiLang: 'auto' }))
    }
  })
  await check('英文介面：工具列、popup 與引導頁顯示英文', async () => {
    setMacLanguage('en-US')
    const enCtx = await chromium.launchPersistentContext(join(temp, 'profile-en'), {
      headless: true,
      channel: 'chromium',
      args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`, '--disable-extensions-file-access-check', '--lang=en-US'],
    })
    setMacLanguage('zh-TW')
    try {
      const enSw = enCtx.serviceWorkers()[0] || (await enCtx.waitForEvent('serviceworker'))
      await enSw.evaluate(() => Markloupe.saveSettings({ shell: 'toolbar' }))
      const ep = await enCtx.newPage()
      await ep.goto(localUrl)
      await ep.waitForSelector('#ml-root .markdown-body h1')
      const tools = (await ep.locator('.ml-toolbar').innerText()).replace(/\s+/g, ' ')
      assert.ok(tools.includes('Layout') && tools.includes('Output') && tools.includes('Auto'), tools)
      assert.match(await ep.textContent('.ml-toc-stats'), /^[\d,]+ words · \d+ min$/)
      assert.equal(await ep.getAttribute('img[alt="示意圖"]', 'aria-label'), 'Enlarge image: 示意圖')
      const pp = await enCtx.newPage()
      await pp.goto(`chrome-extension://${enSw.url().split('/')[2]}/src/popup/popup.html`)
      await pp.waitForFunction(() => document.querySelector('[data-go=layout] b').textContent === 'Layout', null, { timeout: 3000 })
      assert.equal(await pp.locator('#theme [data-v=auto]').textContent(), 'System')
      assert.equal(await pp.evaluate(() => document.documentElement.lang), 'en-US')
    } finally {
      await enCtx.close()
    }
  })
})
