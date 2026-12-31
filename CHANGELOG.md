# Changelog

All notable changes to Markloupe are documented here.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- **Choose the encoding** of a local file that isn't UTF-8, such as Big5, GB18030, Shift_JIS or EUC-KR, when the text looks garbled. A message offers it when you open the file, and it is under **Layout** → **Encoding** later. Markloupe remembers the choice for each file, and live reload now works for these files. Their tasks still can't be checked off

### Changed
- Diagrams are drawn with Mermaid 13. Arrows, spacing and the labels on lines look slightly different, and the library is about half the size

### Fixed
- A web address followed by Chinese, Japanese or Korean punctuation, such as `https://example.com。`, no longer takes the punctuation and the text after it into the link

## [2.0.2] - 2026-12-30

### Added
- **Clear** next to the title of the recent list, in the sidebar and on the first page of the popup. Pinned documents stay
- **Undo** after you clear the recent list or your reading positions, reset your custom colors, or stop using a Word template. The popup also says that turning off the recent list clears it

### Changed
- Even spacing and rounder groups in the popup, on the welcome page and on the folder page. The popup shows how to write the list of files to hide, which used to appear only when you pointed at the box
- In narrow windows and on touch screens, the buttons and lists of the interface are at least 44 pixels high to tap, and so are the buttons of the popup on touch screens. Buttons in messages stay smaller when the window is 320 pixels high or less
- The Files tab shows the number of files as a small label, and a diagram with an error has a light red background

### Fixed
- An export or a print that takes a while says what it is doing and how long it has been running
- With reduced motion turned on in the system, panels open without animation
- Click the search box while it shows a message to open it. The click used to do nothing
- A menu that opens upward grows from its button
- Using the keyboard to open a folder, or to pin or remove a document, keeps the focus in the list
- Hold **Ctrl**, **⌘** or **Shift** and click the outline to open that section in a new tab or window
- When a setting, a pin or a cleared list can't be saved, a message says so, and the option goes back to what is stored. It used to look saved
- In the popup, a value that can't be used is explained under its field until you fix it, instead of a short message with a green check mark. A number out of range changes to the nearest allowed value
- An editor URL that can't be used no longer replaces the one you had
- The popup works when synced settings from a newer version contain a value that it doesn't know
- The **Recent** tab reads the list again after it couldn't be read
- When Markloupe is turned off, the popup says **Disabled**, and its settings stay readable

## [2.0.1] - 2026-12-30

### Fixed
- When the file changes, live reload keeps more of what you set up:
  - opened or closed `<details>`, front matter and foldable callouts
  - the horizontal scroll position of code blocks and tables, and the wrapping of a single code block
  - diagrams shown as source, and which diagram is full screen and its zoom, even when you edit that diagram
  - sorting and filters of a table when another table is added above it, even when both have the same header, and when tables are swapped between sections
  - the folded section when another section with the same title is added above it, or when its title changes
  - the scroll position and keyboard focus in the outline
- When the file changes while text is selected, the copy buttons are hidden. They used to stay and copy the wrong lines
- Search results that were open when the file changed go to the right section again, and the result you chose with the arrow keys stays selected
- Updating the extension no longer replaces the interface and other settings that you chose on another computer
- The page can be scrolled again after a full-screen table or diagram is moved into a folded section or a closed `<details>`: the section opens
- **Fold this section** is unavailable for headings inside quotes and lists, which **Unfold all** could not open again
- The popup offers access to a website only for file names that Markloupe opens, so not for `.Md` or `.MarkDown`
- **Back to reading** no longer covers the text in narrow windows when focus mode is on

## [2.0.0] - 2026-12-28

### Added
- Three interfaces to choose from under **Layout**: **Search box** keeps every tool in one box at the top, **Toolbar** keeps the buttons at the top and the outline on the left, and **Side tabs** puts five tabs on the right. New installations start with **Search box**. If you update from an earlier version, you keep the toolbar, and a message tells you once about the others
- One search (`/`) finds sections, tools, files and recent documents together
- The popup has a search box: type the name of a setting and change it right in the results. The most used settings are on the first page, and the rest are in five groups
- The folder page shows the full path of each allowed folder, so you can tell folders with the same name apart. The path appears when you open the page from a document in the folder, or after the first saved task. Removing a folder can be undone

### Changed
- Large documents open much faster: the interface, the file list or outline, and the part you read last appear first, and the rest is filled in below. Scrolling in them is smoother too
- All pages have a new look: every button has a visible frame, scrollbars match the theme, and controls no longer change size or move when you use them
- The tools for headings, tables, code blocks and diagrams are visible without moving the mouse over them
- Copying, printing and exporting are together under **Output**. Text width, font size, theme and folding are under **Layout**
- The green, gray, warm and contrast palettes have new colors that are easier to read
- Colors are picked from previews in the popup. A custom color is saved when you let go of the slider
- Shorter, clearer wording in all three languages

### Fixed
- Dates and short values such as `147 ms` in tables are no longer split across two lines

## [1.14.0] - 2026-12-27

### Added
- Allow Markloupe on one website at a time: open a `.md` file on the site, click the Markloupe icon and allow that site. The page reloads in Markloupe, and the popup lists the sites you allowed so you can remove them. Allowing all websites is still an option
- **Skip to content** appears when you press Tab on a page, so keyboard users can move past the sidebar and toolbar
- **Single-key shortcuts** (popup → **Reading**) turns off keys such as `t`, `r` and `d`, for example when another extension uses them
- **Clear reading positions** (popup → **Reading**)
- Live reload says when the file or the site has not been readable for a while, so you know that the page may be out of date

### Changed
- New permission `activeTab`, without an install warning: it lets the popup see the address of the tab you open it on, to offer access to that site only
- Popup: the website options are at the top, and the pinned list shows 5 documents until you expand it
- Markloupe needs Chrome or Edge 132 or later. Older versions keep the Markloupe version they have. In Chrome 130 and 131, diagrams and formulas could not be drawn, and before Chrome 130 websites could tell that Markloupe was installed

## [1.13.0] - 2026-12-26

### Fixed
- Checking tasks in the same file from two tabs at the same moment no longer loses one of the changes. The later tab reloads the new content and asks you to check the task again
- After Chrome restarts, checking a task asks you to confirm access to the folder again. It used to say that the folder was not authorized
- Before saving a task, Markloupe confirms that the file in the allowed folder is the very file you have open. A copy in another folder is never changed, even when it has the same name, content and modification time. If Markloupe finds, just before it replaces the file, that another program has saved it, it gives up and reloads the file you have open. If that file is empty or not UTF-8 by then, the page keeps the earlier content and says so, until the file matches the page again. It never writes a second time, which could overwrite what your editor just saved
- Checking another task while the last one is still being saved is no longer ignored. The tasks are saved one after another
- When the browser does not let extensions open a file because of its name, such as a name with `?` on Linux, checking a task says so instead of asking you to authorize the folder
- When a file cannot be read while it is being opened, its tasks no longer stay locked with a message that the file is not UTF-8. Markloupe says that the file cannot be read right now, and lets you check tasks as soon as it can, at the next live reload or when you click a task
- Exporting right after opening a document waits for diagrams and formulas to finish drawing. Any that take longer than 15 seconds are exported as their source
- Word export includes SVG images, and tells you how many images could not be included instead of always reporting success
- Exported HTML keeps the line numbers of code blocks, and table headers no longer look clickable
- Sorting a table treats `-`, `—` and `N/A` as empty, so the rest of the column still sorts as numbers. Columns of durations such as `90 s`, `5 min` and `1h 30m` sort by length, dates with and without a time sort correctly together, and text sorts by the document's language
- Tables and diagrams inside quotes and lists fill the window in fullscreen, and **Alt+Shift+R** no longer leaves a page you cannot scroll when something is in fullscreen
- Documents with hundreds of tables open much faster
- The word count in the sidebar no longer includes button labels
- The `+` and `-` keys reach the largest and smallest font sizes allowed in the popup (32 and 10 px), and the raw source follows the font size
- The toolbar fits in 420 px wide windows
- In narrow windows, Tab and screen readers no longer reach the closed sidebar, and Tab stays inside the open one. Screen readers read the text of each task as the name of its checkbox
- Closing the sidebar search returns keyboard focus to the search button
- Screen readers read headings, including the descriptions of their images, without the names of the fold, link and copy buttons, announce tasks that cannot be checked as unavailable, and read out the result of actions on the folder page
- The page behind an enlarged image no longer scrolls, and the image view has a name for screen readers
- In narrow windows, table columns in Chinese, Japanese and Korean are no longer squeezed to one character per line. The table scrolls sideways instead
- On touch screens, the pin and remove buttons in the recent documents list are always shown
- A mark on a changed block goes away only after it has stayed in view for 3 seconds. Scrolling past it no longer counts as reading it, and neither does a mark behind the toolbar or in a folded section. Saving other parts of the file no longer keeps it from going away
- Removing one paragraph after another marks every removal, and **Changes: N** scrolls to the removed text even when the block below it is taller than the window
- Popup: the **Reload tab** message stays while its button has keyboard focus
- The welcome page hides the setup steps once file access is on
- When the document reloads, an open menu closes, so copying or printing a section never applies to a different one
- `[[Page.mdx]]` links to `Page.mdx` instead of `Page.mdx.md`
- Live reload is faster in documents with hundreds of folded sections
- Zooming a Mermaid diagram that has not been drawn no longer causes an error. If the diagram or formula library fails to load, the source is shown and the next update tries again
- Popup: the custom width field shows the value that was saved, the interface language changes right away after importing settings or turning on sync, and settings that apply immediately no longer ask you to reload
- Interface wording: the button and the setting that hide the sidebar now say *sidebar* instead of *outline*, live reload has the same name everywhere, and the Simplified Chinese text uses mainland terms
- Wide tables no longer lose columns when printed: the text wraps so the table fits the page. Words are split only in tables that cannot fit otherwise
- The right border of a full-width table is no longer cut thinner when printed
- Switching the theme while a Mermaid diagram is still being drawn no longer leaves a dark diagram on the light page, on paper or in the Word file
- Word shows English text, numbers and code in the fonts set in the popup. In Chinese, Japanese and Korean documents it used the Chinese, Japanese or Korean font for them
- Printing one section prints only the footnotes that section refers to, with their original numbers
- While Markloupe waits for images and diagrams before printing, live reload and task check-off pause, so you get the text as it was when you chose to print. A task you checked just before still shows its result. A message lets you cancel, even in a very short window
- Web pages that Markloupe does not render but whose address ends in `.md` no longer print with Markloupe's page numbers
- Live reload keeps you on the same paragraph when text is added or removed above it, in the reading view and in the raw source
- Reopening a document returns to the paragraph you were reading even if the window width or the font size changed, and stays there after diagrams and formulas finish drawing
- Live reload notices when a file is changed back right after you check a task, instead of leaving the task checked on the page
- Live reload no longer clears the page when a file becomes empty, and no longer stays on the earlier content without saying why when a file is saved in an encoding other than UTF-8, such as Big5. In both cases the page keeps the content it had, and once the file has been that way for about 2 seconds, a message says so and offers to reload. The message goes away when the page shows the content of the file again. A file that was not UTF-8 when you opened it gets the message when its content changes
- Live reload works on raw files on GitHub, and on other sites that show the file in a sandbox. GitHub can take about 5 minutes to serve a new version
- Live reload no longer turns a web page that is not UTF-8 into unreadable text. If the server states the encoding, the page updates as usual. Otherwise the page keeps the content it had, and says so when the content changes
- Turning settings sync off takes effect at once. A change that had just arrived from another computer could still be applied
- A file that is completely empty when you open or reload it is updated as soon as it has content. It used to stay blank until you reloaded it
- In very short windows, the brief message at the bottom no longer covers the buttons of the messages at the top
- Markloupe uses less memory when many large files are open, or when a Word export leaves out images that do not fit
- Printing while a Mermaid diagram is in fullscreen no longer covers the text with the diagram
- Opening a document in a new tab always shows the waiting background in your theme. It sometimes showed the system colors until the document appeared, more often when several documents opened at once

### Changed
- Live reload of web pages asks the site at most once every 5 seconds, and less often while the site fails. Pages on your own computer, such as `localhost`, still follow the interval you set. A site that never answers no longer stops live reload

## [1.12.0] - 2026-12-10

### Added
- Focus mode shows an **Exit focus mode** button at the top right, so you can leave it without the keyboard. In narrow windows, focus mode is in the font size menu
- Switching between the reading view and the raw source keeps your place: the line at the top of the screen stays at the top. Folded sections open when needed
- When a popup setting applies only after a reload, the message stays longer and offers **Reload tab** for the reading page you are on

### Fixed
- In local documents, Markdown links and images to local files (`[text](file:///…)`) work like the same links written in HTML. Links to files on other computers are still removed
- Fullscreen tables and Mermaid diagrams behave like dialogs: Tab stays inside, Esc closes them even after you click a cell, focus returns to the **Fullscreen** button, and single-key shortcuts such as `r` do nothing while they are open. Esc on an image opened over a fullscreen table closes only the image
- Live reload keeps the cursor in the table filter box you are typing in, so the next keys are not taken as shortcuts, and keeps a Mermaid diagram in fullscreen
- In narrow windows, Esc closes the sidebar drawer, and opening the drawer moves keyboard focus to the current section in the outline
- Menus taller than the window scroll instead of being cut off
- On touch screens, the heading, code block and table buttons are always shown, faded, instead of only on hover. The table toolbar sits above the table instead of covering the text above it

## [1.11.0] - 2026-11-21

### Added
- The sidebar's new **Recent** tab (in local documents) and the popup list the last 20 documents you opened and up to 20 you pin, so you can open them again in one click. Incognito windows are not recorded, and the list is never synced. Turn it off or clear it in the popup
- **Word template** (popup → **Word export**): choose a Word document or template, and exported Word documents use its styles for body text, headings and the rest. Styles are matched by name, so templates made with localized Word work too. Styles the template lacks keep Markloupe's settings. The template stays on this computer
- **Print / PDF** is now a menu: print everything, print everything with a table of contents at the start, or print only the section you are reading

## [1.10.0] - 2026-11-21

### Added
- **Image** on a Mermaid diagram copies it as a PNG, or downloads it as a PNG or SVG file. Images always use light colors, like Word export, and the PNG has a solid background. Copying needs an https page or a local file
- In local documents, links to files or folders that do not exist get a wavy underline and a tooltip. Markloupe checks only the names in the linked folders and never reads those files. Turn it off in the popup → **Reading**
- Line numbers for code blocks (popup → **Layout defaults**). Copying code never includes them. ```` ```js {1,3-5} ```` highlights lines, and `showLineNumbers` or `:line-numbers` after the language turns on line numbers for one block (`:no-line-numbers` turns them off)
- Obsidian syntax: `[[Note]]`, `[[Note#Heading|text]]` and `[[#Heading]]` become links to the file in the same folder, `![[pic.png]]` shows the image, and callouts accept Obsidian types, a custom title and folding (`> [!faq]- Title`). Other `![[…]]` embeds show as links. `[[1]](url)`, the citation style of pages converted from Wikipedia, stays a normal link with the text `[1]`
- Live reload highlights what changed: changed blocks get a colored bar, and a line marks removed text. **N changes** in the toolbar jumps to the next one, opening folded sections. A mark goes away a few seconds after it is on screen while you use the page, so marks wait while you work in your editor; changes you have not seen stay marked through later saves, and disappear if you undo them. Turn it off in the popup → **Live reload**
- **Copy content** puts Mermaid diagrams on the clipboard as light-colored PNG images, so they show up when you paste into Word or Google Docs instead of the diagram source. On plain http pages the copied HTML keeps the diagram as before

### Fixed
- Checking a task no longer writes to another file with the same name and content in a different authorized folder, and no longer overwrites a save your editor made a moment before
- A custom CSS larger than 8 KB is no longer replaced by an older synced copy when another computer changes a setting
- Settings changed in the popup and on reading pages at the same moment no longer overwrite each other. Quick repeated changes, such as pressing `+` several times, sync as one update instead of reaching the browser's sync limit
- When Chrome's site access for Markloupe is limited to specific sites, Markdown on those sites is rendered again
- Word export no longer produces a file Word cannot open for formulas containing `$&` or control characters, footnote links with a broken `%` code, image widths that are not a number, lists nested more than 9 levels, empty tables, or tables wider than 63 columns. A list that starts at 0 keeps its number, and the same image used twice is stored once
- `$$E=mc^2$$ is famous.` at the start of a line is inline math and no longer swallows the following paragraphs; display math does not continue across a blank line
- Some long or unusual inputs, such as a callout title followed by thousands of spaces, many unclosed `$$` lines or a huge highlighted-line range, no longer freeze the page or stop live reload
- Task checkboxes written on the line after the list marker (`-` then `[ ] task`) or after two list markers (`- - [ ] task`) can be checked off, and a lone CR line break in the front matter no longer shifts which line a checkbox writes to
- Front matter keeps a `#` inside quotes, and an empty front matter (`---` right after `---`) is hidden
- A heading such as `# ml-mermaid-1` is no longer removed when the document has a Mermaid diagram
- The sidebar search box shows one focus outline instead of two

### Security
- Mermaid `%%{init}%%` directives and diagram front matter can no longer turn on HTML labels, so diagrams still contain no HTML
- The Files tab keeps its folder tree in the extension's own storage instead of the page's `sessionStorage`, so a local HTML file opened later in the same tab cannot read the folder names
- Reading positions are not recorded in incognito windows
- Word export keeps links to local files as written in the document, without your local folder path
- Footnote previews show only footnotes of the document

## [1.9.0] - 2026-11-14

### Added
- **Soft green** and **Graphite** palettes (popup → **Colors**), for both light and dark themes. The dark Graphite is based on the colors of JetBrains Islands Dark
- **Custom** colors: pick the background, text and accent colors for the light and dark themes (popup → **Colors** → *Custom*). Markloupe works out the other colors, and warns when the text or accent color has less than 4.5:1 contrast. Open reading pages preview the colors while you adjust them; click **Done** to keep them
- **Export → Word document (.docx)**: headings, lists, tables, code, images and Mermaid diagrams become Word styles and pictures, formulas become editable Word equations, and footnotes become Word footnotes. Choose the Chinese, Latin and code fonts, the body size and the paper in the popup → **Word export**
- Choose the body font of reading pages: system sans-serif, serif, or your own font names (popup → **Appearance**)
- Click a formula to copy its LaTeX source
- Hover or focus a footnote mark to read the footnote in place
- `n` / `p` jump to the next / previous heading, skipping folded sections
- Focus mode (`f`, or the width menu) hides the toolbar and sidebar in the current tab. Press `f` again to leave
- Export your settings to a JSON file and import them on another browser (popup → **Export settings** / **Import settings…**). Invalid values are skipped
- The outline shows how many tasks each section has done, such as 3/8, and updates when you check one off
- The table **Copy** button is now a menu: copy as TSV, copy as Markdown that keeps the original formatting, or download a CSV file. All three follow the current sort and filter

### Changed
- MarkLens is now **Markloupe**, because other Markdown extensions in the Chrome Web Store already use the name MarkLens. The repository moves to `xjin9612/markloupe`; old GitHub links redirect. Settings, synced settings and authorized folders carry over when you update
- The store description now leads with what sets Markloupe apart: tables you can sort, filter and resize, and tasks you check off in the file itself
- The toolbar's **Export HTML** button is now **Export**, with the HTML and Word options in its menu
- The popup lists the settings you change most often first. Reading options such as Mermaid and math are in a new collapsible **Reading** section, **Help** and **Shortcut settings** are icons at the top, and the **Raw text** button is gone (use the toolbar button or `r`)
- Front matter made of simple `key: value` lines is shown as a key–value list instead of raw YAML

### Fixed
- Some code colors and alert titles in the GitHub, sepia and high-contrast light palettes are darker, so they reach 4.5:1 contrast
- **Copy location** for a selection that starts at a task checkbox (for example, triple-clicking a task) gave an end line of `NaN`
- On a table narrower than its toolbar, the toolbar no longer sticks out past the left edge of the text column

## [1.8.0] - 2026-11-12

### Added
- **Export HTML** is now a menu. **Single file** embeds the document's images, so the exported file works on its own when you share it. **Link to images** keeps links to the images, as before. Images on websites are embedded when the site allows it or **Also open .md files on websites** is on; images that can't be read keep their address, and MarkLens tells you how many
- In a **Single file** export, links to local files keep their relative paths and links to `.md` files point to `.html`, so documents exported into the same folder link to each other. The file doesn't reveal your local folders
- `lang` in the front matter sets the document language of the reader and the exported HTML

## [1.7.1] - 2026-11-10

### Fixed
- On macOS, Chinese, Japanese and Korean characters in code blocks were slightly wider than two columns, so text diagrams didn't line up. Alignment is now also recalculated when you change the font size
- Pressing `d`, `-` or `+` several times quickly could skip a theme or font size step, or show the wrong value for a moment
- Changing the theme and the font size in quick succession could lose one of the changes
- When an editor saved a file by emptying it first, auto-reload could briefly show a blank document and lose table sorting, filters and column widths

## [1.7.0] - 2026-11-09

### Added
- **Copy** menus in the toolbar and next to each heading, with two modes. **Copy content** copies the Markdown source and also puts formatted HTML on the clipboard, so apps that accept formatted text keep the formatting. **Copy location** copies the file path and line range, such as `D:\notes\report.md:142-168 (Causes)`, to point an AI tool at the exact lines; on websites it copies the address with `#L142-L168`
- Select text in a document to copy its Markdown source or its location
- Line numbers in **Source** view; click one to copy that line's location

### Changed
- MarkLens no longer asks for access to all websites when installed; it works on local files out of the box. To read `.md` files on websites, turn on **Also open .md files on websites** in the popup or on the welcome page. After updating, turn it on if you read Markdown on websites
- The toolbar's **Copy Markdown** button is now **Copy** and opens the copy menu

### Fixed
- Checking a task could save it to a different file with the same path inside an authorized folder, for example `D:\notes\todo.md` while you were reading `E:\backup\notes\todo.md`. MarkLens now saves only to a file whose content matches the page you're reading
- Checking a task saved it to the wrong line in files that use a lone carriage return (CR) as the line break
- Images and links in local documents that point to a share on another computer (`file://server/…` or `file:////server/…`) are removed, so they are not loaded
- Export HTML no longer fails when the document contains an address the browser can't parse
- The **Open in editor** link was cut off at a `#` or `?` in the file name
- Copying a section no longer stops at a heading inside a quote or list; copying a heading inside a quote copies only to the end of the quote, and a section keeps link definitions written at its end
- The welcome page said diagrams and math are drawn only in local files; they are drawn on websites too

## [1.6.0] - 2026-11-05

### Added
- Math and Mermaid diagrams are drawn on web pages too (for example a README opened on GitHub), not only in local files. Sites still can't detect MarkLens: the libraries are served from an address that changes every browser session
- **Colors**: sepia and high-contrast palettes besides the GitHub look, for both light and dark themes (popup → **Colors**)
- **Custom CSS** (popup → **Custom CSS**): your own styles on reading pages, applied live and kept in exported HTML
- **Settings sync**: settings follow you to your other computers through your browser account; turn it off in the popup. Folder access, reading positions, the editor URL and the sidebar width stay on each computer
- **Fullscreen** button on Mermaid diagrams: scroll to zoom around the pointer, drag to move, double-click or **Reset** to go back; **+** / **−** buttons for the keyboard; Esc to exit
- Containers used by documentation sites: `::: tip`, `::: warning`, `::: danger` and the rest look like GitHub alerts (with an optional title), `::: details Title` folds, and Docusaurus `:::note` / `:::tip[Title]` work too. Definition lists (a term followed by `: description`) are supported
- **Copy Markdown** in the toolbar copies the document's source, ready to paste into an AI chat; the copy button that appears next to a heading copies just that section, up to the next heading of the same or higher level
- Toolbar buttons switch to icons only, least-used first, when their labels don't fit the window
- Simplified Chinese interface. It follows the browser language, or pick **简体中文** in the popup → **Language**
- **Print / PDF** button in the toolbar: prints the whole document, or saves it as a PDF from the print dialog. Folded sections and filtered table rows are printed, a fullscreen table goes back into the page, images that haven't loaded yet are loaded first, a dark theme switches to light colors for paper (Mermaid diagrams are redrawn in light colors before the dialog opens), and pages carry only a page number instead of Chrome's date, title and full local file path. Ctrl+P also prints folded sections and uses light colors, but diagrams keep their dark colors there — use the button for the best result

### Changed
- Tables and code blocks now stay within the text width you set, and wide ones scroll sideways, with a shadow on the side that has more. The **Table / code width** option in the popup still lets them grow past the text column; they now line up with the text on the left and grow to the right instead of being centered
- Fullscreen tables have a full-width bar with the section title and row count on the left, the filter and buttons on the right and an Esc hint; a table narrower than the window is centered
- The extension is named **MarkLens – Markdown Reader** (Traditional Chinese: **MarkLens – Markdown 閱讀器**) so it can be found by searching for "Markdown"; the short name stays MarkLens
- Shorter English extension description, to fit the Chrome Web Store's 132-character limit
- Each GitHub release also includes `marklens-vX.Y.Z-store.zip`, with `manifest.json` at the root of the zip as the Chrome Web Store and Edge Add-ons require
- Release zips carry a build provenance attestation, so you can check that a zip was built by this repository's workflow from its tag: `gh attestation verify marklens-vX.Y.Z-store.zip --repo xjin9612/marklens`
- Box-drawing text in code blocks also uses Sarasa Mono SC (Simplified Chinese) when it is installed, not only Sarasa Mono TC

### Fixed
- After MarkLens is updated or reloaded, pages that were already open showed message names such as `tableExitFullscreen` instead of text for buttons used for the first time; the whole language file now loads when a page opens
- Files on WSL or a network share (`file://wsl.localhost/…`, `file://server/…`): the Files tab explains that folder lists, auto-reload and saving checked tasks aren't available there, instead of "Can't read this folder", and task checkboxes say why they can't be saved
- On wide windows, display math blocks were laid out across the whole page instead of the text column, and a long Mermaid error message stretched its block past the text column; both now line up with the text
- The toolbar buttons no longer jump sideways when **Top** appears: it keeps its place and only fades in after scrolling. It is also hidden when a document opens at the top, instead of showing until the first scroll
- The outline highlighted an earlier section when the last, short sections couldn't scroll to the top of the window: after jumping to a heading from the outline or a `#link`, that heading stays highlighted, and at the end of the document the last heading on screen is highlighted

### Security
- Mermaid labels are drawn as SVG text, so diagrams contain no HTML at all
- Saving a checked task accepts only a valid line number and the two checkbox states
- `SECURITY.md` explains how to report a vulnerability privately

## [1.5.0] - 2026-11-02

### Added
- **Font size** button in the toolbar: Larger, Smaller, Reset, or pick a size (12–28 px, shown with its percentage). The `+` (or `=`), `-` and `0` keys do the same. Like the theme, the size applies to every open tab

### Changed
- Font size now scales the whole document proportionally: code blocks, front matter and Mermaid diagrams grow and shrink with the text instead of staying at a fixed size. The popup accepts 10–32 px (was 12–24)

## [1.4.0] - 2026-11-01

### Added
- Keyboard support: sort a table by focusing its header and pressing Enter or Space; enlarge an image with Enter, close it with Esc (focus returns to the image); open the folder menu in the Files tab with the context-menu key or Shift+F10
- Enlarged images have a visible close button
- **Text width** and **Theme** buttons open a menu listing every option with the current one checked, instead of stepping to the next option on each click. The `w` and `d` keys still step through them and briefly show which one was picked
- Popup: the File list, Editor, Task check-off and Auto refresh sections can be collapsed (collapsed by default; remembered on this computer)

### Changed
- Toolbar, sidebar and file-tree icons are now one set of line icons instead of text symbols and emoji, so they look the same on every system. On narrow windows the toolbar shows icons only and no longer scrolls sideways
- Popup, welcome page and folder access page follow MarkLens's theme setting (Auto / Light / Dark) like the reader, and share its colors and fonts
- Mermaid diagrams use the reader's colors: nodes are cards with thin borders, multi-color charts use the alert colors, and the glow around nodes in dark mode is gone
- Table toolbar sits on the table like a tab and no longer cuts through the heading's underline
- Shorter placeholders: "Filter", "Search headings", "Search files"

### Fixed
- Accessibility: consistent keyboard focus outline; every icon button has a spoken name; controls are at least 24×24 px; the fold toggle has 3:1 contrast and outline items inside folded sections stay readable (4.5:1); the Files tab no longer claims to be a tree it can't be navigated as; notifications pause while hovered or focused; animations are off when the system asks for reduced motion
- Switching files in the same tab could keep the old page on screen for 1.5 s when the new page was ready very quickly

## [1.3.0] - 2026-10-31

### Added
- **Files tab** in the sidebar for local files: the Markdown files and subfolders next to the current document, folders first, sorted by name the way people expect (`2-…` before `10-…`). Only one folder is read up front; a subfolder is read when you open it, so large trees stay fast. Opening a file from the tree keeps the tree where it was (it expands to the new file), ↑ moves the tree up a folder, and right-click a folder → **Make this the top folder** to jump back down. Open folders and the selected tab are kept per tab. Hidden and dependency folders (`.*, node_modules, target, dist, build`) are skipped — edit the list in the popup → **File list**
- External `http(s)` links open in a new tab, so the document stays open; anchors, footnotes and same-site links are unchanged. Can be turned off in the popup
- Welcome page on first install: walks through turning on **Allow access to file URLs** (the status updates live), how to open a file, keyboard shortcuts and the main features. Reopen it any time from the popup → **Help**
- **Export HTML** (toolbar ⤓): saves what you see as one self-contained HTML file to share with people who don't have MarkLens. Styles, Mermaid diagrams and math fonts are embedded, folded sections are expanded, relative links and images become absolute, checkbox states are kept, and the file contains no JavaScript (a Content-Security-Policy blocks scripts)
- **Math** in local files with KaTeX 0.19.1: `$…$`, `$$…$$`, GitHub's `` $`…`$ `` and ` ```math ` blocks. KaTeX (~900 KB with fonts) loads only when a document contains math. Prices such as `$5 and $10`, escaped `\$` and code are left alone; a syntax error shows in red without affecting the rest. Can be turned off in the popup
- **Open in your editor** (toolbar ✎, local files): opens the file in VS Code at the section you're reading, or in any editor with its own URL scheme through a custom template (`{path}`, `{line}`). Off by default; choose it in the popup → **Editor**. Notepad and Notepad++ have no URL scheme, so browsers can't open them
- Interface in English and Traditional Chinese: toolbar, outline, tables, popup, folder access page, welcome page and shortcut names. Follows the browser language by default (other languages get English); pick a language in the popup → **Language** without changing Chrome's language (the extension's name and shortcut names on `chrome://extensions` still follow Chrome)
- Emoji shortcodes from GitHub's list (`:tada:` → 🎉). Code spans and code blocks are left alone, and text emoticons such as `:)` are not converted

### Changed
- Sidebar header is now `☰ | Outline  Files | 🔍`: the ☰ sits in the same spot whether the sidebar is open or closed, the « button is gone, and search opens from the magnifier or the `/` key (Esc closes). Search filters headings on the Outline tab and file names on the Files tab
- The toolbar's sidebar button is now just ☰ (no "Outline" text), and the sidebar, its shortcut and the `t` key are named "sidebar" instead of "outline"

### Fixed
- Read-only task checkboxes (file not UTF-8, saving turned off, or a page on the web) no longer look broken: clicking or hovering explains why the checkbox can't be saved
- Small tables that fit exactly no longer show a horizontal scrollbar (the last column's resize handle stuck out by a few pixels)
- Popup fields line up
- Switching files in the same tab no longer flashes: the previous page stays on screen until the new one is rendered (a cross-document view transition, Chrome 126+), and the Files tab shows the folder it already knows instead of "Loading…". Before, the whole page went blank for 60–400 ms and the raw Markdown could show through. In a new tab, the background while loading matches your last theme, so a dark MarkLens theme on a light system no longer flashes white. If MarkLens is turned off, or doesn't render within 1.5 s, the raw text is shown as usual
- With the same file open in two tabs, live reload no longer misses changes in one of them
- Checking off a task no longer writes to the wrong file when two authorized folders with the same name both contain the page's path (for example `C:\work\docs` and `D:\backup\docs`). MarkLens compares the files with the page; if it still can't tell which one is open (two identical copies), it refuses to write and says so instead of guessing
- Reopening a page that was turned off and then quickly turned back on no longer stays on the raw text
- File names such as `README.md` and bare domains such as `example.com` are no longer turned into links (`.md` is a country domain). Autolinks now follow GitHub: `http(s)://`, `www.` and email addresses only

### Security
- HTML in a document can no longer use MarkLens's own `ml-` class and id names, so it cannot fake a full-screen overlay, a toast or a toolbar on top of the page
- The `name` attribute is kept only on `<a>`, so elements such as `<img name="querySelector">` cannot overwrite methods on `document` (DOM clobbering)
- On web pages, per-tab layout (sidebar, width) is no longer saved in the site's own `sessionStorage`, where later pages of the same site in that tab could read it and detect MarkLens. It now lives in memory and resets on reload; local files are unchanged
- Folder listings for the Files tab are read only from local `file://` folders (no network shares or `.` / `..` segments) and return only Markdown file names and subfolder names
- New end-to-end attack suite (`test/fixtures/security.md`, partly adapted from local-markdown-viewer, MIT) with 60+ samples; every link, diagram node and summary is clicked and nothing may run

## [1.2.0] - 2026-10-31

### Added
- **Mermaid diagrams** in local files: flowcharts, sequence diagrams and the rest of Mermaid 12.2.0. The library (~5 MB) is loaded only when a document contains a mermaid block. Diagrams follow the light/dark theme, stay in place during live reload, can be toggled back to source, and show the error message next to the source when the syntax is wrong. Can be turned off in the popup. Not drawn on `http(s)://` pages, so websites cannot detect MarkLens through its library files
- Theme button in the toolbar and a `d` key on reading pages: system → light → dark, applied to every open tab
- GitHub Actions: end-to-end tests on every push to `main` and every pull request; tagging `vX.Y.Z` runs the tests, packages the extension and publishes a release with notes taken from this file

### Changed
- The browser shortcut for cycling the theme is now `Alt+Shift+D`: `Alt+Shift+T` is taken by Chrome on Windows (focus toolbar), so it never reached MarkLens. Only new installs get the new default; existing installs can set it at `chrome://extensions/shortcuts`
- New icon: a bold "M" inside focus brackets, designed to stay legible at 16 px; the SVG source is kept in `icons/icon.svg`
- Large documents: "Fold all" is 10–20× faster (1 MB: 2.3 s → 0.2 s; 3 MB: 24 s → 1.1 s). Documents with more than ~3,000 top-level blocks (roughly 400 KB) now hide folded sections with plain CSS, so Ctrl+F no longer finds text inside folded sections there — unfold first. Smaller documents keep Ctrl+F reveal
- Live reload no longer transfers the whole file every second when nothing changed (idle CPU on a 3 MB file: ~190 ms/s → ~1 ms/s)
- Outline highlighting uses a binary search instead of measuring every heading on scroll

## [1.1.0] - 2026-10-31

### Added
- **Check off tasks in local files**: click a task-list checkbox in a local `.md` file and `[ ]` / `[x]` is saved straight back to the file — no editor needed
  - Works in nested lists, ordered lists and blockquotes; checkboxes inside code blocks are never touched
  - **Undo** from the toast
  - Refuses to write if the file was changed elsewhere (e.g. just saved in your editor), then reloads the latest content
  - Keeps line endings (CRLF / LF) and BOM; only the clicked line changes
  - Authorize a folder once (e.g. `D:\Projects`). After a Chrome restart you may be asked to confirm again — choose **Allow on every visit** to skip it
  - Folder access is held by the extension itself; ordinary web pages, including local HTML files, cannot reach it
  - Manage folders or turn the feature off from the popup
- **Aligned box-drawing tables in code blocks**: text diagrams such as `┌─┬─┐` now line up when mixing CJK and ASCII, with no font installation required. MarkLens measures the actual glyph widths and scales the system CJK font for code blocks so each CJK character is exactly two columns wide. [Sarasa Gothic](https://github.com/be5invis/Sarasa-Gothic) is used automatically when installed (see README)

## [1.0.0] - 2026-10-31

First public release.

### Added
- Tables you can work with: drag to resize columns, click headers to sort (numbers, byte units, dates, CJK), filter rows, copy as TSV, fullscreen
- Sidebar outline with search, depth filter and resizable width
- Fold any section; folded content stays searchable with Ctrl+F
- Live reload for local files, keeping scroll position, folds and table state
- Per-tab layout (outline, text width) for side-by-side reading
- Light / dark / system theme, GitHub alerts, footnotes, task lists, front matter

### Security
- Allow-list HTML sanitizer, minimal permissions (`storage` only), no remote code

[Unreleased]: https://github.com/xjin9612/markloupe/compare/v2.0.2...HEAD
[2.0.2]: https://github.com/xjin9612/markloupe/compare/v2.0.1...v2.0.2
[2.0.1]: https://github.com/xjin9612/markloupe/compare/v2.0.0...v2.0.1
[2.0.0]: https://github.com/xjin9612/markloupe/compare/v1.14.0...v2.0.0
[1.14.0]: https://github.com/xjin9612/markloupe/compare/v1.13.0...v1.14.0
[1.13.0]: https://github.com/xjin9612/markloupe/compare/v1.12.0...v1.13.0
[1.12.0]: https://github.com/xjin9612/markloupe/compare/v1.11.0...v1.12.0
[1.11.0]: https://github.com/xjin9612/markloupe/compare/v1.10.0...v1.11.0
[1.10.0]: https://github.com/xjin9612/markloupe/compare/v1.9.0...v1.10.0
[1.9.0]: https://github.com/xjin9612/markloupe/compare/v1.8.0...v1.9.0
[1.8.0]: https://github.com/xjin9612/markloupe/compare/v1.7.1...v1.8.0
[1.7.1]: https://github.com/xjin9612/markloupe/compare/v1.7.0...v1.7.1
[1.7.0]: https://github.com/xjin9612/markloupe/compare/v1.6.0...v1.7.0
[1.6.0]: https://github.com/xjin9612/markloupe/compare/v1.5.0...v1.6.0
[1.5.0]: https://github.com/xjin9612/markloupe/compare/v1.4.0...v1.5.0
[1.4.0]: https://github.com/xjin9612/markloupe/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/xjin9612/markloupe/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/xjin9612/markloupe/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/xjin9612/markloupe/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/xjin9612/markloupe/releases/tag/v1.0.0
