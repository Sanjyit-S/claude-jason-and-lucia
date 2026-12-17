"use strict";
// Live doc-grounded explainer: fetches real documentation for a term instead of guessing.
// Only the short lookup term leaves the machine, never the captured screen.
const { redact } = require("../core/redact");

const UA = { "User-Agent": "Lucia-desktop/1.0 (local co-pilot)" };

async function get(url, signal, asText = false) {
  const res = await fetch(url, { signal, headers: UA, redirect: "follow" });
  if (!res.ok) throw Error("not found");
  return asText ? res.text() : res.json();
}

// Pick the best public reference for what was captured.
function pick(term, context = "") {
  const t = term.trim();
  if (/^[a-z0-9][\w-]*\s+--?[\w-]+/i.test(t)) return "cli";
  if (/\b(pip install|import |from \w+ import|\.py\b|python)\b/i.test(context + " " + t)) return "pypi";
  if (/\bnpm\b|require\(|import .* from ['"]|node_modules|\.m?js\b|\.tsx?\b/i.test(context + " " + t)) return "npm";
  if (/^(?:Array|Object|Promise|fetch|addEventListener|querySelector|flex|grid|<\w+>|::?\w+|@media)/.test(t) || /\b(css|html|dom|javascript)\b/i.test(context)) return "mdn";
  return "wikipedia";
}

function term(text) {
  const t = String(text || "");
  const imp = t.match(/(?:pip install|npm (?:i|install)|import|from|require\(['"])\s*([@\w./-]+)/);
  if (imp) return imp[1].replace(/['")]/g, "");
  const flag = t.match(/\b([a-z][\w-]+)\s+(--?[a-z][\w-]+)/);
  if (flag && /^(git|curl|ls|grep|find|tar|ssh|docker|npm|pip|python|node|kubectl|rsync|chmod|sed|awk)$/.test(flag[1])) return flag[1] + " " + flag[2];
  const error = t.match(/\b([A-Z]\w*(?:Error|Exception))\b/);
  if (error) return error[1];
  const first = t.split("\n").map((l) => l.trim()).find((l) => l.length > 2 && l.length < 80);
  return (first || t).slice(0, 60);
}

async function lookup(provider, query, signal) {
  query = String(query || "").trim();
  if (!query || query.length > 100 || redact(query).count) throw Error("Use a short public term (no private data).");
  const id = encodeURIComponent(query);
  if (provider === "pypi") {
    const { info } = await get(`https://pypi.org/pypi/${encodeURIComponent(query.split(/[.\s]/)[0])}/json`, signal);
    return { source: "PyPI", title: `${info.name} ${info.version}`, text: info.summary + "\n" + String(info.description || "").replace(/[#*`>]/g, "").slice(0, 1800), url: info.project_url || info.package_url };
  }
  if (provider === "npm") {
    const data = await get(`https://registry.npmjs.org/${query.split(/\s/)[0]}/latest`, signal);
    return { source: "npm", title: `${data.name} ${data.version}`, text: data.description || "", url: `https://www.npmjs.com/package/${data.name}` };
  }
  if (provider === "mdn") {
    const data = await get(`https://developer.mozilla.org/api/v1/search?q=${id}&locale=en-US`, signal);
    const doc = data.documents?.[0];
    if (!doc) throw Error("not found");
    return { source: "MDN", title: doc.title, text: doc.summary, url: "https://developer.mozilla.org" + doc.mdn_url };
  }
  if (provider === "cli") {
    const [cmd, flag] = query.split(/\s+/);
    if (!/^[a-z0-9-]+$/.test(cmd) || !flag) throw Error("Use a command and flag, e.g. curl --retry.");
    const url = `https://man7.org/linux/man-pages/man1/${cmd}.1.html`;
    const plain = (await get(url, signal, true)).replace(/<[^>]+>/g, " ").replace(/&\w+;/g, " ").replace(/\s+/g, " ");
    const at = plain.indexOf(flag);
    if (at < 0) throw Error("Flag not in the manual.");
    return { source: "man7", title: `${cmd} ${flag}`, text: plain.slice(at, at + 600), url };
  }
  const search = await get(`https://en.wikipedia.org/w/api.php?action=query&format=json&list=search&srlimit=1&srsearch=${id}`, signal);
  const hit = search.query?.search?.[0];
  if (!hit) throw Error("not found");
  const page = Object.values((await get(`https://en.wikipedia.org/w/api.php?action=query&format=json&redirects=1&prop=extracts&exintro=1&explaintext=1&exsentences=4&pageids=${hit.pageid}`, signal)).query.pages)[0];
  return { source: "Wikipedia", title: page.title, text: page.extract, url: `https://en.wikipedia.org/?curid=${page.pageid}` };
}

async function fetchDocs(query, context, signal, provider) {
  const order = [provider || pick(query, context), "wikipedia"].filter((p, i, a) => a.indexOf(p) === i);
  let last;
  for (const p of order) {
    try {
      return await lookup(p, query, signal);
    } catch (error) {
      if (signal?.aborted) throw error;
      last = error;
    }
  }
  throw Error(`No documentation found for “${query}”${last ? "" : ""}.`);
}

module.exports = { fetchDocs, pick, term, lookup };
