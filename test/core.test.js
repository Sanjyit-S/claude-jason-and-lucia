"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { redact, badge } = require("../src/core/redact");
const { route } = require("../src/core/router");
const { meeting } = require("../src/core/meeting");
const { search, graph, timeWindow } = require("../src/core/memory");
const { table, csv, json, regular } = require("../src/core/table");
const { parseCommand } = require("../src/core/commands");
const { diagnosis, terminalPatch } = require("../src/core/fastpath");
const { reconstruct } = require("../src/core/layout");
const { announce, firstSentence } = require("../src/core/speech");
const composio = require("../src/services/composio");
const docs = require("../src/services/docs");
const llm = require("../src/services/llm");

const TRACE = `Traceback (most recent call last):
  File "C:\\shop\\cart.py", line 24, in total
    return item["price"] * qty
KeyError: 'price'`;

test("shield masks secrets and PII but keeps code readable", () => {
  const r = redact(`api_key = "sk-proj-abcdefghijklmnop1234"\npassword: SampleOnly123\nOPENAI_API_KEY=abc123xyz\nmail me at dev@example.com or +91 98765 43210\nserver 192.168.1.10 line 24`);
  assert.doesNotMatch(r.text, /SampleOnly|abcdefghijklmnop|abc123xyz|dev@example|98765/);
  assert.match(r.text, /192\.168\.1\.10/);
  assert.match(r.text, /line 24/);
  assert.equal(r.secrets, 3);
  assert.equal(r.pii, 2);
  assert.equal(badge(r), "3 SECRETS · 2 PII REDACTED");
  assert.equal(redact("ghp_abcdefghijklmnopqrstuvwxyz0123").secrets, 1);
  assert.equal(redact("card 4111 1111 1111 1111").pii, 1);
  assert.equal(redact("order 1234 5678 9012 3457").pii, 0, "non-Luhn numbers stay");
});

test("routes a Python stack trace with facts and fix chips", () => {
  const r = route(TRACE, "Code");
  assert.equal(r.type, "STACK_TRACE");
  assert.deepEqual(r.chips.map((c) => c.id), ["diagnose", "patch", "issue"]);
  assert.equal(r.facts.error, "KeyError");
  assert.equal(r.facts.file, "cart.py");
  assert.equal(r.facts.line, 24);
  assert.equal(r.facts.language, "Python");
  assert.ok(r.routeMs < 50);
});

test("routes a JS crash, a meeting, a form, a table, an article and code", () => {
  assert.equal(route("TypeError: Cannot read properties of undefined (reading 'map')\n    at render (src/App.jsx:42:17)\n    at node:internal/x:1:1", "WindowsTerminal").facts.file, "App.jsx");
  const m = route("Priya 10:42 AM\nHey! Can we meet Friday at 4 to go over the launch? Should take 30 min", "slack");
  assert.equal(m.type, "MEETING");
  assert.ok(m.facts.start);
  assert.equal(route("Create account\nFirst name\nLast name\nEmail address\nPhone number\nCompany\nSign up", "chrome").type, "FORM");
  assert.equal(route("Item\tQty\tPrice\nApples\t3\t$4.50\nPears\t2\t$3.10\nTotal\t5\t$7.60", "AcroRd32").type, "TABLE");
  const prose = Array(12).fill("The mitochondria regulate cellular energy through oxidative phosphorylation. Researchers found the effect persists in older cells.").join(" ");
  assert.equal(route(prose, "chrome").type, "ARTICLE");
  assert.equal(route("import pandas as pd\ndef load(path):\n    df = pd.read_csv(path)\n    return df.dropna()\nclass Loader:\n    pass", "Code").type, "CODE");
  assert.equal(route("Hi Sam,\nThanks for the update. Could you send the report by Monday?\nRegards,\nAna", "outlook").type, "MESSAGE");
});

test("cross-window stitcher links a message to a recent crash", () => {
  const crash = { id: "a", time: Date.now() - 60000, app: "Code", type: "STACK_TRACE", text: TRACE, facts: { error: "KeyError" } };
  const r = route("Hey team, checkout is failing for some users. Any idea?\nReply", "slack", [crash]);
  assert.equal(r.type, "MESSAGE");
  assert.equal(r.chips[0].id, "stitch");
  assert.match(r.link.banner, /KeyError/);
  assert.equal(announce(r).includes("KeyError"), true);
  const stale = { ...crash, time: Date.now() - 30 * 60000 };
  assert.equal(route("Hey team, any idea?\nReply", "slack", [stale]).link, null);
});

test("meeting parser understands common phrasings", () => {
  const now = new Date(2026, 11, 16, 10, 0); // Wed 16 Dec 2026, 10:00
  assert.equal(meeting("let's meet Friday at 4", now).start, "2026-12-18T16:00");
  assert.equal(meeting("tomorrow 3:30pm for 45 min", now).start, "2026-12-17T15:30");
  assert.equal(meeting("tomorrow 3:30pm for 45 min", now).minutes, 45);
  assert.equal(meeting("call at 9am", now).start, "2026-12-17T09:00");
  assert.equal(meeting("sync on Dec 20 at 2pm for an hour", now).start, "2026-12-20T14:00");
  assert.equal(meeting("sync on Dec 20 at 2pm for an hour", now).minutes, 60);
  assert.equal(meeting("Wednesday at 11", now).start, "2026-12-16T11:00");
  assert.equal(meeting("nothing to see, 42 items", now), null);
});

test("time-machine search finds the API limit table from 20 minutes ago", () => {
  const now = Date.now();
  const items = [
    { id: "1", time: now - 2 * 60000, app: "chrome", type: "ARTICLE", text: "Weather today is sunny" },
    { id: "2", time: now - 21 * 60000, app: "chrome", type: "TABLE", label: "table", text: "Plan\tAPI limit\tPrice\nFree\t60 requests/min\t$0\nPro\t600 requests/min\t$20" },
    { id: "3", time: now - 26 * 3600000, app: "Code", type: "TABLE", text: "rate limit table for api v1" },
  ];
  const hits = search(items, "Where was that API limit table I saw 20 minutes ago?", now);
  assert.equal(hits[0].id, "2");
  assert.ok(hits[0].hits.includes("limit"));
  assert.ok(timeWindow("an hour ago", now));
  assert.equal(search(items, "", now).length, 3);
});

test("concept graph links related captures", () => {
  const g = graph([
    { id: "a", app: "Code", type: "STACK_TRACE", text: "KeyError price checkout cart.py total" },
    { id: "b", app: "chrome", type: "ARTICLE", text: "Python dict KeyError checkout handling missing price" },
    { id: "c", app: "spotify", type: "TEXT", text: "Playlist chill evening jazz" },
  ]);
  assert.equal(g.nodes.length, 3);
  assert.ok(g.edges.some((e) => [e.a, e.b].sort().join() === "a,b"));
  assert.ok(!g.edges.some((e) => e.a === "c" || e.b === "c"));
});

test("table ripper builds safe CSV and JSON", () => {
  const rows = table("Item\tQty\tPrice\nApples\t3\t$4.50\n=HYPERLINK(1)\t1\t-2");
  assert.ok(regular(rows));
  const out = csv(rows);
  assert.match(out, /'=HYPERLINK/);
  assert.match(out, /,-2$/);
  assert.deepEqual(json(rows)[0], { Item: "Apples", Qty: "3", Price: "$4.50" });
  assert.throws(() => table("just words"));
});

test("hold-to-whisper commands", () => {
  assert.deepEqual(parseCommand("Translate to Telugu"), { action: "translate", language: "Telugu" });
  assert.deepEqual(parseCommand("Hey Lucía, make it shorter."), { action: "shorter" });
  assert.equal(parseCommand("summarize this").action, "summarize");
  assert.equal(parseCommand("draft a reply").action, "reply");
  assert.equal(parseCommand("what's wrong here?").action, "diagnose");
  assert.equal(parseCommand("cancel").action, "dismiss");
  assert.deepEqual(parseCommand("find the api limit table"), { action: "search", query: "the api limit table" });
  assert.equal(parseCommand("who sent this email?").action, "ask");
});

test("fast path gives instant patches", () => {
  assert.equal(terminalPatch("ModuleNotFoundError: No module named 'cv2'").command, "pip install opencv-python");
  assert.equal(terminalPatch("Error: Cannot find module 'express'").command, "npm install express");
  const d = diagnosis({ error: "KeyError", file: "cart.py", line: 24, message: "'price'" }, TRACE);
  assert.match(d.summary, /KeyError in cart\.py, line 24/);
  assert.match(d.code.code, /item\.get\("price"\)/);
});

test("OCR layout keeps rows and columns", () => {
  const text = reconstruct([
    { text: "Price", x: 300, y: 10, width: 50, height: 14 },
    { text: "Item", x: 10, y: 11, width: 40, height: 14 },
    { text: "Apples", x: 10, y: 40, width: 60, height: 14 },
    { text: "$4.50", x: 300, y: 41, width: 50, height: 14 },
  ]);
  assert.equal(text, "Item\tPrice\nApples\t$4.50");
});

test("composio previews and simulation never call the network", async () => {
  const original = global.fetch;
  global.fetch = () => assert.fail("network called in simulation");
  try {
    const plan = { kind: "event", title: "Launch sync", start: "2030-01-04T16:00", minutes: 90, email: "" };
    const p = composio.preview(plan);
    assert.equal(p.slug, "GOOGLECALENDAR_CREATE_EVENT");
    assert.equal(p.args.event_duration_hour, 1);
    assert.equal(p.args.event_duration_minutes, 30);
    assert.equal(p.args.send_updates, "none");
    const done = await composio.publish({ simulate: true }, plan);
    assert.ok(done.simulated);
    assert.equal((await composio.freeBusy({ simulate: true }, plan.start, 30)).free, true);
    assert.equal(composio.preview({ kind: "issue", owner: "o", repo: "r", title: "t", body: "b" }).slug, "GITHUB_CREATE_AN_ISSUE");
  } finally {
    global.fetch = original;
  }
});

test("composio real call shape", async () => {
  const original = global.fetch;
  const calls = [];
  global.fetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body), key: init.headers["x-api-key"] });
    return { ok: true, status: 200, json: async () => ({ successful: true, data: { number: 7, html_url: "https://github.com/o/r/issues/7" } }) };
  };
  try {
    const done = await composio.publish({ simulate: false, composioKey: "k", composioUser: "u" }, { kind: "issue", owner: "o", repo: "r", title: "t", body: "b" });
    assert.equal(done.undo.number, 7);
    assert.match(calls[0].url, /tools\/execute\/GITHUB_CREATE_AN_ISSUE$/);
    assert.equal(calls[0].body.user_id, "u");
    assert.equal(calls[0].key, "k");
  } finally {
    global.fetch = original;
  }
});

test("docs explainer picks the right reference", () => {
  assert.equal(docs.pick("pandas", "import pandas as pd"), "pypi");
  assert.equal(docs.pick("express", "const x = require('express')"), "npm");
  assert.equal(docs.pick("curl --retry"), "cli");
  assert.equal(docs.pick("Fourier transform"), "wikipedia");
  assert.equal(docs.term("ModuleNotFoundError: No module named 'x'\nimport numpy as np"), "numpy");
  assert.equal(docs.term(TRACE), "KeyError");
});

test("model output cleanup strips preambles", () => {
  assert.equal(llm.clean("Here's a reply:\nSounds good!"), "Sounds good!");
  assert.equal(llm.clean('"Quoted reply"'), "Quoted reply");
});

test("a chat timestamp is not a meeting; chat apps in a browser tab are messages", () => {
  const slack = route("Maya 10:42 AM\nHey, checkout is failing for some users right now. Any idea what's going on?", "chrome", [], "checkout (Channel) - Acme - Slack");
  assert.equal(slack.type, "MESSAGE");
  const invite = route("Demo review\nThursday, December 17 · 4:00 – 4:30pm\nGoogle Meet joining info", "chrome", [], "Google Calendar");
  assert.equal(invite.type, "MEETING");
});

test("stitcher links two windows of the same process, but never a window to itself", () => {
  const trace = { id: "t1", type: "STACK_TRACE", app: "chrome", title: "Colab - cart.ipynb", time: Date.now() - 60000, facts: { error: "KeyError" }, text: "KeyError: 'price'" };
  const gmail = route("Hi Maya,\nthe checkout is failing for some users.\nThanks", "chrome", [trace], "Inbox - Gmail");
  assert.equal(gmail.chips[0].id, "stitch");
  const same = route("Hi Maya,\nthe checkout is failing for some users.\nThanks", "chrome", [trace], "Colab - cart.ipynb");
  assert.notEqual(same.chips[0].id, "stitch");
});

test("layout keeps table cells apart and phrases together (GPU OCR boxes)", () => {
  const boxes = [{"x":43,"y":23,"width":49,"height":37,"text":"Plan"},{"x":136,"y":23,"width":100,"height":35,"text":"API limit"},{"x":281,"y":23,"width":67,"height":36,"text":"Price"},{"x":42,"y":78,"width":57,"height":37,"text":"Free"},{"x":135,"y":78,"width":86,"height":36,"text":"60/min"},{"x":286,"y":76,"width":27,"height":41,"text":"$0"}];
  assert.equal(reconstruct(boxes), "Plan\tAPI limit\tPrice\nFree\t60/min\t$0");
});

test("Windows OCR segments split at one monospace space stay one line; frames survive tabs", () => {
  const boxes = [
    { text: 'File "C:\\shop\\cart.py",', x: 28, y: 60, width: 290, height: 24 },
    { text: "line 24,", x: 331, y: 60, width: 96, height: 24 },
    { text: "in total", x: 440, y: 60, width: 96, height: 24 },
  ];
  assert.equal(reconstruct(boxes, "Windows OCR"), 'File "C:\\shop\\cart.py", line 24, in total');
  const r = route('Traceback (most recent call last):\nFile "C:\\shop\\cart.py",\tline 24,\tin total\nKeyError: \'price\'', "code", [], "cart.py");
  assert.equal(r.facts.file, "cart.py");
  assert.equal(r.facts.line, 24);
});

test("exception names split by OCR are recovered", () => {
  const r = route('Traceback (most recent call last) :\nFile "C:\\shop\\cart.py", line 24,\tin total\nreturn item[ "price"]\nKe Error: \'price\'', "notepad", [], "crash - Notepad");
  assert.equal(r.type, "STACK_TRACE");
  assert.equal(r.facts.error, "KeyError");
  assert.equal(r.facts.message, "'price'");
  assert.equal(r.facts.file, "cart.py");
});

test("fast-path patch works from recovered OCR facts", () => {
  const text = 'Traceback (most recent call last) :\nFile "C:\\shop\\cart.py", line 24,\tin total\nreturn item[ "price"]\nKe Error: \'price\'';
  const r = route(text, "notepad", [], "crash - Notepad");
  const d = diagnosis(r.facts, text);
  assert.match(d.summary, /KeyError in cart\.py, line 24/);
  assert.match(d.code.code, /item\.get\("price"\)/);
});

test("cross-window stitcher ignores repeated same-window captures and matches stemmed concepts", () => {
  const now = Date.now();
  const prev = [
    { id: "s1", time: now - 10000, app: "chrome", title: "Slack | #deploy", type: "MESSAGE", text: "deploying checkout service" },
    { id: "s2", time: now - 20000, app: "chrome", title: "Slack | #deploy", type: "MESSAGE", text: "deploying checkout service" },
    { id: "s3", time: now - 30000, app: "chrome", title: "Slack | #deploy", type: "MESSAGE", text: "deploying checkout service" },
    { id: "s4", time: now - 40000, app: "chrome", title: "Slack | #deploy", type: "MESSAGE", text: "deploying checkout service" },
    { id: "s5", time: now - 50000, app: "chrome", title: "Slack | #deploy", type: "MESSAGE", text: "deploying checkout service" },
    { id: "crash", time: now - 90000, app: "Code", title: "cart.py", type: "STACK_TRACE", text: TRACE, facts: { error: "KeyError", file: "cart.py" } },
  ];
  const r = route("Hey team, checkout is failing again. Any update?\nReply", "chrome", prev, "Slack | #deploy", now);
  assert.equal(r.chips[0].id, "stitch");
  assert.equal(r.link.id, "crash");

  const doc = { id: "d1", time: now - 60000, app: "chrome", title: "Stripe Checkout Docs", type: "ARTICLE", text: "Configure checkout webhooks and pricing tiers." };
  const note = route("Checking checkout webhook pricing config", "Code", [doc], "payments.js", now);
  assert.ok(note.link, "links related captures via stemmed concepts");
  assert.equal(note.link.id, "d1");
});

test("concept graph preserves explicit stitch links and search handles bare type/short terms", () => {
  const g = graph([
    { id: "m1", app: "slack", type: "MESSAGE", text: "Hey team, checkout is failing right now", link: { id: "c1", error: "KeyError" } },
    { id: "c1", app: "Code", type: "STACK_TRACE", text: TRACE, facts: { error: "KeyError", file: "cart.py" } },
  ]);
  assert.ok(g.edges.some((e) => [e.a, e.b].sort().join() === "c1,m1" && e.label === "KeyError"));

  const now = Date.now();
  const items = [
    { id: "t1", time: now - 60000, app: "chrome", title: "Pricing", type: "TABLE", label: "table", text: "Plan\tPrice\nPro\t$20" },
    { id: "a1", time: now - 30000, app: "chrome", title: "News", type: "ARTICLE", label: "dense article", text: "Local weather forecast sunny" },
  ];
  const hits = search(items, "table", now);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].id, "t1");
  assert.equal(hits[0].title, "Pricing");
});

test("store persists immediately and deduplicates identical back-to-back captures", () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const { Store } = require("../src/main/store");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lucia-store-"));
  const fakeCrypto = { isEncryptionAvailable: () => false };
  try {
    const s1 = new Store(dir, fakeCrypto);
    const now = Date.now();
    s1.addItem({ id: "1", time: now, app: "Code", title: "app.js", area: false, text: "console.log(1)" });
    s1.addItem({ id: "2", time: now + 5000, app: "Code", title: "app.js", area: false, text: "console.log(1)" });
    s1.addItem({ id: "3", time: now + 8000, app: "chrome", title: "Docs", area: false, text: "API docs" });
    assert.equal(s1.items.length, 2);
    const s2 = new Store(dir, fakeCrypto);
    assert.equal(s2.items.length, 2);
    assert.equal(s2.items[0].id, "3");
    assert.equal(s2.items[1].id, "1");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("llm.clean strips chatty preambles, role labels and smart quotes", () => {
  assert.equal(llm.clean("Sure! Here is a casual reply:\n“sounds good, see you at 4”"), "sounds good, see you at 4");
  assert.equal(llm.clean("Reply: on my way in 5"), "on my way in 5");
  assert.equal(llm.clean("Draft reply: Let's push it to Thursday."), "Let's push it to Thursday.");
});

test("hold-to-whisper recognizes direct typing commands", () => {
  assert.equal(parseCommand("type it").action, "type");
  assert.equal(parseCommand("paste it in").action, "type");
  assert.equal(parseCommand("insert this").action, "type");
});

test("agent.typeIntoApp pastes into source window and restores previous text clipboard", async () => {
  const { Agent } = require("../src/main/agent");
  let clip = "previous clipboard";
  const pasted = [];
  const logs = [];
  const toasts = [];
  const clipboard = {
    read: async () => [{ types: ["text/plain"] }],
    readText: async () => clip,
    writeText: async (v) => { clip = v; },
  };
  const worker = {
    run: async (op, req) => {
      pasted.push({ op, req, clipboardDuringPaste: clip });
      return { pasted: true, app: "WhatsApp" };
    },
  };
  const store = { settings: { block: [] }, log: (a, d) => logs.push({ a, d }) };
  const ui = { toast: (m) => toasts.push(m), show: () => {} };
  const agent = new Agent({ store, worker, ui, clipboard, speaker: () => {}, ears: {}, isOwnWindow: () => false });
  agent.source = { handle: 12345, app: "WhatsApp" };
  await agent.typeIntoApp("on my way!");
  assert.equal(pasted.length, 1);
  assert.equal(pasted[0].op, "paste");
  assert.equal(pasted[0].clipboardDuringPaste, "on my way!");
  assert.equal(clip, "previous clipboard", "restores prior text clipboard");
  assert.equal(toasts[0], "Typed into WhatsApp");
  assert.equal(logs[0].a, "Typed into WhatsApp");
});

test("firstSentence avoids mid-word truncation and handles bulleted lists cleanly", () => {
  assert.equal(firstSentence("• First bullet without period\n• Second bullet"), "First bullet without period");
  const long = "word ".repeat(80).trim();
  const out = firstSentence(long, 120);
  assert.ok(out.length <= 121);
  assert.ok(out.endsWith("word."), "trims on a word boundary: " + out);
});

test("old stack trace never hijacks unrelated articles, plain text, or casual chats", () => {
  const now = Date.now();
  const crash = { id: "c1", time: now - 120000, app: "Code", title: "cart.py", type: "STACK_TRACE", text: TRACE, facts: { error: "KeyError", file: "cart.py" } };
  const article = route(
    Array(18).fill("Photosynthesis converts sunlight into chemical energy inside plant chloroplasts.").join(" "),
    "chrome",
    [crash],
    "Wikipedia - Photosynthesis",
    now,
  );
  assert.equal(article.type, "ARTICLE");
  assert.notEqual(article.chips[0].id, "stitch");
  assert.equal(article.link, null);

  const plain = route("Buy milk, eggs, and coffee beans on the way home.", "notepad", [crash], "notes.txt", now);
  assert.equal(plain.type, "TEXT");
  assert.notEqual(plain.chips[0].id, "stitch");
  assert.equal(plain.link, null);

  const casualChat = route("Maya 10:42 AM\nHey! Wanna grab biryani after the demo?\nReply", "whatsapp", [crash], "WhatsApp", now);
  assert.equal(casualChat.type, "MESSAGE");
  assert.notEqual(casualChat.chips[0].id, "stitch");
  assert.equal(casualChat.link, null);

  const instantCompose = route("Hi team,\nReply", "chrome", [{ ...crash, time: now - 15000 }], "Inbox - Gmail", now);
  assert.equal(instantCompose.type, "MESSAGE");
  assert.equal(instantCompose.chips[0].id, "stitch");
});

test("default model is llama3.2:3b across store and llm service", () => {
  const { DEFAULTS } = require("../src/main/store");
  assert.equal(DEFAULTS.model, "llama3.2:3b");
  assert.equal(llm.model, "llama3.2:3b");
});

test("captureActive, listenFromButton, and snip always target the current screen and exclude Lucia windows", async () => {
  const { Agent } = require("../src/main/agent");
  const calls = [];
  let screenNo = 0;
  const screens = [
    { handle: 101, stamp: "s1", app: "Code", title: "app.py", width: 800, height: 600, grabMs: 10, ocr: { backend: "Windows OCR", ms: 20, lines: [{ x: 0, y: 0, width: 300, height: 20, text: "def first_screen(): pass" }] } },
    { handle: 202, stamp: "s2", app: "chrome", title: "Pricing Table", width: 800, height: 600, grabMs: 10, ocr: { backend: "Windows OCR", ms: 20, lines: [{ x: 0, y: 0, width: 100, height: 20, text: "Plan" }, { x: 200, y: 0, width: 100, height: 20, text: "Price" }, { x: 0, y: 40, width: 100, height: 20, text: "Pro" }, { x: 200, y: 40, width: 100, height: 20, text: "$20" }] } },
  ];
  const items = [];
  const store = { settings: { ocr: "Auto", block: [], speak: false, announce: false }, items, addItem: (i) => items.unshift(i), log: () => {} };
  const worker = {
    run: async (op, req) => {
      calls.push({ op, req });
      if (op === "capture") return screens[Math.min(screenNo++, screens.length - 1)];
      if (op === "target") return { handle: 202, stamp: "s2", app: "chrome", title: "Pricing Table", x: 0, y: 0, width: 800, height: 600, blocked: false };
      return {};
    },
  };
  const ui = { show: () => {}, hide: () => {}, toast: () => {}, snip: async () => {} };
  const ears = { start: () => {}, stop: () => {} };
  const agent = new Agent({ store, worker, ui, clipboard: {}, speaker: () => {}, ears, getOwnHandles: () => [999], isOwnWindow: (h) => Number(h) === 999 });

  await agent.captureActive();
  assert.equal(agent.current.app, "Code");
  assert.deepEqual(calls[0].req.ignore, [999]);

  // Clicking mic button must capture the NEW screen (chrome), not stay stuck on Code
  await agent.listenFromButton();
  await agent.capturing;
  assert.equal(agent.current.app, "chrome");
  assert.equal(agent.current.title, "Pricing Table");

  // Clicking snip icon must NOT pass stale handle 101 or 202
  await agent.act("snip");
  const targetCall = calls.find((c) => c.op === "target");
  assert.equal(targetCall.req.handle, null);
  assert.deepEqual(targetCall.req.ignore, [999]);

  // Tapping Ctrl+Shift when Lucia's own window had focus must clear handle and capture behind Lucia
  await agent.onTap(999);
  const lastCap = calls.filter((c) => c.op === "capture").pop();
  assert.equal(lastCap.req.handle, null);
});

test("hybrid cloud LLM streams from Gemini/Groq, redacts secrets locally first, strips <think>, and falls back on 429", async () => {
  const originalFetch = global.fetch;
  const sentBodies = [];
  const sseChunks = [
    'data: {"choices":[{"delta":{"content":"<think>internal</think>Sounds "}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"good, see you at 4!"}}]}\n\n',
    'data: [DONE]\n\n',
  ];
  const makeStream = (chunks) =>
    new ReadableStream({
      start(controller) {
        for (const c of chunks) controller.enqueue(new TextEncoder().encode(c));
        controller.close();
      },
    });
  try {
    // 1) Cloud streaming + defense-in-depth local redaction + <think> stripping
    llm.configure({ llmProvider: "gemini", llmKey: "AIzaTestKey1234567890", cloudModel: "gemini-3.8-flash", model: "llama3.2:3b" });
    global.fetch = async (url, init) => {
      sentBodies.push({ url, headers: init.headers, body: JSON.parse(init.body) });
      return { ok: true, status: 200, body: makeStream(sseChunks) };
    };
    const tokens = [];
    const ans = await llm.run("reply", 'Hey, api_key = "sk-proj-secret1234567890" can we meet at 4?', {
      app: "WhatsApp",
      title: "Maya",
      onToken: (t) => tokens.push(t),
    });
    assert.equal(ans, "Sounds good, see you at 4!");
    assert.ok(tokens.length >= 1);
    assert.match(sentBodies[0].url, /generativelanguage\.googleapis\.com\/v1beta\/openai\/chat\/completions$/);
    assert.equal(sentBodies[0].headers.authorization, "Bearer AIzaTestKey1234567890");
    assert.doesNotMatch(JSON.stringify(sentBodies[0].body), /sk-proj-secret1234567890/, "never sends unredacted secret to cloud");

    // 2) Cloud 429 falls back automatically to local Ollama
    let callIdx = 0;
    global.fetch = async (url) => {
      callIdx++;
      if (callIdx === 1) {
        assert.match(url, /generativelanguage\.googleapis\.com/);
        return { ok: false, status: 429, json: async () => ({ error: { message: "rate limited" } }) };
      }
      assert.match(url, /127\.0\.0\.1:11434\/api\/chat/);
      return {
        ok: true,
        status: 200,
        body: makeStream(['{"message":{"content":"Fallback reply works."}}\n']),
      };
    };
    const fb = await llm.run("short", "Hey you free?");
    assert.equal(fb, "Fallback reply works.");

    // 3) Bad API key (401) surfaces clear actionable error instead of silently hiding it
    global.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: { message: "bad key" } }) });
    await assert.rejects(() => llm.run("short", "Hey"), /API key rejected \(401\)/);
  } finally {
    global.fetch = originalFetch;
    llm.configure({ llmProvider: "ollama", llmKey: "", cloudModel: "gemini-3.8-flash", model: "llama3.2:3b" });
  }
});
