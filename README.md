# Lucía — ambient, screen-aware second brain for Windows

Tap **Ctrl + Shift** anywhere. Lucía reads the window you're looking at, works out what you're doing, and offers three one-tap actions in a small glass pill beside your cursor. She never takes focus from your app.

Problem statement **1.2 — Ambient Screen-Aware "Second Brain" Co-Pilot**: instant visual + OCR capture without breaking focus, autonomous context routing (stack trace, invite, article, form, table…), and actionable follow-through (docs, tasks, events, replies, form filling).

## Start

```powershell
.\Lucia.cmd
```

On first run it installs Node packages and the Electron runtime. For voice, speech commands and GPU OCR, run the setup once:

```powershell
powershell -ExecutionPolicy Bypass -File setup.ps1
```

For the local model, install [Ollama](https://ollama.com) and pull `llama3.1:8b`. Without it Lucía still runs: OCR, routing, redaction, CSV/JSON, the stack-trace fast path, search and the graph are all local code.

## Controls

| Gesture | What happens |
|---|---|
| Tap **Ctrl + Shift** | Capture the active window, route it, show three intent chips |
| Hold **Ctrl + Shift** for 1 s | Talk: "translate to Telugu", "make it shorter", "file an issue"… release to run |
| Double-tap **Ctrl + Shift** | Region snip: drag a box over just the part you want |
| **Ctrl + Shift + Space** | Search everything you've seen ("API limit table 20 minutes ago") |
| **1 / 2 / 3** | Run a chip while the pill has focus |
| Drag the header | Move the pill anywhere |
| **Esc** or × | Close the pill (Esc works while the pill has focus) |

## The 18 features, and where they live

| # | Feature | Code |
|---|---|---|
| 1 | Cross-window context stitcher: a crash in VS Code, then Slack/Gmail → "Drafting a message about that KeyError? Insert root cause & fix" | `src/core/router.js` `stitch()` |
| 2 | Visual time-machine search with time phrases ("20 minutes ago", "this morning") | `src/core/memory.js` `search()` |
| 3 | Zero-prompt intent chips (three per content type) | `src/core/router.js` `CHIPS` |
| 4 | Auto-linked concept graph | `src/core/memory.js` `graph()`, graph view in `renderer/hud.js` |
| 5 | Stack-trace auto-healer + GitHub issue | `src/core/fastpath.js`, `issue` action → Composio |
| 6 | Calendar conflict negotiator: check free/busy, book or draft a reschedule | `src/core/meeting.js`, `src/services/composio.js` |
| 7 | Ghost form auto-filler from your saved profile (UI Automation; never touches password fields) | `native/Desktop.cs` `Fill()` |
| 8 | Tone-matched replies | `reply` / `short` tasks in `src/services/llm.js` |
| 9 | Table/chart → CSV / JSON / Google Sheets append | `src/core/table.js`, `src/core/layout.js` |
| 10 | Live doc-grounded explainer (PyPI, npm, MDN, man7, Wikipedia) | `src/services/docs.js` |
| 11 | Cursor-spawned glass pill with a 0.5 s scan pulse; never steals focus | `src/main/main.js`, `renderer/hud.css` |
| 12 | Pin-to-screen cards (always on top, draggable) | `pin` in `src/main/main.js` |
| 13 | Precision region snip | snip overlay in `renderer/hud.js`, `Desktop.Capture(area)` |
| 14 | Hold-to-whisper voice tweaks (local Whisper) | `python/ears.py`, `src/core/commands.js` |
| 15 | Local PII & secret redaction with a green "2 SECRETS REDACTED" badge | `src/core/redact.js` |
| 16 | App-aware privacy blacklist (password managers, banking, incognito, `.env`, keys) | `Get-Target` in `native/worker.ps1` + your block list |
| 17 | Local-first fast path with telemetry `LOCAL OCR 190ms · ROUTE STACK_TRACE` | GPU OCR raced against Windows OCR in `native/worker.ps1` |
| 18 | Action audit trail with one-click undo and confirmation gates | `store.log`, `agent.undo()`, review view |

## Voice

Lucía speaks with Kokoro-82M on your own machine: free, offline, no subscription. Settings has three voices, each with a preview:

- **Lucía**: warm blend with a Spanish voice in it; her name is spoken as *lu-SEE-a*, the Puerto Rican way
- **Isabel**: bright and clear
- **Elena**: soft British

Speech commands use faster-whisper `base.en` locally.

## Privacy and safety

- Everything Lucía stores (history, settings, your profile, the Composio key) is encrypted with Windows DPAPI in `lucia-memory.bin`.
- Secrets and personal data are redacted **before** anything is saved, shown, or sent to a model.
- Blocked apps are never captured. Add your own in Settings → Privacy.
- Every outward action (GitHub issue, calendar event, Sheets append, form fill) shows a preview first and needs your confirm. Each one is logged with an undo.
- **Simulation mode is on by default**: confirms are recorded but nothing is written to GitHub, Calendar or Sheets. Turn it off in Settings → Connections once you've added your Composio API key and connected those apps in Composio.

## Liquid glass

The pill's material uses the WebGL2 engine from [bilalgursen/liquid-glass](https://github.com/bilalgursen/liquid-glass) (vendored, MIT). In Settings → Appearance choose Clear, Frosted or Tinted glass and tune refraction, depth, blur and tint.

## Tests

```powershell
npm test
```

```powershell
npm run smoke
```

`npm test` runs the core unit tests. `npm run smoke` launches real Electron windows (a traceback, Slack, Gmail, a pricing table, a bank page, a sign-up form), captures them through the Windows worker, drives every view, and saves screenshots to `test-output/`.

## Layout

```
src/core       routing, redaction, meeting parsing, memory, tables, commands (pure JS, unit tested)
src/services   Ollama, docs lookup, Composio
src/main       Electron main process, agent, encrypted store, sidecar bridge
renderer       the pill UI, liquid-glass optics
native         PowerShell worker + C# helper: gesture hook, PrintWindow capture, OCR, UI Automation
python         Kokoro voice, Whisper ears, GPU OCR (RapidOCR + DirectML)
docs           Skydive AI research notes
```
