'use strict'
// Service worker：content script 無權或不該自己做的事（讀本機檔案與資料夾、寫回任務、讀擴充功能內的檔案），以及快捷鍵與設定同步
importScripts('/src/shared/settings.js', '/src/shared/i18n.js', '/src/shared/roots.js', '/src/shared/hash.js', '/src/shared/lines.js', '/src/shared/web-access.js')

// 首次安裝：開啟引導頁（說明如何開啟「允許存取檔案網址」）；更新時不打擾
chrome.runtime.onInstalled.addListener(({ reason, previousVersion }) => {
  if (reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('src/welcome/welcome.html') })
  if (reason === 'update') onUpdated(previousVersion)
  syncWebScripts()
  // 新裝置：先套用雲端已有的設定，之後在這台改設定時才不會以預設值蓋掉其他電腦的設定
  if (reason === 'install') Markloupe.isSyncEnabled().then(on => on && Markloupe.pullSync())
})

/** 先套用雲端的設定才寫入本機設定：更新前的版本不認得的設定只存在雲端 */
async function onUpdated(previousVersion) {
  await migrateLegacy()
  await Markloupe.pullSync().catch(() => {}) // 同步失敗不影響本機
  await keepToolbar(previousVersion)
}

/** 舊名稱 MarkLens 的設定與授權資料夾搬到目前的名稱；具名函式方便測試直接呼叫 */
function migrateLegacy() {
  return Promise.all([Markloupe.migrateLegacyStorage(), Markloupe.Roots.migrateLegacy()])
}

/** 從 2.0 以前的版本更新：維持原本的工具列介面，下一次開啟文件時提示可以換；其他電腦已經選過介面時照那個選擇 */
async function keepToolbar(previousVersion) {
  if (parseInt(previousVersion, 10) >= 2 || (await Markloupe.syncedElsewhere('shell'))) return
  await Markloupe.saveSettings({ shell: 'toolbar' })
  await chrome.storage.local.set({ [Markloupe.SHELL_NOTICE_KEY]: true })
}

/*
 * ---------- 網頁上的 .md ----------
 * manifest 的 content script 只處理本機檔案，安裝時不必要求「所有網站」的權限。
 * 使用者授予網站權限後，以 manifest 中同樣的兩組腳本動態註冊到網頁網址；撤銷權限時移除。
 * 擴充功能更新後腳本清單可能改變，所以 onInstalled 也重新註冊。
 */
let webSync = Promise.resolve()

/**
 * manifest 中本機檔案的比對網址（file:///*.md）套到已授權的網站上。
 * 使用者在擴充功能詳細資料頁把網站存取限制為特定網站時，授權的是那幾個網站（https://example.com/*），不是全部
 */
function webMatches(matches, origins) {
  const sites = origins.map(o => /^(\*|https?):\/\/([^/]+)\//.exec(o)).filter(Boolean)
  return sites.flatMap(([, scheme, host]) => matches.map(m => m.replace(/^file:\/\/\//, `${scheme}://${host}/`)))
}

/** 依目前的網站權限註冊或移除網頁用的 content script；依序執行，避免同時註冊同一個 id */
function syncWebScripts() {
  const run = async () => {
    const { origins = [] } = await chrome.permissions.getAll()
    const groups = chrome.runtime.getManifest().content_scripts
    const ids = groups.map((_, i) => `web-${i}`)
    const existing = (await chrome.scripting.getRegisteredContentScripts({ ids })).map(s => s.id)
    if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: existing })
    if (!webMatches(['file:///'], origins).length) return
    await chrome.scripting.registerContentScripts(
      groups.map((g, i) => ({
        id: ids[i],
        matches: webMatches(g.matches, origins),
        js: g.js,
        css: g.css,
        runAt: g.run_at,
      })),
    )
  }
  webSync = webSync.then(run, run)
  return webSync
}

/** 從 popup 授權目前網站後，重新整理那個分頁，剛註冊的腳本才會執行 */
async function reloadGranted(origins) {
  const key = Markloupe.GRANT_RELOAD_KEY
  const want = (await chrome.storage.session.get(key))[key]
  if (!want?.origins.some(o => origins.includes(o))) return
  await chrome.storage.session.remove(key)
  await chrome.tabs.reload(want.tabId).catch(() => {}) // 分頁已關閉
}
chrome.permissions.onAdded.addListener(async ({ origins = [] }) => {
  await syncWebScripts()
  await reloadGranted(origins)
})
chrome.permissions.onRemoved.addListener(syncWebScripts)

// 跨裝置同步：其他電腦改了設定，寫回這台的 storage.local，已開的分頁照常由 storage.onChanged 套用
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== 'sync' || !(Markloupe.SETTINGS_KEY in changes || Markloupe.SYNC_CSS_KEY in changes)) return
  if (await Markloupe.isSyncEnabled()) await Markloupe.pullSync()
})
chrome.runtime.onStartup.addListener(async () => {
  if (await Markloupe.isSyncEnabled()) await Markloupe.pullSync()
})

/** 瀏覽器快捷鍵（manifest 的 commands）；具名函式方便測試直接呼叫 */
async function onCommand(command, tab) {
  if (command === 'cycle-theme') {
    // 主題是全域設定，所有分頁同步
    await Markloupe.saveSettings(s => ({ theme: Markloupe.nextOf(Markloupe.THEME_ORDER, s.theme) }))
    return
  }
  if (tab?.id != null) await chrome.tabs.sendMessage(tab.id, { type: 'command', name: command }).catch(() => {})
}
chrome.commands.onCommand.addListener(onCommand)

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return
  const handler = Object.hasOwn(HANDLERS, msg?.type) && HANDLERS[msg.type]
  if (!handler) return
  handler(msg, sender).then(reply, err => reply({ status: 'error', error: `${err.name}: ${err.message}` }))
  return true // 非同步回覆
})

/* ---------- 上次讀取的檔案內容（自動更新比對用） ---------- */
// service worker 閒置時會被終止，快取隨之清空，下一次讀取就完整回傳一次，不影響正確性
const lastRead = new Map()
const LAST_READ_LIMIT = 20
// 快取以分頁區分：同一個檔案開在兩個分頁時，各自都要拿到變更
const readKey = (sender, url) => `${sender.tab?.id}:${sender.frameId}:${url}`

/**
 * 記下這次讀到的內容，只留雜湊：很多分頁開著大檔時才不佔記憶體。
 * digest 是 Promise，不等算完就記下，快取才依讀取完成的順序更新
 * @returns {{digest: Promise<string>, utf8: boolean|undefined, encoding: string|undefined}}
 *   utf8：是否為合法的 UTF-8；還沒解碼過是 undefined。encoding：不是 UTF-8 時，以頁面指定的這個編碼回傳過文字
 */
function rememberRead(key, bytes, utf8) {
  const entry = { digest: Markloupe.sha256Bytes(bytes), utf8, encoding: undefined }
  lastRead.delete(key)
  lastRead.set(key, entry)
  if (lastRead.size > LAST_READ_LIMIT) lastRead.delete(lastRead.keys().next().value)
  return entry
}

function sameBytes(a, b) {
  if (!a || a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}
/** 開頭是不是 UTF-8 的 BOM */
const hasBom = bytes => bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf

/*
 * 檔案分頁的狀態與清單快取：依分頁存在 storage.session（只有擴充功能讀得到，關閉瀏覽器即清除）。
 * 不放頁面的 sessionStorage：同一分頁之後開啟的本機 HTML 讀得到，等於讓它取得任意資料夾的清單
 */
const FILES_CACHE_LIMIT = 50 // 每個分頁最多快取幾個資料夾的清單，超過時丟掉最舊的
const filesKey = tabId => `files:${tabId}`
let filesWrites = Promise.resolve()
async function filesState(tabId) {
  const k = filesKey(tabId)
  return (await chrome.storage.session.get(k))[k] || { root: null, open: [], dirs: {} }
}
function updateFiles(tabId, fn) {
  filesWrites = filesWrites
    .then(async () => {
      const s = await filesState(tabId)
      fn(s)
      await chrome.storage.session.set({ [filesKey(tabId)]: s })
    })
    .catch(() => {})
  return filesWrites
}
chrome.tabs.onRemoved.addListener(tabId => chrome.storage.session.remove(filesKey(tabId)))

/*
 * 最近開過與釘選的文件（popup 列出）：存在 storage.local，不同步（本機路徑在各台電腦不同）。
 * 依序寫入，各分頁同時開啟文件也不會互相蓋掉
 */
const RECENT_LIMIT = 20 // 最近開過的文件最多記幾份（本機與網頁合計）
const PINNED_LIMIT = 20 // 釘選滿了要先取消一個才能再釘
const updateList = (key, fn) => Markloupe.inStore(async () => write(key, await fn((await read(key)) || [])))
const isDocUrl = url => typeof url === 'string' && /^(file|https?):/i.test(url) && url.length <= 4096

const POS_LIMIT = 300 // 閱讀位置與選過的編碼各自最多記幾份文件，超過時丟掉最久沒用的
const inPositions = inOrder() // 各分頁同時捲動也不會互相蓋掉
const storedPositions = async () => (await read(Markloupe.POS_KEY)) || {}
const storedEncodings = async () => (await read(Markloupe.ENCODINGS_KEY)) || {}
const newest = data => Object.fromEntries(Object.entries(data).slice(-POS_LIMIT))

/** 擴充功能自己的頁面（設定面板）送來的，不是閱讀頁 */
const fromOwnPage = sender => !!sender.url?.startsWith(chrome.runtime.getURL(''))

/*
 * 清除與復原：清除的內容放在 storage.session，提示只拿到編號。同一種再清除一次就換編號，舊的編號不能再復原
 * 各種的 clear 與 restore 都在自己的寫入佇列裡執行，同一種資料的其他寫入也要排進同一條；restore 拋出例外時內容不變，可以再試
 */
const undoKey = kind => `markloupe:undo:${kind}`
async function keepUndo(kind, data) {
  const id = crypto.randomUUID()
  await chrome.storage.session.set({ [undoKey(kind)]: { id, data } })
  return id
}
/** 一條寫入佇列：傳進來的函式依序執行，回傳各自的結果，前一個失敗不影響下一個 */
function inOrder() {
  let last = Promise.resolve()
  return fn => {
    const now = last.then(fn)
    last = now.catch(() => {})
    return now
  }
}

const read = async key => (await chrome.storage.local.get(key))[key]
const write = (key, value) => chrome.storage.local.set({ [key]: value })
const recentFilesOff = async () => !(await Markloupe.loadSettings()).recentFiles
const templates = inOrder()
const shellNotices = inOrder()

const CLEARABLE = {
  recent: {
    queue: fn => Markloupe.inStore(fn),
    /** off：一併關閉記錄 */
    async clear(off) {
      const list = (await read(Markloupe.RECENT_KEY)) || []
      const turn = off ? crypto.randomUUID() : await read(Markloupe.RECENT_OFF_KEY)
      if (off) await Markloupe.writeSettings({ recentFiles: false }, { [Markloupe.RECENT_KEY]: [], [Markloupe.RECENT_OFF_KEY]: turn })
      else await write(Markloupe.RECENT_KEY, [])
      return list.length ? { list, off, turn } : null
    },
    // 清除之後又關閉過記錄的，不放回去
    async restore({ list, off, turn }) {
      if ((await read(Markloupe.RECENT_OFF_KEY)) !== turn) return false
      const now = (await read(Markloupe.RECENT_KEY)) || []
      const all = [...now, ...list.filter(e => !now.some(x => x.url === e.url))].slice(0, RECENT_LIMIT)
      if (off) await Markloupe.writeSettings({ recentFiles: true }, { [Markloupe.RECENT_KEY]: all })
      else await write(Markloupe.RECENT_KEY, all)
      return true
    },
  },
  positions: {
    queue: fn => inPositions(fn),
    async clear() {
      const old = { positions: await storedPositions(), encodings: await storedEncodings() }
      await chrome.storage.local.remove([Markloupe.POS_KEY, Markloupe.ENCODINGS_KEY])
      return Object.values(old).some(x => Object.keys(x).length) ? old : null
    },
    async restore(old) {
      // 清除之後新增的比較新，排在後面才不會先被丟掉
      const merge = (before, now) => newest(Object.fromEntries([...Object.entries(before).filter(([url]) => !(url in now)), ...Object.entries(now)]))
      await chrome.storage.local.set({
        [Markloupe.POS_KEY]: merge(old.positions, await storedPositions()),
        [Markloupe.ENCODINGS_KEY]: merge(old.encodings, await storedEncodings()),
      })
      return true
    },
  },
  colors: {
    queue: fn => Markloupe.inStore(fn),
    async clear() {
      let old
      await Markloupe.writeSettings(s => ((old = s.customColors), { customColors: Markloupe.DEFAULTS.customColors }))
      return old
    },
    /** 重設之後又改過的顏色保留；目前是預設值的，視為沒有改過 */
    async restore(old) {
      const def = Markloupe.DEFAULTS.customColors
      const mix = (now, theme) => Object.fromEntries(Object.entries(def[theme]).map(([k, v]) => [k, (now?.[theme]?.[k] ?? v) === v ? old?.[theme]?.[k] ?? v : now[theme][k]]))
      await Markloupe.writeSettings(({ customColors: now }) => ({ customColors: { light: mix(now, 'light'), dark: mix(now, 'dark') } }))
      return true
    },
  },
  template: {
    queue: fn => templates(fn),
    async clear() {
      const tpl = await read(Markloupe.DOCX_TEMPLATE_KEY)
      await chrome.storage.local.remove(Markloupe.DOCX_TEMPLATE_KEY)
      return tpl
    },
    async restore(tpl) {
      if (await read(Markloupe.DOCX_TEMPLATE_KEY)) return false
      await write(Markloupe.DOCX_TEMPLATE_KEY, tpl)
      return true
    },
  },
}

const HANDLERS = {
  /**
   * 代 content script 讀取「它自己所在頁面」的本機檔案
   * 只接受 sender.url，不接受任意路徑，避免被用來讀取其他檔案
   * msg.encoding：檔案不是 UTF-8 時用來解碼的編碼；解不出的位元組換成 U+FFFD，選錯時使用者才看得到結果
   */
  async 'read-self'(msg, sender) {
    const url = (sender.url || '').split('#')[0]
    if (!url.startsWith('file:') || !isLocalFile(url)) return { text: null }
    const cacheKey = readKey(sender, url)
    let bytes
    try {
      bytes = new Uint8Array(await (await fetch(url, { cache: 'no-store' })).arrayBuffer())
    } catch {
      return { text: null }
    }
    // 自動更新：文字與上次相同就不回傳，省下大檔的傳輸與頁面端比對。
    // 頁面拿不到文字的內容照常回覆。解碼後是空字串的（空檔，或只有 BOM）：頁面要知道檔案還是空的。
    // 不是 UTF-8、也沒有指定編碼的：附上雜湊，頁面才分得出是不是畫面上的那一份；與上次相同時不重新解碼
    const last = lastRead.get(cacheKey)
    const read = rememberRead(cacheKey, bytes)
    if (last && (await last.digest) === (await read.digest)) {
      read.utf8 = last.utf8
      read.encoding = last.encoding
    }
    const blank = !bytes.length || (bytes.length === 3 && hasBom(bytes))
    if (msg.ifChanged && !blank && (read.utf8 || (read.encoding && read.encoding === msg.encoding))) return { unchanged: true }
    if (read.utf8 !== false) {
      try {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
        read.utf8 = true
        return { text }
      } catch {
        read.utf8 = false
      }
    }
    if (msg.encoding) {
      try {
        const text = new TextDecoder(msg.encoding).decode(bytes)
        read.encoding = msg.encoding
        return { text, encoding: msg.encoding }
      } catch {
        // 不認得的編碼名稱
      }
    }
    // 不是 UTF-8：頁面沿用瀏覽器原本的解碼結果
    return { text: null, notUtf8: await read.digest }
  },

  /** 開啟授權頁；完成後可切回原分頁。doc 用來找出資料夾的完整路徑 */
  async 'open-grant'(_msg, sender) {
    const query = sender.tab?.id != null ? `?${new URLSearchParams({ back: sender.tab.id, doc: sender.url.split('#')[0] })}` : ''
    await chrome.tabs.create({ url: chrome.runtime.getURL(`src/grant/grant.html${query}`) })
    return { status: 'ok' }
  },

  /** 授權頁：以文件網址 doc 找出還不知道的完整路徑 */
  async 'find-paths'(msg, sender) {
    if (!sender.url?.startsWith(chrome.runtime.getURL(''))) return { status: 'unsupported' }
    if (typeof msg.doc !== 'string' || !msg.doc.startsWith('file:')) return { status: 'unsupported' }
    // 會短暫寫入暫存檔：與勾選任務依序執行
    const run = taskWrites.then(() => findPaths(msg.doc))
    taskWrites = run.catch(() => {})
    return { status: 'ok', found: await run }
  },

  'toggle-task': toggleTask,

  /** popup 與閱讀頁的設定寫入（Markloupe.saveSettings、setSyncEnabled）在這裡依序執行 */
  async 'save-settings'(msg) {
    if (!msg.value || typeof msg.value !== 'object' || Array.isArray(msg.value)) return { status: 'error', error: 'invalid patch' }
    return { status: 'ok', value: await Markloupe.saveSettings(msg.value) }
  },
  /** popup 修改自訂配色的一個顏色；cc 是「主題.顏色」。只改這一個，兩個設定頁同時修改也不會互相蓋掉 */
  async 'save-color'({ cc, value }, sender) {
    const [theme, key] = String(cc).split('.')
    const def = Markloupe.DEFAULTS.customColors
    const valid = Object.hasOwn(def, theme) && Object.hasOwn(def[theme], key) && /^#[0-9a-f]{6}$/i.test(value)
    if (!fromOwnPage(sender) || !valid) return { status: 'error', error: 'not allowed' }
    await Markloupe.saveSettings(({ customColors: now }) => ({ customColors: { ...def, ...now, [theme]: { ...def[theme], ...now?.[theme], [key]: value } } }))
    return { status: 'ok' }
  },
  async 'save-template'({ value }, sender) {
    if (!fromOwnPage(sender) || typeof value?.styles !== 'string') return { status: 'error', error: 'not allowed' }
    await templates(() => write(Markloupe.DOCX_TEMPLATE_KEY, value))
    return { status: 'ok' }
  },
  async 'set-sync'(msg) {
    await Markloupe.setSyncEnabled(msg.value === true)
    return { status: 'ok' }
  },

  /** 記住閱讀位置；無痕視窗不記：storage.local 在關閉無痕視窗後仍在 */
  async 'save-position'(msg, sender) {
    const { pos } = msg
    const valid = n => Number.isFinite(n) && n >= 0
    if (sender.tab?.incognito || !(valid(pos) || (valid(pos?.line) && valid(pos.gap)))) return { status: 'ok' }
    const key = (sender.url || '').split('#')[0]
    await inPositions(async () => {
      const data = await storedPositions()
      delete data[key] // 重新插入，讓最近使用的排在最後
      data[key] = typeof pos === 'number' ? pos : { line: pos.line, gap: pos.gap }
      await write(Markloupe.POS_KEY, newest(data))
    })
    return { status: 'ok' }
  },

  /** 記住這份本機文件選的編碼（見 ENCODINGS_KEY）；無痕視窗不記錄 */
  async 'save-encoding'({ choice }, sender) {
    const key = (sender.url || '').split('#')[0]
    if (!key.startsWith('file:') || !Markloupe.isEncodingChoice(choice)) return { status: 'error', error: 'not allowed' }
    if (sender.tab?.incognito) return { status: 'ok' }
    await inPositions(async () => {
      const data = await storedEncodings()
      delete data[key] // 重新插入，讓最近使用的排在最後
      data[key] = choice
      await write(Markloupe.ENCODINGS_KEY, newest(data))
    })
    return { status: 'ok' }
  },

  /**
   * 清除一種資料：recent 最近的紀錄、recent-off 清除並關閉記錄、positions 閱讀位置與選過的編碼、colors 自訂顏色、template Word 範本
   * 閱讀頁只能清除最近的紀錄
   * @returns {{status: string, had: boolean, undo?: string}} had：原本有資料；undo：可以復原時的編號，備份存不下時沒有
   */
  async clear({ what }, sender) {
    const off = what === 'recent-off'
    const kind = off ? 'recent' : what
    if (!Object.hasOwn(CLEARABLE, kind) || (what !== 'recent' && !fromOwnPage(sender))) return { status: 'error', error: 'not allowed' }
    return CLEARABLE[kind].queue(async () => {
      const data = await CLEARABLE[kind].clear(off)
      const undo = data ? await keepUndo(kind, data).catch(() => undefined) : undefined
      if (!undo) await chrome.storage.session.remove(undoKey(kind)).catch(() => {})
      return { status: 'ok', had: !!data, undo }
    })
  },

  /** @returns {{status: 'ok'|'stale'|'error'}} stale：之後又清除過或改過，不能復原 */
  async restore({ what, undo }, sender) {
    if (!Object.hasOwn(CLEARABLE, what) || (what !== 'recent' && !fromOwnPage(sender))) return { status: 'error', error: 'not allowed' }
    return CLEARABLE[what].queue(async () => {
      const key = undoKey(what)
      const kept = (await chrome.storage.session.get(key))[key]
      if (!undo || kept?.id !== undo || !(await CLEARABLE[what].restore(kept.data))) return { status: 'stale' }
      await chrome.storage.session.remove(key).catch(() => {}) // 資料已經放回去
      return { status: 'ok' }
    })
  },

  /** 要不要提示可以換介面；依序處理，同時開好幾份文件時只有一份提示 */
  async 'take-shell-notice'() {
    const take = async () => {
      const show = !!(await chrome.storage.local.get(Markloupe.SHELL_NOTICE_KEY))[Markloupe.SHELL_NOTICE_KEY]
      if (show) await chrome.storage.local.remove(Markloupe.SHELL_NOTICE_KEY)
      return { status: 'ok', show }
    }
    return shellNotices(take)
  },

  /** 閱讀頁開啟時記進最近開過的文件；無痕視窗與關閉這項設定時不記 */
  async 'record-visit'(msg, sender) {
    const url = (sender.url || '').split('#')[0]
    if (sender.tab?.incognito || !isDocUrl(url)) return { status: 'ok' }
    const title = String(msg.title || '').trim().slice(0, 200)
    // 在寫入佇列裡才檢查設定：剛關閉記錄（佇列裡有清除）時不會再寫進一筆
    await updateList(Markloupe.RECENT_KEY, async list =>
      (await recentFilesOff()) ? [] : [{ url, title, at: Date.now() }, ...list.filter(e => e.url !== url)].slice(0, RECENT_LIMIT),
    )
    // 釘選的文件換了標題時跟著更新
    await updateList(Markloupe.PINNED_KEY, list => list.map(e => (e.url === url && title ? { ...e, title } : e)))
    return { status: 'ok' }
  },

  /**
   * popup 與側邊欄修改清單：pin、unpin、remove（從最近移除）
   * @returns {{status: 'ok'|'full'|'error', limit?: number}} full：釘選已滿 limit 份
   */
  async 'recent-update'(msg) {
    const { action, url } = msg
    if (!isDocUrl(url)) return { status: 'error', error: 'invalid url' }
    if (action === 'remove') await updateList(Markloupe.RECENT_KEY, list => list.filter(e => e.url !== url))
    else if (action === 'unpin') await updateList(Markloupe.PINNED_KEY, list => list.filter(e => e.url !== url))
    else if (action === 'pin') {
      const title = String(msg.title || '').trim().slice(0, 200)
      let full = false
      await updateList(Markloupe.PINNED_KEY, list => {
        if (list.some(e => e.url === url)) return list
        full = list.length >= PINNED_LIMIT
        return full ? list : [...list, { url, title }]
      })
      if (full) return { status: 'full', limit: PINNED_LIMIT }
    } else return { status: 'error', error: 'invalid action' }
    return { status: 'ok' }
  },

  /** 檔案分頁的起點、展開的子資料夾與快取的清單（只限發出請求的分頁） */
  async 'files-state'(msg, sender) {
    if (sender.tab?.id == null) return { status: 'error' }
    return { status: 'ok', ...(await filesState(sender.tab.id)) }
  },
  async 'files-save'(msg, sender) {
    if (sender.tab?.id == null || typeof msg.root !== 'string' || !isLocalFolder(msg.root)) return { status: 'error', error: 'invalid root' }
    const open = Array.isArray(msg.open) ? msg.open.filter(p => typeof p === 'string').slice(0, 500) : []
    await updateFiles(sender.tab.id, s => Object.assign(s, { root: msg.root, open }))
    return { status: 'ok' }
  },

  /**
   * 側邊欄「檔案」分頁：列出資料夾的 Markdown 與子資料夾（讀取 Chrome 對 file:// 資料夾產生的清單頁）
   * root：樹的起點（本機資料夾網址，預設為頁面所在資料夾）。只接受本機路徑：不接受網路位置（UNC，
   *   file://主機/… 或 file:////主機/…），避免連線其他電腦
   * path：從起點往下的資料夾名稱陣列，不接受 .. 等跳脫
   */
  async 'list-dir'(msg, sender) {
    const url = (sender.url || '').split(/[?#]/)[0]
    if (!url.startsWith('file:')) return { status: 'unsupported' }
    const pageDir = url.slice(0, url.lastIndexOf('/') + 1)
    const root = msg.root ?? pageDir
    if (!isLocalFolder(root)) {
      return { status: 'error', error: 'invalid root' }
    }
    const segs = Array.isArray(msg.path) ? msg.path : []
    if (segs.length > 32 || !segs.every(s => typeof s === 'string' && s && s !== '.' && s !== '..' && !/[\\/]/.test(s))) {
      return { status: 'error', error: 'invalid path' }
    }
    const dir = root + segs.map(s => `${encodeURIComponent(s)}/`).join('')
    const entries = await dirEntries(dir)
    if (!entries) return { status: 'error' }
    const ignore = ignorePatterns((await Markloupe.loadSettings()).fileIgnore)
    const dirs = []
    const files = []
    for (const { name, href, isDir } of entries) {
      if (ignore.some(re => re.test(name))) continue
      if (isDir) dirs.push(name)
      else if (MD_FILE_RE.test(name)) files.push({ name, url: dir + href })
    }
    dirs.sort(NATURAL.compare)
    files.sort((a, b) => NATURAL.compare(a.name, b.name))
    if (sender.tab?.id != null) {
      await updateFiles(sender.tab.id, s => {
        delete s.dirs[dir] // 重新插入，讓它排到最後（最新）
        s.dirs[dir] = { dirs, files }
        const urls = Object.keys(s.dirs)
        for (const old of urls.slice(0, Math.max(0, urls.length - FILES_CACHE_LIMIT))) delete s.dirs[old]
      })
    }
    return { status: 'ok', dirs, files }
  },

  /**
   * 標出失效的相對連結：回傳指向的本機檔案或資料夾不存在的網址。
   * 只讀連結所在資料夾的清單頁（檔名），不讀檔案內容；資料夾讀不到時再看上一層有沒有它，
   * 上一層也讀不到就當成存在，不標示
   */
  async 'check-links'(msg, sender) {
    const page = (sender.url || '').split(/[?#]/)[0]
    if (!page.startsWith('file:') || !isLocalFile(page)) return { status: 'unsupported' }
    const urls = (Array.isArray(msg.urls) ? msg.urls : []).filter(u => typeof u === 'string').slice(0, LINK_CHECK_MAX)
    // Windows 與 macOS 的檔案系統預設不分大小寫
    const os = (await chrome.runtime.getPlatformInfo()).os
    const fold = os === 'win' || os === 'mac' ? s => s.toLowerCase() : s => s
    const listings = new Map()
    const names = dir => {
      if (!listings.has(dir)) {
        listings.set(
          dir,
          listings.size >= LINK_CHECK_DIRS || !isLocalFolder(dir)
            ? Promise.resolve(null)
            : dirEntries(dir).then(list => list && new Set(list.map(e => fold(e.name)))),
        )
      }
      return listings.get(dir)
    }
    const exists = async path => {
      const cut = path.replace(/\/$/, '').lastIndexOf('/') + 1
      const dir = path.slice(0, cut)
      const name = fold(decodeName(path.slice(cut).replace(/\/$/, '')))
      if (!name || dir === 'file:///') return true
      const list = await names(dir)
      if (list) return list.has(name)
      return exists(dir)
    }
    const missing = []
    for (const u of urls) {
      const path = u.split(/[?#]/)[0]
      if (!path.startsWith('file:///') || !isLocalFile(path)) continue
      if (!(await exists(path))) missing.push(u)
    }
    return { status: 'ok', missing }
  },

  /** content script 透過這裡取得整份語系檔（content script 無權直接讀取擴充功能內的檔案） */
  async 'read-messages'(msg) {
    if (!Markloupe.UI_LANGS.includes(msg.lang)) return { status: 'error', error: 'unknown language' }
    const res = await fetch(chrome.runtime.getURL(`_locales/${msg.lang}/messages.json`))
    return { status: 'ok', messages: await res.json() }
  },

  /**
   * 匯出 HTML 用：讀取擴充功能內的樣式與字型
   * 只允許固定的幾個檔案，不能被拿來讀取擴充功能的其他內容
   */
  async 'read-asset'(msg) {
    const path = String(msg.path || '')
    if (!ASSET_RE.test(path)) return { status: 'error', error: 'not allowed' }
    const res = await fetch(chrome.runtime.getURL(path))
    if (!res.ok) return { status: 'error', error: `HTTP ${res.status}` }
    if (path.endsWith('.css')) return { status: 'ok', text: await res.text() }
    return { status: 'ok', base64: toBase64(new Uint8Array(await res.arrayBuffer())) }
  },

  /**
   * 匯出時內嵌圖片：回傳圖片的 MIME 類型與 base64。失敗時 reason 為
   * not-allowed、no-permission（讀取失敗且沒有圖片所在網站的權限，原因不一定是權限）、unreachable、too-large、not-image 之一。
   * 匯出檔可能被分享出去：網路上的文件不能內嵌 file:// 圖片，也不能內嵌內網或本機服務的圖片（與文件同源的除外）
   */
  async 'read-image'(msg, sender) {
    let url
    try {
      url = new URL(String(msg.url))
    } catch {
      return { status: 'error', reason: 'not-allowed' }
    }
    const local = url.protocol === 'file:'
    let from
    try {
      from = new URL(sender.url)
    } catch {
      return { status: 'error', reason: 'not-allowed' }
    }
    const fromFile = from.protocol === 'file:'
    // 網路上的文件：內網圖片只接受與文件同源的
    const webAllowed = target => /^https?:$/.test(target.protocol) && (fromFile || !privateHost(target.hostname) || from.origin === target.origin)
    if (local ? !fromFile || !isLocalFile(url.href) : !webAllowed(url)) return { status: 'error', reason: 'not-allowed' }
    let res
    try {
      // 不帶 cookie：允許任何網站跨站讀取（Access-Control-Allow-Origin: *）的圖床不接受帶 cookie 的請求
      res = await fetch(url.href, { credentials: 'omit' })
    } catch {
      // 沒有網站權限時，跨站讀取被擋與連不上無法區分
      const denied = !local && !(await chrome.permissions.contains({ origins: [Markloupe.siteOrigin(url.href)] }))
      return { status: 'error', reason: denied ? 'no-permission' : 'unreachable' }
    }
    // 重新導向後的網址也要符合規則。導向的目的地在檢查前已收到請求；瀏覽器顯示這張圖片時同樣會請求它
    if (!local && !webAllowed(new URL(res.url))) return { status: 'error', reason: 'not-allowed' }
    if (!res.ok) return { status: 'error', reason: 'unreachable' }
    const bytes = await readLimited(res, IMAGE_MAX)
    if (!bytes) return { status: 'error', reason: 'too-large' }
    const mime = imageType(bytes)
    if (!mime) return { status: 'error', reason: 'not-image' }
    return { status: 'ok', mime, base64: toBase64(bytes) }
  },
}

const IMAGE_MAX = 10 * 1024 * 1024

/** 讀完回應本文；超過 max 位元組就中斷並回傳 null。沒有本文（例如 204）時回傳空陣列 */
async function readLimited(res, max) {
  if (Number(res.headers.get('content-length')) > max) return null
  if (!res.body) return new Uint8Array(0)
  const reader = res.body.getReader()
  const chunks = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > max) {
      reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const c of chunks) {
    bytes.set(c, offset)
    offset += c.length
  }
  return bytes
}

/** 內網或本機服務的主機：localhost、.local、沒有點號的名稱、私有與保留的 IP。以網域名稱指向內網的情況判斷不到 */
function privateHost(hostname) {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || !/[.:]/.test(h)) return true
  const v4 = h.match(/^(\d+)\.(\d+)\.\d+\.\d+$/)
  if (v4) {
    const [a, b] = [+v4[1], +v4[2]]
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
  }
  return h.includes(':') && (h === '::1' || h === '::' || /^f[cd]/.test(h) || /^fe[89ab]/.test(h) || h.startsWith('::ffff:'))
}

function toBase64(bytes) {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

/** 依檔頭判斷圖片格式；不是瀏覽器能顯示的圖片時回傳 null */
function imageType(b) {
  const ascii = (from, to) => String.fromCharCode(...b.subarray(from, to))
  if (b[0] === 0x89 && ascii(1, 4) === 'PNG') return 'image/png'
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (ascii(0, 4) === 'GIF8') return 'image/gif'
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp'
  if (ascii(4, 8) === 'ftyp' && /^avi[fs]$/.test(ascii(8, 12))) return 'image/avif'
  if (ascii(0, 2) === 'BM') return 'image/bmp'
  if (b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) return 'image/x-icon'
  const head = new TextDecoder().decode(b.subarray(0, 1024)).replace(/^\uFEFF/, '').trimStart()
  if (head.startsWith('<') && /<svg[\s>]/i.test(head)) return 'image/svg+xml'
  return null
}

/** 沒有主機名稱的 file:// 網址。WSL（file://wsl.localhost/…）與網路共用的網址 Chrome 一律拒絕讀取，不必發出請求 */
function isLocalFile(url) {
  try {
    const u = new URL(url)
    return u.host === '' && !u.pathname.startsWith('//')
  } catch {
    return false
  }
}

/** 本機資料夾網址：file:///X/…/，沒有主機名稱、不是 //主機 開頭的網路路徑、不含 . 或 .. 段落 */
function isLocalFolder(root) {
  if (typeof root !== 'string' || !root.startsWith('file:///') || !root.endsWith('/')) return false
  let u
  try {
    u = new URL(root)
  } catch {
    return false
  }
  if (u.host !== '' || u.pathname.startsWith('//')) return false
  // URL 會把 . 與 .. 正規化掉，所以檢查原始字串（含 %2e 這類編碼寫法）
  let path
  try {
    path = decodeURIComponent(root.slice('file://'.length))
  } catch {
    return false
  }
  return !path.split('/').some(s => s === '.' || s === '..') && !path.includes('\\')
}

const MD_FILE_RE = /\.(md|markdown|mkd|mdx)$/i
const LINK_CHECK_MAX = 500 // 一份文件最多檢查的連結數
const LINK_CHECK_DIRS = 50 // 最多讀取的資料夾清單數

function decodeName(s) {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

/**
 * 讀取 Chrome 對 file:// 資料夾產生的清單頁，回傳 [{ name, href, isDir }]；讀不到時回傳 null。
 * 清單頁每一列是 addRow("顯示名稱", "編碼後的網址", 是否為資料夾, …)；非 ASCII 檔名的顯示名稱可能是空字串，所以用網址欄位
 */
async function dirEntries(dir) {
  let html
  try {
    html = await (await fetch(dir)).text()
  } catch {
    return null
  }
  const out = []
  for (const m of html.matchAll(/addRow\("(?:[^"\\]|\\.)*","((?:[^"\\]|\\.)*)",([01]),/g)) {
    let href
    try {
      href = JSON.parse(`"${m[1]}"`)
    } catch {
      continue
    }
    const name = decodeName(href.replace(/\/$/, ''))
    if (name && name !== '..') out.push({ name, href, isDir: m[2] === '1' })
  }
  return out
}

/** 「檔案列表略過」設定：逗號或換行分隔，* 為萬用字元，不分大小寫（.* 代表以 . 開頭的名稱） */
function ignorePatterns(text) {
  return String(text || '')
    .split(/[,\n]/)
    .map(s => s.trim())
    .filter(Boolean)
    .map(p => new RegExp(`^${p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i'))
}
const NATURAL = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

const ASSET_RE = /^(?:src\/shared\/(?:tokens|ui)\.css|src\/content\/content\.css|vendor\/katex\/katex\.min\.css|vendor\/katex\/fonts\/KaTeX_[A-Za-z0-9-]+\.woff2)$/

/* ---------- 任務勾選寫回 ---------- */

// 任務清單行：可有引用前綴（>）、縮排，無序（- * +）或有序（1. 1)）清單，後接 [ ] / [x]。
// 清單符號可以有多個（- - [ ]），也可以沒有（項目第一行只有 -，[ ] 寫在下一行）；行號由解析器標記，不會對到清單外的行
// > 之後的空白只由下一段的 [ \t]* 比對：同一段空白有兩種切法時，對不上的長行會指數回溯（ReDoS）
const TASK_LINE_RE = /^((?:[ \t]*>)*[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*\[)([ xX])(\])/

/**
 * 切換原文第 line 行（0 起算）的勾選狀態
 * @param {{line:number, from:' '|'x', to:' '|'x', hash:string}} msg
 *   from：頁面認為目前的狀態；hash：頁面持有的原文 SHA-256，用來偵測檔案是否已被其他地方修改
 * @returns {{status:'ok'|'no-root'|'permission'|'bad-name'|'conflict'|'not-utf8'|'unsupported'|'error', text?:string, root?:string, unread?:boolean}}
 *   ok：unread 表示寫入後一直讀不到檔案，不知道有沒有又被改過
 *   conflict：檔案已被其他地方修改；不附內容，由頁面重新讀取自己的檔案
 *   no-root：授權資料夾中沒有這個路徑，或同路徑的是別處的同名檔案
 *   bad-name：瀏覽器不允許擴充功能存取這個檔名或資料夾名稱（例如 Linux 上含有 ? 的檔名）
 *   permission：找不到檔案，但有同名的授權資料夾（root）要重新確認權限，檔案可能在裡面
 */
function toggleTask(msg, sender) {
  // 依序執行：兩個分頁同時勾選同一檔案時，後到的要比對到先寫入的內容
  const run = taskWrites.then(() => writeTask(msg, sender))
  taskWrites = run.catch(() => {})
  return run
}
let taskWrites = Promise.resolve()

async function writeTask(msg, sender) {
  const url = (sender.url || '').split('#')[0]
  if (!url.startsWith('file:')) return { status: 'unsupported' }
  // to 會原樣寫進檔案：只接受勾選框的兩種狀態與非負整數行號
  const STATES = [' ', 'x']
  if (!Number.isInteger(msg.line) || msg.line < 0 || !STATES.includes(msg.from) || !STATES.includes(msg.to) || typeof msg.hash !== 'string') {
    return { status: 'error', error: 'invalid message' }
  }

  const { found: candidates, unconfirmed, refused } = await Markloupe.Roots.locate(url)
  const notFound = unconfirmed.length ? { status: 'permission', root: unconfirmed[0].handle.name } : { status: refused ? 'bad-name' : 'no-root' }
  const granted = []
  for (const c of candidates) {
    // 巢狀的授權資料夾（例如 D:\A 與 D:\A\sub）會找到同一個實體檔案，只留一個
    let dup = false
    for (const g of granted) if (await g.file.isSameEntry(c.file)) dup = true
    if (!dup) granted.push(c)
  }
  if (!granted.length) return notFound

  // 授權資料夾只以名稱對應到網址路徑，可能對到別處的同名檔案（例如授權 D:\notes，開的是 E:\backup\notes\todo.md）：
  // 先留下內容和頁面所在的檔案相同的，寫入時再逐一確認位置（見 openVerified）
  const readPage = async () => new Uint8Array(await (await fetch(url, { cache: 'no-store' })).arrayBuffer())
  let bytes
  try {
    bytes = await readPage()
  } catch (err) {
    return { status: 'error', error: `${err.name}: ${err.message}` }
  }
  const holds = async file => sameBytes(new Uint8Array(await (await file.getFile()).arrayBuffer()), bytes)
  const same = []
  let failure = null // 某個候選出錯時（例如副本剛被移走或鎖住）還沒動到任何檔案：先記下，其他候選照試
  for (const c of granted) {
    try {
      if (await holds(c.file)) same.push(c)
    } catch (err) {
      failure ??= err
    }
  }
  if (!same.length) {
    if (failure) throw failure
    return notFound
  }
  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) // 預設會去掉 BOM，與頁面讀到的一致
  } catch {
    return { status: 'not-utf8' }
  }

  // 檔案已被其他地方修改（例如編輯器剛存檔）：不寫入
  if ((await Markloupe.sha256(text)) !== msg.hash) return { status: 'conflict' }

  // 保留每行原本的換行字元（LF / CRLF / CR）
  const lines = Markloupe.splitLines(text)
  const line = lines[msg.line]
  const m = line != null && TASK_LINE_RE.exec(line)
  if (!m || m[2].toLowerCase() !== msg.from) return { status: 'conflict' }

  lines[msg.line] = m[1] + msg.to + m[3] + line.slice(m[0].length)
  const updated = lines.join('')
  const written = new TextEncoder().encode((hasBom(bytes) ? '\uFEFF' : '') + updated)
  for (const found of same) {
    let writable
    try {
      writable = await openVerified(found, url)
    } catch (err) {
      failure ??= err
      continue
    }
    if (!writable) continue
    try {
      await writable.truncate(0)
      await writable.write({ type: 'write', position: 0, data: written })
      // 讀檔之後又被改過（例如編輯器剛存檔）：不以舊內容覆寫。比對內容而不是修改時間與大小，兩者可能都沒變；緊接在換檔之前
      if (!(await holds(found.file).catch(() => false))) {
        await writable.abort()
        return { status: 'conflict' }
      }
      await writable.close()
    } catch (err) {
      await writable.abort().catch(() => {})
      throw err
    }
    // 位置已經確認：網址就是這個資料夾裡的檔案，可以記下完整路徑
    try {
      for (const c of candidates) if (await c.file.isSameEntry(found.file)) await Markloupe.Roots.setPath(c.root.id, c.path)
    } catch {
      // 檔案已經寫好，記不下路徑不影響結果
    }
    // 寫入後又被改過（例如編輯器剛存檔）：頁面改讀新的內容，不再寫入
    let after = null
    for (let n = 0; !after && n < 5; n++) {
      if (n) await new Promise(r => setTimeout(r, 100))
      after = await readPage().catch(() => null)
    }
    if (!after) {
      lastRead.delete(readKey(sender, url))
      return { status: 'ok', text: updated, unread: true }
    }
    if (!sameBytes(after, written)) return { status: 'conflict' }
    // 頁面會改用寫入的內容：快取跟著更新，檔案立即被改回原狀時才讀得到變更
    rememberRead(readKey(sender, url), written, true)
    return { status: 'ok', text: updated }
  }
  if (failure) throw failure
  return notFound
}

/**
 * 記下 url 所在的授權資料夾的完整路徑，不改動檔案
 * @returns {Promise<boolean>} 有沒有找到新的路徑
 */
async function findPaths(url) {
  const { found: candidates } = await Markloupe.Roots.locate(url)
  let any = false
  for (const c of candidates) {
    if (c.root.path) continue
    try {
      const writable = await openVerified(c, url)
      if (!writable) continue
      await writable.abort()
      await Markloupe.Roots.setPath(c.root.id, c.path)
      any = true
    } catch {
      // 檔案被鎖住或剛被移走：之後存檔時再找
    }
  }
  return any
}

/**
 * 開始寫入 found.file，並確認它就是網址 url 的檔案，不是別處的同名副本。
 * 瀏覽器把要寫入的內容先存在目標旁邊的暫存檔，close() 才換掉原檔：先寫入隨機碼，在 url 旁邊讀得到，兩者就在同一個資料夾
 * @returns {Promise<FileSystemWritableFileStream|null>} 內容還是隨機碼，寫入前要清掉；null：是別處的檔案。原檔都還沒動到
 */
async function openVerified(found, url) {
  const writable = await found.file.createWritable()
  try {
    const mark = crypto.randomUUID()
    await writable.write(mark)
    if (await swapHolds(url, found, mark)) return writable
  } catch (err) {
    await writable.abort().catch(() => {})
    throw err
  }
  await writable.abort()
  return null
}

/**
 * url 旁邊有沒有內容是 mark 的暫存檔。檔名是 <檔名>.crswap，已有同名檔時加上編號（.1.crswap…）：
 * 編號猜不準，第一個不是的話，從授權資料夾 dir 列出實際有的
 */
async function swapHolds(url, { dir, file }, mark) {
  const at = new URL(url)
  at.search = '' // 檔案網址可以帶查詢參數，不屬於檔名
  const { pathname } = at
  const holds = async path => {
    at.pathname = path
    return (await fetch(at, { cache: 'no-store' }).then(r => r.text(), () => null)) === mark
  }
  if (await holds(`${pathname}.crswap`)) return true
  const folder = pathname.slice(0, pathname.lastIndexOf('/') + 1)
  for await (const name of dir.keys()) {
    if (name.startsWith(`${file.name}.`) && name.endsWith('.crswap') && (await holds(folder + encodeURIComponent(name)))) return true
  }
  return false
}
