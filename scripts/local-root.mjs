// repo 放在 WSL、以 Windows 的 node 執行測試時用：瀏覽器從 file://wsl.localhost/… 開啟文件時，
// Chrome 不讓擴充功能讀取檔案，自動更新、檔案分頁等功能都不會動作，所以改用本機磁碟上的副本
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, relative } from 'node:path'

const SKIP = new Set(['.git', 'node_modules', 'dist'])

/** 給瀏覽器開啟的 repo 根目錄：在網路路徑（\\主機\…）上時回傳暫存副本，結束時刪除；其餘回傳原路徑 */
export function localRoot(root) {
  if (!root.startsWith('\\\\')) return root
  const temp = mkdtempSync(join(tmpdir(), 'ml-root-'))
  process.on('exit', () => rmSync(temp, { recursive: true, force: true }))
  const copy = join(temp, basename(root)) // 資料夾名稱會出現在檔案分頁
  cpSync(root, copy, { recursive: true, filter: src => !SKIP.has(relative(root, src)) })
  return copy
}
