// Lucia native helper: Ctrl + Shift gesture watcher, focus-safe window capture and
// UI Automation form filling. Compiled at runtime by worker.ps1 (Add-Type).
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Automation;

public static class Desktop {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern IntPtr GetTopWindow(IntPtr window);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr window, uint cmd);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr window, int index);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, System.Text.StringBuilder text, int max);
    [DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")] static extern int DwmGetWindowInt(IntPtr window, int attribute, out int value, int size);
    [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr window, out int process);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out Bounds rect);
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr window, IntPtr dc, int flags);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int code);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
    [DllImport("user32.dll")] static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, System.Text.StringBuilder text, int max);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out Bounds value, int size);

    [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public InputUnion u; }
    [StructLayout(LayoutKind.Explicit)] struct InputUnion {
        [FieldOffset(0)] public MOUSEINPUT mi;
        [FieldOffset(0)] public KEYBDINPUT ki;
        [FieldOffset(0)] public HARDWAREINPUT hi;
    }
    [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Sequential)] struct HARDWAREINPUT { public uint uMsg; public ushort wParamL, wParamH; }

    struct Bounds { public int left, top, right, bottom; }

    public static string Title(IntPtr window) {
        var sb = new System.Text.StringBuilder(512);
        int len = GetWindowText(window, sb, sb.Capacity);
        return len > 0 ? sb.ToString() : "";
    }

    static readonly HashSet<string> ShellClasses = new HashSet<string>(StringComparer.OrdinalIgnoreCase) {
        "Shell_TrayWnd", "Shell_SecondaryTrayWnd", "Progman", "WorkerW",
        "NotifyIconOverflowWindow", "ForegroundStaging", "EdgeUiInputTopWndClass",
        "ApplicationManager_DesktopShellWindow", "MultitaskingViewFrame", "Windows.UI.Core.CoreWindow"
    };

    static bool IsValidTarget(IntPtr window, HashSet<long> skip) {
        if (window == IntPtr.Zero || skip.Contains(window.ToInt64())) return false;
        if (!IsWindowVisible(window) || IsIconic(window)) return false;
        int cloaked = 0;
        if (DwmGetWindowInt(window, 14, out cloaked, 4) == 0 && cloaked != 0) return false;
        if ((GetWindowLong(window, -20) & 0x00000080) != 0) return false; // skip WS_EX_TOOLWINDOW
        var cls = new System.Text.StringBuilder(128);
        if (GetClassName(window, cls, cls.Capacity) > 0 && ShellClasses.Contains(cls.ToString())) return false;
        Bounds b;
        if (!GetWindowRect(window, out b)) return false;
        if (b.right - b.left < 120 || b.bottom - b.top < 80) return false;
        return Title(window).Length > 0;
    }

    // Finds the foreground app window, or if Lucia / taskbar / shell currently has focus,
    // walks down the Win32 Z-order to pick the topmost visible user window underneath.
    public static IntPtr TopWindow(long[] ignore) {
        var skip = new HashSet<long>();
        if (ignore != null) {
            foreach (var h in ignore) if (h != 0) skip.Add(h);
        }
        IntPtr fg = GetForegroundWindow();
        if (IsValidTarget(fg, skip)) return fg;
        for (IntPtr h = GetTopWindow(IntPtr.Zero); h != IntPtr.Zero; h = GetWindow(h, 2)) {
            if (IsValidTarget(h, skip)) return h;
        }
        return fg;
    }

    // Visible frame (without the invisible resize border Windows 10/11 adds).
    public static Rectangle Rect(IntPtr window) {
        Bounds b;
        if (DwmGetWindowAttribute(window, 9, out b, Marshal.SizeOf(typeof(Bounds))) != 0 && !GetWindowRect(window, out b))
            throw new Exception("The source window closed.");
        return Rectangle.FromLTRB(b.left, b.top, b.right, b.bottom);
    }

    static Rectangle Outer(IntPtr window) {
        Bounds b;
        if (!GetWindowRect(window, out b)) throw new Exception("The source window closed.");
        return Rectangle.FromLTRB(b.left, b.top, b.right, b.bottom);
    }

    // PrintWindow renders the window off-screen, so the user's focus and z-order never change.
    // `area` is relative to the visible frame returned by Rect().
    public static Bitmap Capture(IntPtr window, Rectangle area) {
        if (IsIconic(window)) throw new Exception("Restore the minimized window first.");
        var outer = Outer(window);
        var frame = Rect(window);
        if (outer.Width * (long)outer.Height > 40000000 || outer.Width < 8 || outer.Height < 8)
            throw new Exception("Resize the source window and retry.");
        var crop = new Rectangle(frame.X - outer.X + area.X, frame.Y - outer.Y + area.Y, area.Width, area.Height);
        crop.Intersect(new Rectangle(Point.Empty, outer.Size));
        if (crop.Width < 4 || crop.Height < 4) throw new Exception("Select a larger region.");
        // A GPU-composed window can hand back a frame that was never presented (flat fill).
        // Re-grab briefly before giving up; a real window with content passes on the first try.
        for (int attempt = 0; ; attempt++) {
            var image = new Bitmap(outer.Width, outer.Height, PixelFormat.Format24bppRgb);
            try {
                using (var graphics = Graphics.FromImage(image)) {
                    var dc = graphics.GetHdc();
                    try {
                        // 2 = PW_RENDERFULLCONTENT: includes GPU-composed content (Chrome, VS Code, Terminal).
                        if (!PrintWindow(window, dc, 2)) throw new Exception("This window does not allow capture.");
                    } finally { graphics.ReleaseHdc(dc); }
                }
                var body = Rectangle.Intersect(crop, new Rectangle(0, Math.Min(outer.Height - 1, frame.Y - outer.Y + 48), outer.Width, outer.Height));
                if (attempt < 2 && body.Height > 24 && Flat(image, body)) { Thread.Sleep(90); continue; }
                return image.Clone(crop, PixelFormat.Format24bppRgb);
            } finally { image.Dispose(); }
        }
    }

    // True when the sampled area is a single flat colour (nothing rendered yet).
    static bool Flat(Bitmap image, Rectangle area) {
        var data = image.LockBits(area, ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
        try {
            int min = 765, max = 0;
            var row = new byte[Math.Abs(data.Stride)];
            int stepY = Math.Max(1, area.Height / 40), stepX = Math.Max(1, area.Width / 60);
            for (int y = 0; y < area.Height; y += stepY) {
                Marshal.Copy(IntPtr.Add(data.Scan0, y * data.Stride), row, 0, row.Length);
                for (int x = 0; x < area.Width; x += stepX) {
                    int v = row[x * 3] + row[x * 3 + 1] + row[x * 3 + 2];
                    if (v < min) min = v;
                    if (v > max) max = v;
                }
            }
            return max - min < 24;
        } finally { image.UnlockBits(data); }
    }

    // ---------------------------------------------------------------- gesture watcher
    // Observes modifier state only. No keystrokes are recorded, stored or swallowed.
    delegate IntPtr KeyObserver(int code, IntPtr message, IntPtr data);
    [DllImport("user32.dll", SetLastError = true)] static extern IntPtr SetWindowsHookEx(int kind, KeyObserver callback, IntPtr module, uint thread);
    [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr message, IntPtr data);
    [DllImport("kernel32.dll")] static extern IntPtr GetModuleHandle(string name);

    public static int HoldMs = 1000;
    static readonly KeyObserver observer = OnKey;
    static readonly BlockingCollection<string> events = new BlockingCollection<string>();
    static readonly Stopwatch held = new Stopwatch();
    static readonly Stopwatch lastKey = Stopwatch.StartNew();
    static bool armed, cancelled, listening;
    static int modifiers;
    static IntPtr gestureWindow;

    static bool Down(int key) { return GetAsyncKeyState(key) < 0; }

    static void Emit(string kind) {
        long handle = gestureWindow.ToInt64();
        events.Add("{\"event\":\"" + kind + "\",\"handle\":" + handle + "}");
    }

    static int Modifier(int vk) {
        switch (vk) {
            case 17: case 162: return 1;   // Ctrl / LCtrl
            case 163: return 2;            // RCtrl
            case 16: case 160: return 4;   // Shift / LShift
            case 161: return 8;            // RShift
            default: return 0;
        }
    }

    static int SyncModifiers(int vk, bool down) {
        int m = 0;
        if (Down(162)) m |= 1;
        if (Down(163)) m |= 2;
        if (Down(160)) m |= 4;
        if (Down(161)) m |= 8;
        int mask = Modifier(vk);
        if (mask != 0) {
            if (down) m |= mask; else m &= ~mask;
        }
        return m;
    }

    static IntPtr OnKey(int code, IntPtr message, IntPtr data) {
        if (code >= 0) {
            int flags = Marshal.ReadInt32(data, 8);
            // Ignore synthetic keys (e.g. our own SendInput Ctrl+V in Paste) so they never confuse gestures.
            if ((flags & 0x10) != 0) return CallNextHookEx(IntPtr.Zero, code, message, data);
            int vk = Marshal.ReadInt32(data);
            int mask = Modifier(vk);
            int msg = message.ToInt32();
            bool down = msg == 0x100 || msg == 0x104;
            lastKey.Restart();
            modifiers = SyncModifiers(vk, down);
            // Any other key while modifiers are held (Ctrl+Shift+T, Ctrl+Shift+L, Ctrl+Shift+Space…) cancels the gesture.
            if (mask == 0 && modifiers != 0 && down) {
                if (listening) { listening = false; Emit("release"); }
                cancelled = true;
            }
            bool chord = (modifiers & 3) != 0 && (modifiers & 12) != 0;
            if (chord && !armed && !cancelled) {
                gestureWindow = GetForegroundWindow();
                cancelled = Down(18) || Down(91) || Down(92) || Down(1) || Down(2);
                armed = !cancelled;
                held.Restart();
            } else if (!chord && armed) {
                armed = false;
                if (listening) { listening = false; Emit("release"); }
                else if (!cancelled) Emit("tap");
                cancelled = true;
            }
            if (modifiers == 0) cancelled = false;
        }
        return CallNextHookEx(IntPtr.Zero, code, message, data);
    }

    public static void Watch() {
        new Thread(() => {
            foreach (var line in events.GetConsumingEnumerable()) { Console.WriteLine(line); Console.Out.Flush(); }
        }) { IsBackground = true }.Start();
        new Thread(() => {
            if (SetWindowsHookEx(13, observer, GetModuleHandle(null), 0) == IntPtr.Zero) {
                events.Add("{\"event\":\"hotkey-error\"}");
                return;
            }
            using (var timer = new System.Windows.Forms.Timer()) {
                timer.Interval = 20;
                timer.Tick += (sender, args) => {
                    bool ctrlNow = Down(162) || Down(163);
                    bool shiftNow = Down(160) || Down(161);
                    if (!ctrlNow && !shiftNow && lastKey.ElapsedMilliseconds > 250) {
                        modifiers = 0;
                        if (armed) {
                            armed = false;
                            if (listening) { listening = false; Emit("release"); }
                        }
                        cancelled = false;
                        return;
                    }
                    if (!armed || cancelled || listening) return;
                    if (Down(1) || Down(2)) { cancelled = true; return; }
                    if (held.ElapsedMilliseconds >= HoldMs) { listening = true; Emit("hold"); }
                };
                timer.Start();
                System.Windows.Forms.Application.Run();
            }
        }) { IsBackground = true }.Start();
    }

    // ---------------------------------------------------------------- browser + forms
    public static string BrowserInfo(IntPtr window) {
        var root = AutomationElement.FromHandle(window);
        var bar = root.FindFirst(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.ToolBar));
        if (bar == null) return root.Current.Name;
        string info = bar.Current.Name;
        foreach (AutomationElement element in bar.FindAll(TreeScope.Descendants, Condition.TrueCondition)) {
            try {
                info += " " + element.Current.Name;
                object pattern;
                if (element.TryGetCurrentPattern(ValuePattern.Pattern, out pattern)) info += " " + ((ValuePattern)pattern).Current.Value;
            } catch { }
        }
        return info;
    }

    static readonly Dictionary<string, string> Labels = new Dictionary<string, string> {
        {"name", "full name|name|your name|full legal name|applicant name"},
        {"first", "first name|given name|first"},
        {"last", "last name|surname|family name|last"},
        {"email", "email|e-mail|email address|work email|your email"},
        {"phone", "mobile|mobile number|phone|phone number|telephone|contact number"},
        {"team", "team|organization|organisation|company|company name|college|university|institution"},
        {"role", "role|job title|title|designation|position"},
        {"city", "city|town"},
        {"country", "country"},
        {"website", "website|portfolio|linkedin|github|url"},
    };

    static string Clean(string text) {
        return Regex.Replace((text ?? "").ToLowerInvariant(), @"[\*:\(\)]|\brequired\b|\boptional\b", "").Trim();
    }

    static Dictionary<string, AutomationElement> Fields(IntPtr window) {
        var fields = new Dictionary<string, AutomationElement>();
        var root = AutomationElement.FromHandle(window);
        var isEdit = new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit);
        AutomationElementCollection edits = null;
        // Chromium (Chrome, Edge, Electron) builds its accessibility tree only after the first
        // UI Automation request, so the first look can be empty. Give it a moment to appear.
        for (int attempt = 0; attempt < 8; attempt++) {
            var page = root.FindFirst(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document)) ?? root;
            edits = page.FindAll(TreeScope.Descendants, isEdit);
            if (edits.Count > 0) break;
            Thread.Sleep(150);
        }
        foreach (AutomationElement field in edits) {
            try {
                var info = field.Current;
                if (info.IsPassword || info.IsOffscreen || !info.IsEnabled) continue;
                string name = Clean(info.Name);
                if (name.Length == 0) name = Clean(info.HelpText);
                foreach (var pair in Labels) {
                    if (!Regex.IsMatch(name, "^(" + pair.Value + ")$")) continue;
                    if (!fields.ContainsKey(pair.Key)) fields.Add(pair.Key, field);
                    break;
                }
            } catch { }
        }
        return fields;
    }

    // operation: inspect (list fillable keys) | fill (type values into empty fields) | restore (clear values Lucia typed)
    public static string[] Fill(IntPtr window, Dictionary<string, string> profile, string operation) {
        var result = new List<string>();
        string page = BrowserInfo(window);
        var fields = Fields(window);
        var changes = new Dictionary<string, ValuePattern>();
        bool undo = operation == "restore";
        foreach (var pair in fields) {
            object pattern;
            if (!profile.ContainsKey(pair.Key) || !pair.Value.TryGetCurrentPattern(ValuePattern.Pattern, out pattern)) continue;
            var value = (ValuePattern)pattern;
            string expected = undo ? profile[pair.Key] : "";
            if (value.Current.IsReadOnly || value.Current.Value != expected) continue;
            changes.Add(pair.Key, value);
            result.Add(pair.Key);
        }
        if (operation == "inspect") return result.ToArray();
        if (changes.Count != profile.Count) throw new Exception("The form changed. Review it again before filling.");
        foreach (var change in changes) {
            if (BrowserInfo(window) != page) throw new Exception("The page changed. Check the fields already filled.");
            if (fields[change.Key].Current.IsPassword) throw new Exception("Refusing to type into a password field.");
            change.Value.SetValue(undo ? "" : profile[change.Key]);
        }
        return result.ToArray();
    }

    static INPUT KeyInput(ushort vk, bool up) {
        return new INPUT {
            type = 1,
            u = new InputUnion { ki = new KEYBDINPUT { wVk = vk, dwFlags = up ? 2u : 0u } }
        };
    }

    static void FocusWindow(IntPtr window) {
        if (GetForegroundWindow() == window) return;
        SetForegroundWindow(window);
        if (GetForegroundWindow() == window) return;
        int dummy;
        uint fgThread = (uint)GetWindowThreadProcessId(GetForegroundWindow(), out dummy);
        uint curThread = GetCurrentThreadId();
        if (fgThread != 0 && fgThread != curThread) {
            AttachThreadInput(curThread, fgThread, true);
            try { SetForegroundWindow(window); } finally { AttachThreadInput(curThread, fgThread, false); }
        }
    }

    static bool IsEditable(AutomationElement el) {
        if (el == null) return false;
        try {
            var info = el.Current;
            if (!info.IsEnabled || info.IsOffscreen) return false;
            if (info.ControlType == ControlType.Edit) return true;
            object pat;
            if (el.TryGetCurrentPattern(ValuePattern.Pattern, out pat) && !((ValuePattern)pat).Current.IsReadOnly) return true;
        } catch { }
        return false;
    }

    static void TryFocusChatInput(IntPtr window, bool allowFallback) {
        try {
            var root = AutomationElement.FromHandle(window);
            var scope = root.FindFirst(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document)) ?? root;
            var edits = scope.FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit));
            AutomationElement fallback = null;
            foreach (AutomationElement edit in edits) {
                try {
                    var info = edit.Current;
                    if (info.IsPassword || info.IsOffscreen || !info.IsEnabled || !info.IsKeyboardFocusable) continue;
                    string label = ((info.Name ?? "") + " " + (info.HelpText ?? "")).ToLowerInvariant();
                    if (Regex.IsMatch(label, @"\b(search|find|filter|address|url)\b")) continue;
                    if (Regex.IsMatch(label, @"message|reply|compose|write|type|chat|comment|body")) {
                        edit.SetFocus();
                        Thread.Sleep(50);
                        return;
                    }
                    fallback = edit;
                } catch { }
            }
            if (allowFallback && fallback != null) {
                try { fallback.SetFocus(); Thread.Sleep(50); } catch { }
            }
        } catch { }
    }

    // Pastes clipboard text directly at the user's cursor in `window` (WhatsApp, Gmail, Slack, Discord, editors).
    // Never presses Enter and refuses password fields.
    public static void Paste(IntPtr window) {
        if (IsIconic(window)) throw new Exception("Restore the minimized window first.");
        FocusWindow(window);
        Thread.Sleep(70);
        AutomationElement focused = null;
        try { focused = AutomationElement.FocusedElement; } catch { }
        if (focused != null) {
            try {
                if (focused.Current.IsPassword) throw new Exception("Refusing to type into a password field.");
            } catch (Exception ex) {
                if (ex.Message.Contains("password field")) throw;
            }
        }
        int targetPid = 0, focusPid = 0;
        GetWindowThreadProcessId(window, out targetPid);
        try { if (focused != null) focusPid = focused.Current.ProcessId; } catch { }
        bool isDoc = false;
        try { isDoc = focused != null && focused.Current.ControlType == ControlType.Document; } catch { }
        if (focused == null || focusPid != targetPid || !IsEditable(focused)) {
            TryFocusChatInput(window, !isDoc);
            try {
                var after = AutomationElement.FocusedElement;
                if (after != null && after.Current.IsPassword) throw new Exception("Refusing to type into a password field.");
            } catch (Exception ex) {
                if (ex.Message.Contains("password field")) throw;
            }
        }
        for (int i = 0; i < 12 && (Down(16) || Down(17) || Down(18)); i++) Thread.Sleep(20);
        var inputs = new[] {
            KeyInput(0x11, false), // Ctrl down
            KeyInput(0x56, false), // V down
            KeyInput(0x56, true),  // V up
            KeyInput(0x11, true),  // Ctrl up
        };
        uint sent = SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT)));
        if (sent == 0) System.Windows.Forms.SendKeys.SendWait("^v");
        Thread.Sleep(120);
    }
}
