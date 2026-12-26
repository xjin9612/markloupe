// 把擴充功能的檔案同步到另一個資料夾，只寫有變的檔案。專案放在 WSL、Chrome 在 Windows 時用：
// 根目錄的 local.config.json（不進版控）寫 { "mirrorDir": "<已存在的資料夾>" }，Chrome 載入其中的 dist-dev/
// 用法：npm run mirror               同步一次
//       npm run mirror -- --watch    先同步一次，之後存檔就同步
//       npm run mirror -- --manual   把 test/manual 複製到 <mirrorDir>/manual，覆寫勾選過的檔案
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, watch, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Chrome 載入擴充功能需要的檔案與資料夾 */
export const EXTENSION_FILES = ['manifest.json', '_locales', 'src', 'vendor', 'icons']
const TARGET = 'dist-dev'
// 上次同步的清單（相對路徑 → 內容雜湊），存在目的地：不逐檔讀目的地，跨 WSL 與 Windows 讀檔很慢
const STATE = '.mirror.json'

function manifestOf(root) {
  const out = {}
  const add = f => (out[f] = createHash('sha1').update(readFileSync(join(root, f))).digest('hex'))
  for (const entry of EXTENSION_FILES) {
    if (!statSync(join(root, entry)).isDirectory()) add(entry)
    else for (const f of readdirSync(join(root, entry), { recursive: true })) if (statSync(join(root, entry, f)).isFile()) add(join(entry, f))
  }
  return out
}

/**
 * 只清理自己同步過的檔案；目的地已有內容又沒有同步紀錄時拋出例外，不覆寫也不刪除
 * @returns {{written: number, removed: number}}
 */
export function mirror(root, dest) {
  if (`${resolve(root)}${sep}`.startsWith(`${resolve(dest)}${sep}`)) throw new Error('目的地不能是 repo 或它的上層資料夾')
  const state = join(dest, STATE)
  if (existsSync(dest) && readdirSync(dest).length && !existsSync(state)) throw new Error(`${dest} 已有其他內容，不覆寫；確認後自己清空再同步`)
  const prev = existsSync(state) ? JSON.parse(readFileSync(state, 'utf8')) : {}
  const next = manifestOf(root)
  const write = Object.keys(next).filter(f => prev[f] !== next[f] || !existsSync(join(dest, f))) // 目的地的檔案可能被刪掉
  const remove = Object.keys(prev).filter(f => !(f in next))
  mkdirSync(dest, { recursive: true })
  // 要改動的檔案先標成未同步：中途失敗時，下次會重寫或再刪一次
  writeFileSync(state, JSON.stringify({ ...prev, ...Object.fromEntries([...write, ...remove].map(f => [f, ''])) }))
  for (const f of write) {
    mkdirSync(dirname(join(dest, f)), { recursive: true })
    cpSync(join(root, f), join(dest, f))
  }
  for (const f of remove) rmSync(join(dest, f), { force: true })
  writeFileSync(state, JSON.stringify(next))
  return { written: write.length, removed: remove.length }
}

/** local.config.json 的 mirrorDir；沒有設定或資料夾不存在時拋出例外 */
export function mirrorDir(configFile) {
  const dir = existsSync(configFile) && JSON.parse(readFileSync(configFile, 'utf8')).mirrorDir
  if (!dir) throw new Error(`${configFile} 沒有設定 mirrorDir`)
  if (!existsSync(dir)) throw new Error(`mirrorDir 不存在：${dir}`)
  return dir
}

function main(args) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..')
  const base = mirrorDir(join(root, 'local.config.json'))
  if (args.includes('--manual')) {
    cpSync(join(root, 'test/manual'), join(base, 'manual'), { recursive: true })
    return console.log(`已複製到 ${join(base, 'manual')}`)
  }
  const dest = join(base, TARGET)
  const sync = () => {
    const { written, removed } = mirror(root, dest)
    console.log(`已同步到 ${dest}：寫入 ${written}、刪除 ${removed} 個檔案`)
  }
  sync()
  if (!args.includes('--watch')) return
  let timer = 0
  const later = () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      try {
        sync()
      } catch (err) {
        // 切換分支等途中檔案暫時不存在：等下一次變動再同步
        console.error(`✘ ${err.message}`)
      }
    }, 200)
  }
  // manifest.json 監看所在資料夾：編輯器以改名取代存檔後，監看檔案本身會失效
  watch(root, (_type, name) => EXTENSION_FILES.includes(name) && later())
  for (const entry of EXTENSION_FILES) if (statSync(join(root, entry)).isDirectory()) watch(join(root, entry), { recursive: true }, later)
  console.log('監看中，按 Ctrl+C 結束')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2))
  } catch (err) {
    console.error(`✘ ${err.message}`)
    process.exit(1)
  }
}
