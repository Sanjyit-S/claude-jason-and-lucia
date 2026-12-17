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

function search(items, query = "", now = Date.now()) {
  const window = timeWindow(query, now);
  const terms = concepts(window ? query.replace(window.phrase, " ") : query).map(stem);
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
      const lower = item.text.toLowerCase();
      const at = hits.length ? Math.max(0, lower.indexOf(hits[0]) - 60) : 0;
      return {
        id: item.id,
        app: item.app,
        type: item.type,
        label: item.label,
        time: item.time,
        snippet: (at ? "…" : "") + item.text.slice(at, at + 220).replace(/\s+/g, " "),
        hits,
        score,
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score)
    .slice(0, 30);
}

// Concept graph: nodes are captures, edges are rare concepts two captures share.
function graph(items) {
  const nodes = items.slice(0, 14).map((p) => ({
    id: p.id,
    app: p.app,
    type: p.type,
    label: p.label || p.type,
    time: p.time,
    terms: concepts(p.text).filter((t) => t.length > 3),
  }));
  const freq = new Map();
  for (const n of nodes) for (const t of new Set(n.terms)) freq.set(t, (freq.get(t) || 0) + 1);
  const edges = [];
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const other = new Set(nodes[j].terms);
      const shared = nodes[i].terms
        .filter((t) => other.has(t) && (nodes.length < 3 || freq.get(t) < Math.max(3, nodes.length * 0.6) || /error|exception/.test(t)))
        .sort((a, b) => freq.get(a) - freq.get(b) || b.length - a.length);
      const strong = shared.length >= 2 || (shared[0] && shared[0].length >= 7);
      if (strong) edges.push({ a: nodes[i].id, b: nodes[j].id, label: shared[0], shared: shared.slice(0, 4), weight: shared.length });
    }
  }
  const topics = [...freq.entries()]
    .filter(([t, n]) => n >= 2 && t.length > 4)
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, 8)
    .map(([t]) => t);
  return { nodes: nodes.map(({ terms, ...n }) => ({ ...n, terms: terms.slice(0, 6) })), edges, topics };
}

module.exports = { concepts, search, graph, timeWindow };
