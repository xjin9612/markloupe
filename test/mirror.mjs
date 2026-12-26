// scripts/mirror.mjs 的測試：只寫有變或不見的檔案、不碰沒有同步紀錄的資料夾、中斷後能補齊
// 執行：node test/mirror.mjs（不需要瀏覽器）
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { EXTENSION_FILES, mirror, mirrorDir } from '../scripts/mirror.mjs'

const work = mkdtempSync(join(tmpdir(), 'ml-mirror-'))
test.after(() => rmSync(work, { recursive: true, force: true }))

const put = (root, file, text) => {
  mkdirSync(dirname(join(root, file)), { recursive: true })
  writeFileSync(join(root, file), text)
}
let n = 0
function fixture() {
  const root = join(work, `${++n}`, 'repo')
  put(root, 'manifest.json', '{}')
  for (const d of EXTENSION_FILES.slice(1)) put(root, `${d}/a.txt`, d)
  put(root, 'TODO.md', '不同步')
  return { root, dest: join(work, `${n}`, 'dest') }
}

test('只同步擴充功能的檔案；沒有變動就不寫，刪掉的檔案跟著刪', () => {
  const { root, dest } = fixture()
  assert.deepEqual(mirror(root, dest), { written: 5, removed: 0 })
  assert.equal(existsSync(join(dest, 'TODO.md')), false)
  assert.deepEqual(mirror(root, dest), { written: 0, removed: 0 })
  put(root, 'src/content/b.js', 'b')
  rmSync(join(root, 'icons/a.txt'))
  assert.deepEqual(mirror(root, dest), { written: 1, removed: 1 })
  assert.equal(readFileSync(join(dest, 'src/content/b.js'), 'utf8'), 'b')
  assert.equal(existsSync(join(dest, 'icons/a.txt')), false)
})

test('目的地的檔案被刪掉時補回', () => {
  const { root, dest } = fixture()
  mirror(root, dest)
  rmSync(join(dest, 'manifest.json'))
  assert.deepEqual(mirror(root, dest), { written: 1, removed: 0 })
  assert.equal(existsSync(join(dest, 'manifest.json')), true)
})

test('目的地已有其他內容時拒絕，即使有 manifest.json，也不刪除任何檔案', () => {
  const { root } = fixture()
  const other = fixture().root
  assert.throws(() => mirror(root, other), /已有其他內容/)
  assert.equal(readFileSync(join(other, 'TODO.md'), 'utf8'), '不同步')
})

test('目的地不能是 repo 或它的上層資料夾', () => {
  const { root } = fixture()
  assert.throws(() => mirror(root, root), /不能是 repo/)
  assert.throws(() => mirror(root, dirname(root)), /不能是 repo/)
})

test('同步中斷後再執行，未完成的檔案會補齊', () => {
  const { root, dest } = fixture()
  mirror(root, dest)
  put(root, 'src/a.txt', 'new')
  put(root, 'vendor/a.txt', 'new')
  // 目的地的 vendor/a.txt 換成資料夾，寫入時失敗
  rmSync(join(dest, 'vendor/a.txt'))
  mkdirSync(join(dest, 'vendor/a.txt'))
  assert.throws(() => mirror(root, dest))
  rmSync(join(dest, 'vendor/a.txt'), { recursive: true })
  mirror(root, dest)
  assert.equal(readFileSync(join(dest, 'src/a.txt'), 'utf8'), 'new')
  assert.equal(readFileSync(join(dest, 'vendor/a.txt'), 'utf8'), 'new')
})

test('設定檔：沒有設定或資料夾不存在時說明原因', () => {
  const config = join(work, 'local.config.json')
  assert.throws(() => mirrorDir(config), /沒有設定 mirrorDir/)
  writeFileSync(config, JSON.stringify({ mirrorDir: join(work, 'none') }))
  assert.throws(() => mirrorDir(config), /不存在/)
  writeFileSync(config, JSON.stringify({ mirrorDir: work }))
  assert.equal(mirrorDir(config), work)
})
