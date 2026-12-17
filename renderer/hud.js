"use strict";
const $ = (s, root = document) => root.querySelector(s);
const main = $("main");
const section = $("section");
const nav = $("nav");
const kind = new URLSearchParams(location.search).get("kind") || "hud";
const send = (message) => window.lucia.send(message);
const act = (action, options = {}) => send({ type: "act", action, options });
let view = {};

const ICONS = {
  rescan: "M4 12a8 8 0 0 1 13.7-5.6L20 8.5 M20 4v4.5h-4.5 M20 12a8 8 0 0 1-13.7 5.6L4 15.5 M4 20v-4.5h4.5",
  voice: "M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3z M5.5 11a6.5 6.5 0 0 0 13 0 M12 17.5V21",
  snip: "M8 3H5a2 2 0 0 0-2 2v3 M16 3h3a2 2 0 0 1 2 2v3 M3 16v3a2 2 0 0 0 2 2h3 M21 16v3a2 2 0 0 1-2 2h-3 M8 9h8v6H8z",
  history: "M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13z M15.5 15.5 20 20",
  graph: "M6 8.5a2.5 2.5 0 1 0 0-.01 M18 4.5a2.5 2.5 0 1 0 0-.01 M18 17.5a2.5 2.5 0 1 0 0-.01 M8.3 7.4l7.4-2.3 M8.2 9.8l7.6 6.6",
  activity: "M3.5 12a8.5 8.5 0 1 0 2.5-6 M3.5 4v4.5H8 M12 7.5V12l3 2",
  settings: "M4 7h9 M17 7h3 M4 17h3 M11 17h9 M15 5v4 M9 15v4",
  close: "M6.5 6.5l11 11 M17.5 6.5l-11 11",
  back: "M19 12H5 M11 6l-6 6 6 6",
};
const SHIELD = '<svg viewBox="0 0 24 24"><path d="M12 3l7 3v5c0 5-3.5 8.5-7 10-3.5-1.5-7-5-7-10V6z M9 12l2 2 4-4"/></svg>';

function el(parent, tag, text, cls) {
  const node = document.createElement(tag);
  if (text != null && text !== "") node.textContent = text;
  if (cls) node.className = cls;
  parent?.append(node);
  return node;
}
function btn(parent, label, onClick, cls = "ghost") {
  const b = el(parent, "button", label, cls);
  b.type = "button";
  b.onclick = onClick;
  return b;
}
function icon(name, title, onClick, on = false) {
  const b = btn(nav, "", onClick, on ? "on" : "");
  b.title = title;
  b.setAttribute("aria-label", title);
  b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;
}
function status(parent, text) {
  const row = el(parent, "div", "", "status");
  const dots = el(row, "span", "", "dots");
  el(dots, "i");
  el(dots, "i");
  el(dots, "i");
  el(row, "span", text);
  return row;
}
const date = (t) => new Date(t).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const ago = (t) => {
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? "just now" : m < 60 ? m + " min ago" : m < 1440 ? Math.round(m / 60) + " h ago" : date(t);
};

// Render model text safely: fenced blocks become <pre>, everything else stays plain text.
function rich(card, text, streaming = false) {
  card.replaceChildren();
  const parts = String(text || "").split(/```[\w-]*\n?/);
  parts.forEach((part, i) => {
    if (!part) return;
    if (i % 2) el(card, "pre", part.replace(/\n$/, ""));
    else card.append(document.createTextNode(part.replace(/^\n+/, i ? "" : "")));
  });
  if (streaming) el(card, "span", "", "caret");
}

// ------------------------------------------------------------------ liquid glass material
const PRESETS = {
  frosted: { opacity: 92, blur: 6, bend: 9, rim: 36, light: 40, split: 10, radius: 26, tint: "#9b6ce8" },
  clear: { opacity: 78, blur: 2, bend: 14, rim: 54, light: 56, split: 18, radius: 28, tint: "#9d7bff" },
  blur: { opacity: 97, blur: 12, bend: 5, rim: 24, light: 26, split: 5, radius: 22, tint: "#7b8fd0" },
};
function material(name = "frosted", values = {}) {
  const optics = { ...(PRESETS[name] || PRESETS.frosted), ...values };
  document.documentElement.dataset.glass = name;
  main.dataset.optics = JSON.stringify(optics);
  document.documentElement.style.setProperty("--opacity", optics.opacity / 100);
  document.documentElement.style.setProperty("--radius", optics.radius + "px");
  document.documentElement.style.setProperty("--tint", optics.tint);
  main.dispatchEvent(new Event("material"));
}

// ------------------------------------------------------------------ header: drag to move
function draggable(handle) {
  let start = null;
  let frame = 0;
  handle.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target.closest("button, .kind.link, input, select")) return;
    start = { x: e.screenX, y: e.screenY };
    handle.setPointerCapture(e.pointerId);
    send({ type: "drag-start" });
  });
  handle.addEventListener("pointermove", (e) => {
    if (!start || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      send({ type: "drag", dx: e.screenX - start.x, dy: e.screenY - start.y });
    });
  });
  const end = () => (start = null);
  handle.addEventListener("pointerup", end);
  handle.addEventListener("pointercancel", end);
}
draggable($("header"));

function resize() {
  if (!["hud", "pin"].includes(kind) || main.hidden) return;
  send({ type: "size", height: main.offsetHeight + 38 });
}
new ResizeObserver(resize).observe(main);

// ------------------------------------------------------------------ header content
function header(v) {
  const item = v.item;
  const titles = {
    welcome: "Lucia",
    scanning: "Lucia",
    listening: "Listening",
    capture: "Lucia",
    working: v.title,
    result: v.title,
    review: "Review before sending",
    error: "Lucia",
    blocked: "Privacy shield",
    inspect: "What Lucia read",
    history: "Screen time-machine",
    graph: "Concept graph",
    activity: "Activity & undo",
    settings: "Settings",
    meeting: v.book ? "Book invite" : "Check calendar",
    conflict: "Calendar conflict",
    sheets: "Append to Google Sheets",
    pin: v.title || "Pinned",
  };
  $(".title strong").textContent = titles[v.mode] || "Lucia";
  const kindEl = $(".kind");
  const where = item ? (item.title && item.title.toLowerCase() !== item.app.toLowerCase() ? `${item.app} · ${item.title.slice(0, 26)}` : item.app) : "";
  kindEl.textContent = item && ["capture", "result", "working"].includes(v.mode) ? `${item.label} · ${where}` : "";
  kindEl.className = "kind" + (item && v.mode === "capture" ? " link" : "");
  kindEl.onclick = item && v.mode === "capture" ? () => act("inspect") : null;
  kindEl.title = item ? "See what Lucia read and every action" : "";
  const t = $(".telemetry");
  t.replaceChildren();
  if (item?.telemetry && ["capture", "inspect"].includes(v.mode)) {
    const ocr = el(t, "span");
    ocr.append("LOCAL ", item.telemetry.ocr.includes("GPU") ? "GPU OCR " : "OCR ");
    el(ocr, "b", item.telemetry.ocrMs + "ms");
    const r = el(t, "span", "ROUTE ", "route");
    el(r, "b", item.type);
    if (item.telemetry.totalMs) {
      const total = el(t, "span", "TOTAL ");
      el(total, "b", item.telemetry.totalMs + "ms");
    }
  } else if (v.mode === "welcome") {
    t.textContent = "";
  }
  nav.replaceChildren();
  if (kind === "pin") {
    icon("close", "Close pin", () => send({ type: "close" }));
    return;
  }
  const home = ["welcome", "capture"].includes(v.mode);
  if (home) {
    icon("rescan", "Scan current screen (Ctrl + Shift or Ctrl + Shift + L)", () => act("rescan"));
    icon("voice", "Speak a command (or hold Ctrl + Shift)", () => act("voice"));
    icon("snip", "Snip a region (or double-tap Ctrl + Shift)", () => act("snip"));
    icon("history", "Search captures · Ctrl + Shift + Space", () => act("history"));
    icon("graph", "Concept graph", () => act("graph"));
    icon("activity", "Activity & undo", () => act("activity"));
    icon("settings", "Settings", () => act("settings"));
  } else if (!["scanning", "listening"].includes(v.mode)) {
    icon("rescan", "Scan current screen (Ctrl + Shift or Ctrl + Shift + L)", () => act("rescan"));
    icon("back", "Back", () => act("back"));
  }
  if (v.mode === "listening") icon("voice", "Stop listening", () => act("voice"), true);
  icon("close", "Close · Esc", () => send({ type: "close" }));
}

// ------------------------------------------------------------------ views
const views = {
  welcome() {
    el(section, "div", "Tap Ctrl + Shift (or Ctrl + Shift + L) on any window and I'll read it and suggest three actions. Hold to speak, double-tap to snip.", "note");
    const row = el(section, "div", "", "row");
    btn(row, "Scan active window", () => act("rescan"), "primary");
    btn(row, "Snip region", () => act("snip"));
  },
  scanning(v) {
    status(section, v.text || "Reading…");
  },
  listening(v) {
    const wave = el(section, "div", "", "wave");
    for (let i = 0; i < 28; i++) el(wave, "i");
    el(section, "div", v.text, "status");
  },
  capture(v) {
    const item = v.item;
    if (item.link?.banner) {
      const b = btn(section, item.link.banner, () => act(item.link.error ? "stitch" : "open", { id: item.link.id }), "banner");
      b.title = `From ${item.link.from}`;
    }
    const chips = el(section, "div", "", "chips");
    item.chips.forEach((chip, i) => {
      const b = btn(chips, chip.label, () => act(chip.id), "");
      el(b, "kbd", String(i + 1));
    });
    const meta = el(section, "div", "", "meta");
    if (item.badge) {
      const s = el(meta, "span", "", "shield");
      s.innerHTML = SHIELD;
      s.append(item.badge);
      s.title = "Masked locally before storage, speech or any model";
    } else el(meta, "span", "Nothing sensitive found", "");
    el(meta, "span", `${item.confidence}% sure · ${ago(item.time)}`);
  },
  working(v) {
    const card = el(section, "div", "", "card");
    if (v.text) rich(card, v.text, true);
    else status(card, v.engineLabel && v.engineLabel !== "locally" ? `Thinking via ${v.engineLabel}…` : "Thinking locally…");
  },
  result(v) {
    const card = el(section, "div", "", "card" + (v.mono ? " mono" : ""));
    rich(card, v.text);
    if (v.source) {
      const s = el(section, "div", "", "source");
      el(s, "span", "Source:");
      btn(s, v.source.title + " (" + v.source.source + ")", () => send({ type: "open-url", url: v.source.url }), "");
    }
    const row = el(section, "div", "", "row");
    const copyText = v.command || v.code || v.text;
    const preferType = ["reply", "short", "stitch", "reschedule", "shorter", "longer", "formal", "casual", "translate"].includes(v.action);
    const canType = !["done", "fill", "undo"].includes(v.action);
    const addType = () => {
      const target = v.item?.app ? `Type in ${v.item.app}` : "Type in app";
      const typeBtn = btn(row, target.length <= 20 ? target : "Type in app", async () => {
        await act("type-result", { text: copyText });
        typeBtn.textContent = "Typed";
      }, preferType ? "primary" : "ghost");
      typeBtn.title = "Insert directly at your cursor without pressing Enter";
    };
    const addCopy = () => {
      const copy = btn(row, v.command ? "Copy fix" : "Copy", async () => {
        await act("copy-result", { text: copyText });
        copy.textContent = "Copied";
      }, preferType && canType ? "ghost" : "primary");
    };
    if (preferType && canType) {
      addType();
      addCopy();
    } else {
      addCopy();
      if (canType) addType();
    }
    btn(row, "Pin", () => act("pin-result", { text: v.text, title: v.title }));
    btn(row, "Read aloud", () => act("speak", { text: v.text }));
    if (!["done", "copy", "csv", "json", "fill", "undo"].includes(v.action)) {
      btn(row, "Shorter", () => act("shorter"));
      btn(row, "Telugu", () => act("translate", { language: "Telugu" }));
    }
    if (v.action === "diagnose") btn(row, "File issue", () => act("issue"));
    if (v.buttons?.includes("book")) btn(row, "Book it", () => act("book"));
  },
  review(v) {
    const head = el(section, "div", "", "row");
    el(head, "strong", v.heading, "grow");
    if (v.simulate) el(head, "span", "SIMULATION · nothing is sent", "sim");
    const card = el(section, "div", "", "card mono");
    card.textContent = v.text;
    const row = el(section, "div", "", "row");
    el(row, "span", "", "grow");
    btn(row, "Cancel", () => act("back"));
    btn(row, v.kind === "fill" ? "Fill fields" : v.simulate ? "Simulate" : "Confirm & send", () => send({ type: "confirm", token: v.token }), "primary");
  },
  error(v) {
    el(section, "div", v.text, "card err");
    const row = el(section, "div", "", "row");
    if (v.item) btn(row, "Back", () => act("back"));
    btn(row, "Settings", () => act("settings"));
  },
  blocked(v) {
    const b = el(section, "div", "", "shield-note");
    b.innerHTML = SHIELD;
    el(b, "div", v.text + " Nothing was read or stored.");
  },
  inspect(v) {
    const card = el(section, "div", "", "card mono");
    card.textContent = v.text;
    const chips = el(section, "div", "", "row");
    for (const a of v.all.filter((a) => !["stitch", "ask", "translate"].includes(a.id))) btn(chips, a.label, () => act(a.id));
  },
  history(v) {
    const input = el(section, "input", "", "search");
    input.placeholder = "Where was that API limit table I saw 20 minutes ago?";
    input.value = v.query || "";
    const list = el(section, "div", "", "list");
    const render = (items, query) => {
      list.replaceChildren();
      if (!items.length) el(list, "div", query ? "No capture matches that. Try a word you saw, or a time like “an hour ago”." : "Nothing captured yet. Tap Ctrl + Shift on any window.", "empty");
      for (const it of items) {
        const row = btn(list, "", () => act("open", { id: it.id }), "item");
        const when = el(row, "div", "", "when");
        const head = it.title ? `${it.app} · ${it.title.slice(0, 38)}` : `${it.app} · ${it.label || it.type}`; el(when, "span", head);
        el(when, "span", ago(it.time));
        const snip = el(row, "div", "", "snip");
        const re = it.hits?.length ? new RegExp(`(${it.hits.map((h) => h.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi") : null;
        for (const part of re ? it.snippet.split(re) : [it.snippet]) {
          if (re && re.test(part)) el(snip, "mark", part);
          else snip.append(document.createTextNode(part));
          if (re) re.lastIndex = 0;
        }
      }
    };
    let ticket = 0;
    input.oninput = async () => {
      const mine = ++ticket;
      const items = await send({ type: "search", query: input.value });
      if (mine === ticket) render(items || [], input.value);
    };
    render(v.items, v.query);
    setTimeout(() => input.focus(), 30);
  },
  graph(v) {
    if (!v.nodes.length) return el(section, "div", "Capture a few windows and Lucia links them by shared ideas here.", "empty");
    const W = 500;
    const H = 250;
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.classList.add("graph-map");
    section.append(svg);
    const pts = v.nodes.map((n, i) => {
      const a = (i / v.nodes.length) * Math.PI * 2 - Math.PI / 2;
      const r = v.nodes.length === 1 ? 0 : 1;
      return { ...n, x: W / 2 + Math.cos(a) * 185 * r, y: H / 2 + Math.sin(a) * 92 * r };
    });
    const ns = (tag, attrs, parent = svg) => {
      const n = document.createElementNS("http://www.w3.org/2000/svg", tag);
      for (const k in attrs) n.setAttribute(k, attrs[k]);
      parent.append(n);
      return n;
    };
    const defs = ns("defs", {});
    const grad = ns("linearGradient", { id: "rib", x1: "0", y1: "0", x2: "1", y2: "1" }, defs);
    ns("stop", { offset: "0", "stop-color": "#7a3cf0" }, grad);
    ns("stop", { offset: ".55", "stop-color": "#d0258f" }, grad);
    ns("stop", { offset: "1", "stop-color": "#f0443a" }, grad);
    for (const e of v.edges) {
      const a = pts.find((p) => p.id === e.a);
      const b = pts.find((p) => p.id === e.b);
      ns("line", { x1: a.x, y1: a.y, x2: b.x, y2: b.y, "stroke-width": 1 + Math.min(3, e.weight * 0.5) });
      const t = ns("text", { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 - 3, "text-anchor": "middle", class: "edge-label" });
      t.textContent = e.label;
    }
    for (const p of pts) {
      const g = ns("g", {});
      const c = ns("circle", { cx: p.x, cy: p.y, r: 9 + Math.min(6, v.edges.filter((e) => e.a === p.id || e.b === p.id).length * 2), fill: "url(#rib)" }, g);
      c.addEventListener("click", () => act("open", { id: p.id }));
      const title = ns("title", {}, c);
      title.textContent = `${p.app} · ${p.label}\n${p.terms.join(", ")}`;
      const t = ns("text", { x: p.x, y: p.y + 26, "text-anchor": "middle" }, g);
      t.textContent = `${p.app} · ${p.label}`.slice(0, 26);
    }
    if (v.topics?.length) {
      const topics = el(section, "div", "", "topics");
      for (const t of v.topics) el(topics, "span", t);
    }
  },
  activity(v) {
    if (!v.entries.length) return el(section, "div", "Actions Lucia takes for you appear here, with undo where possible.", "empty");
    const list = el(section, "div", "", "list");
    const labels = { clipboard: "Restore clipboard", unpin: "Unpin", restoreForm: "Clear fields", close: "Close issue", cancel: "Cancel event" };
    for (const e of v.entries) {
      const row = el(list, "div", "", "log");
      const what = el(row, "div", "", "what");
      el(what, "div", e.action);
      el(what, "small", `${ago(e.time)}${e.detail ? " · " + e.detail : ""}`);
      if (e.undo) btn(row, labels[e.undo] || "Undo", () => send({ type: "undo", id: e.id }));
    }
  },
  meeting(v) {
    const form = el(section, "form");
    const fields = el(form, "div", "", "fields");
    const start = input(fields, "Start (your local time)", "start", v.start, "datetime-local");
    start.required = true;
    const minutes = select(fields, "Length", ["15", "30", "45", "60", "90"], String(v.minutes || 30), (x) => x + " min");
    let title, email;
    if (v.book) {
      title = input(fields, "Title", "title", v.title || "Meeting", "text", true);
      email = input(fields, "Invite guest (optional)", "email", "", "email", true);
    }
    el(form, "div", `Google Calendar · primary · ${Intl.DateTimeFormat().resolvedOptions().timeZone}${v.simulate ? " · simulation" : ""}`, "note");
    const row = el(form, "div", "", "row");
    el(row, "span", "", "grow");
    btn(row, "Cancel", () => act("back"));
    const go = el(row, "button", v.book ? "Check & preview" : "Check availability", "primary");
    go.type = "submit";
    form.onsubmit = (e) => {
      e.preventDefault();
      act("availability", { start: start.value, minutes: +minutes.value, book: v.book, title: title?.value, email: email?.value });
    };
    setTimeout(() => start.focus(), 30);
  },
  conflict(v) {
    el(section, "div", v.text, "card err");
    const row = el(section, "div", "", "row");
    btn(row, "Draft reschedule reply", () => act("reschedule"), "primary");
    btn(row, "Pick another time", () => act("book"));
  },
  sheets(v) {
    const form = el(section, "form");
    const fields = el(form, "div", "", "fields");
    const sheet = input(fields, "Spreadsheet ID (from its URL)", "sheet", v.sheet, "text", true);
    sheet.required = true;
    const range = input(fields, "Sheet / range", "range", v.range || "Sheet1", "text", true);
    el(form, "div", "You'll see every row before anything is written." + (v.simulate ? " Simulation is on." : ""), "note");
    const row = el(form, "div", "", "row");
    el(row, "span", "", "grow");
    btn(row, "Cancel", () => act("back"));
    const go = el(row, "button", "Preview rows", "primary");
    go.type = "submit";
    form.onsubmit = (e) => {
      e.preventDefault();
      act("sheets", { sheet: sheet.value.trim(), range: range.value.trim() });
    };
    setTimeout(() => sheet.focus(), 30);
  },
  settings: drawSettings,
  pin(v) {
    const card = el(section, "div", "", "card");
    rich(card, v.text);
    const row = el(section, "div", "", "row");
    const copy = btn(row, "Copy", async () => {
      await send({ type: "copy", text: v.text });
      copy.textContent = "Copied";
    }, "primary");
  },
};

function input(parent, title, name, value = "", type = "text", wide = false) {
  const label = el(parent, "label", title, wide ? "wide" : "");
  const node = el(label, "input");
  Object.assign(node, { name, type, value: value ?? "", autocomplete: "off", spellcheck: false });
  return node;
}
function select(parent, title, options, value, format = (x) => x) {
  const label = el(parent, "label", title);
  const node = el(label, "select");
  for (const o of options) el(node, "option", format(o)).value = o;
  node.value = value;
  return node;
}
function check(parent, title, checked) {
  const label = el(parent, "label", "", "check wide");
  const box = el(label, "input");
  box.type = "checkbox";
  box.checked = !!checked;
  label.append(title);
  return box;
}
function group(parent, title, open = false) {
  const d = el(parent, "details");
  d.open = open;
  el(d, "summary", title);
  return el(d, "div", "", "fields");
}
function slider(parent, title, value, min, max, step = 1) {
  const row = el(parent, "div", "", "range-row");
  row.style.gridColumn = "1 / -1";
  el(row, "span", title);
  const r = el(row, "input");
  Object.assign(r, { type: "range", min, max, step, value });
  const out = el(row, "output", String(value));
  r.addEventListener("input", () => (out.textContent = r.value));
  return r;
}

function drawSettings(v) {
  const s = v.settings;
  const form = el(section, "form");
  const prefs = el(form, "div", "", "prefs");
  if (v.note) el(prefs, "div", v.note, "banner");

  const voice = group(prefs, "Lucia's voice", !v.open);
  const voices = el(voice, "div", "", "voices wide");
  voices.style.gridColumn = "1 / -1";
  const blurbs = { "Lucía": "Warm, a little Puerto Rican", Isabel: "Bright and quick", Elena: "Calm, British" };
  let chosen = s.voice || "Lucía";
  const cards = s.voices.map((name) => {
    const b = btn(voices, "", () => {
      chosen = name;
      cards.forEach((c) => c.classList.toggle("on", c.dataset.name === name));
      send({ type: "test-voice", voice: name, speed: +speed.value });
    }, "voice" + (name === chosen ? " on" : ""));
    b.dataset.name = name;
    el(b, "strong", name);
    el(b, "small", blurbs[name] + " · tap to hear");
    return b;
  });
  const speed = slider(voice, "Speed", s.speed || 1, 0.8, 1.3, 0.05);
  const speak = check(voice, "Speak replies out loud", s.speak);
  const announce = check(voice, "Say what she sees after each capture", s.announce);

  const look = group(prefs, "Liquid glass");
  const mat = select(look, "Material", Object.keys(PRESETS), s.glass, (x) => x[0].toUpperCase() + x.slice(1));
  const base = { ...PRESETS[s.glass], ...s.optics };
  const tint = input(look, "Tint", "tint", base.tint, "color");
  const optic = {
    opacity: slider(look, "Opacity", base.opacity, 60, 100),
    blur: slider(look, "Frost", base.blur, 0, 18),
    bend: slider(look, "Refraction", base.bend, 0, 25),
    light: slider(look, "Light", base.light, 0, 100),
    rim: slider(look, "Rim", base.rim, 0, 90),
    split: slider(look, "Dispersion", base.split, 0, 50),
    radius: slider(look, "Corners", base.radius, 14, 32),
  };
  const optics = () => ({ tint: tint.value, ...Object.fromEntries(Object.entries(optic).map(([k, n]) => [k, +n.value])) });
  look.addEventListener("input", () => material(mat.value, optics()));
  mat.onchange = () => {
    const p = PRESETS[mat.value];
    tint.value = p.tint;
    for (const k in optic) {
      optic[k].value = p[k];
      optic[k].dispatchEvent(new Event("input"));
    }
    material(mat.value, optics());
  };

  const cap = group(prefs, "Capture & privacy");
  const ocr = select(cap, "OCR engine", ["Auto", "Windows", "GPU"], s.ocr || "Auto", (x) => ({ Auto: "Auto (fastest local)", Windows: "Windows OCR", GPU: "GPU (DirectML)" })[x]);
  const hold = select(cap, "Hold to speak after", ["700", "1000", "1300"], String(s.holdMs || 1000), (x) => x / 1000 + " s");
  const block = input(cap, "Never capture apps or sites (comma separated)", "block", (s.block || []).join(", "), "text", true);
  el(cap, "div", "Password managers, banking, wallets and private windows are always skipped.", "note wide");
  const paused = check(cap, "Pause capture", s.paused);

  const brain = group(prefs, "AI reasoning (Cloud + Local)", v.open === "brain");
  const PROVIDER_META = {
    gemini: { label: "Google Gemini API (Free — recommended)", model: "gemini-3.8-flash", hint: "Free key (no card): aistudio.google.com · Models: gemini-3.8-flash, gemini-3.6-flash" },
    groq: { label: "Groq Cloud (Free · 500 tok/s)", model: "openai/gpt-oss-120b", hint: "Free key (no card): console.groq.com · Models: openai/gpt-oss-120b, qwen/qwen3.8-27b" },
    openrouter: { label: "OpenRouter (Free models)", model: "google/gemma-4-31b-it:free", hint: "Free key: openrouter.ai/keys · Model: google/gemma-4-31b-it:free" },
    ollama: { label: "Local Ollama (100% offline)", model: "llama3.2:3b", hint: "Runs offline on your GPU. Switch to Gemini or Groq for full-size speed on 4 GB GPUs." },
  };
  const provider = select(brain, "Reasoning provider", ["gemini", "groq", "openrouter", "ollama"], s.llmProvider || "ollama", (x) => PROVIDER_META[x].label);
  provider.parentElement.classList.add("wide");
  const llmKey = input(brain, "Cloud API key (Gemini / Groq / OpenRouter)", "llmKey", "", "password", true);
  llmKey.placeholder = s.llmKeyConfigured ? "Saved (encrypted) — leave blank to keep" : "Paste free key (AIza... or gsk_...)";
  const cloudModel = input(brain, "Cloud model", "cloudModel", s.cloudModel || PROVIDER_META[s.llmProvider || "gemini"]?.model || "gemini-3.8-flash", "text", true);
  const model = input(brain, "Local Ollama model (offline fallback)", "model", s.model || "llama3.2:3b", "text", true);
  const brainHint = el(brain, "div", PROVIDER_META[provider.value].hint + " · Secrets & PII are redacted locally before any cloud call.", "note wide");
  const syncBrain = () => {
    const cloud = provider.value !== "ollama";
    llmKey.parentElement.hidden = !cloud;
    cloudModel.parentElement.hidden = !cloud;
    brainHint.textContent = PROVIDER_META[provider.value].hint + (cloud ? " · Secrets & PII are redacted locally before leaving your PC." : "");
  };
  provider.onchange = () => {
    if (provider.value !== "ollama") cloudModel.value = PROVIDER_META[provider.value].model;
    syncBrain();
  };
  llmKey.addEventListener("input", () => {
    const vKey = llmKey.value.trim();
    if (provider.value === "ollama") {
      if (vKey.startsWith("AIza")) { provider.value = "gemini"; cloudModel.value = PROVIDER_META.gemini.model; syncBrain(); }
      else if (vKey.startsWith("gsk_")) { provider.value = "groq"; cloudModel.value = PROVIDER_META.groq.model; syncBrain(); }
      else if (vKey.startsWith("sk-or-")) { provider.value = "openrouter"; cloudModel.value = PROVIDER_META.openrouter.model; syncBrain(); }
    }
  });
  syncBrain();
  const health = el(brain, "div", "Checking engines…", "note wide");
  send({ type: "status" }).then((st) => {
    if (!st) return;
    const llmLine = st.llm?.cloud
      ? (st.llm.cloudConfigured ? `${st.llm.providerName} (${st.llm.cloudModel}) ready` : `${st.llm.providerName} key missing`) + (st.llm.online ? " · Ollama fallback ready" : "")
      : st.llm?.online ? (st.llm.ready ? "Ollama ready" : "Ollama on, model missing") : "Ollama offline";
    health.textContent = [
      llmLine,
      st.voice ? "Voice ready" : "Voice loading",
      st.ears ? "Whisper ready" : "Whisper loading",
      st.gpu ? "GPU OCR ready" : "GPU OCR warming",
    ].join(" · ");
  });

  const profile = group(prefs, "Form profile", v.open === "profile");
  const labels = { name: "Full name", first: "First name", last: "Last name", email: "Email", phone: "Phone", team: "Company / college", role: "Role", city: "City", country: "Country", website: "Website / LinkedIn" };
  const prof = {};
  for (const k in labels) prof[k] = input(profile, labels[k], k, s.profile?.[k] || "");

  const conn = group(prefs, "Connections (Composio)");
  const key = input(conn, "Composio API key", "key", "", "password", true);
  key.placeholder = s.composioConfigured ? "Saved — leave blank to keep" : "From dashboard.composio.dev";
  const user = input(conn, "Composio user ID", "user", s.composioUser || "");
  const repo = input(conn, "GitHub repo for issues", "repo", s.repo || "");
  const simulate = check(conn, "Simulation mode — preview writes, send nothing", s.simulate);
  el(conn, "div", "Connect GitHub, Google Calendar and Google Sheets in your Composio project. Every write still waits for your Confirm.", "note wide");

  const data = group(prefs, "Data");
  const login = check(data, "Start Lucia when Windows starts", s.launchAtLogin);
  const clear = btn(data, "Clear capture history", () => {
    if (clear.dataset.armed) return send({ type: "clear-history" });
    clear.dataset.armed = "1";
    clear.textContent = "Tap again to erase every capture";
  }, "ghost danger");
  clear.style.gridColumn = "1 / -1";

  const row = el(form, "div", "", "row");
  el(row, "span", "Stored encrypted on this PC only", "note grow");
  btn(row, "Cancel", () => {
    material(s.glass, s.optics);
    act("back");
  });
  const save = el(row, "button", "Save", "primary");
  save.type = "submit";
  form.onsubmit = (e) => {
    e.preventDefault();
    send({
      type: "save",
      settings: {
        voice: chosen,
        speed: +speed.value,
        speak: speak.checked,
        announce: announce.checked,
        glass: mat.value,
        optics: optics(),
        ocr: ocr.value,
        holdMs: +hold.value,
        block: block.value.split(",").map((x) => x.trim()).filter(Boolean),
        paused: paused.checked,
        llmProvider: provider.value,
        llmKey: llmKey.value.trim(),
        cloudModel: cloudModel.value.trim() || PROVIDER_META[provider.value]?.model || "gemini-3.8-flash",
        model: model.value.trim() || "llama3.2:3b",
        profile: Object.fromEntries(Object.entries(prof).map(([k, n]) => [k, n.value.trim()])),
        composioKey: key.value.trim(),
        composioUser: user.value.trim(),
        repo: repo.value.trim(),
        simulate: simulate.checked,
        launchAtLogin: login.checked,
      },
    });
  };
}

// ------------------------------------------------------------------ wiring
window.lucia.onView((v) => {
  view = v;
  main.hidden = false;
  main.className = v.mode + (v.mode === "capture" ? " pulse" : "");
  section.replaceChildren();
  header(v);
  (views[v.mode] || views.welcome)(v);
  material(v.glass, v.optics);
  section.scrollTop = 0;
  requestAnimationFrame(resize);
});

window.lucia.onStream((text) => {
  if (view.mode !== "working") return;
  let card = $(".card", section);
  if (!card) card = el(section, "div", "", "card");
  rich(card, text, true);
  card.scrollTop = card.scrollHeight;
});

let toastTimer;
window.lucia.onToast((text) => {
  const t = $(".toast");
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 1800);
});

window.lucia.onLevel((value) => {
  main.style.setProperty("--level", value);
  const bars = section.querySelectorAll(".wave i");
  bars.forEach((bar, i) => {
    const shape = Math.sin((i / bars.length) * Math.PI);
    const jitter = 0.55 + Math.random() * 0.45;
    bar.style.height = Math.max(5, 6 + value * 40 * shape * jitter) + "px";
  });
});

window.lucia.onSpeech((state) => main.classList.toggle("speaking", state === "speaking"));

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") send({ type: "close" });
  if (view.mode === "capture" && /^[1-3]$/.test(e.key) && !e.target.closest("input")) act(view.item.chips[+e.key - 1].id);
});

// ------------------------------------------------------------------ pinned card & snip overlay
if (kind === "pin") document.body.classList.add("pin");

if (kind === "snip") {
  document.body.className = "snip";
  main.remove();
  const box = $("#selection");
  $("#snip-hint").hidden = false;
  let start = null;
  const rect = (e) => ({ x: Math.min(start.x, e.clientX), y: Math.min(start.y, e.clientY), width: Math.abs(start.x - e.clientX), height: Math.abs(start.y - e.clientY) });
  document.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return send({ type: "close" });
    start = { x: e.clientX, y: e.clientY };
    document.body.setPointerCapture(e.pointerId);
  });
  document.addEventListener("pointermove", (e) => {
    if (!start) return;
    const r = rect(e);
    document.body.classList.add("drawing");
    box.hidden = false;
    Object.assign(box.style, { left: r.x + "px", top: r.y + "px", width: r.width + "px", height: r.height + "px" });
  });
  document.addEventListener("pointerup", (e) => {
    if (!start) return;
    const r = rect(e);
    start = null;
    if (r.width > 10 && r.height > 10) send({ type: "crop", ...r });
    else {
      box.hidden = true;
      document.body.classList.remove("drawing");
    }
  });
  document.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    send({ type: "close" });
  });
}
