"use strict";
// Finds the meeting time a chat or email proposes ("let's meet Friday at 4", "tomorrow 3:30pm for 45 min").

const WEEK = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DAY = String.raw`(?:(next|this|coming)\s+)?(today|tonight|tomorrow|tmrw|tmr|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\b`;
const DATE = String.raw`(?:(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*|(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?)`;
const TIME = String.raw`(?:at|@|by|around|from)?\s*(noon|midday|(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?m\.?|p\.?m\.?|o'?clock)?)`;

function local(date) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function hourOf(h, period) {
  let hour = Number(h);
  if (period) {
    const p = period.replace(/\W/g, "").toLowerCase();
    if (p === "pm" && hour < 12) hour += 12;
    if (p === "am" && hour === 12) hour = 0;
  } else if (hour >= 1 && hour <= 7) hour += 12; // "meet at 4" almost always means the afternoon
  return hour;
}

function duration(text) {
  const m = text.match(/\b(?:for\s+)?(\d{1,3}|an?|half an?)\s*(hours?|hrs?|h|minutes?|mins?|m)\b/i);
  if (!m) return 30;
  const unit = m[2].toLowerCase();
  const amount = /half/i.test(m[1]) ? 0.5 : /^an?$/i.test(m[1]) ? 1 : Number(m[1]);
  const minutes = unit.startsWith("h") ? amount * 60 : amount;
  return minutes >= 5 && minutes <= 480 ? Math.round(minutes) : 30;
}

function parseTime(chunk) {
  const m = chunk.match(new RegExp(TIME, "i"));
  if (!m) return null;
  if (/noon|midday/i.test(m[1])) return { hour: 12, minute: 0 };
  if (!m[4] && !m[3] && !/\b(?:at|@|by|around)\s*\d/i.test(chunk)) return null; // a bare number is not a time
  const minute = Number(m[3] || 0);
  const hour = hourOf(m[2], /o'?clock/i.test(m[4] || "") ? "" : m[4]);
  if (hour > 23 || minute > 59) return null;
  return { hour, minute };
}

function meeting(text, now = new Date()) {
  const source = String(text || "");
  const lower = source.toLowerCase();
  let date = null;
  let rest = "";

  const dayMatch = lower.match(new RegExp(DAY, "i"));
  const dateMatch = lower.match(new RegExp(String.raw`\b` + DATE, "i"));
  if (dateMatch && (!dayMatch || dateMatch.index <= dayMatch.index + 12)) {
    const day = Number(dateMatch[1] || dateMatch[4]);
    const month = MONTHS.indexOf((dateMatch[2] || dateMatch[3]).slice(0, 3));
    date = new Date(now.getFullYear(), month, day);
    if (date < new Date(now.getFullYear(), now.getMonth(), now.getDate())) date.setFullYear(date.getFullYear() + 1);
    rest = lower.slice(dateMatch.index + dateMatch[0].length, dateMatch.index + dateMatch[0].length + 30);
  } else if (dayMatch) {
    const word = dayMatch[2];
    date = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (/^tom|^tmr/.test(word)) date.setDate(date.getDate() + 1);
    else if (!/^today|^tonight/.test(word)) {
      const target = WEEK.findIndex((d) => d.startsWith(word.slice(0, 3)));
      let delta = (target - now.getDay() + 7) % 7;
      date.setDate(date.getDate() + delta);
    }
    rest = lower.slice(dayMatch.index + dayMatch[0].length, dayMatch.index + dayMatch[0].length + 30);
    if (/^tonight/.test(word)) rest = rest || " at 7pm";
  }

  // Time can come after the day ("Friday at 4") or before it ("4pm tomorrow").
  let time = parseTime(rest);
  if (!time) {
    const any = lower.match(/\b(?:at|@|around|by)\s*\d{1,2}(?:[:.]\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?|\b\d{1,2}(?:[:.]\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)|\bnoon\b|\b\d{1,2}:\d{2}\b/i);
    if (any) time = parseTime(any[0]);
  }
  if (!date && !time) return null;
  if (!time) return null;
  if (!date) {
    date = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const probe = new Date(date);
    probe.setHours(time.hour, time.minute);
    if (probe <= now) date.setDate(date.getDate() + 1);
  }
  date.setHours(time.hour, time.minute, 0, 0);
  if (date <= now && dayMatch && !/^today|^tonight/.test(dayMatch[2])) date.setDate(date.getDate() + 7);
  const minutes = duration(lower);
  return {
    start: local(date),
    minutes,
    label: date.toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }),
  };
}

function addMinutes(start, minutes) {
  const date = new Date(start);
  date.setMinutes(date.getMinutes() + minutes);
  return local(date);
}

module.exports = { meeting, addMinutes, local };
