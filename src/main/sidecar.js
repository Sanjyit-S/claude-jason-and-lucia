"use strict";
// Line-delimited JSON bridge to a helper process (PowerShell worker or Python sidecar).
const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");

const SAFE_ENV = ["SystemRoot", "PATH", "TEMP", "TMP", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "HOMEDRIVE", "HOMEPATH", "PATHEXT", "COMPUTERNAME", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE", "WINDIR", "ProgramData", "ProgramFiles", "ProgramFiles(x86)", "CommonProgramFiles"];

function env(extra = {}) {
  const out = {};
  for (const k of SAFE_ENV) if (process.env[k]) out[k] = process.env[k];
  return { ...out, PYTHONIOENCODING: "utf-8", ...extra };
}

function sidecar(name, command, args, { onEvent = () => {}, onLine, timeout = 20000, extraEnv } = {}) {
  let id = 0;
  let closed = false;
  let ready = false;
  const pending = new Map();
  const waiters = [];
  const proc = spawn(command, args, { windowsHide: true, env: env(extraEnv) });
  proc.stderr.on("data", (b) => {
    const text = b.toString().trim();
    if (text && !/FutureWarning|UserWarning|warnings.warn|^\s*$/.test(text)) console.error(`[${name}] ${text.slice(0, 400)}`);
  });
  createInterface({ input: proc.stdout }).on("line", (line) => {
    if (!ready && /^ready\b/.test(line)) {
      ready = true;
      waiters.splice(0).forEach((w) => w(true));
      return onEvent("ready", { detail: line.slice(6) });
    }
    if (onLine) return onLine(line);
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (message.event) {
      if (message.event === "ready" && !ready) {
        ready = true;
        waiters.splice(0).forEach((w) => w(true));
      }
      return onEvent(message.event, message);
    }
    const job = pending.get(message.id);
    if (!job) return;
    clearTimeout(job.timer);
    pending.delete(message.id);
    if (message.error) job.reject(Error(message.error));
    else job.resolve(message.data);
  });
  proc.stdin.on("error", () => {});
  proc.on("error", (error) => console.error(`[${name}] ${error.message}`));
  proc.once("exit", (code) => {
    closed = true;
    waiters.splice(0).forEach((w) => w(false));
    for (const job of pending.values()) {
      clearTimeout(job.timer);
      job.reject(Error(`${name} stopped. Restart Lucia.`));
    }
    pending.clear();
    onEvent("exit", { code });
  });
  return {
    name,
    get ready() {
      return ready && !closed;
    },
    get alive() {
      return !closed;
    },
    whenReady(ms = 60000) {
      if (ready) return Promise.resolve(!closed);
      if (closed) return Promise.resolve(false);
      return new Promise((resolve) => {
        waiters.push(resolve);
        setTimeout(() => resolve(false), ms);
      });
    },
    send(message) {
      if (!closed) proc.stdin.write(JSON.stringify(message) + "\n");
    },
    run(op, data = {}, ms = timeout) {
      return new Promise((resolve, reject) => {
        if (closed) return reject(Error(`${name} unavailable. Restart Lucia.`));
        const ticket = ++id;
        const timer = setTimeout(() => {
          pending.delete(ticket);
          reject(Error("Windows took too long. Try again."));
        }, ms);
        pending.set(ticket, { resolve, reject, timer });
        proc.stdin.write(JSON.stringify({ ...data, id: ticket, op }) + "\n");
      });
    },
    stop() {
      closed = true;
      try {
        proc.kill();
      } catch {}
    },
  };
}

module.exports = { sidecar, env };
