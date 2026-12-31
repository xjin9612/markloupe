// 任務勾選寫回
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { act, check, ctx, errors, grantFolder, inContentScript, localMd, notUtf8Notice, openDoc, port, resizeView, revokeFolders, root, run, shotDir, skip, sw, until, work } from './harness.mjs'

await run(async () => {
  /* ---------- 任務勾選寫回 ---------- */
  // 授權資料夾是暫存目錄裡真實的 work/，頁面與背景程式讀寫的是同一批檔案
  await sw.evaluate(() => Markloupe.saveSettings({ autoRefresh: 'off' })) // 只看勾選本身的結果；需要自動更新的檢查各自開啟
  const tasksSrc = readFileSync(join(root, 'test/fixtures/tasks.md'), 'utf8')
  const crlfSrc = tasksSrc.replace(/\n/g, '\r\n')
  // 單獨的 \r 也是換行（markdown-it 與舊版 Mac 的換行）：「一」在第 2 行
  const crSrc = '# CR\r\r- [ ] 一\n- [ ] 二\n'
  const taskDir = join(work, 'work')
  mkdirSync(taskDir)
  writeFileSync(join(taskDir, 'tasks.md'), tasksSrc)
  writeFileSync(join(taskDir, 'tasks-crlf.md'), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(crlfSrc)]))
  writeFileSync(join(taskDir, 'cr.md'), crSrc)
  /** 背景程式裡，授權資料夾中的檔案；用來在寫回的途中模擬其他程式存檔 */
  await sw.evaluate(() => {
    self.taskFile = async name => (await Markloupe.Roots.list())[0].handle.getFileHandle(name)
    self.saveAs = async (name, data) => {
      const w = await (await self.taskFile(name)).createWritable()
      await w.write(data)
      await w.close()
    }
  })
  const files = {
    read: name => readFileSync(join(taskDir, name), 'utf8'),
    write: (name, data) => writeFileSync(join(taskDir, name), data),
  }
  const leftovers = () => readdirSync(taskDir).filter(f => f.endsWith('.crswap'))
  await grantFolder(taskDir)
  const tp = await openDoc(pathToFileURL(join(taskDir, 'tasks.md')).href)
  const box = text => tp.locator('.task-list-item', { hasText: text }).last().locator(':scope > input.ml-task-box, :scope > p > input.ml-task-box')
  const toast = () => tp.locator('.ml-toast.show').textContent()
  await check('勾選寫回：可勾選範圍（程式碼區塊與 HTML 清單不可勾）', async () => {
    assert.equal(await tp.locator('input.ml-task-box:not([disabled])').count(), 5)
    assert.equal(await tp.locator('input.ml-task-box[aria-disabled]').count(), 0)
    assert.equal(await box('HTML 寫的').isDisabled(), true)
    assert.equal(await tp.locator('pre input').count(), 0)
    assert.equal(await tp.locator('.ml-toc-tasks').first().textContent(), '1/6', '目錄的任務完成數')
  })
  await check('勾選寫回：寫入正確的行（含 front matter 偏移）', async () => {
    await box('第一項').click()
    await tp.waitForSelector('.ml-toast.show')
    assert.equal(await toast(), '已勾選並存檔復原')
    assert.equal(await box('第一項').isChecked(), true)
    assert.equal(files.read('tasks.md'), tasksSrc.replace('- [ ] 第一項', '- [x] 第一項'))
    assert.equal(await tp.locator('.ml-toc-tasks').first().textContent(), '2/6', '勾選後目錄的任務完成數跟著更新')
  })
  await check('勾選寫回：引用區塊、有序清單、巢狀清單', async () => {
    await box('引用中的任務').click()
    await tp.waitForFunction(() => document.querySelectorAll('input.ml-task-box:checked').length === 3)
    await box('有序清單任務').click()
    await tp.waitForFunction(() => document.querySelectorAll('input.ml-task-box:checked').length === 4)
    await tp.locator('li li', { hasText: '巢狀任務' }).locator('input').click()
    await tp.waitForFunction(() => document.querySelectorAll('input.ml-task-box:checked').length === 5)
    const t = files.read('tasks.md')
    assert.ok(t.includes('> - [x] 引用中的任務') && t.includes('1. [x] 有序清單任務') && t.includes('  - [x] 巢狀任務'), t)
    assert.ok(t.includes('- [x] 第二項\n'), '巢狀項目不應改到父項目')
    assert.ok(t.includes('- [ ] 程式碼區塊內，不可勾'))
  })
  await check('勾選寫回：取消勾選與復原', async () => {
    await box('第二項').click()
    await tp.waitForFunction(() => document.querySelector('.ml-toast.show')?.textContent.startsWith('已取消勾選'))
    assert.ok(files.read('tasks.md').includes('- [ ] 第二項'))
    await tp.click('.ml-toast button:text("復原")')
    await tp.waitForFunction(() => document.querySelector('.ml-toast.show')?.textContent.startsWith('已勾選'))
    assert.ok(files.read('tasks.md').includes('- [x] 第二項'))
  })
  await check('勾選寫回：檔案被其他地方修改時不寫入並重新載入', async () => {
    files.write('tasks.md', files.read('tasks.md') + '\n- [ ] 編輯器新增的項目\n')
    const before = files.read('tasks.md')
    await box('第一項').click()
    await tp.waitForFunction(() => document.querySelector('.ml-toast.show')?.textContent.includes('在別處改過'))
    assert.equal(files.read('tasks.md'), before)
    assert.equal(await box('編輯器新增的項目').count(), 1)
    await box('編輯器新增的項目').click()
    await tp.waitForFunction(() => document.querySelector('.ml-toast.show')?.textContent.startsWith('已勾選'))
    assert.ok(files.read('tasks.md').includes('- [x] 編輯器新增的項目'))
  })
  await check('勾選寫回：讀檔之後、寫入之前檔案又被修改時不寫入', async () => {
    const url = pathToFileURL(join(taskDir, 'tasks.md')).href
    const r = await sw.evaluate(async u => {
      const fh = await taskFile('tasks.md')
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
    await tp.reload()
    await tp.waitForSelector('.ml-task-box')
  })
  await check('勾選寫回：寫入途中檔案被其他程式存檔時放棄寫入，保留那次存檔', async () => {
    const url = pathToFileURL(join(taskDir, 'tasks.md')).href
    const r = await sw.evaluate(async u => {
      const fh = await taskFile('tasks.md')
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
    await tp.reload()
    await tp.waitForSelector('.ml-task-box')
  })
  const raceSrc = '# 競爭\n\n- [ ] 甲\n- [ ] 乙\n'
  const raceUrl = pathToFileURL(join(taskDir, 'race.md')).href
  await check('勾選寫回：兩個分頁同時勾選同一檔案，後到的回報衝突，不蓋掉先寫入的', async () => {
    files.write('race.md', raceSrc)
    const a = await openDoc(raceUrl)
    const b = await openDoc(raceUrl)
    const item = (pg, text) => pg.locator('.task-list-item', { hasText: text }).locator('input')
    // 寫入前的檢查都通過後才停留，讓兩個請求在檢查與寫入之間重疊
    await sw.evaluate(() => {
      self.realOpenVerified = openVerified
      self.openVerified = async (...args) => {
        await new Promise(r => setTimeout(r, 1000))
        return self.realOpenVerified(...args)
      }
    })
    try {
      await Promise.all([item(a, '甲').click(), item(b, '乙').click()])
      const toasts = await Promise.all([a, b].map(async pg => (await pg.waitForSelector('.ml-toast.show')).textContent()))
      const text = files.read('race.md')
      const won = toasts.findIndex(x => x.startsWith('已勾選並存檔'))
      assert.equal(toasts.filter(x => x.startsWith('已勾選並存檔')).length, 1, toasts.join(' | '))
      assert.ok(toasts[1 - won].includes('在別處改過'), toasts.join(' | '))
      assert.equal(text, raceSrc.replace(won ? '- [ ] 乙' : '- [ ] 甲', won ? '- [x] 乙' : '- [x] 甲'))
      // 後到的分頁已換成新內容，再點一次就寫入，兩項都保留
      const [late, first, second] = won ? [a, '乙', '甲'] : [b, '甲', '乙']
      assert.equal(await item(late, first).isChecked(), true)
      await item(late, second).click()
      await late.waitForFunction(() => document.querySelector('.ml-toast.show')?.textContent.startsWith('已勾選'))
      assert.equal(files.read('race.md'), raceSrc.replaceAll('[ ]', '[x]'))
    } finally {
      await sw.evaluate(() => void (self.openVerified = self.realOpenVerified))
      await a.close()
      await b.close()
    }
  })
  await check('勾選寫回：寫入後檔案又被存檔時回報衝突，保留那次存檔；一直讀不到時說明無法確認', async () => {
    const saved = raceSrc + '\n編輯器剛存的內容\n'
    const written = raceSrc.replace('[ ]', '[x]')
    // 寫入前後各讀一次頁面所在的檔案：第二次讀取之前編輯器存檔（saved），之後有 fails 次讀取失敗
    const mock = (save, fails) =>
      sw.evaluate(
        ([url, save, fails]) => {
          self.realFetch = self.fetch
          let reads = 0
          self.fetch = async (input, init) => {
            if (String(input) !== url || ++reads < 2) return self.realFetch(input, init)
            if (reads === 2 && save) await saveAs('race.md', save)
            if (reads < 2 + fails) throw new TypeError('Failed to fetch')
            return self.realFetch(input, init)
          }
        },
        [raceUrl, save, fails],
      )
    for (const [name, save, fails, message, file] of [
      ['寫入後被編輯器存檔', saved, 0, '檔案在別處改過，已重新載入', saved],
      ['寫入後被編輯器存檔，頭兩次讀不到', saved, 2, '檔案在別處改過，已重新載入', saved],
      ['寫入後暫時讀不到', null, 2, '已勾選並存檔', written],
      ['寫入後一直讀不到', null, 1000, '已存檔，但讀不到檔案', written],
    ]) {
      files.write('race.md', raceSrc)
      const pg = await openDoc(raceUrl)
      await mock(save, fails)
      try {
        await pg.locator('input.ml-task-box').first().click()
        const toast = await (await pg.waitForSelector('.ml-toast.show')).textContent()
        assert.ok(toast.startsWith(message), `${name}：${toast}`)
        assert.deepEqual([files.read('race.md'), leftovers()], [file, []], name)
      } finally {
        await sw.evaluate(() => void (self.fetch = self.realFetch))
        await pg.close()
      }
    }
  })
  await check('勾選寫回：寫入途中別的程式存檔，大小與修改時間都沒變時也不蓋掉', async () => {
    const time = new Date(1710012134000)
    const saved = raceSrc.replace('競爭', '外部')
    files.write('race.md', raceSrc)
    utimesSync(join(taskDir, 'race.md'), time, time)
    const pg = await openDoc(raceUrl)
    // 停在第一次寫入暫存檔之後：這時已讀過原檔，還沒做最後的檢查
    await sw.evaluate(() => {
      const proto = FileSystemWritableFileStream.prototype
      const { write } = proto
      self.mlAtWrite = null
      proto.write = async function (data) {
        proto.write = write
        await write.call(this, data)
        await new Promise(done => (self.mlAtWrite = done))
      }
    })
    try {
      await pg.locator('input.ml-task-box').first().click()
      await until(() => sw.evaluate(() => !!self.mlAtWrite), 5000)
      files.write('race.md', saved)
      utimesSync(join(taskDir, 'race.md'), time, time)
      await sw.evaluate(() => self.mlAtWrite())
      const toast = await (await pg.waitForSelector('.ml-toast.show')).textContent()
      assert.ok(toast.startsWith('檔案在別處改過'), toast)
      assert.equal(files.read('race.md'), saved)
    } finally {
      await sw.evaluate(() => self.mlAtWrite?.())
      await pg.close()
    }
  })
  await check('勾選寫回：從帶查詢參數的連結開啟時也能寫入', async () => {
    files.write('race.md', raceSrc)
    files.write('link.md', '# 連結\n\n[任務](race.md?v=1#%E7%AB%B6%E7%88%AD)\n')
    const pg = await openDoc(pathToFileURL(join(taskDir, 'link.md')).href)
    try {
      await pg.click('.markdown-body a:text("任務")')
      await pg.waitForURL(/race\.md\?v=1/)
      await pg.locator('input.ml-task-box').first().click()
      const toast = await (await pg.waitForSelector('.ml-toast.show')).textContent()
      assert.ok(toast.startsWith('已勾選'), toast)
      assert.equal(files.read('race.md'), raceSrc.replace('[ ]', '[x]'))
    } finally {
      await pg.close()
    }
  })
  await check('勾選寫回：旁邊留有很多別的暫存檔（.crswap）時照常寫入，那些檔案不動', async () => {
    // Chrome 在寫入途中當掉會留下暫存檔；有同名檔時瀏覽器依序改用 .1.crswap、.2.crswap…
    files.write('race.md', raceSrc)
    const names = Array.from({ length: 8 }, (_, n) => `race.md${n ? `.${n}` : ''}.crswap`)
    for (const f of names) files.write(f, raceSrc)
    const pg = await openDoc(raceUrl)
    try {
      await pg.locator('input.ml-task-box').first().click()
      await pg.waitForFunction(() => document.querySelector('.ml-toast.show')?.textContent.startsWith('已勾選'))
      assert.equal(files.read('race.md'), raceSrc.replace('[ ]', '[x]'))
      assert.deepEqual(leftovers().sort(), [...names].sort())
      for (const f of names) assert.equal(files.read(f), raceSrc, f)
    } finally {
      await pg.close()
      for (const f of leftovers()) rmSync(join(taskDir, f))
    }
  })
  await check('勾選寫回：確認位置的途中，編號較小的暫存檔剛好都被刪掉，仍找得到自己的', async () => {
    files.write('race.md', raceSrc)
    const pg = await openDoc(raceUrl)
    await sw.evaluate(async () => {
      const file = await taskFile('race.md')
      const others = []
      for (let n = 0; n < 4; n++) others.push(await file.createWritable())
      const proto = FileSystemWritableFileStream.prototype
      const { write } = proto
      proto.write = async function (data) {
        proto.write = write
        await write.call(this, data)
        for (const w of others) await w.abort()
      }
    })
    try {
      await pg.locator('input.ml-task-box').first().click()
      const toast = await (await pg.waitForSelector('.ml-toast.show')).textContent()
      assert.ok(toast.startsWith('已勾選'), toast)
      assert.deepEqual([files.read('race.md'), leftovers()], [raceSrc.replace('[ ]', '[x]'), []])
    } finally {
      await pg.close()
    }
  })
  await check('勾選寫回：寫入後讀不到檔案的提示，在畫面換成檔案的內容後收起；檔案變空時不重複「重新載入」', async () => {
    const interval = await sw.evaluate(async () => (await Markloupe.loadSettings()).refreshInterval)
    for (const [name, next] of [['存成新的內容', '# 另一份\n'], ['清空', '']]) {
      files.write('race.md', raceSrc)
      await sw.evaluate(() => Markloupe.saveSettings({ autoRefresh: 'local', refreshInterval: 300 }))
      const pg = await openDoc(raceUrl)
      // 寫入後的讀取都失敗，直到 mlReadable
      await sw.evaluate(url => {
        self.realFetch = self.fetch
        self.realToggle = HANDLERS['toggle-task']
        self.mlReadable = false
        let reads = -1
        HANDLERS['toggle-task'] = (...args) => ((reads = 0), self.realToggle(...args))
        self.fetch = async (input, init) => {
          if (String(input) === url && !self.mlReadable && reads >= 0 && ++reads > 1) throw new TypeError('Failed to fetch')
          return self.realFetch(input, init)
        }
      }, raceUrl)
      try {
        await pg.locator('input.ml-task-box').first().click()
        await pg.mouse.move(0, 0) // 滑鼠停在提示上時不拿掉按鈕
        await pg.locator('.ml-toast.show', { hasText: '讀不到檔案，畫面' }).waitFor()
        files.write('race.md', next)
        await sw.evaluate(() => void (self.mlReadable = true))
        if (next) {
          await until(() => pg.evaluate(() => document.querySelector('.markdown-body').textContent.includes('另一份')), 5000)
          assert.equal(await pg.locator('.ml-toast.show').count(), 0, name)
        } else {
          await pg.locator('.ml-notice', { hasText: '目前是空的' }).waitFor()
          assert.equal(await pg.locator('.ml-messages button:visible', { hasText: '重新載入' }).count(), 1, name)
        }
      } finally {
        await sw.evaluate(interval => {
          self.fetch = self.realFetch
          HANDLERS['toggle-task'] = self.realToggle
          return Markloupe.saveSettings({ autoRefresh: 'off', refreshInterval: interval })
        }, interval)
        await pg.close()
      }
    }
  })
  if (process.platform === 'win32') skip('勾選寫回：瀏覽器不接受的檔名說明原因', 'Windows 檔名不能含 ?')
  else {
    await check('勾選寫回：瀏覽器不接受的檔名說明原因', async () => {
      files.write('問號?.md', raceSrc)
      const pg = await openDoc(pathToFileURL(join(taskDir, '問號?.md')).href)
      try {
        await pg.locator('input.ml-task-box').first().click()
        const toast = await (await pg.waitForSelector('.ml-toast.show')).textContent()
        assert.ok(toast.startsWith('無法存檔：檔名或資料夾名稱有'), toast)
        assert.equal(files.read('問號?.md'), raceSrc)
      } finally {
        await pg.close()
      }
    })
  }
  await check('勾選寫回：上一項還在處理時點了別的任務，依序寫入；同一項連點只算一次', async () => {
    files.write('race.md', raceSrc)
    const pg = await openDoc(raceUrl)
    await sw.evaluate(() => {
      self.realToggle = HANDLERS['toggle-task']
      HANDLERS['toggle-task'] = async (...args) => {
        await new Promise(r => setTimeout(r, 300))
        return self.realToggle(...args)
      }
    })
    try {
      const busy = await pg.evaluate(() => {
        const [a, b] = document.querySelectorAll('input.ml-task-box')
        for (const el of [a, a, b, b]) el.click()
        return [a, b].map(el => el.classList.contains('ml-busy'))
      })
      assert.deepEqual(busy, [true, true], '等候中的也顯示處理中')
      await until(() => files.read('race.md') === raceSrc.replaceAll('[ ]', '[x]'), 5000)
      await pg.waitForFunction(() => !document.querySelector('.ml-busy'))
      assert.deepEqual(await pg.$$eval('input.ml-task-box', els => els.map(el => el.checked)), [true, true])
      await pg.waitForTimeout(800)
      assert.equal(files.read('race.md'), raceSrc.replaceAll('[ ]', '[x]'), '沒有多餘的寫入')
    } finally {
      await sw.evaluate(() => void (HANDLERS['toggle-task'] = self.realToggle))
      await pg.close()
    }
  })
  await check('勾選寫回：連續點了幾項就按列印，點過的都寫入，也都印出勾選的結果', async () => {
    const src = '# 列印\n\n- [ ] 甲\n- [ ] 乙\n- [ ] 丙\n'
    files.write('race.md', src)
    const pg = await openDoc(raceUrl)
    await sw.evaluate(() => {
      self.realToggle = HANDLERS['toggle-task']
      HANDLERS['toggle-task'] = async (...args) => {
        await new Promise(r => setTimeout(r, 700))
        return self.realToggle(...args)
      }
    })
    try {
      await pg.evaluate(() => {
        addEventListener('beforeprint', () => (window.mlPrinted = [...document.querySelectorAll('input.ml-task-box')].map(el => el.checked)))
        for (const el of document.querySelectorAll('input.ml-task-box')) el.click()
      })
      await act(pg, 'printAll')
      await pg.waitForFunction(() => window.mlPrinted, null, { timeout: 10000 })
      assert.deepEqual(await pg.evaluate(() => window.mlPrinted), [true, true, true])
      assert.equal(files.read('race.md'), src.replaceAll('[ ]', '[x]'))
      await pg.waitForFunction(() => !document.querySelector('.ml-busy'))
      assert.deepEqual(await pg.$$eval('input.ml-task-box', els => els.map(el => el.checked)), [true, true, true])
    } finally {
      await sw.evaluate(() => void (HANDLERS['toggle-task'] = self.realToggle))
      await pg.close()
    }
  })
  await check('勾選寫回：連續勾選與取消都寫入', async () => {
    files.write('race.md', raceSrc)
    const pg = await openDoc(raceUrl)
    try {
      for (const prefix of ['已勾選', '已取消勾選', '已勾選']) {
        await pg.evaluate(() => document.querySelector('.ml-toast')?.classList.remove('show'))
        await pg.locator('input.ml-task-box').first().click()
        await pg.waitForFunction(t => document.querySelector('.ml-toast.show')?.textContent.startsWith(t), prefix, { timeout: 5000 })
      }
      assert.equal(files.read('race.md'), raceSrc.replace('[ ]', '[x]'))
    } finally {
      await pg.close()
    }
  })
  await check('勾選寫回：寫入還沒完成就按列印，衝突的重新載入延到列印之後，讀最後存檔的內容（自動更新關閉時也是）', async () => {
    const doc = extra => `# 列印與勾選\n\n- [ ] 任務\n\n${'填充\n\n'.repeat(150)}![慢](http://127.0.0.1:${port}/slow.png)\n${extra}`
    for (const [name, conflict] of [['衝突', true], ['成功', false]]) {
      files.write('race.md', doc(''))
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
        if (conflict) files.write('race.md', doc('\n第一次存檔\n'))
        await pg.locator('input.ml-task-box').click()
        await act(pg, 'printAll')
        await pg.waitForTimeout(1500)
        if (conflict) files.write('race.md', doc('\n第二次存檔\n'))
        await pg.waitForFunction(() => document.querySelector('.ml-tool-output').ariaBusy !== 'true', null, { timeout: 12000 })
        const [text, checked] = await pg.evaluate(() => window.mlSnap)
        assert.ok(!text.includes('存檔'), `${name}：等待期間沒有重繪`)
        assert.equal(checked, !conflict, name)
        if (conflict) await pg.waitForFunction(() => document.querySelector('.markdown-body').textContent.includes('第二次存檔'), null, { timeout: 5000 })
        assert.equal(files.read('race.md'), conflict ? doc('\n第二次存檔\n') : doc('').replace('[ ]', '[x]'), name)
      } finally {
        await pg.close()
      }
    }
  })
  /** 顯示一則有長檔名與兩個按鈕的通知 */
  const longNotice = async (pg, name) => {
    await inContentScript(pg, `void Markloupe.notice(${JSON.stringify(`長路徑的通知：「work/${name}」，${'說明文字'.repeat(12)}`)}, [{ label: '重新載入', fn() {} }, { label: '關閉', fn: close => close() }])`)
    await pg.locator('.ml-notice', { hasText: '長路徑' }).waitFor()
  }
  await check('通知：等待列印時出現的另一則通知與它並存，直到各自關閉；窄視窗與長檔名時按鈕仍在畫面內', async () => {
    const name = `同名副本${'a'.repeat(86)}.md`
    const src = `# 通知\n\n- [ ] 任務\n\n${'填充\n\n'.repeat(150)}![慢](http://127.0.0.1:${port}/slow.png)\n`
    files.write(name, src)
    const url = pathToFileURL(join(taskDir, name)).href
    const pg = await openDoc(url)
    try {
      await pg.evaluate(() => addEventListener('beforeprint', () => (window.mlPrinted = true)))
      await pg.setViewportSize({ width: 420, height: 800 })
      await act(pg, 'printAll')
      const warn = pg.locator('.ml-notice', { hasText: '長路徑' })
      const wait = pg.locator('.ml-notice', { hasText: '正在準備列印' })
      await wait.waitFor({ timeout: 5000 })
      await longNotice(pg, name)
      await warn.waitFor({ timeout: 5000 })
      assert.equal(await wait.isVisible(), true, '後出現的通知不蓋掉列印的')
      const out = await pg.evaluate(() => [...document.querySelectorAll('.ml-notice, .ml-notice > *')].filter(el => {
        const r = el.getBoundingClientRect()
        return r.left < 0 || r.right > innerWidth || el.scrollWidth > el.clientWidth + 1
      }).map(el => el.textContent.slice(0, 20)))
      assert.deepEqual(out, [], '文字與按鈕都在視窗內')
      await wait.locator('button:text("取消")').click()
      await pg.waitForFunction(() => document.querySelector('.ml-tool-output').ariaBusy !== 'true')
      assert.equal(await pg.evaluate(() => window.mlPrinted), undefined, '取消後不列印')
      assert.equal(await warn.isVisible(), true, '取消列印後仍看得到另一則通知')
      await warn.locator('button:text("關閉")').click()
      assert.equal(await pg.locator('.ml-notice').count(), 0)
      // 短暫提示也要容得下長路徑
      await pg.evaluate(() => scrollTo(0, 0))
      await act(pg, 'copyLocation')
      const fits = await pg.waitForFunction(() => {
        const el = document.querySelector('.ml-toast.show')
        return el && { fits: el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth }
      })
      assert.deepEqual(await fits.jsonValue(), { fits: true })
    } finally {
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
        files.write(name, src)
        const pg = await openDoc(pathToFileURL(join(taskDir, name)).href)
        try {
          await pg.evaluate(() => addEventListener('beforeprint', () => (window.mlPrinted = true)))
          await resizeView(pg, 420, height)
          const warn = pg.locator('.ml-notice').filter({ hasNot: pg.locator('button:nth-of-type(1):last-child') })
          const wait = pg.locator('.ml-notice').filter({ has: pg.locator('button:nth-of-type(1):last-child') })
          if (warnFirst) await longNotice(pg, name)
          // 先把警告捲到最下面，之後出現的列印通知仍要看得到
          if (warnFirst) await pg.locator('.ml-notices').evaluate(el => (el.scrollTop = el.scrollHeight))
          await act(pg, 'printAll')
          await wait.waitFor()
          if (!warnFirst) await longNotice(pg, name)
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
          await pg.waitForFunction(() => document.querySelector('.ml-tool-output').ariaBusy !== 'true', null, { timeout: 1000 })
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
        await resizeView(pg, 420, height)
        const steps = [
          `Markloupe.notice('檔案不是 UTF-8 編碼，畫面保留舊內容', [{ label: '重新載入', fn() {} }, { label: '關閉', fn: close => close() }])`,
          `Markloupe.toast('還不能存檔：這個資料夾尚未授權'.repeat(4), [{ label: '授權資料夾', fn() {} }], 60000)`,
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
          // 滾輪可能是平滑捲動，等到捲完
          let at
          const reachable = async () =>
            (at = await button.evaluate(el => {
              const r = el.getBoundingClientRect()
              const [x, y] = [r.x + r.width / 2, r.y + r.height / 2]
              return document.elementFromPoint(x, y) === el ? [x, y] : null
            }))
          await until(reachable, 3000).catch(async () => assert.fail(`${label}：按不到「${await button.textContent()}」`))
          await pg.waitForTimeout(200)
          await pg.mouse.click(...(await reachable()))
        }
        const full = await pg.locator('.ml-notice').evaluate(el => el.getBoundingClientRect().height)
        await press('.ml-toast', pg.locator('.ml-toast button'))
        // 短暫提示收起後，空間還給通知
        await until(async () => (await rect('.ml-notices')).height >= full, 2000)
        await press('.ml-notices', pg.locator('.ml-notice button').last())
        assert.equal(await pg.locator('.ml-notice').count(), 0, label)
        // 列印通知的取消按鈕不必捲動就看得到，由短暫提示讓出高度
        await inContentScript(pg, steps.find(s => s.includes('toast')))
        await inContentScript(pg, `void Markloupe.notice('正在準備列印，圖表與圖片載入後開啟列印對話框'.repeat(2), [{ label: '取消', fn: close => close() }], { first: true })`)
        await pg.waitForTimeout(300)
        const cancel = await pg.locator('.ml-notice button').evaluate(el => {
          const r = el.getBoundingClientRect()
          const box = document.querySelector('.ml-notices').getBoundingClientRect()
          return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el && r.top >= box.top && r.bottom <= box.bottom
        })
        assert.ok(cancel, `${label}：取消列印`)
        // 短暫提示放得下整則才同時顯示，否則等通知關閉後再顯示
        const toastState = () => pg.locator('.ml-toast').evaluate(el => [el.classList.contains('show'), el.scrollHeight <= el.clientHeight + 1])
        const [shown, fits] = await toastState()
        assert.ok(!shown || fits, `${label}：短暫提示的按鈕沒有被裁掉`)
        if (height === 200) assert.equal(shown, false, `${label}：延後顯示`)
        // 兩則都出現之後視窗才縮小
        if (height === 300) {
          assert.equal(shown, true, label)
          await resizeView(pg, 420, 200)
          await until(async () => !(await toastState())[0], 2000)
        }
        await pg.locator('.ml-notice button').click()
        assert.equal((await toastState())[0], true, `${label}：通知關閉後看得到短暫提示`)
      } finally {
        await pg.close()
      }
    }
  })
  await check('勾選寫回：衝突時依實際讀到的內容更新與提示；讀到 Big5 或空檔時保留畫面，不說已重新載入', async () => {
    const src = '# 衝突\n\n- [ ] 任務\n\n原本的內文\n'
    const big5 = [...Buffer.from('# T\n\n- [ ] '), 0xa4, 0xa4, 0x0a]
    const utf8 = [...Buffer.from(src + '\n新的段落\n')]
    const kept = '檔案在別處改過，這次沒有存檔。畫面仍是舊內容'
    const reloaded = '檔案在別處改過，已重新載入'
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
      files.write('race.md', src)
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
            const fh = await taskFile('race.md')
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
          const fh = await taskFile('race.md')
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
          files.write('race.md', '# 重新載入後\n')
          await pg.locator('.ml-toast button').click()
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
        files.write('race.md', src)
        await sw.evaluate(autoRefresh => Markloupe.saveSettings({ autoRefresh }), autoRefresh)
        const pg = await openDoc(raceUrl)
        const state = () => pg.evaluate(() => [...document.querySelectorAll('.ml-task-box')].map(b => b.checked))
        const disk = async () => [...files.read('race.md').matchAll(/- \[(.)\]/g)].map(m => m[1] === 'x')
        // 第一次寫入途中，檔案在別處被修改，造成衝突；衝突後第一次讀取一回來就停住後面的讀取
        await sw.evaluate(src => {
          const proto = FileSystemWritableFileStream.prototype
          const { write } = proto
          proto.write = async function (data) {
            proto.write = write
            await write.call(this, data)
            const fh = await taskFile('race.md')
            await new Promise(r => setTimeout(r, 20))
            const w = await fh.createWritable()
            await w.write(src + '\n別處的修改\n')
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
          await act(pg, 'printAll')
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
      ['Big5', [...half, 0xa4, 0xa4, 0x0a], '檔案在別處改過，這次沒有存檔'],
      ['空檔', [], '檔案在別處改過，這次沒有存檔'],
      ['讀取失敗', null, '檔案在別處改過，這次沒有存檔'],
      ['完整的內容', [...Buffer.from('# Half\n\n- [ ] 新的任務\n')], '檔案在別處改過，已重新載入'],
    ]) {
      files.write('race.md', src)
      const pg = await openDoc(raceUrl)
      files.write('race.md', src + '\n別處的修改\n')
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
    files.write('race.md', src)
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
      files.write('race.md', src + '\n別處的修改\n')
      await pg.locator('input.ml-task-box').click()
      const toast = await (await pg.waitForSelector('.ml-toast.show')).textContent()
      assert.ok(toast.startsWith('檔案在別處改過，這次沒有存檔'), toast)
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
      ['衝突後重新讀取到新的內容', src + '\n別處的修改\n', '檔案在別處改過，已重新載入'],
    ]) {
      files.write('race.md', src)
      await sw.evaluate(() => Markloupe.saveSettings({ autoRefresh: 'local', refreshInterval: 300 }))
      const pg = await openDoc(raceUrl)
      try {
        const n = await notUtf8Notice(pg)
        const since = Date.now()
        await sw.evaluate(async bytes => {
          const fh = await taskFile('race.md')
          const w = await fh.createWritable()
          await w.write(new Uint8Array(bytes))
          await w.close()
        }, big5)
        await n.after(since, name)
        // 以分頁在背景讓自動更新停下來：之後只有勾選會換掉畫面的內容
        await inContentScript(pg, `Object.defineProperty(document, 'hidden', { get: () => true, configurable: true })`)
        await pg.waitForTimeout(500)
        files.write('race.md', disk)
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
      ['一直讀取失敗', Array(50).fill('fail'), 'local', 'taskUnreadable', '無法存檔：目前讀不到檔案'],
      ['一直是 Big5', Array(50).fill(big5), 'local', 'taskNotUtf8', '無法存檔：檔案不是 UTF-8'],
      ['先讀取失敗，之後是 Big5', ['fail', ...Array(50).fill(big5)], 'local', 'taskUnreadable', '無法存檔：檔案不是 UTF-8'],
    ]) {
      files.write('race.md', src)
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
        if (result === '無法存檔：目前讀不到檔案') assert.equal(now, 'taskUnreadable', name)
        if (result === '無法存檔：檔案不是 UTF-8') assert.equal(now, 'taskNotUtf8', name)
        assert.equal(await box.getAttribute('aria-disabled'), now === 'taskNotUtf8' ? 'true' : null, name)
        await box.click({ force: true })
        const toast = await (await pg.waitForSelector('.ml-toast.show')).textContent()
        assert.ok(toast.startsWith(result), `${name}：${toast}`)
        assert.equal(files.read('race.md'), result === '已勾選' ? written : src, name)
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
        files.write('race.md', text)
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
          assert.equal(files.read('race.md'), text.replace('[ ]', '[x]'), name)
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
      const w = await (await taskFile('race.md')).createWritable()
      await w.write(new Uint8Array(b))
      await w.close()
    }, big5)
    const pg = await openDoc(raceUrl)
    try {
      files.write('race.md', src)
      await pg.locator('input.ml-task-box').click({ force: true })
      await pg.waitForFunction(() => document.querySelector('.ml-toast.show')?.textContent === '已重新讀取檔案。請確認內容後再勾選一次')
      assert.equal(files.read('race.md'), src)
      await pg.locator('input.ml-task-box').click()
      await pg.waitForFunction(() => document.querySelector('.ml-toast.show')?.textContent.startsWith('已勾選'))
      assert.equal(files.read('race.md'), written)
    } finally {
      await pg.close()
    }
  })
  await check('勾選寫回：頁面採用寫入後或衝突時的內容後，檔案立即被改回原狀，自動更新仍讀到變更', async () => {
    for (const status of ['ok', 'conflict']) {
      files.write('race.md', raceSrc)
      const r = await sw.evaluate(
        async ([url, src, want]) => {
          const fh = await taskFile('race.md')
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
    assert.equal(files.read('tasks-crlf.md'), '\ufeff' + crlfSrc.replace('1. [ ] 有序清單任務', '1. [x] 有序清單任務'))
    await cp.close()
  })
  await check('勾選寫回：單獨的 \\r 換行，寫入點的那一行', async () => {
    const cp = await openDoc(pathToFileURL(join(taskDir, 'cr.md')).href)
    await cp.locator('.task-list-item', { hasText: '一' }).locator('input').click()
    await cp.waitForFunction(() => document.querySelector('.ml-toast.show')?.textContent.startsWith('已勾選'))
    assert.equal(files.read('cr.md'), crSrc.replace('- [ ] 一', '- [x] 一'))
    await cp.close()
  })
  await check('勾選寫回：未授權時提示授權', async () => {
    await revokeFolders()
    const before = files.read('tasks.md')
    await box('第一項').click()
    await tp.waitForFunction(() => document.querySelector('.ml-toast.show')?.textContent.includes('尚未授權'))
    assert.equal(await tp.locator('.ml-toast button:text("授權資料夾")').count(), 1)
    assert.equal(files.read('tasks.md'), before)
  })
  await check('勾選寫回：授權的資料夾要重新確認權限（重開 Chrome 之後）時提示前往確認，確認後可寫入', async () => {
    await grantFolder(taskDir)
    files.write('tasks.md', tasksSrc)
    // 模擬 Chrome 重開後的狀態，確認權限前連裡面有哪些檔案都讀不到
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
      await click('請重新確認「work」的權限，才能存檔確認權限')
      await sw.evaluate(() => self.confirmRoots())
      assert.equal(files.read('tasks.md'), tasksSrc, '確認前不寫入')
      await pg.evaluate(() => document.querySelector('.ml-toast').classList.remove('show'))
      await click('已勾選並存檔復原')
      assert.equal(files.read('tasks.md'), tasksSrc.replace('- [ ] 第一項', '- [x] 第一項'))
    } finally {
      await pg.close()
      await sw.evaluate(() => self.confirmRoots())
      await revokeFolders()
    }
  })
  await check('勾選寫回：關閉設定後勾選框唯讀，點擊時說明原因', async () => {
    await sw.evaluate(() => Markloupe.saveSettings({ taskWrite: false }))
    try {
    const p2 = await openDoc(pathToFileURL(join(taskDir, 'tasks.md')).href)
    const before = files.read('tasks.md')
    const b = p2.locator('.task-list-item', { hasText: '第一項' }).locator('input')
    assert.equal(await b.getAttribute('data-ml-readonly'), 'taskReadonlyOff')
    const was = await b.isChecked()
    await b.click({ force: true }) // Playwright 不點 aria-disabled 的元件，使用者點得到
    await p2.waitForFunction(() => document.querySelector('.ml-toast.show')?.textContent === '勾選存檔已關閉。請按 Markloupe 圖示開啟')
    assert.equal(await b.isChecked(), was, '勾選狀態不變')
    assert.equal(files.read('tasks.md'), before, '檔案不變')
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
    assert.equal(await b.getAttribute('aria-disabled'), 'true')
    await b.click({ force: true }) // Playwright 不點 aria-disabled 的元件，使用者點得到
    await p3.waitForFunction(() => document.querySelector('.ml-toast.show')?.textContent === '無法存檔：檔案不是 UTF-8 編碼')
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
      assert.equal(r.boxes.length, 5)
      for (const [reason, title] of r.boxes) {
        assert.equal(reason, 'taskNotUtf8')
        assert.equal(title, '無法存檔：檔案不是 UTF-8 編碼')
      }
    } finally {
      await p4.close()
    }
  })
  await check('勾選寫回：多個授權資料夾都有這個路徑時，只寫入頁面所在的那一份；只授權了別處的同名檔案就不寫，內容與修改時間都相同時也一樣', async () => {
    const copyDir = join(work, 'copy', 'work')
    mkdirSync(copyDir, { recursive: true })
    const mine = join(taskDir, 'tasks.md')
    const copy = join(copyDir, 'tasks.md')
    const url = pathToFileURL(mine).href
    const ticked = tasksSrc.replace('- [ ] 第一項', '- [x] 第一項')
    const other = tasksSrc.replace('第二項', '另一份檔案')
    const time = new Date(Date.now() - 60000)
    // work 與 work/work 是巢狀的授權資料夾，指向同一個檔案
    for (const [name, copySrc, folders, expect, written] of [
      ['別處的內容不同', other, [copyDir, work, taskDir], '已勾選並存檔', true],
      ['別處的內容與修改時間都相同', tasksSrc, [copyDir, work, taskDir], '已勾選並存檔', true],
      ['只授權了別處的，內容不同', other, [copyDir], '還不能存檔：這個資料夾尚未授權', false],
      ['只授權了別處的，內容與修改時間都相同', tasksSrc, [copyDir], '還不能存檔：這個資料夾尚未授權', false],
    ]) {
      writeFileSync(mine, tasksSrc)
      writeFileSync(copy, copySrc)
      for (const f of [mine, copy]) utimesSync(f, time, time)
      await revokeFolders()
      for (const d of folders) await grantFolder(d)
      const pg = await openDoc(url)
      try {
        const task = pg.locator('.task-list-item', { hasText: '第一項' }).first().locator('input')
        await task.click()
        await pg.waitForFunction(t => document.querySelector('.ml-toast.show')?.textContent.startsWith(t), expect)
        assert.equal(await task.isChecked(), written, name)
        assert.deepEqual([readFileSync(mine, 'utf8'), readFileSync(copy, 'utf8')], [written ? ticked : tasksSrc, copySrc], name)
        assert.equal(statSync(copy).mtimeMs, time.getTime(), `${name}：別處的檔案沒有被寫過`)
        assert.deepEqual([...leftovers(), ...readdirSync(copyDir)], ['tasks.md'], `${name}：沒有留下暫存檔`)
      } finally {
        await pg.close()
      }
    }
    // 別處的副本找到之後、讀取之前被移走：略過它，照常寫入頁面所在的那一份
    writeFileSync(mine, tasksSrc)
    writeFileSync(copy, tasksSrc)
    await revokeFolders()
    for (const d of [copyDir, taskDir]) await grantFolder(d)
    await sw.evaluate(() => {
      const { locate } = Markloupe.Roots
      Markloupe.Roots.locate = async (...args) => {
        Markloupe.Roots.locate = locate
        const r = await locate(...args)
        await (await Markloupe.Roots.list())[0].handle.removeEntry('tasks.md')
        return r
      }
    })
    const gone = await openDoc(url)
    try {
      await gone.locator('.task-list-item', { hasText: '第一項' }).first().locator('input').click()
      const toast = await (await gone.waitForSelector('.ml-toast.show')).textContent()
      assert.ok(toast.startsWith('已勾選'), `副本被移走：${toast}`)
      assert.equal(readFileSync(mine, 'utf8'), ticked)
    } finally {
      await gone.close()
    }
    // 別處的副本先被試到，而且被鎖住（例如另一個分頁正在寫入）：略過它，照常寫入頁面所在的那一份
    writeFileSync(mine, tasksSrc)
    writeFileSync(copy, tasksSrc)
    await revokeFolders()
    for (const d of [copyDir, taskDir]) await grantFolder(d)
    await sw.evaluate(async () => {
      const file = await (await Markloupe.Roots.list())[0].handle.getFileHandle('tasks.md')
      self.mlLock = await file.createWritable({ mode: 'exclusive' })
    })
    const pg = await openDoc(url)
    try {
      await pg.locator('.task-list-item', { hasText: '第一項' }).first().locator('input').click()
      await pg.waitForFunction(() => document.querySelector('.ml-toast.show')?.textContent.startsWith('已勾選'))
      assert.deepEqual([readFileSync(mine, 'utf8'), readFileSync(copy, 'utf8')], [ticked, tasksSrc], '副本被鎖住')
    } finally {
      await sw.evaluate(() => self.mlLock.abort())
      await pg.close()
    }
    await revokeFolders()
  })
  await check('授權頁載入（沒有授權資料夾時顯示空白說明）', async () => {
    await revokeFolders()
    const g = await ctx.newPage()
    g.on('pageerror', e => errors.push(e.message))
    await g.goto(`chrome-extension://${sw.url().split('/')[2]}/src/grant/grant.html?back=1`)
    await g.waitForSelector('#empty:not([hidden])')
    assert.equal(await g.locator('#back-row').isVisible(), true)
    assert.equal(await g.getAttribute('#status', 'role'), 'status', '操作結果由螢幕閱讀器念出')
    await g.screenshot({ path: join(shotDir, 'ml-grant.png') })
    await g.close()
  })
  await check('授權頁：完整路徑由文件網址反推；同名資料夾分得出來；移除後可以復原', async () => {
    const grantUrl = `chrome-extension://${sw.url().split('/')[2]}/src/grant/grant.html`
    const other = join(work, 'elsewhere', 'work') // 與 taskDir 同名
    mkdirSync(other, { recursive: true })
    writeFileSync(join(other, 'tasks.md'), tasksSrc)
    const mine = join(taskDir, 'tasks.md')
    writeFileSync(mine, tasksSrc)
    await revokeFolders()
    for (const d of [taskDir, other]) await grantFolder(d)
    const g = await ctx.newPage()
    g.on('pageerror', e => errors.push(e.message))
    try {
      const lines = () => g.locator('#roots .name small').allTextContents()
      await g.goto(grantUrl)
      await g.waitForSelector('#roots li')
      assert.deepEqual(await lines(), ['存檔一次後會顯示完整路徑', '存檔一次後會顯示完整路徑'])
      // 從文件過來：只有文件所在的那一個知道路徑，內容相同的同名資料夾不算；檔案沒有變動
      await g.goto(`${grantUrl}?${new URLSearchParams({ doc: pathToFileURL(mine).href })}`)
      await g.waitForSelector('#roots .path')
      assert.deepEqual(await lines(), [taskDir, '存檔一次後會顯示完整路徑'])
      assert.equal(readFileSync(mine, 'utf8'), tasksSrc)
      assert.deepEqual([...readdirSync(taskDir), ...readdirSync(other)].filter(f => f.includes('crswap')), [])
      // 存檔一次之後
      const pg = await openDoc(pathToFileURL(join(other, 'tasks.md')).href)
      await pg.locator('.task-list-item', { hasText: '第一項' }).first().locator('input').click()
      await pg.waitForFunction(() => document.querySelector('.ml-toast.show')?.textContent.startsWith('已勾選'))
      await pg.close()
      await g.goto(grantUrl)
      await g.waitForSelector('#roots li')
      assert.deepEqual(await lines(), [taskDir, other])
      // 移除、復原：順序與路徑不變
      await g.locator('#roots .ml-lk').first().click()
      await g.waitForFunction(() => document.querySelectorAll('#roots li').length === 1)
      assert.equal(await g.textContent('#status'), '已移除「work」，檔案沒有變動')
      await g.click('#undo')
      await g.waitForFunction(() => document.querySelectorAll('#roots li').length === 2)
      assert.deepEqual(await lines(), [taskDir, other])
      // 權限要重新確認：按鈕換成「可存檔」，「移除」不移動
      await g.evaluate(() => {
        const { queryPermission } = FileSystemHandle.prototype
        let asked = false
        FileSystemHandle.prototype.requestPermission = async () => ((asked = true), 'granted')
        FileSystemHandle.prototype.queryPermission = function (o) {
          return asked ? queryPermission.call(this, o) : Promise.resolve('prompt')
        }
      })
      await g.locator('#roots .ml-lk').last().click()
      await g.click('#undo')
      await g.waitForFunction(() => document.querySelectorAll('#roots .ml-button:not(.ml-gone)').length === 2)
      const removeBox = () => g.locator('#roots .ml-lk').first().boundingBox()
      const at = await removeBox()
      await g.locator('#roots .ml-button').first().click()
      await g.waitForFunction(() => document.querySelectorAll('#roots .can:not(.ml-gone)').length === 2)
      assert.deepEqual(await removeBox(), at)
      assert.equal(await g.evaluate(() => document.activeElement.textContent), '移除', '焦點留在同一列')
    } finally {
      await g.close()
      await revokeFolders()
    }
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
})
