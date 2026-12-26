// scripts/manual-encoding.mjs 的測試：存成 Big5 再存回 UTF-8 文字不變、無法表示的內容不寫入、計數加 1 時編碼不變
// 執行：node test/manual-encoding.mjs（不需要瀏覽器）
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { convert, decode, encodeBig5 } from '../scripts/manual-encoding.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const work = mkdtempSync(join(tmpdir(), 'ml-encoding-'))
test.after(() => rmSync(work, { recursive: true, force: true }))

const isUtf8 = bytes => {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return true
  } catch {
    return false
  }
}
let n = 0
const fixture = data => {
  const file = join(work, `${++n}.md`)
  writeFileSync(file, data)
  return file
}

test('真實的 Big5 文件解碼後重新編碼，逐位元組相同', () => {
  const real = readFileSync(join(root, 'test/manual/02-編碼-Big5.md'))
  const { encoding, text } = decode(real)
  assert.equal(encoding, 'big5')
  assert.ok(text.includes('繁體中文'))
  assert.deepEqual(Buffer.from(encodeBig5(text)), real)
})

test('有重複位置的字用常用字區的位元組；Node 與 Chrome 解法不同的字不轉', () => {
  assert.deepEqual([...encodeBig5('十卅')], [0xa4, 0x51, 0xa4, 0xca])
  assert.throws(() => encodeBig5('中▓'), /這些字無法存成 Big5：▓/)
  assert.throws(() => encodeBig5('中\ue000'), /這些字無法存成 Big5/)
})

test('手動測試文件存成 Big5 後不是合法的 UTF-8，存回 UTF-8 與原檔相同', () => {
  const source = readFileSync(join(root, 'test/manual/03-自動更新.md'))
  const file = fixture(source)
  assert.deepEqual(convert(file, 'big5'), { encoding: 'big5', count: undefined })
  const big5 = readFileSync(file)
  assert.equal(isUtf8(big5), false)
  assert.equal(new TextDecoder('big5', { fatal: true }).decode(big5), source.toString('utf8'))
  // 已經是 Big5 時再存一次，內容不變
  convert(file, 'big5')
  assert.deepEqual(readFileSync(file), big5)
  assert.deepEqual(convert(file, 'utf8'), { encoding: 'utf8', count: undefined })
  assert.deepEqual(readFileSync(file), source)
})

test('計數加 1：只改單獨一行的那一個，編碼不變', () => {
  const text = '# 測試\n\n把「計數：1」改成「計數：2」\n\n計數：1\n\n結尾\n'
  const file = fixture(text)
  assert.deepEqual(convert(file, 'bump'), { encoding: 'utf8', count: 2 })
  assert.equal(readFileSync(file, 'utf8'), text.replace('\n計數：1\n', '\n計數：2\n'))
  convert(file, 'big5')
  assert.deepEqual(convert(file, 'bump'), { encoding: 'big5', count: 3 })
  assert.equal(isUtf8(readFileSync(file)), false)
  convert(file, 'utf8')
  assert.equal(readFileSync(file, 'utf8'), text.replace('\n計數：1\n', '\n計數：3\n'))
  // CRLF 換行的檔案
  const crlf = fixture(text.replaceAll('\n', '\r\n'))
  assert.equal(convert(crlf, 'bump').count, 2)
  assert.equal(readFileSync(crlf, 'utf8'), text.replace('\n計數：1\n', '\n計數：2\n').replaceAll('\n', '\r\n'))
})

test('無法處理的內容說明原因，不寫入', () => {
  for (const [name, data, action, message] of [
    ['Big5 沒有的字', '簡體 简 ✔\n', 'big5', /這些字無法存成 Big5：简✔/],
    ['全是 ASCII', 'ascii only\n', 'big5', /仍是合法的 UTF-8/],
    ['沒有計數', '# 測試\n\n「計數：1」不在單獨一行\n', 'bump', /沒有單獨一行的「計數：<數字>」/],
    ['不是 UTF-8 也不是 Big5', Buffer.from([0x23, 0x20, 0xa4, 0x30, 0x0a]), 'utf8', /不是 UTF-8，也不是 Big5/],
    ['不認得的動作', '中文\n', 'gbk', /用法：/],
  ]) {
    const file = fixture(data)
    assert.throws(() => convert(file, action), message, name)
    assert.deepEqual(readFileSync(file), Buffer.from(data), `${name}：檔案不變`)
  }
})

test('UTF-8 的 BOM 不帶進 Big5，存回 UTF-8 也不加', () => {
  const file = fixture(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('# 中文\n')]))
  convert(file, 'big5')
  assert.deepEqual(readFileSync(file), Buffer.from(encodeBig5('# 中文\n')))
  convert(file, 'utf8')
  assert.equal(readFileSync(file, 'utf8'), '# 中文\n')
})
