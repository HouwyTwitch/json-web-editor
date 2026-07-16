# JSON Editor

A fast, **static, ad-free** JSON & CSV editor for the browser — the same
editor engine as jsoneditoronline.org (the vanilla build of
[`svelte-jsoneditor`](https://github.com/josdejong/svelte-jsoneditor)),
but self-contained, full-screen, and with **no ads and no tracking**.

![tree · text · table](https://img.shields.io/badge/views-tree%20%C2%B7%20text%20%C2%B7%20table-3a7afe)

## Features

- **Two documents side by side** with a draggable splitter (double-click to
  reset, arrows to copy one side into the other). Toggle to a single panel any
  time.
- **Tree, text, and table views**, search, sort, transform (filter/sort/pick),
  undo/redo, and JSON-repair for broken JSON — all built into the editor.
- **Open / save** JSON files from disk, plus **CSV import and export**.
- **Drag & drop** a `.json` or `.csv` file straight onto either panel.
- **Copy** as formatted, compacted, or escaped (ready to paste inside a string).
- **Format** and **compact** with one click.
- **Autosaves to your browser's local storage** — reopen the page and your two
  documents, names, view mode, theme, and split position are still there.
- **Light / dark / auto theme.**
- **Fully offline & self-contained** — the editor library is vendored under
  `vendor/`, so nothing is fetched from a CDN and no data ever leaves your
  browser.

## Run it

It's a static site — no build step and no server code.

```bash
# any static file server works, e.g.:
npx serve .
# or
python3 -m http.server 8000
```

Then open the printed URL. Opening `index.html` directly via `file://` also
works in most browsers because there are no external requests.

## Deploy

Push to any static host (GitHub Pages, Netlify, Vercel, S3, …). For **GitHub
Pages**: enable Pages for this repo and point it at the branch root — the site
is served as-is.

## Developer console

The editor instances and a few helpers are exposed on `window` for tinkering:

| Name                 | What it is                                   |
| -------------------- | -------------------------------------------- |
| `JSONEditor`         | The editor class                             |
| `createAjvValidator` | JSON-Schema validator factory (AJV)          |

## Project layout

```
index.html   markup + inline SVG icons
styles.css   layout, theming, dropdowns, splitter
app.js       editor wiring, toolbar actions, CSV, drag & drop, persistence
vendor/      vendored vanilla-jsoneditor (standalone build + dark theme)
sample.json  a small example document
```

## Credits

Built on [`svelte-jsoneditor`](https://github.com/josdejong/svelte-jsoneditor)
by Jos de Jong (ISC licensed).
