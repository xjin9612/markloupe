// 端對端測試：依序執行 test/e2e/ 的每個檔案，各自使用全新的瀏覽器設定檔，最後加總
// 用法：node test/e2e.mjs [檔名…] [--jobs=N]，例如 node test/e2e.mjs table print
// --jobs=N 同時執行 N 個檔案，預設 1；CPU 不夠時，依賴時間的檢查會因為瀏覽器變慢而失敗
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { localRoot } from '../scripts/local-root.mjs'
import { e2eDir, removeDir } from '../scripts/temp-dir.mjs'

const dir = join(dirname(fileURLToPath(import.meta.url)), 'e2e')
const all = readdirSync(dir).filter(f => f.endsWith('.mjs') && f !== 'harness.mjs').map(f => f.slice(0, -4))
const args = process.argv.slice(2)
const jobs = Number(args.find(a => a.startsWith('--jobs='))?.slice(7) ?? 1)
const names = args.filter(a => !a.startsWith('--'))
const unknown = names.filter(n => !all.includes(n))
if (unknown.length || !(Number.isInteger(jobs) && jobs > 0) || args.some(a => a.startsWith('--') && !a.startsWith('--jobs='))) {
  console.error(`用法：node test/e2e.mjs [檔名…] [--jobs=N]\n檔名：${all.join('、')}`)
  process.exit(2)
}
const env = { ...process.env, E2E_ROOT: localRoot(join(dir, '../..')) }

const FILE_TIMEOUT_MS = 5 * 60 * 1000 // 一個檔案的上限：卡住時由這裡結束並印出已完成的部分，不等 CI 取消整個工作
const total = { passed: 0, failed: 0, skipped: 0 }
const broken = [] // 沒有跑完就結束的檔案

function runFile(name) {
  return new Promise(done => {
    const started = Date.now()
    const temp = e2eDir()
    // Playwright 會攔下 SIGTERM，行程不會結束
    const child = spawn(process.execPath, [join(dir, `${name}.mjs`)], { env: { ...env, E2E_TEMP: temp }, stdio: ['ignore', 'pipe', 'pipe'], timeout: FILE_TIMEOUT_MS, killSignal: 'SIGKILL' })
    let out = ''
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', d => (out += d))
    // 逾時結束後，留下的瀏覽器可能還開著輸出，close 一直不發生：行程結束後最多再等 5 秒
    const closed = new Promise(r => child.on('close', r))
    child.on('exit', async code => {
      await Promise.race([closed, new Promise(r => setTimeout(r, 5000))])
      removeDir(temp)
      console.log(`\n── ${name}（${Math.round((Date.now() - started) / 1000)} 秒）\n${out.trimEnd()}`)
      const sum = /(\d+) 通過，(\d+) 失敗(?:，(\d+) 略過)?\s*$/.exec(out)
      if (sum) {
        total.passed += Number(sum[1])
        total.failed += Number(sum[2])
        total.skipped += Number(sum[3] ?? 0)
      }
      if (!sum || (code && sum[2] === '0')) broken.push(name)
      done()
    })
  })
}

const queue = names.length ? names : all
await Promise.all(
  Array.from({ length: jobs }, async () => {
    while (queue.length) await runFile(queue.shift())
  }),
)
console.log(`\n合計 ${total.passed} 通過，${total.failed} 失敗${total.skipped ? `，${total.skipped} 略過` : ''}`)
if (broken.length) console.log(`沒有跑完：${broken.join('、')}`)
process.exit(total.failed || broken.length ? 1 : 0)
