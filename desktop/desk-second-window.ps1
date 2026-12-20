# Vormir's own Windows (desk-second.js): -Do check | allow | window | start | end
param([ValidateSet('check', 'allow', 'window', 'start', 'end')][string]$Do, [string]$Pipe = '', [int]$Width = 1280, [int]$Height = 800)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -Namespace Vormir -Name Wts -MemberDefinition @'
[DllImport("wtsapi32.dll", SetLastError = true)] public static extern bool WTSIsChildSessionsEnabled(out bool on);
[DllImport("wtsapi32.dll", SetLastError = true)] public static extern bool WTSEnableChildSessions(bool on);
[DllImport("wtsapi32.dll", SetLastError = true)] public static extern bool WTSGetChildSessionId(out uint id);
[DllImport("wtsapi32.dll", SetLastError = true)] public static extern bool WTSLogoffSession(IntPtr server, uint id, bool wait);
'@
function Second {
    $id = [uint32]0
    if ([Vormir.Wts]::WTSGetChildSessionId([ref]$id) -and $id -ne [uint32]::MaxValue) { [int]$id } else { 0 }
}
function Answer($o) { [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress)) }
try {
    switch ($Do) {
        'check' {
            $on = $false
            $known = [Vormir.Wts]::WTSIsChildSessionsEnabled([ref]$on)
            # After each start of Windows its service is off, and only an administrator may start it: then the user is asked again.
            Answer @{ known = $known; allowed = ($on -and (Get-Service TermService).Status -eq 'Running'); session = (Second) }
        }
        'allow' {
            # Run as administrator, after the user pressed Yes. It never lets another computer in.
            if ((Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\Terminal Server').fDenyTSConnections -ne 1) { exit 2 }
            Start-Service TermService
            if (-not [Vormir.Wts]::WTSEnableChildSessions($true)) { exit 3 }
        }
        'window' {
            $clsid = foreach ($n in 12, 11, 10, 9) {
                $k = "Registry::HKEY_CLASSES_ROOT\MsTscAx.MsTscAx.$n\CLSID"
                if (Test-Path $k) { (Get-ItemProperty $k).'(default)'; break }
            }
            if (-not $clsid) { throw "Windows' remote desktop part is missing." }
            # Built once for each version of the source, like desk-helper.ps1 does.
            $source = Join-Path $PSScriptRoot 'desk-second-window.cs'
            $dll = Join-Path $env:TEMP "vormir-second-$((Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash.Substring(0, 16)).dll"
            if (-not (Test-Path -LiteralPath $dll)) {
                $tmp = Join-Path $env:TEMP "vormir-second-$([guid]::NewGuid().ToString('N')).dll"
                Add-Type -TypeDefinition ([IO.File]::ReadAllText($source)) -ReferencedAssemblies System.Windows.Forms, System.Drawing -OutputAssembly $tmp
                try { Move-Item -LiteralPath $tmp -Destination $dll } catch { $dll = $tmp }
            }
            Add-Type -LiteralPath $dll
            [SecondWindow]::Run($clsid.Trim('{}'), $Width, $Height)
        }
        'start' {
            # The second session's own Explorer starts the worker, so it belongs to that session.
            $id = Second
            if (-not $id) { throw 'The second session is not open.' }
            $windows = [Runtime.InteropServices.Marshal]::BindToMoniker("Session:$id!new:9BA05972-F6A8-11CF-A442-00A0C90A8F39")
            $hwnd = 0
            $desktop = $windows.Item(0)
            if (-not $desktop) { $desktop = $windows.FindWindowSW([ref]0, [ref]$null, 8, [ref]$hwnd, 1) }
            if (-not $desktop) { throw 'Its desktop is not ready yet.' }
            $worker = Join-Path $PSScriptRoot 'desk-second-worker.ps1'
            $desktop.Document.Application.ShellExecute('powershell.exe', "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$worker`" -Pipe $Pipe -Session $id", '', 'open', 0)
            Answer @{ asked = $id }
        }
        'end' {
            $id = Second
            $mine = [Diagnostics.Process]::GetCurrentProcess().SessionId
            if ($id -and $id -ne $mine) { [void][Vormir.Wts]::WTSLogoffSession([IntPtr]::Zero, $id, $true) }
            Answer @{ ended = $id }
        }
    }
} catch {
    Answer @{ error = $_.Exception.Message }
    exit 1
}
