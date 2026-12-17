"use strict";
// What Lucia says out loud. Short, warm and instant: built from local facts, never waits for a model.

function spokenFile(file) {
  return String(file || "").replace(/\.(\w+)$/, " dot $1");
}

function announce(route) {
  const f = route.facts || {};
  if (route.link?.error) return `Writing about that ${f.error || route.link.error}? I can add the root cause and fix.`;
  switch (route.type) {
    case "STACK_TRACE":
      return `That's a ${f.error || "crash"}${f.file ? " in " + spokenFile(f.file) : ""}${f.line ? ", line " + f.line : ""}. Want me to fix it?`;
    case "MEETING":
      return f.label ? `Looks like a meeting on ${f.label}. Should I check your calendar?` : "Looks like a meeting request. Should I check your calendar?";
    case "FORM":
      return `I see a form with ${f.fields?.length || "a few"} fields. I can fill it from your profile.`;
    case "MESSAGE":
      return "Got the thread. Want a reply in your style?";
    case "TABLE":
      return "That's a table. I can rip it to CSV or JSON.";
    case "CODE":
      return "Some code. Want me to explain it?";
    case "STUDY":
      return "Study material. I can explain it in two lines.";
    case "ARTICLE":
      return "A long read. Want the summary?";
    default:
      return "Got it. Here's what I can do.";
  }
}

function firstSentence(text, max = 260) {
  const stripped = String(text || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[`*_#>]/g, "");
  const firstLine = stripped
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*[•\-*]+\s*/, "").trim())
    .find(Boolean) || "";
  const clean = firstLine.replace(/\s+/g, " ").trim();
  const end = clean.search(/[.!?](\s|$)/);
  const sentence = end > 20 ? clean.slice(0, end + 1) : clean;
  if (sentence.length <= max) return sentence;
  const cut = sentence.lastIndexOf(" ", max);
  return sentence.slice(0, cut > 40 ? cut : max).replace(/[,;:\-–]+$/, "") + ".";
}

module.exports = { announce, firstSentence };
