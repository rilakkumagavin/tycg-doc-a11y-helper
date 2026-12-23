param(
  [int]$Port = 17630
)

Add-Type -AssemblyName System.Windows.Forms

$listener = [System.Net.HttpListener]::new()
$listener.Prefixes.Add("http://127.0.0.1:$Port/")
$listener.Start()
Write-Host "TYCG helper started: http://127.0.0.1:$Port/"
$logPath = Join-Path $PSScriptRoot "helper.log"

function Write-HelperLog {
  param([string]$Message)
  $line = "{0} {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $Message
  Add-Content -LiteralPath $logPath -Value $line -Encoding UTF8
  Write-Host $line
}

function Send-Json {
  param($Context, $Data)
  $Context.Response.Headers.Add("Access-Control-Allow-Origin", "*")
  $Context.Response.Headers.Add("Access-Control-Allow-Headers", "Content-Type")
  $Context.Response.Headers.Add("Access-Control-Allow-Methods", "POST, OPTIONS")
  $Context.Response.Headers.Add("Access-Control-Allow-Private-Network", "true")
  $Context.Response.ContentType = "application/json; charset=utf-8"
  $json = $Data | ConvertTo-Json -Compress
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
  $Context.Response.OutputStream.Write($bytes, 0, $bytes.Length)
  $Context.Response.Close()
}

function Read-BodyJson {
  param($Request)
  $reader = [System.IO.StreamReader]::new($Request.InputStream, [System.Text.Encoding]::UTF8)
  $body = $reader.ReadToEnd()
  $reader.Close()
  if ([string]::IsNullOrWhiteSpace($body)) {
    return @{}
  }
  return $body | ConvertFrom-Json
}

function Safe-FileName {
  param([string]$Name)
  $invalid = [System.IO.Path]::GetInvalidFileNameChars()
  $chars = $Name.ToCharArray() | ForEach-Object {
    if ($invalid -contains $_) { "_" } else { $_ }
  }
  return (-join $chars).Trim()
}

function Invoke-LocalOcr {
  param(
    [string]$Path,
    [int]$MaxPages = 1
  )
  $ocrScript = Join-Path $PSScriptRoot 'ocr-image.ps1'
  if (!(Test-Path -LiteralPath $ocrScript)) {
    return @{ ok = $false; error = '找不到 ocr-image.ps1' }
  }
  $tmpJson = Join-Path ([System.IO.Path]::GetTempPath()) ("qingxi_ocr_out_" + [guid]::NewGuid().ToString('N') + ".json")
  try {
    $raw = & powershell -NoProfile -ExecutionPolicy Bypass -File $ocrScript -Path $Path -MaxPages $MaxPages -OutJson $tmpJson 2>&1 | Out-String
    if (Test-Path -LiteralPath $tmpJson -PathType Leaf) {
      $jsonText = [System.IO.File]::ReadAllText($tmpJson, [System.Text.Encoding]::UTF8)
      $parsed = $jsonText | ConvertFrom-Json
      if ($parsed) { return $parsed }
    }
    return @{ ok = $false; error = ("OCR 執行失敗：" + $raw.Trim()) }
  } finally {
    Remove-Item -LiteralPath $tmpJson -Force -ErrorAction SilentlyContinue
  }
}

function Select-OcrTitle {
  param([object[]]$Lines)
  $cleaned = @()
  foreach ($rawLine in @($Lines)) {
    $line = ([string]$rawLine -replace '\s+', ' ').Trim()
    $line = ($line -replace '^[0-9０-９一二三四五六七八九十]+[、.．\s]+', '').Trim()
    $line = ($line -replace '[：:]\s*$', '').Trim()
    if ($line) { $cleaned += $line }
  }
  $skipNoise = '^(https?://|www\.|[a-z0-9.-]+\.(com|org|edu|gov|tw)\b|\d{2,4}[/\-年]\d{1,2}|第?\d+頁|Tel|FAX|電話|地址|時間|地點|worldwide|overview|events|filter|register|submit|apple events)$'
  # Pass 1: prefer clean Traditional Chinese heading lines (>= 3 CJK chars)
  for ($i = 0; $i -lt $cleaned.Count; $i++) {
    $line = $cleaned[$i]
    if ($line.Length -lt 4 -or $line.Length -gt 60) { continue }
    if ($line -match $skipNoise) { continue }
    if ($line -match '[\u4e00-\u9fff]{3,}' -and $line -notmatch '[•·｜|]{2,}') {
      if ($i -gt 0 -and $cleaned[$i - 1] -match '^[A-Za-z][A-Za-z0-9\s\-&]{5,35}$' -and $cleaned[$i - 1] -notmatch $skipNoise) {
        $joined = ($cleaned[$i - 1] + ' ' + $line).Trim()
        if ($joined.Length -le 45) { return $joined }
      }
      return $line.Substring(0, [Math]::Min($line.Length, 40)).Trim()
    }
  }
  # Pass 2: fallback to meaningful English title (>= 8 chars)
  foreach ($line in $cleaned) {
    if ($line.Length -lt 8 -or $line.Length -gt 50) { continue }
    if ($line -match $skipNoise) { continue }
    if ($line -match '[A-Za-z]{4,}') {
      return $line.Substring(0, [Math]::Min($line.Length, 40)).Trim()
    }
  }
  return ''
}

function Rename-ContentAttachment {
  param([string]$Path)
  $name = [IO.Path]::GetFileName($Path)
  if ($name -match '本文原檔|_print\.|_無障礙\.|_轉檔結果\.|_公假\.pdf$') { return $Path }
  $extension = [IO.Path]::GetExtension($name).TrimStart('.').ToLowerInvariant()
  $attachmentNumber = ''
  if ($name -match '(?i)(?:ATT(?:A)?CH|附件)(\d+)') { $attachmentNumber = $Matches[1] }
  $groupPrefix = ''
  if ($name -match '^((?:來文|併辦|併案)\d+_\d+_)') { $groupPrefix = $Matches[1] }
  try {
    $title = ''
    if ($extension -notin @('jpg','jpeg','png','bmp','gif','webp')) {
      $pythonPath = Join-Path (Split-Path $PSScriptRoot -Parent) 'runtime\python.exe'
      if (Test-Path -LiteralPath $pythonPath) {
        $result = (& $pythonPath (Join-Path $PSScriptRoot 'attachment-title.py') $Path 2>$null) | ConvertFrom-Json
        if ($result -and $result.title) { $title = [string]$result.title }
      }
    }
    if (!$title -and $extension -in @('jpg','jpeg','png','bmp','gif','webp','pdf')) {
      $ocr = Invoke-LocalOcr -Path $Path -MaxPages 1
      if ($ocr -and $ocr.ok -and $ocr.lines) {
        $title = Select-OcrTitle -Lines $ocr.lines
      }
    }
    if (!$title) { throw 'no title extracted' }
    $newName = Safe-FileName ("{0}附件{1}_{2}.{3}" -f $groupPrefix, $attachmentNumber, $title, $extension)
    if ($name -eq $newName) { return $Path }
    $destination = Join-Path ([IO.Path]::GetDirectoryName($Path)) $newName
    $suffix = 1
    while (Test-Path -LiteralPath $destination) {
      $destination = Join-Path ([IO.Path]::GetDirectoryName($Path)) ("{0} ({1}).{2}" -f [IO.Path]::GetFileNameWithoutExtension($newName), $suffix, $extension)
      $suffix++
    }
    Rename-Item -LiteralPath $Path -NewName ([IO.Path]::GetFileName($destination)) -ErrorAction Stop
    Write-HelperLog ("auto-rename {0} -> {1}" -f $Path, $destination)
    return $destination
  } catch {
    Write-HelperLog ("auto-rename kept original: {0}; {1}" -f $Path, $_.Exception.Message)
    return $Path
  }
}

function Start-OfficeConversion {
  param([string]$Path)
  if ([IO.Path]::GetExtension($Path).ToLowerInvariant() -notin @('.doc','.docx','.xls','.xlsx')) { return }
  $root = Split-Path $PSScriptRoot -Parent
  $report = Join-Path ([IO.Path]::GetDirectoryName($Path)) ([IO.Path]::GetFileNameWithoutExtension($Path) + '_轉檔結果.txt')
  [IO.File]::WriteAllText($report, '已存原檔，正在背景產生開放格式與 PDF。', [Text.UTF8Encoding]::new($true))
  try {
    Start-Process -FilePath (Join-Path $root 'runtime\python.exe') -WindowStyle Hidden -ArgumentList @(
      ('"{0}"' -f (Join-Path $PSScriptRoot 'convert-office.py')),
      ('"{0}"' -f $Path),
      ('"{0}"' -f (Join-Path $root 'converter\program\soffice.com'))
    ) -ErrorAction Stop
  } catch {
    [IO.File]::WriteAllText($report, ('轉檔啟動失敗，原檔已保留。請執行安裝包修復。' + $_.Exception.Message), [Text.UTF8Encoding]::new($true))
  }
}

function Get-AttachmentNumber {
  param([string]$Name)
  if ($Name -match '(?i)(?:ATT(?:A)?CH|附件)(\d+)') { return $Matches[1] }
  return ''
}

function Get-SourcePrefix {
  param([string]$Name)
  if ($Name -match '^((?:來文|併辦|併案)\d+_\d+_)') { return $Matches[1] }
  return ''
}

# Returns the path of a file already saved with the same content for the same attachment.
function Find-SavedCopy {
  param([string]$Folder, [string]$Filename, [string]$Path)
  $extension = [IO.Path]::GetExtension($Filename).ToLowerInvariant()
  $length = (Get-Item -LiteralPath $Path).Length
  $hash = $null
  $isOriginal = $Filename -match '本文原檔'
  $number = Get-AttachmentNumber $Filename
  $prefix = Get-SourcePrefix $Filename
  foreach ($file in @(Get-ChildItem -LiteralPath $Folder -File -ErrorAction SilentlyContinue | Sort-Object Name)) {
    if ($file.FullName -eq $Path -or $file.Length -ne $length -or $file.Extension.ToLowerInvariant() -ne $extension) { continue }
    if ($file.Name -match '_舊版\d') { continue }
    if ($isOriginal -or $file.Name -match '本文原檔') {
      if ($file.Name -ne $Filename) { continue }
    } else {
      if ((Get-SourcePrefix $file.Name) -ne $prefix) { continue }
      $otherNumber = Get-AttachmentNumber $file.Name
      if ($number -and $otherNumber -and $number -ne $otherNumber) { continue }
    }
    # Download again when an earlier conversion did not finish, so that it is retried.
    if ($extension -in @('.doc','.docx','.xls','.xlsx') -and !(Test-Path -LiteralPath ([IO.Path]::ChangeExtension($file.FullName, '.pdf')))) { continue }
    if (!$hash) { $hash = (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash }
    if ((Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash -eq $hash) { return $file.FullName }
  }
  return ''
}

# Moves a file that is about to be replaced aside, because the user may have edited it.
function Save-PreviousVersion {
  param([string]$Target, [string]$Incoming = '')
  if (!(Test-Path -LiteralPath $Target -PathType Leaf)) { return }
  if ($Incoming -and (Get-FileHash -LiteralPath $Target -Algorithm SHA256).Hash -eq (Get-FileHash -LiteralPath $Incoming -Algorithm SHA256).Hash) { return }
  $base = '{0}_舊版{1}' -f [IO.Path]::GetFileNameWithoutExtension($Target), (Get-Date -Format 'MMdd-HHmmss')
  $extension = [IO.Path]::GetExtension($Target)
  $folder = [IO.Path]::GetDirectoryName($Target)
  $previous = Join-Path $folder ($base + $extension)
  $index = 1
  while (Test-Path -LiteralPath $previous) {
    $previous = Join-Path $folder ('{0} ({1}){2}' -f $base, $index, $extension)
    $index++
  }
  Move-Item -LiteralPath $Target -Destination $previous -ErrorAction Stop
  Write-HelperLog ("kept previous version {0}" -f $previous)
}

function Test-ExpectedFile {
  param(
    [string]$Path,
    [string]$Name
  )
  $extension = [System.IO.Path]::GetExtension($Name).ToLowerInvariant()
  $bytes = [System.IO.File]::ReadAllBytes($Path)
  if ($bytes.Length -lt 8) { return $false }
  if ($extension -eq ".pdf") {
    $head = [System.Text.Encoding]::ASCII.GetString($bytes, 0, [Math]::Min(4, $bytes.Length))
    $tailLength = [Math]::Min(2048, $bytes.Length)
    $tail = [System.Text.Encoding]::ASCII.GetString($bytes, $bytes.Length - $tailLength, $tailLength)
    return $head -eq "%PDF" -and $tail.Contains("%%EOF")
  }
  if ($extension -in @(".xlsx", ".docx", ".pptx", ".zip")) {
    return $bytes[0] -eq 0x50 -and $bytes[1] -eq 0x4B
  }
  return $true
}

# The modal picker runs on a separate STA thread. A ticket lets the browser poll
# without keeping a fetch open while the user chooses a folder.
if (-not ("QingxiFolderPickerWindows" -as [type])) {
  Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class QingxiFolderPickerWindows {
    private delegate bool WindowCallback(IntPtr window, IntPtr context);
    [StructLayout(LayoutKind.Sequential)]
    private struct Rect { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)]
    private struct MonitorInfo {
        public int Size;
        public Rect Monitor, Work;
        public uint Flags;
    }
    [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] private static extern bool EnumThreadWindows(uint thread, WindowCallback callback, IntPtr context);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr window, StringBuilder name, int capacity);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr window, out Rect bounds);
    [DllImport("user32.dll")] private static extern IntPtr MonitorFromWindow(IntPtr window, uint flags);
    [DllImport("user32.dll", CharSet = CharSet.Auto)] private static extern bool GetMonitorInfo(IntPtr monitor, ref MonitorInfo info);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr window, IntPtr insertAfter,
        int x, int y, int width, int height, uint flags);
    [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr window, uint message, UIntPtr wParam, IntPtr lParam);
    public static bool ActivatePicker(uint thread, bool close, IntPtr anchor, bool position) {
        if (thread == 0) return false;
        bool found = false;
        EnumThreadWindows(thread, (window, context) => {
            var name = new StringBuilder(64);
            GetClassName(window, name, name.Capacity);
            if (name.ToString() != "#32770" || !IsWindowVisible(window)) return true;
            if (close) {
                found = PostMessage(window, 0x0010, UIntPtr.Zero, IntPtr.Zero); // WM_CLOSE
            } else {
                // Raise the actual dialog even when Windows will not transfer keyboard focus.
                const uint noSize = 0x0001;
                const uint noMove = 0x0002;
                const uint showWithoutActivating = 0x0040 | 0x0010;
                uint flags = noSize | noMove | showWithoutActivating;
                int x = 0, y = 0;
                Rect reference, dialog;
                var screen = new MonitorInfo { Size = Marshal.SizeOf(typeof(MonitorInfo)) };
                if (position && anchor != IntPtr.Zero && GetWindowRect(anchor, out reference) &&
                    GetWindowRect(window, out dialog) && GetMonitorInfo(MonitorFromWindow(anchor, 2), ref screen)) {
                    int width = dialog.Right - dialog.Left;
                    int height = dialog.Bottom - dialog.Top;
                    x = Math.Max(screen.Work.Left, Math.Min((reference.Left + reference.Right - width) / 2, screen.Work.Right - width));
                    y = Math.Max(screen.Work.Top, Math.Min((reference.Top + reference.Bottom - height) / 2, screen.Work.Bottom - height));
                    flags &= ~noMove;
                }
                found = SetWindowPos(window, new IntPtr(-1), x, y, 0, 0, flags);
                SetForegroundWindow(window);
            }
            return false;
        }, IntPtr.Zero);
        return found;
    }
}
"@
}
$folderResults = @{}
$pickerLifetime = [TimeSpan]::FromMinutes(4)
$folderJob = $null
$requestTask = $listener.GetContextAsync()
while ($listener.IsListening) {
  if ($folderJob -and $folderJob.Handle.IsCompleted) {
    try {
      $folderResult = $folderJob.Worker.EndInvoke($folderJob.Handle)
      $result = if ($folderResult.Count -gt 0) { $folderResult[0] } else { @{ ok = $false; error = "無法開啟資料夾選擇視窗。" } }
    } catch {
      Write-HelperLog ("folder-response {0}" -f $_.Exception.Message)
      $result = @{ ok = $false; error = "無法開啟資料夾選擇視窗。" }
    } finally {
      $folderResults[$folderJob.Ticket] = @{ Result = $result; Expires = [DateTime]::UtcNow.AddMinutes(5) }
      if ($folderJob.Context) {
        try { Send-Json $folderJob.Context $result } catch { Write-HelperLog "Folder picker client disconnected" }
      }
      $folderJob.Worker.Dispose()
      $folderJob.Runspace.Dispose()
      $folderJob = $null
    }
  }
  if ($folderJob) {
    if ([DateTime]::UtcNow -ge $folderJob.Deadline) {
      [void][QingxiFolderPickerWindows]::ActivatePicker($folderJob.Shared.ThreadId, $true, [IntPtr]::Zero, $false)
    } elseif ($folderJob.Shared.BringForward -and [QingxiFolderPickerWindows]::ActivatePicker($folderJob.Shared.ThreadId, $false, $folderJob.SourceWindow, !$folderJob.Positioned)) {
      $folderJob.Shared.BringForward = $false
      $folderJob.Positioned = $true
    }
  }
  if (!$requestTask.Wait(100)) { continue }
  $context = $requestTask.GetAwaiter().GetResult()
  $requestTask = $listener.GetContextAsync()
  try {
    if ($context.Request.HttpMethod -eq "OPTIONS") {
      Send-Json $context @{ ok = $true }
      continue
    }

    switch ($context.Request.Url.AbsolutePath) {
      "/ping" {
        Send-Json $context @{ ok = $true; status = "ready"; version = "0.9.0"; folderPickerProtocol = 2; keepsPreviousVersions = $true; folderPickerOpen = [bool]$folderJob }
      }
      "/folder-picker/status" {
        $ticket = [string](Read-BodyJson $context.Request).ticket
        if ($folderJob -and $folderJob.Ticket -eq $ticket) {
          Send-Json $context @{ ok = $true; pending = $true }
        } elseif ($folderResults.ContainsKey($ticket) -and $folderResults[$ticket].Expires -gt [DateTime]::UtcNow) {
          Send-Json $context $folderResults[$ticket].Result
        } else {
          Send-Json $context @{ ok = $false; error = "資料夾選取已失效，請重新選擇。" }
        }
      }
      { $_ -in "/folder-picker/start", "/select-folder" } {
        $legacy = $_ -eq "/select-folder"
        if ($folderJob) {
          $folderJob.Shared.BringForward = $true
          if ($legacy) {
            Send-Json $context @{ ok = $false; error = "請在已開啟的資料夾視窗完成選擇。" }
          } else {
            Send-Json $context @{ ok = $true; ticket = $folderJob.Ticket }
          }
          continue
        }
        foreach ($expired in @($folderResults.Keys | Where-Object { $folderResults[$_].Expires -le [DateTime]::UtcNow })) {
          $folderResults.Remove($expired)
        }
        $shared = [hashtable]::Synchronized(@{ BringForward = $true; ThreadId = [uint32]0 })
        $sourceWindow = [QingxiFolderPickerWindows]::GetForegroundWindow()
        $ticket = [Guid]::NewGuid().ToString("N")
        $pickerRunspace = [runspacefactory]::CreateRunspace()
        $pickerRunspace.ApartmentState = "STA"
        $pickerRunspace.ThreadOptions = "ReuseThread"
        $pickerWorker = [powershell]::Create()
        try {
          $pickerRunspace.Open()
          $pickerWorker.Runspace = $pickerRunspace
          [void]$pickerWorker.AddScript({
            param($Shared, [TimeSpan]$Lifetime)
            $ErrorActionPreference = "Stop"
            Add-Type -AssemblyName System.Windows.Forms
            $owner = [Windows.Forms.Form]::new()
            $dialog = [Windows.Forms.FolderBrowserDialog]::new()
            $Shared.ThreadId = [QingxiFolderPickerWindows]::GetCurrentThreadId()
            $deadline = [DateTime]::UtcNow.Add($Lifetime)
            try {
              $owner.ShowInTaskbar = $false
              $owner.TopMost = $true
              $owner.Opacity = 0
              $owner.StartPosition = "CenterScreen"
              $owner.Show()
              $dialog.Description = "選擇公文存檔資料夾"
              $dialog.ShowNewFolderButton = $true
              if ($dialog.ShowDialog($owner) -eq [Windows.Forms.DialogResult]::OK) {
                return @{ ok = $true; path = $dialog.SelectedPath }
              }
              if ([DateTime]::UtcNow -ge $deadline) {
                return @{ ok = $false; error = "選取逾時，請重新選擇公文存檔資料夾。" }
              }
              return @{ ok = $false; canceled = $true }
            } finally {
              $dialog.Dispose()
              $owner.Dispose()
            }
          }).AddArgument($shared).AddArgument($pickerLifetime)
          $handle = $pickerWorker.BeginInvoke()
          $legacyContext = if ($legacy) { $context } else { $null }
          $folderJob = @{ Worker = $pickerWorker; Runspace = $pickerRunspace; Context = $legacyContext; Handle = $handle; Ticket = $ticket; Shared = $shared; SourceWindow = $sourceWindow; Positioned = $false; Deadline = [DateTime]::UtcNow.Add($pickerLifetime) }
        } catch {
          $pickerWorker.Dispose()
          $pickerRunspace.Dispose()
          throw
        }
        if (!$legacy) { Send-Json $context @{ ok = $true; ticket = $ticket } }
      }
      "/write-text" {
        $data = Read-BodyJson $context.Request
        $targetFolder = [string]$data.targetFolder
        $filename = Safe-FileName ([string]$data.filename)
        if (!(Test-Path -LiteralPath $targetFolder -PathType Container)) {
          New-Item -ItemType Directory -Path $targetFolder -Force | Out-Null
        }
        $target = Join-Path $targetFolder $filename
        $encoding = [System.Text.UTF8Encoding]::new($false)
        if (!(Test-Path -LiteralPath $target -PathType Leaf) -or [System.IO.File]::ReadAllText($target, $encoding) -cne [string]$data.content) {
          Save-PreviousVersion $target
          [System.IO.File]::WriteAllText($target, [string]$data.content, $encoding)
        }
        Write-HelperLog ("write-text {0}" -f $target)
        Send-Json $context @{ ok = $true; path = $target }
      }
      "/write-base64" {
        $data = Read-BodyJson $context.Request
        $targetFolder = [string]$data.targetFolder
        $filename = Safe-FileName ([string]$data.filename)
        if (!(Test-Path -LiteralPath $targetFolder -PathType Container)) {
          New-Item -ItemType Directory -Path $targetFolder -Force | Out-Null
        }
        $target = Join-Path $targetFolder $filename
        $bytes = [System.Convert]::FromBase64String([string]$data.base64)
        $incoming = Join-Path $targetFolder ("_tmp_save_" + [guid]::NewGuid().ToString('N') + ".part")
        try {
          [System.IO.File]::WriteAllBytes($incoming, $bytes)
          if (!(Test-ExpectedFile -Path $incoming -Name $filename)) {
            Write-HelperLog ("write-base64 invalid {0}" -f $target)
            Send-Json $context @{ ok = $false; error = "Captured file is incomplete or has unexpected type"; path = $target }
            continue
          }
          if ($data.skipRename) {
            Move-Item -LiteralPath $incoming -Destination $target -Force -ErrorAction Stop
          } else {
            $saved = Find-SavedCopy -Folder $targetFolder -Filename $filename -Path $incoming
            if ($saved) {
              Remove-Item -LiteralPath $incoming -Force
              Write-HelperLog ("already saved {0}" -f $saved)
              Send-Json $context @{ ok = $true; path = $saved; unchanged = $true }
              continue
            }
            Save-PreviousVersion $target $incoming
            Move-Item -LiteralPath $incoming -Destination $target -Force -ErrorAction Stop
            $target = Rename-ContentAttachment $target
          }
        } finally {
          Remove-Item -LiteralPath $incoming -Force -ErrorAction SilentlyContinue
        }
        Start-OfficeConversion $target
        Write-HelperLog ("write-base64 {0}" -f $target)
        Send-Json $context @{ ok = $true; path = $target }
      }
      "/move-file" {
        $data = Read-BodyJson $context.Request
        $source = [string]$data.source
        $targetFolder = [string]$data.targetFolder
        $filename = Safe-FileName ([string]$data.filename)
        if (!(Test-Path -LiteralPath $source -PathType Leaf)) {
          Write-HelperLog ("move-file missing-source {0}" -f $source)
          Send-Json $context @{ ok = $false; error = "Source file does not exist"; source = $source }
          continue
        }
        if (!(Test-Path -LiteralPath $targetFolder -PathType Container)) {
          New-Item -ItemType Directory -Path $targetFolder -Force | Out-Null
        }
        if (!(Test-ExpectedFile -Path $source -Name $filename)) {
          Write-HelperLog ("move-file invalid {0}" -f $source)
          Send-Json $context @{ ok = $false; error = "Downloaded file is incomplete or has unexpected type"; source = $source }
          continue
        }
        $target = Join-Path $targetFolder $filename
        if (Test-Path -LiteralPath $target) {
          $base = [System.IO.Path]::GetFileNameWithoutExtension($filename)
          $ext = [System.IO.Path]::GetExtension($filename)
          $index = 1
          do {
            $target = Join-Path $targetFolder ("{0} ({1}){2}" -f $base, $index, $ext)
            $index++
          } while (Test-Path -LiteralPath $target)
        }
        Move-Item -LiteralPath $source -Destination $target
        if (!$data.skipRename) {
          $target = Rename-ContentAttachment $target
        }
        Start-OfficeConversion $target
        Write-HelperLog ("move-file {0} -> {1}" -f $source, $target)
        Send-Json $context @{ ok = $true; path = $target }
      }
      "/recycle-duplicate" {
        $data = Read-BodyJson $context.Request
        $source = [IO.Path]::GetFullPath([string]$data.source)
        $target = [IO.Path]::GetFullPath([string]$data.target)
        if ($source -eq $target) { throw "Source is the archived file" }
        if (!(Test-Path -LiteralPath $source -PathType Leaf) -or !(Test-Path -LiteralPath $target -PathType Leaf)) { throw "File missing" }
        $started = [DateTimeOffset]::Parse([string]$data.startedAt).UtcDateTime
        if ((Get-Item -LiteralPath $source).CreationTimeUtc -lt $started) { throw "File predates this download" }
        if (!(Test-ExpectedFile -Path $target -Name $target)) { throw "Archived file failed validation" }
        if ((Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash) { throw "File contents differ" }
        Add-Type -AssemblyName Microsoft.VisualBasic
        [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($source, [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs, [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin)
        Write-HelperLog ("recycled duplicate {0}" -f $source)
        Send-Json $context @{ ok = $true }
      }
      "/list-folder" {
        $data = Read-BodyJson $context.Request
        $folder = [string]$data.folder
        $rootFolder = [string]$data.rootFolder
        $docNo = ([string]$data.documentNo) -replace '[^0-9A-Za-z_-]', ''
        $tail = [string]$data.folderTail
        $resolved = $null
        if ($folder -and (Test-Path -LiteralPath $folder -PathType Container)) {
          $resolved = [IO.Path]::GetFullPath($folder)
        } elseif ($tail) {
          if ($docNo -and $rootFolder -and (Test-Path -LiteralPath $rootFolder -PathType Container)) {
            $match = Get-ChildItem -LiteralPath $rootFolder -Directory -ErrorAction SilentlyContinue |
              Where-Object { $_.Name -match '^\d{7}-' -and [string]::Equals($_.Name.Substring(8), $tail, [StringComparison]::OrdinalIgnoreCase) } |
              Sort-Object Name -Descending |
              Select-Object -First 1
            if ($match) { $resolved = $match.FullName }
          }
        } elseif ($rootFolder -and $docNo -and (Test-Path -LiteralPath $rootFolder -PathType Container)) {
          $match = Get-ChildItem -LiteralPath $rootFolder -Directory -ErrorAction SilentlyContinue |
            Where-Object { $_.Name -like "*$docNo*" } |
            Sort-Object LastWriteTimeUtc -Descending |
            Select-Object -First 1
          if ($match) { $resolved = $match.FullName }
        }
        if (!$resolved) {
          Send-Json $context @{ ok = $true; folder = ""; files = @(); reuse = $true }
          continue
        }
        $items = @(Get-ChildItem -LiteralPath $resolved -File -ErrorAction SilentlyContinue |
          Sort-Object Name |
          ForEach-Object { @{ name = $_.Name; size = [int64]$_.Length; ext = $_.Extension.ToLowerInvariant() } })
        Send-Json $context @{ ok = $true; folder = $resolved; files = $items; reuse = $true }
      }
      "/read-file-base64" {
        $data = Read-BodyJson $context.Request
        $folder = [string]$data.folder
        $safeName = Safe-FileName ([string]$data.filename)
        if (!$folder -or !(Test-Path -LiteralPath $folder -PathType Container)) {
          Send-Json $context @{ ok = $false; error = "Folder does not exist" }
          continue
        }
        $folderFull = [IO.Path]::GetFullPath($folder)
        $target = [IO.Path]::GetFullPath((Join-Path $folderFull $safeName))
        if (!$target.StartsWith($folderFull, [StringComparison]::OrdinalIgnoreCase) -or !(Test-Path -LiteralPath $target -PathType Leaf)) {
          Send-Json $context @{ ok = $false; error = "File does not exist" }
          continue
        }
        $info = Get-Item -LiteralPath $target
        if ($info.Length -gt 26214400) {
          Send-Json $context @{ ok = $false; error = "File exceeds 25MB limit" }
          continue
        }
        $bytes = [System.IO.File]::ReadAllBytes($target)
        Send-Json $context @{ ok = $true; name = $safeName; base64 = [System.Convert]::ToBase64String($bytes); size = $bytes.Length }
      }
      "/merge-pdfs" {
        $data = Read-BodyJson $context.Request
        $targetFolder = [string]$data.targetFolder
        $outputFilename = Safe-FileName ([string]$data.outputFilename)
        if (!$targetFolder -or !(Test-Path -LiteralPath $targetFolder -PathType Container)) {
          New-Item -ItemType Directory -Path $targetFolder -Force | Out-Null
        }
        $folderFull = [IO.Path]::GetFullPath($targetFolder)
        $tempFiles = @()
        $inputPaths = @()
        try {
          if ($data.inputNames) {
            foreach ($name in $data.inputNames) {
              $safe = Safe-FileName ([string]$name)
              $candidate = [IO.Path]::GetFullPath((Join-Path $folderFull $safe))
              if ($candidate.StartsWith($folderFull, [StringComparison]::OrdinalIgnoreCase) -and (Test-Path -LiteralPath $candidate -PathType Leaf)) {
                $inputPaths += $candidate
              }
            }
          }
          if ($inputPaths.Count -eq 0) {
            $originals = @(Get-ChildItem -LiteralPath $folderFull -File -Filter '*本文原檔*.pdf' -ErrorAction SilentlyContinue | Where-Object { $_.Name -notmatch '_舊版\d' } | Sort-Object Name)
            foreach ($f in $originals) { $inputPaths += $f.FullName }
          }
          if ($data.extraBase64) {
            foreach ($b64 in @($data.extraBase64)) {
              if ([string]::IsNullOrWhiteSpace([string]$b64)) { continue }
              $tmp = Join-Path $folderFull ("_tmp_merge_" + [guid]::NewGuid().ToString('N') + ".pdf")
              [System.IO.File]::WriteAllBytes($tmp, [System.Convert]::FromBase64String([string]$b64))
              $tempFiles += $tmp
              $inputPaths += $tmp
            }
          }
          if ($inputPaths.Count -lt 2) {
            Send-Json $context @{ ok = $false; error = "缺少本文或批核紀錄 PDF，無法合併。" }
            continue
          }
          $outDir = if ($data.outputFolder) { [string]$data.outputFolder } else { $folderFull }
          if (!(Test-Path -LiteralPath $outDir -PathType Container)) {
            New-Item -ItemType Directory -Path $outDir -Force | Out-Null
          }
          $outPath = Join-Path ([IO.Path]::GetFullPath($outDir)) $outputFilename
          $python = Join-Path (Split-Path $PSScriptRoot -Parent) 'runtime\python.exe'
          $script = Join-Path $PSScriptRoot "merge-pdfs.py"
          $argsList = @($script, $outPath) + $inputPaths
          $rawOut = & $python @argsList 2>&1 | Out-String
          $res = $null
          try { $res = $rawOut.Trim() | ConvertFrom-Json } catch {}
          if ($LASTEXITCODE -ne 0 -or !$res -or !$res.ok) {
            $errMsg = if ($res -and $res.error) { $res.error } else { $rawOut.Trim() }
            Send-Json $context @{ ok = $false; error = ("PDF 合併失敗：" + $errMsg) }
            continue
          }
          Write-HelperLog ("merge-pdfs {0} ({1} pages)" -f $outPath, $res.pages)
          Send-Json $context @{ ok = $true; path = $outPath; pages = $res.pages }
        } finally {
          foreach ($tmp in $tempFiles) {
            Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
          }
        }
      }
      "/ocr-file" {
        $data = Read-BodyJson $context.Request
        $maxPages = if ($data.maxPages) { [Math]::Min(5, [Math]::Max(1, [int]$data.maxPages)) } else { 2 }
        $tempPath = $null
        try {
          $targetPath = $null
          if ($data.base64) {
            $safeName = Safe-FileName ([string]($data.filename))
            $ext = [System.IO.Path]::GetExtension($safeName)
            if (!$ext) { $ext = ".png" }
            $tempPath = Join-Path ([System.IO.Path]::GetTempPath()) ("qingxi_ocr_" + [guid]::NewGuid().ToString('N') + $ext)
            [System.IO.File]::WriteAllBytes($tempPath, [System.Convert]::FromBase64String([string]$data.base64))
            $targetPath = $tempPath
          } elseif ($data.folder -and $data.filename) {
            $folderFull = [IO.Path]::GetFullPath([string]$data.folder)
            $safeName = Safe-FileName ([string]$data.filename)
            $candidate = [IO.Path]::GetFullPath((Join-Path $folderFull $safeName))
            if ($candidate.StartsWith($folderFull, [StringComparison]::OrdinalIgnoreCase) -and (Test-Path -LiteralPath $candidate -PathType Leaf)) {
              $targetPath = $candidate
            }
          }
          if (!$targetPath) {
            Send-Json $context @{ ok = $false; error = "找不到要辨識的圖片或 PDF 檔案。" }
            continue
          }
          $ocr = Invoke-LocalOcr -Path $targetPath -MaxPages $maxPages
          if (!$ocr -or !$ocr.ok) {
            Send-Json $context @{ ok = $false; error = $(if ($ocr -and $ocr.error) { [string]$ocr.error } else { "本機 OCR 辨識失敗" }) }
            continue
          }
          Write-HelperLog ("ocr-file {0} ({1} lines)" -f $targetPath, @($ocr.lines).Count)
          Send-Json $context @{ ok = $true; language = $ocr.language; lines = @($ocr.lines); text = [string]$ocr.text }
        } finally {
          if ($tempPath) { Remove-Item -LiteralPath $tempPath -Force -ErrorAction SilentlyContinue }
        }
      }
      default {
        Send-Json $context @{ ok = $false; error = "Unknown route" }
      }
    }
  } catch {
    Write-HelperLog ("error {0}" -f $_.Exception.Message)
    try { Send-Json $context @{ ok = $false; error = $_.Exception.Message } } catch {
      Write-HelperLog "Client disconnected before error response"
    }
  }
}
