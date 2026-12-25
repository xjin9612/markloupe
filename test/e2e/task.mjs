// 任務勾選寫回
import { readFileSync, writeFileSync, copyFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { check, ctx, errors, inContentScript, localMd, notUtf8Notice, openDoc, page, port, root, run, shotDir, sw, until, work } from './harness.mjs'

await run(async () => {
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
})
