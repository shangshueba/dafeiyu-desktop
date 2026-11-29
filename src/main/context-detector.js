/* On-demand foreground window / browser URL detection on macOS and Windows. */
const { execFile } = require('child_process');
const { classifyContext } = require('../shared/context-core');

const MAC_JXA_SCRIPT = `
(() => {
  let appName = '';
  let bundleId = '';
  let title = '';
  let url = '';
  let permissionError = '';

  const chromium = {
    'com.google.Chrome': 'Google Chrome',
    'com.google.Chrome.canary': 'Google Chrome Canary',
    'com.google.Chrome.beta': 'Google Chrome Beta',
    'com.microsoft.edgemac': 'Microsoft Edge',
    'com.brave.Browser': 'Brave Browser',
    'company.thebrowser.Browser': 'Arc',
    'com.vivaldi.Vivaldi': 'Vivaldi',
    'com.operasoftware.Opera': 'Opera'
  };

  try {
    const se = Application('System Events');
    const procs = se.applicationProcesses.whose({ frontmost: true });
    if (procs.length > 0) {
      const p = procs[0];
      appName = String(p.name() || '');
      bundleId = String(p.bundleIdentifier() || '');
      try {
        if (p.windows.length > 0) title = String(p.windows[0].name() || '');
      } catch {}
    }
  } catch (err) {
    const msg = String((err && err.message) || err || '');
    if (msg.includes('-1743') || /not authorized|不允许|未授权/i.test(msg)) {
      permissionError = 'automation';
    }
    return JSON.stringify({ appName, bundleId, title, url, permissionError });
  }

  try {
    if (chromium[bundleId]) {
      const browser = Application(chromium[bundleId]);
      if (browser.windows.length > 0) {
        const win = browser.windows[0];
        const tab = win.activeTab();
        if (tab) {
          url = String(tab.url() || '');
          const tabTitle = String(tab.title() || '');
          if (tabTitle) title = tabTitle;
        }
      }
    } else if (bundleId === 'com.apple.Safari') {
      const safari = Application('Safari');
      if (safari.documents.length > 0) {
        const doc = safari.documents[0];
        url = String(doc.url() || '');
        const docName = String(doc.name() || '');
        if (docName) title = docName;
      }
    }
  } catch (err) {
    const msg = String((err && err.message) || err || '');
    if (msg.includes('-1743') || /not authorized|不允许|未授权/i.test(msg)) {
      permissionError = 'automation';
    }
  }

  return JSON.stringify({ appName, bundleId, title, url, permissionError });
})();
`;

const WIN_PS_SCRIPT = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient -ErrorAction SilentlyContinue
Add-Type -AssemblyName UIAutomationTypes -ErrorAction SilentlyContinue
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class DafeiyuWin32 {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr hWnd, uint uCmd);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
}
"@ -ErrorAction SilentlyContinue

$ownPid = 0
if ($env:DAFEIYU_OWN_PID) { [void][uint32]::TryParse($env:DAFEIYU_OWN_PID, [ref]$ownPid) }

$hwnd = [DafeiyuWin32]::GetForegroundWindow()
$steps = 0
while ($hwnd -ne [IntPtr]::Zero -and $steps -lt 24) {
  $pidCheck = 0
  [void][DafeiyuWin32]::GetWindowThreadProcessId($hwnd, [ref]$pidCheck)
  $vis = [DafeiyuWin32]::IsWindowVisible($hwnd)
  if ($vis -and ($ownPid -eq 0 -or $pidCheck -ne $ownPid)) {
    $sbCheck = New-Object System.Text.StringBuilder 64
    $len = [DafeiyuWin32]::GetWindowText($hwnd, $sbCheck, $sbCheck.Capacity)
    if ($len -gt 0) { break }
  }
  $hwnd = [DafeiyuWin32]::GetWindow($hwnd, 2)
  $steps++
}

$procName = ''
$title = ''
$url = ''
if ($hwnd -ne [IntPtr]::Zero) {
  $pidOut = 0
  [void][DafeiyuWin32]::GetWindowThreadProcessId($hwnd, [ref]$pidOut)
  try { $procName = (Get-Process -Id $pidOut -ErrorAction Stop).ProcessName } catch {}
  $sb = New-Object System.Text.StringBuilder 512
  [void][DafeiyuWin32]::GetWindowText($hwnd, $sb, $sb.Capacity)
  $title = $sb.ToString()
  if ($procName -match '^(chrome|msedge|brave|vivaldi|opera|arc|firefox)$') {
    try {
      $rootEl = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
      $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
      $docType = [System.Windows.Automation.ControlType]::Document
      $editType = [System.Windows.Automation.ControlType]::Edit
      $queue = New-Object System.Collections.Generic.Queue[object]
      $queue.Enqueue(@($rootEl, 0))
      $visited = 0
      while ($queue.Count -gt 0 -and $visited -lt 180) {
        $item = $queue.Dequeue()
        $node = $item[0]
        $depth = $item[1]
        $visited++
        $ct = $node.Current.ControlType
        if ($ct -eq $docType) { continue }
        if ($ct -eq $editType) {
          $name = [string]$node.Current.Name
          $aid = [string]$node.Current.AutomationId
          if ($aid -match 'address|urlbar' -or $name -match 'Address|地址|网址|Search or enter|搜索或输入|URL') {
            $vp = $null
            if ($node.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp)) {
              $val = [string]$vp.Current.Value
              if ($val) { $url = $val; break }
            }
          }
        }
        if ($depth -lt 9) {
          $child = $walker.GetFirstChild($node)
          while ($child -ne $null) {
            $queue.Enqueue(@($child, $depth + 1))
            $child = $walker.GetNextSibling($child)
          }
        }
      }
    } catch {}
  }
}
@{ appName = $procName; processName = $procName; title = $title; url = $url } | ConvertTo-Json -Compress
`;

function runExecFile(execFileFn, command, args, timeoutMs, extraOptions = {}) {
  return new Promise(resolve => {
    execFileFn(command, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 256 * 1024, ...extraOptions }, (err, stdout) => {
      if (err) {
        resolve({ error: err.message || 'exec failed', stdout: String(stdout || '') });
        return;
      }
      resolve({ error: null, stdout: String(stdout || '') });
    });
  });
}

async function detectActiveContext({ platform = process.platform, execFileFn = execFile, timeoutMs } = {}) {
  if (platform === 'darwin') {
    const res = await runExecFile(execFileFn, 'osascript', ['-l', 'JavaScript', '-e', MAC_JXA_SCRIPT], timeoutMs ?? 1800);
    if (res.stdout.trim()) {
      try {
        return classifyContext(JSON.parse(res.stdout.trim()));
      } catch {}
    }
    return classifyContext({ permissionError: res.error ? 'detector-error' : '' });
  }

  if (platform === 'win32') {
    const res = await runExecFile(
      execFileFn,
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-STA', '-Command', WIN_PS_SCRIPT],
      timeoutMs ?? 3500,
      { env: { ...process.env, DAFEIYU_OWN_PID: String(process.pid) } }
    );
    if (res.stdout.trim()) {
      try {
        return classifyContext(JSON.parse(res.stdout.trim()));
      } catch {}
    }
    return classifyContext({ permissionError: res.error ? 'detector-error' : '' });
  }

  return classifyContext({});
}

module.exports = {
  MAC_JXA_SCRIPT,
  WIN_PS_SCRIPT,
  detectActiveContext
};
