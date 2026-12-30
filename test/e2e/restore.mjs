// 自動更新後還原使用者調整過的狀態：摺疊、展開、捲動、圖表、表格、目錄、搜尋結果與選取文字
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { check, inContentScript, openDoc, pageUntil, run, sw, visible, work } from './harness.mjs'

const paras = n => Array.from({ length: n }, (_, i) => `第 ${i} 段，用來撐高頁面。`).join('\n\n')
const fence = (lang, body) => `\`\`\`${lang}\n${body}\n\`\`\`\n`
let files = 0
/** 開啟內容是 first 的文件；update(text) 改寫檔案並等畫面更新 */
async function withDoc(first, fn) {
  const file = join(work, `restore-${++files}.md`)
  writeFileSync(file, first)
  const pg = await openDoc(pathToFileURL(file).href)
  let n = 0
  const update = async text => {
    writeFileSync(file, `${text}\n\n更新標記${++n}。\n`)
    await pg.waitForFunction(s => document.querySelector('.markdown-body').textContent.includes(s), `更新標記${n}。`, { timeout: 10000 })
  }
  try {
    await fn(pg, update)
  } finally {
    await pg.close()
  }
}

await run(async () => {
  await sw.evaluate(() => Markloupe.saveSettings({ refreshInterval: 300 }))

  await check('更新後還原：同名章節各自的摺疊；改標題仍摺疊；刪掉摺疊的章節時不改摺下一節', async () => {
    const sec = (title, body) => `## ${title}\n\n${body}\n\n`
    const folds = pg => pg.$$eval('.markdown-body h2', els => els.map(e => `${e.nextElementSibling.textContent}${e.classList.contains('ml-folded') ? '＊' : ''}`))
    const fold = (pg, i) => pg.locator('.markdown-body h2 .ml-fold').nth(i).click()
    for (const [i, want] of [[0, ['新', '甲＊', '乙']], [1, ['新', '甲', '乙＊']]]) {
      await withDoc(`# T\n\n${sec('範例', '甲')}${sec('範例', '乙')}`, async (pg, update) => {
        await fold(pg, i)
        await update(`# T\n\n${sec('範例', '新')}${sec('範例', '甲')}${sec('範例', '乙')}`)
        assert.deepEqual(await folds(pg), want)
      })
    }
    await withDoc(`# T\n\n${sec('一', '甲')}${sec('二', '乙')}${sec('三', '丙')}`, async (pg, update) => {
      await fold(pg, 0)
      await update(`# T\n\n${sec('一改', '甲')}${sec('二', '乙')}${sec('三', '丙')}`)
      assert.deepEqual(await folds(pg), ['甲＊', '乙', '丙'])
      await update(`# T\n\n${sec('二', '乙')}${sec('三', '丙')}`)
      assert.deepEqual(await folds(pg), ['乙', '丙'])
    })
  })

  await check('更新後還原：手動展開與收起的 <details>、front matter、可摺疊提示框；沒動過的照原文', async () => {
    const doc = (attr, body) => `---\na: 1\n---\n# T\n\n<details><summary>甲</summary>\n\n內容\n\n</details>\n\n<details${attr}><summary>乙</summary>\n\n內容\n\n</details>\n\n::: details 丙\n內容\n:::\n\n> [!NOTE]- 丁\n> 內容\n\n> [!TIP]+ 戊\n> 內容\n\n${body}`
    const open = pg => pg.$$eval('.markdown-body details', els => els.map(e => e.open))
    await withDoc(doc('', '一'), async (pg, update) => {
      for (const i of [0, 1, 3, 4, 5]) await pg.locator('.markdown-body summary').nth(i).click()
      const want = [true, true, false, true, true, false]
      assert.deepEqual(await open(pg), want)
      await update(doc('', '二'))
      assert.deepEqual(await open(pg), want)
      await update(doc(' open', '三'))
      assert.deepEqual(await open(pg), [true, true, true, true, true, false], '原文改成預設展開')
    })
  })

  await check('更新後還原：整份大改而無法逐行比對時，名稱相同的 <details> 依順序對應', async () => {
    const doc = v => `# T\n\n${[1, 2, 3].map(i => `<details><summary>更多</summary>\n\n${v} ${i}\n\n</details>\n\n`).join('')}${Array.from({ length: 400 }, (_, i) => `${v} 第 ${i} 行`).join('\n\n')}`
    await withDoc(doc('舊'), async (pg, update) => {
      await pg.locator('.markdown-body summary').nth(1).click()
      await update(doc('新'))
      assert.deepEqual(await pg.$$eval('.markdown-body details', els => els.map(e => e.open)), [false, true, false])
    })
  })

  await check('更新後還原：程式碼的自動換行、程式碼與表格的橫向捲動；前面插入別的區塊也對得上', async () => {
    const code = fence('js', `const x = '${'a'.repeat(400)}'`)
    const other = fence('js', `const y = '${'b'.repeat(400)}'`)
    const cols = Array.from({ length: 30 }, (_, i) => `很長的欄位名稱${i}`)
    const table = `| ${cols.join(' | ')} |\n|${'---|'.repeat(30)}\n| ${cols.join(' | ')} |\n`
    await withDoc(`# T\n\n${code}\n${other}\n${table}`, async (pg, update) => {
      const state = () => pg.evaluate(() => ({
        codes: [...document.querySelectorAll('.ml-code')].map(e => [e.classList.contains('ml-code-wrap-toggled'), e.querySelector('pre').scrollLeft]),
        table: document.querySelector('.ml-table-scroll').scrollLeft,
      }))
      await pg.locator('.ml-code-wrap-btn').nth(1).click()
      await pg.evaluate(() => {
        document.querySelector('.ml-code pre').scrollLeft = 120
        document.querySelector('.ml-table-scroll').scrollLeft = 150
      })
      assert.deepEqual(await state(), { codes: [[false, 120], [true, 0]], table: 150 })
      await update(`# T\n\n${fence('js', 'new()')}\n${code}\n${other}\n${table}`)
      assert.deepEqual(await state(), { codes: [[false, 0], [false, 120], [true, 0]], table: 150 })
      assert.equal(await pg.locator('.ml-code-wrap-btn').nth(2).getAttribute('aria-pressed'), 'true')
    })
  })

  await check('原始文字模式中更新：返回閱讀後，程式碼與表格維持橫向捲動的位置', async () => {
    const code = fence('js', `const x = '${'a'.repeat(400)}'`)
    await withDoc(`# T\n\n${code}`, async (pg, update) => {
      const left = () => pg.$$eval('.ml-code pre', els => els.map(e => e.scrollLeft))
      await pg.$eval('.ml-code pre', el => (el.scrollLeft = 120))
      await pg.keyboard.press('r')
      await update(`# T\n\n${fence('js', 'new()')}\n${code}`)
      await update(`# T\n\n${fence('js', 'new()')}\n${code}\n結尾`)
      await pg.keyboard.press('r')
      assert.deepEqual(await left(), [0, 120])
    })
  })

  await check('更新後還原：前面插入表頭相同的表格時，排序與篩選留在原本的表格；全螢幕表格維持捲動位置', async () => {
    const table = first => `| 名稱 | 數量 |\n|---|---:|\n| ${first} | 30 |\n| b | 5 |\n| c | 120 |\n| d | 8 |\n| e | 60 |\n`
    await withDoc(`# T\n\n${table('a')}`, async (pg, update) => {
      await pg.click('th:has-text("數量")')
      await pg.fill('.ml-table-filter', '0')
      await update(`# T\n\n${table('z')}\n中間\n\n${table('a')}`)
      const tables = await pg.$$eval('.ml-table', els => els.map(e => [e.querySelector('th[aria-sort]')?.textContent ?? '', e.querySelector('input').value, e.querySelectorAll('tbody tr:not([hidden])').length]))
      assert.deepEqual(tables, [['', '', 5], ['數量', '0', 3]])
    })
    const rows = Array.from({ length: 100 }, (_, i) => `| 列${i} | ${i} |`).join('\n')
    const long = `# T\n\n| 名稱 | 數量 |\n|---|---|\n${rows}\n`
    await withDoc(long, async (pg, update) => {
      await pg.click('.ml-table-full-btn')
      await pg.$eval('.ml-table-scroll', el => (el.scrollTop = 700))
      await update(long)
      assert.equal(await pg.$eval('.ml-table-full .ml-table-scroll', el => el.scrollTop), 700)
    })
  })

  await check('更新後還原：同時插入表頭相同的表格並修改原本的，篩選仍留在原本的表格；程式碼也一樣', async () => {
    const table = (name, n) => `| 名稱 | 數量 |\n|---|---:|\n| ${name} | 30 |\n| b | ${n} |\n| c | 120 |\n| d | 8 |\n| e | 60 |\n`
    const code = (name, n) => fence('js', `const ${name} = 1\nshared()\n${name}(${n})\nreturn ${name}`)
    await withDoc(`# T\n\n${table('a', 5)}\n${code('a', 5)}`, async (pg, update) => {
      await pg.fill('.ml-table-filter', '0')
      await pg.click('.ml-code-wrap-btn')
      await update(`# T\n\n${table('z', 5)}\n${code('z', 5)}\n中間\n\n${table('a', 6)}\n${code('a', 6)}`)
      assert.deepEqual(await pg.$$eval('.ml-table-filter', els => els.map(e => e.value)), ['', '0'])
      assert.deepEqual(await pg.$$eval('.ml-code', els => els.map(e => e.classList.contains('ml-code-wrap-toggled'))), [false, true])
    })
  })

  await check('更新後還原：新增的表格、圖表或章節和原本的很像時，依所在章節、內容、行號對應', async () => {
    const table = (coffee, tea = 20) => `| 商品 | 價格 |\n|---|---:|\n| Coffee | ${coffee} |\n| Tea | ${tea} |\n| Milk | 30 |\n| Juice | 40 |\n| Water | 50 |\n`
    const report = (month, body) => `## ${month}\n\n### 商品\n\n${body}\n`
    const filters = async (before, after) => {
      let values
      await withDoc(`# T\n\n${before}`, async (pg, update) => {
        await pg.fill('.ml-table-filter', 'Coffee')
        await update(`# T\n\n${after}`)
        values = await pg.$$eval('.ml-table-filter', els => els.map(e => e.value))
      })
      return values
    }
    const old = report('十二月', table(10))
    assert.deepEqual(await filters(old, report('一月', table(9)) + report('十二月', table(11))), ['', 'Coffee'], '一樣像')
    assert.deepEqual(await filters(old, report('一月', table(9)) + report('十二月', table(11, 21))), ['', 'Coffee'], '新增的更像')
    assert.deepEqual(await filters(old, report('一月', table(10)) + report('十二月', table(11))), ['', 'Coffee'], '複製後修改原本的')
    const rewritten = '| 商品 | 價格 |\n|---|---:|\n| Bread | 1 |\n| Cake | 2 |\n| Salt | 3 |\n| Rice | 4 |\n| Coffee | 5 |\n'
    assert.deepEqual(await filters(old, report('一月', table(9)) + report('十二月', rewritten)), ['', 'Coffee'], '原本的每一列都改過')
    assert.deepEqual(await filters(old, `## 十二月\n\n${report('一月', table(10))}`), ['Coffee'], '移到別的章節')
    assert.deepEqual(await filters(`十二月\n\n${table(10)}`, `一月\n\n${table(9)}\n十二月\n\n${table(11)}`), ['', 'Coffee'], '沒有章節')

    const chart = (name, to) => `## ${name}\n\n${fence('mermaid', `flowchart LR\n  A[Start] --> B[${to}]\n  B --> C[Done]`)}\n`
    await withDoc(`# T\n\n${chart('Payment', 'Payment')}`, async (pg, update) => {
      await pg.waitForSelector('.ml-mermaid-view svg', { timeout: 20000 })
      await pg.click('.ml-mermaid-full-btn')
      const full = () => pg.$eval('.ml-mermaid-full', el => el.previousElementSibling.dataset.mlText)
      await update(`# T\n\n${chart('Auth', 'Auth')}${chart('Payment', 'Payment v2')}`)
      assert.equal(await full(), 'Payment')
      await update(`# T\n\n${chart('Refund', 'Payment v2')}${chart('Auth', 'Auth')}${chart('Payment', 'Payment v3')}`)
      assert.equal(await full(), 'Payment', '複製後修改原本的')
    })

    const chapter = (name, body) => `## ${name}\n\n### 範例\n\n${body}\n\n共同的說明\n\n`
    await withDoc(`# T\n\n${chapter('乙', '原本')}`, async (pg, update) => {
      await pg.locator('h3 .ml-fold').click()
      await update(`# T\n\n${chapter('甲', '新增')}${chapter('乙', '改過')}`)
      assert.deepEqual(await pg.$$eval('.markdown-body h3', els => els.map(e => e.classList.contains('ml-folded'))), [false, true])
    })
  })

  await check('更新後還原：兩章的內容互換或輪換時跟著內容走；內容依序移到下一章時留在原本的章節', async () => {
    const rows = { 亞洲: ['Taipei', 'Tokyo', 'Seoul', 'Osaka', 'Bangkok'], 歐洲: ['Paris', 'Berlin', 'Rome', 'Madrid', 'Vienna'], 美洲: ['Lima', 'Quito', 'Bogota', 'Havana', 'Boston'], 非洲: ['Cairo', 'Lagos', 'Accra', 'Tunis', 'Dakar'] }
    const table = (name, n = 1) => `| 城市 | 數量 |\n|---|---:|\n${rows[name].map((r, i) => `| ${r} | ${i ? i * 10 : n} |`).join('\n')}\n`
    const doc = (...bodies) => `# T\n\n${bodies.map((b, i) => `## 第 ${i} 章\n\n${b}\n`).join('')}`
    const [asia, europe, america, africa] = Object.keys(rows).map(name => table(name))
    const similar = n => table('亞洲', n).replace('Seoul', 'Busan').replace('Osaka', 'Kyoto')
    const plus = (t, ...names) => t + names.map(n => `| ${n} | 0 |\n`).join('')
    const totals = ['Other', 'Total', 'Tax', 'Fee', 'Net', 'Sum']
    for (const [name, before, after, want] of [
      ['互換', [asia, europe], [europe, asia], ['', 'Taipei']],
      ['互換後各改一列', [asia, europe], [table('歐洲', 2), table('亞洲', 2)], ['', 'Taipei']],
      ['三章輪換', [asia, europe, america], [europe, america, asia], ['', '', 'Taipei']],
      ['互換並新增第三張', [asia, europe], [`${europe}\n${america}`, asia], ['', '', 'Taipei']],
      ['互換並修改第三張', [`${asia}\n${america}`, europe], [`${europe}\n${table('美洲', 2)}`, asia], ['', '', 'Taipei']],
      ['互換並修改第三張，第三張和換走的有相同的列', [`${asia}\n${similar(1)}`, europe], [`${europe}\n${similar(2)}`, asia], ['', '', 'Taipei']],
      ['三章輪換並新增', [asia, europe, america], [`${europe}\n${africa}`, america, asia], ['', '', '', 'Taipei']],
      ['互換並新增第三張，三張有相同的列', [plus(asia, 'Other'), plus(europe, 'Other')], [`${plus(europe, 'Other')}\n${plus(america, 'Other')}`, plus(asia, 'Other')], ['', '', 'Taipei']],
      ['互換並新增第三張，只和換走的有相同的列', [plus(asia, 'Other'), europe], [`${europe}\n${plus(america, 'Other')}`, plus(asia, 'Other')], ['', '', 'Taipei']],
      ['互換並新增第三張，三張大半的列相同', [plus(asia, ...totals), plus(europe, ...totals)], [`${plus(europe, ...totals)}\n${plus(america, ...totals)}`, plus(asia, ...totals)], ['', '', 'Taipei']],
      ['依序移到下一章', [asia, europe], [america, asia], ['Taipei', '']],
      ['依序移到下一章並新增', [asia, europe], [`${america}\n${africa}`, asia], ['Taipei', '', '']],
      ['互相複製到對方的章節後修改', [asia, europe], [`${table('亞洲', 2)}\n${europe}`, `${table('歐洲', 2)}\n${asia}`], ['Taipei', '', '', '']],
    ]) {
      await withDoc(doc(...before), async (pg, update) => {
        await pg.locator('.ml-table-filter').first().fill('Taipei')
        await update(doc(...after))
        assert.deepEqual(await pg.$$eval('.ml-table-filter', els => els.map(e => e.value)), want, name)
      })
    }

    const chapters = (...bodies) => doc(...bodies.map(b => `### 範例\n\n${b}\n`))
    await withDoc(chapters('甲', '乙'), async (pg, update) => {
      await pg.locator('h3 .ml-fold').first().click()
      await update(chapters('乙', '甲'))
      assert.deepEqual(await pg.$$eval('.markdown-body h3', els => els.map(e => e.classList.contains('ml-folded'))), [false, true], '同名的小節')
    })
  })

  await check('更新後還原：複製到別的章節後，改寫原本的圖表或表頭，狀態不會跑到複製的那一份', async () => {
    const chart = body => fence('mermaid', body)
    const other = chart('sequenceDiagram\n  Bob->>Al: hi')
    const start = 'flowchart LR\n  A[Start] --> B[Done]'
    for (const [name, before, after, rest] of [
      ['單行', 'flowchart LR; A-->B', 'flowchart LR; A-->C', ''],
      ['方向與節點都改', start, 'flowchart TD\n  X[Begin] --> Y[End]', ''],
      ['同一章還有另一張', start, 'flowchart TD\n  X[Begin] --> Y[End]', `\n${other}`],
    ]) {
      await withDoc(`# T\n\n## 原本\n\n${chart(before)}${rest}`, async (pg, update) => {
        await pg.waitForSelector('.ml-mermaid-view svg', { timeout: 20000 })
        await pg.locator('.ml-mermaid-full-btn').first().click()
        await update(`# T\n\n## 複製\n\n${chart(before)}\n## 原本\n\n${chart(after)}${rest}`)
        assert.equal(await pg.$eval('.ml-mermaid-full', el => [...document.querySelectorAll('.ml-mermaid')].indexOf(el)), 1, name)
      })
    }

    const table = head => `| ${head} | 數量 |\n|---|---:|\n| a | 1 |\n| b | 2 |\n| c | 3 |\n| d | 4 |\n| e | 5 |\n`
    await withDoc(`# T\n\n## 原本\n\n${table('名稱')}`, async (pg, update) => {
      await pg.fill('.ml-table-filter', 'a')
      await update(`# T\n\n## 複製\n\n${table('名稱')}\n## 原本\n\n${table('品名')}`)
      assert.deepEqual(await pg.$$eval('.ml-table-filter', els => els.map(e => e.value)), ['', ''])
    })
  })

  await check('更新後還原：全螢幕的表格或圖表移進摺疊的章節、收合的 <details> 時展開，離開後頁面可以捲動', async () => {
    const table = '| 名稱 | 數量 |\n|---|---|\n| a | 1 |\n'
    const chart = fence('mermaid', 'flowchart LR\n  A --> B')
    for (const [block, cls] of [[table, 'ml-table'], [chart, 'ml-mermaid']]) {
      for (const wrap of [s => s, s => `<details><summary>更多</summary>\n\n${s}\n</details>\n`]) {
        await withDoc(`# T\n\n## 甲\n\n${block}\n## 乙\n\n內容\n`, async (pg, update) => {
          if (cls === 'ml-mermaid') await pg.waitForSelector('.ml-mermaid-view svg', { timeout: 20000 })
          await pg.locator('h2 .ml-fold').nth(1).click()
          await pg.click(`.${cls}-full-btn`)
          await update(`# T\n\n## 甲\n\n## 乙\n\n內容\n\n${wrap(block)}`)
          const box = await pg.locator(`.${cls}-full`).boundingBox()
          assert.ok(box?.height > 300, `${cls}：${box?.height}`)
          await pg.keyboard.press('Escape')
          assert.equal(await pg.evaluate(() => document.documentElement.classList.contains('ml-noscroll')), false)
        })
      }
    }
  })

  await check('更新後還原：圖表顯示的原始碼與全螢幕的縮放；語法錯誤修好後顯示圖表', async () => {
    const doc = (body, text) => `# T\n\n${fence('mermaid', `flowchart LR\n  ${body}`)}\n${text}`
    await withDoc(doc('A --> B', '一'), async (pg, update) => {
      await pg.waitForSelector('.ml-mermaid-view svg', { timeout: 20000 })
      const source = () => pg.$eval('.ml-mermaid', el => el.classList.contains('ml-mermaid-source'))
      await pg.click('.ml-mermaid-toggle')
      await update(doc('A --> C', '二'))
      assert.equal(await source(), true, '改了圖表仍顯示原始碼')
      await pg.click('.ml-mermaid-toggle')
      await pg.waitForSelector('.ml-mermaid-view svg')
      await pg.click('.ml-mermaid-full-btn')
      await pg.locator('.ml-mermaid-zoom').first().click()
      const zoom = () => pg.$eval('.ml-mermaid-full', el => ['--ml-zoom', '--ml-pan-x', '--ml-pan-y'].map(n => el.style.getPropertyValue(n)))
      const before = await zoom()
      assert.equal(before[0], '1.25')
      await update(doc('A --> C', '三'))
      assert.deepEqual(await zoom(), before)
      await pg.locator('.ml-mermaid-zoom').first().click()
      assert.equal((await zoom())[0], '1.5625', '從還原的倍率繼續縮放')
      await pg.keyboard.press('Escape')
      await update(doc('A[ --> C', '四'))
      await pg.waitForSelector('.ml-mermaid-error')
      await update(doc('A --> D', '五'))
      await pg.waitForSelector('.ml-mermaid-view svg')
      assert.equal(await source(), false)
    })
  })

  await check('更新後還原：有原始碼相同的圖表時，插入另一張或修改這一張，全螢幕的仍是原本那一張', async () => {
    const chartTo = to => fence('mermaid', `flowchart LR\n  A --> ${to}`)
    const chart = chartTo('B')
    await withDoc(`# T\n\n## 甲\n\n${chart}\n## 乙\n\n${chart}`, async (pg, update) => {
      await pg.waitForFunction(() => document.querySelectorAll('.ml-mermaid-view svg').length === 2, null, { timeout: 20000 })
      const section = () => pg.$eval('.ml-mermaid-full', el => el.previousElementSibling.dataset.mlText)
      await pg.locator('.ml-mermaid-full-btn').first().click()
      assert.equal(await section(), '甲')
      await update(`# T\n\n## 新\n\n${chart}\n## 甲\n\n${chart}\n## 乙\n\n${chart}`)
      assert.equal(await section(), '甲')
      await update(`# T\n\n## 新\n\n${chart}\n## 甲\n\n${chartTo('C')}\n## 乙\n\n${chart}`)
      assert.equal(await section(), '甲')
    })
  })

  await check('更新後還原：目錄停在使用者捲到的地方，焦點留在同一項；頁尾的短章節仍是目前章節', async () => {
    const doc = text => `# T\n\n${text}\n\n${Array.from({ length: 80 }, (_, i) => `## 節 ${i}\n\n內容 ${i}`).join('\n\n')}`
    await withDoc(doc('一'), async (pg, update) => {
      const link = n => pg.locator('.ml-toc-list a', { hasText: new RegExp(`^節 ${n}$`) })
      const top = () => pg.$eval('.ml-toc-nav', el => el.scrollTop)
      await pg.mouse.move(1000, 500)
      await link(40).focus()
      const before = await top()
      assert.ok(before > 0)
      await update(doc('二\n\n多一段'))
      assert.equal(await top(), before)
      assert.equal(await pg.evaluate(() => document.activeElement.textContent), '節 40')
      await link(78).click()
      await pg.mouse.move(1000, 500)
      const active = () => pg.textContent('.ml-toc-list li.active > a')
      assert.equal(await active(), '節 78')
      await update(doc('三'))
      assert.equal(await active(), '節 78')
    })
  })

  await check('更新時開著的搜尋結果：指向新的章節，選取停在同一項；原本找不到的，出現後列出', async () => {
    const doc = more => `# T\n\n${paras(30)}\n\n## 目標甲\n\n${paras(30)}\n\n## 目標乙\n\n${paras(30)}\n${more}`
    await withDoc(doc(''), async (pg, update) => {
      const hits = () => pg.locator('#ml-hits [role=option]').count()
      await pg.keyboard.press('/')
      await pg.keyboard.type('後來')
      assert.equal(await hits(), 0)
      await update(doc('\n## 後來加的\n'))
      assert.equal(await hits(), 1)
      await pg.fill('.ml-ask-input', '目標')
      await pg.keyboard.press('ArrowDown')
      await update(doc('\n## 後來加的\n\n內容'))
      assert.match(await pg.textContent('#ml-hits [aria-selected=true]'), /目標乙/)
      await pg.keyboard.press('Enter')
      await pageUntil(pg, () => Math.abs(document.getElementById('目標乙').getBoundingClientRect().top - 70) < 30, 3000)
    })
  })

  await check('更新時開著的搜尋結果：章節同名時，選取仍停在原本那一節', async () => {
    const sec = body => `## 範例\n\n${body}\n\n${paras(30)}\n\n`
    await withDoc(`# T\n\n${sec('甲')}${sec('乙')}`, async (pg, update) => {
      await pg.keyboard.press('/')
      await pg.keyboard.type('範例')
      await pg.keyboard.press('ArrowDown')
      await update(`# T\n\n${sec('新')}${sec('甲')}${sec('乙')}`)
      await pg.keyboard.press('Enter')
      await pageUntil(pg, () => scrollY > 0, 3000)
      const near = await pg.$$eval('.markdown-body h2', els => els.filter(e => Math.abs(e.getBoundingClientRect().top - 70) < 30).map(e => e.nextElementSibling.textContent))
      assert.deepEqual(near, ['乙'])
    })
  })

  await check('更新時開著的搜尋結果：選到的章節刪掉後改選相鄰的章節；沒有章節可選時按 Enter 不動作', async () => {
    const sec = name => `## 摺疊${name}\n\n內容\n\n`
    await withDoc(`# T\n\n${sec('甲')}${sec('乙')}`, async (pg, update) => {
      const picked = () => pg.$$eval('#ml-hits [aria-selected=true]', els => els.map(e => e.textContent))
      await pg.keyboard.press('/')
      await pg.keyboard.type('摺疊')
      await pg.keyboard.press('ArrowDown')
      assert.match((await picked())[0], /摺疊乙/)
      await update(`# T\n\n${sec('甲')}`)
      assert.match((await picked())[0], /摺疊甲/)
      await update('# T\n\n## 別的\n\n內容')
      assert.deepEqual(await picked(), [])
      await pg.keyboard.press('Enter')
      assert.equal(await pg.locator('.ml-folded').count(), 0)
    })
  })

  await check('搜尋結果：檔案清單較晚載入時，選取停在方向鍵選到的那一項', async () => {
    await withDoc(`# T\n\n## 目標甲\n\n## 目標乙\n`, async pg => {
      await inContentScript(pg, `(() => {
        const { files } = Markloupe.app.panel
        files.started = true
        files.nodes.clear()
      })()`)
      await pg.keyboard.press('/')
      await pg.keyboard.type('目標')
      await pg.keyboard.press('ArrowDown')
      await inContentScript(pg, 'void Markloupe.app.panel.files.init()')
      await pageUntil(pg, () => document.querySelectorAll('.ml-files-file').length > 0, 5000)
      assert.match(await pg.textContent('#ml-hits [aria-selected=true]'), /目標乙/)
    })
  })

  await check('更新時選取文字：複製按鈕收起，不會複製到別的行', async () => {
    await withDoc(`# T\n\n${paras(3)}\n\n要選取的段落`, async (pg, update) => {
      const select = sel => pg.locator(sel, { hasText: '要選取的段落' }).click({ clickCount: 3 })
      await select('.markdown-body p')
      await pg.waitForSelector('.ml-select-bar', { state: 'visible' })
      await update(`# T\n\n${paras(3)}\n\n要選取的段落\n\n新的一段`)
      assert.equal(await visible(pg, '.ml-select-bar'), false)
      await select('.markdown-body p')
      await pg.waitForSelector('.ml-select-bar', { state: 'visible' })
    })
  })
})
