"use strict";
// Table & chart-to-CSV ripper (deterministic part). Irregular layouts fall back to the local model.

function splitLine(line) {
  if (line.includes("\t")) return line.split("\t");
  if (/\|/.test(line)) return line.replace(/^\s*\||\|\s*$/g, "").split("|");
  if (/,/.test(line) && !/\d,\d{3}/.test(line)) return line.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((v) => v.replace(/^\s*"|"\s*$/g, "").replaceAll('""', '"'));
  return line.split(/\s{2,}/);
}

function table(text) {
  const lines = String(text || "")
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim() && !/^[\s|:+-]+$/.test(l));
  const rows = lines.map((l) => splitLine(l).map((c) => c.trim())).filter((r) => r.length > 1);
  if (rows.length < 2) throw Error("No columns detected. Snip just the table.");
  const width = Math.max(...rows.map((r) => r.length));
  return rows.map((r) => [...r, ...Array(width - r.length).fill("")]);
}

function regular(rows) {
  if (rows.length < 2) return false;
  const counts = rows.map((r) => r.filter((c) => c !== "").length);
  return counts.filter((c) => c === rows[0].length).length >= rows.length * 0.7;
}

// Spreadsheet-safe CSV: formula-looking cells are prefixed with ' so Excel/Sheets never execute them.
function csv(rows) {
  return rows
    .map((row) =>
      row
        .map((v) => {
          v = String(v ?? "");
          if (/^[=+@\-]/.test(v) && !/^-?\d+(?:[.,]\d+)?%?$/.test(v)) v = "'" + v;
          return /[",\r\n]/.test(v) ? '"' + v.replaceAll('"', '""') + '"' : v;
        })
        .join(","),
    )
    .join("\r\n");
}

function json(rows) {
  const [head, ...body] = rows;
  const keys = head.map((h, i) => h || "column" + (i + 1));
  if (new Set(keys).size === keys.length && body.length) return body.map((r) => Object.fromEntries(keys.map((k, i) => [k, r[i] ?? ""])));
  return rows;
}

module.exports = { table, csv, json, regular };
