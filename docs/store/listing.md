# 商店送審資料（Chrome Web Store／Edge Add-ons）

填寫開發者後台用的文字，依後台頁面順序排列。

---

## 1. 上傳

- 檔案：`dist/markloupe-vX.Y.Z.crx`，由 `node scripts/crx.mjs sign vX.Y.Z --key <私鑰.pem>` 把 Release 的 `-store.zip` 簽署而成（步驟見 [DEVELOPMENT.md](../DEVELOPMENT.md#簽署並上傳-chrome-web-store)）。商店項目已啟用 Verified CRX uploads，上傳 zip 會被拒絕
- 名稱與簡短說明取自 `manifest.json` 與 `_locales/`，後台不能另外修改：
  - 名稱（en）：`Markloupe – Markdown Reader`
  - 名稱（zh_TW）：`Markloupe – Markdown 閱讀器`
  - 簡短說明（en，116 字元）：Read Markdown in Chrome. Sort and filter tables, save checked tasks to the file, and view Mermaid diagrams and math.
  - 簡短說明（zh_TW）：在 Chrome 直接閱讀 Markdown。表格可以排序和篩選，任務勾選後直接存檔，也支援 Mermaid 圖表和數學公式。
  - 名稱（zh_CN）：`Markloupe – Markdown 阅读器`
  - 簡短說明（zh_CN）：在 Chrome 直接阅读 Markdown。表格可以排序和筛选，任务勾选后直接保存，也支持 Mermaid 图表和数学公式。

---

## 2. 商店資訊（Store listing）

### 類別

**Developer Tools**（[Chrome 的類別清單](https://developer.chrome.com/docs/webstore/best-practices)）

### 語言

English（預設）、中文（繁體）、中文（簡體）。每個語言各自填寫詳細說明。截圖與宣傳圖只有 en、zh-TW 兩組，簡體沿用 zh-TW。

### 詳細說明（English）

```text
Markloupe turns any Markdown file you open in the browser into a clean, readable page, and makes the tables in it something you can actually work with.

TABLES YOU CAN WORK WITH
• Drag column edges to resize; double-click to fit the content
• Click a header to sort: numbers with thousands separators, sizes (KB, MB), durations (90 s, 5 min), dates and Chinese text sort correctly
• Filter rows as you type, view any table fullscreen with a sticky header
• Copy a table and paste it straight into Excel or Google Sheets, copy it as Markdown, or download it as CSV

CHECK OFF TASKS IN YOUR FILES
• In local .md files, click a task checkbox and [ ] / [x] is saved straight back to the file, no editor needed
• Undo from the notification; Markloupe refuses to write if the file was changed elsewhere, and keeps CRLF line endings and BOM
• You authorize a folder once; only the line you clicked is changed

READ AND NAVIGATE
• Three interfaces with the same tools: a search box, a toolbar, or side tabs. Switch any time
• One search finds sections, tools, files and recent documents
• Outline with the current section highlighted
• Fold any section; fold or unfold everything at once
• Files tab: browse the Markdown files and subfolders next to the document, free
• Recent tab: reopen recent and pinned documents, also from the popup
• Links to missing local files get a wavy underline
• Live reload for local files that keeps your scroll position, folds and table state, and highlights what changed
• Open the file in VS Code at the section you're reading
• Text width, font size, line height and body font; light, dark or follow the system
• Colors: GitHub, warm, contrast, green, gray, or your own; add custom CSS if you like
• Focus mode leaves only the text

MARKDOWN SUPPORT
• CommonMark and GitHub Flavored Markdown: tables, task lists, footnotes, GitHub alerts (> [!NOTE]), emoji shortcodes, ==highlight==
• Containers from docs sites (::: tip, ::: details, Docusaurus :::note) and definition lists
• Obsidian wikilinks ([[Note]]), image embeds and foldable callouts (> [!faq]-)
• Syntax highlighting with a copy button for code blocks, optional line numbers and highlighted lines ({1,3-5})
• KaTeX math and Mermaid diagrams, in local files and on web pages; zoom a diagram fullscreen, or save it as PNG or SVG
• Box-drawing tables in code blocks stay aligned with Chinese, Japanese and Korean text
• Export to Word (.docx): headings, lists, tables and code become Word styles, and formulas become editable equations. Choose the fonts, size and paper, or use the styles of your own Word template
• Export the current view as HTML to share: one self-contained file with the images embedded, or a file that links to them. Or print it / save it as a PDF with every section expanded, with a table of contents, or just the current section
• Copy content or location: the Markdown source (with formatting for apps that accept rich text), or the file path and line range to point an AI tool at the right lines. Works on the whole document, one section or selected text
• Line numbers in source view; click one to copy that line's location

PRIVATE AND AUDITABLE
• Collects no data. No account, no analytics, no ads, no server
• No access to websites at install: local files only. Turn on .md files on websites yourself if you need them. Optional settings sync goes through your browser account, never to us
• No remote code: every library is packaged inside the extension
• Open source under the MIT license; the test suite includes 60+ attack samples that must not run any code
• Privacy policy: https://github.com/xjin9612/markloupe/blob/main/PRIVACY.md

GOOD TO KNOW
• For local files, turn on "Allow access to file URLs" on the extension's Details page. A welcome page walks you through it after installing.
• To read .md files on websites, open the Markloupe popup on the file and allow just that site, or turn on "Open .md files on all sites". For all sites, the browser asks for access to all websites, because its permission prompt ignores the part of the address after the site name. Markloupe only runs on addresses that end in .md, .markdown, .mkd or .mdx.

Source code, changelog and issues: https://github.com/xjin9612/markloupe
```

### 詳細說明（中文繁體）

```text
Markloupe 把你在瀏覽器中開啟的 Markdown 檔案變成清楚好讀的頁面，而且裡面的表格是真的能拿來用的。

表格真的能用
• 拖拉欄位邊緣調整寬度，雙擊自動配合內容
• 點表頭排序：千分位數字、容量單位（KB、MB）、時間長度（90 s、5 min）、日期與中文都能正確排序
• 邊打字邊篩選資料列，任何表格都能全螢幕檢視，表頭固定
• 一鍵複製表格，直接貼到 Excel 或 Google 試算表；也能複製成 Markdown 或下載 CSV

直接勾選檔案中的任務
• 本機 .md 檔案中點任務的勾選框，[ ]／[x] 立即存回檔案，不必開編輯器
• 提示列可以復原；檔案已在其他地方被修改時會拒絕寫入；保留 CRLF 換行與 BOM
• 只需授權資料夾一次，而且只會修改你點的那一行

閱讀與導覽
• 三種介面自己選：搜尋框、工具列、側邊標籤，功能相同，隨時能換
• 一次搜尋章節、功能、檔案與最近的文件
• 目錄標示目前章節
• 任何段落都能摺疊，也能一次全部摺疊或展開
• 檔案分頁：瀏覽同一資料夾中的 Markdown 檔案與子資料夾，完全免費
• 最近分頁：再次開啟最近開過或釘選的文件，彈出視窗也有
• 指向不存在本機檔案的連結加上波浪底線
• 本機檔案自動更新，保留捲動位置、摺疊狀態與表格設定，並標出改動
• 以 VS Code 開啟檔案並跳到目前閱讀的段落
• 可調整文字寬度、字體大小、行高與內文字型；淺色、深色或跟隨系統
• 配色可選 GitHub、米色、高對比、綠色、灰色或自訂，也能加上自訂 CSS
• 專注模式只留內文

Markdown 支援
• CommonMark 與 GitHub Flavored Markdown：表格、任務清單、腳註、GitHub 提示框（> [!NOTE]）、Emoji 短碼、==螢光標記==
• 文件網站的容器區塊（::: tip、::: details、Docusaurus 的 :::note）與定義清單
• Obsidian 的 wikilink（[[筆記]]）、圖片嵌入與可摺疊的提示框（> [!faq]-）
• 程式碼語法高亮，附複製按鈕，可顯示行號與標示指定行（{1,3-5}）
• KaTeX 數學公式與 Mermaid 圖表，本機檔案與網頁上都能繪製；圖表可全螢幕縮放，或存成 PNG、SVG
• 程式碼區塊中的框線字元表格，中日韓文字也能對齊
• 匯出 Word（.docx）：標題、清單、表格與程式碼轉成 Word 樣式，公式轉成可編輯的方程式；可選字型、字級與紙張，或套用自己的 Word 範本
• 把目前畫面匯出成 HTML 方便分享：內嵌圖片的單一檔，或保留圖片連結；也能列印／存成 PDF，摺疊的段落會全部展開，可加上目錄或只印目前這一節
• 複製內容或位置：Markdown 原文（貼到支援格式的程式時保留格式），或檔案路徑與行號，方便請 AI 讀取指定段落。可作用於整份文件、單一章節或選取的文字
• 原始文字顯示行號，點行號複製該行位置

注重隱私、可以稽核
• 不收集任何資料。沒有帳號、沒有分析追蹤、沒有廣告、沒有伺服器
• 安裝時不要求網站存取權，只處理本機檔案；需要閱讀網頁上的 .md 時再自行開啟。可選的設定同步透過瀏覽器帳號進行，不經過我們
• 沒有遠端程式碼：所有程式庫都打包在擴充功能內
• 以 MIT 授權開源；測試包含 60 多個攻擊樣本，確保它們都無法執行任何程式碼
• 隱私權政策：https://github.com/xjin9612/markloupe/blob/main/PRIVACY.zh-TW.md

使用須知
• 要開啟本機檔案，請在擴充功能的「詳細資料」頁面開啟「允許存取檔案網址」。安裝後的歡迎頁會帶你完成設定。
• 要閱讀網頁上的 .md，請在那個檔案上開啟設定面板，只授權那個網站；或開啟「允許在所有網站開啟 .md 檔」，一次授權所有網站。授權所有網站時，瀏覽器會詢問是否允許存取所有網站，因為它的權限提示忽略網址中網站名稱之後的部分。Markloupe 只在網址以 .md、.markdown、.mkd 或 .mdx 結尾時執行。

原始碼、更新紀錄與問題回報：https://github.com/xjin9612/markloupe
```

### 詳細說明（中文簡體）

Edge 要求套件中的每個語言都有詳細說明（[Edge 文件](https://learn.microsoft.com/en-us/microsoft-edge/extensions/publish/publish-extension#enter-properties-for-a-language)）。由繁中轉換後改用大陸用語；簡中版沒有另外的隱私權政策，連到繁中版。

```text
Markloupe 把你在浏览器中打开的 Markdown 文件变成清晰易读的页面，而且里面的表格是真的能拿来用的。

表格真的能用
• 拖动列边缘调整宽度，双击自动适应内容
• 点表头排序：千分位数字、容量单位（KB、MB）、时间长度（90 s、5 min）、日期与中文都能正确排序
• 边输入边筛选数据行，任何表格都能全屏查看，表头固定
• 一键复制表格，直接粘贴到 Excel 或 Google 表格；也能复制为 Markdown 或下载 CSV

直接勾选文件中的任务
• 本机 .md 文件中点任务的勾选框，[ ]／[x] 立即写回文件，不必开编辑器
• 提示栏可以撤销；文件已在其他地方被修改时会拒绝写入；保留 CRLF 换行与 BOM
• 只需授权文件夹一次，而且只会修改你点的那一行

阅读与导航
• 三种界面自己选：搜索框、工具栏、侧边标签，功能相同，随时能换
• 一次搜索章节、功能、文件与最近的文档
• 目录标出当前章节
• 任何段落都能折叠，也能一次全部折叠或展开
• “文件”标签：浏览同一文件夹中的 Markdown 文件与子文件夹，完全免费
• 最近标签：再次打开最近打开或固定的文档，弹出窗口也有
• 指向不存在本地文件的链接加上波浪下划线
• 本机文件自动更新，保留滚动位置、折叠状态与表格设置，并标出改动
• 以 VS Code 打开文件并跳到当前阅读的段落
• 可调整文本宽度、字体大小、行高与正文字体；浅色、深色或跟随系统
• 配色可选 GitHub、米色、高对比、绿色、灰色或自定义，也能加上自定义 CSS
• 专注模式只留正文

Markdown 支持
• CommonMark 与 GitHub Flavored Markdown：表格、任务清单、脚注、GitHub 提示框（> [!NOTE]）、Emoji 短码、==高亮标记==
• 文档网站的容器块（::: tip、::: details、Docusaurus 的 :::note）与定义列表
• Obsidian 的 wikilink（[[笔记]]）、图片嵌入与可折叠的提示框（> [!faq]-）
• 代码语法高亮，附复制按钮，可显示行号与标示指定行（{1,3-5}）
• KaTeX 数学公式与 Mermaid 图表，本机文件与网页上都能绘制；图表可全屏缩放，或存成 PNG、SVG
• 代码块中的框线字符表格，中日韩文字也能对齐
• 导出 Word（.docx）：标题、列表、表格与代码转成 Word 样式，公式转成可编辑的方程式；可选字体、字号与纸张，或套用自己的 Word 模板
• 把当前画面导出为 HTML 方便分享：内嵌图片的单个文件，或保留图片链接；也能打印／存成 PDF，折叠的段落会全部展开，可加上目录或只打印当前这一节
• 复制内容或位置：Markdown 原文（粘贴到支持格式的程序时保留格式），或文件路径与行号，方便请 AI 读取指定段落。可作用于整份文档、单个章节或选中的文字
• 原始文本显示行号，点击行号复制该行位置

注重隐私、可以审计
• 不收集任何数据。没有账号、没有分析追踪、没有广告、没有服务器
• 安装时不要求网站访问权限，只处理本机文件；需要阅读网页上的 .md 时再自行开启。可选的设置同步通过浏览器账号进行，不经过我们
• 没有远程代码：所有程序库都打包在扩展程序内
• 以 MIT 许可证开源；测试包含 60 多个攻击样本，确保它们都无法运行任何代码
• 隐私政策：https://github.com/xjin9612/markloupe/blob/main/PRIVACY.zh-TW.md

使用须知
• 要打开本机文件，请在扩展程序的“详情”页面打开“允许访问文件网址”。安装后的欢迎页会带你完成设置。
• 要阅读网页上的 .md，请在那个文件上打开设置面板，只授权那个网站；或开启“允许在所有网站打开 .md 文件”，一次授权所有网站。授权所有网站时，浏览器会询问是否允许访问所有网站，因为它的权限提示忽略网址中网站名称之后的部分。Markloupe 只在网址以 .md、.markdown、.mkd 或 .mdx 结尾时运行。

源代码、更新日志与问题反馈：https://github.com/xjin9612/markloupe
```

### 圖片

圖片分成兩區。「通用資產」所有語言共用；「在地化資產」只套用在目前編輯的語言，上傳後取代通用的截圖。截圖與宣傳圖都要 24 位元 PNG，不能有透明層。

| 欄位 | 區域 | 檔案 |
|---|---|---|
| 商店圖示 128×128 | 不分語言 | `icons/icon128.png` |
| 通用螢幕截圖 1280×800（最多 5 張，依序上傳） | 通用 | `docs/store/en/` 的 `1-tables.png`、`2-outline-tasks.png`、`3-files.png`、`4-dark-mermaid.png`、`7-interfaces.png` |
| 小型宣傳圖塊 440×280 | 通用 | `docs/store/en/promo-440x280.png` |
| 跑馬燈宣傳圖塊 1400×560（選填） | 通用 | `docs/store/en/marquee-1400x560.png` |
| 在地化螢幕截圖 | zh_TW、zh_CN 各上傳一次 | `docs/store/zh-TW/` 的同名 5 張 |

`5-palettes.png` 與 `6-table-fullscreen.png` 是備用：Chrome 只收 5 張，要換上時取代其中一張。

宣傳圖塊沒有在地化欄位，各語言都顯示英文版。宣傳影片留空。

### 其他欄位

- 官方網址：不填（需要在 Google Search Console 驗證網域）
- 成人內容：否
- 首頁網址：https://github.com/xjin9612/markloupe
- 支援網址：https://github.com/xjin9612/markloupe/issues

---

## 3. 隱私權（Privacy practices）

### 單一用途說明（Single purpose）

```text
Display Markdown files (.md, .markdown, .mkd, .mdx) opened in the browser as formatted, navigable pages, and let the user check off task-list items in local Markdown files.
```

### 權限理由

**storage**

```text
Saves, in chrome.storage.local: the user's reading settings (theme, font size, text width, language, editor and similar options); the reading position of recently opened Markdown files; the encoding chosen for local files that are not UTF-8; the address and title of recently opened and pinned documents, listed in the sidebar and popup; the styles of a Word template the user chose for export; and a random device ID used only by settings sync. chrome.storage.session keeps each tab's folder tree until the tab is closed, and, while Chrome asks whether to allow a website, the site and the tab ID, to reload the tab afterwards. It also holds what the user cleared last, for undo, until the browser is closed. If the user keeps settings sync on, the settings and the device ID are also saved to chrome.storage.sync, which the browser syncs through the user's own account; reading positions, chosen encodings, recent documents, the Word template and folder access are never synced. Markloupe never transmits any data itself.
```

**scripting**

```text
Registers Markloupe's own packaged content scripts for Markdown URLs on websites (paths ending in .md, .markdown, .mkd, .mdx), only after the user allows the current site or turns on "Open .md files on all sites", and grants the optional host permission. The scripts are the same files the manifest already runs on local Markdown files; no code is fetched or generated. They are unregistered when the permission is removed.
```

**activeTab**

```text
When the user opens the Markloupe popup on a Markdown file on a website, the popup reads that tab's address and content type, so it can offer to turn Markloupe on for that site only instead of all websites, and reload the tab once the user has granted access. The address is not transmitted. Only the site's match pattern and the tab ID are kept in chrome.storage.session until the user answers Chrome's prompt.
```

Chrome 後台只列出 `storage`、`scripting` 與 `activeTab` 三格。網站權限是選用權限，後台不要求說明。

**主機權限（content_scripts 的 `file:///*.md` 等網址，與 optional_host_permissions 的 `*://*/*`）**：Chrome 後台沒有這一格；Edge 或日後的審查要求說明時使用。

```text
At install, the content scripts match only local Markdown files (file:/// URLs ending in .md, .markdown, .mkd or .mdx), to render the document the user opened. They take effect only after the user turns on "Allow access to file URLs".
The website permission (*://*/*) is optional and not requested at install. The user grants it from the popup or the welcome page to render Markdown files hosted on websites. The registered scripts match only URLs whose path ends in a Markdown extension and never run on other pages. The host part is broad because Markdown files can be hosted on any site, and host permissions cannot be limited by path. When the permission is granted and the user exports a document as a single HTML file or a Word document, it is also used to download the images in that document so they can be embedded in the file.
```

### 遠端程式碼（Remote code）

Chrome 後台沒有這一題。Edge 的隱私權頁有這一題，選「**No, I am not using remote code**」；需要說明時使用下面這段。

```text
All JavaScript, including third-party libraries (markdown-it and its plugins, highlight.js, Mermaid, KaTeX), is packaged in the extension under vendor/ with pinned versions. Nothing is fetched or evaluated at runtime. vendor/mermaid/mermaid.mjs is the official dist/mermaid.min.js of mermaid 13.0.0 with one change: its wrapper function returns the library instead of assigning it to globalThis, and the file exports the result with `export default`, so it loads as a module (scripts/vendor.mjs).
```

### 資料使用（Data usage）

**收集的資料類型：全部不勾。**

理由：商店所說的「收集」是指資料離開使用者的裝置。Markloupe 除了閱讀設定與裝置代號由瀏覽器同步之外，存放的資料都只留在本機，不傳送給任何人，且在隱私權政策中逐項列出：
- 閱讀位置：最近 300 個檔案的網址與閱讀到的行號，用於回到上次閱讀處
- 選過的編碼：最多 300 個不是 UTF-8 的本機檔案的網址與編碼，用於重新開啟時正確顯示
- 最近開過與釘選的文件：網址與標題，用於在側邊欄與彈出視窗列出
- 使用者選的 Word 範本中的樣式定義，用於匯出 Word
- 隨機產生的裝置代號，開啟設定同步時隨設定寫入 `chrome.storage.sync`，用來分辨變更來自哪台電腦
- 已授權資料夾的存取權
- 各分頁資料夾樹的狀態，關閉分頁或瀏覽器時刪除

**三項合規聲明全部勾選**：
- 不出售或轉移使用者資料給第三方（核准的用途除外）
- 不將使用者資料用於與單一用途無關的目的
- 不將使用者資料用於判斷信用或放貸

### 隱私權政策網址

```text
https://github.com/xjin9612/markloupe/blob/main/PRIVACY.md
```

---

## 4. 發布（Distribution）

- 付款：無須支付費用
- 顯示設定：公開
- 發布區域：所有區域

---

## 5. 測試操作說明（Test instructions）

憑證（使用者名稱、密碼）留空。「其他操作說明」上限 500 字元，貼下面這段：

```text
No account needed.
Local files: in chrome://extensions open Markloupe Details, turn on "Allow access to file URLs", then drag any .md file into the browser. Checking a task (- [ ]) asks once for folder access, then saves to the file.
Websites (optional): in the Markloupe popup choose Files, turn on "Open .md files on all sites", allow the permission, then open https://raw.githubusercontent.com/xjin9612/markloupe/main/docs/demo.md
```

送出審查時，確認視窗的「審查通過後自動發布」保持勾選；取消勾選時，審查通過後 30 天內要手動發布。

---

## 6. Edge Add-ons（另外送審）

上傳 Release 的 `markloupe-vX.Y.Z-store.zip`（不簽署），文字與圖片沿用上面的內容。欄位規定見 [Edge 發布文件](https://learn.microsoft.com/en-us/microsoft-edge/extensions/publish/publish-extension)，差異如下：
- 隱私權政策網址：必填，用同一個
- 詳細說明：每個語言必填，250～10,000 字元。英文約 4,200 字元、繁中與簡中約 1,800 字元，都符合
- 擴充功能標誌（Extension logo）：每個語言必填，1:1，最小 128×128。用 `icons/icon128.png`，上傳後按 Duplicate 套用到所有語言
- 螢幕截圖：最多 6 張，1280×800 可用；上傳 Chrome 的 5 張加上 `6-table-fullscreen.png`
- 搜尋關鍵字（Search terms，選填，最多 7 個、每個 30 字元、合計 21 個字）：markdown, md, reader, viewer, table, mermaid, preview
- 類別：Developer tools（[Edge Add-ons 的類別頁面](https://microsoftedge.microsoft.com/addons/category/Developer-Tools)）
- 認證備註（Notes for certification，選填）：

```text
No account is needed. To test with local files: open edge://extensions, open Markloupe's Details and turn on "Allow access to file URLs", then drag any .md file into the browser. To test on websites: open the Markloupe popup, choose Files, turn on "Open .md files on all sites" and allow the permission, then open https://raw.githubusercontent.com/xjin9612/markloupe/main/docs/demo.md. Checking a task in a local file asks once for access to the folder that contains it.
```
