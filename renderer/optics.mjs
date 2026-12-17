// Liquid glass for Lucia, drawn by the vendored engine from github.com/bilalgursen/liquid-glass (MIT).
// A transparent Electron window cannot sample the desktop behind it, so the lens refracts
// Lucia's own painted backing — the bevel, rim light, dispersion and frost all come from
// the engine's shader. Settings › Liquid glass drives every parameter.
import { getGlassEngine } from "./vendor/liquid-glass.mjs";

const host = document.querySelector("main");
const kind = new URLSearchParams(location.search).get("kind");
let engine = null;
try {
  if (host && kind !== "snip") engine = getGlassEngine();
} catch (error) {
  console.warn("Liquid glass unavailable, using CSS glass:", error.message);
}
const surfaces = new Map();
let settings = {};

function hex(color, alpha) {
  const c = /^#[0-9a-f]{6}$/i.test(color || "") ? color : "#8b6ce8";
  return c + Math.round(alpha * 255).toString(16).padStart(2, "0");
}

function paint(ctx, width, height, primary, isButton) {
  const base = ctx.createLinearGradient(0, 0, width, height);
  if (primary) {
    // Clean pearl-lavender primary pill (no harsh pink/peach split)
    base.addColorStop(0, "#f7f3fc");
    base.addColorStop(0.5, "#efe8fa");
    base.addColorStop(1, "#eae2f7");
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, width, height);
    return;
  }
  if (isButton) {
    // Uniform dark smoked glass for secondary chips (no purple/black/red vertical bands)
    base.addColorStop(0, "#272233");
    base.addColorStop(1, "#1e1a28");
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, width, height);
    const sheen = ctx.createLinearGradient(0, 0, 0, height);
    sheen.addColorStop(0, "rgba(255, 255, 255, 0.08)");
    sheen.addColorStop(0.5, "rgba(255, 255, 255, 0.01)");
    sheen.addColorStop(1, "rgba(0, 0, 0, 0.12)");
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, width, height);
    return;
  }
  // Main pill: smooth dark smoked glass with a subtle, even ambient tint
  base.addColorStop(0, "#211c2c");
  base.addColorStop(0.55, "#191522");
  base.addColorStop(1, "#1e1828");
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, width, height);
  const glow = ctx.createRadialGradient(width * 0.15, -height * 0.25, 0, width * 0.15, -height * 0.25, width * 0.85);
  glow.addColorStop(0, hex(settings.tint || "#9b6ce8", 0.16));
  glow.addColorStop(1, hex(settings.tint || "#9b6ce8", 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);
}

function add(element) {
  const canvas = document.createElement("canvas");
  canvas.className = "lens";
  canvas.setAttribute("aria-hidden", "true");
  element.prepend(canvas);
  const isButton = element !== host;
  const primary = element.matches(".primary, .chips button:first-child");
  const view = {
    canvas,
    ctx: canvas.getContext("2d"),
    dirty: true,
    visible: true,
    button: isButton,
    pull: isButton,
    step: () => false,
    drawn: () => element.classList.add("lit"),
    lost: () => element.classList.remove("lit"),
    lens() {
      const { width, height, x, y } = element.getBoundingClientRect();
      if (width < 2 || height < 2) return null;
      const radius = Math.min(height / 2, parseFloat(getComputedStyle(element).borderTopLeftRadius) || 20);
      return {
        left: 0, top: 0, width, height, cx: width / 2, cy: height / 2, hx: width / 2, hy: height / 2,
        radius, screenX: x + width / 2, screenY: y + height / 2,
        unit: Math.min(height, 75) / 120, bodyX: 0, bevel: isButton ? 10 : 16, shadow: 0, shadowSoftness: 2, shadowOffset: 0,
        strength: (settings.light ?? 44) / 100,
        color: primary ? [0.95, 0.92, 0.99] : [0.11, 0.09, 0.15],
        surface: [0.11, 0.09, 0.15], edgeClear: 0.5,
        border: [1, 1, 1], borderAlpha: (settings.rim ?? 40) / 100, borderWidth: 1, cursorLight: true,
        refraction: {
          paint: (ctx) => paint(ctx, width, height, primary, isButton),
          refract: (settings.bend ?? 11) / (isButton ? 3.5 : 2.2), magnify: 0.015, dispersion: 0.015, blurCenter: 0, blurEdge: 1,
          frost: isButton ? 0.18 : 0.44, blur: settings.blur ?? 6,
          bezel: { depth: Math.min(isButton ? 10 : 16, radius), bend: (settings.bend ?? 11) * (isButton ? 0.6 : 0.85), split: (settings.split ?? 12) / 140, shine: (settings.light ?? 44) / 110 },
        },
        tune: { saturation: 1.06, rim: (settings.rim ?? 40) / 42 },
      };
    },
  };
  surfaces.set(element, view);
  observer.observe(element);
  engine.add(view);
}

const observer = new ResizeObserver((entries) => {
  for (const { target } of entries) {
    const view = surfaces.get(target);
    if (view) view.dirty = true;
  }
  engine?.wake();
});

function render() {
  if (!engine || host.hidden) return;
  try {
    settings = JSON.parse(host.dataset.optics || "{}");
  } catch {
    settings = {};
  }
  for (const [element, view] of surfaces) {
    if (!element.isConnected || !element.contains(view.canvas)) {
      observer.unobserve(element);
      engine.remove(view);
      surfaces.delete(element);
    } else {
      view.dirty = true;
      view.repaint = true;
    }
  }
  for (const element of [host, ...host.querySelectorAll(".chips button, .primary")]) {
    if (!surfaces.has(element)) add(element);
  }
  engine.wake();
}

if (host) {
  host.addEventListener("material", render);
  if (host.dataset.optics) render();
}
