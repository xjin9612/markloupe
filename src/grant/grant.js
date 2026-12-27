'use strict'
// 授權頁：新增、確認、移除可寫回的資料夾
;(async () => {
  const { t, Roots } = Markloupe
  await Markloupe.initI18n()
  Markloupe.localize()
  Markloupe.trackLight()
  const $ = sel => document.querySelector(sel)
  const list = $('#roots')
  const params = new URLSearchParams(location.search)
  const el = (tag, className, textContent = '') => Object.assign(document.createElement(tag), { className, textContent })
  $('#add').prepend(Markloupe.icon('plus'))

  /* ---------- 操作結果 ---------- */
  const notice = $('#notice')
  let timer = 0
  /** @param {(() => Promise<void>)} [undo] 有的話附「復原」 */
  function say(text, undo) {
    $('#status').textContent = text
    $('#undo').hidden = !undo
    $('#undo').onclick = () => {
      notice.classList.remove('show')
      $('#undo').hidden = true
      guard(undo)
    }
    notice.classList.add('show')
    const life = undo ? 8000 : 3000
    const hide = () => {
      if (notice.matches(':hover, :focus-within')) return (timer = setTimeout(hide, life))
      notice.classList.remove('show')
      $('#undo').hidden = true
    }
    clearTimeout(timer)
    timer = setTimeout(hide, life)
  }

  function guard(fn) {
    return fn().catch(err => {
      // 使用者在選擇視窗按取消時不必提示
      if (err.name !== 'AbortError') say(t('grantError', err.message))
    })
  }

  /* ---------- 清單 ---------- */
  function button(label, target, className, run) {
    const b = el('button', className, label)
    b.type = 'button'
    b.setAttribute('aria-label', `${label} ${target}`)
    b.addEventListener('click', () => guard(run))
    return b
  }

  function row(root, granted) {
    const { name } = root.handle
    const li = el('li')
    li.dataset.id = root.id
    const icon = el('span', 'folder-icon')
    icon.append(Markloupe.icon('folder'))
    const text = el('span', 'name')
    const path = el('small', root.path ? 'path' : '', root.path ? '' : t('grantPathLater'))
    // 太長時在分隔符號後面換行，不拆開資料夾名稱
    if (root.path) path.append(...root.path.split(/(?<=[\\/])/).flatMap(part => [part, el('wbr')]))
    text.append(el('b', '', name), path)

    const target = root.path || name
    const confirm = button(t('grantConfirm'), target, 'ml-button ml-lit', async () => {
      const ok = (await root.handle.requestPermission({ mode: 'readwrite' })) === 'granted'
      say(t(ok ? 'grantAllowed' : 'grantNotAllowed', name))
      await render()
      if (ok) focusRow(root.id) // 剛按的按鈕換成「可存檔」了
      await findPaths()
    })
    const can = el('span', 'can', t('grantStateGranted'))
    ;(granted ? confirm : can).classList.add('ml-gone')
    const state = el('span', 'state ml-stack')
    state.append(can, confirm)

    const remove = button(t('grantRemove'), target, 'ml-lk', async () => {
      const next = li.nextElementSibling || li.previousElementSibling
      await Roots.remove(root.id)
      say(t('grantRemoved', name), async () => {
        await Roots.restore(root)
        await render()
        focusRow(root.id)
      })
      await render()
      if (next) focusRow(next.dataset.id)
      else $('#add').focus()
    })
    li.append(icon, text, state, remove)
    return li
  }

  const focusRow = id => list.querySelector(`[data-id="${id}"] .ml-lk`)?.focus()

  /** 重畫清單；焦點原本在哪個按鈕就留在哪個按鈕 */
  async function render() {
    const roots = await Roots.list()
    const states = await Promise.all(roots.map(r => r.handle.queryPermission({ mode: 'readwrite' })))
    const focused = list.contains(document.activeElement) && document.activeElement
    const at = focused && `[data-id="${focused.closest('li').dataset.id}"] ${focused.matches('.ml-lk') ? '.ml-lk' : '.ml-button'}`
    list.replaceChildren(...roots.map((r, i) => row(r, states[i] === 'granted')))
    $('#empty').hidden = roots.length > 0
    list.hidden = !roots.length
    if (at) list.querySelector(at)?.focus()
  }

  /** 從文件過來時，以文件網址找出完整路徑 */
  async function findPaths() {
    const doc = params.get('doc')
    if (!doc || !list.querySelector('.name small:not(.path)')) return
    const res = await chrome.runtime.sendMessage({ type: 'find-paths', doc })
    if (res?.found) await render()
  }

  $('#add').onclick = () =>
    guard(async () => {
      const handle = await showDirectoryPicker({ mode: 'readwrite', id: 'markloupe-root' })
      await Roots.add(handle)
      say(t('grantAdded', handle.name))
      await render()
      await findPaths()
    })

  // 從閱讀頁開啟時，提供返回原分頁
  const back = Number(params.get('back'))
  if (back) {
    $('#back-row').hidden = false
    $('#back').onclick = async () => {
      try {
        await chrome.tabs.update(back, { active: true })
      } catch {
        // 原分頁已關閉
      }
      window.close()
    }
  }

  guard(async () => {
    await render()
    await findPaths()
  })
})()
