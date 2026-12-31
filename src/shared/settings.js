'use strict'
// 設定的預設值與存取；content script、popup、background 共用
var Markloupe = globalThis.Markloupe || (globalThis.Markloupe = {})

Markloupe.SETTINGS_KEY = 'markloupe:settings'

Markloupe.DEFAULTS = Object.freeze({
  enabled: true,
  uiLang: 'auto', // 介面語言：auto（跟隨瀏覽器）| en | zh_TW | zh_CN
  // ----- 即時同步到所有分頁 -----
  theme: 'auto', // auto | light | dark
  palette: 'github', // 配色：github | sepia | contrast | green | graphite | custom
  // 自訂配色的三色（#rrggbb），其餘顏色由 shared/palette.js 推算；預設與 GitHub 配色相同
  customColors: Object.freeze({
    light: Object.freeze({ bg: '#ffffff', fg: '#1f2328', accent: '#0969da' }),
    dark: Object.freeze({ bg: '#0d1117', fg: '#e6edf3', accent: '#4493f8' }),
  }),
  customCss: '', // 使用者自訂的 CSS，套用在閱讀頁
  shell: 'entry', // 閱讀頁的介面：entry 搜尋框 | toolbar 工具列 | tabs 側邊標籤
  fontSize: 16,
  lineHeight: 1.7,
  bodyFont: 'sans', // 內文字型：sans（系統預設）| serif | 其他字串為使用者輸入的字型名稱
  // ----- 新分頁的預設值（已開的分頁不受影響） -----
  textWidth: 1200, // 文字欄最大寬度 px；0 = 滿版
  tableWidth: 'text', // text：跟隨文字欄，太寬時橫向捲動 | full：可往右超出文字欄
  tocHidden: false,
  tocDepth: 3, // 目錄顯示到第幾層標題
  tocWidth: 304,
  tableWrap: true, // 表格儲存格是否換行
  codeWrap: false, // 程式碼是否自動換行
  codeLineNumbers: false, // 程式碼區塊顯示行號
  autoRefresh: 'local', // off | local（僅 file://）| all
  refreshInterval: 1000,
  refreshHighlight: true, // 自動更新時標出改動的區塊
  rememberScroll: true,
  recentFiles: true, // popup 列出最近開過的文件
  linkNewTab: true, // 外部 http(s) 連結在新分頁開啟
  linkCheck: true, // 本機文件標出指向不存在檔案的相對連結
  singleKeys: true, // 閱讀頁的單鍵快捷鍵（t、r、/ 等）；Esc 與瀏覽器快捷鍵（Alt+Shift+…）不受影響
  fileIgnore: '.*, node_modules, target, dist, build', // 側邊欄檔案列表略過的名稱（逗號分隔，* 為萬用字元）
  editor: 'none', // 用編輯器開啟：none | vscode | custom
  editorUrl: '', // editor 為 custom 時的網址範本，{path} 為檔案路徑、{line} 為行號
  taskWrite: true, // 本機檔案的任務清單可直接勾選並存回原檔（需先授權資料夾）
  mermaid: true, // mermaid 區塊繪製成圖表
  math: true, // $…$ 數學公式以 KaTeX 繪製
  // ----- 匯出 Word（字型名稱照 Word 的寫法；收件人沒有這個字型時，Word 改用同語系的替代字型） -----
  docxCjkFont: 'auto', // auto：依文件語言（繁中 Microsoft JhengHei、簡中 Microsoft YaHei、日文 Yu Gothic、韓文 Malgun Gothic）
  docxLatinFont: 'Calibri',
  docxCodeFont: 'Consolas',
  docxFontSize: 12, // pt
  docxPaper: 'A4', // A4 | Letter
})

// 會即時同步到所有已開分頁的設定
Markloupe.LIVE_KEYS = ['theme', 'palette', 'customColors', 'customCss', 'shell', 'fontSize', 'lineHeight', 'bodyFont']
Markloupe.SHELLS = ['entry', 'toolbar', 'tabs']

// 文字寬度循環順序（快捷鍵與工具列使用）
Markloupe.WIDTH_PRESETS = [0, 1600, 1200, 960]
Markloupe.THEME_ORDER = ['auto', 'light', 'dark']

// 字體大小（px）：整篇文章（內文、標題、程式碼、表格、公式、圖表）依此等比縮放，DEFAULTS.fontSize 為 100%
Markloupe.FONT_MIN = 10
Markloupe.FONT_MAX = 32
Markloupe.FONT_PRESETS = [12, 14, 16, 18, 20, 24, 28]

/** 放大／縮小一級：跳到下一個預設尺寸，預設尺寸之外再到上下限；自訂尺寸先跳到最接近的預設值 */
Markloupe.stepFontSize = function (current, dir) {
  const list = Markloupe.FONT_PRESETS
  const next = dir > 0 ? list.find(v => v > current) : [...list].reverse().find(v => v < current)
  return next ?? (dir > 0 ? Markloupe.FONT_MAX : Markloupe.FONT_MIN)
}

Markloupe.fontPercent = function (px) {
  return `${Math.round((px / Markloupe.DEFAULTS.fontSize) * 100)}%`
}

// 襯線字型：西文用 Georgia，中日韓用各系統的明體／宋體
const SERIF_STACK = 'Georgia, "Times New Roman", "Noto Serif CJK TC", "Source Han Serif TC", "Songti TC", PMingLiU, "Noto Serif CJK SC", SimSun, serif'

/**
 * 內文字型設定轉成 font-family；sans 回傳空字串（沿用介面字型）。
 * 自訂時可用逗號列出多個字型，每個名稱去掉引號與 CSS 語法字元後加上引號，最後接介面字型當備援
 */
Markloupe.bodyFontStack = function (value) {
  if (!value || value === 'sans') return ''
  if (value === 'serif') return SERIF_STACK
  const names = String(value)
    .slice(0, 128)
    .split(',')
    .map(n => n.replace(/["'\\;{}<>()]/g, '').trim())
    .filter(Boolean)
  return names.length ? `${names.map(n => `"${n}"`).join(', ')}, var(--ml-font)` : ''
}

Markloupe.PALETTES = ['github', 'sepia', 'contrast', 'green', 'graphite', 'custom']
/** 只有幾種選擇的設定 */
Markloupe.CHOICES = {
  uiLang: ['auto', 'en', 'zh_TW', 'zh_CN'],
  theme: ['auto', 'light', 'dark'],
  palette: Markloupe.PALETTES,
  shell: Markloupe.SHELLS,
  tableWidth: ['text', 'full'],
  autoRefresh: ['off', 'local', 'all'],
  editor: ['none', 'vscode', 'custom'],
  tocDepth: [1, 2, 3, 4, 6],
  docxPaper: ['A4', 'Letter'],
}

/*
 * 跨裝置同步：開啟時（預設），SYNC_KEYS 另存一份到 chrome.storage.sync，由瀏覽器帳號同步到其他電腦。
 * 本機的 storage.local 仍是唯一的讀取來源；其他裝置的變更由 background 收到後寫回 storage.local。
 * 不同步的：授權資料夾、閱讀位置、自訂編輯器網址（含本機路徑）、側邊欄寬度與啟用狀態（各台電腦不同）
 */
Markloupe.SYNC_FLAG_KEY = 'markloupe:sync'
Markloupe.SYNC_KEYS = [
  'uiLang', 'theme', 'palette', 'customColors', 'shell', 'fontSize', 'lineHeight', 'bodyFont', 'textWidth', 'tableWidth', 'tocHidden', 'tocDepth',
  'tableWrap', 'codeWrap', 'codeLineNumbers', 'autoRefresh', 'refreshInterval', 'refreshHighlight', 'rememberScroll', 'recentFiles', 'linkNewTab', 'linkCheck', 'singleKeys', 'fileIgnore',
  'editor', 'taskWrite', 'mermaid', 'math', 'docxCjkFont', 'docxLatinFont', 'docxCodeFont', 'docxFontSize', 'docxPaper',
]
// storage.sync 單一項目上限 8192 bytes（含鍵名），自訂 CSS 另存一項
Markloupe.SYNC_CSS_KEY = 'markloupe:customCss'
Markloupe.CUSTOM_CSS_MAX_BYTES = 8000
Markloupe.POS_KEY = 'markloupe:scroll' // 各文件的閱讀位置：網址 → { line, gap }（見 position.js 的 readingPosition）或像素值
Markloupe.ENCODINGS_KEY = 'markloupe:encodings' // 不是 UTF-8 的本機文件選過的編碼：網址 → ENCODINGS 之一，或 'auto'（瀏覽器判斷的編碼）
Markloupe.ENCODINGS = ['Big5', 'GB18030', 'Shift_JIS', 'EUC-JP', 'EUC-KR', 'windows-1252'] // TextDecoder 的名稱；GB18030 涵蓋 GBK 與 GB2312
Markloupe.isEncodingChoice = v => v === 'auto' || Markloupe.ENCODINGS.includes(v)
Markloupe.SHELL_NOTICE_KEY = 'markloupe:shell-notice' // 從 2.0 以前的版本更新後為 true，提示過就移除
Markloupe.RECENT_KEY = 'markloupe:recent' // 最近開過的文件：[{ url, title, at }]，新的在前
Markloupe.RECENT_OFF_KEY = 'markloupe:recent-off' // 最後一次關閉「記錄最近開過的文件」的編號：關閉之前清除的紀錄不能再復原
Markloupe.PINNED_KEY = 'markloupe:pinned' // 釘選的文件：[{ url, title }]
Markloupe.DOCX_TEMPLATE_KEY = 'markloupe:docx-template' // 匯出 Word 套用的範本：{ name, styles, theme }（styles.xml 與 theme1.xml 的內容）
Markloupe.cssBytes = css => new TextEncoder().encode(JSON.stringify(css)).length

Markloupe.isSyncEnabled = async function () {
  return (await chrome.storage.local.get(Markloupe.SYNC_FLAG_KEY))[Markloupe.SYNC_FLAG_KEY] !== false
}

;(() => {
  /**
   * 這台電腦的隨機代號，隨同步資料寫入 _from。storage.sync 的變更通知也包含自己的寫入，
   * 若照單全收，連續快速修改時較晚到的舊通知會把較新的本機設定蓋回去；因此只套用其他電腦的變更
   */
  const DEVICE_KEY = 'markloupe:device'
  async function deviceId() {
    const have = (await chrome.storage.local.get(DEVICE_KEY))[DEVICE_KEY]
    if (have) return have
    const id = crypto.randomUUID()
    await chrome.storage.local.set({ [DEVICE_KEY]: id })
    return id
  }

  function syncPayload(s, from) {
    const out = { [Markloupe.SETTINGS_KEY]: { ...Object.fromEntries(Markloupe.SYNC_KEYS.map(k => [k, s[k]])), _from: from } }
    if (Markloupe.cssBytes(s.customCss) <= Markloupe.CUSTOM_CSS_MAX_BYTES) out[Markloupe.SYNC_CSS_KEY] = s.customCss
    return out
  }

  /** 把本機設定寫到 storage.sync；內容相同時不寫，避免用掉寫入次數上限 */
  Markloupe.pushSync = async function (s) {
    const want = syncPayload(s, await deviceId())
    const have = await chrome.storage.sync.get(Object.keys(want))
    const diff = Object.fromEntries(Object.entries(want).filter(([k, v]) => JSON.stringify(have[k]) !== JSON.stringify(v)))
    // 自訂 CSS 另存一項，也要標示來源：設定那一項沒變時一併寫入，讓 pullSync 判斷得出是誰改的
    if (Markloupe.SYNC_CSS_KEY in diff && !(Markloupe.SETTINGS_KEY in diff)) diff[Markloupe.SETTINGS_KEY] = want[Markloupe.SETTINGS_KEY]
    if (Object.keys(diff).length) await chrome.storage.sync.set(diff)
  }

  /** 把其他電腦寫入 storage.sync 的設定合併進本機設定；回傳是否有變更 */
  async function pullSync() {
    const remote = await chrome.storage.sync.get([Markloupe.SETTINGS_KEY, Markloupe.SYNC_CSS_KEY])
    if (!remote[Markloupe.SETTINGS_KEY] && remote[Markloupe.SYNC_CSS_KEY] === undefined) return false
    if (remote[Markloupe.SETTINGS_KEY]?._from === (await deviceId())) return false
    const current = await Markloupe.loadSettings()
    const patch = {}
    for (const k of Markloupe.SYNC_KEYS) {
      const v = remote[Markloupe.SETTINGS_KEY]?.[k]
      if (v !== undefined && JSON.stringify(v) !== JSON.stringify(current[k])) patch[k] = v
    }
    // 本機的自訂 CSS 超過上限時不上傳，雲端留著的是舊版：不拿來蓋掉本機
    const css = remote[Markloupe.SYNC_CSS_KEY]
    const localOnly = Markloupe.cssBytes(current.customCss) > Markloupe.CUSTOM_CSS_MAX_BYTES
    if (typeof css === 'string' && css !== current.customCss && !localOnly) patch.customCss = css
    if (!Object.keys(patch).length) return false
    await chrome.storage.local.set(Markloupe.settingsItems(current, { ...current, ...patch }))
    return true
  }
  Markloupe.pullSync = pullSync

  /** 雲端的設定是否由其他電腦寫入，而且含有 key */
  Markloupe.syncedElsewhere = async function (key) {
    if (!(await Markloupe.isSyncEnabled())) return false
    const remote = (await chrome.storage.sync.get(Markloupe.SETTINGS_KEY).catch(() => ({})))[Markloupe.SETTINGS_KEY]
    return remote?.[key] !== undefined && remote._from !== (await deviceId())
  }

  /** 開啟同步時：雲端已有設定就套用到這台電腦，沒有就上傳這台的設定 */
  Markloupe.setSyncEnabled = async function (on) {
    await chrome.storage.local.set({ [Markloupe.SYNC_FLAG_KEY]: on })
    if (!on) return
    // 雲端是其他電腦寫的就套用；沒有資料或是這台自己寫的（關閉期間本機可能又改過），上傳這台的設定
    const remote = (await chrome.storage.sync.get(Markloupe.SETTINGS_KEY))[Markloupe.SETTINGS_KEY]
    if (remote && remote._from !== (await deviceId())) await pullSync()
    else await Markloupe.pushSync(await Markloupe.loadSettings())
  }
})()

/** 設定由 now 改成 next 時要寫入 storage.local 的內容：關閉記錄時，同一次寫入清空最近的紀錄，釘選的保留 */
Markloupe.settingsItems = function (now, next) {
  const off = now.recentFiles !== false && next.recentFiles === false
  return { [Markloupe.SETTINGS_KEY]: next, ...(off ? { [Markloupe.RECENT_KEY]: [], [Markloupe.RECENT_OFF_KEY]: crypto.randomUUID() } : {}) }
}

/** 只有幾種選擇的設定，值不認得時（較新的版本同步來的）改成預設值；只用在顯示與套用，存著的值不改 */
Markloupe.known = function (s) {
  const odd = Object.keys(Markloupe.CHOICES).filter(k => k in s && !Markloupe.CHOICES[k].includes(s[k]))
  return { ...s, ...Object.fromEntries(odd.map(k => [k, Markloupe.DEFAULTS[k]])) }
}

Markloupe.loadSettings = async function () {
  const data = await chrome.storage.local.get(Markloupe.SETTINGS_KEY)
  const stored = { ...(data[Markloupe.SETTINGS_KEY] || {}) }
  // 舊版的 width 欄位改名為 textWidth
  if ('width' in stored && !('textWidth' in stored)) stored.textWidth = stored.width
  delete stored.width
  return { ...Markloupe.DEFAULTS, ...stored }
}

/** 舊名稱 MarkLens 的儲存鍵（marklens:）搬到目前的鍵；目前的鍵已有值時保留，舊鍵一律移除 */
Markloupe.migrateLegacyStorage = async function () {
  const OLD = 'marklens:'
  const NEW = 'markloupe:'
  for (const area of [chrome.storage.local, chrome.storage.sync]) {
    const all = await area.get(null)
    const old = Object.keys(all).filter(k => k.startsWith(OLD))
    if (!old.length) continue
    const moved = {}
    for (const k of old) {
      const key = NEW + k.slice(OLD.length)
      if (!(key in all)) moved[key] = all[k]
    }
    if (Object.keys(moved).length) await area.set(moved)
    await area.remove(old)
  }
}

;(() => {
  // 設定存成 storage.local 裡的一整個物件，讀改寫並行時後寫入的會蓋掉先寫入的其他鍵：
  // 所有寫入（含套用其他電腦的同步）都在 background 依序執行，popup 與閱讀頁以訊息請 background 寫入
  const inBackground = typeof ServiceWorkerGlobalScope === 'function' && globalThis instanceof ServiceWorkerGlobalScope
  let queue = Promise.resolve()
  const serial = fn => {
    const run = queue.then(fn)
    queue = run.catch(() => {})
    return run
  }
  const viaBackground = async (type, value) => {
    const res = await chrome.runtime.sendMessage({ type, value })
    if (res?.status !== 'ok') throw new Error(res?.error || `${type} failed`)
    return res.value
  }

  if (!inBackground) {
    Markloupe.saveSettings = patch => viaBackground('save-settings', patch)
    Markloupe.setSyncEnabled = on => viaBackground('set-sync', on)
    return
  }

  // storage.sync 每分鐘最多寫入 120 次：上傳至少間隔 SYNC_GAP，期間的連續修改（連按放大、切換主題）合併成一次，上傳當時的設定
  const SYNC_GAP = 1000
  let lastPush = 0
  let pushTimer = 0
  /** 失敗時不拋出例外：本機的設定已經存好 */
  const push = async () => {
    lastPush = Date.now()
    try {
      if (await Markloupe.isSyncEnabled()) await Markloupe.pushSync(await Markloupe.loadSettings())
    } catch {
      // 下一次修改設定時再上傳
    }
  }

  /** 設定、最近的紀錄與釘選共用這條佇列。在裡面要寫設定時用 writeSettings；saveSettings 會再排一次隊，永遠等不到 */
  Markloupe.inStore = serial

  /**
   * @param {object|Function} patch 函式收到存著的設定，回傳要改的部分
   * @param {object} [also] 同一次寫入 storage.local 的其他資料
   */
  Markloupe.writeSettings = async (patch, also) => {
    const current = await Markloupe.loadSettings()
    const next = { ...current, ...(typeof patch === 'function' ? patch(current) : patch) }
    await chrome.storage.local.set({ ...Markloupe.settingsItems(current, next), ...also })
    const wait = lastPush + SYNC_GAP - Date.now()
    if (wait <= 0) await push()
    else if (!pushTimer) {
      pushTimer = setTimeout(() => {
        pushTimer = 0
        serial(push)
      }, wait)
    }
    return next
  }
  Markloupe.saveSettings = patch => serial(() => Markloupe.writeSettings(patch))
  const pull = Markloupe.pullSync
  // 輪到時再確認一次：排隊期間使用者可能關閉了同步
  Markloupe.pullSync = () => serial(async () => (await Markloupe.isSyncEnabled()) && pull())
  const setSync = Markloupe.setSyncEnabled
  Markloupe.setSyncEnabled = on => serial(() => setSync(on))
})()

Markloupe.nextOf = function (list, current) {
  const i = list.indexOf(current)
  return list[(i + 1) % list.length]
}

Markloupe.widthLabel = function (w) {
  return w ? `${w}` : Markloupe.t('widthFull')
}

/* ---------- 用編輯器開啟 ---------- */
// 只有註冊了網址協定的編輯器能從瀏覽器開啟；記事本、Notepad++ 沒有，無法支援
Markloupe.EDITORS = {
  vscode: 'vscode://file/{path}:{line}', // VS Code 官方文件：vscode://file/完整路徑:行:欄
}

/** 目前設定的網址範本；未設定或不合法時回傳空字串 */
Markloupe.editorTemplate = function (settings) {
  const tpl = settings.editor === 'custom' ? String(settings.editorUrl || '').trim() : Markloupe.EDITORS[settings.editor] || ''
  if (!tpl.includes('{path}')) return ''
  // 只允許編輯器自己的協定，不能是網頁、檔案或指令碼網址
  const scheme = (/^([a-z][a-z0-9+.-]*):/i.exec(tpl) || [])[1]?.toLowerCase()
  if (!scheme || ['http', 'https', 'file', 'javascript', 'data', 'blob', 'about', 'chrome', 'chrome-extension'].includes(scheme)) return ''
  return tpl
}

/**
 * 組出開啟檔案的網址
 * @param {string} fileUrl 目前頁面的 file:// 網址
 * @param {number} line 1 起算的行號
 */
Markloupe.editorUrl = function (settings, fileUrl, line = 1) {
  const tpl = Markloupe.editorTemplate(settings)
  if (!tpl) return ''
  let path = new URL(fileUrl).pathname
  try {
    path = decodeURIComponent(path)
  } catch {
    // 不合法的 % 編碼：沿用原字串
  }
  // file:///D:/a.md 的路徑是 /D:/a.md；Windows 拿掉開頭的 /，其他系統保留在範本的 / 之後
  // 逐段編碼：檔名中的 # ? & 不能被當成網址的片段或參數；磁碟代號的冒號保留
  const encoded = path
    .replace(/^\/+/, '')
    .split('/')
    .map((seg, i) => (i === 0 && /^[a-z]:$/i.test(seg) ? seg : encodeURIComponent(seg)))
    .join('/')
  return tpl.replaceAll('{path}', encoded).replaceAll('{line}', String(line))
}
