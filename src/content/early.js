'use strict'
// 最早執行的部分（document_start，早於頁面任何繪製）：處理換頁時的畫面，讓切換檔案不閃爍
// 主程式要等文件讀完、設定與原文讀取完成才會排版；在那之前瀏覽器只能畫出一頁空白。
var Markloupe = globalThis.Markloupe || (globalThis.Markloupe = {})

;(() => {
  /*
   * 同一分頁內換檔（點檔案分頁、相對連結、上一頁）：content.css 開啟了跨文件 View Transition，
   * 舊畫面會先保留在新頁上方。新頁排好版後呼叫 Markloupe.revealPage() 立刻結束轉場、顯示新頁，
   * 中間不會出現空白頁。轉場物件只能在 pagereveal 事件裡取得，所以必須在這裡提早監聽。
   */
  let transition = null
  let revealed = false
  addEventListener(
    'pagereveal',
    e => {
      transition = e.viewTransition || null
      // 排版比 pagereveal 還早完成（小檔、快取命中）：轉場一開始就結束
      if (revealed) Markloupe.revealPage()
    },
    { once: true },
  )
  /** @returns {Promise<void>} 新頁開始顯示時完成 */
  Markloupe.revealPage = async function () {
    revealed = true
    const vt = transition
    transition = null
    if (!vt) return
    // 等轉場準備好（下一個畫面）才結束：準備好之前結束，頁面上的 ready promise 會以錯誤結束並出現在主控台
    await vt.ready.then(() => vt.skipTransition(), () => {})
  }

  /*
   * 開新分頁沒有舊畫面可保留：等待期間的背景色沿用上次的主題（只存在本機檔案的儲存空間），
   * Markloupe 設為深色但系統是淺色時，才不會先白一下。網頁上不讀寫，避免網站藉此得知裝了 Markloupe。
   * 等到第一個影格之前才讀：文件一開始就讀，請求有時早於 Chrome 登記這份文件，Chrome 不接上這種請求，
   * 那份文件的儲存空間從頭到尾都是空的，之後寫入的主題也存不進去。
   */
  if (location.protocol === 'file:') {
    requestAnimationFrame(() => {
      try {
        const theme = localStorage.getItem('markloupe:theme')
        if (theme === 'light' || theme === 'dark') document.documentElement.dataset.mlEarlyTheme = theme
      } catch {
        // 無法讀取儲存空間時維持跟隨系統
      }
    })
  }
})()
