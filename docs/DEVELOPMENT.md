# Markloupe 開發文件

給參與開發的人。使用說明見 [README](../README.md)。

擴充功能不需要建置：`src/` 與 `vendor/` 就是瀏覽器載入的檔案。`package.json` 只供開發工具使用。

## 開發環境

Node.js 的版本寫在 `.node-version`，CI 也讀這個檔案。nvm 不讀它，改用 `nvm install "$(cat .node-version)"`。

### Linux／WSL

```bash
sh scripts/setup-linux.sh
```

腳本安裝 npm 套件、Playwright Chromium 與系統套件、`fonts-noto-cjk`、`poppler-utils`、`ffmpeg`，可以重複執行。字型與 CI 相同。

Playwright 可能提示放寬 Chromium 沙箱的系統設定，不需要照做。Playwright 在 Linux 預設不使用 Chromium 沙箱，測試也只開啟 repo 內的檔案與本機伺服器。

### repo 在 WSL、Chrome 在 Windows

Chrome 不讓擴充功能讀取 `file://wsl.localhost/…` 的檔案，所以擴充功能與手動測試檔要放在 Windows 磁碟。在根目錄建立 `local.config.json`（不進版控），填一個已存在的資料夾：

```json
{ "mirrorDir": "/mnt/<磁碟>/<資料夾>" }
```

```bash
npm run mirror               # 同步擴充功能到 <mirrorDir>/dist-dev，只寫有變的檔案
npm run mirror -- --watch    # 存檔就同步
npm run mirror -- --manual   # 把 test/manual 複製到 <mirrorDir>/manual
```

- Chrome 載入 `<mirrorDir>/dist-dev`。未封裝擴充功能的 ID 由資料夾路徑決定，換路徑會讀不到原本的設定與授權資料夾。
- `dist-dev` 已有其他內容時不覆寫，以 `.mirror.json` 辨認同步過的資料夾。
- 測試也能用 Windows 的 node 執行，路徑寫成 `\\wsl.localhost\<發行版>\…\test\e2e.mjs`。測試會先把 repo 複製到 Windows 的暫存資料夾再開啟，結束時刪除。

### Windows

```bash
npm ci
npx playwright install chromium
```

Windows 上的 `npm test` 跳過「檔名中的 HTML 不會被執行」。這項要建立檔名含 `<`、`>` 的檔案，Windows 不允許這種檔名。CI 在 Linux 上執行這一項。

Windows 的測試檔案放在使用者資料夾的 `ml-e2e-…`，結束時刪除：Chrome 不讓擴充功能存取 `AppData`，系統的暫存資料夾就在裡面。

### macOS

```bash
npm ci
npx playwright install chromium
```

macOS 的 Chromium 不理會 `--lang`，介面語言取自 `AppleLanguages` 偏好設定。`npm test` 啟動瀏覽器前，會以 `defaults` 寫入測試用 Chromium 的偏好設定，結束時刪除，不動系統設定。

### 載入擴充功能

1. 開啟 `chrome://extensions`，打開「開發人員模式」。
2. 按「載入未封裝項目」，選擇 repo 根目錄。
3. 改了程式後按重新載入圖示，**再重新整理已開的 `.md` 分頁**。

## 目錄結構

```
manifest.json
_locales/                介面文字：en（預設）、zh_TW、zh_CN（由 zh_TW 以 OpenCC tw2sp 轉換後人工校對）
src/
  background.js          快捷鍵、代讀本機檔案與匯出圖片、資料夾清單、失效連結檢查、勾選寫回、閱讀位置與最近文件、設定寫入與同步、網頁腳本註冊
  shared/settings.js     設定預設值、存取與跨裝置同步（閱讀頁、popup、background 共用）
  shared/palette.js      自訂配色：由底色、文字色、強調色推算其餘設計變數（閱讀頁與 popup 共用）
  shared/i18n.js         介面文字（內容在 _locales/）
  shared/roots.js        已授權資料夾（僅擴充功能內部使用）
  shared/hash.js         SHA-256（閱讀頁與 background 共用：勾選寫回時比對原文，自動更新分辨非 UTF-8 的內容）
  shared/lines.js        原文切行（閱讀頁與 background 共用，行號與 markdown-it 一致）
  shared/web-access.js   網頁上 .md 的選用網站權限（popup、引導頁、background 共用）
  shared/tokens.css      閱讀頁與擴充功能頁面共用的設計變數（色彩、配色、面與陰影、字型、動態）
  shared/ui.css          閱讀頁與擴充功能頁面共用的元件外觀（捲軸、按鈕、分段選擇、介面選擇）
  shared/feel.js         上述元件的操作：分段選擇、介面選擇、滑動的底、跟著游標的光
  shared/page.css        引導頁與授權頁共用的版面
  shared/theme.js        讓 popup、引導頁、授權頁套用主題設定
  grant/                 資料夾授權頁
  welcome/               首次安裝引導頁
  content/
    early.js             最早執行：換檔時保留舊畫面到新頁排好版、載入中的背景色
    util.js              小工具、讀取原始內容、提示、全螢幕的焦點管理
    icons.js             介面線條圖示（SVG）
    menu.js              下拉選單（主題、複製、更多、檔案分頁資料夾選單）與鍵盤操作
    fonts.js             程式碼區塊中英字寬對齊
    sanitize.js          HTML 白名單過濾
    markdown.js          markdown-it 設定、==mark==、Alert 與 callout、wikilink、front matter、數學公式標記
    tray.js              內文旁的工具：標題旁的按鈕、區塊上方的一列；快捲到時才放按鈕
    enhance.js           標題錨點與摺疊、行內內容歸組、任務清單、程式碼區塊、圖片、腳註預覽、外部連結、字數
    mermaid.js           Mermaid 圖表（依需載入）、全螢幕縮放、另存圖片
    math.js              KaTeX 數學公式（依需載入）
    export.js            匯出 HTML（含圖片或圖片連結），複製用的靜態 HTML
    docx.js              匯出 Word（.docx）：內容轉成 OOXML，字型、字級與紙張寫在樣式裡
    zip.js               ZIP 產生器（.docx 的外層格式）；支援 deflate-raw 時壓縮
    omml.js              KaTeX 的 MathML 轉成 Word 原生公式（OMML）；不支援的寫法改用 LaTeX 原文
    table.js             表格拖拉欄寬、排序、篩選、複製、全螢幕、狀態保存與還原
    toc.js               目錄：標題清單、目前章節高亮、任務完成數
    files.js             檔案分頁：資料夾清單、子資料夾依需讀取
    recent.js            最近分頁：釘選與最近開過的文件
    source.js            渲染結果對應回原文：區塊與章節的行號範圍、位置文字（複製位置、複製原文）
    changes.js           自動更新時逐行比對原文，標出改動的區塊、計算標記看過了沒、換算閱讀位置的行號
    restore.js           自動更新後找出新舊內容裡同一處的區塊，還原摺疊、展開、捲動等狀態
    position.js          畫面位置與原文行號互相換算（閱讀畫面與原始文字畫面）
    print.js             列印用的目錄、標出只印的那一節
    parts.js             各種介面共用的內容：動作清單、「版面」與「輸出」頁面、搜尋、目前位置
    panel.js             面板：搜尋框、目錄／檔案／最近分頁、寬度拖拉；擺法由介面決定
    shells.js            介面的登記與切換，把狀態變化轉給目前的介面
    shell-entry.js       介面「搜尋框」（新使用者的預設）
    shell-toolbar.js     介面「工具列」（從 2.0 以前的版本更新時維持這個介面）
    shell-tabs.js        介面「側邊標籤」
    shell.css            面板、選單、提示與各種介面的樣式
    main.js              進入點：版面組裝、快捷鍵、分頁狀態、設定、自動更新、勾選寫回、匯出與列印的流程
    content.css          內文的樣式（限定在 html.markloupe 底下），匯出的 HTML 也使用
  popup/                 設定面板：首頁與各分類的頁面、搜尋設定；docx-template.js 讀取 Word 範本的樣式與佈景主題
vendor/                  第三方程式庫（版本見 VERSIONS.md，授權見 licenses/）
scripts/
  setup-linux.sh         Linux／WSL 開發環境安裝
  vendor.mjs             升級 vendor
  release.mjs            發版輔助：版本與商店欄位長度檢查、取出 Release 說明、打包
  crx.mjs                把 Release 的商店版 zip 簽成 CRX（Verified CRX uploads）
  screenshots.mjs        README 與商店截圖（npm run screenshots）
  demo-gifs.mjs          README 的示範動畫（npm run gifs）
  layout-audit.mjs       版面檢查（npm run audit:layout）
  mirror.mjs             把擴充功能同步到 Windows 端資料夾（npm run mirror）
  local-root.mjs         repo 在網路路徑上時，改用暫存副本給瀏覽器開啟（測試與截圖共用）
  temp-dir.mjs           測試與腳本用的暫存資料夾，結束時刪除
  manual-bigfile.mjs     產生手動測試用的大檔（npm run manual:bigfile）
  manual-encoding.mjs    手動測試時把文件存成 Big5 或 UTF-8（npm run manual:encoding）
docs/
  DEVELOPMENT.md         本文件
  demo.md、demo.zh-TW.md 截圖用的示範文件
  screenshots/           README 用的示範動畫（*.gif）與截圖（<語系>/）
  store/                 商店截圖、宣傳圖、示範表格、送審資料（listing.md）與 CRX 簽署公鑰
.github/workflows/       自動測試（ci.yml）、自動發布（release.yml）、Linux 視覺基準圖（visual-baselines.yml）
.github/dependabot.yml   每月更新 Actions 與 npm 開發套件
test/
  e2e.mjs                端對端測試的執行器，依序執行 e2e/ 的每個檔案
  e2e/                   端對端測試，一個主題一個檔案；harness.mjs 是共用環境（瀏覽器、測試伺服器、輔助函式）
  visual.mjs             視覺回歸測試
  crx.mjs                CRX 簽署與驗證的測試
  mirror.mjs             同步腳本的測試
  manual-encoding.mjs    換編碼腳本的測試
  fixtures/              測試文件（含 security.md 攻擊樣本）
  visual/<平台>/          視覺回歸的基準圖，依作業系統分開
  manual/                手動測試清單
CHANGELOG.md             版本紀錄（英文，GitHub Release 說明的來源）
PRIVACY.md、PRIVACY.zh-TW.md  隱私權政策（商店送審使用）
```

## 安全設計

Markloupe 不收集任何資料。主動的網路請求只有兩種：重新載入使用者開啟的網頁文件，以及匯出「HTML（含圖片）」與 Word 時下載文件中的圖片（[隱私權政策](../PRIVACY.zh-TW.md)）。

```mermaid
flowchart LR
  page["閱讀頁<br>content script"] -- "read-self：只讀自己的網址" --> bg["background<br>service worker"]
  page -- "list-dir：只回傳檔名" --> bg
  page -- "勾選：行號＋原文雜湊" --> bg
  bg -- "fetch file://" --> fs[("本機檔案")]
  bg -- "寫回一行" --> roots[("授權資料夾<br>IndexedDB")]
  roots --> fs
  page -. "import（動態網址）" .-> war["vendor/mermaid、vendor/katex<br>use_dynamic_url"]
  web["一般網站"] -. "無法探測" .-x war
```

- **HTML 白名單**（`src/content/sanitize.js`）：保留 `<details>`、`<kbd>`、表格等常用標籤。移除 `<script>`、`<iframe>`、`<svg>`、事件屬性與 `style`（表格對齊除外）。也移除 `javascript:` 與非圖片的 `data:` 連結。
- **不能借用介面**：文件中的 HTML 不能使用 `ml-` 開頭的 class 與 id，無法蓋出假的提示。id 也不能用 mermaid 暫存容器的 `dml-`；標題自動產生的 id 遇到這兩種開頭時加上 `h-`。`name` 屬性只保留給 `<a>`，防止 DOM clobbering。
- **數學公式**：KaTeX 以 `trust: false` 繪製，停用 `\href`、`\url`、`\includegraphics` 與 `\html…`。巨集展開次數有上限。
- **Mermaid**：以 `securityLevel: 'strict'` 繪製。標籤一律畫成 SVG 文字，不認得的 HTML 照原文顯示，圖表裡沒有 `foreignObject` 與任何 HTML 元素。`javascript:` 連結與點擊事件不輸出。`output.cssVariables: false` 讓顏色直接寫成色碼，另存圖片與匯出 Word 時拿掉 svg 的 style 也不會失去顏色。`secure` 清單中的設定，文件內的 `%%{init}%%` 與 front matter 改不了。
- **最低版本 Chrome 132**（`minimum_chrome_version`）：以 Chrome for Testing 逐版執行端對端測試得出。129 以前 `use_dynamic_url` 沒有作用，網站能以固定的擴充功能 ID 探測 Markloupe，設了嚴格 CSP 的網站也畫不出圖表與公式；130 與 131 的內容腳本 CSP 擋下動態網址的模組，圖表與公式都載不出來；130 以前列印沒有頁碼。提高用到的 API 時一併確認這個版本。
- **程式庫不讓網站探測**：Mermaid 與 KaTeX 用到時才載入，所以列為 web accessible resources。
  - 兩者都開放給所有網頁，但設 `use_dynamic_url`，網址每個工作階段都不同，網站無法以固定的擴充功能 ID 探測。
  - 動態網址下，模組內的相對路徑 import 會被解析成固定 ID 的網址而被擋，所以程式庫必須是單一檔案。Mermaid 官方的 ESM 版拆成多個 chunk，`scripts/vendor.mjs` 改取單檔版，把立即執行的函式改成回傳 API 並 `export default`，不留下全域變數。
  - KaTeX 樣式表裡字型的相對路徑會被解析成固定 ID 的網址而被擋，`math.js` 讀取樣式表後改寫成動態網址，再以 constructable stylesheet 套用。
- **匯出的 HTML**：不含 JavaScript，並以 CSP 禁止執行腳本。選「HTML（圖片連結）」時，遠端圖片在開啟時仍會載入。
- **含圖片的 HTML 不帶出本機路徑**：指向本機檔案的網址保留原文的寫法，內嵌失敗的圖片也一樣，匯出器不產生 `file:` 網址。原文自己寫的 `file:` 網址照原文保留。sanitizer 不允許 `srcset`；開放時要一併改寫。
- **Word 範本**：popup 讀取使用者選的 .docx／.dotx，只取出 `word/styles.xml` 與 `word/theme/theme1.xml`。檔案上限 10 MB，每個部分解壓後上限 2 MB（不壓縮的項目同樣檢查），超過就中止解壓。佈景主題引用了關聯檔（例如以圖片填滿）時不帶入。兩者都要能解析成對應的 XML 根元素才存。匯出時依樣式名稱（`w:name`）對應，範本有的樣式用範本的；範本樣式中的清單編號（`w:numPr`）指向範本自己的編號定義，匯出時移除。
- **Word 文件不帶出本機路徑**：指向本機檔案的連結保留原文的相對寫法，不寫入絕對路徑。
- **內嵌圖片**：選「HTML（含圖片）」時，由背景程式讀取圖片，依檔頭確認是圖片才內嵌，單張上限 10 MB，讀取中超過上限就中斷。匯出檔可能被分享出去，所以網路上的文件不能內嵌 `file://` 圖片，也不能內嵌內網與本機服務的圖片（`localhost`、`.local`、沒有點號的主機名稱、私有 IP），與文件同源的除外；重新導向後的網址也要符合。以一般網域名稱指向內網的主機判斷不到。
- **最小權限**：安裝時只要求 `storage`、`scripting` 與 `activeTab`，manifest 的 content script 只處理本機檔案，安裝時沒有網站權限警告。
  - 網頁上的 `.md` 是選用的 `optional_host_permissions`（`*://*/*`）。使用者在 popup 或引導頁開啟後，background 以 manifest 中同樣的兩組腳本註冊到網頁網址（`syncWebScripts`），撤銷權限時移除。在擴充功能詳細資料頁把網站存取限制為特定網站時，只註冊到那些網站。
  - popup 開在網頁上的 Markdown 文件時，可以只授權那個網站（`shared/web-access.js`）。`activeTab` 讓 popup 在使用者按圖示時讀到目前分頁的網址與內容類型，安裝時不會多出權限警告。不依賴 popup 在權限對話框期間仍開著：要重新整理的分頁記在 `storage.session`，由 background 收到授權後重新整理。
  - 腳本只比對 Markdown 副檔名結尾的網址。Chrome 的主機權限不能限制路徑，所以權限對話框仍顯示為所有網站。
- **讀取本機檔案**：background 只讀取這些檔案：發出請求的頁面自己、匯出時文件中的本機圖片（依檔頭確認是圖片）、勾選寫回時授權資料夾中路徑相符的同名檔案，以及頁面檔案旁邊的 `.crswap` 暫存檔（確認要寫入的是頁面所在的那一份）。
- **不載入其他電腦的檔案**：文件中指向其他主機的 `file://` 網址（`file://主機/…`、`file:////主機/…`）會被移除（Markdown 語法與 HTML 寫法皆同），不會載入網路共用上的檔案。
- **資料夾清單**：background 只接受 `file://` 本機資料夾，不含網路共用與 `.`、`..`。只回傳 Markdown 檔名與子資料夾名稱，不讀內容。
- **資料夾樹的狀態**：起點、展開的子資料夾與讀過的清單，由 background 依分頁存在 `storage.session`。不放頁面的 `sessionStorage`：同一分頁之後開啟的本機 HTML 讀得到。
- **寫入**：只在點擊任務勾選框時修改檔案。授權資料夾只以名稱對應到網址路徑，可能對到別處的同名檔案，所以寫入前先確認位置：瀏覽器把要寫入的內容存在目標旁邊的暫存檔（`<檔名>.crswap`，見 Chromium 的 [`file_system_access_file_handle_impl.cc`](https://github.com/chromium/chromium/blob/main/content/browser/file_system_access/file_system_access_file_handle_impl.cc)），background 先寫入隨機碼，再從頁面網址旁邊讀取暫存檔，讀到同一個隨機碼才是同一個資料夾。已有同名的暫存檔時瀏覽器會加上編號，這時從授權資料夾列出實際的檔名。讀不到隨機碼、候選檔案讀不到或無法開始寫入（例如剛被移走、被其他程式鎖住）就換下一個候選，全部不行才放棄，原檔都不變。內容與頁面所在的檔案不同的候選不嘗試。原文雜湊一致才修改那一行。換掉原檔之前再讀一次完整內容，變了就放棄；不看修改時間與大小，因為兩者可能都沒變。File System Access 沒有「內容沒變才寫入」的操作，檢查之後、換掉檔案那一刻之前的外部存檔會被蓋掉，瀏覽器內無法避免。寫入後再讀一次，內容又變了就視為衝突，不再寫第二次；連續 5 次讀不到時提示無法確認。瀏覽器不接受的檔名（例如 Linux 上含有 `?` 的）提示改名。衝突時 background 不回傳內容，由頁面以自動更新的方式重新讀取自己的檔案；讀到空檔或非 UTF-8 時保留畫面，提示重新載入。頁面只有在以 UTF-8 讀到原文後才能勾選；開頁時讀取失敗或不是 UTF-8 的，之後的自動更新或點擊勾選框時會再讀一次，讀到原文就恢復。從點擊到畫面更新完成（含衝突後的重讀），只有這次勾選能更換頁面內容，自動更新在這段期間讀到的不採用，之後再讀完整內容；期間點了別的任務就排隊，前一項寫入成功才接著處理，按了列印也處理完，列印會等它們寫完才開始；沒有寫入就全部取消，因為行號可能已經不同。所有分頁的寫回依序執行，後到的請求比對到新內容，回報衝突。行號只接受非負整數，勾選狀態只接受空白與 `x`。可寫回的勾選框由 Markdown 解析器標記，並帶有每次渲染隨機產生的 nonce，文件內的 HTML 無法偽造。
- **授權資料夾**：存在擴充功能自己的 IndexedDB，一般網頁與本機 HTML 檔都取不到。瀏覽器只提供資料夾名稱，完整路徑由文件網址反推：從文件開啟授權頁時（`find-paths`），以及成功寫回一次之後。兩者都以上述的暫存檔確認位置，內容相同的同名副本不會對錯；`find-paths` 確認後放棄寫入，檔案不變。
- **設定同步**：只同步 `settings.js` 的 `SYNC_KEYS` 與自訂 CSS，由瀏覽器帳號處理，並附上這台電腦的隨機代號 `_from`，用來略過自己寫入的變更。安裝與更新擴充功能後先套用雲端的設定，再寫入本機設定：舊版不認得的設定只存在雲端，不能以預設值蓋掉。不同步的有：啟用狀態、側邊欄寬度、編輯器網址、授權資料夾、閱讀位置、選過的編碼、最近開過與釘選的文件、Word 範本。本機的自訂 CSS 超過 8000 bytes 時不上傳，也不套用雲端的 CSS。
- **設定寫入**：設定是 `storage.local` 裡的一整個物件。popup 與閱讀頁以訊息請 background 寫入，所有寫入與同步在 background 依序執行，不會互相蓋掉。上傳到 `storage.sync` 至少間隔 1 秒（每分鐘上限 120 次），期間的連續修改合併成一次。閱讀位置同樣由 background 寫入，無痕視窗不記錄。
- **自動更新**：閱讀頁依設定的間隔讀取頁面所在的檔案。本機檔案由 background 讀取：文字與上次相同時只回覆未變更，不解碼也不傳輸。頁面拿不到文字的內容照常回覆：解碼後是空字串的（空檔、只有 BOM），以及不是 UTF-8 的。不是 UTF-8 的附上位元組的 SHA-256；與上次相同時沿用那次的結果，不重新解碼。background 只記上次內容的 SHA-256，不留內容。0 個位元組的檔案 Chrome 不建立 `<pre>`，`main.js` 補上空的再接管，寫入內容後才會更新。網頁上的文件由頁面向網站請求：間隔至少 5 秒，15 秒沒有收到資料就放棄，整份最多 2 分鐘，連續失敗時逐次加倍，最長 60 秒。CSP 含 `sandbox` 的頁面（例如 `raw.githubusercontent.com`）沒有自己的來源，請求算跨站，所以不帶 cookie；網站送出 `Access-Control-Allow-Origin: *` 才讀得到；從來沒有讀到過、而網站有回應時，停止檢查，也不提示連不上。自己電腦上的網頁（`localhost`、`127.0.0.0/8`、`[::1]`）照設定的間隔，連續失敗時加倍到 5 秒為止；設定超過 5 秒的維持設定的間隔。網頁的內容先當成 UTF-8 解碼，不合法時採用網站在 `Content-Type` 標明的編碼。兩者都解不出來時，以瀏覽器開頁時採用的編碼（`document.characterSet`）解碼，與畫面相同就是沒有變動，不同就等同不是 UTF-8 的檔案。頁面沒有處理 background 記住的那次內容時，下一次讀完整內容；讀取失敗、列印等待或勾選打斷讀取之後都是如此。檔案變成空的或不是 UTF-8 時，畫面保留先前的內容，連續讀到同一種狀態 2 秒才提示：部分編輯器存檔時先清空再寫入，存檔途中也會讀到截斷的字元。兩次讀取之間的變化頁面看不到，所以提示可能提早出現；頁面不為此補上其他判斷，因為畫面沒有變，讀到能顯示的內容就自動收起。讀取失敗與短暫的另一種狀態不收起提示；另一種狀態也持續 2 秒時換成那一種提示。使用者關閉提示後，同一種狀態不再提示，直到畫面再次等於檔案的內容，或中間換成另一種狀態並提示過。開頁時就不是 UTF-8、也沒選過編碼的文件由瀏覽器解碼顯示，頁面記下當時讀到的雜湊（開頁時讀不到的，記下第一次讀到的）：雜湊不同才提示，改回相同就收起。瀏覽器載入文件到頁面第一次讀取之間的變化，頁面分不出來。某一輪出錯時記到主控台，之後照常檢查。
- **文件編碼**：只用在不是合法 UTF-8 的本機檔案，UTF-8 一律優先。頁面讀取時帶上編碼名稱，由 background 解碼，解不出的位元組換成 U+FFFD，選錯時才看得到結果。選「自動」是指 `document.characterSet`，也就是瀏覽器開頁時判斷的編碼；開頁時還是 UTF-8 的要重新載入才有判斷結果。以其他編碼解出的文字不能勾選寫回：`TextEncoder` 只能輸出 UTF-8，background 寫入前也會再確認原檔是 UTF-8。換編碼時內容沒變，行號照舊，不標示改動。換編碼時讀不到內容就維持原本的編碼，也不記錄這次的選擇。選擇依網址記在 `storage.local`，最多 300 份，與閱讀位置一起清除。
- **等待畫面的主題**：開新分頁時，排版完成前的背景色沿用上次的主題。主題記在本機檔案頁面的 `localStorage`，網頁上不讀寫。`early.js` 等到第一個影格之前才讀：文件一開始就讀，請求有時早於 Chrome 登記這份文件，Chrome 不接上這種請求（[`DOMStorageContextWrapper::IsRequestValid`](https://github.com/chromium/chromium/blob/main/content/browser/dom_storage/dom_storage_context_wrapper.cc)），那份文件的 `localStorage` 從頭到尾都是空的，之後寫入的主題也存不進去。在背景載入的分頁沒有影格，排版完成時才第一次讀寫。
- **閱讀位置**：記的是畫面頂端對應的原文行號，不是像素值，視窗寬度或字級改變後仍回到同一段。自動更新時逐行比對新舊原文，把行號換算到新版。圖表與公式畫完會改變高度，期間使用者沒有捲動，就在畫完後再定位一次。
- **最近開過與釘選的文件**：閱讀頁開啟時通知 background，background 以發出請求的頁面網址記錄，不接受頁面帶入的網址。只記 `file:`、`http:`、`https:`，無痕視窗不記，存在 `storage.local`、不同步。最近的合計 20 份，釘選最多 20 份。側邊欄與 popup 的釘選、移除、清除與復原也經由 background 依序寫入。側邊欄畫在頁面的 DOM 裡，網頁上同源的視窗讀得到，所以「最近」分頁只在本機文件提供（本機檔案彼此是不同來源），網頁上只能從 popup 開啟清單。關閉記錄（popup、同步或匯入設定）與清除最近的紀錄是同一次寫入，不會只完成一半。
- **清除與復原**：最近的紀錄、閱讀位置與選過的編碼、自訂顏色與 Word 範本都由 background 清除，清除前的內容放在 `storage.session`，每一種只留最後一次，以識別碼對應提示上的「復原」。清除之後新增的紀錄、位置與改過的顏色都保留；改回預設值的顏色視為沒有改過。清除之後選了新範本，或關閉了最近的紀錄時，不復原並說明原因。
- **舊名稱的資料**：更新時，background 把舊名稱 MarkLens 的儲存鍵（`marklens:`）與資料庫（`marklens`）搬到新名稱。頁面的 `localStorage` 與 `sessionStorage` 只存主題快取與分頁狀態，不搬移。
- **自訂 CSS**：寫進匯出檔時跳脫 `</style`，不能跳出樣式區塊。
- **列印**：以 `@page` 頁邊方塊取代 Chrome 的頁首頁尾，PDF 不含本機檔案路徑。以具名頁面限定在 Markloupe 接管的頁面，網址以 `.md` 結尾的一般網頁不受影響。列印前量每張表格不拆開單字的最小寬度，A4 直印放得下就保留完整單字，放不下的表格才在單字中間換行。等待圖表與圖片的期間（最長約 20 秒）暫停更新文件（`pauseUpdates`），印出按下當時的內容；暫停期間不能勾選任務或切換原始文字，結束後重新讀取完整內容。
- **提示與通知**：`toast` 是短暫提示，同時只有一則。需要使用者處理或等待的訊息（取消列印、核對寫入的檔案）用 `notice`，顯示到關閉為止，可同時有好幾則；取消列印固定排在最前面。兩者在同一個容器裡上下排列，視窗太矮時各自縮小並捲動，不會重疊；取消列印的按鈕不必捲動就看得到，放不下整則的短暫提示（包括等待期間視窗縮小）等列印通知關閉後再顯示。自動更新的通知已有「重新載入」時，短暫提示不重複這個按鈕。
- **選單**：文件更新時關閉開著的選單，選單項目不會指向已被換掉的標題、表格或圖表。
- **沒有遠端程式碼**：第三方程式庫固定版本放在 `vendor/`，執行時不下載、不更新。
- **攻擊樣本**：`test/fixtures/security.md` 收錄 60 多種攻擊寫法。測試渲染後逐一點擊連結與圖表節點，任何程式碼執行就失敗。

## 程式碼區塊中的框線字元對齊

`┌─┬─┐` 這類文字圖表，要中文剛好兩個英數字寬才會對齊。系統等寬字型沒有中文字，瀏覽器會改用寬度不同的中文字型。`fonts.js` 量測實際字寬，只把中日韓字元的系統字型等比縮放（`@font-face` 的 `size-adjust`）。偵測到更紗黑體（Sarasa Mono TC 或 SC）時直接使用它。

## 升級第三方程式庫

版本記在 `scripts/vendor/package.json`，integrity（套件檔的 sha512）記在同一資料夾的 `package-lock.json`。這兩個檔案只用來記錄版本與讓 GitHub 發出漏洞警示，不會安裝套件。

1. 修改 `scripts/vendor/package.json` 的版本。
2. 在 `scripts/vendor/` 執行 `npm install --package-lock-only --ignore-scripts`，更新 lockfile。
3. 在 repo 根目錄執行 `npm run vendor`。檔案寫進 `vendor/`，版本表寫進 `vendor/VERSIONS.md`，授權檔寫進 `vendor/licenses/`。

- 下載的套件檔與 lockfile 的 integrity 不符就中止。
- 版本發布未滿 7 天就中止，避開剛發布就被撤下的惡意版本。
- 安全性修補要立刻升級時，在 `vendor.mjs` 的 `PACKAGES` 該套件加上 `minAgeDays: 0` 並註明原因。滿 7 天後拿掉。
- 有漏洞時 Dependabot 會發警示，並開 PR 更新這兩個檔案。PR 不會重新產生 `vendor/`，CI 的 `vendor` job 會失敗；在該分支執行第 3 步再提交。

## 供應鏈

| 檢查 | 位置 | 內容 |
|---|---|---|
| 重現 vendor | `ci.yml` 的 `vendor` job | 重新執行 `vendor.mjs`：套件檔要符合 lockfile 的 integrity，`vendor/` 有任何差異就失敗 |
| 漏洞警示 | `scripts/vendor/package-lock.json` | Dependabot alerts 依 lockfile 檢查 `vendor/` 的程式庫 |
| 套件簽章 | `ci.yml` 的 `e2e` job | `npm audit signatures` 驗證開發套件的 registry 簽章 |
| Actions 釘選 | 所有 workflow | 以 commit SHA 引用，註解標示版本 |
| 自動更新 | `.github/dependabot.yml` | 每月為 Actions 與 npm 開 PR，新版滿 7 天才提議 |
| 建置來源證明 | `release.yml` | Release 的 zip 附 GitHub 的 build provenance |
| 簽署上傳 | `scripts/crx.mjs` | 商店只接受以開發者私鑰簽署的 CRX（Verified CRX uploads）；私鑰離線保存 |
| 不執行安裝腳本 | `.npmrc` | `ignore-scripts=true`：`npm ci` 不執行套件的 install 腳本 |

- 重現 vendor 證明 repo 中的檔案等於 npm 上的官方套件，加上 `vendor.mjs` 寫明的轉換。`npm pack` 下載時會比對 registry 的雜湊。
- `vendor/` 的程式庫不在 `dependabot.yml`，不會收到每月的版本更新 PR；只有出現漏洞時才有警示與安全性更新 PR。
- 驗證 Release 的 zip：
  ```bash
  gh attestation verify markloupe-vX.Y.Z-store.zip --repo xjin9612/markloupe
  ```

## 測試

### 端對端測試

```bash
npm test                                   # 依序執行 test/e2e/ 的每個檔案
node test/e2e.mjs table print              # 只跑指定的檔案
node test/e2e.mjs --jobs=3                 # 同時跑 3 個檔案
```

每個檔案各自啟動一個全新設定檔的瀏覽器，彼此不影響；單一檔案超過 5 分鐘就中止，並印出已完成的項目。`--jobs` 超過 CPU 負荷時，依賴時間的檢查會失敗；確認結果以依序執行為準。

以 Chromium 載入擴充功能，開啟本機與 http 的測試文件。pull request 時由 CI 在 Linux、macOS、Windows 上執行；push 到 `main` 與發版時只在 Linux 上執行（main 只能經由 PR 合併，合併前要與 main 同步）。截圖輸出到 `SHOT_DIR`，預設為系統暫存目錄。涵蓋：

- 渲染：GFM、任務清單（緊湊／鬆散清單）、腳註（滑過或聚焦上標時預覽，Esc 收起）、Alert、front matter（單層 key: value 以鍵值清單顯示，巢狀時顯示原文）、程式碼高亮、Emoji 短碼、比照 GitHub 的自動連結
- 載入：換檔時保留舊畫面到新頁排好版、載入中背景沿用上次的主題（同時開好幾個分頁時，排版前的每個影格都是）、大檔先顯示介面、「載入中」與側邊清單，內文從開頭（或 #標題、上次的位置）分批補完、停用 Markloupe 時原文照常顯示、非 Markdown 網址不接管
- 自動更新：讀到寫入中途的空檔案時保留畫面、空檔持續 2 秒才提示且不清空畫面、之後存成非 UTF-8 時換成那一種提示、只有 BOM 的檔案視為空檔、0 個位元組的檔案也接管、網頁的間隔下限與失敗時加倍、網站不回應時到期放棄、傳輸緩慢但持續有資料時照常讀完、標出改動與換算閱讀位置只比對一次、內容沒變時不重複解碼（非 UTF-8 的檔案、只有 1 個位元組的檔案）、某一輪出錯後照常檢查、檔案持續 2 秒不是 UTF-8 時提示畫面是先前的內容（畫面換成新內容、檔案存回畫面上的內容或按關閉後收起，短暫的空檔不收起；按重新載入顯示檔案的內容）、開頁時就不是 UTF-8 的文件內容變了才提示（background 不記得上次的內容、開頁時讀不到、開頁後第一次檢查前就變了）、網頁不是 UTF-8 時不變成亂碼
- 文件編碼：開頁提示、從提示與「版面」更換、重新開啟沿用、自動更新、改存成 UTF-8 後恢復可勾選、開啟後才存成其他編碼、關閉提示等於「自動」、三種介面都找得到、隨閱讀位置清除與復原
- 自動更新後還原：摺疊、手動展開的 `<details>`、程式碼的換行與捲動、表格的排序與篩選、圖表的原始碼與全螢幕、目錄與搜尋結果的選取；增刪、修改、複製區塊或章節互換內容後，仍對應到原本的區塊
- 標出改動：標在哪個區塊、標記露出來連續滿 3 秒才算看過（工具列、固定表頭或圖片檢視器遮住、收合、刪除線在畫面外、切換分頁時不計時）、別處存檔時接續計時、連續刪除相鄰的段落、跳到下一處改動
- 安全：script、事件屬性、`javascript:` 連結、style 屬性過濾；`test/fixtures/security.md` 攻擊樣本（危險標籤與網址、編碼繞過、DOM clobbering、偽造介面、檔名、Mermaid）
- 版面：文字欄寬度、寬表格超出文字欄、小表格在各種寬度下不出現捲軸、420px 寬時工具列不超出畫面、窄螢幕抽屜側邊欄（開啟時焦點移進目錄，Esc 關閉並還原焦點）、矮視窗的選單與「版面」「輸出」在裡面捲動、觸控裝置（`hover: none`）標題旁的按鈕常駐、寬視窗下數學公式與 Mermaid 錯誤訊息對齊文字欄、回到頂部按鈕出現時其他按鈕不位移
- 表格：排序（數字／容量／時間長度／日期、`-` 等空值、依文件語言的文字）、拖拉欄寬、篩選、全螢幕（引用與清單裡的表格、Esc 離開、快捷鍵停用、Tab 停在表格內、焦點回到按鈕）、自動更新後狀態保留（含篩選框的焦點與游標、全螢幕）、複製選單（TSV、沿用原文列的 Markdown、CSV 的 BOM 與公式防護，都套用篩選）、表格很多時的排版次數
- 原始文字：切換時捲到畫面頂端的同一行，在頁首時留在頁首
- 摺疊：全部摺疊／展開、Ctrl+F 命中展開、目錄標記、從目錄或 `#錨點` 網址跳到被摺疊的段落、`n`／`p` 跳到上下一個標題時略過被摺疊的標題
- 介面：三種介面的打開、收起、焦點與鍵盤操作、功能齊全（含窄視窗）、切換時閱讀位置與摺疊、篩選保留、同步到其他分頁、更新後提示一次、短暫提示的位置、原始文字的返回、列印不印出介面
- 介面外觀（三種介面、popup、引導頁、授權頁，中英文、多種寬度）：選單與「版面」「輸出」對齊按鈕、按鈕不斷行、文字與輸入框的提示字不截斷、換行時不剩一兩個字、頁面不橫向溢出、滑過、按下與聚焦時尺寸不變、切換 popup 的開關與分段選擇時其他控制項不移動
- 側邊欄：`/` 搜尋（章節、功能、檔案、最近一起找）、目錄高亮（含頁尾的短章節）、專注模式（f、工具列的按鈕、右上角的離開按鈕、重新整理後保留）、各章節的任務完成數（含子章節、勾選後更新）、字數不含按鈕文字、檔案分頁（自然排序、略過資料夾、子資料夾依需讀取、切換檔案後起點不變、上一層按鈕、資料夾清單的限制）
- 分頁：側邊欄與寬度只影響目前分頁、外觀設定即時同步、新分頁套用預設值、`Alt+Shift` 快捷鍵、記住閱讀位置（視窗寬度改變、像素值的舊紀錄、圖表與公式較晚畫好）、自動更新時上方增刪內容仍停在同一段
- 外觀：內文字型（襯線、自訂名稱不能注入樣式、介面不受影響）、配色（含 Mermaid 依配色重繪，每組配色的文字、連結、語法標示、提示框標題、按鈕上的文字、圖表的錯誤標題與檔案數至少 4.5:1）、自訂配色（推算的顏色至少 4.5:1、不合法的色碼改用預設值、改色時重繪 Mermaid、匯出檔帶上、popup 的色碼欄位與調色區塊：拖動時只預覽、放開才存檔、拖到一半關閉 popup 還原）、自訂 CSS（含匯出檔不能被提前結束 `<style>`）
- 設定同步：寫入與套用 `storage.sync`、關閉後停止、裝置專屬設定不同步；匯出與匯入 JSON（直接在 popup 選檔、不合法的值略過；macOS 全螢幕時改在分頁）
- 舊名稱搬移：`marklens:` 開頭的儲存鍵與 `marklens` 資料庫搬到新名稱，新鍵已有值時保留
- 連結：外部連結開新分頁（含關閉設定）、編輯器按鈕與網址範本的限制
- 無障礙：每個按鈕都有可念的名稱、鍵盤焦點外框、點擊範圍至少 24×24（閱讀頁的窄視窗與觸控、popup 的觸控 44×44，視窗高 320px 以下的提示按鈕除外）、系統的減少動態、清單重畫後焦點留在同一項、用鍵盤排序表格與放大圖片
- 勾選寫回：寫入正確的行（含 front matter、單獨的 `\r` 換行）、引用區塊與有序清單、復原、衝突偵測、兩個分頁同時勾選、授權資料夾是別處的同名副本時不寫入（內容與修改時間都相同時也是）、副本被鎖住或剛被移走時仍寫入原檔、旁邊留有很多別的暫存檔、從帶查詢參數的連結開啟、大小與修改時間都沒變的外部存檔、瀏覽器不接受的檔名、連續點不同的任務依序寫入（期間按列印也處理完，並印出勾選的結果）、寫入途中被其他程式存檔時放棄、頁面不顯示副本的內容、衝突後讀到 Big5 或空檔時保留畫面（檔案存回畫面上的內容時收起提示，上方已有通知時不重複「重新載入」）、衝突重讀期間再次點擊、重讀時檔案才存到一半、勾選換掉畫面的內容時收起非 UTF-8 的提示、開頁時讀取失敗的之後恢復可勾選、通知不互相取代、不與短暫提示重疊，且在窄視窗與短視窗都按得到、寫入後檔案立即被改回原狀、保留 CRLF 與 BOM、未授權、關閉功能、授權頁的完整路徑與復原移除、非 UTF-8 檔案（含手動測試的真實 Big5 文件）。讀寫的是真實的資料夾：以拖放取得與選擇視窗相同的 handle，寫入權限由測試的瀏覽器設定檔預先允許。資料夾選擇視窗與權限對話框需手動測試
- 複製：工具列與章節的選單、附 HTML 格式（Mermaid 圖換成淺色 PNG、語法錯誤的保留原始碼）、位置的路徑與行號、引用中的標題與章節範圍、選取文字（含從任務勾選框開始的選取）、原始文字的行號
- 網站權限：manifest 只固定注入本機檔案、安裝時沒有權限警告、授予後註冊的腳本與 manifest 相同、popup 開關反映權限、只授權目前網站與移除、授權後重新整理分頁。Chrome 的權限對話框無法自動化，測試載入一份把網站權限改成安裝時授予的副本，popup 的授權流程以假的權限狀態檢查
- Mermaid（`test/fixtures/mermaid.md`）：沒有圖表時不載入、繪製、語法錯誤、標籤注入與點擊事件、切換原始碼、全螢幕縮放與平移（自動更新後保留全螢幕）、圖片選單（深色主題下也輸出淺色的 PNG 與 SVG、PNG 尺寸與不透明背景、SVG 不含腳本、複製 PNG、不安全的 http 頁面不能複製）、主題切換重繪、自動更新不閃爍、http 頁面也繪製（含嚴格 CSP 的網站）、沒有圖時縮放不出錯、程式庫載入失敗後重試、關閉設定
- 數學公式（`test/fixtures/math.md`）：行內、獨立、` ```math `、表格內，金額與跳脫不轉換、語法錯誤、點公式複製 LaTeX（選取文字時不複製）、自動更新、http 頁面也繪製（含嚴格 CSP 的網站）、程式庫載入失敗後重試、關閉設定
- 匯出與列印：要等時寫出正在做什麼與秒數、單一檔案不含程式碼、段落展開、樣式與勾選狀態保留、公式字型內嵌，內嵌本機與網路圖片、讀不到或不是圖片的維持原網址、「HTML（含圖片）」的本機連結保留相對路徑並改成 .html、front matter 的 lang、網路上的文件不內嵌本機與內網圖片、超過大小上限與連不上的回報、圖表與公式畫完才輸出、程式碼行號、表頭不留排序提示；列印樣式展開摺疊、寬表格換行不裁切、放得下的表格不拆開單字、只印一節時的腳註、等待期間文件不更新（含已送出的讀取、寫回途中按列印）與取消、更新時關閉選單、全螢幕的圖表不蓋住內文、匯出與列印後表格的橫向捲動位置不變、頁碼只加在接管的頁面、深色主題改用淺色、圖表以淺色重繪後還原；匯出 Word 的每個 XML 都能解析，標題書籤、文字格式、清單（含鬆散清單與起始編號）、程式碼、提示框、表格、連結、圖片（含 SVG、缺圖的張數）與圖表、公式轉成 Word 原生公式（運算子、函數、對齊式；語法錯誤保留原文）、腳註轉成 Word 腳註（重複引用各一份、腳註內的連結與圖片）、HTML 表格的跨列與跨欄儲存格、front matter 的標題區與文件屬性、中日韓文字的東亞字型標記，以及設定的字型、字級與紙張
- 介面語言：三份語系檔鍵值一致且沒有用不到的鍵、指定介面語言（含匯入設定與開啟同步後立即套用）、英文介面冒煙測試
- 安裝後的引導頁（權限狀態、導覽）、popup 設定（按圖示開啟的彈出視窗大小、首頁不必捲動、搜尋後直接修改、需要重新整理的設定，目前分頁是閱讀頁時附「重新整理分頁」按鈕、不能用的值在欄位下說明且不存、清除後復原、存檔失敗時說明）、擴充功能重新載入後舊分頁的提示

### CRX 簽署測試

```bash
npm run test:crx
```

以臨時金鑰檢查 `scripts/crx.mjs`：簽出的 CRX 要與 Chromium `--pack-extension` 的結果逐位元組相同；內容、簽章或 CRX ID 被改過時驗證失敗。

### 同步腳本測試

```bash
npm run test:mirror
```

檢查 `scripts/mirror.mjs`：只寫有變或不見的檔案、不碰沒有同步紀錄的資料夾、中斷後能補齊。不需要瀏覽器。

### 換編碼腳本測試

```bash
npm run test:manual-encoding
```

檢查 `scripts/manual-encoding.mjs`：真實的 Big5 文件重新編碼後逐位元組相同、存成 Big5 再存回 UTF-8 與原檔相同、無法以 Big5 表示的內容不寫入、計數加 1 時編碼不變。不需要瀏覽器。

### 視覺回歸測試

```bash
npm run test:visual                  # 與基準圖比對
npm run test:visual -- --update      # 以目前畫面作為新的基準圖
```

比對幾個固定畫面的截圖與 `test/visual/<平台>/` 的基準圖：閱讀頁淺色、深色、窄螢幕、工具列與側邊標籤介面、檔案分頁、深色 Mermaid、三種配色（綠色、灰色的深色版、自訂）、popup 淺色、深色與版面分類、引導頁、授權頁。

- 字型隨作業系統不同，基準圖依平台分開。`win32` 在 Windows 上建立，等寬字型固定用 Consolas，不受電腦上安裝的字型影響；repo 的資料夾要叫 `markloupe`，popup 的截圖會顯示它。macOS 沒有基準圖，要先加 `--update` 建立。沒有基準圖的畫面算失敗。
- `linux` 由 GitHub Actions 的 **Visual baselines** workflow 產生，環境與 CI 相同（固定 `ubuntu-26.04`；升級作業系統時要重新產生）。下載 artifact，覆蓋 `test/visual/linux/` 再提交。
  - PR 改到畫面相關的檔案時自動執行。
  - 手動觸發要等 workflow 檔已在 main 上，這是 GitHub 對 `workflow_dispatch` 的限制。
  ```bash
  gh workflow run visual-baselines.yml --ref <分支>   # 手動觸發；開 PR 時不需要
  rm test/visual/linux/*.png   # gh run download 不覆寫已存在的檔案
  gh run download --name visual-linux --dir test/visual/linux
  ```
- 不同的像素超過 0.1% 才算失敗，以 `VISUAL_TOLERANCE` 調整。
- 差異圖輸出到 `SHOT_DIR` 下的 `ml-visual/`，不同的像素標紅。
- 介面有預期的改動時，先看差異圖，再加 `--update` 更新兩個平台的基準圖。
- CI 的 **Visual baselines** 先比對再重新產生。比對不符時顯示警告、不擋合併，差異圖在 artifact `visual-diff`。

### 版面檢查

```bash
npm run audit:layout
```

以 1920、1280、900、420 四種寬度與中英文，以搜尋框介面開啟 repo 內所有 Markdown 文件，工具列與側邊標籤介面各開兩份。檢查項目：

- 整頁橫向溢出
- 一般內容沒對齊文字欄
- 工具列換行或溢出
- 內容溢出容器

表格與程式碼可以超出文字欄，只列出供參考。改了 `content.css`、工具列或側邊欄後執行，有問題時結束碼為 1。不在 CI 中執行。

### 列印

`emulateMedia({ media: 'print' })` 重現不了部分列印問題，例如表格框線。確認列印結果時，用 `page.pdf()` 輸出 PDF；`displayHeaderFooter: true` 可模擬列印對話框的頁首頁尾。再以 `pdftoppm` 轉成圖片，或以 `pdftotext` 取出文字檢查。

### 手動測試

`test/manual/` 是發版前在 Chrome 上逐項確認的清單。涵蓋無法自動化的項目：資料夾選擇視窗、重新啟動後的權限確認、開啟 VS Code、列印對話框、字型與圖表的實際顯示。

1. 第一次先執行 `npm run manual:bigfile`，產生約 1MB 的效能測試檔，不進版控。
2. 在 `chrome://extensions` 重新載入 Markloupe，開啟 `test/manual/00-說明.md` 依序檢查。用側邊欄的「檔案」分頁切換檔案。
3. 勾選會寫回這些檔案，測完執行 `git restore test/manual`。

## 截圖與示範動畫

### 截圖

```bash
npm run screenshots
```

以 `docs/demo.md`（英文）與 `docs/demo.zh-TW.md`（繁中）產生：

- `docs/screenshots/<語系>/`：README 用的截圖
- `docs/store/<語系>/`：商店截圖、440×280 小型宣傳圖、1400×560 大型宣傳圖

請在 Windows 上執行，畫面才會用 Segoe UI 與微軟正黑體。說明文字與宣傳圖標語在 `scripts/screenshots.mjs` 的 `LANGS`。

### 示範動畫

```bash
CDP_URL=http://127.0.0.1:9222 npm run gifs
```

產生 README 的 `docs/screenshots/*.gif`，介面一律英文。腳本連到一個開著遠端除錯埠的 Chrome，以 CDP 錄製畫面，再用 `ffmpeg` 轉成 GIF。這個 Chrome 要先載入 Markloupe，並開啟「允許存取檔案網址」。錄 `tasks` 時 Chrome 會詢問資料夾的寫入權限，請按允許。

腳本會改動該 Chrome 的 Markloupe 設定，結束時還原；也會加入一個授權資料夾。請用專用的 profile，例如：

```powershell
chrome.exe --remote-debugging-port=9222 --user-data-dir="$env:TEMP\markloupe-cdp"
```

repo 在 WSL 時，加上 `DEMO_DIR=/mnt/<磁碟>/<資料夾>`，示範檔案才會放在 Chrome 讀得到的位置。

只錄一段時把名稱放在最後，例如 `npm run gifs -- tables`。

## 發版流程

1. 在 `CHANGELOG.md` 最上方新增 `## [X.Y.Z] - YYYY-MM-DD` 段落，把 *Unreleased* 的項目移進來。CHANGELOG 以英文撰寫，寫給使用者看。
2. 把 `manifest.json` 的 `version`、`version_name` 與 `package.json` 改成相同版本。
3. 在 `CHANGELOG.md` 底部加上 `[X.Y.Z]` 的比對連結，並把 `[Unreleased]` 改成從 `vX.Y.Z` 開始比對。
4. 本機檢查：`node scripts/release.mjs check vX.Y.Z`。CI 也會以 `package.json` 的版本執行這項檢查。
5. commit 後開 PR，CI 通過就合併。`main` 只能經由 PR 合併。
6. 在合併後的 `main` 打標籤並推送，觸發 Release workflow：

   ```bash
   git switch main && git pull
   git tag vX.Y.Z
   git push origin vX.Y.Z
   ```

**Release** workflow 依序執行：

1. 確認標籤、`manifest.json`、`package.json`、`CHANGELOG.md` 的版本一致，且比對連結正確。
2. 確認名稱與說明符合商店的長度上限。
3. 在 Linux 上跑測試（三個平台已在 PR 測過），打包擴充功能的檔案。
4. 為兩個 zip 產生建置來源證明。
5. 以該版 CHANGELOG 段落為說明，發布 GitHub Release，附兩個 zip：
   - `markloupe-vX.Y.Z.zip`：內含 `markloupe-vX.Y.Z/` 資料夾，供「載入未封裝項目」使用
   - `markloupe-vX.Y.Z-store.zip`：`manifest.json` 位於根目錄，簽成 CRX 後上傳 Chrome Web Store（見下方）

商店後台要填的文字與圖片見 [docs/store/listing.md](store/listing.md)。

### 簽署並上傳 Chrome Web Store

商店項目已啟用 [Verified CRX uploads](https://developer.chrome.com/docs/webstore/update)：只接受以開發者私鑰簽署的 CRX，上傳 zip 或其他金鑰簽的 CRX 都會被拒絕。帳號被盜也無法發布新版。

Release 完成後，在打標籤的那份 repo 執行（WSL 或 macOS／Linux，需要 `.node-version` 指定的 Node.js 與已登入的 `gh`）：

```bash
node scripts/crx.mjs sign vX.Y.Z --key <私鑰.pem>
```

1. 讀取本機標籤 `vX.Y.Z` 指向的 commit。
2. 下載 Release 的 `markloupe-vX.Y.Z-store.zip`，讀進記憶體並計算 SHA-256。
3. 以 `gh attestation verify` 驗證建置來源證明：來自 `refs/tags/vX.Y.Z` 與上述 commit 的 `release.yml`，且證明的對象就是這份 zip。遠端標籤被刪除重推到其他 commit 時，驗證失敗。
4. 確認 zip 中 `manifest.json` 的版本是 X.Y.Z。
5. 詢問私鑰密碼，確認私鑰與 `docs/store/markloupe-crx.pub.pem` 是同一對。
6. 把 zip 原封不動簽成 `dist/markloupe-vX.Y.Z.crx`，印出 SHA-256。

任一步驗證失敗就刪除下載的 zip，不簽署。

在開發人員資訊主頁的 **Package** → **Upload New Package** 上傳這個 CRX。腳本印出的 CRX ID 由簽署金鑰算出，與商店項目的 ID 不同。商店驗證簽章後，會以原本的金鑰重新簽署，項目 ID 不變。

`node scripts/crx.mjs verify <檔案.crx>` 可檢查任一 CRX 的簽章，以及是否以 repo 的公鑰簽署。

#### 金鑰

- 私鑰以密碼加密（AES-256），產生方式：
  ```bash
  openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -aes-256-cbc -out markloupe-crx.pem
  openssl rsa -in markloupe-crx.pem -pubout -out docs/store/markloupe-crx.pub.pem
  ```
- 私鑰不進 repo（`.gitignore` 忽略所有 `*.pem`，只放行公鑰），也不放 Google 帳號或雲端硬碟。
- 私鑰檔至少存兩份離線備份，密碼另存密碼管理器。
- 私鑰遺失或外洩時，要聯絡 Chrome Web Store 客服更換公鑰，最長一週；這段期間無法發布新版。

