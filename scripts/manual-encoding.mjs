// 手動測試用：把文件換一種編碼存檔，文字不變。test/manual/03-自動更新.md 的「存成非 UTF-8」用它依序換編碼
// 用法：npm run manual:encoding -- big5 [檔案]   存成 Big5
//       npm run manual:encoding -- utf8 [檔案]   存成 UTF-8（不加 BOM）
//       npm run manual:encoding -- bump [檔案]   把單獨一行的「計數：N」加 1，編碼不變
// 沒有指定檔案時是 03-自動更新.md：local.config.json 的 mirrorDir 底下有 manual/ 的複本就用那一份，否則用 test/manual 的
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mirrorDir } from './mirror.mjs'

const DOC = '03-自動更新.md'
const COUNT = /^計數：(\d+)(?=\r?$)/m

const isUtf8 = bytes => {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return true
  } catch {
    return false
  }
}

// 不用的位置：0xA2CC、0xA2CE 是「十」「卅」在符號區的重複位置（用常用字區的，與 Windows 的 Big5 相同）；0xF9FE 在 Node 解成 ▓，Chrome 解成 ￭
const BIG5_SKIP = new Set([0xa2cc, 0xa2ce, 0xf9fe])
let big5Bytes // 字 → [前導位元組, 後續位元組]
/**
 * Node 沒有 Big5 的編碼器：把 TextDecoder 認得的雙位元組逐一解碼，反過來查。同一個字有好幾種位元組時用最前面的。
 * 前導位元組只取 0xA1–0xF9：其餘兩段是香港增補字，Windows 的 Big5 解不出來
 */
function big5Table() {
  if (big5Bytes) return big5Bytes
  big5Bytes = new Map()
  const decoder = new TextDecoder('big5', { fatal: true })
  for (let lead = 0xa1; lead <= 0xf9; lead++) {
    for (const [from, to] of [
      [0x40, 0x7e],
      [0xa1, 0xfe],
    ]) {
      for (let trail = from; trail <= to; trail++) {
        if (BIG5_SKIP.has((lead << 8) | trail)) continue
        let ch
        try {
          ch = decoder.decode(new Uint8Array([lead, trail]))
        } catch {
          continue
        }
        const code = ch.codePointAt(0)
        // 造字區：Node 解成私人使用區的字，Chrome 解成別的字
        if (code >= 0xe000 && code <= 0xf8ff) continue
        if (!big5Bytes.has(ch)) big5Bytes.set(ch, [lead, trail])
      }
    }
  }
  return big5Bytes
}

/**
 * @returns {Uint8Array}
 * @throws 有字無法以 Big5 表示，或結果仍是合法的 UTF-8（閱讀頁會把它當成 UTF-8，測不到非 UTF-8 的情況）
 */
export function encodeBig5(text) {
  const table = big5Table()
  const out = []
  const missing = new Set()
  for (const ch of text) {
    const code = ch.codePointAt(0)
    if (code < 0x80) out.push(code)
    else if (table.has(ch)) out.push(...table.get(ch))
    else missing.add(ch)
  }
  if (missing.size) throw new Error(`這些字無法存成 Big5：${[...missing].join('')}`)
  const bytes = Uint8Array.from(out)
  if (isUtf8(bytes)) throw new Error('存成 Big5 後仍是合法的 UTF-8：內容要有中文字')
  return bytes
}

/**
 * 依內容判斷編碼：合法的 UTF-8 就是 UTF-8（去掉 BOM），否則當作 Big5
 * @returns {{encoding: 'utf8'|'big5', text: string}}
 * @throws 兩種都不是
 */
export function decode(bytes) {
  if (isUtf8(bytes)) return { encoding: 'utf8', text: new TextDecoder().decode(bytes) }
  try {
    return { encoding: 'big5', text: new TextDecoder('big5', { fatal: true }).decode(bytes) }
  } catch {
    throw new Error('檔案不是 UTF-8，也不是 Big5')
  }
}

/**
 * 依 action 改寫檔案；出錯時不寫入
 * @param {'big5'|'utf8'|'bump'} action
 * @returns {{encoding: 'utf8'|'big5', count?: number}} 寫入後的編碼；bump 時附上新的計數
 */
export function convert(file, action) {
  if (!['big5', 'utf8', 'bump'].includes(action)) throw new Error('用法：npm run manual:encoding -- <big5|utf8|bump> [檔案]')
  let { encoding, text } = decode(readFileSync(file))
  let count
  if (action === 'bump') {
    const found = COUNT.exec(text)
    if (!found) throw new Error(`${file} 沒有單獨一行的「計數：<數字>」`)
    count = Number(found[1]) + 1
    text = text.replace(COUNT, `計數：${count}`)
  } else {
    encoding = action
  }
  writeFileSync(file, encoding === 'big5' ? encodeBig5(text) : new TextEncoder().encode(text))
  return { encoding, count }
}

function defaultFile(root) {
  try {
    const copy = join(mirrorDir(join(root, 'local.config.json')), 'manual', DOC)
    if (existsSync(copy)) return copy
  } catch {
    // 沒有設定 mirrorDir：用 repo 裡的那一份
  }
  return join(root, 'test/manual', DOC)
}

function main([action, file]) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..')
  const target = file ?? defaultFile(root)
  const { encoding, count } = convert(target, action)
  const name = encoding === 'big5' ? 'Big5' : 'UTF-8'
  console.log(count === undefined ? `已存成 ${name}：${target}` : `計數改成 ${count}，編碼仍是 ${name}：${target}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2))
  } catch (err) {
    console.error(`✘ ${err.message}`)
    process.exit(1)
  }
}
