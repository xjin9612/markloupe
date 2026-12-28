// 介面外觀的通則：按鈕不斷行也不截斷、換行時不剩一兩個字、操作時尺寸不變、不橫向溢出。三種介面、popup、引導頁、授權頁，中英文
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { check, ctx, extId, gotoPopup, openDoc, popupPage, root, run, sw, until } from './harness.mjs'

const demo = pathToFileURL(join(root, 'docs/demo.md')).href
const LANGS = ['zh_TW', 'zh_CN', 'en']
const WIDTHS = [360, 480, 640, 768, 1000, 1200, 1440, 1800]
const STILL = '*, *::before, *::after { transition: none !important; animation: none !important; }'
const save = patch => sw.evaluate(p => Markloupe.saveSettings(p), patch)

/** 在頁面中執行：看得見的介面文字中不符合通則的項目。內文與使用者的檔名、標題不算 */
function scan() {
  const out = []
  const OWN = '.markdown-body :not(.ml-tray *, .ml-ht *), .ml-toc-list *, .ml-files *, .ml-recent *, .ml-hits *, .ml-cap *, .ml-where *, .doc *, .ml-source *, #roots .name *, code, kbd, svg *, option'
  const seen = e => e.checkVisibility({ visibilityProperty: true, opacityProperty: true })
  const name = e => `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''}${[...e.classList].map(c => `.${c}`).join('')}`
  const inline = e => /^(inline|contents)$/.test(getComputedStyle(e).display)
  const range = document.createRange()
  if (document.documentElement.scrollWidth > innerWidth) out.push(`整頁橫向溢出 ${document.documentElement.scrollWidth}`)
  for (const e of document.querySelectorAll('body *')) {
    if (e.matches(OWN) || inline(e) || !seen(e) || e.clientWidth <= 1 || getComputedStyle(e).writingMode !== 'horizontal-tb') continue
    // 這個區塊自己的文字，依畫面上的行分開
    const nodes = []
    const collect = n => {
      for (const c of n.childNodes) {
        if (c.nodeType === 3 && c.data.trim()) nodes.push(c)
        else if (c.nodeType === 1 && inline(c)) collect(c)
      }
    }
    collect(e)
    const lines = []
    for (const n of nodes) {
      for (let i = 0; i < n.data.length; i++) {
        range.setStart(n, i)
        range.setEnd(n, i + 1)
        const r = range.getClientRects()[0]
        if (!r?.width) continue
        const y = r.top + r.height / 2
        const last = lines.at(-1)
        if (last && Math.abs(last.y - y) < 9) last.text += n.data[i]
        else if (n.data[i].trim()) lines.push({ y, text: n.data[i] })
      }
    }
    if (!lines.length) continue
    const text = lines.map(l => l.text.trim()).join('／')
    const button = e.closest('button, [role=tab], [role=radio], [role=menuitem], [role=menuitemradio], .ml-button, h1, h2')
    if (button && !button.matches('h1, h2') && lines.length > 1) out.push(`斷行 ${name(e)}「${text}」`)
    if (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible') out.push(`截斷 ${name(e)}「${text}」`)
    if (lines.length < 2) continue
    const last = lines.at(-1).text.trim()
    const cjk = (last.match(/[\u3400-\u9fff]/g) || []).length
    const words = last.match(/[A-Za-z0-9][\w.:\\/$-]*/g) || []
    if ((cjk <= 2 && !words.length) || (!cjk && words.length === 1 && words[0].length <= 8)) out.push(`落單 ${name(e)}「${text}」`)
  }
  // 輸入框的提示字不能被截掉
  const canvas = document.createElement('canvas').getContext('2d')
  for (const e of document.querySelectorAll('input[placeholder]')) {
    if (!seen(e)) continue
    const s = getComputedStyle(e)
    canvas.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`
    const room = e.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight)
    if (canvas.measureText(e.placeholder).width > room + 1) out.push(`提示字截斷 ${name(e)}「${e.placeholder}」${Math.round(room)}px`)
  }
  return out
}

const CONTROLS = 'button, a[href], input, select, label, li, tr, [role=tab], [role=radio]'
/** 強制所有控制項同時進入 states，回傳大小或位置改變的項目 */
async function moved(pg, states) {
  const mark = () =>
    pg.evaluate(sel => {
      window.mlRects ??= null
      const now = [...document.querySelectorAll(sel)].map(e => [e, e.getBoundingClientRect()])
      const before = window.mlRects
      window.mlRects = before ? null : new Map(now)
      if (!before) return []
      return now
        .filter(([e, r]) => {
          const b = before.get(e)
          return b && b.width && r.width && ['x', 'y', 'width', 'height'].some(k => Math.abs(b[k] - r[k]) > 0.5)
        })
        .map(([e]) => `${e.tagName.toLowerCase()}.${e.className}「${e.textContent.trim().slice(0, 20)}」`)
    }, CONTROLS)
  const cdp = await ctx.newCDPSession(pg)
  try {
    await cdp.send('DOM.enable')
    await cdp.send('CSS.enable')
    const { root } = await cdp.send('DOM.getDocument', { depth: 0 })
    const { nodeIds } = await cdp.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: CONTROLS })
    await mark()
    await Promise.all(nodeIds.map(nodeId => cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: states })))
    return await mark()
  } finally {
    await cdp.detach() // 強制的狀態隨之解除
  }
}

/** 改變寬度或打開面板後，版面在下一個影格才排好 */
const settled = pg => pg.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
/** 改變寬度並等版面排好：innerWidth 先變、resize 事件後到，兩者之間打開的面板會被收掉 */
const resize = async (pg, width, height = 900) => {
  await pg.setViewportSize({ width, height })
  await pg.waitForFunction(w => innerWidth === w, width)
  await settled(pg)
}

/** 逐一檢查每種寬度；place 是目前打開的畫面，open 在每次改變寬度後重新打開它 */
async function look(pg, place, found, widths = WIDTHS, open) {
  for (const width of widths) {
    await resize(pg, width)
    await open?.(pg)
    await settled(pg)
    for (const s of await pg.evaluate(scan)) found.push(`${place} ${width}px：${s}`)
  }
}
async function still(pg, place, found) {
  for (const states of [['hover'], ['active'], ['focus', 'focus-visible']]) for (const s of await moved(pg, states)) found.push(`${place} ${states[0]}：${s}`)
}
const none = found => {
  const list = [...new Set(found)]
  assert.equal(list.length, 0, `共 ${list.length} 處：${list.slice(0, 20).join('；')}`)
}

/** 收起目前打開的，再打開第 i 個 sel；key 是面板收起時打開它的快捷鍵 */
const opener = (sel, i = 0, key) => async pg => {
  await pg.keyboard.press('Escape')
  if (key && !(await pg.evaluate(() => document.documentElement.dataset.mlPanel))) await pg.keyboard.press(key)
  await pg.evaluate(([s, i]) => {
    const b = document.querySelectorAll(s)[i]
    if (b.getAttribute('aria-expanded') !== 'true') b.click() // 已經打開的再按一次會收起
  }, [sel, i])
  assert.ok(await pg.evaluate(() => document.documentElement.dataset.mlPanel || document.querySelector('.ml-pop')), `${sel} ${i} 打不開`)
}
const TAB = '.ml-side-tabs [role=tab]'
/** 每種介面要看的畫面：名稱 → 打開它 */
const VIEWS = {
  toolbar: { 版面: opener('.ml-tool-layout'), 輸出: opener('.ml-tool-output'), 目錄: opener(TAB, 0, 't'), 檔案: opener(TAB, 1, 't'), 最近: opener(TAB, 2, 't') },
  entry: { 功能: opener(TAB, 0, '/'), 檔案: opener(TAB, 1, '/'), 最近: opener(TAB, 2, '/') },
  tabs: { 目錄: opener('.ml-rail-tab', 0), 檔案: opener('.ml-rail-tab', 1), 最近: opener('.ml-rail-tab', 2), 版面: opener('.ml-rail-tab', 3), 輸出: opener('.ml-rail-tab', 4) },
}

await run(async () => {
  for (const shell of Object.keys(VIEWS)) {
    await check(`閱讀頁（${shell}）：按鈕不斷行、不截斷，換行不落單，滑過、按下與聚焦時尺寸不變`, async () => {
      const text = []
      const size = []
      for (const uiLang of LANGS) {
        await save({ shell, uiLang })
        const pg = await openDoc(demo)
        try {
          await pg.addStyleTag({ content: STILL })
          const widths = uiLang === 'zh_CN' ? [360, 768, 1440] : WIDTHS // 簡體中文與繁體中文的長度幾乎相同
          await look(pg, `${uiLang} 剛開啟`, text, widths)
          for (const [view, open] of Object.entries(VIEWS[shell])) {
            await look(pg, `${uiLang} ${view}`, text, widths, open)
            if (uiLang !== 'zh_TW') continue
            for (const width of [1440, 360]) {
              await resize(pg, width)
              await open(pg)
              await settled(pg)
              await still(pg, `${view} ${width}px`, size)
            }
          }
        } finally {
          await pg.close()
        }
      }
      none(text)
      none(size)
    })
  }

  await check('選單與「版面」「輸出」：對齊按鈕的左緣，放不下時對齊右緣；開著時沒有瀏覽器的說明框', async () => {
    const found = []
    try {
      for (const [shell, width] of [['toolbar', 1700], ['toolbar', 1100], ['entry', 1300], ['tabs', 1300]]) {
        await save({ shell, uiLang: 'zh_TW' })
        const pg = await openDoc(demo)
        const seen = new Set()
        try {
          await pg.addStyleTag({ content: STILL })
          await resize(pg, width)
          await pg.evaluate(() => document.querySelector('.ml-table').scrollIntoView({ block: 'center' }))
          await pg.waitForSelector('.ml-table-bar [aria-haspopup]')
          for (const b of await pg.$$('[aria-haspopup]:not(.ml-cap, .ml-ask-input)')) {
            const kind = await b.getAttribute('class')
            if (seen.has(kind) || !(await b.isVisible())) continue // 每種按鈕看一個
            seen.add(kind)
            await b.scrollIntoViewIfNeeded()
            await pg.waitForTimeout(100) // 捲動會關閉選單：等捲完再按
            const was = await b.getAttribute('title')
            await b.click()
            const r = await b.evaluate(b => {
              const [a, p] = [b, document.querySelector('.ml-menu, .ml-pop:not([hidden])')].map(e => e?.getBoundingClientRect())
              const near = (x, y) => Math.abs(x - y) < 1
              return { name: b.textContent.trim() || b.getAttribute('aria-label'), ok: !!p && (near(a.left, p.left) || (near(a.right, p.right) && a.left + p.width > innerWidth - 8)), tip: document.querySelector('.ml-menu') ? b.title : '', a: a.left, p: p?.left }
            })
            if (!r.ok || r.tip) found.push(`${shell} ${width}px：${JSON.stringify(r)}`)
            await pg.keyboard.press('Escape')
            if ((await b.getAttribute('title')) !== was) found.push(`${r.name}：關閉後說明沒有還原`)
          }
        } finally {
          await pg.close()
        }
        assert.ok(seen.size >= 3, [...seen].join('、'))
      }
    } finally {
      await save({ shell: 'toolbar' })
    }
    none(found)
  })

  await check('popup：按圖示開啟的彈出視窗照內容撐開，不會停在一開始很窄的寬度', async () => {
    // Playwright 不一定列出彈出視窗：由擴充功能的另一個頁面量
    const tab = await ctx.newPage()
    try {
      await tab.goto(`chrome-extension://${extId}/src/grant/grant.html`)
      await tab.bringToFront()
      await sw.evaluate(() => chrome.action.openPopup())
      const size = () =>
        tab.evaluate(() => {
          const pop = chrome.extension.getViews({ type: 'popup' })[0]
          return pop?.document.body && { body: pop.document.body.offsetWidth, width: pop.innerWidth, height: pop.innerHeight }
        })
      await until(async () => (await size())?.body === 380).catch(async () => assert.fail(JSON.stringify(await size())))
      assert.ok((await size()).height >= 400, JSON.stringify(await size())) // 螢幕較矮時 Chrome 會縮短
    } finally {
      await tab.evaluate(() => chrome.extension.getViews({ type: 'popup' })[0]?.close())
      await tab.close()
    }
  })

  await check('popup：按鈕不斷行、不截斷，換行不落單，滑過、按下與聚焦時尺寸不變', async () => {
    const text = []
    const size = []
    for (const uiLang of LANGS) {
      await save({ uiLang })
      const pg = await ctx.newPage()
      try {
        await gotoPopup(pg)
        await pg.addStyleTag({ content: STILL })
        await look(pg, `${uiLang} 首頁`, text, [360, 380])
        if (uiLang === 'zh_TW') await still(pg, '首頁', size)
        for (const name of ['layout', 'reading', 'files', 'word', 'more']) {
          await popupPage(pg, name)
          await look(pg, `${uiLang} ${name}`, text, [360, 380])
          if (uiLang === 'zh_TW') await still(pg, name, size)
          await pg.evaluate(() => [...document.querySelectorAll('.back')].find(b => b.checkVisibility()).click())
        }
      } finally {
        await pg.close()
      }
    }
    none(text)
    none(size)
  })

  await check('popup：切換每一個開關與分段選擇，所有控制項都留在原處', async () => {
    await save({ uiLang: 'zh_TW' })
    const before = await sw.evaluate(() => Markloupe.loadSettings())
    const found = []
    const pg = await ctx.newPage()
    try {
      await gotoPopup(pg)
      await pg.setViewportSize({ width: 380, height: 600 })
      await pg.addStyleTag({ content: STILL })
      for (const name of [null, 'layout', 'reading', 'files', 'word', 'more']) {
        if (name) await popupPage(pg, name)
        found.push(
          ...(await pg.evaluate(async () => {
            const out = []
            const shown = sel => [...document.querySelectorAll(sel)].filter(e => e.checkVisibility())
            const rects = () => new Map(shown('button, input, select, label').map(e => [e, JSON.stringify(e.getBoundingClientRect())]))
            for (const e of shown('.switch:not([name=enabled], #web-access, #site-access), .ml-seg > button, .ml-pick, .pal:not(:last-child) input')) {
              const a = rects()
              e.click()
              await new Promise(r => setTimeout(r, 60)) // 存檔後的畫面更新
              for (const [x, r] of rects()) if (a.has(x) && a.get(x) !== r) out.push(`按 ${e.name || e.textContent}：${x.name || x.id || x.textContent.trim().slice(0, 20)} 移動`)
              if (e.matches('.switch')) e.click()
            }
            return out
          })),
        )
        if (name) await pg.evaluate(() => [...document.querySelectorAll('.back')].find(b => b.checkVisibility()).click())
      }
    } finally {
      await pg.close()
      await save(before)
    }
    none(found)
  })

  await check('引導頁、授權頁：按鈕不斷行、不截斷，換行不落單，滑過、按下與聚焦時尺寸不變', async () => {
    const text = []
    const size = []
    for (const uiLang of LANGS) {
      await save({ uiLang })
      for (const name of ['welcome', 'grant']) {
        const pg = await ctx.newPage()
        try {
          await pg.goto(`chrome-extension://${extId}/src/${name}/${name}.html${name === 'grant' ? '?back=1' : ''}`)
          await pg.waitForFunction(() => document.querySelector('h1').textContent)
          await pg.addStyleTag({ content: STILL })
          if (name === 'grant') {
            // 一個知道路徑、一個還不知道；資料夾用瀏覽器內建的私有空間
            await pg.evaluate(async () => {
              const dir = await navigator.storage.getDirectory()
              const a = await Markloupe.Roots.add(await dir.getDirectoryHandle('orders', { create: true }))
              await Markloupe.Roots.setPath(a.id, 'D:\\Projects\\customer-portal\\services\\orders')
              await Markloupe.Roots.add(await dir.getDirectoryHandle('worklog', { create: true }))
            })
            await look(pg, `${uiLang} ${name} 沒有資料夾`, text)
            await pg.reload()
            await pg.waitForSelector('#roots li')
          }
          await look(pg, `${uiLang} ${name}`, text)
          await still(pg, name, size)
        } finally {
          await pg.close()
        }
      }
    }
    none(text)
    none(size)
  })
})
