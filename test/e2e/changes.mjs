// 自動更新標出改動：標在哪裡、什麼時候算看過
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { check, exportFrom, inContentScript, openDoc, pageUntil, run, shotDir, sw, work } from './harness.mjs'

await run(async () => {
  // 重新載入後從頂端開始：還原位置會與測試自己的捲動互相影響
  await sw.evaluate(() => Markloupe.saveSettings({ rememberScroll: false, refreshInterval: 300 }))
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
    const b = document.querySelector('.ml-toolbar .ml-changes')
    return b.classList.contains('ml-gone') ? 0 : Number(b.textContent.match(/\d+/)[0])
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
    assert.equal(await cp.textContent('.ml-toolbar .ml-changes'), '2 處改動')
    const inView = text => cp.evaluate(t => {
      const el = [...document.querySelectorAll('.ml-changed')].find(e => e.textContent.includes(t))
      const r = el.getBoundingClientRect()
      return r.top >= 0 && r.bottom <= innerHeight
    }, text)
    await cp.click('.ml-toolbar .ml-changes')
    assert.ok(await inView('填充段落 45 改'))
    await cp.click('.ml-toolbar .ml-changes')
    assert.ok(await inView('尾段 D'))
    assert.equal(await cp.textContent('.ml-changed-current'), '尾段 D。')
    // 尾段在文件結尾捲不到中間，再按要回到第一處，而不是停在原地
    await cp.click('.ml-toolbar .ml-changes')
    assert.equal(await cp.textContent('.ml-changed-current'), '填充段落 45 改。')
    assert.ok(await inView('填充段落 45 改'))
    await pageUntil(cp, () => document.querySelector('.ml-toolbar .ml-changes').textContent.includes('1 處改動'), 10000)
    await cp.click('.ml-toolbar .ml-changes')
    await pageUntil(cp, () => document.querySelector('.ml-toolbar .ml-changes').classList.contains('ml-gone'), 10000)
    assert.equal(await cp.locator('.ml-changed').count(), 0)
  })

  await check('自動更新標出改動：在畫面上連續停留 3 秒才算看過，中途離開就重新計時', async () => {
    await reset()
    await cp.evaluate(() => scrollTo(0, 0))
    await edit(base.replace('填充段落 30。', '填充段落 30 改。'), '填充段落 30 改')
    const show = () => cp.evaluate(() => document.querySelector('.ml-changed').scrollIntoView({ block: 'center' }))
    const leave = () => cp.evaluate(() => scrollTo(0, 0))
    for (let i = 0; i < 2; i++) {
      await show()
      await cp.waitForTimeout(700)
      await leave()
      await cp.waitForTimeout(i ? 3300 : 300)
    }
    assert.equal(await count(), 1, '只是捲過，標記保留')
    const from = Date.now()
    await show()
    await pageUntil(cp, () => document.querySelector('.ml-toolbar .ml-changes').classList.contains('ml-gone'), 10000)
    assert.ok(Date.now() - from >= 2900, `停留 ${Date.now() - from} ms 就消失`)
  })

  await check('自動更新標出改動：標記沒有露出來不計時（工具列、固定表頭、圖片檢視器遮住，收合，刪除線在畫面外），露出來才算', async () => {
    const MARK = '.ml-changed, .ml-changed-del, .ml-changed-del-end'
    const code = `\`\`\`js\n${Array.from({ length: 80 }, (_, i) => `const n${i} = ${i}`).join('\n')}\n\`\`\`\n`
    const doc = `# 標題\n\n![圖](export/img/pic.png)\n\n開頭。\n\n要刪除。\n\n${code}\n${filler}\n## 章節\n\n章節內容。\n\n## 後面\n\n${filler}`
    const both = `# 標題\n\n${filler}\n要刪除甲。\n\n${code}\n要刪除乙。\n`
    const table = `# 標題\n\n| 甲 | 乙 |\n|---|---|\n${Array.from({ length: 100 }, (_, i) => `| ${i} | 第 ${i} 列 |`).join('\n')}\n`
    const fold = () => cp.evaluate(() => [...document.querySelectorAll('.markdown-body h2')].find(h => h.textContent.includes('章節')).querySelector('.ml-fold').click())
    /** 把標記所在區塊的上緣捲到畫面的 y */
    const markTo = y => cp.evaluate(([s, y]) => scrollBy(0, document.querySelector(s).getBoundingClientRect().top - y), [MARK, y])
    // hide：讓標記藏起來；hidden：確認藏的方式是這一項要測的；show：讓標記露出來，只用捲動或點擊，不移動滑鼠
    for (const { name, from = doc, to, hide, hidden, show } of [
      {
        name: '工具列遮住',
        to: doc.replace('填充段落 30。', '填充段落 30 改。'),
        hide: () => markTo(6),
        hidden: el => el.getBoundingClientRect().bottom > 0,
        show: () => markTo(200),
      },
      {
        name: '收合',
        to: doc.replace('章節內容。', '章節內容改。'),
        hide: async () => {
          await fold()
          await markTo(400)
        },
        hidden: el => el.getBoundingClientRect().top > 0 && el.getBoundingClientRect().top < innerHeight,
        show: fold,
      },
      {
        name: '圖片檢視器',
        to: doc.replace('開頭。', '開頭改。'),
        hide: () => cp.click('.markdown-body img'),
        hidden: el => document.documentElement.classList.contains('ml-viewing') && el.getBoundingClientRect().bottom < innerHeight,
        show: () => cp.evaluate(() => document.querySelector('.ml-viewer').click()),
      },
      {
        name: '刪除線在畫面上方',
        to: doc.replace('要刪除。\n\n', ''),
        hide: () => markTo(-400),
        hidden: el => el.getBoundingClientRect().bottom > 100,
        show: () => markTo(200),
      },
      {
        name: '上下都有刪除線，都在畫面外',
        from: both,
        to: both.replace(/要刪除.。\n\n?/g, ''),
        hide: () => markTo(-400),
        hidden: el => el.matches('.ml-changed-del.ml-changed-del-end') && el.getBoundingClientRect().bottom > innerHeight,
        show: () => markTo(200),
      },
      {
        name: '全螢幕表格的固定表頭遮住',
        from: table,
        to: table.replace('第 50 列', '第 50 列改'),
        hide: async () => {
          await inContentScript(cp, `Markloupe.setFullscreen(document.querySelector('.ml-table'), true)`)
          await cp.evaluate(s => {
            const row = document.querySelector(s)
            const th = row.closest('table').tHead.rows[0].cells[0]
            row.closest('.ml-table-scroll').scrollTop = 1000
            row.closest('.ml-table-scroll').scrollTop += row.getBoundingClientRect().bottom - th.getBoundingClientRect().bottom + 1
          }, MARK)
        },
        hidden: el => {
          const th = el.closest('table').tHead.rows[0].cells[0].getBoundingClientRect()
          const r = el.getBoundingClientRect()
          return r.bottom <= th.bottom && r.bottom > th.top
        },
        show: () => cp.evaluate(() => (document.querySelector('.ml-table-scroll').scrollTop -= 100)),
      },
    ]) {
      writeFileSync(file, from)
      await cp.reload()
      await cp.waitForSelector('#ml-root .markdown-body h1')
      await cp.bringToFront()
      writeFileSync(file, to)
      await cp.waitForSelector(MARK, { state: 'attached', timeout: 8000 })
      await hide()
      assert.ok(await cp.locator(MARK).first().evaluate(hidden), name)
      await cp.waitForTimeout(3700)
      assert.equal(await count(), 1, `${name}：標記保留`)
      const since = Date.now()
      await show()
      await pageUntil(cp, () => document.querySelector('.ml-toolbar .ml-changes').classList.contains('ml-gone'), 8000).catch(() => assert.fail(`${name}：露出來之後標記沒有消失`))
      assert.ok(Date.now() - since >= 2900, `${name}：露出來 ${Date.now() - since} ms 就消失`)
    }
  })

  /** 記下含有 text 的標記出現與消失的時間（頁面的 performance.now） */
  const watchMark = text =>
    cp.evaluateHandle(text => {
      const seen = { shown: null, gone: null }
      new MutationObserver(() => {
        const on = [...document.querySelectorAll('.ml-changed')].some(el => el.textContent.includes(text))
        if (on) (seen.shown ??= performance.now()), (seen.gone = null)
        else if (seen.shown) seen.gone ??= performance.now()
      }).observe(document.querySelector('.markdown-body'), { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] })
      return seen
    }, text)

  await check('自動更新標出改動：別處持續存檔時照常計時，同一處又改過就重新計時', async () => {
    await cp.setViewportSize({ width: 1700, height: 1500 }) // 每一處改動都在畫面中
    await reset()
    await cp.evaluate(() => scrollTo(0, 0))
    const first = await watchMark('第一段 X')
    const other = await watchMark('有兩行 X')
    let text = base.replace('第一段。', '第一段 X。').replace('有兩行。', '有兩行 X。')
    await edit(text, '有兩行 X')
    for (let i = 1; i <= 5; i++) {
      await cp.waitForTimeout(500)
      text = text.replace(/有兩行 X+。/, `有兩行 X${'X'.repeat(i)}。`).replace('最後一段', `新的一段 ${i}。\n\n最後一段`)
      await edit(text, `新的一段 ${i}`)
    }
    const changedAt = await cp.evaluate(() => performance.now())
    await pageUntil(cp, () => document.querySelectorAll('.ml-changed').length === 0, 10000)
    const [a, b] = [await first.jsonValue(), await other.jsonValue()]
    assert.ok(a.gone - a.shown >= 2900 && a.gone - a.shown < 4500, `沒再改過的：${a.gone - a.shown} ms`)
    assert.ok(b.gone - changedAt >= 2500, `最後一次改動後 ${b.gone - changedAt} ms`)
    await cp.setViewportSize({ width: 1700, height: 950 })
  })

  await check('自動更新標出改動：連續刪除相鄰的段落，每次都重新標出並重新計時', async () => {
    const doc = (parts, tail = '結尾') => `# 標題\n\n前。\n\n${parts.map(p => `${p}。\n\n`).join('')}後。\n\n${tail}。\n`
    const dels = () => cp.locator('.ml-changed-del').count()
    const open = async parts => {
      writeFileSync(file, doc(parts))
      await cp.reload()
      await cp.waitForSelector('#ml-root .markdown-body h1')
      await cp.bringToFront()
    }
    const gone = text => cp.waitForFunction(s => !document.querySelector('.markdown-body').textContent.includes(s), text, { timeout: 8000 })
    // 往後刪、往前刪
    for (const [one, two] of [['乙', '丙'], ['丙', '乙']]) {
      await open(['甲', '乙', '丙', '丁'])
      const left = ['甲', '乙', '丙', '丁'].filter(p => p !== one)
      writeFileSync(file, doc(left))
      await gone(one)
      await cp.waitForTimeout(1500) // 第一次的還沒看過
      writeFileSync(file, doc(left.filter(p => p !== two)))
      await gone(two)
      await cp.waitForTimeout(2000)
      assert.equal(await dels(), 1, `先刪${one}再刪${two}：重新計時`)
    }
    // 第一次的刪除已看過，因為還有別的改動沒看過而繼續比對同一份基準
    await open(['甲', '乙', '丙', '丁'])
    const tall = (parts, tail) => doc(parts, `${filler}\n${tail}`)
    writeFileSync(file, tall(['甲', '乙', '丙', '丁'], '結尾'))
    await cp.waitForFunction(() => document.querySelector('.markdown-body').textContent.includes('填充段落 60'))
    await cp.reload()
    await cp.waitForSelector('#ml-root .markdown-body h1')
    writeFileSync(file, tall(['甲', '丙', '丁'], '結尾改'))
    await gone('乙')
    await pageUntil(cp, () => document.querySelectorAll('.ml-changed-del').length === 0, 8000)
    assert.equal(await count(), 1, '畫面外的改動還沒看過')
    writeFileSync(file, tall(['甲', '丙', '丁'], '結尾再改'))
    await cp.waitForFunction(() => document.querySelector('.markdown-body').textContent.includes('結尾再改'))
    assert.equal(await dels(), 0, '刪除處沒再變動，不再標示')
    writeFileSync(file, tall(['甲', '丁'], '結尾再改'))
    await gone('丙')
    assert.equal(await dels(), 1, '又刪除相鄰的段落')
  })

  await check('自動更新標出改動：刪除線在很高的區塊上緣時，按鈕捲到刪除線', async () => {
    const code = `\`\`\`js\n${Array.from({ length: 80 }, (_, i) => `const n${i} = ${i}`).join('\n')}\n\`\`\`\n`
    const doc = `# 標題\n\n要刪除。\n\n${code}\n${filler}`
    writeFileSync(file, doc)
    await cp.reload()
    await cp.waitForSelector('#ml-root .markdown-body h1')
    await cp.evaluate(() => scrollTo(0, document.documentElement.scrollHeight))
    writeFileSync(file, doc.replace('要刪除。\n\n', ''))
    await cp.waitForSelector('.ml-changed-del', { state: 'attached', timeout: 8000 })
    await cp.click('.ml-toolbar .ml-changes')
    const top = await cp.locator('.ml-changed-del').evaluate(el => el.getBoundingClientRect().top)
    assert.ok(top > 60 && top < 900, `刪除線在 ${top}`)
  })

  await check('自動更新標出改動：切換到其他分頁就停止計時，回來後重新計時', async () => {
    await reset()
    await cp.evaluate(() => scrollTo(0, 0))
    await edit(base.replace('第一段。', '第一段 T。'), '第一段 T')
    // 自動化的分頁一律可見：在 content script 的環境改寫 document.hidden 模擬切換分頁
    const hide = on => inContentScript(cp, `Object.defineProperty(document, 'hidden', { configurable: true, get: () => ${on} }); document.dispatchEvent(new Event('visibilitychange'))`)
    await cp.waitForTimeout(1500)
    await hide(true)
    await cp.waitForTimeout(3300)
    assert.equal(await count(), 1, '在其他分頁時不計時')
    const from = Date.now()
    await hide(false)
    await pageUntil(cp, () => document.querySelector('.ml-toolbar .ml-changes').classList.contains('ml-gone'), 8000)
    assert.ok(Date.now() - from >= 2900, `回來 ${Date.now() - from} ms 就消失`)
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
    await cp.click('.ml-toolbar .ml-changes')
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
})
