"use strict";
// Turns OCR boxes back into reading-order lines. Cells on one visual row are tab-separated,
// which keeps tables recoverable and makes stack traces read naturally.

// cellGap: the gap (in line heights) that separates two cells. The engines segment differently:
// GPU OCR boxes are tight word extents, so 0.5 works; Windows OCR already splits a line at a
// single monospace space, so it needs a full line height before a gap counts as a column.
const CELL_GAP = { "GPU OCR": 0.5, "Windows OCR": 1.1 };

function reconstruct(lines, backend = "GPU OCR") {
  const factor = CELL_GAP[backend] || 0.8;
  const rows = [];
  const items = [...(lines || [])].filter((l) => l && String(l.text || "").trim());
  items.sort((a, b) => a.y - b.y || a.x - b.x);
  for (const item of items) {
    const height = Math.max(6, item.height || 12);
    const row = rows.find((r) => Math.abs(r.y - item.y) <= Math.max(4, Math.min(r.h, height) * 0.55));
    if (row) row.cells.push(item);
    else rows.push({ y: item.y, h: height, cells: [item] });
  }
  rows.sort((a, b) => a.y - b.y);
  return rows
    .map((r) => {
      const cells = r.cells.sort((a, b) => a.x - b.x);
      let out = "";
      cells.forEach((c, i) => {
        if (i) {
          const prev = cells[i - 1];
          const gap = c.x - (prev.x + (prev.width || String(prev.text).length * (prev.height || 12) * 0.5));
          out += gap > Math.max(6, (c.height || 12) * factor) ? "\t" : " ";
        }
        out += String(c.text).trim();
      });
      return out;
    })
    .join("\n");
}

module.exports = { reconstruct };
