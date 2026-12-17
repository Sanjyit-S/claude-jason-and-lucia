"use strict";
// Visual screen time-machine (local search over past captures) and the auto-linked concept graph.

const STOP = new Set(
  ("the and for are but not you all any can had her was one our out day get has him his how man new now old see two way who boy did its let put say she too use that this with from will then into your about have where what when were there would minutes minute hours hour just before ago table time after while seen show find please these click here more file home search view edit help lucia window settings copy text chrome open close save menu tools page back next sign also only than them they been some could their other which those very much like over such make made many most even well being same each " +
    "saw remember earlier yesterday today morning afternoon evening week last thing stuff where's whats").split(" "),
);

function concepts(text) {
  const words = String(text || "").toLowerCase().match(/[\p{L}_][\p{L}\d_+#.-]{2,}/gu) || [];
  const out = new Set();
  for (let w of words) {
    w = w.replace(/[.-]+$/, "");
    if (w.length < 3 || STOP.has(w) || /^\d/.test(w)) continue;
    out.add(w);
  }
  return [...out].slice(0, 400);
}

function stem(word) {
  return word.replace(/(?:ies|es|s|ing|ed)$/, "") || word;
}

// "20 minutes ago", "an hour ago", "yesterday", "this morning"
function timeWindow(query, now = Date.now()) {
  const q = query.toLowerCase();
  let m = q.match(/\b(\d+|an?|a few|half an)\s*(min\w*|hours?|hrs?|days?)\s*ago\b/);
  if (m) {
    const n = /few/.test(m[1]) ? 3 : /half/.test(m[1]) ? 0.5 : /^an?$/.test(m[1]) ? 1 : Number(m[1]);
    const unit = m[2].startsWith("min") ? 60000 : m[2].startsWith("d") ? 86400000 : 3600000;
    return { center: now - n * unit, spread: Math.max(5 * 60000, n * unit * 0.5), phrase: m[0] };
  }
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  if ((m = q.match(/\byesterday\b/))) return { center: +day - 43200000, spread: 43200000, phrase: m[0] };
  if ((m = q.match(/\bthis morning\b/))) return { center: +day + 9 * 3600000, spread: 3 * 3600000, phrase: m[0] };
  if ((m = q.match(/\b(?:this afternoon)\b/))) return { center: +day + 15 * 3600000, spread: 3 * 3600000, phrase: m[0] };
  if ((m = q.match(/\btoday\b/))) return { center: (now + +day) / 2, spread: (now - day) / 2 + 60000, phrase: m[0] };
  if ((m = q.match(/\blast week\b/))) return { center: now - 7 * 86400000, spread: 4 * 86400000, phrase: m[0] };
  return null;
}

const QUERY_GLUE = new Set("the and for are but not you all any was were with from that this into about where what when how who saw did see find show ago last".split(" "));

function queryTerms(raw) {
  const main = concepts(raw).map(stem);
  if (main.length) return main;
  // Fallback for short terms ("js", "py", "ui") or explicit type words ("table", "file") when used alone.
  const words = String(raw || "").toLowerCase().match(/[\p{L}_][\p{L}\d_+#.-]{1,}/gu) || [];
  return [...new Set(words.map((w) => w.replace(/[.-]+$/, "")).filter((w) => w.length >= 2 && !QUERY_GLUE.has(w)).map(stem))];
}

function search(items, query = "", now = Date.now()) {
  const window = timeWindow(query, now);
  const cleaned = window ? query.replace(window.phrase, " ") : query;
  const terms = cleaned.trim() ? queryTerms(cleaned) : [];
  const df = new Map();
  const docs = items.map((item) => {
    const hay = `${item.app} ${item.title || ""} ${item.label || item.type} ${item.text}`.toLowerCase();
    const words = new Set(concepts(hay).map(stem));
    for (const t of terms) if (words.has(t) || hay.includes(t)) df.set(t, (df.get(t) || 0) + 1);
    return { item, hay, words };
  });
  return docs
    .map(({ item, hay, words }) => {
      let score = terms.length ? 0 : 1;
      const hits = [];
      for (const t of terms) {
        if (words.has(t) || hay.includes(t)) {
          score += 1 + Math.log(1 + items.length / (df.get(t) || 1));
          hits.push(t);
        }
      }
      if (terms.length && !hits.length) return null;
      if (window) {
        const distance = Math.abs(item.time - window.center);
        score *= distance <= window.spread ? 1.5 : 1 / (1 + (distance - window.spread) / window.spread);
      } else score *= 1 + 0.15 / (1 + (now - item.time) / 3600000);
      const lower = String(item.text || "").toLowerCase();
      const firstHit = hits.map((h) => lower.indexOf(h)).find((idx) => idx >= 0);
      const at = firstHit >= 0 ? Math.max(0, firstHit - 60) : 0;
      return {
        id: item.id,
        app: item.app,
        title: item.title || "",
        type: item.type,
        label: item.label,
        time: item.time,
        snippet: (at ? "…" : "") + String(item.text || "").slice(at, at + 220).replace(/\s+/g, " "),
        hits,
        score,
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score)
    .slice(0, 30);
}

// Concept graph: nodes are captures, edges are rare concepts two captures share (or explicit stitch links).
function graph(items) {
  const nodes = items.slice(0, 14).map((p) => {
    const rawText = [p.title || "", p.facts?.error || "", p.facts?.file || "", p.text || ""].join(" ");
    const terms = concepts(rawText).filter((t) => t.length > 3);
    const stemMap = new Map();
    for (const t of terms) {
      const st = stem(t);
      if (!stemMap.has(st)) stemMap.set(st, t);
    }
    return {
      id: p.id,
      app: p.app,
      title: p.title || "",
      type: p.type,
      label: p.label || p.type,
      time: p.time,
      link: p.link || null,
      terms,
      stemMap,
    };
  });
  const freq = new Map();
  const display = new Map();
  for (const n of nodes) {
    for (const [st, orig] of n.stemMap) {
      freq.set(st, (freq.get(st) || 0) + 1);
      if (!display.has(st) || orig.length < display.get(st).length) display.set(st, orig);
    }
  }
  const edges = [];
  const seenEdges = new Set();
  const edgeKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const other = nodes[j].stemMap;
      const shared = [...nodes[i].stemMap.keys()]
        .filter((st) => other.has(st) && (nodes.length < 3 || freq.get(st) < Math.max(3, nodes.length * 0.6) || /error|exception/.test(st)))
        .sort((a, b) => freq.get(a) - freq.get(b) || b.length - a.length);
      const labels = shared.map((st) => display.get(st) || st);
      const strong = labels.length >= 2 || (labels[0] && labels[0].length >= 7);
      if (strong) {
        seenEdges.add(edgeKey(nodes[i].id, nodes[j].id));
        edges.push({ a: nodes[i].id, b: nodes[j].id, label: labels[0], shared: labels.slice(0, 4), weight: labels.length });
      }
    }
  }
  const nodeIds = new Set(nodes.map((n) => n.id));
  for (const n of nodes) {
    if (n.link?.id && n.link.id !== n.id && nodeIds.has(n.link.id)) {
      const k = edgeKey(n.id, n.link.id);
      if (!seenEdges.has(k)) {
        seenEdges.add(k);
        edges.push({ a: n.id, b: n.link.id, label: n.link.error || "linked", shared: [n.link.error || "linked"], weight: 2 });
      }
    }
  }
  const topics = [...freq.entries()]
    .filter(([st, n]) => n >= 2 && (display.get(st) || st).length > 4)
    .sort((a, b) => b[1] - a[1] || (display.get(b[0]) || b[0]).length - (display.get(a[0]) || a[0]).length)
    .slice(0, 8)
    .map(([st]) => display.get(st) || st);
  return { nodes: nodes.map(({ terms, stemMap, link, ...n }) => ({ ...n, terms: terms.slice(0, 6) })), edges, topics };
}

module.exports = { concepts, stem, search, graph, timeWindow };
