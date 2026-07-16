import {
  JSONEditor,
  createAjvValidator,
} from "./vendor/vanilla-jsoneditor/standalone.js";

/* ------------------------------------------------------------------ *
 * Small utilities
 * ------------------------------------------------------------------ */

const STORE = "json-web-editor";
const $ = (sel, root = document) => root.querySelector(sel);

const store = {
  get: (key, fallback = null) => {
    try {
      const raw = localStorage.getItem(`${STORE}:${key}`);
      return raw === null ? fallback : raw;
    } catch {
      return fallback;
    }
  },
  set: (key, value) => {
    try {
      localStorage.setItem(`${STORE}:${key}`, value);
    } catch {
      /* storage full or blocked – ignore, in-memory editing still works */
    }
  },
};

let toastTimer;
function toast(message, kind = "") {
  const el = $("#toast");
  el.textContent = message;
  el.className = `toast show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.className = "toast"), 2600);
}

function download(filename, text, type = "application/json") {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copyToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast("Copied to clipboard", "ok");
  } catch {
    // Fallback for insecure contexts / older browsers
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
      toast("Copied to clipboard", "ok");
    } catch {
      toast("Could not copy to clipboard", "error");
    }
    ta.remove();
  }
}

/* ------------------------------------------------------------------ *
 * CSV <-> JSON
 * ------------------------------------------------------------------ */

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += c;
      }
    } else if (c === '"') {
      quoted = true;
    } else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (c !== "\r") {
      field += c;
    }
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0] === ""));
}

function coerce(value) {
  if (value === "") return "";
  if (value === "true") return true;
  if (value === "false") return false;
  if (value === "null") return null;
  // Only treat as a number when it round-trips exactly (keeps "007", "+1 555" as text)
  const n = Number(value);
  if (!Number.isNaN(n) && String(n) === value.trim()) return n;
  return value;
}

function csvToJson(text) {
  const rows = parseCsv(text);
  if (!rows.length) return [];
  const headers = rows[0];
  return rows.slice(1).map((r) => {
    const obj = {};
    headers.forEach((h, i) => {
      obj[h] = coerce(r[i] ?? "");
    });
    return obj;
  });
}

function jsonToCsv(json) {
  if (!Array.isArray(json)) {
    throw new Error("CSV export needs a JSON array of objects at the top level");
  }
  const keys = [];
  for (const item of json) {
    if (item && typeof item === "object" && !Array.isArray(item)) {
      for (const k of Object.keys(item)) if (!keys.includes(k)) keys.push(k);
    }
  }
  if (!keys.length) throw new Error("No object fields found to export");

  const cell = (v) => {
    let s;
    if (v === null || v === undefined) s = "";
    else if (typeof v === "object") s = JSON.stringify(v);
    else s = String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };

  const lines = [keys.map(cell).join(",")];
  for (const item of json) {
    lines.push(keys.map((k) => cell(item?.[k])).join(","));
  }
  return lines.join("\r\n");
}

/* ------------------------------------------------------------------ *
 * Panel: wraps one JSONEditor + its toolbar
 * ------------------------------------------------------------------ */

class Panel {
  constructor(side) {
    this.side = side;
    this.root = $(`#panel-${side}`);
    this.host = $(".editor-host", this.root);
    this.statusEl = $(".doc-status", this.root);
    this.nameTextEl = $(".doc-name-text", this.root);
    this.saveTimer = null;

    this.name = store.get(`${side}:name`, side === "left" ? "document-1" : "document-2");
    this.nameTextEl.textContent = this.name;

    const savedText = store.get(`${side}:content`, "");
    const content = savedText ? { text: savedText } : { text: "" };
    const mode = store.get(`${side}:mode`, "tree");

    this.editor = new JSONEditor({
      target: $(".editor", this.root),
      props: {
        content,
        mode,
        mainMenuBar: true,
        navigationBar: true,
        onChange: () => this.markDirty(),
        onChangeMode: (m) => store.set(`${side}:mode`, m),
      },
    });

    this.buildToolbar();
    this.wireName();
    this.wireDrop();
  }

  /* ----- state ----- */

  markDirty() {
    this.statusEl.hidden = false;
    this.statusEl.textContent = "unsaved…";
    this.statusEl.classList.add("dirty");
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.persist(), 500);
  }

  persist() {
    try {
      store.set(`${this.side}:content`, this.text());
      this.statusEl.textContent = "saved locally";
      this.statusEl.classList.remove("dirty");
    } catch (err) {
      this.statusEl.textContent = "not saved";
    }
  }

  /** Current document as a string, regardless of tree/text mode. */
  text() {
    const c = this.editor.get();
    if (c.text !== undefined) return c.text;
    return JSON.stringify(c.json, null, 2);
  }

  /** Current document parsed to a JS value (throws on invalid JSON). */
  parsed() {
    const c = this.editor.get();
    if (c.json !== undefined) return c.json;
    if (c.text.trim() === "") return null;
    return JSON.parse(c.text);
  }

  setJson(value) {
    this.editor.set({ json: value });
    this.persist();
  }

  setText(text) {
    this.editor.set({ text });
    this.persist();
  }

  setName(name) {
    this.name = name || "untitled";
    this.nameTextEl.textContent = this.name;
    store.set(`${this.side}:name`, this.name);
  }

  /* ----- toolbar ----- */

  buildToolbar() {
    const bar = $(".toolbar", this.root);
    bar.innerHTML = "";

    bar.append(
      this.button("#i-file", "New", "New empty document", () => {
        this.setText("");
        toast("New document");
      }),
      this.button("#i-open", "Open", "Open a JSON or CSV file from disk", () =>
        this.openFile()
      ),
      this.dropdown("#i-save", "Save", [
        { label: "Save to disk (.json)", icon: "#i-save", run: () => this.saveJson() },
        { label: "Export to CSV", icon: "#i-table", run: () => this.saveCsv() },
      ]),
      this.button("#i-code", "Format", "Pretty-print with indentation", () =>
        this.format()
      ),
      this.button("#i-broom", "Compact", "Remove all whitespace", () => this.compact()),
      this.dropdown("#i-copy", "Copy", [
        { label: "Copy formatted", icon: "#i-copy", run: () => this.copy("format") },
        { label: "Copy compacted", icon: "#i-copy", run: () => this.copy("compact") },
        { label: "Copy escaped", icon: "#i-copy", run: () => this.copy("escape") },
      ])
    );
  }

  button(iconId, label, title, onClick) {
    const b = document.createElement("button");
    b.className = "tool";
    b.title = title;
    b.innerHTML = `<svg class="icon"><use href="${iconId}"/></svg><span class="tool-label">${label}</span>`;
    b.addEventListener("click", onClick);
    return b;
  }

  dropdown(iconId, label, items) {
    const wrap = document.createElement("div");
    wrap.className = "dropdown";

    const trigger = document.createElement("button");
    trigger.className = "tool";
    trigger.innerHTML =
      `<svg class="icon"><use href="${iconId}"/></svg>` +
      `<span class="tool-label">${label}</span>` +
      `<svg class="icon caret"><use href="#i-caret"/></svg>`;

    const menu = document.createElement("div");
    menu.className = "dropdown-menu";
    for (const item of items) {
      if (item.sep) {
        const sep = document.createElement("div");
        sep.className = "dropdown-sep";
        menu.append(sep);
        continue;
      }
      const b = document.createElement("button");
      b.className = "dropdown-item";
      b.innerHTML = `<svg class="icon"><use href="${item.icon}"/></svg><span>${item.label}</span>`;
      b.addEventListener("click", () => {
        closeAllMenus();
        item.run();
      });
      menu.append(b);
    }

    trigger.addEventListener("click", (e) => {
      e.stopPropagation();
      const isOpen = wrap.classList.contains("open");
      closeAllMenus();
      if (!isOpen) wrap.classList.add("open");
    });

    wrap.append(trigger, menu);
    return wrap;
  }

  /* ----- actions ----- */

  format() {
    try {
      this.setText(JSON.stringify(this.parsed(), null, 2));
    } catch (err) {
      toast(`Cannot format: ${err.message}`, "error");
    }
  }

  compact() {
    try {
      this.setText(JSON.stringify(this.parsed()));
    } catch (err) {
      toast(`Cannot compact: ${err.message}`, "error");
    }
  }

  copy(kind) {
    try {
      const value = this.parsed();
      let out;
      if (kind === "compact") out = JSON.stringify(value);
      else if (kind === "escape") out = JSON.stringify(JSON.stringify(value, null, 2));
      else out = JSON.stringify(value, null, 2);
      copyToClipboard(out);
    } catch (err) {
      // Fall back to copying the raw text as-is
      copyToClipboard(this.text());
    }
  }

  saveJson() {
    let text;
    try {
      text = JSON.stringify(this.parsed(), null, 2);
    } catch {
      text = this.text();
    }
    download(`${this.name}.json`, text, "application/json");
    toast("Saved to disk", "ok");
  }

  saveCsv() {
    try {
      const csv = jsonToCsv(this.parsed());
      download(`${this.name}.csv`, csv, "text/csv");
      toast("Exported to CSV", "ok");
    } catch (err) {
      toast(err.message, "error");
    }
  }

  openFile() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,.csv,application/json,text/csv,text/plain";
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (file) this.loadFile(file);
    });
    input.click();
  }

  async loadFile(file) {
    const text = await file.text();
    const isCsv =
      file.name.toLowerCase().endsWith(".csv") || file.type === "text/csv";
    try {
      if (isCsv) {
        this.setJson(csvToJson(text));
        this.setName(file.name.replace(/\.csv$/i, ""));
        toast(`Imported ${file.name}`, "ok");
      } else {
        // keep original text so invalid JSON is still loaded for repair
        this.setText(text);
        this.setName(file.name.replace(/\.json$/i, ""));
        toast(`Opened ${file.name}`, "ok");
      }
    } catch (err) {
      toast(`Could not read ${file.name}: ${err.message}`, "error");
    }
  }

  /* ----- name editing ----- */

  wireName() {
    $(".doc-name", this.root).addEventListener("click", () => {
      const next = prompt("Document name", this.name);
      if (next !== null && next.trim()) this.setName(next.trim());
    });
  }

  /* ----- drag & drop ----- */

  wireDrop() {
    const host = this.host;
    let depth = 0;
    const show = () => host.classList.add("dragover");
    const hide = () => host.classList.remove("dragover");

    host.addEventListener("dragenter", (e) => {
      if (![...e.dataTransfer.types].includes("Files")) return;
      e.preventDefault();
      depth++;
      show();
    });
    host.addEventListener("dragover", (e) => {
      if (![...e.dataTransfer.types].includes("Files")) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    });
    host.addEventListener("dragleave", () => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) hide();
    });
    host.addEventListener("drop", (e) => {
      if (!e.dataTransfer.files.length) return;
      e.preventDefault();
      depth = 0;
      hide();
      this.loadFile(e.dataTransfer.files[0]);
    });
  }
}

/* ------------------------------------------------------------------ *
 * Global wiring: menus, theme, split layout, splitter drag, transfer
 * ------------------------------------------------------------------ */

function closeAllMenus() {
  document
    .querySelectorAll(".dropdown.open")
    .forEach((d) => d.classList.remove("open"));
}
document.addEventListener("click", closeAllMenus);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeAllMenus();
});

/* ---- Theme (auto -> light -> dark) ---- */
const THEMES = ["auto", "light", "dark"];
function applyTheme(theme) {
  const dark =
    theme === "dark" ||
    (theme === "auto" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
  // The embedded editor reads its palette from this class on an ancestor
  document.querySelectorAll(".editor").forEach((el) => {
    el.classList.toggle("jse-theme-dark", dark);
  });
  $("#theme-toggle .theme-label").textContent =
    theme.charAt(0).toUpperCase() + theme.slice(1);
}

let currentTheme = store.get("theme", "auto");
applyTheme(currentTheme);
window
  .matchMedia("(prefers-color-scheme: dark)")
  .addEventListener("change", () => {
    if (currentTheme === "auto") applyTheme("auto");
  });
$("#theme-toggle").addEventListener("click", () => {
  currentTheme = THEMES[(THEMES.indexOf(currentTheme) + 1) % THEMES.length];
  store.set("theme", currentTheme);
  applyTheme(currentTheme);
});

/* ---- Maximize: expand one panel to full screen ---- */
const panelEls = { left: $("#panel-left"), right: $("#panel-right") };
let maximized = ""; // "", "left", or "right"

function applyMaximized(side) {
  maximized = side === "left" || side === "right" ? side : "";
  document.body.classList.toggle("has-maximized", Boolean(maximized));
  for (const [key, el] of Object.entries(panelEls)) {
    const on = key === maximized;
    el.classList.toggle("maximized", on);
    const btn = $(".panel-expand", el);
    if (!btn) continue;
    btn.title = on ? "Restore two-panel view" : "Expand this panel to full screen";
    btn.setAttribute("aria-label", btn.title);
    btn.setAttribute("aria-pressed", String(on));
  }
  store.set("maximized", maximized);
}

/* ---- Single / two panel toggle ---- */
function applySplit(single) {
  document.body.classList.toggle("single", single);
  $("#split-toggle").textContent = single ? "One panel" : "Two panels";
  // The lone panel already fills the screen, so drop any maximized panel.
  if (single && maximized) applyMaximized("");
}
let single = store.get("single", "false") === "true";
applySplit(single);
$("#split-toggle").addEventListener("click", () => {
  single = !single;
  store.set("single", String(single));
  applySplit(single);
});

/* ---- Boot editors ---- */
const left = new Panel("left");
const right = new Panel("right");

/* ---- Wire per-panel expand buttons ---- */
for (const [side, el] of Object.entries(panelEls)) {
  const btn = $(".panel-expand", el);
  if (!btn) continue;
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    applyMaximized(maximized === side ? "" : side);
  });
}
// Restore a previously maximized panel (ignored while in single-panel mode).
if (!single) {
  const savedMax = store.get("maximized", "");
  if (savedMax === "left" || savedMax === "right") applyMaximized(savedMax);
}
// Escape leaves full-screen mode, but let an open dropdown close first.
document.addEventListener(
  "keydown",
  (e) => {
    if (e.key !== "Escape" || !maximized) return;
    if (document.querySelector(".dropdown.open")) return;
    applyMaximized("");
  },
  true
);

/* ---- Transfer buttons on the splitter ---- */
document.querySelectorAll(".xfer").forEach((btn) => {
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    const [from, to] = btn.dataset.dir === "ltr" ? [left, right] : [right, left];
    to.setText(from.text());
    toast(btn.dataset.dir === "ltr" ? "Copied → right" : "Copied ← left", "ok");
  });
});

/* ---- Draggable splitter ---- */
(function makeSplitterDraggable() {
  const splitter = $("#splitter");
  const workspace = $("#workspace");
  const leftPanel = $("#panel-left");

  const savedBasis = store.get("split-basis");
  if (savedBasis) leftPanel.style.flex = `0 0 ${savedBasis}`;

  let dragging = false;

  const onMove = (clientX) => {
    const rect = workspace.getBoundingClientRect();
    const min = 220;
    const x = Math.min(
      Math.max(clientX - rect.left, min),
      rect.width - min - 14
    );
    const pct = (x / rect.width) * 100;
    const basis = `${pct.toFixed(2)}%`;
    leftPanel.style.flex = `0 0 ${basis}`;
    store.set("split-basis", basis);
  };

  const stop = () => {
    dragging = false;
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
  };

  splitter.addEventListener("mousedown", (e) => {
    // ignore clicks on the transfer buttons
    if (e.target.closest(".xfer")) return;
    dragging = true;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    e.preventDefault();
  });
  window.addEventListener("mousemove", (e) => dragging && onMove(e.clientX));
  window.addEventListener("mouseup", stop);

  // touch support
  splitter.addEventListener(
    "touchstart",
    (e) => {
      if (e.target.closest(".xfer")) return;
      dragging = true;
    },
    { passive: true }
  );
  window.addEventListener(
    "touchmove",
    (e) => dragging && onMove(e.touches[0].clientX),
    { passive: true }
  );
  window.addEventListener("touchend", stop);

  // double-click resets to 50/50
  splitter.addEventListener("dblclick", () => {
    leftPanel.style.flex = "1 1 0";
    store.set("split-basis", "");
  });
})();

/* Make the AJV validator import available to power users in the console */
window.JSONEditor = JSONEditor;
window.createAjvValidator = createAjvValidator;
