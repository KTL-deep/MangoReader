<div align="center">

<img src="mango-outline.svg" width="72" alt="Mango Reader">

# Mango Reader

**A reading space that puts the book first.**

Windows · Android · MIT

[Download](#download) · [Features](#features) · [Nextcloud sync](#nextcloud--webdav-sync) · [Русский](README.md)

</div>

![Mango Reader — two-page reading on Windows](docs/assets/screens/desktop-reading-light.png)

## Download

**Version 0.3.0 · stable release**

| Platform | Build |
|---|---|
| Android (ARM64) | [APK](https://github.com/KTL-deep/MangoReader/releases/download/v0.3.0/MangoReader-0.3.0-Android.apk) |
| Windows x64 | [Installer](https://github.com/KTL-deep/MangoReader/releases/download/v0.3.0/MangoReader-0.3.0-Windows-x64-Setup.exe) · [Portable ZIP](https://github.com/KTL-deep/MangoReader/releases/download/v0.3.0/MangoReader-0.3.0-Windows-x64-Portable.zip) |

[All releases and changes](https://github.com/KTL-deep/MangoReader/releases)

**Android:** the stable APK is ARM64 only (other ABIs are not included yet). Minimum installation version is Android 7.0; an up-to-date Android System WebView is recommended. Allow installation from your chosen source if prompted. Install an update over the previous build signed with the same key; do not uninstall the app first.

**Windows:** Windows x64 with Microsoft Edge WebView2 Runtime. Run the installer, or extract the portable archive and launch the EXE. Windows executables are not Authenticode-signed, so SmartScreen may show a warning. Use the official release and verify SHA-256 against its signed release manifest. Before updating, export important notes and check that pending sync has completed.

### Updates

Reader checks the official GitHub release roughly five seconds after launch and waits for an idle library before displaying an available update. It offers only a newer stable version with a verified release-manifest signature and SHA-256. Installation starts when you choose Update, never by force.

- **Android:** the OS shows its normal installation confirmation; grant permission to install from this source if needed. The APK must retain the same signing identity.
- **Windows Setup:** opens the regular installer, not a forced silent installation.
- **Windows Portable:** saves the verified new EXE, closes the app and opens its folder for you to launch the new version manually.
Pull down from the top of the library, or scroll upward while already at the top on desktop, to sync reading data. To start over, use the book card’s “…” menu and confirm Reset reading progress; quotes and bookmarks are kept.


## Features

- **Distraction-free reading.** A compact “…” menu alongside the bookmark replaces the reading toolbar. Contents, search, bookmarks and quotes, page settings and timer are a tap or two away. Two-page mode by default on larger screens, one page on phones in portrait orientation. Swipe the drawer handle to dismiss it. The screen stays awake during foreground reading and returns to its normal power behavior in the library or background.
- **Your reading page.** Adjust book font, font size, line spacing, margins, direct page turns/continuous scrolling control and one/two pages where available. Import TTF/OTF fonts, choose one of four paper colors and adjust brightness (window on Android, visual page dimming on Windows). Quick controls work while reading; paper color is independent of the interface theme. On tablets, reading settings, contents, bookmarks and quotes, search and timer use compact panels at the right edge. Reading settings are up to 384 dp wide; four paper themes fit in one row, with generous touch targets and swipe-to-dismiss preserved. Windows panels open at the lower right next to the menu; phones retain the bottom drawer.
- **PDF, true to the original.** Original sheet sizes, orientations, tables and illustrations; dedicated zoom controls, fit-page / fit-width, double tap, pinch, Ctrl+wheel and panning. Paged or continuous reading, thumbnails, jump to a page, native document outline. Exact search hits and quote coordinates stay anchored to the sheet; reading position transfers across devices independently of zoom. Image-only scans display without OCR.
- **Library.** Covers, progress to one decimal place, search, collections and tags, grid/list views. Sort by title, author, date added, last read or progress in either direction; your sort preference is saved locally, and unknown older timestamps remain last. Reading shows books with actual unfinished progress; Read means 100%. Deferred shows books explicitly marked as deferred. Long-press or open a card's context menu to edit its details. The book-card Collection field suggests existing names from the current library as you type; choose by touch or keyboard, reuse a name without case/space duplicates, or create a new collection.
- **Highlights and notes.** Save selected passages with a contextual quote button beside your selection and add comments; export a book's quotes to Markdown (ready for Mango Notes) or TXT. No direct Mango Notes integration.
- **Navigation.** Table of contents, in-book search with precise highlights on the selected passage (including searchable text in PDFs), bookmarks, Windows arrow keys and Android taps/swipes. Tap the page counter to switch between pages and percentage. Search highlights disappear after your next reading action or after 4.5 seconds; quotes are unaffected.
- **Reading timer and clock.** Smooth hour/minute wheels choose any duration from 1 minute to 24 hours, with 15 / 30 / 45 / 60 minute presets. Tap a number to enter it directly. Tap the countdown to pause or resume; local time appears in the same footer slot whenever the timer is inactive.

![Mango Reader library with covers and reading progress](docs/assets/screens/desktop-library-light.png)

<div align="center">
<img src="docs/assets/screens/mobile-library-dark.png" width="245" alt="Android library in dark theme">  
<img src="docs/assets/screens/mobile-reading-paper.png" width="245" alt="Reading on a phone">  
<img src="docs/assets/screens/mobile-menu-dark.png" width="245" alt="New reading menu">
</div>
<div align="center">
<img src="docs/assets/screens/mobile-settings-paper.png" width="245" alt="Reading settings">
<img src="docs/assets/screens/mobile-quote-capture-dark.png" width="245" alt="Contextual quote capture">
<img src="docs/assets/screens/mobile-quotes-dark.png" width="245" alt="Quotes and comments">
</div>
<div align="center">
<img src="docs/assets/screens/mobile-timer-dark.png" width="245" alt="Reading timer">
<img src="docs/assets/screens/mobile-reading-clock-dark.png" width="245" alt="Local clock">
<img src="docs/assets/screens/mobile-reading-timer-dark.png" width="245" alt="Active countdown">
</div>

Screenshots show the working Russian-language interface in desktop and mobile viewport sizes, using fictional demo books with original cover art and text.

<div align="center">
<img src="docs/assets/screens/tablet-settings-landscape-light.png" width="480" alt="Landscape tablet reading settings">
<img src="docs/assets/screens/tablet-settings-portrait-dark.png" width="280" alt="Portrait tablet reading settings">
</div>

<div align="center">
<img src="docs/assets/screens/mobile-collection-suggest-light.png" width="245" alt="Collection autocomplete">
</div>

<div align="center">
<img src="docs/assets/screens/pdf-desktop-settings.png" width="600" alt="PDF zoom controls on desktop">
</div>
<div align="center">
<img src="docs/assets/screens/pdf-tablet-thumbnails.png" width="480" alt="PDF thumbnails on a tablet">
<img src="docs/assets/screens/pdf-mobile-outline.png" width="220" alt="PDF outline on a phone">
</div>
<div align="center">
<img src="docs/assets/screens/mobile-sync-dark.png" width="245" alt="Compact sync settings">
<img src="docs/assets/screens/mobile-upload-dark.png" width="245" alt="Explicit file upload queue">
</div>
<div align="center">
<img src="docs/assets/screens/desktop-settings-light.png" width="480" alt="Desktop reading settings above the menu">
<img src="docs/assets/screens/pdf-tablet-highlight.png" width="480" alt="Exact PDF search highlight">
</div>

## Controls

| Action | Windows | Android |
|---|---|---|
| Turn pages | ← / →, window edge, mouse wheel in paged mode | Swipe or tap the edge |
| Show the menu | Esc / “…” near bookmark | Tap the center / “…” near bookmark |
| Return to library | Second Esc / Back to library | System Back |
| Book details | Right click / card menu | Long press / card menu |
| Toggle pages/percentage | Click page number | Tap page number |

Esc opens the reading menu; a second Esc returns to the library. Any open secondary dialog is dismissed first. Page counts in continuous scrolling are estimates; PDF uses its original sheet numbers.

## Formats

| Format | Support |
|---|---|
| DRM-free EPUB | Text, illustrations, covers, sections, basic formatting |
| FB2 / FB2.ZIP | Books, embedded images, ZIP with one FB2 |
| PDF | Original pages, zoom, search and selection when a text layer exists |
| TXT | UTF-8 and common Windows-1251 |
| HTML / HTM | Safe local text and basic formatting, no scripts |
| CBZ | Image pages in natural order |

**Limits:** PDFs up to 128 MB; other files up to 64 MB. Large archives and embedded images are bounded to protect memory. Complex EPUB styling may be simplified. PDF fonts cannot be replaced; OCR for image-only scans is not included. DRM-protected and encrypted files are not bypassed. MOBI, AZW3, DjVu, RTF and CBR are not among the supported formats.

## Nextcloud / WebDAV sync

Mango Reader works locally without cloud setup. Use your own Nextcloud/WebDAV over HTTPS to share reading state across devices.

1. Open **Nextcloud / WebDAV** in library settings.
2. Enter your WebDAV URL (e.g. `https://example.com/remote.php/dav/files/user/`), username and Nextcloud app password.
3. The address is checked automatically over HTTPS without sending your password. A stored password is masked and can be explicitly replaced; the current secret is never displayed in the password field.
4. Choose the books folder relative to that URL (e.g. `Books/Reading`) and connect. If the URL already points to a separate folder, use `.`.

**The selected folder controls the visible library.** Only supported ordinary files directly inside this folder appear once verified. Subfolders are not scanned. The **“+”** button imports books locally when disconnected, or uploads explicitly selected files into the chosen Nextcloud book folder when connected. Existing files are never overwritten: identical bytes are recognized by SHA-256, and different files with the same name get a separate name. If the server is temporarily unreachable, the pending upload is retained and can be retried or cancelled before execution. To bring in books already on the server, press Import books in sync settings. Automatic sync only transfers reading data, not book files. Renaming a file with identical bytes preserves its book identity. Each folder keeps its own reading history, even for identical copies. Select the same folder on each device to resume.

The managed `Mango Reader` directory is inside the selected book folder. An existing `MangoReader` folder moved there from 0.1.18 is reused without renaming. If both exist, `Mango Reader` takes precedence. There is no automatic migration: close older clients and move the old folder before connecting the updated Reader. Reading data is stored there without creating duplicate book files; existing legacy blob backups are retained. Books are identified by SHA-256; ETags avoid unnecessary re-downloads. Different accounts and selected folders have separate local libraries.

**Reading position** is saved locally during navigation and synced through a dedicated position channel. The app checks the position on open and sends changes during reading, on exit or when connectivity returns. Returning from another app checks the open book position or immediately refreshes library reading data. If a newer remote position arrives too late to apply safely, the reader suggests reopening the book. Offline reading remains available from saved data; abrupt OS termination cannot guarantee a completed network upload, so unacknowledged positions retry on reconnect.

Quotes, comments, bookmarks and tags sync too. Update all your devices for correct removal propagation and conflict handling. Sync is not a substitute for backups.

> [!IMPORTANT]
> **Deleting a book in a connected library may remove the original files from Nextcloud.** Reader lists the exact paths and asks for confirmation. A changed file version is not deleted blindly. Confirmed offline requests can queue until reconnect and may be cancelled before execution. An externally missing source hides the card after verification, without removing unrelated files or notes.

### Privacy

No mandatory Mango account. Sync credentials are stored in Windows Credential Manager or Android Keystore; if unavailable, access lasts for the current session only. HTTPS certificate verification is always enforced. Android 17 may request local-network permission for a LAN server. Automatic Android backup is disabled in the application manifest; device-to-device migration behavior can vary by OS and manufacturer. Use Nextcloud and manual exports for backups. Local books and notes do not constitute an end-to-end encrypted cloud archive: use a trusted server and an app password.

## Development

Tauri 2 · Rust · Vite · JavaScript · PDF.js

Requirements: Node.js 22.12+, Rust and the Tauri platform toolchain.

```bash
npm ci
npm run build
npm test
```

[MIT License](LICENSE) · [Third-party licenses](THIRD-PARTY.md)

Mango Reader is an independent project. Documentation and tests use fictional demo books, not personal files or credentials.
