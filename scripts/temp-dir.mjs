// 測試與腳本用的暫存資料夾，行程結束時刪除
import { mkdtempSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

const dirs = new Set()
process.once('exit', () => [...dirs].forEach(removeDir))

export function removeDir(dir) {
  dirs.delete(dir)
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  } catch {
    // 還有程式開著裡面的檔案：留下，不影響測試結果
  }
}

export function tempDir(prefix, parent = tmpdir()) {
  const dir = mkdtempSync(join(parent, prefix))
  dirs.add(dir)
  return dir
}

/** 一個端對端測試檔的暫存資料夾。Chrome 不讓擴充功能存取 Windows 的 AppData，系統的暫存目錄就在裡面：改放使用者資料夾 */
export const e2eDir = () => tempDir('ml-e2e-', process.platform === 'win32' ? homedir() : tmpdir())
