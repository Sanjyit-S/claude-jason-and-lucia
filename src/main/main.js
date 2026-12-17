"use strict";
// Lucia — ambient screen-aware "second brain" co-pilot for Windows.
const { app, BrowserWindow, Tray, Menu, screen, clipboard, globalShortcut, nativeImage, ipcMain, safeStorage, dialog, shell } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const { sidecar } = require("./sidecar");
const { Store } = require("./store");
const { Agent } = require("./agent");
const llm = require("../services/llm");

const ROOT = path.join(__dirname, "..", "..");
const RENDERER = path.join(ROOT, "renderer");
const ICON = path.join(ROOT, "assets", "lucia.png");
const TEST = process.env.LUCIA_TEST === "1";

app.setName("Lucia");
app.setAppUserModelId("Lucia.CoPilot");
if (process.env.LUCIA_USER_DATA) app.setPath("userData", process.env.LUCIA_USER_DATA);
if (!TEST && !app.requestSingleInstanceLock()) app.quit();

let store, agent, worker, voice, ears, hud, snipWin, tray;
const pins = new Map(); // audit entry id -> BrowserWindow
let quitting = false;
let shown = false;
let hudFocusable = false;

// Electron's setFocusable(false) also deactivates the window and toggles its taskbar entry,
// which can hand the foreground to another app. Only touch it when the value really changes.
function setHudFocusable(value) {
  if (value === hudFocusable) return;
  hudFocusable = value;
  hud.setFocusable(value);
}
let dragStart = null;
let manualPosition = false;
let readyResolve;
const ready = new Promise((r) => (readyResolve = r));

// ------------------------------------------------------------------ windows
function makeWindow(kind, bounds, extra = {}) {
  const win = new BrowserWindow({
    ...bounds,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    movable: true,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    focusable: false,
    backgroundColor: "#00000000",
    icon: ICON,
    webPreferences: {
      preload: path.join(RENDERER, "preload.js"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      spellcheck: false,
    },
    ...extra,
  });
  win.setAlwaysOnTop(true, "screen-saver");
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.loadFile(path.join(RENDERER, "index.html"), { query: { kind } });
  return win;
}

const HUD_WIDTH = 560;
let hudHeight = 120;

function placeHud(atCursor) {
  if (manualPosition && !atCursor) return;
  const point = screen.getCursorScreenPoint();
  const work = screen.getDisplayNearestPoint(point).workArea;
  const x = Math.min(Math.max(work.x + 4, point.x + 14), work.x + work.width - HUD_WIDTH - 4);
  let y = point.y + 18;
  if (y + hudHeight > work.y + work.height) y = Math.max(work.y + 4, point.y - hudHeight - 12);
  hud.setBounds({ x: Math.round(x), y: Math.round(y), width: HUD_WIDTH, height: hudHeight });
  manualPosition = false;
}

function fitHud(height) {
  hudHeight = Math.max(80, Math.min(760, Math.ceil(height)));
  const b = hud.getBounds();
  const work = screen.getDisplayMatching(b).workArea;
  const y = Math.min(b.y, work.y + work.height - hudHeight - 4);
  hud.setBounds({ x: b.x, y: Math.max(work.y, y), width: HUD_WIDTH, height: hudHeight });
}

const ui = {
  show(view, { focus = false, atCursor = false } = {}) {
    if (!hud || hud.isDestroyed()) return;
    const s = store.settings;
    hud.webContents.send("view", { ...view, glass: s.glass, optics: s.optics, speak: s.speak, simulateMode: s.simulate });
    if (!shown || atCursor) placeHud(atCursor || !shown);
    setHudFocusable(!!focus);
    if (focus) {
      hud.show();
      hud.focus();
    } else if (!hud.isVisible()) hud.showInactive();
    hud.setAlwaysOnTop(true, "screen-saver");
    shown = true;
  },
  stream(text) {
    hud?.webContents.send("stream", text);
  },
  toast(text) {
    hud?.webContents.send("toast", text);
  },
  level(value) {
    hud?.webContents.send("level", value);
  },
  hide({ keepState = false } = {}) {
    if (!keepState) {
      agent?.controller.abort();
      voice?.send({ op: "stop" });
      if (!voice?.ready) worker?.run("speak", { text: "" }).catch(() => {});
      if (agent?.listening) {
        agent.listening = null;
        ears?.send({ op: "cancel" });
      }
    }
    if (hud && !hud.isDestroyed()) {
      hud.hide();
      setHudFocusable(false);
    }
    shown = false;
  },
  async snip(target) {
    if (snipWin && !snipWin.isDestroyed()) snipWin.close();
    const bounds = screen.screenToDipRect(null, { x: target.x, y: target.y, width: target.width, height: target.height });
    const win = makeWindow("snip", bounds, { focusable: true });
    snipWin = win;
    win.once("ready-to-show", () => {
      if (!win.isDestroyed()) {
        win.show();
        win.focus();
      }
    });
    win.on("closed", () => {
      if (snipWin === win) snipWin = null;
    });
  },
  pin(text, title, id) {
    const point = screen.getCursorScreenPoint();
    const win = makeWindow("pin", { x: point.x + 30, y: point.y + 30, width: 380, height: 260 });
    pins.set(id, win);
    win.webContents.once("did-finish-load", () => {
      win.webContents.send("view", { mode: "pin", text, title, id, glass: store.settings.glass, optics: store.settings.optics });
      win.showInactive();
      win.setAlwaysOnTop(true, "screen-saver");
    });
    win.on("closed", () => pins.delete(id));
  },
  unpin(id) {
    pins.get(id)?.close();
  },
  hasPin(id) {
    return pins.has(id) && !pins.get(id).isDestroyed();
  },
};

function speaker(text) {
  const s = store.settings;
  if (voice?.ready) voice.send({ op: "say", text, voice: s.voice, speed: s.speed });
  else worker?.run("speak", { text }).catch(() => {});
}

function ownHandles() {
  return [hud, snipWin, ...pins.values()].filter((w) => w && !w.isDestroyed()).map((w) => w.getNativeWindowHandle().readUInt32LE());
}

// ------------------------------------------------------------------ sidecars
function python(venv) {
  const exe = path.join(ROOT, venv, "Scripts", "python.exe");
  return fs.existsSync(exe) ? exe : null;
}

function startWorker() {
  const ps = path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const args = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(ROOT, "native", "worker.ps1"), "-HoldMs", String(store.settings.holdMs || 1000)];
  if (TEST) args.push("-FixturePid", String(process.pid));
  worker = sidecar("windows", ps, args, {
    timeout: 20000,
    onEvent(event, message) {
      if (event === "ready") return readyResolve?.();
      if (event === "tap") return agent.onTap(message.handle);
      if (event === "hold") return agent.onHold(message.handle);
      if (event === "release") return agent.onRelease();
      if (event === "hotkey-error") return ui.show({ mode: "error", text: "Ctrl + Shift could not be registered. Restart Lucia." });
      if (event === "exit" && !quitting) {
        console.error("Windows worker exited; restarting.");
        setTimeout(startWorker, 800);
      }
    },
  });
  if (agent) agent.worker = worker;
}

function startVoice() {
  const exe = python(".venv");
  if (!exe || !fs.existsSync(path.join(ROOT, "models", "kokoro.onnx"))) return;
  voice = sidecar("voice", exe, ["-X", "utf8", path.join(ROOT, "python", "voice.py")], {
    onEvent(event) {
      if (["speaking", "done"].includes(event)) hud?.webContents.send("speech", event);
      if (event === "exit" && !quitting) setTimeout(startVoice, 1500);
    },
  });
}

function startEars() {
  const exe = python(".venv");
  if (!exe) return;
  ears = sidecar("ears", exe, ["-X", "utf8", path.join(ROOT, "python", "ears.py")], {
    onEvent(event, message) {
      if (event === "level") return ui.level(message.value);
      if (event === "heard") return agent.onHeard(message.text);
      if (event === "error") {
        agent.listening = null;
        return ui.show({ mode: "error", text: "Microphone: " + message.error });
      }
      if (event === "exit" && !quitting) setTimeout(startEars, 1500);
    },
  });
}

const earsApi = {
  start(auto) {
    if (!ears?.ready) {
      agent.listening = null;
      ui.show({ mode: "error", text: "Voice input is still loading. Try again in a few seconds." });
      return;
    }
    ears.send({ op: "start", auto });
  },
  stop() {
    ears?.send({ op: "stop" });
  },
};

// ------------------------------------------------------------------ IPC
async function handle(event, message = {}) {
  const win = BrowserWindow.fromWebContents(event.sender);
  const { type } = message;
  if (win && win === snipWin) {
    if (type === "crop") {
      const b = snipWin.getContentBounds();
      const sx = agent.source.width / b.width;
      const sy = agent.source.height / b.height;
      const rect = { x: Math.round(message.x * sx), y: Math.round(message.y * sy), width: Math.round(message.width * sx), height: Math.round(message.height * sy) };
      snipWin.close();
      return agent.crop(rect);
    }
    if (type === "close") return snipWin.close();
    return;
  }
  for (const [id, pin] of pins) {
    if (pin === win) {
      if (type === "close") return pin.close();
      // Fit the window to the card: transparent space below it would still block clicks.
      if (type === "size") return pin.setBounds({ ...pin.getBounds(), height: Math.max(90, Math.min(640, Math.round(Number(message.height) || 0))) });
      if (type === "copy") return void clipboard.writeText(String(message.text || "")).catch(() => {});
      if (type === "drag-start") return (dragStart = { win: pin, pos: pin.getPosition() });
      if (type === "drag" && dragStart?.win === pin) return pin.setPosition(Math.round(dragStart.pos[0] + message.dx), Math.round(dragStart.pos[1] + message.dy));
      return;
    }
  }
  if (win !== hud) return;
  switch (type) {
    case "size":
      return fitHud(message.height);
    case "drag-start":
      dragStart = { win: hud, pos: hud.getPosition() };
      return;
    case "drag":
      if (dragStart?.win === hud) {
        hud.setPosition(Math.round(dragStart.pos[0] + message.dx), Math.round(dragStart.pos[1] + message.dy));
        manualPosition = true;
      }
      return;
    case "close":
      return ui.hide();
    case "act":
      return agent.act(message.action, message.options || {});
    case "confirm":
      return agent.confirm(message.token);
    case "undo":
      return agent.undo(message.id).catch((e) => ui.show({ mode: "error", text: e.message }));
    case "search":
      return require("../core/memory").search(store.items, message.query || "");
    case "save": {
      agent.saveSettings(message.settings || {});
      app.setLoginItemSettings({ openAtLogin: !!store.settings.launchAtLogin });
      ui.toast("Settings saved");
      return agent.showCapture();
    }
    case "test-voice":
      if (voice?.ready) voice.send({ op: "say", text: "Hi, I'm Lucía. Tap Control Shift whenever you need me.", voice: message.voice, speed: message.speed });
      else worker.run("speak", { text: "Hi, I'm Lucia." }).catch(() => {});
      return;
    case "clear-history":
      store.clearHistory();
      agent.current = null;
      store.log("Cleared capture history");
      return agent.showCapture();
    case "status":
      return { voice: !!voice?.ready, ears: !!ears?.ready, gpu: await worker.run("gpu").then((g) => g.ready).catch(() => false), llm: await llm.status() };
    case "open-url":
      if (/^https:\/\//.test(message.url)) shell.openExternal(message.url);
      return;
  }
}

// ------------------------------------------------------------------ lifecycle
async function start() {
  store = new Store(app.getPath("userData"), safeStorage);
  llm.setModel(store.settings.model);
  hud = makeWindow("hud", { width: HUD_WIDTH, height: hudHeight });
  hud.on("closed", () => (hud = null));
  startWorker();
  agent = new Agent({ store, worker, ui, clipboard, speaker, ears: earsApi, getOwnHandles: ownHandles, isOwnWindow: (h) => ownHandles().includes(Number(h)) });
  ipcMain.handle("lucia", (event, message) =>
    handle(event, message).catch((error) => {
      if (error.name !== "AbortError") ui.show({ mode: "error", text: error.message });
    }),
  );
  if (!TEST) {
    startVoice();
    startEars();
    llm.status().then((s) => s.ready && llm.warm());
  }
  const image = nativeImage.createFromPath(ICON).resize({ width: 32, height: 32 });
  tray = new Tray(image);
  tray.setToolTip("Lucia · tap Ctrl + Shift");
  const menu = () =>
    Menu.buildFromTemplate([
      { label: "Capture active window   Ctrl+Shift+L", click: () => agent.captureActive() },
      { label: "Show last capture", click: () => agent.showCapture() },
      { label: "Search captures   Ctrl+Shift+Space", click: () => agent.act("history") },
      { label: "Session graph", click: () => agent.act("graph") },
      { label: "Activity & undo", click: () => agent.act("activity") },
      { label: "Settings", click: () => agent.act("settings") },
      { type: "separator" },
      { label: store.settings.paused ? "Resume capture" : "Pause capture", click: () => { store.update({ paused: !store.settings.paused }); tray.setContextMenu(menu()); } },
      { label: "Quit Lucia", click: () => app.quit() },
    ]);
  tray.setContextMenu(menu());
  tray.on("click", () => agent.showCapture());
  globalShortcut.register("Control+Shift+Space", () => agent.act("history"));
  globalShortcut.register("Control+Shift+L", () => agent.captureActive());
  globalShortcut.register("Control+Alt+L", () => agent.captureActive());
  await ready;
  if (!TEST) {
    agent.showCapture();
    (voice ? voice.whenReady(5000) : Promise.resolve(false)).then(() => {
      if (!agent.current) agent.say("Hi, I'm Lucía. Tap Control Shift whenever you need me.");
    });
  }
}

app.on("second-instance", () => agent?.showCapture());
app.on("window-all-closed", (e) => e.preventDefault?.());
app.on("before-quit", () => {
  quitting = true;
  globalShortcut.unregisterAll();
  store?.save(true);
  for (const s of [worker, voice, ears]) s?.stop();
});

if (!TEST)
  app.whenReady().then(start).catch((error) => {
    dialog.showErrorBox("Lucia", error.stack || error.message);
    app.quit();
  });

module.exports = { start, ready, get agent() { return agent; }, get hud() { return hud; }, get store() { return store; }, get worker() { return worker; }, ui };
