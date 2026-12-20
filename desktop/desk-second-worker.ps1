# Vormir's hand in its own Windows: runs in the second session, and starts there the programs Vormir asks for
# (desk-helper.ps1, paint.py), with their input and output carried over a named pipe. It does nothing by itself, and
# ends, with everything it started, when Vormir does. desk-second.js is the other side.
param([Parameter(Mandatory)][string]$Pipe, [Parameter(Mandatory)][string]$Secret, [int]$Session = -1)
Add-Type -ReferencedAssemblies System.Web.Extensions, System.Core -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Linq;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

public static class SecondWorker
{
    static readonly Dictionary<int, Process> Running = new Dictionary<int, Process>();
    static readonly object Lock = new object();
    static readonly HashSet<int> Asked = new HashSet<int>();
    static StreamWriter say;
    static string secret;
    static readonly HashSet<int> Stopped = new HashSet<int>();     // told to end before it had begun

    static void Tell(object o)
    {
        string line = new JavaScriptSerializer().Serialize(o);
        lock (Lock) { try { say.WriteLine(line); } catch (IOException) { } catch (ObjectDisposedException) { } }
    }
    static NamedPipeClientStream Join(string name)
    {
        var p = new NamedPipeClientStream(".", name, PipeDirection.InOut, PipeOptions.Asynchronous);
        p.Connect(15000);
        // Vormir says nothing to anyone who doesn't know this.
        var hello = Encoding.ASCII.GetBytes(secret + "\n");
        p.Write(hello, 0, hello.Length);
        p.Flush();
        return p;
    }
    // One argument as Windows programs read them: quoted, with the backslashes before a quote doubled.
    static string Quote(string a)
    {
        if (a.Length > 0 && a.IndexOfAny(new[] { ' ', '\t', '"', '\n' }) < 0) return a;
        var b = new StringBuilder("\"");
        int slashes = 0;
        foreach (char c in a)
        {
            if (c == '\\') { slashes++; continue; }
            b.Append('\\', c == '"' ? slashes * 2 + 1 : slashes).Append(c);
            slashes = 0;
        }
        return b.Append('\\', slashes * 2).Append('"').ToString();
    }
    static void Copy(Stream from, Stream to)
    {
        var b = new byte[65536];
        int n;
        try { while ((n = from.Read(b, 0, b.Length)) > 0) { to.Write(b, 0, n); to.Flush(); } }
        catch (IOException) { } catch (ObjectDisposedException) { } catch (InvalidOperationException) { }
    }
    static void Start(string pipe, int id, Dictionary<string, object> r)
    {
        Process p = null;
        try
        {
            var args = ((System.Collections.ArrayList)r["args"]).Cast<object>().Select(a => Quote(Convert.ToString(a)));
            var info = new ProcessStartInfo((string)r["file"], string.Join(" ", args)) {
                UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true };
            object env, cwd;
            if (r.TryGetValue("env", out env) && env != null)
                foreach (var e in (Dictionary<string, object>)env) info.EnvironmentVariables[e.Key] = Convert.ToString(e.Value);
            if (r.TryGetValue("cwd", out cwd) && cwd != null) info.WorkingDirectory = (string)cwd;
            p = Process.Start(info);
            bool over;
            lock (Running) { Running[id] = p; over = Stopped.Remove(id); }
            if (over) End(p);
            string last = "";
            p.ErrorDataReceived += (s, e) => { if (!string.IsNullOrWhiteSpace(e.Data)) last = e.Data; };
            p.BeginErrorReadLine();
            using (var io = Join(pipe + "-" + id))
            {
                var input = p.StandardInput;
                new Thread(() => { Copy(io, input.BaseStream); try { input.Close(); } catch (Exception) { } }) { IsBackground = true }.Start();
                Copy(p.StandardOutput.BaseStream, io);
                p.WaitForExit();
                try { io.WaitForPipeDrain(); } catch (IOException) { }
            }
            Tell(new { exit = id, code = p.ExitCode, why = last });
        }
        catch (Exception e)
        {
            if (p != null) End(p);
            Tell(new { exit = id, code = -1, why = e.Message });
        }
        finally { lock (Running) { Running.Remove(id); Asked.Remove(id); Stopped.Remove(id); } }
    }
    // As a double-click would: a document in its program, an address in its app. It goes on without Vormir.
    static void Open(int id, Dictionary<string, object> r)
    {
        string why = "";
        try
        {
            var args = ((System.Collections.ArrayList)r["args"]).Cast<object>().Select(a => Quote(Convert.ToString(a)));
            using (Process.Start(new ProcessStartInfo((string)r["file"], string.Join(" ", args)) { UseShellExecute = true })) { }
        }
        catch (Exception e) { why = e.Message; }
        Tell(new { opened = id, why = why });
    }
    static void End(Process p)
    {
        try
        {
            if (p.HasExited) return;
            using (var k = Process.Start(new ProcessStartInfo("taskkill.exe", "/F /T /PID " + p.Id) { UseShellExecute = false, CreateNoWindow = true })) k.WaitForExit(5000);
        }
        catch (Exception) { }
    }
    public static void Run(string pipe, string known)
    {
        secret = known;
        var me = Process.GetCurrentProcess();
        using (var control = Join(pipe))
        {
            say = new StreamWriter(control, new UTF8Encoding(false)) { AutoFlush = true };
            var read = new StreamReader(control, new UTF8Encoding(false));
            Tell(new { hello = me.SessionId, pid = me.Id });
            string line;
            try
            {
                while ((line = read.ReadLine()) != null)
                {
                    var r = new JavaScriptSerializer { MaxJsonLength = 16 * 1024 * 1024 }.Deserialize<Dictionary<string, object>>(line);
                    if (r.ContainsKey("kill"))
                    {
                        Process p;
                        int gone = Convert.ToInt32(r["kill"]);
                        lock (Running) { if (!Running.TryGetValue(gone, out p) && Asked.Contains(gone)) Stopped.Add(gone); }
                        if (p != null) End(p);
                    }
                    else if (r.ContainsKey("open"))
                    {
                        int id = Convert.ToInt32(r["open"]);
                        new Thread(() => Open(id, r)) { IsBackground = true }.Start();
                    }
                    else if (r.ContainsKey("start"))
                    {
                        int id = Convert.ToInt32(r["start"]);
                        lock (Running) Asked.Add(id);
                        new Thread(() => Start(pipe, id, r)) { IsBackground = true }.Start();
                    }
                }
            }
            catch (IOException) { }
            List<Process> left;
            lock (Running) left = Running.Values.ToList();
            foreach (var p in left) End(p);
        }
    }
}
'@
$mine = [Diagnostics.Process]::GetCurrentProcess().SessionId
if ($Session -ge 0 -and $Session -ne $mine) { exit 1 }           # never in the user's own session by mistake
[SecondWorker]::Run($Pipe, $Secret)
