'use strict'
// 首次安裝引導頁：檢查「允許存取檔案網址」是否已開啟，並引導使用者開啟
;(async () => {
  await Markloupe.initI18n()
  Markloupe.localize()
  Markloupe.trackLight()
  const $ = sel => document.querySelector(sel)

  function refreshFileAccess() {
    chrome.extension.isAllowedFileSchemeAccess(allowed => {
      const status = $('#file-status')
      status.dataset.state = allowed ? 'ok' : 'off'
      for (const s of status.children) s.classList.toggle('ml-gone', s.dataset.when !== status.dataset.state)
      document.body.classList.toggle('file-ok', allowed)
    })
  }

  $('#open-details').addEventListener('click', () => {
    chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` })
  })
  $('#version').textContent = `Markloupe ${chrome.runtime.getManifest().version_name || chrome.runtime.getManifest().version}`

  Markloupe.bindWebAccess($('#web-access'))
  refreshFileAccess()
  // 使用者切到設定頁開啟後再回來：分頁重新可見時重新檢查
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refreshFileAccess()
  })
  addEventListener('focus', refreshFileAccess)

  /* ---------- 導覽標出目前看到的段落 ---------- */
  const links = [...document.querySelectorAll('.nav nav a')]
  const sections = links.map(a => $(a.getAttribute('href')))
  let picked = -1 // 剛點選的段落，自己捲動之後才改由位置判斷
  const mark = () => {
    // 頁面不長，最後幾段捲不到頂端：判斷的那條線跟著捲動進度從上面移到下面
    const max = document.documentElement.scrollHeight - innerHeight
    const line = 100 + (max > 0 ? scrollY / max : 0) * (innerHeight - 100)
    const at = picked >= 0 ? picked : Math.max(0, sections.findLastIndex(s => s.getBoundingClientRect().top < line))
    links.forEach((a, i) => (i === at ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current')))
  }
  for (const type of ['wheel', 'touchstart', 'keydown', 'pointerdown']) addEventListener(type, () => (picked = -1), { passive: true, capture: true })
  links.forEach((a, i) =>
    a.addEventListener('click', () => {
      picked = i
      mark()
    }),
  )
  addEventListener('scroll', mark, { passive: true })
  addEventListener('resize', mark)
  mark()
})()
