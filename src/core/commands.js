"use strict";
// Hold-to-whisper: turns a short spoken tweak into an action. Anything else becomes a question about the screen.

const LANGS = "telugu|hindi|tamil|kannada|malayalam|marathi|bengali|gujarati|punjabi|urdu|spanish|french|german|italian|portuguese|japanese|korean|chinese|mandarin|arabic|russian|turkish|dutch|english";

function parseCommand(raw) {
  const text = String(raw || "")
    .toLowerCase()
    .replace(/\b(hey |ok |okay )?luc[ií]a,?\s*/g, "")
    .replace(/[.,!?]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return { action: "none" };
  let m;
  if (/^(cancel|never ?mind|stop|close|dismiss|go away)\b/.test(text)) return { action: "dismiss" };
  if ((m = text.match(new RegExp(`\\b(?:translate|say|convert)\\b.*?\\b(?:to|into|in)\\s+(${LANGS})\\b`)))) return { action: "translate", language: cap(m[1]) };
  if ((m = text.match(new RegExp(`^(?:in\\s+)?(${LANGS})$`)))) return { action: "translate", language: cap(m[1]) };
  if (/\b(shorter|shorten|make it short|tl;?dr|condense|trim it)\b/.test(text)) return { action: "shorter" };
  if (/\b(longer|expand|more detail|elaborate)\b/.test(text)) return { action: "longer" };
  if (/\b(more formal|formal|professional)\b/.test(text)) return { action: "formal" };
  if (/\b(casual|friendlier|less formal|informal)\b/.test(text)) return { action: "casual" };
  if (/\b(summar|sum up|gist)\w*/.test(text)) return { action: "summarize" };
  if (/\b(reply|respond|answer (?:him|her|them)|write back)\b/.test(text)) return { action: "reply" };
  if (/\b(diagnose|debug|fix (?:it|this|the)|what'?s wrong|find the (?:error|bug)|why (?:is it|does it) (?:fail|crash))\b/.test(text)) return { action: "diagnose" };
  if (/\b(patch|fix command)\b/.test(text)) return { action: "patch" };
  if (/\b(issue|ticket|bug report)\b/.test(text)) return { action: "issue" };
  if (/\b(tasks?|to-?dos?|action items|checklist)\b/.test(text)) return { action: "tasks" };
  if (/\b(explain|what does (?:this|it) mean|eli5|simplify)\b/.test(text)) return { action: "explain" };
  if (/\b(docs|documentation|look it up|definition)\b/.test(text)) return { action: "docs" };
  if (/\b(calendar|am i free|availability|book|schedule)\b/.test(text)) return { action: /\bbook|schedule\b/.test(text) ? "book" : "calendar" };
  if (/\b(fill|autofill|auto-fill)\b/.test(text)) return { action: "fill" };
  if (/\b(csv|spreadsheet|excel)\b/.test(text)) return { action: "csv" };
  if (/\bjson\b/.test(text)) return { action: "json" };
  if (/\bpin\b/.test(text)) return { action: "pin" };
  if (/\b(type (?:it|this|that|in|into|reply)|paste (?:it|this|that|in)|insert (?:it|this|that)|put (?:it|this) in)\b/.test(text)) return { action: "type" };
  if (/\bcopy\b/.test(text)) return { action: "copy" };
  if (/\b(read (?:it |this )?(?:aloud|out)|read it)\b/.test(text)) return { action: "read" };
  if ((m = text.match(/^(?:search|find|where (?:was|is|did i see))\s+(?:for\s+)?(.+)/))) return { action: "search", query: m[1] };
  if (/\b(snip|crop|region|select)\b/.test(text)) return { action: "snip" };
  return { action: "ask", question: String(raw).trim() };
}

function cap(word) {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

module.exports = { parseCommand };
