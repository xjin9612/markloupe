// 自動更新：讀檔的各種情況、標出改動
import { createServer } from 'node:http'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { check, ctx, emptyText, errors, exportFrom, inContentScript, listen, notUtf8Notice, notUtf8Text, openDoc, pageUntil, run, shotDir, sw, until, watchNotice, work } from './harness.mjs'

await run(async () => {
  const long = `# 長文\n\n${Array.from({ length: 200 }, (_, i) => `第 ${i} 段`).join('\n\n')}\n`
  const big5Doc = Buffer.concat([Buffer.from('# T\n\n'), Buffer.from([0xa4, 0xa4, 0x0a])]) // A4 A4 是 Big5 的「中」，不是合法的 UTF-8
  const big5Other = Buffer.concat([Buffer.from('# U\n\n'), Buffer.from([0xa4, 0x40, 0x0a])]) // 另一份 Big5 內容（A4 40 是「一」）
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
  await check('自動更新：0 個位元組的檔案也接管，寫入內容後顯示；清空後按重新載入也一樣', async () => {
    const file = join(work, 'zero.md')
    const shows = (pg, text) => until(() => pg.evaluate(t => !!document.querySelector('#ml-root .markdown-body')?.textContent.includes(t), text).catch(() => false), 10000)
    writeFileSync(file, '')
    const pg = await ctx.newPage()
    try {
      await pg.goto(pathToFileURL(file).href)
      await pg.waitForSelector('#ml-root .markdown-body', { state: 'attached' })
      writeFileSync(file, '# 第一次\n')
      await shows(pg, '第一次')
      writeFileSync(file, '')
      await pg.locator('.ml-notice button', { hasText: '重新載入' }).click()
      await until(() => pg.evaluate(() => document.querySelector('#ml-root .markdown-body')?.textContent === '').catch(() => false), 10000)
      writeFileSync(file, '# 第二次\n')
      await shows(pg, '第二次')
    } finally {
      await pg.close()
    }
  })

  await check('自動更新：網頁的間隔有下限，連續失敗時逐次加倍，恢復後照常更新', async () => {
    const before = errors.length
    const times = []
    let body = '# 網頁\n\n第 1 版\n'
    let status = 200
    const server = createServer((_req, res) => {
      times.push(Date.now())
      res.writeHead(status, { 'content-type': 'text/markdown; charset=utf-8' })
      res.end(body)
    })
    const port = await listen(server)
    const old = await sw.evaluate(async () => {
      const { autoRefresh, refreshInterval } = await Markloupe.loadSettings()
      await Markloupe.saveSettings({ autoRefresh: 'all', refreshInterval: 300 })
      return { autoRefresh, refreshInterval }
    })
    const pg = await openDoc(`http://insecure.test:${port}/poll.md`)
    const gaps = async n => {
      const from = times.length
      await until(() => times.length >= from + n, 15000)
      return times.slice(from - 1, from + n).map((t, i, all) => t - all[i - 1]).slice(1)
    }
    try {
      assert.equal(await inContentScript(pg, 'Markloupe.app.refreshDelay()'), 5000, '設定 300 ms 時，網頁仍是 5 秒')
      const local = await openDoc(`http://127.0.0.1:${port}/poll.md`)
      const delays = await inContentScript(local, '[0, 1, 9].map(n => ((Markloupe.app.webFailures = n), Markloupe.app.refreshDelay()))')
      await local.close()
      assert.deepEqual(delays, [300, 600, 5000], '自己電腦上的網頁照設定的間隔，連不上時最長 5 秒')
      // 縮短下限與上限，不必等那麼久
      await inContentScript(pg, 'Markloupe.WEB_REFRESH_MS = 400; Markloupe.WEB_REFRESH_MAX_MS = 1600; Markloupe.app.startRefresh()')
      await gaps(1)
      status = 500
      await gaps(1)
      const failing = await gaps(3)
      for (const [i, min] of [800, 1600, 1600].entries()) assert.ok(failing[i] >= min - 50 && failing[i] < min + 700, `連續失敗的間隔：${failing}`)
      ;[status, body] = [200, '# 網頁\n\n第 2 版\n']
      await until(() => pg.evaluate(() => document.querySelector('.markdown-body').textContent.includes('第 2 版')), 5000)
      const [, normal] = await gaps(2)
      assert.ok(normal < 800, `恢復後的間隔：${normal}`)
    } finally {
      await sw.evaluate(old => Markloupe.saveSettings(old), old)
      await pg.close()
      server.close()
      errors.splice(before, Infinity, ...errors.slice(before).filter(e => !e.includes('status of 500')))
    }
  })

  await check('自動更新：網站一直不回應時，那一次請求到期就放棄，之後照常更新；傳輸緩慢但持續有資料時照常讀完', async () => {
    let count = 0
    const server = createServer((req, res) => {
      if (req.url !== '/hang.md') return res.writeHead(404).end() // 瀏覽器會自己要 favicon
      if (++count === 2) return // 第二次請求一直不回應
      res.writeHead(200, { 'content-type': 'text/markdown; charset=utf-8' })
      if (count === 3) {
        // 每 250 ms 送一段，整份要 1.5 秒；中文字拆在兩段裡
        const body = Buffer.from('# 慢慢傳完\n')
        const parts = Array.from({ length: 6 }, (_, i) => body.subarray((i * body.length) / 6, ((i + 1) * body.length) / 6))
        const timer = setInterval(() => (parts.length ? res.write(parts.shift()) : (clearInterval(timer), res.end())), 250)
        return
      }
      res.end(`# 網頁\n\n第 ${count} 次\n`)
    })
    const port = await listen(server)
    const old = await sw.evaluate(async () => {
      const { autoRefresh } = await Markloupe.loadSettings()
      await Markloupe.saveSettings({ autoRefresh: 'all' })
      return { autoRefresh }
    })
    const pg = await openDoc(`http://127.0.0.1:${port}/hang.md`)
    try {
      await inContentScript(pg, 'Markloupe.WEB_REFRESH_MS = 300; Markloupe.WEB_IDLE_MS = 500; Markloupe.app.startRefresh()')
      await until(() => pg.evaluate(() => document.title === '慢慢傳完'), 10000)
      await until(() => pg.evaluate(() => /第 [4-9] 次/.test(document.querySelector('.markdown-body').textContent)), 10000)
    } finally {
      await sw.evaluate(old => Markloupe.saveSettings(old), old)
      await pg.close()
      server.closeAllConnections()
      server.close()
    }
  })

  await check('自動更新：標出改動與換算閱讀位置共用同一次逐行比對', () =>
    watchReads(
      'diff-once.md',
      async ({ pg, save }) => {
        await pg.evaluate(() => scrollTo(0, 2000))
        await pg.waitForFunction(() => scrollY > 1000)
        await inContentScript(pg, `(() => {
          const real = Markloupe.diffLines
          window.mlDiffs = 0
          Markloupe.diffLines = (...args) => (window.mlDiffs++, real(...args))
        })()`)
        await save(`# 開頭多一行\n\n${long}`, ['text'])
        await until(() => pg.evaluate(() => document.querySelector('.markdown-body h1').dataset.mlText === '開頭多一行'), 5000)
        assert.equal(await inContentScript(pg, 'window.mlDiffs'), 1)
      },
      { first: long },
    ),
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
})
