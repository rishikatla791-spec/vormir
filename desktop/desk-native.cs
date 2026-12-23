/* The Desktops connector's hands and eyes on Windows: one long-running helper.

   desk-helper.ps1 compiles this once (cached by its hash in %TEMP%) and runs
   VxDesk.Run(), which reads one JSON request per line on stdin and answers one
   JSON line on stdout: {"id", "result"} or {"id", "error"}. connectors.js keeps
   it running while the app is open, so an action costs milliseconds, not the
   start of a new program.

   Everything is in physical screen pixels (the process is per-monitor DPI aware).
   It does what it is asked and nothing else: whether Helios may ask - the user's
   switch, their per-app rules, approvals - is decided in connectors.js. */
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using WF = System.Windows.Forms;
using D = System.Collections.Generic.Dictionary<string, object>;

public static class VxDesk
{
    /* ------------------------------------------------------------- Win32 */
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
    [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort vk, scan; public uint flags, time; public IntPtr extra; }
    [StructLayout(LayoutKind.Explicit)] struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
    [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public INPUTUNION u; }
    delegate bool EnumProc(IntPtr h, IntPtr l);

    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr v);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr v);
    [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll")] static extern short VkKeyScanW(char c);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
    [StructLayout(LayoutKind.Sequential)] struct LASTINPUTINFO { public uint size, time; }
    [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LASTINPUTINFO info);
    delegate IntPtr HookProc(int code, IntPtr what, IntPtr info);
    [StructLayout(LayoutKind.Sequential)] struct KBDLLHOOKSTRUCT { public uint vk, scan, flags, time; public IntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] struct MSG { public IntPtr h; public uint message; public IntPtr w, l; public uint time; public POINT p; }
    [DllImport("user32.dll", SetLastError = true)] static extern IntPtr SetWindowsHookExW(int id, HookProc f, IntPtr module, uint thread);
    [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr hook);
    [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr what, IntPtr info);
    [DllImport("user32.dll")] static extern int GetMessageW(out MSG m, IntPtr h, uint low, uint high);
    [DllImport("user32.dll")] static extern bool PostThreadMessageW(uint thread, uint message, IntPtr w, IntPtr l);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr GetModuleHandleW(string name);
    [StructLayout(LayoutKind.Sequential)] struct GUITHREADINFO { public int size, flags; public IntPtr active, focus, capture, menuOwner, moveSize, caret; public RECT caretRect; }
    [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread, ref GUITHREADINFO info);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeoutW(IntPtr h, uint msg, IntPtr w, string l, uint flags, uint ms, out UIntPtr result);
    [DllImport("user32.dll")] static extern uint MapVirtualKeyW(uint code, uint type);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, EnumProc f, IntPtr l);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr h, StringBuilder s, int n);
    [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr process, int what, [Out] IntPtr[] info, int size, out int got);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextLengthW(IntPtr h);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] static extern IntPtr GetWindowLongPtr(IntPtr h, int i);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] static extern bool PostMessageW(IntPtr h, uint msg, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
    [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, uint flags);
    [DllImport("shcore.dll")] static extern int GetDpiForMonitor(IntPtr monitor, int type, out uint x, out uint y);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out RECT r, int size);
    [DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")] static extern int DwmGetCloaked(IntPtr h, int attr, out int v, int size);
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageNameW(IntPtr h, uint flags, StringBuilder s, ref uint n);

    const uint INPUT_MOUSE = 0, INPUT_KEYBOARD = 1;
    const uint KEYUP = 0x2, UNICODE = 0x4, EXTENDED = 0x1;
    const uint WHEEL = 0x0800, HWHEEL = 0x1000;
    const uint EM_REPLACESEL = 0xC2;
    const long ES_MULTILINE = 0x4, ES_READONLY = 0x800;
    const int BOX_WAIT_MS = 2500, HAS_TEXT_MS = 1200, HAS_TEXT_MAX = 500000;
    static readonly IntPtr MARK = new IntPtr(0x564D5852);      // "VMXR": input Vormir made

    /* ------------------------------------------------------------- the loop */
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue, RecursionLimit = 64 };

    public static void Run()
    {
        // UI Automation clients belong on an MTA thread; the clipboard gets its own STA thread when used.
        var t = new Thread(Loop) { IsBackground = false };
        t.SetApartmentState(ApartmentState.MTA);
        t.Start();
        t.Join();
    }

    static void Loop()
    {
        // Real (physical) pixels everywhere: per-monitor v2 for the process, and for this thread
        // in case PowerShell already chose the process's mode.
        try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch (Exception) { }
        bool dpiOk = false;
        try { dpiOk = SetThreadDpiAwarenessContext(new IntPtr(-4)) != IntPtr.Zero; } catch (Exception) { }
        var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
        var output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true };
        Out = output;
        output.WriteLine(Json.Serialize(new D { { "ready", true }, { "pid", Process.GetCurrentProcess().Id }, { "dpiAware", dpiOk } }));
        string line;
        while ((line = input.ReadLine()) != null)
        {
            if (line.Trim().Length == 0) continue;
            object id = null;
            var reply = new D();
            try
            {
                var req = Json.Deserialize<D>(line);
                id = req.ContainsKey("id") ? req["id"] : null;
                reply["result"] = Dispatch(Str(req, "op", ""), req);
            }
            catch (Exception e)
            {
                var inner = e is System.Reflection.TargetInvocationException && e.InnerException != null ? e.InnerException : e;
                reply["error"] = inner is ElementNotAvailableException
                    ? "That element is gone (the window changed). Read the screen again."
                    : inner.Message;
            }
            reply["id"] = id;
            string json;
            try { json = Json.Serialize(reply); }
            catch (Exception e) { json = Json.Serialize(new D { { "error", "The reply couldn't be encoded: " + e.Message }, { "id", id } }); }
            lock (OutLock) output.WriteLine(json);
        }
    }

    /* ------------------------------------------------------------- keys the app waits for
       Windows tells an app when its shortcut goes down, not when it is let go, and Esc has to stay every app's own key.
       So a thread looks, 60 times a second, whether the talk keys are still down and whether Esc was pressed twice. It
       looks at no other key and keeps nothing. What it sees goes out as {"event": "talk_up"} or {"event": "esc_twice"}.
       The same look notices the user's own hands (LookAtHands), so that Helios can wait for them. */
    const int LOOK_MS = 16, TWICE_MS = 1000, OWN_ESC_MS = 500;
    static readonly object OutLock = new object();
    static StreamWriter Out;
    static volatile ushort[] talkKeys = new ushort[0];
    static volatile bool talking;
    static volatile int ownEsc;
    static Thread looking;

    static object WatchKeys(string talk)
    {
        talkKeys = Combo(talk).ToArray();
        StartLooking();
        return new D { { "watching", true } };
    }
    static void StartLooking()
    {
        if (looking == null) { looking = new Thread(LookAtKeys) { IsBackground = true }; looking.Start(); }
    }

    /* When the user last moved, clicked or typed, and in which program they clicked or typed: never which key. Windows
       says when the last input was; Helios's own (ownInput) is left out. Input that left the pointer where it was, or
       came with a mouse button down, is a click, a key or the wheel. */
    const int OWN_INPUT_MS = 150, MAX_USED = 64;
    static volatile int ownInput, ownMouse;
    static uint lastInput; static POINT lastAt; static bool handsKnown;
    static int handsAt; static bool handsSeen;
    static readonly Dictionary<uint, int> usedAt = new Dictionary<uint, int>();       // program -> when
    static readonly Dictionary<uint, int> overAt = new Dictionary<uint, int>();       // the same for the one under the pointer: a key, or the wheel there
    static void Own(bool mouse) { ownInput = Environment.TickCount; if (mouse) ownMouse = ownInput; }
    static uint ProgramOf(IntPtr h)
    {
        uint pid = 0;
        IntPtr root = h == IntPtr.Zero ? h : GetAncestor(h, 2);
        if (root != IntPtr.Zero) GetWindowThreadProcessId(root, out pid);
        return pid;
    }
    static void Mark(Dictionary<uint, int> at, uint pid, int now)
    {
        if (pid == 0) return;
        if (at.Count >= MAX_USED && !at.ContainsKey(pid)) at.Clear();
        at[pid] = now;
    }
    static void LookAtHands(int now)
    {
        var info = new LASTINPUTINFO { size = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO)) };
        POINT p;
        if (!GetLastInputInfo(ref info) || !GetCursorPos(out p)) return;
        bool button = Down(0x01) || Down(0x02) || Down(0x04), fresh = info.time != lastInput, moved = p.X != lastAt.X || p.Y != lastAt.Y;
        bool known = handsKnown;
        lastInput = info.time; lastAt = p; handsKnown = true;
        // While Helios types, the mouse is still the user's.
        bool ours = unchecked(now - ownMouse) <= OWN_INPUT_MS;
        fresh = fresh && !ours && unchecked(now - ownInput) > OWN_INPUT_MS; moved = moved && !ours; button = button && !ours;
        if (!known || !(fresh || moved || button)) return;
        lock (usedAt)
        {
            handsAt = now; handsSeen = true;
            if (button) { Mark(usedAt, ProgramOf(WindowFromPoint(p)), now); return; }
            if (moved) return;
            Mark(usedAt, ProgramOf(GetForegroundWindow()), now);
            Mark(overAt, ProgramOf(WindowFromPoint(p)), now);
        }
    }
    static object Cursor()
    {
        StartLooking();
        POINT p; GetCursorPos(out p);
        int now = Environment.TickCount;
        lock (usedAt)
        {
            D used = new D(), over = new D();
            foreach (var u in usedAt) used[u.Key.ToString()] = Math.Max(0, unchecked(now - u.Value));
            foreach (var u in overAt) over[u.Key.ToString()] = Math.Max(0, unchecked(now - u.Value));
            return new D { { "x", p.X }, { "y", p.Y }, { "idle", handsSeen ? Math.Max(0, unchecked(now - handsAt)) : -1 }, { "used", used }, { "over", over } };
        }
    }
    static bool Down(ushort vk) { return (GetAsyncKeyState(vk) & 0x8000) != 0; }
    static void Tell(string name) { lock (OutLock) Out.WriteLine("{\"event\":\"" + name + "\"}"); }
    static void LookAtKeys()
    {
        bool was = Down(0x1B); int first = 0; bool once = false;
        while (true)
        {
            Thread.Sleep(LOOK_MS);
            bool esc = Down(0x1B);
            int now = Environment.TickCount;
            try { LookAtHands(now); } catch (Exception) { /* a window that just closed: the next look is in 16 ms */ }
            if (esc && !was && unchecked(now - ownEsc) > OWN_ESC_MS)
            {
                if (once && unchecked(now - first) <= TWICE_MS) { once = false; Tell("esc_twice"); }
                else { once = true; first = now; }
            }
            was = esc;
            if (talking && talkKeys.Any(k => !Down(k))) { talking = false; Tell("talk_up"); }
        }
    }

    /* The talk key, when another app has it too. Windows gives a shortcut to whoever asked first, so this one is caught
       before Windows looks for its owner, and goes no further: {"event": "talk_down"}. It compares each key with the
       talk key and nothing else, keeps nothing, and passes everything else on untouched. */
    const int KEYBOARD_HOOK = 13, HOOK_WAIT_MS = 3000;
    const uint WM_KEYDOWN = 0x100, WM_SYSKEYDOWN = 0x104, WM_QUIT = 0x12;
    static HookProc catching;                   // kept here, or it would be cleaned up while Windows still calls it
    static uint hookThread;
    static bool caught;                         // the key is down and was ours

    static object TakeKey(bool on)
    {
        if (hookThread != 0) { PostThreadMessageW(hookThread, WM_QUIT, IntPtr.Zero, IntPtr.Zero); hookThread = 0; }
        caught = false;
        if (!on) return new D { { "taken", false } };
        bool set = false;
        var ready = new ManualResetEvent(false);
        var t = new Thread(() =>
        {
            catching = Catch;
            IntPtr hook = SetWindowsHookExW(KEYBOARD_HOOK, catching, GetModuleHandleW(null), 0);
            set = hook != IntPtr.Zero;
            if (set) hookThread = GetCurrentThreadId();
            ready.Set();
            if (!set) return;
            MSG m;
            while (GetMessageW(out m, IntPtr.Zero, 0, 0) > 0) { }
            UnhookWindowsHookEx(hook);
        }) { IsBackground = true, Priority = ThreadPriority.Highest };
        t.Start();
        ready.WaitOne(HOOK_WAIT_MS);
        if (!set) throw new InvalidOperationException("Windows wouldn't share its keyboard.");
        return new D { { "taken", true } };
    }
    static IntPtr Catch(int code, IntPtr what, IntPtr info)
    {
        var keys = talkKeys;
        if (code >= 0 && keys.Length > 1)
        {
            var k = (KBDLLHOOKSTRUCT)Marshal.PtrToStructure(info, typeof(KBDLLHOOKSTRUCT));
            if (k.vk == keys[keys.Length - 1] && k.extra != MARK)
            {
                uint w = unchecked((uint)what.ToInt64());
                bool down = w == WM_KEYDOWN || w == WM_SYSKEYDOWN;
                // Held, it repeats: the first is the press, and all of them are ours until it goes up.
                if (caught) { if (!down) caught = false; return new IntPtr(1); }
                if (down && OnlyThese(keys)) { caught = true; ThreadPool.QueueUserWorkItem(_ => Tell("talk_down")); return new IntPtr(1); }
            }
        }
        return CallNextHookEx(IntPtr.Zero, code, what, info);
    }
    // Ctrl, Alt, Shift and Win: those of the talk key are down, and the others aren't.
    static bool OnlyThese(ushort[] keys)
    {
        foreach (ushort m in new ushort[] { 0x11, 0x12, 0x10 }) if (Down(m) != keys.Contains(m)) return false;
        return (Down(0x5B) || Down(0x5C)) == keys.Contains((ushort)0x5B);
    }

    static object Dispatch(string op, D a)
    {
        switch (op)
        {
            case "ping": return new D { { "ok", true } };
            case "watch_keys": return WatchKeys(Str(a, "talk"));
            case "take_key": return TakeKey(Int(a, "on", 1) == 1);
            case "talk": talking = talkKeys.All(Down); return new D { { "held", talking } };
            case "displays": return Displays();
            case "cursor": return Cursor();
            case "screenshot": return Screenshot(a);
            case "click": return Click(Int(a, "x"), Int(a, "y"), Str(a, "button", "left"), Int(a, "count", 1), Int(a, "glide", 0));
            case "move": Glide(Int(a, "x"), Int(a, "y"), Int(a, "glide", 0)); return new D { { "moved", true } };
            case "start_apps": return StartApps().Select(x => x[0]).OrderBy(x => x).ToList();
            case "release": Send(Mouse(0x4), Mouse(0x10), Mouse(0x40)); return new D { { "released", true } };
            case "drag": return Drag(Int(a, "x1"), Int(a, "y1"), Int(a, "x2"), Int(a, "y2"), Int(a, "glide", 350));
            case "scroll": return Scroll(a);
            case "type": return TypeText(Str(a, "text", ""));
            case "has_text": return HasText(Str(a, "text", ""));
            case "key": return Key(Str(a, "keys", ""), Math.Max(1, Math.Min(Int(a, "repeat", 1), 50)));
            case "clipboard_get": return new D { { "text", OnSta(() => WF.Clipboard.ContainsText() ? WF.Clipboard.GetText() : "") } };
            case "clipboard_set": { var s = Str(a, "text", ""); OnSta(() => { WF.Clipboard.SetText(s.Length == 0 ? " " : s); return ""; }); return new D { { "copied", s.Length } }; }
            case "windows": return Windows();
            case "foreground": return WindowInfo(GetForegroundWindow());
            case "at": return At(Int(a, "x"), Int(a, "y"));
            case "window": return WindowOp(a);
            case "launch": return Launch(Str(a, "name", ""));
            case "ui_read": return UiRead(a);
            case "focused": return Focused();
            case "chat_read": return ChatRead(a);
            case "chat_rows": return ChatRows(a);
            case "ui_act": return UiAct(Int(a, "element"), Str(a, "action", "click"), Str(a, "text", ""), Int(a, "quiet", 0) == 1);
            default: throw new ArgumentException("unknown op: " + op);
        }
    }

    /* ------------------------------------------------------------- args */
    static string Str(D a, string k, string def = null)
    {
        object v;
        if (a.TryGetValue(k, out v) && v != null) return Convert.ToString(v);
        if (def == null) throw new ArgumentException(k + " is required");
        return def;
    }
    static int Int(D a, string k, int? def = null)
    {
        object v;
        if (a.TryGetValue(k, out v) && v != null) return (int)Math.Round(Convert.ToDouble(v));
        if (def == null) throw new ArgumentException(k + " is required");
        return def.Value;
    }
    static long Long(D a, string k)
    {
        object v;
        return a.TryGetValue(k, out v) && v != null ? Convert.ToInt64(v) : 0;
    }
    static T OnSta<T>(Func<T> f)
    {
        T result = default(T); Exception err = null;
        var t = new Thread(() => { try { result = f(); } catch (Exception e) { err = e; } });
        t.SetApartmentState(ApartmentState.STA);
        t.Start();
        if (!t.Join(5000)) throw new TimeoutException("The clipboard is busy.");
        if (err != null) throw err;
        return result;
    }
    // A call that may block (UI Automation patterns can wait for a dialog they open): give it a few seconds.
    static bool Within(int ms, Action f)
    {
        Exception err = null;
        var t = new Thread(() => { try { f(); } catch (Exception e) { err = e; } }) { IsBackground = true };
        t.SetApartmentState(ApartmentState.MTA);
        t.Start();
        bool done = t.Join(ms);
        if (err != null) throw err;
        return done;
    }

    /* ------------------------------------------------------------- screens */
    static object Displays()
    {
        var list = new List<D>();
        var all = WF.Screen.AllScreens;
        for (int i = 0; i < all.Length; i++)
        {
            var b = all[i].Bounds;
            list.Add(new D { { "index", i }, { "primary", all[i].Primary }, { "bounds", new[] { b.X, b.Y, b.Width, b.Height } } });
        }
        return list;
    }

    static object Screenshot(D a)
    {
        var screens = WF.Screen.AllScreens;
        int index = Int(a, "display", -1);
        if (index < 0 || index >= screens.Length) index = Array.FindIndex(screens, s => s.Primary);
        Rectangle area = screens[Math.Max(0, index)].Bounds;
        long handle = Long(a, "handle");
        IntPtr shotOf = IntPtr.Zero;
        if (handle != 0)
        {
            var h = new IntPtr(handle);
            if (!IsWindow(h)) throw new ArgumentException("That window is closed.");
            if (IsIconic(h)) throw new ArgumentException("That window is minimised. Restore it with desktop_window first.");
            var r = Bounds(h);
            var win = Rectangle.FromLTRB(r.L, r.T, r.R, r.B);
            win.Intersect(WF.SystemInformation.VirtualScreen);
            if (win.Width < 8 || win.Height < 8) throw new ArgumentException("That window is not on screen.");
            area = win;
            shotOf = h;
        }
        // A close-up: this part of the screen, [left, top, width, height], enlarged.
        double grow = 1.0;
        object part;
        if (a.TryGetValue("region", out part) && part is System.Collections.IEnumerable && !(part is string))
        {
            var p = ((System.Collections.IEnumerable)part).Cast<object>().Select(o => Convert.ToInt32(o)).ToArray();
            if (p.Length != 4) throw new ArgumentException("A region has four numbers.");
            area = Rectangle.Intersect(new Rectangle(p[0], p[1], p[2], p[3]), WF.SystemInformation.VirtualScreen);
            if (area.Width < 8 || area.Height < 8) throw new ArgumentException("That region is not on screen.");
            shotOf = IntPtr.Zero;
            grow = 3.0;
        }
        int max = Math.Max(320, Math.Min(Int(a, "max", 1600), 3840));
        int quality = Math.Max(40, Math.Min(Int(a, "quality", 80), 95));
        var hide = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        object hideObj;
        if (a.TryGetValue("hide", out hideObj) && hideObj is System.Collections.IEnumerable && !(hideObj is string))
            foreach (var o in (System.Collections.IEnumerable)hideObj) hide.Add(Convert.ToString(o));

        var self = new HashSet<long>();
        object selfObj;
        if (a.TryGetValue("self", out selfObj) && selfObj is System.Collections.IEnumerable && !(selfObj is string))
            foreach (var o in (System.Collections.IEnumerable)selfObj) self.Add(Convert.ToInt64(o));

        POINT cur; GetCursorPos(out cur);
        double scale = Math.Min(grow, (double)max / area.Width);
        if (grow > 1.0) scale = Math.Min(scale, (double)max / area.Height);
        int w = Math.Max(1, (int)Math.Round(area.Width * scale)), hgt = Math.Max(1, (int)Math.Round(area.Height * scale));
        int hidden = 0;
        using (var full = new Bitmap(area.Width, area.Height, PixelFormat.Format24bppRgb))
        {
            using (var g = Graphics.FromImage(full))
            {
                bool drawn = shotOf != IntPtr.Zero && DrawWindow(shotOf, g, area);
                if (!drawn) g.CopyFromScreen(area.Left, area.Top, 0, 0, area.Size, CopyPixelOperation.SourceCopy);
                if (hide.Count > 0 && !drawn)
                {
                    using (var fill = new SolidBrush(Color.FromArgb(255, 14, 10, 24)))
                    using (var ink = new SolidBrush(Color.FromArgb(255, 150, 140, 190)))
                    using (var font = new Font("Segoe UI", 14f))
                    using (var above = new Region(Rectangle.Empty))
                        // Top to bottom: black out only what is visible of a hidden app's window,
                        // not the parts other windows cover.
                        foreach (var wi in WindowList(true))
                        {
                            if ((bool)wi["minimized"]) continue;
                            var b = (int[])wi["bounds"];
                            var rr = new Rectangle(b[0] - area.Left, b[1] - area.Top, b[2], b[3]);
                            if (hide.Contains((string)wi["app"]))
                            {
                                using (var seen = new Region(rr))
                                {
                                    seen.Exclude(above);
                                    var box = seen.GetBounds(g);
                                    if (box.Width >= 1 && box.Height >= 1)
                                    {
                                        g.FillRegion(fill, seen);
                                        // The label goes in the biggest visible piece, if it fits there.
                                        RectangleF best = RectangleF.Empty;
                                        foreach (var piece in seen.GetRegionScans(new Matrix()))
                                            if (piece.Width * piece.Height > best.Width * best.Height) best = piece;
                                        if (best.Width >= 190 && best.Height >= 44)
                                            g.DrawString("Hidden by Vormir", font, ink, best.X + 16, best.Y + 12);
                                        hidden++;
                                    }
                                }
                            }
                            // See-through layers cover nothing: click-through windows, and Vormir's own
                            // layered windows (its on-screen effects and approval card), even while hovered.
                            long ex = GetWindowLongPtr(new IntPtr((long)wi["handle"]), -20).ToInt64();
                            bool seeThrough = (ex & 0x20) != 0 || ((ex & 0x80000) != 0 && self.Contains((long)wi["pid"]));
                            if (!seeThrough) above.Union(rr);
                        }
                }
                // The pointer is not in a screen capture: draw where it is, so Helios knows.
                int cx = cur.X - area.Left, cy = cur.Y - area.Top;
                if (cx >= 0 && cy >= 0 && cx < area.Width && cy < area.Height)
                {
                    float k = (float)Math.Max(1.0, 1.0 / scale);
                    var arrow = new[] { new PointF(cx, cy), new PointF(cx, cy + 17 * k), new PointF(cx + 4.5f * k, cy + 12.5f * k), new PointF(cx + 11.5f * k, cy + 12.5f * k) };
                    g.SmoothingMode = SmoothingMode.AntiAlias;
                    using (var white = new SolidBrush(Color.White)) g.FillPolygon(white, arrow);
                    using (var pen = new Pen(Color.Black, 1.2f * k)) g.DrawPolygon(pen, arrow);
                }
            }
            using (var small = new Bitmap(w, hgt, PixelFormat.Format24bppRgb))
            {
                using (var g2 = Graphics.FromImage(small))
                {
                    g2.InterpolationMode = InterpolationMode.HighQualityBicubic;
                    g2.PixelOffsetMode = PixelOffsetMode.HighQuality;
                    g2.DrawImage(full, 0, 0, w, hgt);
                }
                var codec = ImageCodecInfo.GetImageEncoders().First(c => c.MimeType == "image/jpeg");
                var ps = new EncoderParameters(1);
                ps.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)quality);
                using (var ms = new MemoryStream())
                {
                    small.Save(ms, codec, ps);
                    return new D {
                        { "image", Convert.ToBase64String(ms.ToArray()) }, { "mime", "image/jpeg" },
                        { "width", w }, { "height", hgt }, { "scale", scale },
                        { "origin", new[] { area.Left, area.Top } }, { "display", index }, { "hidden", hidden },
                        { "cursor", new[] { (int)Math.Round((cur.X - area.Left) * scale), (int)Math.Round((cur.Y - area.Top) * scale) } },
                    };
                }
            }
        }
    }

    /* ------------------------------------------------------------- mouse */
    static INPUT Mouse(uint flags, int data = 0)
    {
        return new INPUT { type = INPUT_MOUSE, u = new INPUTUNION { mi = new MOUSEINPUT { dwFlags = flags, mouseData = unchecked((uint)data), extra = MARK } } };
    }
    static void Send(params INPUT[] events)
    {
        if (events.Length == 0) return;
        bool mouse = events.Any(e => e.type == INPUT_MOUSE);
        Own(mouse);
        uint sent = SendInput((uint)events.Length, events, Marshal.SizeOf(typeof(INPUT)));
        Own(mouse);
        if (sent != events.Length) throw new InvalidOperationException("Windows refused the input (another app may be running as administrator).");
    }

    // Move the pointer there, easing in like a hand would, over about `ms` milliseconds.
    static void Glide(int x, int y, int ms)
    {
        POINT p; GetCursorPos(out p);
        int steps = Math.Max(1, Math.Min(ms, 1500) / 10);
        for (int i = 1; i < steps; i++)
        {
            double t = (double)i / steps, e = 1 - Math.Pow(1 - t, 3);
            Own(true);
            SetCursorPos((int)Math.Round(p.X + (x - p.X) * e), (int)Math.Round(p.Y + (y - p.Y) * e));
            Thread.Sleep(10);
        }
        Own(true);
        if (!SetCursorPos(x, y)) throw new InvalidOperationException("Could not move the pointer.");
    }

    static readonly Dictionary<string, uint[]> Buttons = new Dictionary<string, uint[]> {
        { "left", new uint[] { 0x2, 0x4 } }, { "right", new uint[] { 0x8, 0x10 } }, { "middle", new uint[] { 0x20, 0x40 } } };

    static object Click(int x, int y, string button, int count, int glide)
    {
        uint[] f;
        if (!Buttons.TryGetValue(button, out f)) throw new ArgumentException("button is left, right or middle");
        Glide(x, y, glide);
        Thread.Sleep(30);
        for (int i = 0; i < Math.Max(1, Math.Min(count, 3)); i++) { Send(Mouse(f[0]), Mouse(f[1])); Thread.Sleep(55); }
        return new D { { "clicked", new[] { x, y } }, { "button", button }, { "count", count } };
    }

    static object Drag(int x1, int y1, int x2, int y2, int glide)
    {
        Glide(x1, y1, 90);
        Send(Mouse(0x2)); Thread.Sleep(80);
        try { Glide(x2, y2, Math.Max(150, glide)); Thread.Sleep(80); }
        finally { Send(Mouse(0x4)); }
        return new D { { "dragged", new[] { x1, y1, x2, y2 } } };
    }

    static object Scroll(D a)
    {
        if (a.ContainsKey("x") && a.ContainsKey("y")) Glide(Int(a, "x"), Int(a, "y"), Int(a, "glide", 0));
        string dir = Str(a, "direction", "down");
        int n = Math.Max(1, Math.Min(Int(a, "amount", 5), 50));
        bool horizontal = dir == "left" || dir == "right";
        int delta = (dir == "up" || dir == "right") ? 120 : -120;
        for (int i = 0; i < n; i++) { Send(Mouse(horizontal ? HWHEEL : WHEEL, delta)); Thread.Sleep(16); }
        return new D { { "scrolled", dir }, { "amount", n } };
    }

    /* ------------------------------------------------------------- keyboard */
    static readonly Dictionary<string, ushort> VK = new Dictionary<string, ushort>(StringComparer.OrdinalIgnoreCase) {
        { "ctrl", 0x11 }, { "control", 0x11 }, { "shift", 0x10 }, { "alt", 0x12 }, { "win", 0x5B }, { "windows", 0x5B }, { "cmd", 0x5B }, { "meta", 0x5B },
        { "enter", 0x0D }, { "return", 0x0D }, { "tab", 0x09 }, { "esc", 0x1B }, { "escape", 0x1B }, { "space", 0x20 },
        { "backspace", 0x08 }, { "delete", 0x2E }, { "del", 0x2E }, { "insert", 0x2D }, { "home", 0x24 }, { "end", 0x23 },
        { "pageup", 0x21 }, { "pagedown", 0x22 }, { "up", 0x26 }, { "down", 0x28 }, { "left", 0x25 }, { "right", 0x27 },
        { "capslock", 0x14 }, { "printscreen", 0x2C }, { "menu", 0x5D }, { "apps", 0x5D }, { "plus", 0xBB }, { "minus", 0xBD },
        { "volumeup", 0xAF }, { "volumedown", 0xAE }, { "volumemute", 0xAD }, { "playpause", 0xB3 }, { "nexttrack", 0xB0 }, { "prevtrack", 0xB1 },
    };
    static readonly HashSet<ushort> Extended = new HashSet<ushort> { 0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x2C, 0x2D, 0x2E, 0x5B, 0x5D, 0x6F, 0xAD, 0xAE, 0xAF, 0xB0, 0xB1, 0xB3 };

    static INPUT KeyEvent(ushort vk, bool up)
    {
        uint flags = (up ? KEYUP : 0) | (Extended.Contains(vk) ? EXTENDED : 0);
        return new INPUT { type = INPUT_KEYBOARD, u = new INPUTUNION { ki = new KEYBDINPUT { vk = vk, scan = (ushort)MapVirtualKeyW(vk, 0), flags = flags, extra = MARK } } };
    }

    static List<ushort> Combo(string combo)
    {
        var codes = new List<ushort>();
        string s = combo.Trim();
        if (s.Length == 0) throw new ArgumentException("No keys given.");
        // "ctrl++" means ctrl and plus
        var parts = s == "+" ? new[] { "+" } : s.EndsWith("++") ? s.Substring(0, s.Length - 2).Split('+').Concat(new[] { "+" }).ToArray() : s.Split('+');
        foreach (var raw in parts)
        {
            string p = raw.Trim();
            ushort vk;
            if (VK.TryGetValue(p, out vk)) { codes.Add(vk); continue; }
            int fn;
            if (p.Length >= 2 && (p[0] == 'f' || p[0] == 'F') && int.TryParse(p.Substring(1), out fn) && fn >= 1 && fn <= 24) { codes.Add((ushort)(0x6F + fn)); continue; }
            if (p.Length == 1)
            {
                short scan = VkKeyScanW(p[0]);
                if (scan == -1) throw new ArgumentException("This keyboard has no key for " + p);
                if ((scan & 0x100) != 0 && !codes.Contains(0x10)) codes.Insert(0, 0x10);
                codes.Add((ushort)(scan & 0xFF));
                continue;
            }
            throw new ArgumentException("Unknown key: " + p + ". Keys look like ctrl+s, alt+tab, enter, f5.");
        }
        return codes;
    }

    static object Key(string combo, int repeat)
    {
        var codes = Combo(combo);
        if (codes.Contains(0x1B)) ownEsc = Environment.TickCount;        // Helios's own Esc isn't the user's
        for (int i = 0; i < repeat; i++)
        {
            var events = codes.Select(c => KeyEvent(c, false)).Concat(Enumerable.Reverse(codes).Select(c => KeyEvent(c, true))).ToArray();
            Send(events);
            Thread.Sleep(30);
        }
        return new D { { "pressed", combo }, { "times", repeat } };
    }

    static readonly HashSet<string> Shell = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { "explorer.exe", "searchhost.exe", "searchapp.exe", "searchui.exe", "startmenuexperiencehost.exe", "shellexperiencehost.exe" };
    static bool IsShell(uint pid) { return pid != 0 && Shell.Contains(AppOf(pid)[0]); }

    static object TypeText(string text)
    {
        // A Notepad that just opened has no box yet: wait for it, as keys sent there get lost and mixed up.
        bool notepad = (string)WindowInfo(GetForegroundWindow())["app"] == "notepad.exe";
        for (var since = DateTime.UtcNow; notepad && FocusedBox() == IntPtr.Zero && (DateTime.UtcNow - since).TotalMilliseconds < BOX_WAIT_MS;) Thread.Sleep(30);
        if (Insert(text)) return new D { { "typed", text.Length }, { "via", "insert" } };
        if (notepad) throw new InvalidOperationException("The cursor isn't in Notepad's text, so nothing was typed.");
        var events = new List<INPUT>();
        foreach (char c in text.Replace("\r\n", "\n"))
        {
            if (c == '\r') continue;
            if (c == '\n' || c == '\t')
            {
                ushort vk = (ushort)(c == '\n' ? 0x0D : 0x09);
                events.Add(KeyEvent(vk, false)); events.Add(KeyEvent(vk, true));
                continue;
            }
            events.Add(new INPUT { type = INPUT_KEYBOARD, u = new INPUTUNION { ki = new KEYBDINPUT { scan = c, flags = UNICODE, extra = MARK } } });
            events.Add(new INPUT { type = INPUT_KEYBOARD, u = new INPUTUNION { ki = new KEYBDINPUT { scan = c, flags = UNICODE | KEYUP, extra = MARK } } });
        }
        // The user may go to another app meanwhile: the rest must not land there.
        uint into = ProgramOf(GetForegroundWindow());
        for (int i = 0; i < events.Count; i += 40)
        {
            uint front = ProgramOf(GetForegroundWindow());
            // The Start menu hands over to Search at the first letters: still where it was meant to go.
            if (front != into && IsShell(front) && IsShell(into)) into = front;
            if (into != 0 && front != 0 && front != into) throw new InvalidOperationException("Another app came to the front while typing, so only about the first " + i / 2 + " of " + text.Length + " characters were typed. Look at the box before going on, and don't type it all again.");
            Send(events.Skip(i).Take(40).ToArray());
            Thread.Sleep(8);
        }
        return new D { { "typed", text.Length }, { "via", "keys" } };
    }

    // A standard text box (Edit, RichEdit: Notepad, most dialogs) takes the whole text in one message, at the cursor
    // and with undo. The new Notepad loses and mixes up quick keys, however they are sent; this can't.
    static bool Insert(string text)
    {
        if (text.IndexOfAny(new[] { '\t', '\n', '\r' }) >= 0 && !Multiline()) return false;     // there a tab or enter is a key: it moves on
        IntPtr box = FocusedBox();
        if (box == IntPtr.Zero || (GetWindowLongPtr(box, -16).ToInt64() & ES_READONLY) != 0) return false;
        UIntPtr r;
        // "abort if hung", so a stuck app can't hold Vormir up. A null result is the one sure sign it wasn't taken.
        return SendMessageTimeoutW(box, EM_REPLACESEL, new IntPtr(1), text.Replace("\r\n", "\n").Replace("\n", "\r\n"), 0x2, 3000, out r) != IntPtr.Zero;
    }
    static bool Multiline()
    {
        IntPtr box = FocusedBox();
        return box != IntPtr.Zero && (GetWindowLongPtr(box, -16).ToInt64() & ES_MULTILINE) != 0;
    }
    static IntPtr FocusedBox()
    {
        uint pid;
        var info = new GUITHREADINFO { size = Marshal.SizeOf(typeof(GUITHREADINFO)) };
        if (!GetGUIThreadInfo(GetWindowThreadProcessId(GetForegroundWindow(), out pid), ref info) || info.focus == IntPtr.Zero) return IntPtr.Zero;
        string box = ClassOf(info.focus);
        return box == "Edit" || box.StartsWith("RichEdit", StringComparison.OrdinalIgnoreCase) ? info.focus : IntPtr.Zero;
    }

    // Does the box with the cursor hold this text now? true, false, or null when it can't be read. Only the answer
    // leaves here, never what the box holds, and a password box is not looked at.
    static object HasText(string text)
    {
        string want = NoSpaces(text);
        object seen = null;
        for (var since = DateTime.UtcNow; (DateTime.UtcNow - since).TotalMilliseconds < HAS_TEXT_MS;)
        {
            string now = null;
            if (!Within(HAS_TEXT_MS, () => { now = FocusedText(); }) || now == null) return new D { { "seen", null } };
            seen = NoSpaces(now).Contains(want);
            if ((bool)seen) break;
            Thread.Sleep(40);
        }
        return new D { { "seen", seen } };
    }
    static string NoSpaces(string s) { return new string(s.Where(c => !char.IsWhiteSpace(c) && c != '\u200B' && c != '\uFEFF').ToArray()); }
    static string FocusedText()
    {
        try
        {
            var el = AutomationElement.FocusedElement; object pat;
            if (el == null || el.Current.IsPassword) return null;
            if (el.TryGetCurrentPattern(TextPattern.Pattern, out pat)) return ((TextPattern)pat).DocumentRange.GetText(HAS_TEXT_MAX);
            if (el.TryGetCurrentPattern(ValuePattern.Pattern, out pat)) return ((ValuePattern)pat).Current.Value;
        }
        catch (Exception) { }                                              // gone, or not readable: not known
        return null;
    }

    /* ------------------------------------------------------------- windows */
    // Ask a window to draw itself (PW_RENDERFULLCONTENT), so windows over it don't show
    // in its picture. Returns false (and the caller copies the screen) if it can't.
    static bool DrawWindow(IntPtr h, Graphics g, Rectangle area)
    {
        RECT wr;
        if (!GetWindowRect(h, out wr)) return false;
        int ww = wr.R - wr.L, wh = wr.B - wr.T;
        if (ww < 8 || wh < 8 || ww > 16384 || wh > 16384) return false;
        using (var whole = new Bitmap(ww, wh, PixelFormat.Format32bppArgb))
        {
            bool ok;
            using (var wg = Graphics.FromImage(whole))
            {
                IntPtr dc = wg.GetHdc();
                try { ok = PrintWindow(h, dc, 2); }
                finally { wg.ReleaseHdc(dc); }
            }
            if (!ok || Blank(whole)) return false;
            // An app that doesn't know about display scaling draws itself at 100%: stretch it to its size on screen.
            double f = WindowScale(h);
            var src = new Rectangle(0, 0, (int)Math.Round(ww / f), (int)Math.Round(wh / f));
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.DrawImage(whole, new Rectangle(wr.L - area.Left, wr.T - area.Top, ww, wh), src, GraphicsUnit.Pixel);
            return true;
        }
    }

    static double WindowScale(IntPtr h)
    {
        try
        {
            uint own = GetDpiForWindow(h), x, y;
            if (own == 0 || GetDpiForMonitor(MonitorFromWindow(h, 2), 0, out x, out y) != 0 || x == 0) return 1.0;
            double f = (double)x / own;
            return f > 1.01 && f < 4.01 ? f : 1.0;
        }
        catch (EntryPointNotFoundException) { return 1.0; }
        catch (DllNotFoundException) { return 1.0; }
    }

    // Some apps answer PrintWindow with an empty (all black) picture.
    static bool Blank(Bitmap b)
    {
        int stepX = Math.Max(1, b.Width / 16), stepY = Math.Max(1, b.Height / 16);
        for (int y = stepY / 2; y < b.Height; y += stepY)
            for (int x = stepX / 2; x < b.Width; x += stepX)
            {
                var c = b.GetPixel(x, y);
                if (c.R > 8 || c.G > 8 || c.B > 8) return false;
            }
        return true;
    }

    static RECT Bounds(IntPtr h)
    {
        RECT r;
        if (DwmGetWindowAttribute(h, 9, out r, Marshal.SizeOf(typeof(RECT))) != 0) GetWindowRect(h, out r);   // 9: the visible frame
        return r;
    }

    static readonly Dictionary<uint, string[]> Apps = new Dictionary<uint, string[]>();
    static string[] AppOf(uint pid)
    {
        string[] known;
        if (Apps.TryGetValue(pid, out known)) return known;
        string exe = "unknown", name = "Unknown app";
        IntPtr h = OpenProcess(0x1000, false, pid);                       // query limited information
        if (h != IntPtr.Zero)
        {
            try
            {
                var sb = new StringBuilder(1024); uint n = (uint)sb.Capacity;
                if (QueryFullProcessImageNameW(h, 0, sb, ref n))
                {
                    string full = sb.ToString();
                    exe = Path.GetFileName(full).ToLowerInvariant();
                    name = Path.GetFileNameWithoutExtension(full);
                    try { var d = FileVersionInfo.GetVersionInfo(full).FileDescription; if (!string.IsNullOrWhiteSpace(d)) name = d.Trim(); } catch (Exception) { }
                }
            }
            finally { CloseHandle(h); }
        }
        var info = new[] { exe, name };
        if (Apps.Count > 500) Apps.Clear();
        Apps[pid] = info;
        return info;
    }

    // What a person calls the app. Store apps all run in one host, and some programs describe themselves as
    // "Notepad.exe": their windows end their title with the name.
    static string NameOf(string[] app, string title)
    {
        if (app[0] == "explorer.exe") return "File Explorer";
        bool program = app[1].EndsWith(".exe", StringComparison.OrdinalIgnoreCase);
        if (app[0] == "applicationframehost.exe" || program)
        {
            int at = title.LastIndexOf(" - ", StringComparison.Ordinal);
            string last = (at < 0 ? title : title.Substring(at + 3)).Trim();
            if ((at >= 0 || !program) && last.Length > 0 && last.Length <= 40) return last;
        }
        return program ? app[1].Substring(0, app[1].Length - 4) : app[1].EndsWith(".Root") ? app[1].Substring(0, app[1].Length - 5) : app[1];
    }

    static D WindowInfo(IntPtr h)
    {
        if (h == IntPtr.Zero) return new D { { "handle", 0L }, { "app", "unknown" }, { "appName", "Nothing" }, { "title", "" } };
        uint pid; GetWindowThreadProcessId(h, out pid);
        var app = AppOf(pid);
        int len = GetWindowTextLengthW(h);
        var sb = new StringBuilder(len + 1);
        GetWindowTextW(h, sb, sb.Capacity);
        var r = Bounds(h);
        return new D {
            { "handle", h.ToInt64() }, { "pid", (long)pid }, { "app", app[0] }, { "appName", NameOf(app, sb.ToString()) }, { "title", sb.ToString() },
            { "bounds", new[] { r.L, r.T, r.R - r.L, r.B - r.T } }, { "minimized", IsIconic(h) }, { "maximized", IsZoomed(h) },
        };
    }

    // The windows a person would call windows. everything: also untitled, tool and tiny
    // windows (popups, menus, quick-access panels), for blacking out hidden apps.
    static List<D> WindowList(bool everything = false)
    {
        var list = new List<D>();
        IntPtr fg = GetForegroundWindow();
        EnumWindows((h, l) =>
        {
            if (!IsWindowVisible(h)) return true;
            int cloaked;
            if (DwmGetCloaked(h, 14, out cloaked, 4) == 0 && cloaked != 0) return true;   // on another virtual desktop, or a hidden store app
            if (everything) { var all = WindowInfo(h); all["focused"] = h == fg; list.Add(all); return true; }
            if (GetWindowTextLengthW(h) == 0) return true;
            long ex = GetWindowLongPtr(h, -20).ToInt64();
            if ((ex & 0x80) != 0 && (ex & 0x40000) == 0) return true;                       // a tool window, unless it says it is an app window
            var info = WindowInfo(h);
            var b = (int[])info["bounds"];
            if (!(bool)info["minimized"] && (b[2] < 40 || b[3] < 30)) return true;
            info["focused"] = h == fg;
            list.Add(info);
            return true;
        }, IntPtr.Zero);
        return list;                                                                        // front to back
    }
    static object Windows() { return WindowList(); }

    static object At(int x, int y)
    {
        var h = WindowFromPoint(new POINT { X = x, Y = y });
        var root = h == IntPtr.Zero ? IntPtr.Zero : GetAncestor(h, 2);
        var info = WindowInfo(root);
        string name = "", role = "";
        Within(2500, () =>
        {
            var el = AutomationElement.FromPoint(new System.Windows.Point(x, y));
            var walker = TreeWalker.ControlViewWalker;
            for (int i = 0; el != null && i < 4; i++)
            {
                var c = el.Current;
                if (role.Length == 0) role = Role(c.ControlType);
                if (!string.IsNullOrWhiteSpace(c.Name)) { name = c.Name; if (i > 0) role = Role(c.ControlType); break; }
                el = walker.GetParent(el);
            }
        });
        info["element"] = new D { { "name", Clip(name, 120) }, { "role", role } };
        return info;
    }

    static bool Focus(IntPtr h)
    {
        if (IsIconic(h)) ShowWindow(h, 9);
        if (GetForegroundWindow() == h) return true;
        // Windows lets the app that last had input change the foreground: press and release Alt first.
        Send(KeyEvent(0x12, false), KeyEvent(0x12, true));
        BringWindowToTop(h);
        SetForegroundWindow(h);
        for (int i = 0; i < 20 && GetForegroundWindow() != h; i++) Thread.Sleep(15);
        return GetForegroundWindow() == h;
    }

    static object WindowOp(D a)
    {
        var h = new IntPtr(Long(a, "handle"));
        if (h == IntPtr.Zero || !IsWindow(h)) throw new ArgumentException("That window is closed. List the windows again.");
        string action = Str(a, "action", "focus");
        switch (action)
        {
            case "focus": if (!Focus(h)) throw new InvalidOperationException("Windows did not let the window come to the front."); break;
            case "minimize": ShowWindow(h, 6); break;
            case "maximize": ShowWindow(h, 3); Focus(h); break;
            case "restore": ShowWindow(h, 9); Focus(h); break;
            case "close": PostMessageW(h, 0x0010, IntPtr.Zero, IntPtr.Zero); break;
            case "move":
                ShowWindow(h, 9);
                SetWindowPos(h, IntPtr.Zero, Int(a, "x"), Int(a, "y"), Math.Max(200, Int(a, "width")), Math.Max(120, Int(a, "height")), 0x0004 | 0x0040);
                break;
            case "left":
            case "right":
            {
                // Put there directly: Win+Left moves on from where the window is, so twice is somewhere else.
                ShowWindow(h, 9); Focus(h);
                var area = WF.Screen.FromHandle(h).WorkingArea;
                int half = area.Width / 2, x = action == "left" ? area.Left : area.Left + half;
                RECT outer, seen = Bounds(h); GetWindowRect(h, out outer);            // the frame has an unseen edge
                SetWindowPos(h, IntPtr.Zero, x - (seen.L - outer.L), area.Top - (seen.T - outer.T),
                    half + (seen.L - outer.L) + (outer.R - seen.R), area.Height + (seen.T - outer.T) + (outer.B - seen.B), 0x0004 | 0x0040);
                Thread.Sleep(120);
                var now = Bounds(h);
                var info = WindowInfo(h);
                info["placed"] = Math.Abs(action == "left" ? now.L - area.Left : now.R - area.Right) <= 16 && now.R - now.L < area.Width * 3 / 4;
                return info;
            }
            default: throw new ArgumentException("action is focus, minimize, maximize, restore, close, left, right or move");
        }
        Thread.Sleep(120);
        return IsWindow(h) ? (object)WindowInfo(h) : new D { { "closed", true } };
    }

    /* Open an app by the name the user knows it by: a Start menu shortcut, or a program on PATH. */
    static int Score(string n, string want)
    {
        if (n.Contains("uninstall")) return 0;
        return n == want ? 100 : n.StartsWith(want) ? 80 - Math.Min(n.Length - want.Length, 40) : n.Contains(want) ? 40 - Math.Min(n.Length - want.Length, 30) : 0;
    }

    // The apps in Start as (name, AppUserModelID), read from shell:AppsFolder. Reading them takes a second, so they
    // are kept; when an app isn't among them, Launch reads them again (it may have just been installed).
    static List<string[]> startApps;
    static DateTime startAppsAt = DateTime.MinValue;
    static List<string[]> StartApps(double keepMinutes = 60)
    {
        if (startApps != null && DateTime.UtcNow - startAppsAt < TimeSpan.FromMinutes(keepMinutes)) return startApps;
        try
        {
            startApps = OnSta(() =>
            {
                var list = new List<string[]>();
                var type = Type.GetTypeFromProgID("Shell.Application");
                if (type == null) return list;
                object shell = Activator.CreateInstance(type);
                try
                {
                    object folder = Invoke(shell, "NameSpace", "shell:AppsFolder");
                    if (folder == null) return list;
                    object items = Invoke(folder, "Items");
                    int count = (int)items.GetType().InvokeMember("Count", System.Reflection.BindingFlags.GetProperty, null, items, null);
                    for (int i = 0; i < count && i < 2000; i++)
                    {
                        object item = Invoke(items, "Item", i);
                        if (item == null) continue;
                        string n = Convert.ToString(item.GetType().InvokeMember("Name", System.Reflection.BindingFlags.GetProperty, null, item, null));
                        string id = Convert.ToString(item.GetType().InvokeMember("Path", System.Reflection.BindingFlags.GetProperty, null, item, null));
                        if (n.Length > 0 && id.Length > 0 && id.IndexOfAny(new[] { '"', '\n', '\r' }) < 0) list.Add(new[] { n, id });
                    }
                }
                finally { Marshal.FinalReleaseComObject(shell); }
                return list;
            });
            startAppsAt = DateTime.UtcNow;
        }
        catch (Exception) { startApps = startApps ?? new List<string[]>(); }
        return startApps;
    }
    static object Invoke(object target, string method, params object[] args)
    {
        return target.GetType().InvokeMember(method, System.Reflection.BindingFlags.InvokeMethod, null, target, args.Length == 0 ? null : args);
    }

    static object Launch(string name)
    {
        name = name.Trim();
        if (name.Length == 0 || name.Length > 120) throw new ArgumentException("Give the app's name, like Notepad or Excel.");
        if (name.StartsWith("ms-settings:", StringComparison.OrdinalIgnoreCase) && !name.Contains(" "))
        {
            Process.Start(new ProcessStartInfo(name) { UseShellExecute = true });
            return new D { { "opened", name } };
        }
        if (name.IndexOfAny(new[] { '\\', '/', ':', '"', '<', '>', '|', '*', '?' }) >= 0)
            throw new ArgumentException("Give an app's name, not a path or a command.");
        string want = name.ToLowerInvariant(), best = null; int bestScore = 0;
        // Every app in Start, Store apps (like WhatsApp) included, through Windows' Apps folder.
        string appId = null, appName = null; int appScore = 0;
        foreach (var keep in new[] { 60.0, 1.0 })
        {
            foreach (var app in StartApps(keep))
            {
                int score = Score(app[0].ToLowerInvariant(), want);
                if (score > appScore) { appScore = score; appId = app[1]; appName = app[0]; }
            }
            if (appScore >= 60) break;
        }
        if (appId != null && appScore >= 40)
        {
            Process.Start(new ProcessStartInfo("explorer.exe", "shell:AppsFolder\\" + appId) { UseShellExecute = false });
            return new D { { "opened", appName } };
        }
        var roots = new[] {
            Environment.GetFolderPath(Environment.SpecialFolder.CommonStartMenu),
            Environment.GetFolderPath(Environment.SpecialFolder.StartMenu) };
        foreach (var root in roots)
        {
            if (!Directory.Exists(root)) continue;
            IEnumerable<string> files;
            try { files = Directory.EnumerateFiles(root, "*.lnk", SearchOption.AllDirectories).ToList(); } catch (Exception) { continue; }
            foreach (var f in files)
            {
                string n = Path.GetFileNameWithoutExtension(f).ToLowerInvariant();
                if (n.Contains("uninstall")) continue;
                int score = Score(n, want);
                if (score > bestScore) { bestScore = score; best = f; }
            }
        }
        if (best != null)
        {
            Process.Start(new ProcessStartInfo(best) { UseShellExecute = true });
            return new D { { "opened", Path.GetFileNameWithoutExtension(best) } };
        }
        string exeName = want.EndsWith(".exe") ? want : want + ".exe";
        foreach (var dir in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';'))
        {
            try
            {
                if (dir.Trim().Length == 0) continue;
                string full = Path.Combine(dir.Trim(), exeName);
                if (File.Exists(full))
                {
                    Process.Start(new ProcessStartInfo(full) { UseShellExecute = true });
                    return new D { { "opened", Path.GetFileNameWithoutExtension(full) } };
                }
            }
            catch (Exception) { }
        }
        throw new ArgumentException("No app called " + name + " in the Start menu.");
    }

    /* ------------------------------------------------------------- reading the screen */
    static List<AutomationElement> UiCache = new List<AutomationElement>();
    static IntPtr UiRoot = IntPtr.Zero;

    static string Role(ControlType t)
    {
        return t == null ? "" : t.ProgrammaticName.Replace("ControlType.", "").ToLowerInvariant();
    }
    static string Clip(string s, int n)
    {
        if (string.IsNullOrEmpty(s)) return "";
        s = s.Replace("\r", " ").Replace("\n", " ").Trim();
        return s.Length > n ? s.Substring(0, n) + "…" : s;
    }
    static readonly HashSet<string> Interactive = new HashSet<string> {
        "button", "checkbox", "combobox", "edit", "hyperlink", "listitem", "menuitem", "radiobutton", "slider", "spinner",
        "splitbutton", "tabitem", "treeitem", "dataitem", "document", "menu" };
    static readonly HashSet<string> Readable = new HashSet<string> { "text", "header", "headeritem", "image", "statusbar", "titlebar", "group", "pane", "list", "table" };

    static object Cached(AutomationElement e, AutomationProperty p)
    {
        try { var v = e.GetCachedPropertyValue(p, true); return v == AutomationElement.NotSupported ? null : v; }
        catch (Exception) { return null; }
    }

    static string ClassOf(IntPtr h) { var s = new StringBuilder(128); GetClassNameW(h, s, s.Capacity); return s.ToString(); }

    static uint ParentOf(uint pid)
    {
        IntPtr h = OpenProcess(0x1000, false, pid);                       // query limited information
        if (h == IntPtr.Zero) return 0;
        try
        {
            var info = new IntPtr[6]; int got;                            // PROCESS_BASIC_INFORMATION; the last field is the parent
            return NtQueryInformationProcess(h, 0, info, IntPtr.Size * 6, out got) == 0 ? (uint)info[5].ToInt64() : 0;
        }
        finally { CloseHandle(h); }
    }

    // Some apps (WhatsApp) draw a web view into their window, whose parts Windows lists only under a
    // see-through window of the web view's own process. That window, or zero.
    static IntPtr WebContentOf(IntPtr h)
    {
        bool hosts = false;
        EnumChildWindows(h, (c, l) => { hosts = ClassOf(c) == "Chrome_WidgetWin_0"; return !hosts; }, IntPtr.Zero);
        if (!hosts || IsIconic(h)) return IntPtr.Zero;
        uint app; GetWindowThreadProcessId(h, out app);
        var area = Bounds(h);
        IntPtr best = IntPtr.Zero; long most = 0;
        EnumWindows((c, l) =>
        {
            if (!IsWindowVisible(c) || ClassOf(c) != "Chrome_WidgetWin_1") return true;
            uint pid; GetWindowThreadProcessId(c, out pid);
            if (pid == app || AppOf(pid)[0] != "msedgewebview2.exe" || ParentOf(pid) != app) return true;
            RECT r; GetWindowRect(c, out r);
            long w = Math.Min(r.R, area.R) - Math.Max(r.L, area.L), t = Math.Min(r.B, area.B) - Math.Max(r.T, area.T);
            if (w > 0 && t > 0 && w * t > most) { most = w * t; best = c; }
            return true;
        }, IntPtr.Zero);
        return best;
    }

    static object UiRead(D a)
    {
        long handle = Long(a, "handle");
        var h = handle != 0 ? new IntPtr(handle) : GetForegroundWindow();
        if (h == IntPtr.Zero || !IsWindow(h)) throw new ArgumentException("No such window. List the windows again.");
        int max = Math.Max(20, Math.Min(Int(a, "max", 260), 600));
        string query = Str(a, "query", "").Trim().ToLowerInvariant();

        var props = new AutomationProperty[] {
            AutomationElement.NameProperty, AutomationElement.ControlTypeProperty, AutomationElement.BoundingRectangleProperty,
            AutomationElement.IsEnabledProperty, AutomationElement.HasKeyboardFocusProperty, AutomationElement.IsPasswordProperty,
            AutomationElement.IsInvokePatternAvailableProperty, AutomationElement.IsTogglePatternAvailableProperty,
            AutomationElement.IsValuePatternAvailableProperty, AutomationElement.IsExpandCollapsePatternAvailableProperty,
            AutomationElement.IsSelectionItemPatternAvailableProperty, ValuePattern.ValueProperty, TogglePattern.ToggleStateProperty,
            ExpandCollapsePattern.ExpandCollapseStateProperty, SelectionItemPattern.IsSelectedProperty };
        var cr = new CacheRequest { AutomationElementMode = AutomationElementMode.Full, TreeFilter = Automation.ControlViewCondition };
        foreach (var p in props) cr.Add(p);

        List<AutomationElement> found = null;
        var content = WebContentOf(h);
        bool done = Within(15000, () =>
        {
            var all = new List<AutomationElement>();
            foreach (var part in content == IntPtr.Zero ? new[] { h } : new[] { h, content })
                using (cr.Activate())
                    all.AddRange(AutomationElement.FromHandle(part).FindAll(TreeScope.Descendants, new AndCondition(
                        new PropertyCondition(AutomationElement.IsControlElementProperty, true),
                        new PropertyCondition(AutomationElement.IsOffscreenProperty, false))).Cast<AutomationElement>());
            found = all;
        });
        if (!done || found == null) throw new TimeoutException("That window took too long to describe itself. Use a screenshot instead.");

        var cache = new List<AutomationElement>();
        var items = new List<D>();
        var seen = new HashSet<string>();
        int texts = 0;
        foreach (AutomationElement el in found)
        {
            if (items.Count >= max) break;
            var rect = Cached(el, AutomationElement.BoundingRectangleProperty);
            if (!(rect is System.Windows.Rect)) continue;
            var r = (System.Windows.Rect)rect;
            if (r.IsEmpty || r.Width < 2 || r.Height < 2 || double.IsInfinity(r.Width)) continue;
            string role = Role(Cached(el, AutomationElement.ControlTypeProperty) as ControlType);
            string name = Clip(Cached(el, AutomationElement.NameProperty) as string, 100);
            bool password = Cached(el, AutomationElement.IsPasswordProperty) as bool? == true;
            string value = password ? "" : Clip(Cached(el, ValuePattern.ValueProperty) as string, 160);
            var actions = new List<string>();
            if (Cached(el, AutomationElement.IsInvokePatternAvailableProperty) as bool? == true) actions.Add("click");
            if (Cached(el, AutomationElement.IsTogglePatternAvailableProperty) as bool? == true) actions.Add("toggle");
            if (Cached(el, AutomationElement.IsValuePatternAvailableProperty) as bool? == true) actions.Add("set_value");
            if (Cached(el, AutomationElement.IsExpandCollapsePatternAvailableProperty) as bool? == true) actions.Add("expand");
            if (Cached(el, AutomationElement.IsSelectionItemPatternAvailableProperty) as bool? == true) actions.Add("select");
            bool interactive = actions.Count > 0 || Interactive.Contains(role);
            bool readable = Readable.Contains(role) && name.Length > 0;
            if (!interactive && !readable) continue;
            if (!interactive && (texts >= 120 || role == "pane" || role == "group" || role == "list" || role == "table")) continue;
            if (name.Length == 0 && value.Length == 0 && role != "edit" && role != "document" && role != "button") continue;
            string key = role + "|" + name + "|" + (int)r.X + "," + (int)r.Y;
            if (!seen.Add(key)) continue;
            if (query.Length > 0 && !(name.ToLowerInvariant().Contains(query) || value.ToLowerInvariant().Contains(query))) continue;
            if (!interactive) texts++;
            cache.Add(el);
            var item = new D { { "id", cache.Count }, { "role", role }, { "name", name },
                { "bounds", new[] { (int)Math.Round(r.X), (int)Math.Round(r.Y), (int)Math.Round(r.Width), (int)Math.Round(r.Height) } } };
            if (value.Length > 0 && value != name) item["value"] = value;
            if (password) item["password"] = true;
            if (Cached(el, AutomationElement.IsEnabledProperty) as bool? == false) item["disabled"] = true;
            if (Cached(el, AutomationElement.HasKeyboardFocusProperty) as bool? == true) item["focused"] = true;
            var ts = Cached(el, TogglePattern.ToggleStateProperty);
            if (ts is ToggleState) item["checked"] = (ToggleState)ts == ToggleState.On;
            var ec = Cached(el, ExpandCollapsePattern.ExpandCollapseStateProperty);
            if (ec is ExpandCollapseState && (ExpandCollapseState)ec != ExpandCollapseState.LeafNode) item["expanded"] = (ExpandCollapseState)ec == ExpandCollapseState.Expanded;
            if (Cached(el, SelectionItemPattern.IsSelectedProperty) as bool? == true) item["selected"] = true;
            if (actions.Count > 0) item["actions"] = actions;
            items.Add(item);
        }
        // peek: only looking, so the ids given before stay what they were.
        if (Int(a, "peek", 0) == 0) { UiCache = cache; UiRoot = h; }
        return new D { { "window", WindowInfo(h) }, { "elements", items }, { "total", found.Count } };
    }

    /* The messages of the WhatsApp chat that is open: who from, the words, the time. WhatsApp's parts name a message only
       "You:"; its words are in the raw tree under it. own: it is the user's chat with themselves, which WhatsApp's own
       heading says ("Message yourself"); the same words inside a message don't count. Looks only. */
    const int CHAT_LAST = 16, CHAT_MOST = 120, CHAT_TEXT = 4000;
    // WhatsApp's line between days: "Today", "Yesterday", a weekday, a date.
    static readonly System.Text.RegularExpressions.Regex DayLine = new System.Text.RegularExpressions.Regex(@"^(?:today|yesterday|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\d{1,2} [a-z]+ \d{4}|[a-z]+ \d{1,2}, \d{4})$", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
    /* days: 1 also gives the lines between days, in their place among the messages ({ day }), and where each is (y);
       last: how many of the newest rows, up to CHAT_MOST. */
    // Where a part is on the screen, top edge; none when it has no box there (scrolled out of the tree's view).
    static int? TopOf(System.Windows.Rect r) { return r.IsEmpty || double.IsNaN(r.Y) || double.IsInfinity(r.Y) ? (int?)null : (int)r.Y; }
    static object ChatRead(D a)
    {
        var h = new IntPtr(Long(a, "handle"));
        bool days = Int(a, "days", 0) == 1;
        int last = Math.Max(1, Math.Min(Int(a, "last", CHAT_LAST), CHAT_MOST));
        if (h == IntPtr.Zero || !IsWindow(h)) throw new ArgumentException("No such window. List the windows again.");
        D answer = null;
        bool done = Within(8000, () =>
        {
            var content = WebContentOf(h);
            var cr = new CacheRequest { AutomationElementMode = AutomationElementMode.Full, TreeFilter = Automation.ControlViewCondition };
            foreach (var p in new AutomationProperty[] { AutomationElement.NameProperty, AutomationElement.ControlTypeProperty, AutomationElement.BoundingRectangleProperty, ValuePattern.ValueProperty }) cr.Add(p);
            List<AutomationElement> all;
            using (cr.Activate()) all = AutomationElement.FromHandle(content == IntPtr.Zero ? h : content).FindAll(TreeScope.Descendants, Condition.TrueCondition).Cast<AutomationElement>().ToList();
            var box = all.FirstOrDefault(e => e.Cached.ControlType == ControlType.Edit && e.Cached.Name.StartsWith("Type a message", StringComparison.OrdinalIgnoreCase));
            if (box == null) { answer = new D { { "open", false } }; return; }
            var at = box.Cached.BoundingRectangle;
            // Both lines of its heading: a group can be given one of them as its name, not both.
            Func<string, bool> heading = words => all.Any(e => e.Cached.ControlType == ControlType.Text && e.Cached.Name == words && e.Cached.BoundingRectangle.Right > at.Left && e.Cached.BoundingRectangle.Bottom < at.Top && !InMessage(e));
            bool own = heading("(You)") && heading("Message yourself");
            // The list of chats is beside the box; the messages are over it.
            var rows = all.Where(e => e.Cached.ControlType == ControlType.DataItem && e.Cached.BoundingRectangle.Right > at.Left).ToList();
            var raw = new CacheRequest { AutomationElementMode = AutomationElementMode.None, TreeFilter = Automation.RawViewCondition, TreeScope = TreeScope.Subtree };
            raw.Add(AutomationElement.NameProperty); raw.Add(AutomationElement.ControlTypeProperty);
            var messages = new List<D>();
            var lines = new List<D>();
            foreach (var row in rows.Skip(Math.Max(0, rows.Count - last)))
            {
                var m = new D { { "from", "" }, { "time", "" }, { "media", false } };
                var words = new List<string>();
                try { Words(row.GetUpdatedCache(raw), m, words, 0); } catch (ElementNotAvailableException) { continue; }
                string text = string.Join(" ", words).Trim();
                m["text"] = text.Length > CHAT_TEXT ? text.Substring(0, CHAT_TEXT) : text;
                var rb = row.Cached.BoundingRectangle;
                // Where a picture is, so that it can be looked at.
                if ((bool)m["media"]) m["bounds"] = new[] { (int)rb.X, (int)rb.Y, (int)rb.Width, (int)rb.Height };
                int? top = TopOf(rb);
                if (days && top.HasValue) m["y"] = top.Value;
                // The rows stay in WhatsApp's own order; a line between days among them keeps its place.
                if (((string)m["from"]).Length > 0) messages.Add(m);
                else if (days && DayLine.IsMatch(text)) { var line = new D { { "day", text } }; if (top.HasValue) line["y"] = top.Value; messages.Add(line); lines.Add(line); }
            }
            // A line between days may also stand outside the rows of messages: it goes before the first row below it.
            // One without a box on the screen can't be placed, so it is left out.
            if (days)
            {
                foreach (var e in all.Where(e => e.Cached.ControlType == ControlType.Text && e.Cached.BoundingRectangle.Left >= at.Left - 2 && e.Cached.BoundingRectangle.Bottom < at.Top && DayLine.IsMatch((e.Cached.Name ?? "").Trim()) && !InMessage(e)))
                {
                    int? y = TopOf(e.Cached.BoundingRectangle);
                    if (!y.HasValue || lines.Any(l => l.ContainsKey("y") && Math.Abs((long)(int)l["y"] - y.Value) < 20)) continue;
                    var line = new D { { "day", e.Cached.Name.Trim() }, { "y", y.Value } };
                    int i = messages.FindIndex(m => m.ContainsKey("y") && (int)m["y"] > y.Value);
                    messages.Insert(i < 0 ? messages.Count : i, line);
                    lines.Add(line);
                }
            }
            object draft = Cached(box, ValuePattern.ValueProperty);
            answer = new D { { "open", true }, { "own", own }, { "to", box.Cached.Name }, { "draft", draft as string ?? "" }, { "messages", messages } };
        });
        if (!done || answer == null) throw new TimeoutException("WhatsApp took too long to describe its chat.");
        return answer;
    }
    /* The rows of WhatsApp's list of chats, or of what its search found: each row's words, in order, and where it is. The
       list is beside the messages when a chat is open, else in the left part of the window. A row inside another one is
       part of it. Looks only. */
    const int ROWS_MOST = 60;
    static readonly System.Text.RegularExpressions.Regex SearchLine = new System.Text.RegularExpressions.Regex(@"^(?:chats?|contacts?(?: on whatsapp)?|groups?(?: in common)?|messages?|not in your contacts|other contacts|people|no (?:chats|contacts|results|messages)\b.*)$", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
    const int SEARCH_LINES_MOST = 12;   // headings and "nothing found", beside the rows: never crowded out by them
    static object ChatRows(D a)
    {
        var h = new IntPtr(Long(a, "handle"));
        if (h == IntPtr.Zero || !IsWindow(h)) throw new ArgumentException("No such window. List the windows again.");
        List<D> rows = null;
        bool done = Within(8000, () =>
        {
            var content = WebContentOf(h);
            var cr = new CacheRequest { AutomationElementMode = AutomationElementMode.Full, TreeFilter = Automation.ControlViewCondition };
            foreach (var p in new AutomationProperty[] { AutomationElement.NameProperty, AutomationElement.ControlTypeProperty, AutomationElement.BoundingRectangleProperty }) cr.Add(p);
            List<AutomationElement> all;
            using (cr.Activate()) all = AutomationElement.FromHandle(content == IntPtr.Zero ? h : content).FindAll(TreeScope.Descendants, Condition.TrueCondition).Cast<AutomationElement>().ToList();
            var box = all.FirstOrDefault(e => e.Cached.ControlType == ControlType.Edit && e.Cached.Name.StartsWith("Type a message", StringComparison.OrdinalIgnoreCase));
            var win = Bounds(h);
            double edge = box != null ? box.Cached.BoundingRectangle.Left : win.L + (win.R - win.L) * 0.45;
            var raw = new CacheRequest { AutomationElementMode = AutomationElementMode.None, TreeFilter = Automation.RawViewCondition, TreeScope = TreeScope.Subtree };
            raw.Add(AutomationElement.NameProperty); raw.Add(AutomationElement.ControlTypeProperty);
            var taken = new List<System.Windows.Rect>();
            rows = new List<D>();
            foreach (var e in all)
            {
                if (rows.Count >= ROWS_MOST) break;
                var kind = e.Cached.ControlType;
                if (kind != ControlType.DataItem && kind != ControlType.ListItem) continue;
                var r = e.Cached.BoundingRectangle;
                if (r.IsEmpty || r.Width < 2 || r.Height < 2 || r.Right > edge + 2) continue;
                if (taken.Any(t => t.Contains(r))) continue;
                var words = new List<string>();
                try { Texts(e.GetUpdatedCache(raw), words, 0); } catch (ElementNotAvailableException) { continue; }
                string name = (e.Cached.Name ?? "").Replace("\r", " ").Replace("\n", " ").Trim();
                if (words.Count == 0 && name.Length == 0) continue;
                taken.Add(r);
                rows.Add(new D { { "name", Clip(name, 160) }, { "texts", words }, { "bounds", new[] { (int)Math.Round(r.X), (int)Math.Round(r.Y), (int)Math.Round(r.Width), (int)Math.Round(r.Height) } } });
            }
            // The headings over what search finds ("Chats", "Contacts", "Messages") and its "nothing found" may be plain
            // text, outside every row: they are given as rows of their own, where they are.
            int lines = 0;
            foreach (var e in all)
            {
                if (lines >= SEARCH_LINES_MOST) break;
                if (e.Cached.ControlType != ControlType.Text) continue;
                var r = e.Cached.BoundingRectangle;
                string name = (e.Cached.Name ?? "").Trim();
                if (r.IsEmpty || r.Right > edge + 2 || !SearchLine.IsMatch(name) || taken.Any(t => t.Contains(r))) continue;
                taken.Add(r);
                lines++;
                rows.Add(new D { { "name", Clip(name, 160) }, { "texts", new List<string> { Clip(name, 160) } }, { "bounds", new[] { (int)Math.Round(r.X), (int)Math.Round(r.Y), (int)Math.Round(r.Width), (int)Math.Round(r.Height) } } });
            }
        });
        if (!done || rows == null) throw new TimeoutException("WhatsApp took too long to describe its list of chats.");
        return rows;
    }
    static void Texts(AutomationElement e, List<string> words, int deep)
    {
        if (deep > 30 || words.Count >= 12) return;
        foreach (AutomationElement c in e.CachedChildren)
        {
            string name = (c.Cached.Name ?? "").Replace("\r", " ").Replace("\n", " ").Trim();
            if (c.Cached.ControlType == ControlType.Text && name.Length > 0) { words.Add(Clip(name, 160)); continue; }
            if (c.Cached.ControlType == ControlType.Button) continue;
            Texts(c, words, deep + 1);
        }
    }
    static bool InMessage(AutomationElement e)
    {
        for (int i = 0; i < 25; i++)
        {
            e = TreeWalker.RawViewWalker.GetParent(e);
            if (e == null || e.Current.ControlType == ControlType.Document) return false;
            if (e.Current.ControlType == ControlType.DataItem) return true;
        }
        return true;
    }
    static void Words(AutomationElement e, D m, List<string> words, int deep)
    {
        if (deep > 30) return;
        foreach (AutomationElement c in e.CachedChildren)
        {
            string name = (c.Cached.Name ?? "").Replace("\r", " ").Replace("\n", " ").Trim();
            var kind = c.Cached.ControlType;
            if (kind == ControlType.Button)
            {
                // "00:57 Read" is its time; the others open a picture, play a voice message, show what is quoted.
                var time = System.Text.RegularExpressions.Regex.Match(name, @"^(\d{1,2}:\d{2}(?:\s?[ap]\.?m\.?)?)\b", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
                if (time.Success) m["time"] = time.Groups[1].Value;
                else if (name.Length > 0 && !name.StartsWith("Forward", StringComparison.OrdinalIgnoreCase) && !name.StartsWith("React", StringComparison.OrdinalIgnoreCase)) m["media"] = true;
                continue;
            }
            if (kind == ControlType.Group && name.EndsWith(":") && ((string)m["from"]).Length == 0) m["from"] = name.Substring(0, name.Length - 1);
            if (kind == ControlType.Text && name.Length > 0) { words.Add(name); continue; }
            if (kind == ControlType.Hyperlink && name.Length > 0) { words.Add(name); continue; }
            // An emoji is a picture named by itself; other pictures are named in words.
            if (kind == ControlType.Image) { if (name.Length > 0 && name.Length <= 12 && !name.Any(ch => ch < 128 && char.IsLetter(ch))) words.Add(name); continue; }
            Words(c, m, words, deep + 1);
        }
    }

    // The part the keyboard goes to now: its kind and name.
    static object Focused()
    {
        D found = null;
        Within(1500, () =>
        {
            var el = AutomationElement.FocusedElement;
            if (el != null) found = new D { { "role", Role(el.Current.ControlType) }, { "name", Clip(el.Current.Name, 160) } };
        });
        return found;
    }

    static AutomationElement Element(int id)
    {
        if (id < 1 || id > UiCache.Count) throw new ArgumentException("No element " + id + ". Read the window again for fresh ids.");
        return UiCache[id - 1];
    }

    static int[] RectOf(AutomationElement el)
    {
        var r = el.Current.BoundingRectangle;
        if (r.IsEmpty) throw new InvalidOperationException("That element is not on screen.");
        return new[] { (int)Math.Round(r.X), (int)Math.Round(r.Y), (int)Math.Round(r.Width), (int)Math.Round(r.Height) };
    }

    // Clicking with the mouse lands on whatever is on top: only do it when that is the window that was read.
    static D MouseOn(AutomationElement el, string button, int count)
    {
        var b = RectOf(el);
        int x = b[0] + b[2] / 2, y = b[1] + b[3] / 2;
        RequireOnTop(x, y);
        Click(x, y, button, count, 70);
        return new D { { "via", "mouse" }, { "bounds", b } };
    }

    static void RequireOnTop(int x, int y)
    {
        if (UiRoot == IntPtr.Zero) throw new InvalidOperationException("Read the window again first.");
        if (!Focus(UiRoot)) throw new InvalidOperationException("Windows wouldn't bring that window to the front, so nothing was clicked. Ask the user to switch to it.");
        var at = WindowFromPoint(new POINT { X = x, Y = y });
        var root = at == IntPtr.Zero ? IntPtr.Zero : GetAncestor(at, 2);
        if (root != UiRoot) throw new InvalidOperationException("Another window covers that part, so nothing was clicked. Read the screen again.");
    }

    // quiet: only through the app itself (UI Automation), with the user's pointer, keyboard and front window left alone.
    static void NotQuiet(bool quiet)
    {
        if (quiet) throw new InvalidOperationException("That part only answers to the real mouse or keyboard, which background mode leaves to the user. Nothing was done.");
    }

    static object UiAct(int id, string action, string text, bool quiet)
    {
        var el = Element(id);
        object pat;
        D res;
        switch (action)
        {
            case "click":
                if (el.TryGetCurrentPattern(InvokePattern.Pattern, out pat))
                {
                    var b = RectOf(el);
                    bool returned = Within(3000, () => ((InvokePattern)pat).Invoke());
                    res = new D { { "via", "invoke" }, { "bounds", b } };
                    if (!returned) res["note"] = "Still working after 3 seconds (it may have opened a dialog).";
                }
                else if (el.TryGetCurrentPattern(TogglePattern.Pattern, out pat)) { var b = RectOf(el); Within(3000, () => ((TogglePattern)pat).Toggle()); res = new D { { "via", "toggle" }, { "bounds", b } }; }
                else if (el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pat)) { var b = RectOf(el); Within(3000, () => ((SelectionItemPattern)pat).Select()); res = new D { { "via", "select" }, { "bounds", b } }; }
                else { NotQuiet(quiet); res = MouseOn(el, "left", 1); }
                break;
            case "double_click": NotQuiet(quiet); res = MouseOn(el, "left", 2); break;
            case "right_click": NotQuiet(quiet); res = MouseOn(el, "right", 1); break;
            case "focus": NotQuiet(quiet); el.SetFocus(); res = new D { { "via", "focus" }, { "bounds", RectOf(el) } }; break;
            case "set_value":
                if (el.TryGetCurrentPattern(ValuePattern.Pattern, out pat) && !((ValuePattern)pat).Current.IsReadOnly)
                {
                    var b = RectOf(el);
                    Within(3000, () => ((ValuePattern)pat).SetValue(text));
                    res = new D { { "via", "value" }, { "bounds", b } };
                }
                else
                {
                    NotQuiet(quiet);
                    if (UiRoot == IntPtr.Zero || !Focus(UiRoot)) throw new InvalidOperationException("Windows wouldn't bring that window to the front, so nothing was typed. Ask the user to switch to it.");
                    el.SetFocus();
                    if (GetForegroundWindow() != UiRoot) throw new InvalidOperationException("That window lost the focus, so nothing was typed. Read the screen again.");
                    Key("ctrl+a", 1);
                    TypeText(text);
                    res = new D { { "via", "typing" }, { "bounds", RectOf(el) } };
                }
                break;
            case "toggle":
                if (!el.TryGetCurrentPattern(TogglePattern.Pattern, out pat)) throw new InvalidOperationException("That element can't be toggled.");
                Within(3000, () => ((TogglePattern)pat).Toggle()); res = new D { { "via", "toggle" }, { "bounds", RectOf(el) } }; break;
            case "expand":
            case "collapse":
                if (!el.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out pat)) throw new InvalidOperationException("That element doesn't open or close.");
                Within(3000, () => { if (action == "expand") ((ExpandCollapsePattern)pat).Expand(); else ((ExpandCollapsePattern)pat).Collapse(); });
                res = new D { { "via", action }, { "bounds", RectOf(el) } }; break;
            case "select":
                if (!el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pat)) throw new InvalidOperationException("That element can't be selected.");
                Within(3000, () => ((SelectionItemPattern)pat).Select()); res = new D { { "via", "select" }, { "bounds", RectOf(el) } }; break;
            case "scroll_into_view":
                if (!el.TryGetCurrentPattern(ScrollItemPattern.Pattern, out pat)) throw new InvalidOperationException("That element can't be scrolled to.");
                ((ScrollItemPattern)pat).ScrollIntoView(); res = new D { { "via", "scroll" }, { "bounds", RectOf(el) } }; break;
            default: throw new ArgumentException("action is click, double_click, right_click, focus, set_value, toggle, expand, collapse, select or scroll_into_view");
        }
        res["done"] = action;
        return res;
    }
}
