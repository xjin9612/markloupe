'use strict'
// 介面文字：來自 _locales/<語系>/messages.json
// 預設跟隨瀏覽器語言（Chrome 選用的語系檔，找不到時用 en）；設定中指定語言時改用該語系檔，不必更改 Chrome 的語言
var Markloupe = globalThis.Markloupe || (globalThis.Markloupe = {})

;(() => {
  Markloupe.UI_LANGS = ['en', 'zh_TW', 'zh_CN'] // 與 _locales/ 的資料夾一致

  const cache = new Map() // 不帶參數的訊息
  // 目前語系的整份訊息表 { key: { message } }。開頁時就載入：擴充功能更新或重新載入後舊分頁的 chrome.* 會失效，之後才用到的文字仍能顯示
  let dict = null
  let lang = null // 使用者指定的語言；跟隨瀏覽器時為 null

  /** 依 Chrome 規則替換：$1…$9 為參數，$$ 為 $ 字元 */
  function format(message, subs) {
    return message.replace(/\$(\$|[1-9])/g, (_, g) => (g === '$' ? '$' : (subs[g - 1] ?? '')))
  }

  /** 讀取語系檔：擴充功能頁面可直接讀；content script 無權讀取，交給背景程式 */
  async function readMessages(code) {
    if (location.protocol === 'chrome-extension:') {
      return (await fetch(chrome.runtime.getURL(`_locales/${code}/messages.json`))).json()
    }
    const res = await chrome.runtime.sendMessage({ type: 'read-messages', lang: code })
    if (res?.status !== 'ok') throw new Error(res?.error || 'cannot read messages')
    return res.messages
  }

  let latest = 0 // 連續換語言時，只採用最後一次
  /**
   * 套用介面語言設定，需在 t() 之前呼叫
   * @param {string} [setting] 'auto' | 'en' | 'zh_TW' | 'zh_CN'；省略時從設定讀取
   */
  Markloupe.initI18n = async function (setting) {
    const turn = ++latest
    const use = (messages, code) => {
      if (turn !== latest) return
      cache.clear()
      dict = messages
      lang = code
    }
    try {
      setting ??= (await Markloupe.loadSettings()).uiLang
    } catch {
      setting = 'auto'
    }
    const chosen = Markloupe.UI_LANGS.includes(setting)
    let code = setting
    if (!chosen) {
      // 跟隨瀏覽器：localeCode 是各語系檔自己的資料夾名稱，可知道 Chrome 選了哪一個
      try {
        code = chrome.i18n.getMessage('localeCode')
      } catch {
        return use(null, null)
      }
      if (!Markloupe.UI_LANGS.includes(code)) return use(null, null)
    }
    try {
      use(await readMessages(code), chosen ? code : null)
    } catch {
      use(null, null) // 讀不到就退回瀏覽器語言
    }
  }

  /** 目前介面語言的 BCP 47 代碼（給 <html lang>） */
  Markloupe.uiLanguage = function () {
    if (lang) return lang.replace('_', '-')
    try {
      return chrome.i18n.getUILanguage()
    } catch {
      return ''
    }
  }

  /**
   * 取得翻譯文字；訊息中的 $1、$2… 依序替換為 subs
   * 找不到訊息時回傳 key 本身，方便發現遺漏
   */
  Markloupe.t = function (key, ...subs) {
    if (!subs.length && cache.has(key)) return cache.get(key)
    const args = subs.map(String)
    let text = ''
    if (dict?.[key]) {
      text = format(dict[key].message, args)
    } else {
      try {
        text = chrome.i18n.getMessage(key, args)
      } catch {
        // 擴充功能已失效
      }
    }
    text ||= key
    if (!subs.length) cache.set(key, text)
    return text
  }

  /**
   * 套用到擴充功能自己的頁面（popup、授權頁、引導頁）
   * data-i18n：純文字；data-i18n-html：含 <b>、<code> 等標記（訊息由擴充功能自帶，不含外部輸入）；
   * data-i18n-title／data-i18n-placeholder：屬性；data-i18n-label：沒有可見文字的控制項，同時設定 aria-label 與 title
   */
  Markloupe.localize = function (root = document) {
    for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = Markloupe.t(el.dataset.i18n)
    for (const el of root.querySelectorAll('[data-i18n-html]')) el.innerHTML = Markloupe.t(el.dataset.i18nHtml)
    for (const el of root.querySelectorAll('[data-i18n-title]')) el.title = Markloupe.t(el.dataset.i18nTitle)
    for (const el of root.querySelectorAll('[data-i18n-placeholder]')) el.placeholder = Markloupe.t(el.dataset.i18nPlaceholder)
    for (const el of root.querySelectorAll('[data-i18n-label]')) {
      el.title = Markloupe.t(el.dataset.i18nLabel)
      el.setAttribute('aria-label', el.title)
    }
    document.documentElement.lang = Markloupe.uiLanguage()
  }
})()
