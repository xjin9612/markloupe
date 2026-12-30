'use strict'
// 網頁上的 .md：網站權限是選用權限，安裝時不要求；使用者在 popup 或引導頁開啟後，background 才註冊網頁用的 content script
var Markloupe = globalThis.Markloupe || (globalThis.Markloupe = {})

Markloupe.WEB_ORIGINS = ['*://*/*']
// 授權後要重新整理的分頁：{ tabId, origins }。由 background 收到授權後處理，popup 那時不一定還開著
Markloupe.GRANT_RELOAD_KEY = 'markloupe:grant-reload'

/** 網址所在網站的比對樣式（https://example.com/*），不是 http(s) 時回傳 null。比對樣式不分連接埠 */
Markloupe.siteOrigin = function (url) {
  try {
    const u = new URL(url)
    return /^https?:$/.test(u.protocol) ? `${u.protocol}//${u.hostname}/*` : null
  } catch {
    return null
  }
}

/** 網址的路徑是不是 manifest 的 content script 比對的 Markdown 副檔名；比對樣式分大小寫 */
Markloupe.isMarkdownUrl = function (url) {
  const { pathname } = new URL(url)
  return chrome.runtime.getManifest().content_scripts[0].matches.some(m => pathname.endsWith(m.slice(m.lastIndexOf('*.') + 1)))
}

;(() => {
  /** @returns {Promise<{all: boolean, sites: string[]}>} all：授權了所有網站；sites：逐一授權的網站 */
  async function granted() {
    const { origins = [] } = await chrome.permissions.getAll()
    const all = await chrome.permissions.contains({ origins: Markloupe.WEB_ORIGINS })
    return { all, sites: origins.filter(o => /^(\*|https?):\/\/(?!\*\/)[^/]+\//.test(o)).sort() }
  }

  function onChange(refresh) {
    chrome.permissions.onAdded.addListener(refresh)
    chrome.permissions.onRemoved.addListener(refresh)
    return refresh()
  }

  /** 勾選時向使用者請求 origins，取消時移除；tab 是授權後要重新整理的分頁 */
  function bindBox(box, origins, tab, refresh) {
    box.addEventListener('change', async () => {
      try {
        if (box.checked) {
          // 不等寫完：請求權限要在使用者操作的當下提出
          if (tab) chrome.storage.session.set({ [Markloupe.GRANT_RELOAD_KEY]: { tabId: tab.id, origins } })
          const ok = await chrome.permissions.request({ origins })
          if (!ok) await chrome.storage.session.remove(Markloupe.GRANT_RELOAD_KEY) // 同意時由 background 用完後移除
        } else await chrome.permissions.remove({ origins })
      } finally {
        await refresh()
      }
    })
  }

  /**
   * 把勾選框綁定到所有網站的權限；權限在別處變更（擴充功能詳細資料頁）時同步顯示
   * @param {HTMLInputElement} box
   * @param {chrome.tabs.Tab} [tab] 授權後要重新整理的分頁
   */
  Markloupe.bindWebAccess = function (box, tab) {
    const refresh = async () => {
      box.checked = (await granted()).all
    }
    bindBox(box, Markloupe.WEB_ORIGINS, tab, refresh)
    return onChange(refresh)
  }

  /**
   * 只授權單一網站：tab 所在網站的勾選框，與已逐一授權的網站清單。已授權所有網站時都不顯示
   * @param {{row: HTMLElement, box: HTMLInputElement, text: HTMLElement, list: HTMLElement}} els
   * @param {chrome.tabs.Tab|null} tab
   */
  Markloupe.bindSites = function ({ row, box, text, list }, tab) {
    const origin = tab && Markloupe.siteOrigin(tab.url)
    const host = o => o.replace(/^(?:\*|https?):\/\/|\/.*$/g, '')
    if (origin) {
      text.textContent = text.title = host(origin)
      box.setAttribute('aria-label', Markloupe.t('optSiteAccess', host(origin)))
    }
    const refresh = async () => {
      const { all, sites } = await granted()
      row.hidden = all || !origin
      if (origin) box.checked = await chrome.permissions.contains({ origins: [origin] })
      const others = all ? [] : sites.filter(o => o !== origin)
      list.hidden = !others.length
      list.replaceChildren(
        ...others.map(o => {
          const name = Object.assign(document.createElement('span'), { textContent: host(o), title: o })
          const label = Markloupe.t('siteRemove', host(o))
          const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'ml-x', title: label })
          remove.setAttribute('aria-label', label)
          remove.append(Markloupe.icon('close'))
          remove.addEventListener('click', () => chrome.permissions.remove({ origins: [o] }).finally(refresh))
          const li = document.createElement('li')
          li.append(name, remove)
          return li
        }),
      )
    }
    if (origin) bindBox(box, [origin], tab, refresh)
    return onChange(refresh)
  }
})()
