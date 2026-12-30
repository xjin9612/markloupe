# Markloupe Privacy Policy

English | [繁體中文](PRIVACY.zh-TW.md)

*Last updated: 2026-12-31*

Markloupe is a browser extension that displays Markdown files. **It does not collect, sell or send your data to anyone.** It has no account, no analytics, no ads and no server of its own. Everything described below stays in your browser on your computer. The one exception is settings sync: while it's on, your browser copies your settings to your other computers (see below).

## What Markloupe stores, and where

| Data | Where it is kept | Why |
|---|---|---|
| Your settings (theme, colors, custom CSS, font size, text width, language, and the other options in the popup) | The extension's own storage (`chrome.storage.local`). With settings sync on, also `chrome.storage.sync` (see below) | So your choices apply every time you open a document |
| Reading position: the address of the last 300 Markdown files you opened and where you were in each | The extension's own storage (`chrome.storage.local`) | To return you to the same place when you reopen a file. Older entries are removed automatically, and you can clear them all in the popup → **Reading**. Files opened in an incognito window are not recorded |
| Encoding of local files that aren't UTF-8: the address of up to 300 such files and the encoding you chose for each | The extension's own storage (`chrome.storage.local`) | To show the file with the same encoding when you reopen it. Older entries are removed automatically, and clearing the reading positions in the popup → **Reading** clears these too. Files opened in an incognito window are not recorded |
| Recent and pinned documents: the address and title of the last 20 Markdown documents you opened, and of up to 20 you pinned | The extension's own storage (`chrome.storage.local`) | To list them in the sidebar's **Recent** tab of local documents and in the popup, so you can open them again. Documents opened in an incognito window are not recorded. Turn it off in the popup, or clear the list there or in the **Recent** tab; turning it off also clears the recent list |
| Folders you allowed for task check-off | The extension's own database (IndexedDB), as folder access handles from Chrome and, once known, the folder's full path | So checking a box can write back to the file without asking again. Remove them from the popup → **Files** → **Manage folders** |
| Word template you chose: its file name and its style and theme definitions (fonts, sizes, colors, spacing), not the document text | The extension's own storage (`chrome.storage.local`) | To apply the template's styles when you export a Word document. Remove it in the popup → **Word export** |
| Folder tree of each tab: the starting folder, which subfolders are open, and the names it has listed | The extension's own session storage (`chrome.storage.session`). It is removed when you close the tab or the browser | So the tree stays as it was when you open another file in the same tab |
| While Chrome asks whether to allow a website: the site you are allowing (or "all websites") and the browser's number for the tab, not the page address | The extension's own session storage (`chrome.storage.session`). It is removed when you answer, the next time you open the popup, or when you close the browser | So Markloupe can reload that tab after you allow access |
| What you cleared last, so you can undo it: the recent list, the reading positions and chosen encodings, the custom colors or the Word template | The extension's own session storage (`chrome.storage.session`). It is removed when you undo, clear the same thing again or close the browser | To restore it when you press **Undo** |
| Device ID: a random ID that says nothing about you or your computer | The extension's own storage (`chrome.storage.local`). With settings sync on, it is also saved to `chrome.storage.sync` along with your settings | To tell which computer wrote the synced settings, so an older change doesn't replace a newer setting on this computer |
| Small interface states: which popup sections are open, the sidebar of the current tab, the theme of the loading screen | The browser's storage for the popup or for local `file://` pages only (`localStorage`, `sessionStorage`). Markloupe does not read or write the storage of websites | So the interface looks the same as you left it |

**Settings sync** is on by default and can be turned off in the popup. While it's on, your settings and the device ID are also saved to `chrome.storage.sync`. Your browser then copies them to your other computers through your Google or Microsoft account. Markloupe never receives or sends this data; the browser handles the sync. Folder access, reading positions, chosen encodings, recent and pinned documents, the Word template, the custom editor URL, the sidebar width and the **Enabled** switch are never synced.

Uninstalling Markloupe deletes all of this data from your computer.

## Network access

Markloupe never sends your data anywhere. It makes network requests on its own in only two cases:

- **Live reload** of a Markdown file opened from a website reloads that same address, the way pressing Reload would. If the website redirects the address, the browser follows the redirect.
- **Export** as **HTML with images** or **Word (.docx)** downloads the images the document shows from wherever they are hosted, to embed them in the exported file. This happens only when you choose one of these options.
- **Images and links** inside a document are loaded from wherever the document points, as with any web page. Apart from the export above, Markloupe does not add requests of its own.
- **Mermaid diagrams and math** are drawn with libraries packaged inside the extension. No code or data is downloaded from elsewhere.

## Your files

- Markloupe reads a local file only when you open it in the browser. When you check a task in a folder you allowed, it also reads files in allowed folders whose name and path match, to confirm which one you have open. When you export a local document as **HTML with images** or **Word (.docx)**, it also reads the local images the document shows, to embed them. The **Files** tab lists the names of Markdown files and folders next to it, and in the folders you expand or move up to; it does not read their contents until you open one. To mark links to missing local files, Markloupe lists the names in the folders those links point to, without reading any file. You can turn this off in the popup.
- Markloupe changes a file only when you check or uncheck a task box in a folder you allowed, and then only that one line. You can turn task check-off off in the popup.
- **Export** and **Copy** only happen when you click them; the file goes where you choose to save it, and copied text goes to your clipboard.
- **Open in your editor** passes the file's path and line number to the editor installed on your computer.

## Permissions

Markloupe asks for three permissions when installed: `storage`, to keep the settings above; `scripting`, to register its scripts for websites once you allow it; and `activeTab`, which lets the popup see the address and content type of the tab you open it on, so it can offer to turn Markloupe on for that site only. The popup does not send that address. If you choose to allow access, it keeps the site and the tab's number until Chrome's question is answered (see the table above). Its content scripts run only on addresses that end in a Markdown extension (`.md`, `.markdown`, `.mkd`, `.mdx`).

Reading `.md` files on websites is optional. When you turn on **Open .md files on all sites**, Chrome asks for access to all websites, because its prompt ignores the part of the address after the site name. Markloupe still runs only on the addresses above. To allow a single site instead, open the popup on a `.md` file on that site. You can turn the option off, or remove a site, in the popup at any time.

## Changes

Changes to this policy are recorded in this file's history on GitHub. If Markloupe ever needs to handle data in a new way, this page will be updated before that version is released.

## Contact

Questions or concerns: open an issue at <https://github.com/xjin9612/markloupe/issues>.
