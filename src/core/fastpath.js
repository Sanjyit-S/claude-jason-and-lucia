"use strict";
// Hybrid local-first fast path: answers that need no model at all, shown in milliseconds.
// The local model then refines them when deeper reasoning helps.

function terminalPatch(text, facts = {}) {
  let m;
  if ((m = text.match(/ModuleNotFoundError: No module named ['"]([\w.-]+)['"]/))) {
    const pkg = { cv2: "opencv-python", PIL: "pillow", sklearn: "scikit-learn", yaml: "pyyaml", bs4: "beautifulsoup4", dotenv: "python-dotenv" }[m[1].split(".")[0]] || m[1].split(".")[0];
    return { command: `pip install ${pkg}`, why: `Python cannot import ${m[1]}.` };
  }
  if ((m = text.match(/Cannot find module ['"]([@\w/.-]+)['"]/)) && !m[1].startsWith(".")) {
    const pkg = m[1].startsWith("@") ? m[1].split("/").slice(0, 2).join("/") : m[1].split("/")[0];
    return { command: `npm install ${pkg}`, why: `Node cannot resolve ${m[1]}.` };
  }
  if ((m = text.match(/'([\w.-]+)' is not recognized as an internal or external command/))) return { command: `winget search ${m[1]}`, why: `${m[1]} is not installed or not on PATH.` };
  if ((m = text.match(/([\w.-]+): command not found/))) return { command: `winget search ${m[1]}`, why: `${m[1]} is not installed or not on PATH.` };
  if (/EADDRINUSE.*?:(\d+)/.test(text)) {
    const port = text.match(/EADDRINUSE.*?:(\d+)/)[1];
    return { command: `Get-NetTCPConnection -LocalPort ${port} | Select-Object OwningProcess`, why: `Port ${port} is already in use.` };
  }
  if (/npm ERR! code ERESOLVE/.test(text)) return { command: "npm install --legacy-peer-deps", why: "npm found conflicting peer dependencies." };
  if (/execution of scripts is disabled on this system/i.test(text)) return { command: "Set-ExecutionPolicy -Scope Process Bypass", why: "PowerShell blocks scripts for this session." };
  return null;
}

function codePatch(text) {
  let m;
  if ((m = text.match(/KeyError:\s*['"‘’]?([\w.-]+)['"‘’]?/))) {
    const key = m[1];
    const line = text.split("\n").find((l) => l.includes(key) && /\w+\s*\[\s*['"]/.test(l));
    const name = line?.match(/(\w+)\s*\[\s*['"]/)?.[1] || "data";
    return { code: `value = ${name}.get("${key}")\nif value is None:\n    raise ValueError("Missing required field: ${key}")`, why: `The dict has no "${key}" key.` };
  }
  if (/'NoneType' object has no attribute '(\w+)'/.test(text)) {
    const attr = text.match(/'NoneType' object has no attribute '(\w+)'/)[1];
    return { code: `if obj is None:\n    raise ValueError("Expected a value before reading .${attr}")`, why: `A value was None before .${attr} was read.` };
  }
  if ((m = text.match(/Cannot read propert(?:y|ies) of (undefined|null) \(reading '(\w+)'\)/))) return { code: `const value = obj?.${m[2]};`, why: `The object was ${m[1]} when .${m[2]} was read.` };
  if ((m = text.match(/NameError: name '(\w+)' is not defined/))) return { code: `# define or import ${m[1]} before use`, why: `${m[1]} is used before it exists.` };
  if (/ZeroDivisionError/.test(text)) return { code: "result = a / b if b else 0", why: "A value divided by zero." };
  if (/IndexError: list index out of range/.test(text)) return { code: "if i < len(items):\n    item = items[i]", why: "An index went past the end of a list." };
  return null;
}

function diagnosis(facts, text) {
  const where = facts.file ? `${facts.file}${facts.line ? ", line " + facts.line : ""}` : "the trace";
  const lines = [`${facts.error || "Error"} in ${where}${facts.message ? ": " + facts.message : ""}`];
  const terminal = terminalPatch(text, facts);
  // The router's facts carry the error name recovered from noisy OCR ("Ke Error" → KeyError).
  const code = codePatch(facts?.error && facts.message ? `${text}\n${facts.error}: ${facts.message}` : text);
  if (terminal) lines.push("Cause: " + terminal.why, "Fix: " + terminal.command);
  else if (code) lines.push("Cause: " + code.why);
  return { summary: lines.join("\n"), terminal, code };
}

module.exports = { terminalPatch, codePatch, diagnosis };
