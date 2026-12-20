# For desk-keys.test.js: a program that has registered Ctrl+Alt+Shift+F22 with Windows, and can press it.
Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Threading; using System.Windows.Forms;
public class Other : Form {
  [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr h, int id, uint mods, uint vk);
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  static void Say(string s) { Console.Out.WriteLine(s); Console.Out.Flush(); }
  protected override void SetVisibleCore(bool v) { base.SetVisibleCore(false); }
  public Other() { var h = Handle; Say(RegisterHotKey(h, 1, 7, 0x85) ? "owns" : "could not register");
    var t = new Thread(() => { string l; while ((l = Console.In.ReadLine()) != null) { byte[] k = { 0x11, 0x12, 0x10, 0x85 };
      foreach (var x in k) keybd_event(x, 0, 0, UIntPtr.Zero); Thread.Sleep(40);
      for (int i = 3; i >= 0; i--) keybd_event(k[i], 0, 2, UIntPtr.Zero); Say("pressed"); } }) { IsBackground = true }; t.Start(); Say("ready"); }
  protected override void WndProc(ref Message m) { if (m.Msg == 0x312) Say("got it"); base.WndProc(ref m); }
}
'@
[System.Windows.Forms.Application]::Run((New-Object Other))
