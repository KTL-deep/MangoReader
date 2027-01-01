# Open-source components

Mango Reader is licensed under MIT (Copyright 2027 KTL-deep). The following dependencies retain their respective licenses and copyright notices.

- PDF.js / pdfjs-dist 6.2.108, Mozilla (Apache-2.0): https://github.com/mozilla/pdf.js — CMaps, standard fonts, WASM and ICC profiles have separate notices bundled in pdf-runtime.
- fflate, ZIP decoding (MIT): https://github.com/101arrowz/fflate
- parse5, inert HTML parsing (MIT): https://github.com/inikulin/parse5
- Tauri and dialog/filesystem plugins, application runtime (MIT / Apache-2.0): https://v2.tauri.app/ and https://github.com/tauri-apps/plugins-workspace
- Inter, embedded Cyrillic and Latin fonts (SIL Open Font License 1.1): https://rsms.me/inter/
- Original Mango Notes brand outline with leaf: KTL-deep/MANGOnotes v1.13.0, assets/brand/mango-outline.svg (MIT; Copyright 2026 Folio contributors), see licenses/MANGOnotes-v1.13.0-LICENSE. https://github.com/KTL-deep/MANGOnotes/tree/v1.13.0/assets/brand
- Vite, bundler (MIT): https://vite.dev/
- Playwright, build-time testing only (Apache-2.0): https://playwright.dev/

## Corresponding source and notices

The licenses directory contains original notices and dependency inventories for Rust, JavaScript and Android Maven packages. The latter is a conservative superset of cached relevant packages, not a precise runtime SBOM. The corresponding unmodified source packages are linked in the inventories. In particular, MPL-2.0-covered Rust crates remain governed by MPL-2.0; their exact corresponding source downloads are listed in RUST-DEPENDENCIES-NOTICES.txt. The CDLA-Permissive-2.0 notice for the webpki-roots data is preserved there as well.

Development/optional dependencies in the inventories are not necessarily part of a distributed binary. No real user books were used in QA. Build output embeds this file, the application LICENSE and third-party notices under legal/; PDF runtime asset notices are also in pdf-runtime/.
