/* The window with Vormir's own Windows in it: a second session of this same account, which Windows calls a child session.
   It has its own mouse, keyboard, front window and clipboard, so what happens in it never takes the user's.

   Started by desk-second-window.ps1, told what to do in lines on stdin (watch, hide, end), and says what happened in
   lines of JSON on stdout. It is only to look at, so a hand passing over it disturbs nothing, until the user presses
   "Take the mouse". Hidden, the window is off the screen instead of hidden or minimised: Windows stops showing a
   session nobody can see, and then nothing can be drawn or clicked in it. */
using System;
using System.Drawing;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

[ComImport, Guid("302D8188-0052-4807-806A-362B628F9AC5"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IExtendedSettings
{
    void set_Property([MarshalAs(UnmanagedType.BStr)] string name, [In, MarshalAs(UnmanagedType.Struct)] ref object value);
    [return: MarshalAs(UnmanagedType.Struct)] object get_Property([MarshalAs(UnmanagedType.BStr)] string name);
}

[ComImport, Guid("336D5562-EFA8-482E-8CB3-C5C0FC7A7DB6"), InterfaceType(ComInterfaceType.InterfaceIsIDispatch)]
public interface IRdpEvents
{
    [DispId(2)] void OnConnected();
    [DispId(3)] void OnLoginComplete();
    [DispId(4)] void OnDisconnected(int reason);
    [DispId(10)] void OnFatalError(int code);
}

[ClassInterface(ClassInterfaceType.None)]
public class RdpSink : StandardOleMarshalObject, IRdpEvents
{
    public void OnConnected() { SecondWindow.Tell("connected", 0); }
    public void OnLoginComplete() { SecondWindow.SignedIn(); }
    public void OnDisconnected(int reason) { SecondWindow.Tell("disconnected", reason); SecondWindow.Quit(); }
    public void OnFatalError(int code) { SecondWindow.Tell("failed", code); SecondWindow.Quit(); }
}

public class RdpBox : AxHost
{
    ConnectionPointCookie cookie;
    public RdpBox(string clsid) : base(clsid) { }
    protected override void CreateSink() { cookie = new ConnectionPointCookie(GetOcx(), new RdpSink(), typeof(IRdpEvents)); }
    protected override void DetachSink() { try { cookie.Disconnect(); } catch (Exception) { } }
    public static object Get(object o, string n) { return o.GetType().InvokeMember(n, BindingFlags.GetProperty, null, o, null); }
    public static void Set(object o, string n, object v) { o.GetType().InvokeMember(n, BindingFlags.SetProperty, null, o, new[] { v }); }
    public void Do(string n) { var o = GetOcx(); o.GetType().InvokeMember(n, BindingFlags.InvokeMethod, null, o, null); }
}

public static class SecondWindow
{
    const int AWAY = -20000;                    // further off than any row of screens
    static Form form;
    static RdpBox box;
    static Rectangle seen;
    static bool away, ending, signedIn;
    static Button take;
    static Label says;
    const int STRIP = 36;

    public static void Tell(string what, int code)
    {
        lock (typeof(SecondWindow)) { Console.Out.WriteLine("{\"event\":\"" + what + "\",\"code\":" + code + "}"); Console.Out.Flush(); }
    }
    public static void Quit() { ending = true; try { form.BeginInvoke((Action)form.Close); } catch (InvalidOperationException) { } }

    public static void Run(string clsid, int width, int height)
    {
        Application.EnableVisualStyles();
        var area = Screen.PrimaryScreen.WorkingArea;
        int w = Math.Min(960, area.Width * 2 / 3), h = w * height / width;
        form = new Form { Text = "Vormir's Windows", ClientSize = new Size(w, h + STRIP), StartPosition = FormStartPosition.Manual, ShowIcon = false, MinimizeBox = false, BackColor = Color.Black };
        form.Location = new Point(area.Right - form.Width - 16, area.Bottom - form.Height - 16);
        box = new RdpBox(clsid) { Dock = DockStyle.Fill };
        ((System.ComponentModel.ISupportInitialize)box).BeginInit();
        form.Controls.Add(box);
        form.Controls.Add(Strip());
        ((System.ComponentModel.ISupportInitialize)box).EndInit();
        form.Shown += (s, e) =>
        {
            try { Connect(width, height); }
            catch (Exception x) { Tell("failed", Marshal.GetHRForException(x.InnerException ?? x)); Quit(); }
        };
        // The X puts it away: the work in it goes on. "end" closes it.
        form.FormClosing += (s, e) =>
        {
            if (ending || e.CloseReason != CloseReason.UserClosing) return;
            e.Cancel = true;
            Hide();
        };
        new Thread(Listen) { IsBackground = true }.Start();
        Application.Run(form);
        Tell("closed", 0);
    }

    static Panel Strip()
    {
        var bar = new Panel { Dock = DockStyle.Bottom, Height = STRIP, BackColor = Color.FromArgb(14, 12, 20) };
        says = new Label { Dock = DockStyle.Fill, ForeColor = Color.FromArgb(200, 198, 214), TextAlign = ContentAlignment.MiddleLeft, Padding = new Padding(10, 0, 0, 0), Font = new Font("Segoe UI", 9f), Text = "Sign in here once. Vormir never sees what you type." };
        take = new Button { Dock = DockStyle.Right, Width = 130, FlatStyle = FlatStyle.Flat, ForeColor = Color.White, BackColor = Color.FromArgb(48, 42, 74), Font = new Font("Segoe UI", 9f), Text = "Take the mouse", Visible = false };
        take.FlatAppearance.BorderSize = 0;
        take.Click += (s, e) => Control(!box.Enabled);
        bar.Controls.Add(says);
        bar.Controls.Add(take);
        return bar;
    }
    /// The user has the mouse and keyboard in it (true), or Vormir has.
    static void Control(bool user)
    {
        box.Enabled = user;
        take.Text = user ? "Give it back" : "Take the mouse";
        says.Text = user ? "You have the mouse here. Vormir waits." : "Vormir works here. Your own mouse and keyboard are yours.";
        if (user) box.Focus();
        Tell("control", user ? 1 : 0);
    }
    public static void SignedIn()
    {
        if (signedIn) return;
        signedIn = true;
        form.BeginInvoke((Action)(() => { take.Visible = true; Control(false); }));
        Tell("signed_in", 0);
    }

    static void Connect(int width, int height)
    {
        var o = box.GetOcx();
        RdpBox.Set(o, "Server", "localhost");
        RdpBox.Set(o, "DesktopWidth", width);
        RdpBox.Set(o, "DesktopHeight", height);
        var a = RdpBox.Get(o, "AdvancedSettings9");
        RdpBox.Set(a, "EnableCredSspSupport", true);
        RdpBox.Set(a, "SmartSizing", true);
        // Its own clipboard, and none of the user's sound, drives or printers.
        RdpBox.Set(a, "RedirectClipboard", false);
        RdpBox.Set(a, "RedirectDrives", false);
        RdpBox.Set(a, "RedirectPrinters", false);
        RdpBox.Set(a, "AudioRedirectionMode", 2);
        object yes = true;
        ((IExtendedSettings)o).set_Property("ConnectToChildSession", ref yes);
        box.Do("Connect");
    }

    static void Hide()
    {
        if (signedIn && box.Enabled) Control(false);
        if (!away) { seen = form.Bounds; away = true; form.ShowInTaskbar = false; form.Location = new Point(AWAY, 0); }
        Tell("hidden", 0);
    }
    static void Watch()
    {
        if (away) { away = false; form.ShowInTaskbar = true; form.Bounds = seen; }
        form.TopMost = true;                        // in view, without taking the keyboard from the user
        form.TopMost = false;
        Tell("shown", 0);
    }
    [DllImport("wtsapi32.dll", SetLastError = true)] static extern bool WTSGetChildSessionId(out uint id);
    [DllImport("wtsapi32.dll", SetLastError = true)] static extern bool WTSLogoffSession(IntPtr server, uint id, bool wait);
    static void SignOut()
    {
        uint id;
        if (WTSGetChildSessionId(out id) && id != uint.MaxValue && id != (uint)System.Diagnostics.Process.GetCurrentProcess().SessionId) WTSLogoffSession(IntPtr.Zero, id, true);
    }
    static void Listen()
    {
        string line;
        while ((line = Console.In.ReadLine()) != null)
        {
            string what = line.Trim();
            if (what == "hide") form.BeginInvoke((Action)Hide);
            else if (what == "watch") form.BeginInvoke((Action)Watch);
            else if (what == "end") break;
        }
        SignOut();                                  // told to, or Vormir is gone: then nothing of it stays in memory
        Quit();
    }
}
