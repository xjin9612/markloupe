'use strict'
// 已授權的資料夾（FileSystemDirectoryHandle）
// 存在擴充功能自己的 IndexedDB（chrome-extension:// origin），本機網頁無法取得
// 供 background 與授權頁使用；content script 不載入此檔
var Markloupe = globalThis.Markloupe || (globalThis.Markloupe = {})

Markloupe.Roots = (() => {
  const DB_NAME = 'markloupe'
  const STORE = 'roots'

  function open() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true })
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
  }

  async function run(mode, fn) {
    const db = await open()
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, mode)
        const req = fn(tx.objectStore(STORE))
        tx.oncomplete = () => resolve(req?.result)
        tx.onerror = () => reject(tx.error)
        tx.onabort = () => reject(tx.error || new DOMException('Transaction aborted', 'AbortError'))
      })
    } finally {
      db.close()
    }
  }

  /**
   * path：完整路徑，還不知道時沒有這一欄（見 setPath）
   * @returns {Promise<Array<{id:number, handle:FileSystemDirectoryHandle, addedAt:number, path?:string}>>}
   */
  const list = () => run('readonly', s => s.getAll())

  /** 加入資料夾；同一個資料夾重複授權時回傳既有的項目 */
  async function add(handle) {
    for (const r of await list()) {
      if (await r.handle.isSameEntry(handle)) return r
    }
    const id = await run('readwrite', s => s.add({ handle, addedAt: Date.now() }))
    return { id, handle }
  }

  const remove = id => run('readwrite', s => s.delete(id))
  /** 放回剛移除的項目，順序不變 */
  const restore = root => run('readwrite', s => s.put(root))

  /** 記下資料夾的完整路徑。handle 不提供路徑，由確認過位置的文件網址反推（locate 的 path） */
  const setPath = (id, path) =>
    run('readwrite', s => {
      const req = s.get(id)
      req.onsuccess = () => {
        if (req.result && req.result.path !== path) s.put({ ...req.result, path })
      }
    })

  /** 網址的前幾段路徑，寫成使用者的系統看到的樣子 */
  function systemPath(url, segs) {
    if (url.hostname) return `\\\\${url.hostname}\\${segs.join('\\')}`
    return /^[a-z]:$/i.test(segs[0]) ? segs.join('\\') : `/${segs.join('/')}`
  }

  /**
   * 由頁面網址找出所有可能對應的檔案
   * handle 不提供絕對路徑，只能在網址路徑中找出與資料夾同名的段落，再逐層往下。
   * 同名資料夾可能不只一個（備份、另一份 clone、同步副本），所以回傳全部候選，
   * 由呼叫端比對檔案內容挑出真正的那一個。
   * 權限要重新確認的資料夾（重開 Chrome 之後）讀不到裡面有哪些檔案：名稱對得上就列在 unconfirmed。
   * 瀏覽器不接受路徑中的檔名或資料夾名稱時 refused 為 true。
   * path 是假設 pageUrl 就在這個資料夾裡時的完整路徑，確認位置之後才能採用。
   * @returns {Promise<{found: Array<{root: {id: number, path?: string}, path: string, dir: FileSystemDirectoryHandle, file: FileSystemFileHandle}>, unconfirmed: Array, refused: boolean}>}
   */
  async function locate(pageUrl) {
    const url = new URL(pageUrl)
    const segs = decodeURIComponent(url.pathname).split('/').filter(Boolean)
    const found = []
    const unconfirmed = []
    let refused = false
    for (const root of await list()) {
      const name = root.handle.name.toLowerCase()
      if (!segs.slice(0, -1).some(s => s.toLowerCase() === name)) continue
      if ((await root.handle.queryPermission({ mode: 'readwrite' })) !== 'granted') {
        unconfirmed.push(root)
        continue
      }
      for (let i = 0; i < segs.length - 1; i++) {
        if (segs[i].toLowerCase() !== name) continue
        try {
          let dir = root.handle
          const rest = segs.slice(i + 1)
          for (const part of rest.slice(0, -1)) dir = await dir.getDirectoryHandle(part)
          const file = await dir.getFileHandle(rest[rest.length - 1])
          found.push({ root, path: systemPath(url, segs.slice(0, i + 1)), dir, file })
        } catch (err) {
          // 這個位置對不上，繼續找下一個。TypeError：瀏覽器不接受這個名稱，檔案在不在都打不開
          if (err instanceof TypeError) refused = true
        }
      }
    }
    return { found, unconfirmed, refused }
  }

  /** 舊名稱 MarkLens 的資料庫（marklens）中的授權資料夾搬過來，再刪除舊資料庫 */
  async function migrateLegacy() {
    const LEGACY = 'marklens'
    if (!(await indexedDB.databases()).some(d => d.name === LEGACY)) return
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open(LEGACY)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    try {
      if (db.objectStoreNames.contains(STORE)) {
        const rows = await new Promise((resolve, reject) => {
          const req = db.transaction(STORE).objectStore(STORE).getAll()
          req.onsuccess = () => resolve(req.result)
          req.onerror = () => reject(req.error)
        })
        for (const r of rows) await add(r.handle)
      }
    } finally {
      db.close()
    }
    await new Promise(resolve => {
      const req = indexedDB.deleteDatabase(LEGACY)
      req.onsuccess = req.onerror = req.onblocked = () => resolve()
    })
  }

  return { list, add, remove, restore, setPath, locate, migrateLegacy }
})()
