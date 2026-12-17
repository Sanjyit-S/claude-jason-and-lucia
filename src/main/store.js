"use strict";
// Local memory, encrypted with Windows user credentials (Electron safeStorage / DPAPI).
// Holds capture text (already redacted), settings, profile and the action audit trail.
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const DEFAULTS = {
  voice: "Lucía",
  speed: 1.0,
  speak: true,
  announce: true,
  glass: "frosted",
  optics: {},
  ocr: "Auto",
  llmProvider: "ollama",
  llmKey: "",
  cloudModel: "gemini-3.8-flash",
  model: "llama3.2:3b",
  holdMs: 1000,
  block: [],
  profile: {},
  composioKey: "",
  composioUser: "",
  simulate: true,
  repo: "Sanjyit-S/jason-and-lucia",
  sheet: "",
  range: "Sheet1",
  launchAtLogin: false,
  paused: false,
};

class Store {
  constructor(dir, crypto) {
    this.file = path.join(dir, "lucia-memory.bin");
    this.crypto = crypto;
    this.db = { items: [], audit: [], settings: { ...DEFAULTS } };
    try {
      if (fs.existsSync(this.file)) {
        const raw = fs.readFileSync(this.file);
        let json;
        if (crypto.isEncryptionAvailable()) {
          try {
            json = crypto.decryptString(raw);
          } catch {
            json = raw.toString("utf8");
          }
        } else {
          json = raw.toString("utf8");
        }
        const data = JSON.parse(json);
        this.db = { items: data.items || [], audit: data.audit || [], settings: { ...DEFAULTS, ...(data.settings || {}) } };
      }
    } catch (error) {
      console.error("Memory unreadable, starting fresh:", error.message);
      try {
        fs.renameSync(this.file, this.file + ".corrupt-" + Date.now());
      } catch {}
    }
    this.timer = null;
  }
  get settings() {
    return this.db.settings;
  }
  get items() {
    return this.db.items;
  }
  get audit() {
    return this.db.audit;
  }
  save(now = false) {
    clearTimeout(this.timer);
    const write = () => {
      try {
        fs.mkdirSync(path.dirname(this.file), { recursive: true });
        const json = JSON.stringify(this.db);
        const data = this.crypto.isEncryptionAvailable() ? this.crypto.encryptString(json) : Buffer.from(json);
        const tmp = this.file + ".tmp";
        fs.writeFileSync(tmp, data);
        try {
          fs.renameSync(tmp, this.file);
        } catch {
          fs.writeFileSync(this.file, data);
          try { fs.unlinkSync(tmp); } catch {}
        }
      } catch (error) {
        console.error("Memory save failed:", error.message);
      }
    };
    if (now) write();
    else this.timer = setTimeout(write, 150);
  }
  addItem(item) {
    const top = this.db.items[0];
    const sameScreen =
      top &&
      item.time - top.time < 120000 &&
      top.app === item.app &&
      (top.title || "") === (item.title || "") &&
      !!top.area === !!item.area &&
      top.text === item.text;
    if (sameScreen) {
      this.db.items[0] = { ...item, id: top.id };
    } else {
      this.db.items.unshift(item);
      this.db.items = this.db.items.slice(0, 1500);
    }
    this.save(true);
  }
  log(action, detail = "", undo = null) {
    const entry = { id: randomUUID(), time: Date.now(), action, detail: String(detail).slice(0, 300), undo };
    this.db.audit.unshift(entry);
    this.db.audit = this.db.audit.slice(0, 500);
    this.save();
    return entry;
  }
  update(settings) {
    this.db.settings = { ...this.db.settings, ...settings };
    this.save();
  }
  clearHistory() {
    this.db.items = [];
    this.save(true);
  }
}

module.exports = { Store, DEFAULTS };
