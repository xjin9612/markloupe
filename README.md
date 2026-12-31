<p align="center">
  <img src="icons/icon.svg" width="96" height="96" alt="Markloupe">
</p>

<h1 align="center">Markloupe</h1>

<p align="center"><strong>A Markdown reader for Chrome and Edge, with tables you can actually use.</strong></p>

<p align="center">
  <a href="https://github.com/xjin9612/markloupe/releases/latest"><img src="https://img.shields.io/github/v/release/xjin9612/markloupe" alt="Latest release"></a>
  <a href="https://github.com/xjin9612/markloupe/actions/workflows/ci.yml"><img src="https://github.com/xjin9612/markloupe/actions/workflows/ci.yml/badge.svg" alt="Tests"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license"></a>
  <a href="PRIVACY.md"><img src="https://img.shields.io/badge/data%20collected-none-brightgreen" alt="No data collected"></a>
</p>

<p align="center">English | <a href="README.zh-TW.md">繁體中文</a></p>

Open any `.md` file, on your computer or on the web. Read it with an outline and foldable sections. Sort and filter its tables, and check off tasks right in the file. Open source, no account, no data collected.

![Sorting, filtering and resizing a table](docs/screenshots/tables.gif)

## Install

Markloupe works in Chrome and Edge 132 or later on Windows, macOS and Linux.

<a href="https://chromewebstore.google.com/detail/cahlhjjfdphafmpeeocdchlhblcidcnj"><img src="https://img.shields.io/badge/Chrome_Web_Store-Add_to_Chrome-4285F4?logo=googlechrome&logoColor=white" alt="Available in the Chrome Web Store" height="28"></a>

1. Open [Markloupe in the Chrome Web Store](https://chromewebstore.google.com/detail/cahlhjjfdphafmpeeocdchlhblcidcnj) and click **Add to Chrome**. In Edge, click **Get extension**, then **Allow extensions from other stores** if Edge asks.
2. A welcome page opens. For files on your computer, follow it to turn on **Allow access to file URLs**.
3. To read `.md` files on websites, open one and click the Markloupe icon to allow just that site, or turn on **Open .md files on all sites** for all sites.

Then drag any `.md` file into the browser, or open a `.md` link on the web. The store updates Markloupe automatically. See the [changelog](CHANGELOG.md) for what's new.

<details>
<summary>Install from a release zip instead</summary>

1. Download `markloupe-vX.Y.Z.zip` from the [latest release](https://github.com/xjin9612/markloupe/releases/latest) and unzip it.
2. Open `chrome://extensions` (Edge: `edge://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and select the unzipped `markloupe-vX.Y.Z` folder.
4. A welcome page opens. For files on your computer, follow it to turn on **Allow access to file URLs**.
5. To read `.md` files on websites, open one and click the Markloupe icon to allow just that site, or turn on **Open .md files on all sites** for all sites.

To upgrade, replace the folder with the new release. Then click the reload icon on the extensions page.

</details>

## Highlights

### Choose your interface

Three interfaces offer the same tools. Switch at any time under **Layout**; your place in the document is kept.

- **Search box**: a slim box at the top shows the section you're reading. Click it, or press `/`, to find sections, files, recent documents and tools. In a wide window you can pin it to the side.
- **Toolbar**: buttons at the top, outline on the left.
- **Side tabs**: outline, files, recent documents, layout and output as five tabs on the right.

![The same document in the three interfaces](docs/screenshots/en/7-interfaces.png)

### Tables you can work with

- Drag column edges to resize.
- Click a header to sort. Numbers, sizes such as `4.2KB`, durations such as `90 s` and `5 min`, dates and Chinese text sort correctly.
- Filter rows as you type, or view a table fullscreen.
- Copy a table and paste it into Excel or Google Sheets.

### Check off tasks in your files

Click a task checkbox in a local `.md` file. Markloupe saves `[ ]` / `[x]` straight back to the file, and changes only that line. Undo from the notification. If Markloupe finds that the file changed elsewhere before it writes, it does not write. A save from your editor at the very moment Markloupe writes is lost, and a browser cannot prevent this, so avoid checking a task while your editor is saving.

![Checking two tasks; the editor on the right shows the file change](docs/screenshots/tasks.gif)

### Live reload

Save the file in your editor and the page updates. Your scroll position, folded sections and table state stay as they were. If the file or the site can't be read for a while, a message says that the page may be out of date. If you turn on live reload for web pages too, Markloupe asks the site at most once every 5 seconds. Pages on your own computer, such as `localhost`, follow the interval you set.

Changed blocks get a colored bar, and a line marks where text was removed. Click **Changes: N** to jump to the next one. A mark goes away after it has stayed in view for 3 seconds while you are on the page, so saving from your editor keeps the marks until you come back. Turn this off in the popup → **Reading** → **Live reload**.

When you open a local file that isn't UTF-8, such as Big5, a message shows the encoding that the browser guessed. If the text looks garbled, click **Choose encoding**, or change it later under **Layout** → **Encoding**. Markloupe remembers your choice for that file, and live reload keeps working.

If an open file becomes empty, or is saved in an encoding you haven't chosen yet, the page keeps the content it had and says so after about 3 seconds, or about 10 seconds on a website. On web pages, live reload follows the encoding that the server states; you can't choose one yourself.

![Typing in an editor; the reading page updates after each save](docs/screenshots/liveReload.gif)

### Outline, folding and folders

The sidebar outline highlights the section you're reading. Fold any section, or all of them at once. The **Files** tab lists the Markdown files and subfolders next to the document. The **Recent** tab (in local documents) and the popup list the documents you opened recently and the ones you pinned, so you can open them again.

![Jumping through the outline, folding all sections and opening the Files tab](docs/screenshots/sidebar.gif)

### Diagrams, math and a dark theme

[KaTeX](https://katex.org/) math and [Mermaid](https://mermaid.js.org/) diagrams are drawn in local files and on web pages. Choose light, dark, or follow your system. Text diagrams in code blocks line up, even with Chinese, Japanese and Korean text.

![Dark theme with a Mermaid flowchart, a formula and a box-drawing table](docs/screenshots/en/4-dark-mermaid.png)

### Colors

Six palettes work with both the light and dark themes: GitHub, warm, contrast, green, gray and custom. With *Custom*, you pick the background, text and accent colors, and Markloupe works out the rest.

![The same document in the six palettes](docs/screenshots/en/5-palettes.png)

### Print, PDF, HTML and Word export

Everything is under **Output**. **Print all** prints the whole document in light colors, with every section expanded. The margins show only a page number. You can also put a table of contents at the start, or print only the section you are reading. The exports save the document as an HTML file or a Word document, with every section expanded and every table row shown. **HTML with images** embeds the images, so the file works on its own when you share it. **HTML, image links** keeps the file small.

In an **HTML with images** export, links to local files keep their relative paths, and links to `.md` files point to `.html`. Export the linked documents into the same folder, and the links work between the exported files. Heading anchors match only between files that Markloupe exported. **HTML, image links** turns local links into absolute `file://` addresses, which work only on your computer.

**Word (.docx)** turns headings, lists, tables, code, images and diagrams into Word's own styles, and formulas into Word equations you can edit, so you can change the font of the whole document in one place. Choose the fonts, size and paper in the popup → **Word export**. With *By document language*, Chinese text uses Microsoft JhengHei (Traditional) or Microsoft YaHei (Simplified), Japanese uses Yu Gothic and Korean uses Malgun Gothic. Footnotes become Word footnotes, and the front matter `title`, `author` and `date` go at the top; `title` and `author` also go into the document properties. Fonts aren't embedded; if the reader's computer lacks one, Word substitutes a similar font. To match your organization's look, choose a Word document or template (.docx or .dotx) in the popup → **Word export** → **Word template**: Markloupe uses its styles for body text, headings and the rest, matching styles by name, so templates from localized Word work too. A style named `Code`, `Code Char`, `Table Text` or `Markloupe Table` in the template replaces Markloupe's own.

Add `lang` to the front matter (for example `lang: zh-TW`) to set the document language for the reader and the exported file.

## All features

**Reading**
- Three interfaces with the same tools; one search (`/`) for sections, tools, files and recent documents
- Sidebar outline that highlights the section you're reading, with word count, reading time and how many tasks each section has done (3/8)
- Fold any section, or fold and unfold everything at once; Ctrl+F still finds text in folded sections
- Live reload for local files that keeps your scroll position, folds and table state, and highlights what changed
- Remembers where you stopped reading each file
- Relative `.md` links open in the reader; external links open in a new tab (can be turned off)
- In local documents, links to files or folders that do not exist get a wavy underline (can be turned off). Markloupe checks only the file names in the linked folders
- Raw source view, one key away, opening at the line you were reading; click a line number to copy that line's location

**Tables**
- Drag to resize columns (double-click the handle to fit), click headers to sort (a third click restores the original order)
- Filter rows (tables with 5+ rows), wrap toggle, fullscreen with a sticky header
- Tables wider than the text column scroll sideways, with a shadow on the side that has more
- Copy as tab-separated text that pastes into a spreadsheet, or as Markdown that keeps the original formatting; download as CSV. All three follow the current sort and filter

**Markdown**
- CommonMark and GitHub Flavored Markdown: tables, task lists, footnotes (hover a footnote mark to read it in place), autolinks
- GitHub alerts (`> [!NOTE]`), `==highlight==`, emoji shortcodes (`:tada:`), collapsible front matter, shown as a key–value list when it has only simple `key: value` lines (its `lang` sets the document language)
- Docs-site containers (`::: tip`, `::: warning`, `::: details`, Docusaurus `:::note`) and definition lists
- Obsidian wikilinks (`[[Note]]`, `[[Note#Heading|text]]`), image embeds (`![[pic.png]]`) and callouts with custom titles that can fold (`> [!faq]- Title`). A wikilink points to the file in the same folder as the document; Markloupe does not search other folders for it. Other `![[…]]` embeds show as links
- Syntax highlighting with a language label, copy button and wrap toggle. Line numbers can be turned on in the popup → **Layout**. ```` ```js {1,3-5} ```` highlights lines, and `showLineNumbers` or `:line-numbers` after the language shows line numbers for that block
- KaTeX math (`$…$`, `$$…$$`, `` $`…`$ ``, ` ```math `), on web pages too; click a formula to copy its LaTeX
- Mermaid diagrams; they follow the theme and can be switched back to source. **Save as image** copies a diagram as PNG or downloads it as PNG or SVG, always in light colors
- View a diagram fullscreen: scroll to zoom, drag to move, double-click to reset
- Images load as you scroll; click to zoom

**Local files**
- **Files** tab with folders first and natural sort (`2-…` before `10-…`); go up a folder with ↑, or right-click a folder → *Make this the top folder*
- Check off tasks and save them to the file, in nested lists, ordered lists and blockquotes; keeps CRLF line endings and BOM
- Optional **Edit** button: open the file in VS Code at the section you're reading. Other editors with a URL scheme work too

**Appearance**
- Light, dark, or follow the system; GitHub, warm, contrast, green or gray colors, or your own
- Add your own CSS to reading pages
- Sync settings to your other computers through your browser account (can be turned off), or export and import them as a JSON file
- Text width (full, 1600, 1200, 960 or custom); tables and code can optionally grow to the right of the text column
- Font size scales the whole document, including code, tables, math and diagrams; adjustable line height; sans-serif, serif or your own body font
- Interface in English, Traditional Chinese and Simplified Chinese

**Sharing**
- Print or save as PDF, with sections expanded and only page numbers in the margins; optionally with a table of contents, or only the current section
- Export as a Word document with your choice of fonts, size and paper; images and diagrams are embedded, and formulas become editable Word equations
- Export as HTML with styles, diagrams and math fonts embedded and no scripts. **HTML with images** also embeds the images. An image on a website is embedded only if that site allows it, or if you gave Markloupe access to it (see **Open .md files on all sites**). Images that can't be read keep their address, and Markloupe tells you how many
- **Copy whole text** copies the Markdown source with HTML formatting attached, so apps that accept formatted text keep the formatting. **Copy file location** copies the path and line range, such as `D:\notes\report.md:142-168 (Causes)` on Windows or `/Users/you/notes/report.md:142-168 (Causes)` on macOS, so you can point an AI tool at the exact lines
- The **⋯** button next to a heading copies or prints just that section
- Select text to copy its Markdown source or its location

## Keyboard shortcuts

On a reading page (ignored while typing in a text box):

| Key | Action |
|---|---|
| `t` | Show / hide the sidebar (current tab) |
| `/` | Search sections, files, recent documents and tools |
| `[` / `]` | Fold all / unfold all |
| `n` / `p` | Next / previous heading |
| `f` | Focus mode: hide the interface (current tab). Press `f` again or the button at the top right to leave |
| `w` | Cycle text width (current tab) |
| `d` | Cycle theme: auto → light → dark (all tabs) |
| `+` (or `=`) / `-` / `0` | Larger / smaller / reset font size (all tabs) |
| `r` | Raw source / back to reading (current tab) |

To turn these keys off, for example because another extension uses them, turn off **Use single-key shortcuts** in the popup → **Reading**. `Esc` and the shortcuts below keep working.

Press `Tab` once on a freshly opened page to reach **Skip to content**, which moves keyboard focus past the interface.

Browser-wide, changeable at `chrome://extensions/shortcuts`:

| Key | Action |
|---|---|
| `Alt+Shift+B` | Show / hide the sidebar (current tab) |
| `Alt+Shift+C` | Cycle text width (current tab) |
| `Alt+Shift+R` | Raw source / back to reading (current tab) |
| `Alt+Shift+D` | Cycle theme (all tabs) |

## Settings

Click the Markloupe icon in the browser toolbar. The search box there finds any setting.

- **Interface, theme, colors, custom CSS, font size, line height and body font** apply to every open tab right away.
- **Sidebar and text width** that you change on the reading page apply to the current tab only, so you can compare documents side by side. For local files they're kept when you reload or open another file in the same tab; on websites they reset when you reload. The popup's **Layout** page sets the text width and whether the sidebar is hidden in new tabs.
- **Sidebar width**: dragging changes the current tab and becomes the default for new tabs; other open tabs stay as they are.
- **The on/off switch, settings sync, recent documents and the Word export settings** take effect right away.
- **Everything else** is the default for new tabs; open tabs pick it up after a reload.

## Privacy and security

Markloupe collects no data and sends none of it anywhere; its only network requests reload a document you opened from a website and, when you export, download the images in the document to embed them. At install it asks only for `storage` (your settings), `scripting` (to register its scripts for websites) and `activeTab` (so the popup can tell which site you are on); access to websites is up to you. It runs no remote code: every library is packaged inside the extension. HTML inside documents is filtered, and a test suite of 60+ attack samples checks that none of them can run code. Details: [privacy policy](PRIVACY.md), [security design](docs/DEVELOPMENT.md#安全設計) (in Traditional Chinese). Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).

## FAQ

**A `.md` file on a website shows as plain text.**<br>
Markloupe doesn't ask for access to websites when installed. Click the Markloupe icon on that page and allow the site. The page reloads in Markloupe. To allow every site at once, turn on **Open .md files on all sites**.

**When I turn on the website option, Chrome says Markloupe can "read and change your data on all websites". Why?**<br>
Markloupe only runs on addresses that end in `.md`, `.markdown`, `.mkd` or `.mdx`. Chrome's permission prompt ignores the part of the address after the site name, so it shows all websites. To allow only the sites you choose, leave that option off and allow each site from the popup while you are on one of its `.md` files. The popup → **Files** lists the sites you allowed, so you can remove them. Local files are not affected.

**A local `.md` file shows as plain text.**<br>
Turn on **Allow access to file URLs** on the extension's **Details** page, then reload the file. The welcome page (Markloupe icon → **Guide**) walks you through it.

**Checking a box asks for folder access.**<br>
The first time, pick a top-level folder such as `D:\Projects` or `~/Projects`. Every `.md` under it becomes writable. After a restart, Chrome asks again unless you chose **Allow on every visit**. Manage folders from the Markloupe icon → **Files** → **Manage folders**. In files that aren't UTF-8 (such as Big5), checkboxes are read-only.

**Files on WSL or a network share: the Files tab says it isn't supported.**<br>
Chrome doesn't let extensions read files whose address has a host name, such as `file://wsl.localhost/…` or `file://server/share/…`. The document displays normally, but the Files tab, live reload and saving checked tasks don't work there. To use them, keep the file on a local drive, for example under `D:\` or in your home folder.

**Text diagrams in code blocks don't line up perfectly.**<br>
Markloupe scales the system font so Chinese, Japanese and Korean characters are exactly two columns wide. That makes them look slightly larger. For the best result, install [Sarasa Gothic](https://github.com/be5invis/Sarasa-Gothic):

1. From its releases, download **Single Family TTF Package → Mono**.
2. Install `SarasaMonoTC-Regular`, `-Bold` and `-Italic`.
3. Open `chrome://restart` to restart Chrome. Markloupe uses the font automatically.

**Search with Ctrl+F doesn't find text in folded sections of a very large file.**<br>
In documents with more than 3,000 top-level blocks (around 400 KB), Markloupe hides folded sections in a faster way. Ctrl+F can't see them. Unfold them first (`]`).

**I want my own colors.**<br>
In the popup, choose the *Custom* colors and pick the background, text and accent colors for the light and dark themes. You can type color codes such as `#1e1e2e`. Markloupe works out the other colors. When the text color has 4.5:1 contrast with the background, secondary text, code colors and alert titles get at least 4.5:1 too. The popup warns when the text or accent color falls below 4.5:1.

For finer control, keep the *GitHub* colors and override the color variables in the popup → **More** → **Custom CSS**. This example changes the dark theme only:

```css
html.markloupe[data-ml-theme="dark"] { --bg: #1e1e2e; --fg: #cdd6f4; --link: #89b4fa; }
```

Use `light` instead of `dark` for the light theme. [`src/shared/tokens.css`](src/shared/tokens.css) lists every variable, such as `--code-bg` for code blocks and `--hl-keyword` for code colors.

## Contributing

Bug reports and ideas are welcome in [issues](https://github.com/xjin9612/markloupe/issues). Development docs (in Traditional Chinese): [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## License

MIT. Third-party licenses are in `vendor/licenses/`. Mermaid's bundle also includes code from other projects, such as d3-sankey; their licenses are at the top of `vendor/mermaid/mermaid.mjs`.
